#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
shell.py —— 123IDE 的 Python 固定壳子（桌面窗口 + 内置 HTTP 服务）

设计目标
--------
1. 固定入口：双击即用，不依赖外部运行时、不依赖浏览器手输地址。
2. 固定端口：默认 8123。localStorage / IndexedDB 的源（origin）由
   http://127.0.0.1:8123 决定，端口一变工程数据就"丢"，所以端口必须固定。
3. 固定身份：窗口用 PySide6 + QtWebEngine 内嵌 Chromium，localStorage 落到固定的
   独立用户数据目录（qt-profile/），关掉再开工程还在。
4. 单一后端：本文件就是唯一后端（静态服务 + /api/projects/:id +
   /api/lanip + /api/qr + /api/test + /api/generate），不依赖 Node。
   工程目录的脚手架产物（index.html / README.txt / scripts 副本）逐字节固定。

前端依赖已全部内置到 vendor/（pixi.min.js / jszip.min.js），
无需 npm install，也不需要联网加载 CDN。

用法
----
    python shell.py                # 桌面窗口（推荐）
    python shell.py --browser      # 只起服务并用默认浏览器打开
    python shell.py --no-window    # 只起服务（调试 / 手机扫码时用）
    python shell.py --port 8124    # 换端口（注意：换端口 = 换 origin = 换工程库）
    python shell.py --devtools     # 打开 DevTools 窗口

打包成 exe：
    pip install pyinstaller
    python build_exe.py            # 推荐；目录版产物 dist/123IDE/
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import socket
import sys
import threading
import time
import zlib
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import parse_qs, unquote, urlparse
from urllib.request import Request, urlopen

# ---------------------------------------------------------------- 路径与常量

def _resource_dir() -> Path:
    """只读资源根。

    源码版：仓库根的 web/（改完即生效，和 dist/123IDE/web/ 对称）。
    打包版：优先用 exe 同目录的 web/（外壳与网页分离，改网页不用重打包），
    没有这份副本时退回 PyInstaller 内置解包目录 _MEIPASS（兼容旧包结构）。
    """
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        web = exe_dir / "web"
        if (web / "index.html").is_file():
            return web
        return Path(getattr(sys, "_MEIPASS", exe_dir))
    return Path(__file__).resolve().parent / "web"


def _data_dir() -> Path:
    """可写数据根：源码版与资源同目录；打包后取 exe 所在目录，不可写再退到 LOCALAPPDATA。

    工程库（projects/）和窗口的用户数据（qt-profile/）都必须落在
    固定且可写的位置，否则关掉再开就丢数据。onefile 的 _MEIPASS 是临时目录，
    程序一退出就被删，绝不能拿来存数据。
    """
    if not getattr(sys, "frozen", False):
        return Path(__file__).resolve().parent
    candidates = [Path(sys.executable).resolve().parent]
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append(Path(local) / "IdleGameIDE")
    for cand in candidates:
        try:
            cand.mkdir(parents=True, exist_ok=True)
            probe = cand / ".write-probe"
            probe.write_bytes(b"1")
            probe.unlink()
            return cand
        except OSError:
            continue
    return Path.cwd()


def _profile_dir() -> Path:
    """浏览器窗口的用户数据目录（localStorage / IndexedDB 落在这里）。

    不能固定放在 exe 旁边：有些目录带强制完整性标签（icacls 里的
    `Mandatory Label\\Medium Mandatory Level:(OI)(CI)(NW)`），Chromium 引擎在这种
    目录下初始化用户数据会直接失败（E_ACCESSDENIED），窗口只剩一块黑底。
    普通文件写入不受影响，所以 _data_dir() 的可写探测发现不了这个问题。

    因此 profile 默认放 LOCALAPPDATA；可用 IDE_PROFILE_DIR 覆盖。
    """
    override = os.environ.get("IDE_PROFILE_DIR")
    if override:
        return Path(override).expanduser()
    local = os.environ.get("LOCALAPPDATA")
    if local:
        return Path(local) / "IdleGameIDE" / "qt-profile"
    return DATA_ROOT / "qt-profile"


