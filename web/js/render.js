/* =====================================================
 * render.js —— 通用 DOM 工具（转义 / 资源地址 / 富文本）
 *
 * 历史说明：这里原本还有一整套 DOM 控件渲染器（renderWidgetHTML /
 * renderSceneInto / spriteTicker，38 种控件 + 雪碧图定时器），
 * 编辑器舞台与预览已全部改由 PIXI 渲染（见 pixi-render.js），
 * 那部分代码已无任何调用方，已删除。
 *
 * 剩下这三个函数仍被编辑器各面板广泛使用（escapeHTML 有 80+ 处调用），
 * 因此保留。它们与 PIXI 无关，是纯字符串工具。
 * ===================================================== */

/** HTML 转义：& < > " */
function escapeHTML(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 根据资源 id 查找资源地址：内嵌 dataUrl 优先，其次外置相对路径 url（打包产物里资源独立成文件） */
function assetUrl(idOrName) {
  const a = State.project.assets.find(a => a.id === idOrName || a.name === idOrName);
  return a ? (a.dataUrl || a.url || '') : '';
}

/** 富文本标记转 HTML：支持 <color=#hex> <b> <i> <size=n> <br>，文字内容转义 */
function richTextToHTML(src, base) {
  // 复用共享 parseMarkup（见 richtext-markup.js）解析为 runs，再输出 HTML span/<br>
  return parseMarkup(String(src), base).map(r => {
    if (r.text === '\n') return '<br>';
    return `<span style="color:${escapeHTML(r.color)};font-size:${r.size}px;${r.bold ? 'font-weight:700;' : ''}${r.italic ? 'font-style:italic;' : ''}">${escapeHTML(r.text)}</span>`;
  }).join('');
}
