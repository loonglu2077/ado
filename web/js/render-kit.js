/* =====================================================
 * render-kit.js —— PIXI 通用绘制/文本辅助（供 pixi-render.js 复用）
 *   canvasTex       ：2D canvas 绘制纹理缓存（渐变等 CSS 效果复刻，2x 超采样）
 *   txt             ：构造 PIXI.Text（统一字体/阴影/换行样式）
 *   fillRoundRect   ：圆角矩形填充
 *   strokeRoundRect ：圆角矩形描边（描边落在矩形内侧，等效 CSS border）
 *   dashedRect      ：手绘虚线矩形（PIXI 无原生虚线）
 * 依赖：全局 PIXI（v8）
 * ===================================================== */

const RenderKit = (function () {
  const FONT = 'system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';

  /* ---------- 2D canvas 绘制纹理缓存（渐变等 CSS 效果复刻） ---------- */
  const canvasTexCache = new Map();
  function canvasTex(key, w, h, draw) {
    let t = canvasTexCache.get(key);
    if (t) return t;
    const R = 2;                                 // 2x 超采样，配合高分辨率渲染不发虚
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * R));
    c.height = Math.max(1, Math.ceil(h * R));
    const ctx = c.getContext('2d');
    ctx.scale(R, R);                             // 回调仍按逻辑尺寸绘制
    draw(ctx, w, h);
    // 用 CanvasSource 构造时指定 resolution，纹理逻辑尺寸才能保持 w×h
    t = new PIXI.Texture({ source: new PIXI.CanvasSource({ resource: c, resolution: R }) });
    canvasTexCache.set(key, t);
    return t;
  }

  /* ---------- 文本 ---------- */
  function txt(str, o) {
    o = o || {};
    const style = {
      fontFamily: o.font || FONT,
      fontSize: o.size || 13,
      fill: o.color || '#ffffff',
      fontWeight: o.bold ? '700' : (o.weight || '400'),
    };
    if (o.letterSpacing) style.letterSpacing = o.letterSpacing;
    if (o.wrap) { style.wordWrap = true; style.wordWrapWidth = o.wrap; style.breakWords = true; }
    if (o.align) style.align = o.align;
    if (o.shadow) {
      style.dropShadow = {
        color: '#000000', alpha: o.shadowAlpha != null ? o.shadowAlpha : .8,
        blur: 2, distance: 1, angle: Math.PI / 2,
      };
    }
    if (o.stroke) {
      style.stroke = { color: o.strokeColor || '#000000', width: o.strokeWidth != null ? o.strokeWidth : 2 };
    }
    return new PIXI.Text({ text: String(str == null ? '' : str), style });
  }

  /* ---------- Graphics 助手（描边落在矩形内侧，等效 CSS border） ---------- */
  function fillRoundRect(g, x, y, w, h, r, color, alpha) {
    g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)))
      .fill({ color, alpha: alpha != null ? alpha : 1 });
  }
  function strokeRoundRect(g, x, y, w, h, r, bw, color, alpha) {
    const i = bw / 2;
    g.roundRect(x + i, y + i, w - bw, h - bw, Math.max(0, Math.min(r, w / 2, h / 2) - i))
      .stroke({ width: bw, color, alpha: alpha != null ? alpha : 1 });
  }
  /** 手绘虚线矩形（PIXI 无原生虚线） */
  function dashedRect(g, x, y, w, h, bw, color, alpha, dash, gap) {
    const seg = (x1, y1, x2, y2) => {
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (!len) return;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      for (let d = 0; d < len; d += dash + gap) {
        const e = Math.min(d + dash, len);
        g.moveTo(x1 + ux * d, y1 + uy * d).lineTo(x1 + ux * e, y1 + uy * e);
      }
    };
    const i = bw / 2;
    seg(x + i, y + i, x + w - i, y + i);
    seg(x + w - i, y + i, x + w - i, y + h - i);
    seg(x + w - i, y + h - i, x + i, y + h - i);
    seg(x + i, y + h - i, x + i, y + i);
    g.stroke({ width: bw, color, alpha: alpha != null ? alpha : 1 });
  }

  return { canvasTex, txt, fillRoundRect, strokeRoundRect, dashedRect };
})();