ROOT = _resource_dir()            # 只读资源根（index.html / css / js / vendor / scripts）
DATA_ROOT = _data_dir()           # 可写数据根（projects/）
PROJECTS_DIR = DATA_ROOT / "projects"
PROFILE_DIR = _profile_dir()      # 浏览器用户数据（放 LOCALAPPDATA，见 _profile_dir）
LOCK_FILE = DATA_ROOT / ".shell.lock"   # 仅非 Windows 的文件锁回退；Windows 用有名互斥体
MUTEX_NAME = "Local\\123IDE-Shell-" + format(
    zlib.crc32(str(DATA_ROOT).casefold().encode("utf-8")), "08x"
)
BUILTIN_SCRIPTS_DIR = ROOT / "scripts"
DEFAULT_PORT = 8123
MAX_BODY = 50 * 1024 * 1024          # 工程保存请求体上限 50MB
MAX_AI_BODY = 2 * 1024 * 1024        # AI 代理请求体上限 2MB

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".map": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
}

PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
PROJECT_API_RE = re.compile(r"^/api/projects/([^/]+)$")


# ---------------------------------------------------------------- 脚手架产物

def game_index_html() -> str:
    """游戏运行入口模板。行尾固定 LF，产物逐字节稳定（便于比对与增量同步）。"""
    return """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<title>加载中…</title>
<link rel="stylesheet" href="../../css/style.css">
<style>
/* ---- 运行包覆盖样式：手机竖版全屏，无标题栏无关闭钮 ---- */
html, body { height: 100%; overflow: hidden; margin: 0; background: #000; }
/* 移动端地址栏收放时 100vh 与实际可视高度不一致，改用动态视口单位 */
#previewMask {
  background: #000;
  width: 100vw; height: 100vh;
  height: 100dvh;
}
.preview-fab, #btnClosePreview { display: none !important; }
</style>
</head>
<body>
<div id="previewMask" class="mask hidden">
  <div class="preview-frame">
    <div id="previewStageWrap"><div id="previewStage"></div></div>
  </div>
</div>
<div id="toast" class="toast hidden"></div>
<script>
/* ---- 运行时最小环境（State 与工具函数） ---- */
const State = { project: null };
function sceneByName(name) { return State.project.scenes.find(s => s.name === name) || null; }
function startScene() { return State.project.scenes.find(s => s.isStart) || State.project.scenes[0]; }
let __toastTimer = null;
function toast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(__toastTimer);
  __toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 1800);
}
</script>
<script src="../../vendor/pixi.min.js"></script>
<script src="../../js/widgets-data.js"></script>
<script src="../../js/richtext-markup.js"></script>
<script src="../../js/pathfind.js"></script>
<script src="../../js/render-kit.js"></script>
<script src="../../js/pixi-render.js"></script>
<script src="../../js/preview.js"></script>
<script src="../../js/preview-interactions.js"></script>
<script src="../../js/preview-fx.js"></script>
<script>
/* ---- 启动：拉取最新工程数据，全屏运行 ---- */
fetch('project.json?t=' + Date.now())
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(rec => {
    State.project = rec.data || rec;
    document.title = State.project.name || '未命名工程';
    Preview.close = function () {};
    Preview.init();
    Preview.open();
  })
  .catch(e => { document.title = '加载失败'; toast('工程数据加载失败：' + e.message, 5000); });
</script>
</body>
</html>"""


