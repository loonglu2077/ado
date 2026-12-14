# -*- coding: utf-8 -*-
"""shell.py 的自检脚本：路由、脚手架、路径穿越、工程 CRUD。
用法：python tests/test_shell.py
"""
import importlib.util
import json
import pathlib
import sys
import tempfile
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("shell", str(ROOT / "shell.py"))
shell = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shell)

tmp = pathlib.Path(tempfile.mkdtemp(prefix="ide_shell_test_"))
shell.PROJECTS_DIR = tmp

PORT = 8129
srv = shell.start_server(PORT, "127.0.0.1")
base = "http://127.0.0.1:%d" % PORT
fails = []


def req(path, method="GET", data=None):
    r = urllib.request.Request(base + path, data=data, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def check(name, cond, extra=""):
    print(("  OK   " if cond else "  FAIL ") + name + ("  " + extra if extra else ""))
    if not cond:
        fails.append(name)


print("[1] 静态文件")
s, b = req("/")
check("GET / 返回 IDE 首页", s == 200 and "123IDE".encode("utf-8") in b, "status=%d len=%d" % (s, len(b)))
s, b = req("/index.html")
check("GET /index.html", s == 200 and len(b) > 400000, "len=%d" % len(b))
s, b = req("/js/main.js")
check("GET /js/main.js", s == 200 and b[:10].startswith(b"/*"))
s, b = req("/css/style.css")
check("GET /css/style.css", s == 200 and len(b) > 10000, "len=%d" % len(b))
s, b = req("/vendor/pixi.min.js")
check("GET vendor/pixi.min.js（打包用）", s == 200 and len(b) > 700000, "len=%d" % len(b))
s, b = req("/vendor/jszip.min.js")
check("GET vendor/jszip.min.js（ZIP 打包用）", s == 200 and len(b) > 90000, "len=%d" % len(b))
s, b = req("/favicon.ico")
check("GET /favicon.ico", s == 200)

print("[2] 路径穿越防护")
for bad in ["/../shell.py", "/%2e%2e/shell.py", "/js/../../shell.py", "/..%2fshell.py"]:
    s, b = req(bad)
    check("拒绝 %s" % bad, s in (403, 404), "status=%d" % s)

print("[3] 系统接口")
s, b = req("/api/lanip")
j = json.loads(b)
check("GET /api/lanip", s == 200 and j.get("port") == PORT, str(j))
s, b = req("/api/qr?text=http://127.0.0.1:8123/index.html&size=240")
j = json.loads(b)
check("GET /api/qr 返回 PNG dataURL", s == 200 and j["dataUrl"].startswith("data:image/png;base64,"), str(len(j["dataUrl"])))
s, b = req("/api/qr")
check("GET /api/qr 缺 text 报 400", s == 400)

print("[4] 工程落盘 API")
proj = {
    "id": "pjt_pytest",
    "name": "Python 壳子测试",
    "designW": 750,
    "designH": 1334,
    "scenes": [{"id": "s1", "name": "主场景", "isStart": True, "nodes": []}],
    "variables": [{"id": "v1", "name": "金币", "value": 0}],
    "中文键": "中文值",
}
s, b = req("/api/projects/pjt_pytest", "PUT", json.dumps(proj, ensure_ascii=False).encode("utf-8"))
j = json.loads(b)
check("PUT 新建工程", s == 200 and j.get("created") is True and j.get("path") == "projects/pjt_pytest/", str(j))
d = tmp / "pjt_pytest"
check("生成 index.html", (d / "index.html").is_file())
check("生成 README.txt", (d / "README.txt").is_file())
check("生成 assets/ 与 scripts/", (d / "assets").is_dir() and (d / "scripts").is_dir())
check("复制内置脚本 7 个", len(list((d / "scripts").glob("*.js"))) == len(list((ROOT / "web" / "scripts").glob("*.js"))),
      "%d 个" % len(list((d / "scripts").glob("*.js"))))
raw_index = (d / "index.html").read_bytes()
# 断言行为而非字节数：模板随功能演进会变长，硬编码长度只会变成噪音
expect_index = shell.game_index_html().encode("utf-8")
check("index.html 为 LF 且与模板逐字节一致",
      raw_index.count(b"\r\n") == 0 and raw_index == expect_index,
      "%d 字节（模板 %d 字节）" % (len(raw_index), len(expect_index)))
saved = (d / "project.json").read_text(encoding="utf-8")
check("project.json 中文不转义", "中文键" in saved and "\\u002ed" not in saved.replace("\\u4e2d", "\\u002ed"))
check("project.json 2 空格缩进", saved.splitlines()[1].startswith('  "'))

print("[4b] 运行时清单单一来源")
# 运行时脚本清单只在 web/runtime.json 里写一份，shell.py 的脚手架与
# web/js/toolbar.js 的打包逻辑都从它读。这里守的是「清单与产物脱节」：
# 产物里少引一个脚本，IDE 预览正常但导出的工程白屏，且不会有任何报错。
import runtime_manifest  # noqa: E402  （shell.py 导入时已把仓库根补进 sys.path）
rt = runtime_manifest.load()
check("runtime.json 可读且文件都存在", bool(rt["boot"]) and len(rt["files"]) > 0,
      "boot=%s, %d 个脚本" % (rt["boot"], len(rt["files"])))
boot_src = (ROOT / "web" / rt["boot"]).read_text(encoding="utf-8")
check("runtime-boot.js 定义了 State/sceneByName/startScene/toast",
      all(("const State" if n == "State" else "function " + n) in boot_src
          for n in ["State", "sceneByName", "startScene", "toast"]))
check("脚手架产物内联了 boot 源码", "function sceneByName" in expect_index.decode("utf-8"))
check("脚手架产物引用了清单里每个脚本",
      all(('src="../../%s"' % f) in expect_index.decode("utf-8") for f in rt["files"]))
# boot 只进产物、不进 IDE：两边都有 const State，同时加载会重复声明报错
ide_index = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
check("IDE 的 index.html 不加载 runtime-boot.js",
      rt["boot"] not in ide_index,
      "（会与 state.js 的 const State 冲突）")
# 运行时脚本必须都能被 IDE 加载，否则打包时 fetch 会 404
check("清单里的脚本 IDE 也引用了",
      all(f in ide_index for f in rt["files"]))

s, b = req("/api/projects/pjt_pytest")
j = json.loads(b)
check("GET 读回工程", s == 200 and j["中文键"] == "中文值")

s, b = req("/api/projects/pjt_pytest", "PUT", json.dumps(proj, ensure_ascii=False).encode("utf-8"))
check("重复 PUT 幂等（created=false）", json.loads(b).get("created") is False)

# 用户改过的 index.html 会被 IDE 托管刷新（保证运行入口始终是最新格式）
(d / "index.html").write_text("手改内容", encoding="utf-8")
req("/api/projects/pjt_pytest", "PUT", json.dumps(proj, ensure_ascii=False).encode("utf-8"))
check("index.html 由 IDE 托管重写", (d / "index.html").read_bytes() == raw_index)

# 用户脚本不被覆盖
user_js = d / "scripts" / "patrol.js"
user_js.write_text("// 我改过的脚本", encoding="utf-8")
req("/api/projects/pjt_pytest", "PUT", json.dumps(proj, ensure_ascii=False).encode("utf-8"))
check("用户脚本不被覆盖", user_js.read_text(encoding="utf-8") == "// 我改过的脚本")

print("[4c] 自动生成的示例工程不落盘")
# 首次进入（localStorage 空）会生成示例工程。它不该落盘到 projects/<id>/：
# 用户还没碰过它，落盘只会在磁盘上堆出从没创建过的空工程目录。
# 闸门在 web/js/projects.js 的 _fsSave()，标记在 web/js/state.js 的 AUTO_ID_KEY。
# 标记必须存独立的 localStorage key，不能挂在工程对象上——否则会跟着导出进
# project.json / 游戏包 / ZIP 产物，而且撤销快照会把它带回来。
_state_js = (ROOT / "web" / "js" / "state.js").read_text(encoding="utf-8")
_projects_js = (ROOT / "web" / "js" / "projects.js").read_text(encoding="utf-8")
_data_js = (ROOT / "web" / "js" / "data.js").read_text(encoding="utf-8")
check("state.js 用独立 key 记录自动生成的工程", "AUTO_ID_KEY" in _state_js
      and "localStorage.setItem(AUTO_ID_KEY" in _state_js)
check("工程对象里没有 autoCreated 字段", "autoCreated" not in _data_js,
      "（挂工程对象上会泄漏进导出产物）")
check("_fsSave 会跳过未改动的示例工程",
      "isAutoCreatedProject()" in _projects_js and "_fsSave" in _projects_js)
check("markDirty 会撤销自动生成标记",
      "clearAutoCreated();" in _state_js.split("function markDirty")[1][:400])
check("改名会撤销自动生成标记",
      "clearAutoCreated();" in _projects_js.split("rename(id)")[1][:1400])

print("[5] 工具页源文件与内嵌块一致")
# 工具页只在 tools/toolpages/ 下编辑，再由 build_toolpages.py 注入 index.html。
# 这里守的是「忘了跑 build」这个最常见的失误：改了源文件却没注入，
# 编辑器里看到的还是旧页面，而且不会有任何报错。
_spec = importlib.util.spec_from_file_location(
    "build_toolpages", str(ROOT / "tools" / "build_toolpages.py")
)
_btp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_btp)
check("tools/toolpages/ 与 index.html 内嵌块一致", _btp.do_check(verbose=False) == 0)

print("[6] 错误处理")
s, b = req("/api/projects/pjt_pytest", "PUT", b"{bad json")
check("非法 JSON 报 400", s == 400, b[:60].decode("utf-8", "replace"))
s, b = req("/api/projects/bad.id")
check("非法工程 ID 报 400", s == 400, b[:60].decode("utf-8", "replace"))
s, b = req("/api/projects/notexist")
check("不存在工程报 404", s == 404)
s, b = req("/api/nothing")
check("未知 API 报 404", s == 404)
s, b = req("/api/projects/pjt_pytest", "DELETE")
check("DELETE 删除工程目录", s == 200 and not d.exists(), b[:40].decode("utf-8", "replace"))

srv.shutdown()
srv.server_close()

print()
if fails:
    print("失败 %d 项：%s" % (len(fails), fails))
    sys.exit(1)
print("全部通过")
