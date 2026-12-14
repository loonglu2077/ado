# -*- coding: utf-8 -*-
"""运行时清单的单一来源。

为什么需要这个模块
------------------
「游戏运行包」需要哪些脚本，原本写在三个地方：

    web/index.html     <script src> 标签（26 个，含编辑器专用的）
    web/js/toolbar.js  RUNTIME 数组（8 个，打包时内联）
    shell.py           game_index_html() 里的 <script src>（9 个，落盘脚手架）

三者没有任何校验保证一致。漏改的症状极难查：IDE 里预览正常
（index.html 引了），部署出去的工程白屏（shell.py 模板没引）。

现在唯一来源是 web/runtime.json，上面三处都从这里读。

「运行时最小环境」也同理：State / sceneByName / startScene / toast
这四样原本在 shell.py 和 toolbar.js 里各抄了一份，改一处就导致
IDE 预览与导出产物行为不一致。现在统一在 web/js/runtime-boot.js。

注意 boot 只进产物、不进 IDE：
IDE 有完整 state.js 提供同名实现（带 dirty 标记/自动保存等），
同时加载会因 `const State` 重复声明而报错。

打包后的路径问题
----------------
本模块不自己推断 web/ 在哪，由调用方传入：源码版传仓库的 web/，
打包版传 shell.py 的 _resource_dir()（exe 同目录的 web/ 或 _MEIPASS）。
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_WEB_DIR = ROOT / "web"


def load(web_dir: Path | str | None = None) -> dict:
    """读取并校验运行时清单。

    返回 {"boot": "js/runtime-boot.js", "files": [...]}。
    文件缺失或格式不对时抛 ValueError——这是构建期错误，
    静默降级只会产出跑不起来的游戏包。
    """
    web = Path(web_dir) if web_dir is not None else DEFAULT_WEB_DIR
    manifest = web / "runtime.json"
    if not manifest.is_file():
        raise ValueError("找不到运行时清单：%s" % manifest)

    data = json.loads(manifest.read_text(encoding="utf-8"))
    boot = data.get("boot")
    files = data.get("files")
    if not isinstance(boot, str) or not isinstance(files, list) or not files:
        raise ValueError("runtime.json 格式不对：需要 boot 字符串与非空 files 数组")

    for rel in [boot] + files:
        if not (web / rel).is_file():
            raise ValueError("runtime.json 指向的文件不存在：%s" % rel)
    return {"boot": boot, "files": files}


def script_tags(web_dir: Path | str | None = None, prefix: str = "") -> str:
    """产物里需要的 <script src> 标签，每行一个。

    prefix 用于相对路径：落盘的工程目录在 projects/<id>/ 下，
    回到 web/ 需要 ../../；ZIP 产物同目录，用空串。
    """
    data = load(web_dir)
    return "\n".join(
        '<script src="%s%s"></script>' % (prefix, rel) for rel in data["files"]
    )
