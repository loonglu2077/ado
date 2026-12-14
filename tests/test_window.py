# -*- coding: utf-8 -*-
"""窗口冒烟测试：真实启动 PySide6 + QtWebEngine 窗口，检查页面加载与 localStorage 跨启动持久化。

用法：
    python tests/test_window.py write   # 写入探针后退出
    python tests/test_window.py read    # 再启动一次，验证上次写入还在

两次运行共用 .test-profile/，所以第二次能读到第一次写的值——
这就是「关掉再开，工程不丢」的端到端证据。
"""
import json
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import shell  # noqa: E402

MODE = sys.argv[1] if len(sys.argv) > 1 else "read"
PORT = 8123
PROBE_KEY = "__shell_probe"
PROBE_PROJECT = "pjt_winprobe"
PROFILE = ROOT / ".test-profile"

from PySide6.QtCore import QTimer, QUrl  # noqa: E402
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile  # noqa: E402
from PySide6.QtWebEngineWidgets import QWebEngineView  # noqa: E402
from PySide6.QtWidgets import QApplication  # noqa: E402

result = {}
httpd = None
if not shell.port_in_use(PORT):
    httpd = shell.start_server(PORT, "127.0.0.1")

app = QApplication(sys.argv[:1])

# 独立的持久化 profile：localStorage / IndexedDB 落到磁盘，跨进程保留。
# 必须显式设 PersistentCookiesPolicy，否则 Qt 默认按「关窗即清」处理。
PROFILE.mkdir(parents=True, exist_ok=True)
qprofile = QWebEngineProfile("123IDE-test", app)
qprofile.setPersistentStoragePath(str(PROFILE / "storage"))
qprofile.setCachePath(str(PROFILE / "cache"))
qprofile.setPersistentCookiesPolicy(
    QWebEngineProfile.PersistentCookiesPolicy.ForcePersistentCookies)

view = QWebEngineView()
view.setPage(QWebEnginePage(qprofile, view))
view.resize(1440, 900)


def js(code):
    """同步 XHR 风格的探测片段：runJavaScript 不会 await Promise，必须写成同步 IIFE。"""
    return code


# 同源请求：服务是否可达
LANIP = js("(function(){try{var x=new XMLHttpRequest();x.open('GET','/api/lanip',false);x.send();"
           "return x.status+' '+x.responseText;}catch(e){return 'ERR:'+e}})()")

# 端到端保存：模拟 IDE 把工程落盘（PUT project.json）
SAVE = js("(function(){try{var body=JSON.stringify({id:'%s',name:'窗口冒烟',"
          "designW:750,designH:1334,scenes:[{id:'s1',name:'主场景',isStart:true,nodes:[]}]});"
          "var x=new XMLHttpRequest();x.open('PUT','api/projects/%s',false);"
          "x.setRequestHeader('Content-Type','application/json');x.send(body);"
          "return x.status+' '+x.responseText;}catch(e){return 'ERR:'+e}})()"
          % (PROBE_PROJECT, PROBE_PROJECT))

# 前端依赖必须全部本地就绪（vendor/，无 CDN、无 node_modules）
BAD_RES = js("(function(){var b=performance.getEntriesByType('resource')"
             ".map(function(e){return e.name})"
             ".filter(function(n){return n.indexOf('node_modules')>=0||"
             "n.indexOf('jsdelivr')>=0||n.indexOf('unpkg')>=0||n.indexOf('cdn.')>=0});"
             "return b.join(' | ');})()")

# 工具页 anim_tween 依赖 JSZip（内嵌在 text/plain 块里，走 iframe srcdoc 加载）
JSZIP = js("(function(){var f=document.getElementById('toolWorkspaceFrame');"
           "try{return typeof f.contentWindow.JSZip;}catch(e){return 'ERR:'+e}})()")

# (结果键, JS, 执行后等待毫秒)
if MODE == "write":
    STEPS = [
        ("title", "document.title", 0),
        ("has_app", "!!document.getElementById('app')", 0),
        ("topbar", "!!document.getElementById('topbar')", 0),
        ("tool_count", "String(document.querySelectorAll('[data-tool]').length)", 0),
        ("_set", "localStorage.setItem('%s','persist-ok')" % PROBE_KEY, 800),
        ("stored", "localStorage.getItem('%s')" % PROBE_KEY, 0),
        ("lanip", LANIP, 0),
        ("save", SAVE, 0),
        ("pixi", "typeof PIXI !== 'undefined' && !!PIXI.Application", 0),
        ("bad_res", BAD_RES, 0),
        ("_open", "openTool('anim_tween.html','补间动画')", 1500),
        ("jszip", JSZIP, 0),
        ("_close", "closeTool()", 0),
    ]
else:
    STEPS = [
        ("title", "document.title", 0),
        ("has_app", "!!document.getElementById('app')", 0),
        ("topbar", "!!document.getElementById('topbar')", 0),
        ("tool_count", "String(document.querySelectorAll('[data-tool]').length)", 0),
        ("stored", "localStorage.getItem('%s')" % PROBE_KEY, 0),
        ("lanip", LANIP, 0),
        ("save", SAVE, 0),
        ("pixi", "typeof PIXI !== 'undefined' && !!PIXI.Application", 0),
        ("bad_res", BAD_RES, 0),
        ("_open", "openTool('anim_tween.html','补间动画')", 1500),
        ("jszip", JSZIP, 0),
        ("_close", "closeTool()", 0),
    ]


def finish():
    """收尾：删掉探针工程，打印结果，退出事件循环。"""
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:%d/api/projects/%s" % (PORT, PROBE_PROJECT), method="DELETE")
        urllib.request.urlopen(req, timeout=10).read()
    except Exception:  # noqa: BLE001
        pass
    print(json.dumps(result, ensure_ascii=False, indent=2))
    # 先释放页面再退出，否则 Qt 会报
    # "Release of profile requested but WebEnginePage still not deleted"
    page = view.page()
    view.setPage(None)
    view.deleteLater()
    page.deleteLater()
    app.quit()


def run_step(i=0):
    if i >= len(STEPS):
        finish()
        return
    key, code, delay = STEPS[i]

    def done(val):
        if not key.startswith("_"):
            result[key] = val
        QTimer.singleShot(delay, lambda: run_step(i + 1))

    view.page().runJavaScript(code, done)


def on_load(ok):
    if not ok:
        result["error"] = "页面加载失败"
        finish()
        return
    # 给 main.js 的初始化（组件库、工程恢复、PIXI 舞台）留出时间
    QTimer.singleShot(3000, lambda: run_step(0))


view.loadFinished.connect(on_load)
view.load(QUrl("http://127.0.0.1:%d/index.html" % PORT))
view.show()

QTimer.singleShot(60000, finish)      # 兜底：任何一步卡住都不要挂死
app.exec()

# 视图与页面已在 finish() 里释放；app.exec() 返回后不要再碰它们
if httpd:
    httpd.shutdown()

ok = (result.get("title") == "123IDE"
      and result.get("has_app") and result.get("topbar")
      and result.get("pixi") and result.get("jszip") == "function"
      and result.get("bad_res") == ""
      and result.get("stored") == "persist-ok")
print("RESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