def write_text_lf(path: Path, text: str) -> None:
    """按 UTF-8 + LF 写文件（模板只有 \\n，不能被 Windows 自动改成 CRLF）。"""
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def scaffold(project_dir: Path, project_id: str, project_name: str | None) -> None:
    """工程目录脚手架。幂等：用户文件只补齐不覆盖；index.html 由 IDE 托管，每次刷新。"""
    (project_dir / "assets").mkdir(parents=True, exist_ok=True)
    scripts_dir = project_dir / "scripts"
    scripts_dir.mkdir(parents=True, exist_ok=True)

    if BUILTIN_SCRIPTS_DIR.is_dir():
        for src in sorted(BUILTIN_SCRIPTS_DIR.iterdir()):
            if src.suffix.lower() != ".js" or not src.is_file():
                continue
            dest = scripts_dir / src.name
            if not dest.exists():
                dest.write_bytes(src.read_bytes())

    index_file = project_dir / "index.html"
    index_html = game_index_html()
    if (not index_file.exists()) or index_file.read_text(encoding="utf-8") != index_html:
        write_text_lf(index_file, index_html)

    readme_file = project_dir / "README.txt"
    if not readme_file.exists():
        name = project_name or "未命名工程"
        readme = (
            f"{name}（{project_id}）\n\n"
            "【目录说明】\n"
            f"index.html   —— 游戏运行入口，通过服务器访问 /projects/{project_id}/index.html 运行\n"
            "project.json —— 工程数据，IDE 每次保存自动刷新，可导回 IDE 恢复编辑\n"
            "assets/      —— 美术资源目录（图片、图标等）\n"
            "scripts/     —— 行为脚本（内置脚本副本，可修改扩展）\n\n"
            "创建时间：" + datetime.now().strftime("%Y/%m/%d %H:%M:%S") + "\n"
        )
        write_text_lf(readme_file, readme)


def dump_project_json(data) -> str:
    """等价于 JS 的 JSON.stringify(data, null, 2)：中文不转义、2 空格缩进、LF 行尾。"""
    return json.dumps(data, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------- 小工具

def lan_ipv4() -> str:
    """本机局域网 IPv4（供手机扫码预览拼 URL），无外网地址时回退 127.0.0.1。"""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
        finally:
            s.close()
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    return "127.0.0.1"


def port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.25)
        return s.connect_ex(("127.0.0.1", port)) == 0


def acquire_single_instance_lock():
    """拿单实例锁，成功返回锁句柄，失败返回 None。

    为什么必须有这把锁：窗口的用户数据目录同一时刻只允许一个实例持有，
    第二个实例再打开会抢不到同一个 profile，两个窗口的数据会互相踩。

    Windows 上用内核有名互斥体（named mutex）：对象随进程存活而存在，
    进程退出（包括崩溃）由系统自动释放，不需要 pid 文件，也不会有残留文件
    误判的问题。互斥体名字带数据目录哈希，保持「同一份数据只允许一个壳子」
    的语义。非 Windows 退化为文件锁。
    """
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.CreateMutexW.restype = wintypes.HANDLE
            handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
            if not handle:
                return None
            if ctypes.get_last_error() == 183:   # ERROR_ALREADY_EXISTS
                kernel32.CloseHandle(handle)
                return None
            return _WinMutex(handle)
        except OSError:
            return None
    try:
        fh = open(LOCK_FILE, "a+b")
    except OSError:
        return None
    try:
        import fcntl
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fh.close()
        return None
    return fh


class _WinMutex:
    """有名互斥体句柄的包装；进程退出时系统会自动关闭，这里只负责手动释放。"""

    def __init__(self, handle):
        self._handle = handle

    def close(self):
        if self._handle:
            import ctypes
            ctypes.windll.kernel32.CloseHandle(self._handle)
            self._handle = None


def _notify_already_running() -> None:
    """窗口版没有控制台，stderr 没人看得见，弹个原生提示框。

    这里刻意不依赖任何 GUI 框架，用最底层的 Win32 MessageBoxW。
    """
    if os.name != "nt":
        return
    if os.environ.get("SHELL_NO_DIALOG"):
        return          # 自动化测试用：跳过模态框，否则会一直等人点确定
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            None,
            "「123IDE」已经在运行了。\n\n请先关闭已打开的窗口，再重新启动。",
            "123IDE",
            0x00000040 | 0x00000000,   # MB_ICONINFORMATION | MB_OK
        )
    except Exception:
        pass


