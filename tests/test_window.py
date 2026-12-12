# -*- coding: utf-8 -*-
"""窗口冒烟测试：真实启动 WebView2 窗口，检查页面加载 + localStorage 跨启动持久化。
用法：python tests/test_window.py write   /   python tests/test_window.py read
"""
import json
import pathlib
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import shell  # noqa: E402

MODE = sys.argv[1] if len(sys.argv) > 1 else "read"
PORT = 8123
result = {}

httpd = None
if not shell.port_in_use(PORT):
    httpd = shell.start_server(PORT, "127.0.0.1")

import webview  # noqa: E402


def probe(window):
    time.sleep(3.0)
    try:
        title = window.evaluate_js("document.title")
        has_app = window.evaluate_js("!!document.getElementById('app')")
        topbar = window.evaluate_js("!!document.getElementById('topbar')")
        tool_count = window.evaluate_js("document.querySelectorAll('[data-tool]').length")
        if MODE == "write":
            window.evaluate_js("localStorage.setItem('__shell_probe', 'persist-ok')")
            time.sleep(0.8)
            stored = window.evaluate_js("localStorage.getItem('__shell_probe')")
        else:
            stored = window.evaluate_js("localStorage.getItem('__shell_probe')")
        # 服务是否可用（同源同步 XHR；evaluate_js 不会 await Promise）
        lanip = window.evaluate_js(
            "(function(){try{var x=new XMLHttpRequest();x.open('GET','/api/lanip',false);x.send();"
            "return x.status+' '+x.responseText;}catch(e){return 'ERR:'+e}})()"
        )
        # 端到端保存：模拟 IDE 的工程落盘（PUT project.json）
        save = window.evaluate_js(
            "(function(){try{var body=JSON.stringify({id:'pjt_winprobe',name:'窗口冒烟',"
            "designW:750,designH:1334,scenes:[{id:'s1',name:'主场景',isStart:true,nodes:[]}]});"
            "var x=new XMLHttpRequest();x.open('PUT','api/projects/pjt_winprobe',false);"
            "x.setRequestHeader('Content-Type','application/json');x.send(body);"
            "return x.status+' '+x.responseText;}catch(e){return 'ERR:'+e}})()"
        )
        # 前端依赖必须全部本地就绪（vendor/，无 CDN、无 node_modules）
        pixi = window.evaluate_js("typeof PIXI !== 'undefined' && !!PIXI.Application")
        bad_res = window.evaluate_js(
            "(function(){var b=performance.getEntriesByType('resource')"
            ".map(function(e){return e.name})"
            ".filter(function(n){return n.indexOf('node_modules')>=0||"
            "n.indexOf('jsdelivr')>=0||n.indexOf('unpkg')>=0||n.indexOf('cdn.')>=0});"
            "return b.join(' | ');})()"
        )
        # 工具页 anim_tween 依赖 JSZip（内嵌在 text/plain 块里，走 iframe srcdoc 加载）
        window.evaluate_js("openTool('anim_tween.html','补间动画')")
        time.sleep(1.5)
        jszip = window.evaluate_js(
            "(function(){var f=document.getElementById('toolWorkspaceFrame');"
            "try{return typeof f.contentWindow.JSZip;}catch(e){return 'ERR:'+e}})()"
        )
        window.evaluate_js("closeTool()")
        result.update(title=title, has_app=has_app, topbar=topbar, tool_count=tool_count,
                      stored=stored, lanip=lanip, save=save,
                      pixi=pixi, jszip=jszip, bad_res=bad_res)
    except Exception as exc:  # noqa: BLE001
        result["error"] = repr(exc)
    finally:
        window.destroy()


window = webview.create_window(
    "放置游戏 IDE", "http://127.0.0.1:%d/index.html" % PORT,
    width=1440, height=900, min_size=(960, 620), background_color="#0b0e17",
)
webview.start(probe, window, gui="edgechromium", private_mode=False,
              storage_path=str(ROOT / ".shell-profile"))

print(json.dumps(result, ensure_ascii=False, indent=2))
if httpd:
    httpd.shutdown()

ok = (result.get("title") == "放置游戏 IDE" and result.get("has_app") and result.get("topbar")
      and result.get("pixi") and result.get("jszip") == "function"
      and result.get("bad_res") == "" and result.get("stored") == "persist-ok")
print("RESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
