# -*- coding: utf-8 -*-
"""build_exe.py —— 把「123IDE」打成 Windows 目录版可执行程序。

用法：
    python build_exe.py          # 产出目录版 dist/123IDE/（exe + _internal）
    python build_exe.py --clean  # 先清掉 build/ 与 dist/ 再打

产物说明：
    只产出目录版：exe + _internal 文件夹，双击启动几乎瞬时。
    单文件版已废弃（QtWebEngine 下体积大且每次启动都要解压，没有收益）。
    可写数据落在 exe 同目录的 projects/；窗口 profile 在
    %LOCALAPPDATA%\\IdleGameIDE\\qt-profile\\，换版本时把这两处一起带走即可。

打包后的路径策略由 shell.py 的 _resource_dir() / _data_dir() 负责：
    只读资源（index.html / css / js / vendor / scripts）走 sys._MEIPASS；
    可写数据（projects/）走 exe 所在目录。
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP_NAME = "123IDE"

# 只读资源：(源, 包内目标目录)
DATA_DIRS = [
    ("index.html", "."),
    ("favicon.ico", "."),
    ("css", "css"),
    ("js", "js"),
    ("vendor", "vendor"),
    ("scripts", "scripts"),
]

# 运行时才 import 的模块，PyInstaller 静态分析扫不到，必须显式声明
HIDDEN_IMPORTS = [
    "PySide6.QtWebEngineWidgets",
    "PySide6.QtWebEngineCore",
    "PySide6.QtWebChannel",
    "qrcode",
    "qrcode.constants",
    "qrcode.image.pil",
    "PIL",
    "PIL.Image",
]


def build(clean: bool, console: bool = False) -> int:
    try:
        import PyInstaller.__main__
    except ImportError:
        print("[build] 未安装 pyinstaller，请先执行： pip install pyinstaller", file=sys.stderr)
        return 2

    if clean:
        for d in ("build", "dist"):
            p = ROOT / d
            if p.is_dir():
                shutil.rmtree(p)
                print(f"[build] 已清理 {p}")

    # PyInstaller 的 --clean 会先删掉 workpath 下的子目录，却不负责重建，
    # 紧接着写 base_library.zip 时就 FileNotFoundError。这里自己先建好。
    (ROOT / "build" / APP_NAME).mkdir(parents=True, exist_ok=True)

    args = [
        str(ROOT / "shell.py"),
        "--name", APP_NAME if not console else APP_NAME + "-console",
        "--noconfirm",
        "--clean",
        "--console" if console else "--windowed",   # 控制台版仅用于排查启动问题
        "--icon", str(ROOT / "favicon.ico"),
        "--distpath", str(ROOT / "dist"),
        "--workpath", str(ROOT / "build"),
        "--specpath", str(ROOT / "build"),
        "--onedir",
    ]
    for src, dest in DATA_DIRS:
        path = ROOT / src
        if not path.exists():
            print(f"[build] 警告：资源缺失 {src}", file=sys.stderr)
            continue
        args += ["--add-data", f"{path};{dest}"]
    for mod in HIDDEN_IMPORTS:
        args += ["--hidden-import", mod]

    print("[build] PyInstaller 开始打包…")
    print("[build] " + " ".join(args[:1] + args[1:3]))
    try:
        PyInstaller.__main__.run(args)
    except SystemExit as exc:
        # PyInstaller 内部会 sys.exit()；构建成功时它也可能带非 0 码出来，
        # 所以这里不看退出码，一律以产物是否存在为准（下面统一校验）。
        if exc.code not in (0, None):
            print(f"[build] PyInstaller 退出码 {exc.code}，继续校验产物…")

    target = ROOT / "dist" / (APP_NAME + ("-console" if console else ""))
    if not target.exists():
        print(f"[build] 打包失败：未找到 {target}", file=sys.stderr)
        return 1
    size = sum(p.stat().st_size for p in target.rglob("*") if p.is_file())
    print(f"[build] 完成：{target}  ({size / 1048576:.1f} MB)")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="把123IDE 打包成 Windows 目录版可执行程序")
    ap.add_argument("--clean", action="store_true", help="打包前清掉 build/ 与 dist/")
    ap.add_argument("--console", action="store_true", help="保留控制台窗口，用于排查启动问题")
    args = ap.parse_args(argv)
    return build(clean=args.clean, console=args.console)


if __name__ == "__main__":
    sys.exit(main())