def is_our_server(port: int) -> bool:
    """端口上跑的是不是本 IDE 的服务器（用于单实例复用）。"""
    try:
        with urlopen(f"http://127.0.0.1:{port}/api/lanip", timeout=0.8) as r:
            data = json.loads(r.read().decode("utf-8"))
            return isinstance(data, dict) and "ip" in data and "port" in data
    except (URLError, OSError, ValueError):
        return False


# ---------------------------------------------------------------- HTTP 服务

class IdeHandler(BaseHTTPRequestHandler):
    server_version = "IdleGameIDE-Shell"
    protocol_version = "HTTP/1.1"
    verbose = False

    # ---- 基础输出
    def log_message(self, fmt, *args):  # noqa: D102
        if self.verbose:
            sys.stderr.write("[http] %s\n" % (fmt % args))

    def _send_json(self, code: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, code: int, text: str) -> None:
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self, limit: int) -> bytes:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > limit:
            raise ValueError("请求体过大")
        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    # ---- 路由
    def do_GET(self):
        self._dispatch("GET")

    def do_HEAD(self):
        self._dispatch("HEAD")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, HEAD, POST, PUT, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _dispatch(self, method: str):
        pathname = urlparse(self.path).path
        try:
            if method == "POST" and pathname == "/api/test":
                return self._handle_ai_test()
            if method == "POST" and pathname == "/api/generate":
                return self._handle_ai_generate()
            if method == "GET" and pathname == "/api/lanip":
                return self._send_json(200, {"ip": lan_ipv4(), "port": self.server.server_address[1]})
            if method == "GET" and pathname == "/api/qr":
                return self._handle_qr()
            if pathname.startswith("/api/"):
                return self._handle_project_api(method, pathname)
            return self._handle_static(method, pathname)
        except BrokenPipeError:
            pass
        except ConnectionResetError:
            pass
        except Exception as exc:  # 兜底，避免线程异常刷屏
            try:
                self._send_json(500, {"error": str(exc)})
            except Exception:
                pass

    # ---- 静态文件
    def _handle_static(self, method: str, pathname: str):
        if method not in ("GET", "HEAD"):
            return self._send_text(405, "Method Not Allowed")
        rel = unquote(pathname)
        if rel in ("", "/"):
            rel = "/index.html"
        rel_norm = os.path.normpath(rel.lstrip("/\\"))
        # 打包后资源根（只读 _MEIPASS）与数据根（exe 同目录）分离：
        # /projects/* 必须从 DATA_ROOT 取，其余从 ROOT 取。
        # 先归一化再判定归属，避免 /projects/../js/main.js 这类写法串根。
        under_projects = rel_norm == "projects" or rel_norm.startswith("projects" + os.sep)
        base = DATA_ROOT if under_projects else ROOT
        target = Path(os.path.normpath(str(base / rel_norm)))
        root_key = os.path.normcase(str(base)) + os.sep
        target_key = os.path.normcase(str(target))
        # 防路径穿越：必须落在 base 之内（用带分隔符的前缀比较，避免 123ide2 这类同名前缀误判）
        if not (target_key + os.sep).startswith(root_key):
            return self._send_text(403, "Forbidden")
        if not target.is_file():
            return self._send_text(404, "Not Found")
        try:
            data = target.read_bytes()
        except OSError:
            return self._send_text(404, "Not Found")
        ctype = MIME.get(target.suffix.lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        # index.html / js / css 不缓存，保证改完刷新即生效
        if target.suffix.lower() in (".html", ".js", ".css", ".json"):
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if method == "GET":
            self.wfile.write(data)

    # ---- 工程落盘 API
    def _handle_project_api(self, method: str, pathname: str):
        m = PROJECT_API_RE.match(pathname)
        if not m:
            return self._send_json(404, {"error": "not found"})
        pid = unquote(m.group(1))
        if not PROJECT_ID_RE.match(pid):
            return self._send_json(400, {"error": "invalid project id"})
        pdir = PROJECTS_DIR / pid
        pfile = pdir / "project.json"

        if method in ("PUT", "POST"):
            try:
                raw = self._read_body(MAX_BODY)
            except ValueError as exc:
                return self._send_json(413, {"error": str(exc)})
            try:
                data = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                return self._send_json(400, {"error": "invalid json: %s" % exc})
            first = not pdir.exists()
            pdir.mkdir(parents=True, exist_ok=True)
            name = data.get("name") if isinstance(data, dict) else None
            scaffold(pdir, pid, name)
            write_text_lf(pfile, dump_project_json(data))
            return self._send_json(200, {"ok": True, "created": first, "path": "projects/%s/" % pid})

        if method in ("GET", "HEAD"):
            if not pfile.is_file():
                return self._send_json(404, {"error": "not found"})
            data = pfile.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if method == "GET":
                self.wfile.write(data)
            return None

        if method == "DELETE":
            import shutil
            try:
                if pdir.exists():
                    shutil.rmtree(pdir, ignore_errors=False)
                return self._send_json(200, {"ok": True})
            except OSError as exc:
                return self._send_json(500, {"error": str(exc)})

        return self._send_json(405, {"error": "method not allowed"})

    # ---- 二维码（qrcode 库，服务端直接出 PNG dataURL）
    def _handle_qr(self):
        qs = urlparse(self.path).query
        params = {}
        for part in qs.split("&"):
            if not part:
                continue
            k, _, v = part.partition("=")
            params[unquote(k)] = unquote(v)
        text = params.get("text") or ""
        if not text:
            return self._send_json(400, {"error": "缺少 text 参数"})
        try:
            import qrcode
            from qrcode.constants import ERROR_CORRECT_M
        except ImportError:
            return self._send_json(500, {"error": "服务端未安装 qrcode 依赖，请执行 pip install qrcode"})
        try:
            size = int(params.get("size") or 320)
        except ValueError:
            size = 320
        size = min(800, max(120, size))
        qr = qrcode.QRCode(error_correction=ERROR_CORRECT_M, border=1)
        qr.add_data(text)
        qr.make(fit=True)
        modules = qr.modules_count + qr.border * 2
        box = max(1, size // modules)
        img = qr.make_image(fill_color="black", back_color="white")
        try:
            img = img.resize((modules * box, modules * box))
        except Exception:
            pass
        import io
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        return self._send_json(200, {"dataUrl": data_url})

    # ---- AI 生图代理
    def _forward(self, method: str, url: str, headers: dict, body: bytes | None, timeout: float):
        req = Request(url, data=body, headers=headers, method=method)
        with urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()

    def _handle_ai_test(self):
        try:
            body = json.loads(self._read_body(MAX_AI_BODY) or b"{}")
        except (ValueError, json.JSONDecodeError):
            body = {}
        base = str(body.get("baseUrl") or "").strip().rstrip("/")
        key = body.get("apiKey")
        if not base or not key:
            return self._send_json(200, {"status": 0, "error": "缺少接口地址或 API Key"})
        try:
            status, _ = self._forward("GET", base + "/models", {"Authorization": "Bearer " + key}, None, 10)
            return self._send_json(200, {"status": status})
        except Exception as exc:
            return self._send_json(200, {"status": 0, "error": str(exc)})

    def _handle_ai_generate(self):
        try:
            body = json.loads(self._read_body(MAX_AI_BODY) or b"{}")
        except (ValueError, json.JSONDecodeError):
            return self._send_json(400, {"error": "invalid json"})
        base = str(body.get("baseUrl") or "").strip().rstrip("/")
        key = body.get("apiKey")
        model = body.get("model")
        if not base or not key or not model:
            return self._send_json(400, {"error": "缺少接口地址、API Key 或模型名"})

        payload = {"model": model, "prompt": str(body.get("prompt") or "")}
        try:
            n = int(body.get("n") or 1)
            if n > 1:
                payload["n"] = n
        except (TypeError, ValueError):
            pass
        if body.get("size"):
            payload["size"] = body["size"]

        try:
            status, raw = self._forward(
                "POST",
                base + "/images/generations",
                {"Content-Type": "application/json", "Authorization": "Bearer " + key},
                json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                120,
            )
        except Exception as exc:
            return self._send_json(502, {"error": "上游请求失败：%s" % exc})

        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return self._send_json(502, {"error": "上游返回非 JSON（HTTP %s）" % status})

        if not (200 <= status < 300):
            err = data.get("error") if isinstance(data, dict) else None
            msg = (err.get("message") if isinstance(err, dict) else err) or raw[:200].decode("utf-8", "replace")
            return self._send_json(status, {"error": str(msg)})

        out = []
        for item in (data.get("data") or []) if isinstance(data, dict) else []:
            if not isinstance(item, dict):
                continue
            if item.get("b64_json"):
                out.append({"b64_json": item["b64_json"]})
            elif item.get("url"):
                try:
                    _, buf = self._forward("GET", item["url"], {}, None, 60)
                    out.append({"b64_json": base64.b64encode(buf).decode("ascii")})
                except Exception as exc:
                    sys.stderr.write("[generate] 图片下载失败：%s\n" % exc)
        if not out:
            return self._send_json(502, {"error": "API 未返回可用图片"})
        return self._send_json(200, {"data": out})


class IdeServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False  # 端口固定：被占用就明确报错，不静默换端口


def start_server(port: int, host: str = "0.0.0.0", verbose: bool = False) -> IdeServer:
    """起 HTTP 服务。默认绑 0.0.0.0，
    真机扫码预览必须能从手机访问局域网 IP。"""
    IdeHandler.verbose = verbose
    httpd = IdeServer((host, port), IdeHandler)
    t = threading.Thread(target=httpd.serve_forever, name="ide-http", daemon=True)
    t.start()
    return httpd


# ---------------------------------------------------------------- 桌面壳子

def run_window(url: str, width: int, height: int, devtools: bool = False,
               profile: Path | None = None) -> None:
    """用 PySide6 + QtWebEngine 开内嵌 Chromium 窗口。

    不依赖系统浏览器，也不依赖 WebView2：Qt 自带 Chromium 内核，
    用户数据目录独立，localStorage / IndexedDB 照常持久化。
    """
    try:
        from PySide6.QtCore import Qt, QTimer, QUrl
        from PySide6.QtGui import QIcon, QKeySequence, QShortcut
        from PySide6.QtWidgets import QApplication, QMenu
        from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile
        from PySide6.QtWebEngineWidgets import QWebEngineView
    except ImportError:
        print("[shell] 未安装 PySide6，改用系统默认浏览器打开", file=sys.stderr)
        import webbrowser
        webbrowser.open(url)
        while True:
            time.sleep(3600)

    profile = Path(profile) if profile else PROFILE_DIR
    profile.mkdir(parents=True, exist_ok=True)
    print(f"[shell] QtWebEngine 数据目录: {profile}")

    app = QApplication.instance() or QApplication(sys.argv)
    app.setApplicationName("123IDE")
    icon = ROOT / "favicon.ico"
    if icon.is_file():
        app.setWindowIcon(QIcon(str(icon)))

    qprofile = QWebEngineProfile("123IDE", app)
    qprofile.setPersistentStoragePath(str(profile / "storage"))
    qprofile.setCachePath(str(profile / "cache"))
    qprofile.setPersistentCookiesPolicy(QWebEngineProfile.PersistentCookiesPolicy.ForcePersistentCookies)

    popups: list[QWebEngineView] = []      # 持有引用，防止弹出窗口被 Python GC 回收

    # 兜底设计尺寸：前端未在 URL 带 dw/dh 时按工程默认的 390×867 竖版
    DESIGN_W, DESIGN_H = 390, 867

    def _debug_design_size(query: str) -> tuple[int, int]:
        """从 /app-debug/open/<id>?dw=390&dh=867 读取工程的实际设计尺寸。"""
        try:
            qs = parse_qs(query or "")
            dw = int(float(qs.get("dw", [""])[0]))
            dh = int(float(qs.get("dh", [""])[0]))
            if dw > 0 and dh > 0:
                return dw, dh
        except (TypeError, ValueError):
            pass
        return DESIGN_W, DESIGN_H

    def _debug_client_size(dw: int, dh: int) -> tuple[int, int]:
        """调试窗口客户区尺寸：按工程设计比例，尽量放大到屏幕可用区域。

        设计尺寸（如 390×867）只是最小可视基准，不是窗口上限；
        按设计宽高比放大后，预览等比铺满、四边无黑边，控件也不会被拉伸变形。
        窗口比例由用户手动改变时，前端 expand 适配会扩展画布继续铺满。
        """
        screen = QApplication.primaryScreen()
        avail = screen.availableGeometry() if screen else None
        if avail is None or avail.width() <= 0 or avail.height() <= 0:
            return dw, dh
        # 预留标题栏/边框/任务栏余量，避免窗口超出屏幕被系统压缩尺寸
        k = min(avail.width() * 0.96 / dw, avail.height() * 0.90 / dh)
        k = max(k, 0.4)                     # 下限：屏幕极小时也保留可用窗口
        return max(1, round(dw * k)), max(1, round(dh * k))

    def _fit_debug_client_area(v: QWebEngineView, dw: int, dh: int) -> None:
        """把窗口客户区（不含标题栏/边框）精确设成目标尺寸。

        目标尺寸按设计宽高比放大到屏幕可用区域；前端 expand 适配据此铺满。
        窗口外框含标题栏和边框，直接用客户区尺寸开窗会矮一截，
        故这里补上 frameGeometry 与 geometry 的差值。
        """
        want_w, want_h = _debug_client_size(dw, dh)
        extra_w = v.frameGeometry().width() - v.geometry().width()
        extra_h = v.frameGeometry().height() - v.geometry().height()
        v.resize(want_w + max(0, extra_w), want_h + max(0, extra_h))

    class IdeWebPage(QWebEnginePage):
        """主页面导航拦截：同源 /app-debug/ 路径弹出独立调试窗口。

        Qt 内核 window.open 的 createWindow 接管在 PySide6 下不生效
        （返回的页面不会被导航），自定义 scheme 又不触发导航回调，
        故前端把主页面导航到 /app-debug/open/<场景id>，这里拦截、
        弹窗加载 index.html?__debugview=<场景id>、并拒绝本次导航。"""

        def acceptNavigationRequest(self, url_, ntype, is_main_frame):
            path = url_.path()
            if is_main_frame and path.startswith("/app-debug"):
                scene_id = path.rstrip("/").split("/")[-1] if path.count("/") >= 3 else ""
                self._open_debug_popup(scene_id, _debug_design_size(url_.query()))
                return False                     # 拦截，编辑器页面保持原状
            return super().acceptNavigationRequest(url_, ntype, is_main_frame)

        def _open_debug_popup(self, scene_id, design_size):
            dw, dh = design_size
            v = QWebEngineView()
            v.setPage(IdeWebPage(qprofile, v))     # 弹窗里再开窗同样支持
            v.setWindowTitle("123IDE 调试")
            if icon.is_file():
                v.setWindowIcon(QIcon(str(icon)))
            # 窗口按工程设计宽高比尽量放大到屏幕；前端 expand 适配把画布铺满
            win_w, win_h = _debug_client_size(dw, dh)
            v.resize(win_w, win_h)
            for seq in ("F5", "Ctrl+R"):
                sc = QShortcut(QKeySequence(seq), v)
                sc.activated.connect(v.reload)
            popups.append(v)
            v.load(QUrl(f"{url}?__debugview={scene_id}" if scene_id else url))
            v.show()
            # 显示后才有真实边框/标题栏尺寸：先立刻校正一次，页面加载完再补一次，
            # 避免个别 DPI 缩放下首次读到的 frameGeometry 还没算上标题栏
            def _apply_fit(_=None):
                _fit_debug_client_area(v, dw, dh)
                # 居中到屏幕，避免默认出现在左上角
                screen = QApplication.primaryScreen()
                if screen:
                    avail = screen.availableGeometry()
                    g = v.frameGeometry()
                    v.move(avail.x() + (avail.width() - g.width()) // 2,
                           avail.y() + (avail.height() - g.height()) // 2)
            QTimer.singleShot(0, _apply_fit)
            QTimer.singleShot(120, _apply_fit)

    view = QWebEngineView()
    view.setPage(IdeWebPage(qprofile, view))
    view.setWindowTitle("123IDE")
    if icon.is_file():
        view.setWindowIcon(QIcon(str(icon)))

    # 窗口级浏览器功能：QtWebEngine 默认没有 F5 / 右键刷新
    for seq in ("F5", "Ctrl+R"):
        sc = QShortcut(QKeySequence(seq), view)
        sc.activated.connect(view.reload)
    view.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)

    def _on_context_menu(pos):
        menu = QMenu(view)
        menu.addAction("重新加载\tF5", view.reload)
        menu.exec(view.mapToGlobal(pos))

    view.customContextMenuRequested.connect(_on_context_menu)

    view.resize(width, height)
    view.load(QUrl(url))

    if devtools:
        dev = QWebEngineView()
        view.page().setDevToolsPage(dev.page())
        dev.setWindowTitle("123IDE DevTools")
        dev.resize(1100, 760)
        dev.show()

    view.show()
    app.exec()


# ---------------------------------------------------------------- 入口

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="123IDE —— Python 固定壳子")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT") or DEFAULT_PORT),
                    help="固定端口，默认 8123（换端口等于换 origin，工程库会变空）")
    ap.add_argument("--browser", action="store_true", help="只起服务并用系统默认浏览器打开")
    ap.add_argument("--no-window", action="store_true", help="只起服务，不开窗口")
    ap.add_argument("--devtools", action="store_true", help="打开浏览器开发者工具")
    ap.add_argument("--host", default="0.0.0.0",
                    help="监听地址，默认 0.0.0.0（手机扫码预览需要）；仅本机用可传 127.0.0.1")
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--verbose", action="store_true", help="打印每个 HTTP 请求")
    ap.add_argument("--profile", default=None,
                    help="QtWebEngine 用户数据目录（默认 LOCALAPPDATA\\IdleGameIDE\\qt-profile）")
    args = ap.parse_args(argv)

    port = args.port
    url = f"http://127.0.0.1:{port}/index.html"
    httpd = None

    # 开窗口的实例必须独占 profile；只起服务的模式（--no-window / --browser）不需要
    wants_window = not (args.no_window or args.browser)
    lock = acquire_single_instance_lock() if wants_window else None
    if wants_window and lock is None:
        # 有名互斥体只在持有进程存活期间存在，拿不到就说明已有实例在跑
        print("[shell] 已经有一个「123IDE」窗口在运行了。", file=sys.stderr)
        _notify_already_running()
        return 3

    if port_in_use(port):
        if is_our_server(port):
            print(f"[shell] 端口 {port} 上已有 IDE 服务器在跑，直接复用（单实例）")
        else:
            print(f"[shell] 端口 {port} 被其他程序占用，无法固定 origin。", file=sys.stderr)
            print("        请释放该端口，或改用 --port（注意：换端口会导致 localStorage 工程库不互通）。",
                  file=sys.stderr)
            return 2
    else:
        try:
            httpd = start_server(port, args.host, args.verbose)
        except OSError as exc:
            print(f"[shell] 启动服务失败：{exc}", file=sys.stderr)
            return 2
        print(f"[shell] IDE 服务器已启动: {url}")
        print(f"[shell] 资源目录: {ROOT}")
        print(f"[shell] 工程落盘目录: {PROJECTS_DIR}")

    try:
        if args.no_window:
            while True:
                time.sleep(3600)
        elif args.browser:
            import webbrowser
            webbrowser.open(url)
            while True:
                time.sleep(3600)
        else:
            run_window(url, args.width, args.height, args.devtools,
                       profile=args.profile)
    except KeyboardInterrupt:
        pass
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        if lock is not None:
            try:
                lock.close()
            except OSError:
                pass
        print("[shell] 已退出")
    return 0


if __name__ == "__main__":
    sys.exit(main())
