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
runtime_manifest.py 读取 web/runtime.json，供 shell.py 生成工程入口
web/               纯静态编辑器（index.html + css/ + js/ + vendor/ + scripts/）
  runtime.json     游戏运行包的脚本清单（唯一来源，见下节）
  vendor/          PIXI v8、JSZip，全部本地内置，无 CDN
  scripts/         内置行为脚本模板（7 个）
tools/
  build_toolpages.py   工具页注入脚本
  toolpages/           11 个工具页的源文件（在这里编辑）
projects/          用户工程（运行时生成）
tests/             HTTP 层与真实窗口测试
```

## 游戏运行包需要哪些脚本

「导出游戏」有两条完全不同的代码路径，但它们共用一份脚本清单 `web/runtime.json`：

```
web/runtime.json ──┬─→ web/js/toolbar.js  buildGameHtml()   内联成单文件/ZIP 产物
                   └─→ shell.py           game_index_html()  落盘工程的 index.html
```

新增一个运行时才用的 js，**只改 `web/runtime.json` 一处**，两条路径同时生效。

之所以要做成单一来源：这三处原本各写各的（`index.html` 26 个 `<script src>`、
`toolbar.js` 一个 `RUNTIME` 数组、`shell.py` 模板里 9 个 `<script src>`），
没有任何校验保证一致。漏改的症状极难查——**IDE 里预览正常，导出的工程白屏**，
而且控制台不报错（少加载的脚本只是没定义，直到某段代码调用它才炸）。

`runtime.json` 里的 `boot`（`web/js/runtime-boot.js`）是运行时最小环境
（`State` / `sceneByName` / `startScene` / `toast`），它**只进产物、不进 IDE**：
IDE 那边由 `web/js/state.js` 提供同名实现（带 dirty 标记、自动保存等），
两者同时加载会因 `const State` 重复声明而报错。`tests/test_shell.py` 的 `[4b]` 段守着这条约定。

## 工具页的编辑方式

编辑器有 11 个内置工具页（序列帧切割、瓦片地图、变量管理、战斗管理、手机预览……）。
它们**不是独立文件**，而是以 `<script type="text/plain">` 的形式内嵌在 `web/index.html` 里，
运行时由 `openTool()` 解码后写进 iframe 的 `srcdoc`。这样整个编辑器只有一个 HTML 文件，便于分发。

代价是内嵌块**不能直接手改**：页面里的 `</` 被写成 `\S`、`<!--` 被写成 `\C`，
手改极易漏转义，而且改错了不会报错，只会在运行时静默出问题。

所以约定是：

```
tools/toolpages/<工具页 id>.html     ← 只在这里编辑，就是普通 HTML
        ↓  python tools/build_toolpages.py --build
web/index.html 里的内嵌块            ← 自动生成，不要手改
```

常用命令：

```bat
python tools\build_toolpages.py --check     :: 校验两边是否一致（不改文件）
python tools\build_toolpages.py --build     :: 注入
python tools\build_toolpages.py --extract   :: 反向拆出（接管/新增工具页时用）
```

`--build` 写回前会做「编码后解码 == 原文」的往返自检，任何一步不通过就整体中止，
不会留下半成品。`tests/test_shell.py` 里也有一项断言守着两边一致，
所以「改了源文件但忘了 build」会在测试里直接红掉。

新增工具页需要先在 `index.html` 里手工加一个空块（骨架），再 `--extract` 出来编辑。

## 文档

- [壳子方案.md](壳子方案.md) —— 为什么必须固定 `127.0.0.1:8123`、origin 与数据存储的关系、打包与路径策略、踩坑记录。

## 测试

```bat
python tests\test_shell.py              :: HTTP 层 28 项断言
python tests\test_window.py write       :: 真实窗口写入探针
python tests\test_window.py read        :: 再启动，验证跨进程持久化
```

两个测试都用脚本内 `check()` 累加，末尾打印「全部通过」或「失败 N 项」，不需要 pytest。

## 渲染层

编辑器舞台与预览**全部由 PIXI 渲染**（`web/js/pixi-render.js`，覆盖 38 种控件）。早期那套 DOM 控件渲染器已随 PIXI 迁移完成而删除，`web/js/render.js` 现在只剩三个纯字符串工具（`escapeHTML` / `assetUrl` / `richTextToHTML`），供编辑器各面板使用。
