# -*- coding: utf-8 -*-
"""build_exe.py —— 把「123IDE」打成 Windows 可执行程序。

用法：
    python build_exe.py                  # 同时打单文件版（dist/123IDE.exe）与目录版（dist/123IDE/）
    python build_exe.py --only onefile   # 只打单文件版
    python build_exe.py --only onedir    # 只打目录版（启动更快）
    python build_exe.py --clean          # 先清掉 build/ 与 dist/ 再打

产物说明：
    单文件版每次启动会把约 40MB 运行库解到临时目录，首次约 2~4 秒；
    目录版是 exe + _internal 文件夹，双击启动几乎瞬时，适合长期用。
    两版的用户数据都落在 exe 同目录的 projects/ 与 .shell-profile/，
    所以换版本时把这两个目录一起带走即可，工程不会丢。

打包后的路径策略由 shell.py 的 _resource_dir() / _data_dir() 负责：
    只读资源（index.html / css / js / vendor / scripts）走 sys._MEIPASS；
    可写数据（projects/ / .shell-profile/）走 exe 所在目录。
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


def build(onefile: bool, clean: bool, console: bool = False) -> int:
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
        "--onefile" if onefile else "--onedir",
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

    target = (ROOT / "dist" / f"{APP_NAME}{'-console' if console else ''}.exe") if onefile \
        else (ROOT / "dist" / (APP_NAME + ("-console" if console else "")))
    if not target.exists():
        print(f"[build] 打包失败：未找到 {target}", file=sys.stderr)
        return 1
    size = target.stat().st_size if target.is_file() else sum(
        p.stat().st_size for p in target.rglob("*") if p.is_file()
    )
    print(f"[build] 完成：{target}  ({size / 1048576:.1f} MB)")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="把123IDE 打包成 Windows 可执行程序")
    ap.add_argument("--only", choices=("onefile", "onedir"), default=None,
                    help="只打其中一种；默认单文件版和目录版都打")
    ap.add_argument("--clean", action="store_true", help="打包前清掉 build/ 与 dist/")
    ap.add_argument("--console", action="store_true", help="保留控制台窗口，用于排查启动问题")
    args = ap.parse_args(argv)
    modes = [True, False] if args.only is None else [args.only == "onefile"]
    for idx, onefile in enumerate(modes):
        # --clean 只对第一个构建生效，否则后一次会把前一次的产物删掉
        code = build(onefile=onefile, clean=args.clean and idx == 0, console=args.console)
        if code:
            return code
    return 0


if __name__ == "__main__":
    sys.exit(main())
