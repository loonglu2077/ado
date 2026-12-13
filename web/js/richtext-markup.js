/* =====================================================
 * richtext-markup.js —— 富文本标记统一解析（PIXI runs / HTML 两端共用）
 *   parseMarkup：解析 <color=#hex>/<b>/<i>/<size=n>/<br> 标记为样式片段 runs
 *   bbToMarkup ：BBCode [b][i][color=#xxx][size=n][br] 转上述尖括号标记
 * 被 pixi-render.js（parseRichText/bbToRich）与 render.js（richTextToHTML）消费
 * ===================================================== */

/** 富文本标记解析：支持 <color=#hex> <b> <i> <size=n> <br>，返回样式片段 runs
 *  base 提供默认 color/size；<br> 产生 text 为 '\n' 的独立片段 */
function parseMarkup(src, base) {
  const runs = [];
  const stack = [{ color: base.color, size: base.size, bold: false, italic: false }];
  const re = /<(\/?)(b|i|color|size)(?:=([^>]*))?>|<br\s*\/?>/gi;
  let last = 0, m;
  const push = s => { if (s) runs.push(Object.assign({ text: s }, stack[stack.length - 1])); };
  while ((m = re.exec(src))) {
    push(src.slice(last, m.index));
    last = re.lastIndex;
    if (/^<br/i.test(m[0])) { runs.push(Object.assign({ text: '\n' }, stack[stack.length - 1])); continue; }
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const cur = Object.assign({}, stack[stack.length - 1]);
    const tagName = m[2].toLowerCase();
    if (tagName === 'b') cur.bold = true;
    else if (tagName === 'i') cur.italic = true;
    else if (tagName === 'color') cur.color = m[3] || cur.color;
    else if (tagName === 'size') cur.size = Math.max(6, m[3] | 0 || cur.size);
    stack.push(cur);
  }
  push(src.slice(last));
  return runs;
}

/** BBCode 转富文本标记：[b][i][color=#xxx][size=n][br] → <b><i><color=...>，便于复用 parseMarkup */
function bbToMarkup(src) {
  return String(src).replace(/\[(\/?)(b|i|color|size|br)(?:=([^\]]*))?\]/gi,
    (_, close, tag, val) => '<' + close + tag.toLowerCase() + (val ? '=' + val : '') + '>');
}
