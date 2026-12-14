@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================
echo   123IDE 正在启动...
echo ============================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [错误] 没有找到 python。
    echo.
    echo 请先安装 Python 3.10+ 并勾选 "Add Python to PATH"：
    echo   https://www.python.org/downloads/
    echo.
    pause
    exit /b 1
)

python -c "import PySide6" >nul 2>nul
if errorlevel 1 (
    echo [提示] 首次运行，正在安装依赖（约 300MB，请耐心等待）...
    echo.
    python -m pip install -r requirements.txt
    if errorlevel 1 (
        echo.
        echo [错误] 依赖安装失败。可尝试国内镜像：
        echo   python -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt
        echo.
        pause
        exit /b 1
    )
    echo.
    echo [完成] 依赖已安装。
    echo.
)

python shell.py %*
if errorlevel 1 (
    echo.
    echo [错误] 启动失败，错误码 %errorlevel%
    echo.
    pause
)
endlocal
