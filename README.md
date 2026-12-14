# 123IDE

一个自制的、专做「H5 放置/挂机手游」的可视化 UI 编辑器。

用 Python 桌面壳（PySide6 + QtWebEngine）内嵌 Chromium 跑一个纯静态编辑器，把场景、组件、预制体、行为脚本、A\* 寻路、变量系统可视化地拼出来，再一键「编译」成可直接发布的单文件 HTML 或 zip 游戏包。

## 快速开始

```bat
启动.bat                     :: 双击即用（首次自动装依赖）
python shell.py              :: 等价
python shell.py --browser    :: 只起服务，用系统浏览器打开
python shell.py --devtools   :: 开开发者工具
```

依赖只有三个：`PySide6`、`qrcode`、`pillow`（见 `requirements.txt`）。

## 目录

```
shell.py           Python 壳子：HTTP 服务（:8123）+ QtWebEngine 窗口
build_exe.py       打包成 Windows 目录版 exe
web/               纯静态编辑器（index.html + css/ + js/ + vendor/ + scripts/）
  vendor/          PIXI v8、JSZip，全部本地内置，无 CDN
  scripts/         内置行为脚本模板（7 个）
projects/          用户工程（运行时生成）
tests/             HTTP 层与真实窗口测试
```

## 文档

- [壳子方案.md](壳子方案.md) —— 为什么必须固定 `127.0.0.1:8123`、origin 与数据存储的关系、打包与路径策略、踩坑记录。

## 测试

```bat
python tests\test_shell.py              :: HTTP 层 27 项断言
python tests\test_window.py write       :: 真实窗口写入探针
python tests\test_window.py read        :: 再启动，验证跨进程持久化
```

两个测试都用脚本内 `check()` 累加，末尾打印「全部通过」或「失败 N 项」，不需要 pytest。

## 渲染层

编辑器舞台与预览**全部由 PIXI 渲染**（`web/js/pixi-render.js`，覆盖 38 种控件）。早期那套 DOM 控件渲染器已随 PIXI 迁移完成而删除，`web/js/render.js` 现在只剩三个纯字符串工具（`escapeHTML` / `assetUrl` / `richTextToHTML`），供编辑器各面板使用。
