# -*- coding: utf-8 -*-
"""工具页构建脚本 —— 独立源文件与 web/index.html 内嵌块的双向同步。

背景
----
编辑器把 11 个内置工具页以 `<script type="text/plain">` 的形式内嵌在
web/index.html 里，运行时由 openTool() 解码后写入 iframe 的 srcdoc。
这样做的好处是单个 HTML 文件即可分发，代价是**直接编辑那段几乎是不可维护的**：
页面里的 `</` 被写成反斜杠+S、`<!--` 被写成反斜杠+C，手改极易漏转义。

所以约定：**工具页只在 toolpages/ 下的独立文件里编辑，改完跑本脚本注入。**

用法
----
    python tools/build_toolpages.py --extract   # 从 index.html 反向拆出源文件（首次/接管时）
    python tools/build_toolpages.py --build     # 把 toolpages/ 注入 index.html（日常）
    python tools/build_toolpages.py --check     # 只校验两边是否一致（CI/测试用）

编码规则（与 index.html 里 decode() 严格对应）
    反斜杠   -> 两个反斜杠
    "</"     -> 反斜杠 + S
    "<!--"   -> 反斜杠 + C

顺序不能换：先转义反斜杠，再替换那两种序列，否则新插入的反斜杠会被二次转义。
解码是从左到右的单遍扫描，因此这套规则是无损的——本脚本每次写入前都会
做一次「编码后解码 == 原文」的往返自检，不通过就中止，绝不写坏文件。
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

BS = chr(92)
ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = ROOT / "web" / "index.html"
SRC_DIR = ROOT / "tools" / "toolpages"

# 一个工具页块：开标签 + 内容 + 闭标签。开标签原样保留，只替换内容。
BLOCK_RE = re.compile(
    r'(<script type="text/plain" id="toolPage_(?P<id>[A-Za-z0-9_]+)"'
    r"[^>]*data-tool-url=\"(?P<url>[^\"]+)\"[^>]*>)"
    r"(?P<body>.*?)"
    r"(</script>)",
    re.S,
)


def encode(text: str) -> str:
    """把独立 HTML 转成可安全内嵌的形式。"""
    out = text.replace(BS, BS + BS)
    out = out.replace("</", BS + "S")
    out = out.replace("<!--", BS + "C")
    return out


def decode(text: str) -> str:
    """还原内嵌块。必须与 web/index.html 里 __TOOL_PAGES__.decode 等价。"""
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == BS:
            nxt = text[i + 1] if i + 1 < n else ""
            if nxt == BS:
                out.append(BS)
                i += 2
                continue
            if nxt == "S":
                out.append("</")
                i += 2
                continue
            if nxt == "C":
                out.append("<!--")
                i += 2
                continue
        out.append(c)
        i += 1
    return "".join(out)


def scan(index_text: str) -> dict[str, tuple[re.Match, str]]:
    """返回 {工具页 id: (匹配对象, 解码后的 HTML)}。"""
    found = {}
    for m in BLOCK_RE.finditer(index_text):
        found[m.group("id")] = (m, decode(m.group("body")))
    return found


def read_index() -> str:
    raw = INDEX.read_bytes()
    if raw.count(b"\r\n"):
        raise SystemExit("web/index.html 含 CRLF，违反 eol=lf 约定，先修行尾再跑")
    return raw.decode("utf-8")


def write_index(text: str) -> None:
    # 用 write_bytes 彻底绕开 Windows 的换行翻译
    INDEX.write_bytes(text.encode("utf-8"))


def do_extract() -> int:
    text = read_index()
    blocks = scan(text)
    if not blocks:
        print("index.html 里没有找到任何工具页块")
        return 1
    SRC_DIR.mkdir(parents=True, exist_ok=True)
    for tid, (m, html) in blocks.items():
        path = SRC_DIR / (tid + ".html")
        path.write_bytes(html.encode("utf-8"))
        print("  拆出 %-18s %6d 字符 -> %s" % (tid, len(html), path.relative_to(ROOT)))
    print()
    print("共 %d 个工具页已拆到 %s" % (len(blocks), SRC_DIR.relative_to(ROOT)))
    return 0


def do_check(verbose: bool = True) -> int:
    """返回 0 表示两边一致。供测试直接调用。"""
    if not SRC_DIR.is_dir():
        print("找不到源目录 %s" % SRC_DIR.relative_to(ROOT))
        return 1

    text = read_index()
    blocks = scan(text)
    problems: list[str] = []

    sources = sorted(p.stem for p in SRC_DIR.glob("*.html"))
    if not sources:
        print("源目录里没有任何 .html")
        return 1

    # 从后往前替换：前面块长度变化不会让后面块的匹配偏移失效
    for tid in sorted(sources, key=lambda t: blocks[t][0].start(), reverse=True):
        path = SRC_DIR / (tid + ".html")
        raw = path.read_bytes()
        if raw.count(b"\r\n"):
            problems.append("%s 含 CRLF（源文件必须是 LF）" % path.name)
            continue
        src = raw.decode("utf-8")

        if tid not in blocks:
            problems.append("%s 有源文件，但 index.html 里没有对应块" % tid)
            continue

        _, embedded = blocks[tid]
        if embedded != src:
            # 给出第一处差异，方便定位
            pos = next(
                (i for i, (a, b) in enumerate(zip(embedded, src)) if a != b),
                min(len(embedded), len(src)),
            )
            problems.append(
                "%s 与 index.html 不一致（首个差异在第 %d 字符，内嵌 %d / 源 %d）"
                % (tid, pos, len(embedded), len(src))
            )
        elif verbose:
            print("  OK   %-18s %6d 字符" % (tid, len(src)))

    for tid in blocks:
        if tid not in sources:
            problems.append("%s 在 index.html 里有块，但缺少源文件（跑 --extract）" % tid)

    if problems:
        print()
        for p in problems:
            print("  FAIL " + p)
        print()
        print("两边不一致，跑 `python tools/build_toolpages.py --build` 重新注入")
        return 1

    if verbose:
        print()
        print("全部一致（%d 个工具页）" % len(sources))
    return 0


def do_build() -> int:
    if not SRC_DIR.is_dir():
        print("找不到源目录 %s" % SRC_DIR.relative_to(ROOT))
        return 1

    text = read_index()
    blocks = scan(text)
    if not blocks:
        print("index.html 里没有找到任何工具页块")
        return 1

    sources = sorted(p.stem for p in SRC_DIR.glob("*.html"))
    missing = [t for t in blocks if t not in sources]
    if missing:
        print("以下块缺少源文件，先跑 --extract：")
        for t in missing:
            print("  " + t)
        return 1

    orphan = [t for t in sources if t not in blocks]
    if orphan:
        print("以下源文件在 index.html 里没有对应块（新增工具页需先手工加骨架）：")
        for t in orphan:
            print("  " + t)
        return 1

    # 先在内存里把所有块替换完，再一次性写回：中途失败不会留下半成品。
    # 从后往前替换：前面块长度变化不会让后面块的匹配偏移失效。
    replaced = 0
    result = text
    for tid in sorted(sources, key=lambda t: blocks[t][0].start(), reverse=True):
        path = SRC_DIR / (tid + ".html")
        raw = path.read_bytes()
        if raw.count(b"\r\n"):
            print("  %s 含 CRLF，源文件必须是 LF" % path.name)
            return 1
        src = raw.decode("utf-8")

        # 往返自检：编码后解码必须还原成原文，否则宁可不写
        if decode(encode(src)) != src:
            print("  %s 编码往返不一致，中止（未写入任何内容）" % tid)
            return 1

        m = blocks[tid][0]
        encoded = encode(src)
        result = result[: m.start("body")] + encoded + result[m.end("body"):]
        replaced += 1

    # 写回后整体复检：每个块解出来都要等于源文件
    after = scan(result)
    for tid in sources:
        src = (SRC_DIR / (tid + ".html")).read_bytes().decode("utf-8")
        if after[tid][1] != src:
            print("  写回后 %s 校验失败，中止（未写入）" % tid)
            return 1

    write_index(result)
    print("  已注入 %d 个工具页" % replaced)
    print("  web/index.html %d -> %d 字符" % (len(text), len(result)))
    print("  写回后校验通过")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="工具页源文件与 web/index.html 内嵌块的双向同步",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--extract", action="store_true", help="从 index.html 拆出源文件")
    g.add_argument("--build", action="store_true", help="把源文件注入 index.html")
    g.add_argument("--check", action="store_true", help="只校验是否一致")
    args = ap.parse_args(argv)

    if args.extract:
        return do_extract()
    if args.build:
        return do_build()
    return do_check()


if __name__ == "__main__":
    sys.exit(main())
