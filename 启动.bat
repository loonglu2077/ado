@echo off
title 123IDE
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 没找到 python，请先安装 Python 3.9+ 并勾选 Add Python to PATH
  pause
  exit /b 1
)

python -c "from PySide6 import QtWebEngineWidgets" >nul 2>nul
if errorlevel 1 (
  echo [提示] 首次运行，正在安装依赖 PySide6 + qrcode + pillow（首次约 300MB） ...
  python -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple PySide6 qrcode pillow
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络或手动执行: python -m pip install PySide6 qrcode pillow
    pause
    exit /b 1
  )
)

python -X utf8 shell.py %*
if errorlevel 1 pause
