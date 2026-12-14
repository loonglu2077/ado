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
    只读资源（index.html / css / js / vendor / scripts）优先走 exe 同目录的 web/，
    没有时退回内置解包目录 _MEIPASS；可写数据（projects/）走 exe 所在目录。
    改 web/ 里的网页文件后按 F5 或重开窗口即生效，不需要重新打包外壳。
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP_NAME = "123IDE"

# 只读资源：(源, 包内目标目录)。源全部位于 web/，与 dist/123IDE/web/ 对称
DATA_DIRS = [
    ("web/index.html", "."),
    ("web/favicon.ico", "."),
    ("web/css", "css"),
    ("web/js", "js"),
    ("web/vendor", "vendor"),
    ("web/scripts", "scripts"),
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

    # PyInstaller COLLECT 会整个删掉 dist/<app>/ 再重建，exe 同目录的可写数据
    # projects/（打包版用户的工程）会被连带删掉。先搬到仓库根暂存，打包后放回。
    projects_backup = ROOT / ".dist_projects_backup"
    src_projects = ROOT / "dist" / APP_NAME / "projects"
    had_projects = src_projects.is_dir()
    if had_projects:
        if projects_backup.exists():
            shutil.rmtree(projects_backup)
        shutil.move(str(src_projects), str(projects_backup))
        print(f"[build] 已暂存可写数据 {src_projects} -> {projects_backup}")

    def restore_projects() -> None:
        """把暂存的 projects/ 放回 dist（幂等：已还原过就跳过）。

        PyInstaller COLLECT 会整目录重建 dist/<app>/，暂存期间若构建中途失败，
        原代码只在成功路径还原，用户的工程会滞留在 .dist_projects_backup。
        """
        if not had_projects or not projects_backup.exists():
            return
        dst = ROOT / "dist" / (APP_NAME + ("-console" if console else "")) / "projects"
        if dst.exists():
            return
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(projects_backup), str(dst))
        print(f"[build] 已还原可写数据 {dst}")

    args = [
        str(ROOT / "shell.py"),
        "--name", APP_NAME if not console else APP_NAME + "-console",
        "--noconfirm",
        "--clean",
        "--console" if console else "--windowed",   # 控制台版仅用于排查启动问题
        "--icon", str(ROOT / "web" / "favicon.ico"),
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
        try:
            PyInstaller.__main__.run(args)
        except SystemExit as exc:
            # PyInstaller 内部会 sys.exit()；构建成功时它也可能带非 0 码出来，
            # 所以这里不看退出码，一律以产物是否存在为准（下面统一校验）。
            if exc.code not in (0, None):
                print(f"[build] PyInstaller 退出码 {exc.code}，继续校验产物…")
    except BaseException:
        # 打包失败也必须把暂存的工程数据放回去，否则用户的工程会随备份目录一起丢。
        restore_projects()
        raise

    target = ROOT / "dist" / (APP_NAME + ("-console" if console else ""))
    if not target.exists():
        restore_projects()
        print(f"[build] 打包失败：未找到 {target}", file=sys.stderr)
        return 1

    # 外壳与网页分离：dist 下的 web/ 用目录联接指向仓库 web/。
    # 改网页只改仓库 web/ 一处，F5 即生效；编码不支持联接时退回真实拷贝。
    web_dir = target / "web"
    src_web = ROOT / "web"
    if web_dir.exists():
        subprocess.run(["cmd", "/c", "rmdir", str(web_dir)],
                       capture_output=True)  # 联接用 rmdir 移除，不触达目标目录
        if web_dir.exists():
            shutil.rmtree(web_dir)
    made = subprocess.run(["cmd", "/c", "mklink", "/J", str(web_dir), str(src_web)],
                          capture_output=True, text=True)
    if made.returncode == 0:
        print(f"[build] 网页资源联接：{web_dir} -> {src_web}")
    else:
        shutil.copytree(src_web, web_dir)
        print(f"[build] 网页资源副本：{web_dir}")

    # 还原/初始化可写数据目录，保持与旧 dist 布局一致
    restore_projects()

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
