/* =====================================================
 * pixi-render.js —— PIXI 核心引擎层（编辑器舞台 / 预览运行共用）
 * 依赖：全局 PIXI（vendor/pixi.min.js，v8，已随仓库内置，无需 npm install）
 * 视觉 1:1 复刻原 DOM 方案（css/style.css 运行时控件外观）
 * ===================================================== */

const PixiRender = (function () {
  const FONT = 'system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';

  /** 货币等大数显示：自动按 w / e / we 单位转化，保留一位小数 */
  function formatLargeNumber(v) {
    if (typeof v === 'string') {
      const s = v.trim();
      if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return v;
    }
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    const abs = Math.abs(n);
    const units = [[1e12, 'we'], [1e8, 'e'], [1e4, 'w']];
    for (const [unit, suffix] of units) {
      if (abs >= unit) {
        const scaled = n / unit;
        const text = (Math.round(scaled * 10) / 10).toFixed(1).replace(/\.0$/, '');
        return text + suffix;
      }
    }
    return String(n);
  }

  /* ---------- 背包 / 横向列表演示数据（共用 WIDGET_DEMO，见 widgets-data.js） ---------- */
  const BAG_NAMES = WIDGET_DEMO.bagNames, BAG_ICONS = WIDGET_DEMO.bagIcons, BAG_QCOLOR = WIDGET_DEMO.bagQColor;
  const HL_NAMES = WIDGET_DEMO.hlNames, HL_ICONS = WIDGET_DEMO.hlIcons;

  /* ---------- 资源查找（内嵌 dataUrl 优先，其次外置相对路径 url，同 render.js assetUrl） ---------- */
  function assetSrc(idOrName) {
    const a = State.project.assets.find(a => a.id === idOrName || a.name === idOrName);
    return a ? (a.dataUrl || a.url || '') : '';
  }

  /* ---------- 图片纹理缓存（dataUrl -> Texture，异步加载） ---------- */
  const texCache = new Map();
  const texLoading = new Map();
  function loadTexture(url, cb) {
    const hit = texCache.get(url);
    if (hit) { cb(hit); return; }
    let list = texLoading.get(url);
    if (list) { list.push(cb); return; }
    texLoading.set(url, list = [cb]);
    const img = new Image();
    img.onload = () => {
      const tex = PIXI.Texture.from(img);
      texCache.set(url, tex);
      texLoading.delete(url);
      list.forEach(f => f(tex));
    };
    img.onerror = () => texLoading.delete(url);
    img.src = url;
  }

  /* 雪碧图自动裁掉末尾空白格：统计最后一个含不透明像素的格子序号
   * 常见图集 cols*rows 大于实际帧数（末尾留空），若不裁掉，自动播放会闪空白帧 */
  function nonEmptyFrameCount(tex, cols, rows) {
    const capacity = cols * rows;
    try {
      const res = tex.source && tex.source.resource;
      if (!res) return capacity;
      const key = cols + 'x' + rows;
      if (tex.__frameTrim && tex.__frameTrim.key === key) return tex.__frameTrim.count;
      const cvs = document.createElement('canvas');
      cvs.width = tex.width; cvs.height = tex.height;
      const ctx = cvs.getContext('2d', { willReadFrequently: true });
      if (!ctx) return capacity;
      ctx.drawImage(res, 0, 0, tex.width, tex.height);
      const fw = Math.floor(tex.width / cols), fh = Math.floor(tex.height / rows);
      let last = 0;
      for (let i = 0; i < capacity; i++) {
        const sx = (i % cols) * fw, sy = Math.floor(i / cols) * fh;
        const data = ctx.getImageData(sx, sy, Math.max(1, fw), Math.max(1, fh)).data;
        let any = false;
        for (let j = 3; j < data.length; j += 4) {
          if (data[j] > 12) { any = true; break; }
        }
        if (any) last = i + 1;
      }
      const count = Math.max(1, last);
      tex.__frameTrim = { key, count };
      return count;
    } catch (e) {
      // 跨域图片导致 canvas 被污染时，退回完整格数
      return capacity;
    }
  }

  /* ---------- 2D canvas 绘制纹理缓存 / 文本（复用 RenderKit，见 render-kit.js） ---------- */
  const canvasTex = RenderKit.canvasTex, txt = RenderKit.txt;

  /** BBCode 转富文本标记：复用共享 bbToMarkup（见 richtext-markup.js） */
  function bbToRich(src) {
    return bbToMarkup(src);
  }

  /** 富文本标记解析：复用共享 parseMarkup（见 richtext-markup.js），返回样式片段 runs */
  function parseRichText(src, base) {
    return parseMarkup(src, base);
  }

  /* ---------- Graphics 助手（复用 RenderKit，见 render-kit.js） ---------- */
  const fillRoundRect = RenderKit.fillRoundRect,
        strokeRoundRect = RenderKit.strokeRoundRect,
        dashedRect = RenderKit.dashedRect;

  /** 纵向居中堆叠一组文本（模拟 flex column center） */
  function vstack(parent, texts, w, h, gap) {
    let total = 0;
    texts.forEach(t => { total += t.height; });
    total += gap * (texts.length - 1);
    let y = (h - total) / 2;
    texts.forEach(t => {
      t.anchor.set(.5, 0);
      t.x = w / 2; t.y = y;
      y += t.height + gap;
      parent.addChild(t);
    });
  }

  /** 注册共享 ticker 回调，节点视图销毁时自动移除 */
  function addTicker(view, fn) {
    PIXI.Ticker.shared.add(fn);
    view.on('destroyed', () => PIXI.Ticker.shared.remove(fn));
  }

  /* =====================================================
   * 舞台创建（编辑器 / 预览各持有一个 Application）
   * ===================================================== */
  async function createPixiStage(mountEl, w, h) {
    const app = new PIXI.Application();
    // 超采样渲染：画布背后像素 = 设计尺寸 × resolution，CSS 缩放后文字依然锐利
    const dpr = Math.max(2, window.devicePixelRatio || 1);
    await app.init({
      width: w, height: h,
      background: 0xd8cfb2,
      antialias: true,
      resolution: dpr,
      autoDensity: true,          // canvas CSS 尺寸保持逻辑像素，坐标系不变
    });
    app.canvas.style.display = 'block';
    mountEl.appendChild(app.canvas);
    const root = new PIXI.Container();
    app.stage.addChild(root);
    return { app, root };
  }

  /** 画布尺寸调整（设计分辨率变化时） */
  function resizeStage(app, w, h) {
    app.renderer.resize(w, h);
  }

  /* =====================================================
   * 节点视图构建
   * ===================================================== */
  function buildNodeView(node, runMode) {
    const view = new PIXI.Container();
    view.__nodeId = node.id;
    view.__node = node;
    view.__runMode = !!runMode;
    view.x = node.x;
    view.y = node.y;
    buildContent(view, node, runMode);
    return view;
  }

  /** 重建节点内容（尺寸 / 属性变化时）；嵌套的子节点视图不销毁，重建后保持在内容之上 */
  function rebuildNodeView(view, node) {
    if (typeof view.__beforeRebuild === 'function') {
      try { view.__beforeRebuild(); } catch (e) { /* 忽略清理异常 */ }
    }
    const kids = view.children.filter(c => c.__nodeId);
    view.children.slice().forEach(c => {
      if (c.__nodeId) return;
      view.removeChild(c);
      c.destroy({ children: true });
    });
    view.__node = node;
    buildContent(view, node, view.__runMode);
    kids.forEach(k => view.addChild(k));
  }

  /** 位置 / 尺寸同步（拖拽移动仅改坐标；尺寸变化重建内容）
   *  数据层存绝对坐标，视图层嵌套后为相对坐标：减去直接父节点绝对坐标 */
  function syncNodeView(view, node) {
    const pn = view.__parentNode;
    view.x = node.x - (pn ? pn.x : 0);
    view.y = node.y - (pn ? pn.y : 0);
    if (view.__w !== node.w || view.__h !== node.h) rebuildNodeView(view, node);
  }

  function buildContent(view, node, runMode) {
    const w = node.w, h = node.h, p = node.props || {};
    view.__w = w; view.__h = h;
    view.alpha = (node.hidden && !runMode) ? 0.3 : 1;

    switch (node.type) {
      /* ---------- 基础 ---------- */
      case 'group':   // legacy：旧数据兼容（已合并为 container）
      case 'container': {
        // 通用容器：自身不渲染，渲染委托给子元素；编辑器仅画占位虚线框
        if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0x5bc0de, .4, 4, 3);
          view.addChild(g);
        }
        break;
      }

      case 'rect': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, p.radius | 0, p.fill || '#3a4568');
        g.alpha = p.opacity != null ? +p.opacity : 1;
        view.addChild(g);
        break;
      }

      case 'prefab': {
        // 预制体组件：将引用资产的模板树（根+后代）整体渲染为内容，实时读取，联动全部实例
        const pf = (typeof findPrefab === 'function') ? findPrefab(p.ref) : null;
        if (pf) {
          const ox = pf.node.x, oy = pf.node.y;
          [pf.node].concat(pf.children || []).forEach(tn => {
            if (tn.hidden) return;
            const sub = new PIXI.Container();
            sub.x = tn.x - ox; sub.y = tn.y - oy;
            buildContent(sub, tn, true);   // runMode=true：不画容器虚线框/隐藏变淡
            view.addChild(sub);
          });
        } else if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0x5ea0ff, .5, 4, 3);
          view.addChild(g);
          const t = txt('预制体缺失', { size: 12, color: '#5ea0ff' });
          t.anchor.set(.5); t.x = w / 2; t.y = h / 2;
          view.addChild(t);
        }
        break;
      }

      case 'grid': {
        // 网格：Graphics 按格子尺寸画横竖线，可选底色
        const cell = Math.max(4, p.cell | 0 || 20);
        const thick = Math.max(.5, +p.thick || 1);
        const g = new PIXI.Graphics();
        if (p.fill) g.rect(0, 0, w, h).fill(p.fill);
        for (let x = 0; x <= w + .5; x += cell) { g.moveTo(x, 0); g.lineTo(x, h); }
        for (let y = 0; y <= h + .5; y += cell) { g.moveTo(0, y); g.lineTo(w, y); }
        g.stroke({ width: thick, color: p.color || '#4a5578', alpha: p.opacity != null ? +p.opacity : .6 });
        view.addChild(g);
        break;
      }

      case 'label': {
        const t = txt(p.text, {
          size: p.size || 14, color: p.color || '#fff',
          bold: !!p.bold, shadow: !!p.shadow,
        });
        t.anchor.set(p.align === 'center' ? .5 : (p.align === 'right' ? 1 : 0), .5);
        t.x = p.align === 'center' ? w / 2 : (p.align === 'right' ? w : 0);
        t.y = h / 2;
        view.addChild(t);
        view.__setText = s => { t.text = s; };
        break;
      }

      case 'marquee': {
        // 文字跑马灯：遮罩裁剪 + ticker 水平滚动，滚出后从另一侧重新进入
        const speed = Math.max(5, +p.speed || 60);
        const dir = p.dir === 'right' ? 1 : -1;
        if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0xffd76a, .4, 4, 3);
          view.addChild(g);
        }
        const m = new PIXI.Graphics();
        m.rect(0, 0, w, h).fill(0xffffff);
        view.addChild(m);
        const t = txt(p.text || '', { size: p.size || 14, color: p.color || '#ffd76a', bold: !!p.bold, shadow: true });
        t.anchor.set(0, .5);
        t.y = h / 2;
        t.x = dir < 0 ? w : -t.width;
        t.mask = m;
        view.addChild(t);
        addTicker(view, tk => {
          t.x += dir * speed * tk.deltaMS / 1000;
          if (dir < 0 && t.x < -t.width) t.x = w;
          if (dir > 0 && t.x > w) t.x = -t.width;
        });
        view.__setText = s => { t.text = s; };
        break;
      }

      case 'richtext': {
        // 富文本：解析 <color=#hex>/<b>/<i>/<size=n>/<br> 标记，逐 token 排版自动换行
        const runs = parseRichText(p.text || '', { size: p.size || 14, color: p.color || '#fff' });
        const gap = p.lineGap != null ? +p.lineGap : 4;
        let x = 0, y = 0, line = [], lineH = 0, count = 0;
        const flush = () => {
          for (const it of line) { it.obj.y = y + (lineH - it.h); view.addChild(it.obj); }
          y += lineH + gap; x = 0; lineH = 0; line = [];
        };
        outer:
        for (const r of runs) {
          // 中文逐字、拉丁连词、空白保留，\n 强制换行
          const tokens = String(r.text).match(/\n|[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]|\s+|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]+/g) || [];
          for (const tok of tokens) {
            if (tok === '\n') { if (!lineH) lineH = r.size * 1.3; flush(); continue; }
            if (++count > 400) break outer;
            const t = new PIXI.Text({
              text: tok,
              style: { fontFamily: FONT, fontSize: r.size, fill: r.color, fontWeight: r.bold ? '700' : '400', fontStyle: r.italic ? 'italic' : 'normal' }
            });
            t.resolution = 2;
            if (x > 0 && x + t.width > w) flush();
            t.x = x;
            x += t.width;
            lineH = Math.max(lineH, t.height);
            line.push({ obj: t, h: t.height });
          }
        }
        flush();
        break;
      }

      case 'image': {
        const url = p.src ? assetSrc(p.src) : '';
        if (url) {
          const maskG = new PIXI.Graphics().rect(0, 0, w, h).fill(0xffffff);
          const sp = new PIXI.Sprite(PIXI.Texture.EMPTY);
          sp.anchor.set(.5);
          sp.mask = maskG;
          view.addChild(maskG, sp);
          loadTexture(url, tex => {
            if (view.destroyed) return;
            sp.texture = tex;
            const s = p.fit === 'cover'
              ? Math.max(w / tex.width, h / tex.height)
              : Math.min(w / tex.width, h / tex.height);
            sp.scale.set(s * (p.flipX ? -1 : 1), s);
            sp.x = w / 2;
            sp.y = h / 2;
          });
        } else {
          // 未选贴图时的编辑器占位（虚线框 + 「图片」提示）：成品里不画，
          // 否则没配图的图片节点会在游戏画面上留下一个灰框
          if (runMode) break;
          const g = new PIXI.Graphics();
          fillRoundRect(g, 0, 0, w, h, 0, 0xffffff, .06);
          dashedRect(g, 0, 0, w, h, 1, 0x8a90a5, 1, 4, 3);
          view.addChild(g);
          const t = txt('图片', { size: 12, color: '#666666' });
          t.anchor.set(.5); t.x = w / 2; t.y = h / 2;
          view.addChild(t);
        }
        break;
      }

      case 'nineslice': {
        const bw = p.border | 0 || 8;
        const url = p.src ? assetSrc(p.src) : '';
        if (url) {
          // PIXI 官方九宫格：四角不变形、四边单向拉伸、中间双向拉伸
          loadTexture(url, tex => {
            if (view.destroyed) return;
            const m = Math.max(1, Math.min(bw, (Math.min(tex.width, tex.height) / 2) | 0));
            const ns = new PIXI.NineSliceSprite({
              texture: tex,
              leftWidth: m, topHeight: m, rightWidth: m, bottomHeight: m,
            });
            ns.width = w; ns.height = h;
            view.addChildAt(ns, 0);
          });
        } else {
          const g = new PIXI.Graphics();
          fillRoundRect(g, 0, 0, w, h, 4, 0x6b5b3e);
          fillRoundRect(g, bw, bw, Math.max(0, w - bw * 2), Math.max(0, h - bw * 2), 0, 0xd9c9a6);
          view.addChild(g);
        }
        break;
      }

      case 'sprite': {
        const cols = Math.max(1, p.cols | 0 || 1);
        const rows = Math.max(1, p.rows | 0 || 1);
        const frames = Math.max(1, Math.min(cols * rows, p.frames | 0 || cols * rows));
        const fps = Math.max(1, Math.min(60, +p.fps || 8));
        // 缩放与翻转：围绕节点中心生效（锚点居中，翻转用负缩放）
        const scale = Math.max(.05, +p.scale || 1);
        const flip = String(p.flip || '');
        const flipX = p.flipX !== undefined ? !!p.flipX : flip.includes('x');
        const fx = flipX ? -1 : 1;
        const fy = p.flipX !== undefined ? 1 : (flip.includes('y') ? -1 : 1);
        const url = p.src ? assetSrc(p.src) : '';
        if (url) {
          const sp = new PIXI.Sprite(PIXI.Texture.EMPTY);
          sp.anchor.set(.5);
          sp.x = w / 2; sp.y = h / 2;
          view.addChild(sp);
          const applyXf = () => {
            sp.width = w * scale; sp.height = h * scale;
            sp.scale.x = Math.abs(sp.scale.x) * fx;
            sp.scale.y = Math.abs(sp.scale.y) * fy;
          };
          loadTexture(url, tex => {
            if (view.destroyed) return;
            tex.source.scaleMode = 'nearest';          // image-rendering: pixelated
            const fw = tex.width / cols, fh = tex.height / rows;
            const frameTexs = [];
            for (let i = 0; i < frames; i++) {
              frameTexs.push(new PIXI.Texture({
                source: tex.source,
                frame: new PIXI.Rectangle((i % cols) * fw, Math.floor(i / cols) * fh, fw, fh),
              }));
            }
            sp.texture = frameTexs[0];
            applyXf();
            if (p.autoplay && frames > 1) {
              const t0 = performance.now();
              let last = 0;
              addTicker(view, () => {
                const i = Math.floor((performance.now() - t0) / 1000 * fps) % frames;
                if (i !== last) { last = i; sp.texture = frameTexs[i]; applyXf(); }
              });
            }
          });
        } else {
          // 未选贴图时的编辑器占位（虚线框 + 帧序号）：成品里不画
          if (runMode) break;
          const g = new PIXI.Graphics();
          fillRoundRect(g, 0, 0, w, h, 0, 0xffffff, .06);
          dashedRect(g, 0, 0, w, h, 1, 0x8a90a5, 1, 4, 3);
          view.addChild(g);
          const row = new PIXI.Container();
          const t1 = txt('动画 ', { size: 12, color: '#9aa1b5' });
          const t2 = txt('1', { size: 12, color: '#ffd76a' });
          const t3 = txt('/' + frames + '帧', { size: 12, color: '#9aa1b5' });
          row.addChild(t1, t2, t3);
          view.addChild(row);
          const layout = () => {
            t2.x = t1.width + 3;
            t3.x = t2.x + t2.width + 3;
            row.x = (w - (t3.x + t3.width)) / 2;
            row.y = (h - t1.height) / 2;
          };
          layout();
          if (p.autoplay && frames > 1) {
            const t0 = performance.now();
            let last = 0;
            addTicker(view, () => {
              const i = Math.floor((performance.now() - t0) / 1000 * fps) % frames;
              if (i !== last) { last = i; t2.text = String(i + 1); layout(); }
            });
          }
        }
        break;
      }

      case 'spritesheet': {
        const cols = Math.max(1, p.cols | 0 || 1);
        const rows = Math.max(1, p.rows | 0 || 1);
        const capacity = cols * rows;
        let total = Math.max(1, Math.min(capacity, p.frames | 0 || capacity));
        let frame = Math.max(0, Math.min(total - 1, p.frame | 0 || 0));
        const fps = Math.max(1, Math.min(60, +p.fps || 8));
        const scale = Math.max(.05, +p.scale || 1);
        const flip = String(p.flip || '');
        const flipX = p.flipX !== undefined ? !!p.flipX : flip.includes('x');
        const fx = flipX ? -1 : 1;
        const fy = p.flipX !== undefined ? 1 : (flip.includes('y') ? -1 : 1);
        const url = p.src ? assetSrc(p.src) : '';
        if (url) {
          loadTexture(url, tex => {
            if (view.destroyed) return;
            tex.source.scaleMode = 'nearest';
            // 末尾空白格不参与播放（列数×行数可能大于实际帧数）
            const actual = nonEmptyFrameCount(tex, cols, rows);
            if (actual < total) {
              total = actual;
              frame = Math.min(frame, total - 1);
            }
            const fw = tex.width / cols, fh = tex.height / rows;
            const frameTexs = [];
            for (let i = 0; i < total; i++) {
              frameTexs.push(new PIXI.Texture({
                source: tex.source,
                frame: new PIXI.Rectangle((i % cols) * fw, Math.floor(i / cols) * fh, fw, fh),
              }));
            }
            const sp = new PIXI.Sprite(frameTexs[frame]);
            sp.anchor.set(.5);
            sp.x = w / 2; sp.y = h / 2;
            const fit = p.fit === 'cover'
              ? Math.max(w / fw, h / fh)
              : Math.min(w / fw, h / fh);
            sp.scale.set(fit * scale * fx, fit * scale * fy);
            view.addChild(sp);
            if (p.autoplay && total > 1) {
              const t0 = performance.now();
              let last = frame;
              addTicker(view, () => {
                const i = Math.floor((performance.now() - t0) / 1000 * fps) % total;
                if (i !== last) { last = i; sp.texture = frameTexs[i]; }
              });
            }
          });
        } else if (!runMode) {
          // 未选贴图时的编辑器占位（虚线框 + 「雪碧图」/帧序号）：成品里不画
          const g = new PIXI.Graphics();
          fillRoundRect(g, 0, 0, w, h, 0, 0xffffff, .06);
          dashedRect(g, 0, 0, w, h, 1, 0x8a90a5, 1, 4, 3);
          view.addChild(g);
          const row = new PIXI.Container();
          const t1 = txt('雪碧图 ', { size: 12, color: '#9aa1b5' });
          const t2 = txt(String(frame + 1), { size: 12, color: '#ffd76a' });
          const t3 = txt('/' + total + '帧', { size: 12, color: '#9aa1b5' });
          row.addChild(t1, t2, t3);
          view.addChild(row);
          t2.x = t1.width + 3;
          t3.x = t2.x + t2.width + 3;
          row.x = (w - (t3.x + t3.width)) / 2;
          row.y = (h - t1.height) / 2;
          if (p.autoplay && total > 1) {
            const t0 = performance.now();
            let last = frame;
            addTicker(view, () => {
              const i = Math.floor((performance.now() - t0) / 1000 * fps) % total;
              if (i !== last) { last = i; t2.text = String(i + 1); }
            });
          }
        }
        break;
      }

      case 'particle': {
        // PIXI 官方粒子系统：ParticleContainer + Particle（轻量高频更新，position/color 动态上传）
        const count = Math.max(1, Math.min(500, p.count | 0 || 30));
        const size = Math.max(1, +p.size || 6);
        const speed = Math.max(.1, +p.speed || 1);
        const mode = p.mode || 'fountain';
        const trigger = ['loop', 'once', 'click'].includes(p.trigger) ? p.trigger : 'loop';
        const angle = (isFinite(+p.angle) ? +p.angle : 270) * Math.PI / 180;
        const spread = Math.max(0, Math.min(360, isFinite(+p.spread) ? +p.spread : 45)) * Math.PI / 180;
        if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0xffd76a, .4, 4, 3);
          view.addChild(g);
        }
        const useTex = cb => {
          const url = p.src ? assetSrc(p.src) : '';
          if (url) return loadTexture(url, cb);
          // 无贴图：内置白色光点（靠 tint 染色）
          cb(canvasTex('particle-dot', 24, 24, (ctx, tw, th) => {
            const rg = ctx.createRadialGradient(tw / 2, th / 2, 0, tw / 2, th / 2, tw / 2);
            rg.addColorStop(0, 'rgba(255,255,255,1)');
            rg.addColorStop(.4, 'rgba(255,255,255,.9)');
            rg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = rg;
            ctx.fillRect(0, 0, tw, th);
          }));
        };
        useTex(tex => {
          if (view.destroyed) return;
          const pc = new PIXI.ParticleContainer({ dynamicProperties: { position: true, rotation: true, vertex: true, color: true } });
          // 粒子限制在节点范围内（飞出边界裁掉）
          const m = new PIXI.Graphics();
          m.rect(0, 0, w, h).fill(0xffffff);
          view.addChild(m);
          pc.mask = m;
          view.addChild(pc);
          const rnd = (a, b) => a + Math.random() * (b - a);
          const sc = size / Math.max(tex.width, 1);
          const cx = w / 2, cy = h / 2;
          const isOneShot = trigger !== 'loop';
          const spawn = pt => {
            pt.__life = 0;
            pt.__alive = true;
            pt.__seed = rnd(0, Math.PI * 2);
            pt.__vx = 0; pt.__vy = 0; pt.__max = 1;
            pt.rotation = 0;
            pt.scaleX = pt.scaleY = sc;
            switch (mode) {
              case 'snow':                                  // 飘落：顶部随机生成，正弦摆动下落
                pt.x = rnd(0, w); pt.y = -size;
                pt.__vx = 0; pt.__vy = rnd(30, 80) * speed;
                pt.__max = (h + size * 2) / pt.__vy;
                break;
              case 'burst':                                 // 爆发：中心向四周循环喷射
                pt.x = cx; pt.y = cy;
                { const a = rnd(0, Math.PI * 2), v = rnd(40, 160) * speed;
                  pt.__vx = Math.cos(a) * v; pt.__vy = Math.sin(a) * v;
                  pt.__max = rnd(.6, 1.2); }
                break;
              case 'explode':                               // 爆炸：中心一次性/循环向外冲击
                pt.x = cx; pt.y = cy;
                { const a = rnd(0, Math.PI * 2), v = rnd(70, 220) * speed;
                  pt.__vx = Math.cos(a) * v; pt.__vy = Math.sin(a) * v;
                  pt.__max = rnd(.5, 1); }
                break;
              case 'flame':                                 // 火焰：底部向上飘，左右摆动
                pt.x = cx + rnd(-w * .18, w * .18); pt.y = h;
                pt.__vx = rnd(-25, 25) * speed; pt.__vy = -rnd(90, 220) * speed;
                pt.__max = rnd(.5, 1.1);
                break;
              case 'smoke':                                 // 烟雾：底部缓慢上升并扩散
                pt.x = cx + rnd(-w * .25, w * .25); pt.y = h - rnd(0, h * .1);
                pt.__vx = rnd(-15, 15) * speed; pt.__vy = -rnd(25, 60) * speed;
                pt.__max = rnd(1.5, 3);
                break;
              case 'rain':                                  // 下雨：顶部斜向下落
                pt.x = rnd(0, w); pt.y = -size;
                pt.__vx = rnd(-10, 10) * speed; pt.__vy = rnd(180, 320) * speed;
                pt.__max = (h + size * 2) / pt.__vy;
                break;
              case 'meteor':                                // 流星：斜向划过
                pt.x = rnd(-w * .25, w * .35); pt.y = rnd(-h * .2, h * .35);
                { const dir = .6, v = rnd(180, 320) * speed;
                  pt.__vx = Math.cos(dir) * v; pt.__vy = Math.sin(dir) * v;
                  pt.__max = rnd(.9, 1.6); }
                break;
              case 'ring':                                  // 环形扩散：从中心向四周扩散
                pt.x = cx; pt.y = cy;
                { const a = rnd(0, Math.PI * 2), v = rnd(80, 180) * speed;
                  pt.__vx = Math.cos(a) * v; pt.__vy = Math.sin(a) * v;
                  pt.__max = rnd(.7, 1.2); }
                break;
              case 'converge': {                            // 汇聚：从四周向中心聚拢
                const a = rnd(0, Math.PI * 2), R = Math.max(w, h) * .75, v = rnd(60, 150) * speed;
                pt.x = cx + Math.cos(a) * R; pt.y = cy + Math.sin(a) * R;
                pt.__vx = -Math.cos(a) * v; pt.__vy = -Math.sin(a) * v;
                pt.__max = R / v;
                break;
              }
              case 'vortex':                                // 漩涡：绕中心旋转并向内收
                pt.__ang = rnd(0, Math.PI * 2);
                pt.__rad = rnd(Math.min(w, h) * .15, Math.min(w, h) * .55);
                pt.__av = rnd(1.5, 3) * speed * (Math.random() < .5 ? 1 : -1);
                pt.__max = rnd(1.8, 3.2);
                pt.__vr = -pt.__rad / pt.__max;
                pt.x = cx + Math.cos(pt.__ang) * pt.__rad;
                pt.y = cy + Math.sin(pt.__ang) * pt.__rad;
                break;
              case 'orbit':                                 // 环绕：固定半径绕中心旋转
                pt.__ang = rnd(0, Math.PI * 2);
                pt.__rad = rnd(Math.min(w, h) * .25, Math.min(w, h) * .48);
                pt.__av = rnd(.8, 1.8) * speed * (Math.random() < .5 ? 1 : -1);
                pt.__max = rnd(2.4, 4);
                pt.x = cx + Math.cos(pt.__ang) * pt.__rad;
                pt.y = cy + Math.sin(pt.__ang) * pt.__rad;
                break;
              case 'sparkle':                               // 星光闪烁：区域内随机出现并闪烁
                pt.x = rnd(0, w); pt.y = rnd(0, h);
                pt.__max = rnd(.6, 1.6);
                break;
              case 'stream':                                // 定向喷射：按角度和扩散角从底部喷出
                pt.x = cx + rnd(-w * .05, w * .05); pt.y = h;
                { const a = angle + rnd(-spread / 2, spread / 2), v = rnd(120, 260) * speed;
                  pt.__vx = Math.cos(a) * v; pt.__vy = Math.sin(a) * v;
                  pt.__max = rnd(.8, 1.6); }
                break;
              default:                                      // 喷泉：底部中央上喷，重力回落
                pt.x = cx + rnd(-w * .06, w * .06); pt.y = h;
                pt.__vx = rnd(-40, 40) * speed; pt.__vy = -rnd(180, 300) * speed;
                pt.__max = rnd(1, 1.8);
            }
          };
          const parts = [];
          for (let i = 0; i < count; i++) {
            const pt = new PIXI.Particle({ texture: tex, anchorX: .5, anchorY: .5, scaleX: sc, scaleY: sc, tint: p.color || '#ffd76a' });
            spawn(pt);
            if (trigger === 'click') { pt.__alive = false; pt.alpha = 0; }
            else if (trigger === 'once') pt.__life = 0;
            else pt.__life = (mode === 'explode' || mode === 'burst') ? 0 : rnd(0, pt.__max);
            pc.addParticle(pt);
            parts.push(pt);
          }
          const launch = () => {
            for (const pt of parts) { spawn(pt); pt.__life = 0; }
          };
          if (trigger === 'click' && runMode) {
            view.eventMode = 'static';
            view.hitArea = new PIXI.Rectangle(0, 0, w, h);
            view.cursor = 'pointer';
            view.on('pointertap', launch);
          }
          addTicker(view, tk => {
            const dt = Math.min(.1, tk.deltaMS / 1000);
            for (const pt of parts) {
              if (!pt.__alive) continue;
              pt.__life += dt;
              if (pt.__life >= pt.__max) {
                if (isOneShot) { pt.__alive = false; pt.alpha = 0; continue; }
                spawn(pt);
              }
              if (mode === 'fountain') pt.__vy += 260 * speed * dt;
              else if (mode === 'explode') { pt.__vx *= .985; pt.__vy *= .985; pt.__vy += 60 * speed * dt; }
              else if (mode === 'burst') { pt.__vx *= .985; pt.__vy *= .985; }
              else if (mode === 'snow') pt.x += Math.sin(pt.__life * 2 + pt.__seed) * 14 * dt;
              else if (mode === 'flame') pt.x += Math.sin(pt.__life * 9 + pt.__seed) * 18 * dt;
              else if (mode === 'smoke') pt.x += Math.sin(pt.__life * 1.6 + pt.__seed) * 10 * dt;
              else if (mode === 'rain') pt.x += Math.sin(pt.__life * .5 + pt.__seed) * 4 * dt;
              if (mode === 'vortex' || mode === 'orbit') {
                pt.__ang += pt.__av * dt;
                if (mode === 'vortex') pt.__rad += pt.__vr * dt;
                pt.x = cx + Math.cos(pt.__ang) * pt.__rad;
                pt.y = cy + Math.sin(pt.__ang) * pt.__rad;
              } else {
                pt.x += pt.__vx * dt;
                pt.y += pt.__vy * dt;
              }
              const t = pt.__life / pt.__max;
              let alpha = 1 - t, scale = sc;
              if (mode === 'snow') alpha = Math.min(1, (1 - t) * 5);
              else if (mode === 'smoke') { alpha = (1 - t) * .75; scale = sc * (.6 + 1.4 * t); }
              else if (mode === 'flame') { alpha = Math.pow(1 - t, 1.4); scale = sc * (1 - .55 * t); }
              else if (mode === 'sparkle') {
                const tw = Math.abs(Math.sin(pt.__life * 4 + pt.__seed));
                alpha = tw * Math.min(1, (1 - t) * 5);
                scale = sc * (.45 + .55 * tw);
              }
              else if (mode === 'explode' || mode === 'ring' || mode === 'converge') scale = sc * (1 - .35 * t);
              else if (mode === 'meteor' || mode === 'vortex' || mode === 'orbit') alpha = Math.min(1, (1 - t) * 4);
              pt.alpha = Math.max(0, Math.min(1, alpha));
              pt.scaleX = pt.scaleY = scale;
            }
          });
        });
        break;
      }

      case 'particletrail': {
        // 粒子拖尾：节点移动时沿运动轨迹发射粒子，粒子按世界坐标留在原地后渐隐
        const maxCount = Math.max(1, Math.min(300, p.count | 0 || 80));
        const size = Math.max(1, +p.size || 8);
        const life = Math.max(.05, +p.life || .45);
        const spacing = Math.max(1, +p.spacing || 6);
        const color = p.color || '#ffd76a';
        if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0xffd76a, .4, 4, 3);
          view.addChild(g);
        }
        const useTex = cb => {
          const url = p.src ? assetSrc(p.src) : '';
          if (url) return loadTexture(url, cb);
          cb(canvasTex('particle-trail-dot', 24, 24, (ctx, tw, th) => {
            const rg = ctx.createRadialGradient(tw / 2, th / 2, 0, tw / 2, th / 2, tw / 2);
            rg.addColorStop(0, 'rgba(255,255,255,1)');
            rg.addColorStop(.4, 'rgba(255,255,255,.9)');
            rg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = rg;
            ctx.fillRect(0, 0, tw, th);
          }));
        };
        useTex(tex => {
          if (view.destroyed) return;
          const pc = new PIXI.ParticleContainer({ dynamicProperties: { position: true, rotation: true, vertex: true, color: true } });
          view.addChild(pc);
          const sc = size / Math.max(tex.width, 1);
          const rnd = (a, b) => a + Math.random() * (b - a);
          const parts = [];
          for (let i = 0; i < maxCount; i++) {
            const pt = new PIXI.Particle({ texture: tex, anchorX: .5, anchorY: .5, scaleX: sc, scaleY: sc, tint: color });
            pt.alpha = 0; pt.__alive = false; pt.__life = 0; pt.__max = 0; pt.__vx = 0; pt.__vy = 0;
            pc.addParticle(pt);
            parts.push(pt);
          }
          let next = 0, acc = 0;
          const g0 = view.getGlobalPosition();
          let prevX = g0.x, prevY = g0.y;
          const emit = (gx, gy) => {
            const pt = parts[next++ % parts.length];
            const local = view.toLocal({ x: gx, y: gy });
            pt.x = local.x; pt.y = local.y;
            pt.__vx = rnd(-8, 8); pt.__vy = rnd(-8, 8);
            pt.__max = life * rnd(.75, 1.15);
            pt.__life = 0; pt.__alive = true;
            pt.alpha = 1;
            pt.scaleX = pt.scaleY = sc;
          };
          const tick = tk => {
            if (view.destroyed || !pc.parent) return;
            const dt = Math.min(.1, tk.deltaMS / 1000);
            const gp = view.getGlobalPosition();
            const curX = gp.x, curY = gp.y;
            const dx = curX - prevX, dy = curY - prevY;
            for (const pt of parts) {
              if (!pt.__alive) continue;
              pt.__life += dt;
              if (pt.__life >= pt.__max) { pt.__alive = false; pt.alpha = 0; continue; }
              // 抵消节点自身位移，让已发射粒子留在世界坐标原位
              pt.x += pt.__vx * dt - dx;
              pt.y += pt.__vy * dt - dy;
              const t = pt.__life / pt.__max;
              pt.alpha = Math.max(0, 1 - t);
              const k = 1 - t * .6;
              pt.scaleX = pt.scaleY = sc * k;
            }
            const dist = Math.hypot(dx, dy);
            if (dist > .001) {
              const total = acc + dist;
              const raw = Math.floor(total / spacing);
              const n = Math.min(parts.length, raw);
              for (let i = 1; i <= n; i++) {
                const d = i * spacing - acc;
                if (d < 0 || d > dist) continue;
                const f = d / dist;
                emit(prevX + dx * f, prevY + dy * f);
              }
              acc = raw > parts.length ? 0 : total - n * spacing;
            } else {
              acc = 0;
            }
            prevX = curX; prevY = curY;
          };
          PIXI.Ticker.shared.add(tick);
          const stopTick = () => {
            PIXI.Ticker.shared.remove(tick);
            if (view.__beforeRebuild === stopTick) view.__beforeRebuild = null;
          };
          view.on('destroyed', stopTick);
          view.__beforeRebuild = stopTick;
        });
        break;
      }

      /* ---------- 容器 ---------- */
      case 'panel': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 6, 0x141824, .85);
        strokeRoundRect(g, 0, 0, w, h, 6, 1, 0x3a4568);
        g.alpha = p.opacity != null ? +p.opacity : .85;
        view.addChild(g);
        break;
      }

      case 'list': {
        const rows = Math.max(1, Math.min(30, p.rows | 0 || 5));
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 4, 0x0a0c14, .75);
        strokeRoundRect(g, 0, 0, w, h, 4, 1, 0x3a4568);
        // padding 3 + 行高 24 + gap 2（超出裁掉）
        for (let i = 0; i < rows; i++) {
          const y = 4 + i * 26;
          if (y + 24 > h - 4) break;
          fillRoundRect(g, 4, y, w - 8, 24, 3, 0x262e42);
        }
        view.addChild(g);
        break;
      }

      case 'bag': {
        const cols = Math.max(1, Math.min(12, p.cols | 0 || 8));
        const rows = Math.max(1, Math.min(20, p.rows | 0 || 8));
        const count = Math.max(0, Math.min(cols * rows, p.count | 0));
        // 绑定数据表时从工程数据库取物品，否则用演示数据
        const DB = (p.table && State.project.db && State.project.db[p.table] && State.project.db[p.table].length) ? State.project.db[p.table] : null;
        const bg = new PIXI.Graphics();
        fillRoundRect(bg, 0, 0, w, h, 6, 0x0f121c, .92);
        strokeRoundRect(bg, 0, 0, w, h, 6, 1, 0x3a4568);
        view.addChild(bg);
        const pad = 5;                               // 1px 边框 + 4px padding
        const innerW = w - pad * 2, innerH = h - pad * 2;
        const gap = 3;
        const cell = (innerW - (cols - 1) * gap) / cols;
        const gridH = rows * cell + (rows - 1) * gap;
        const maskG = new PIXI.Graphics().rect(pad, pad, innerW, innerH).fill(0xffffff);
        view.addChild(maskG);
        const grid = new PIXI.Container();
        grid.x = pad; grid.y = pad;
        grid.mask = maskG;
        view.addChild(grid);
        const cells = [];
        let selected = -1;
        for (let i = 0; i < cols * rows; i++) {
          const cx = (i % cols) * (cell + gap);
          const cy = Math.floor(i / cols) * (cell + gap);
          const cg = new PIXI.Graphics();
          cg.x = cx; cg.y = cy;
          grid.addChild(cg);
          const hasItem = i < count;
          let name = '', cnt = 0, iconStr = '', qc = 0x313a55;
          if (hasItem) {
            if (DB) {
              const r = DB[i % DB.length];
              name = r.name || '';
              cnt = (r.count != null && r.count !== '') ? +r.count : 1;
              iconStr = r.icon || '';
              qc = BAG_QCOLOR[(+r.quality || 0) % 5];
            } else {
              name = BAG_NAMES[i % 8];
              cnt = ((i * 37) % 98) + 1;
              iconStr = BAG_ICONS[i % 8];
              qc = BAG_QCOLOR[(i * 3) % 5];
            }
          }
          const info = {
            x: cx, y: cy, size: cell, hasItem,
            name, cnt,
          };
          info.draw = on => {
            cg.clear();
            fillRoundRect(cg, 0, 0, cell, cell, 4, 0x1a2030);
            strokeRoundRect(cg, 0, 0, cell, cell, 4, 1, on ? 0xffd76a : 0x313a55);
            if (on) strokeRoundRect(cg, 1, 1, cell - 2, cell - 2, 3, 1, 0xffd76a);
            if (hasItem) {
              fillRoundRect(cg, 2, 2, cell - 4, cell - 4, 3, 0xffffff, .05);
              strokeRoundRect(cg, 2, 2, cell - 4, cell - 4, 3, 1, qc);
            }
          };
          info.draw(false);
          if (hasItem) {
            const ic = txt(iconStr || (name ? name.slice(0, 1) : '·'), { size: 15 });
            ic.anchor.set(.5);
            ic.x = cx + cell / 2; ic.y = cy + cell / 2;
            grid.addChild(ic);
            const b = txt(String(info.cnt), { size: 9, weight: '600', shadow: true });
            b.anchor.set(1, 1);
            b.x = cx + cell - 3; b.y = cy + cell - 1;
            grid.addChild(b);
          }
          cells.push(info);
        }
        view.__bag = {
          grid, pad, cols, gap,
          cellSize: cell, cells,
          viewW: innerW, viewH: innerH, contentH: gridH,
          setSelected(i) {
            if (selected >= 0 && cells[selected]) cells[selected].draw(false);
            selected = i;
            if (selected >= 0 && cells[selected]) cells[selected].draw(true);
          },
        };
        break;
      }

      case 'hlist': {
        const count = Math.max(1, Math.min(30, p.count | 0 || 8));
        const cw = Math.max(20, +p.cellW || 100);
        const ch = Math.max(20, +p.cellH || 200);
        const gap = Math.max(0, +p.gap || 0);
        const bg = new PIXI.Graphics();
        fillRoundRect(bg, 0, 0, w, h, 6, 0x0f121c, .92);
        strokeRoundRect(bg, 0, 0, w, h, 6, 1, 0x3a4568);
        view.addChild(bg);
        const pad = 5;
        const innerW = w - pad * 2, innerH = h - pad * 2;
        const trackW = count * cw + (count - 1) * gap;
        const maskG = new PIXI.Graphics().rect(pad, pad, innerW, innerH).fill(0xffffff);
        view.addChild(maskG);
        const track = new PIXI.Container();
        track.x = pad; track.y = pad;
        track.mask = maskG;
        view.addChild(track);
        const cells = [];
        let selected = -1;
        const cellY = (innerH - ch) / 2;
        for (let i = 0; i < count; i++) {
          const cx = i * (cw + gap);
          const cg = new PIXI.Graphics();
          cg.x = cx; cg.y = cellY;
          track.addChild(cg);
          const info = { x: cx, y: cellY, w: cw, h: ch, name: HL_NAMES[i % 8] };
          info.draw = on => {
            cg.clear();
            fillRoundRect(cg, 0, 0, cw, ch, 6, 0x1a2030);
            strokeRoundRect(cg, 0, 0, cw, ch, 6, 1, on ? 0xffd76a : 0x313a55);
            if (on) strokeRoundRect(cg, 1, 1, cw - 2, ch - 2, 5, 1, 0xffd76a);
          };
          info.draw(false);
          const cc = new PIXI.Container();
          cc.x = cx; cc.y = cellY;
          track.addChild(cc);
          vstack(cc, [
            txt(HL_ICONS[i % 8], { size: 30 }),
            txt(HL_NAMES[i % 8], { size: 13, color: '#d7dcee', weight: '600' }),
            txt('No.' + (i + 1), { size: 10, color: '#8b93ad' }),
          ], cw, ch, 8);
          cells.push(info);
        }
        view.__hlist = {
          track, pad, cells,
          viewW: innerW, viewH: innerH, contentW: trackW,
          setSelected(i) {
            if (selected >= 0 && cells[selected]) cells[selected].draw(false);
            selected = i;
            if (selected >= 0 && cells[selected]) cells[selected].draw(true);
          },
        };
        break;
      }

      /* ---------- 控件 ---------- */
      case 'button': {
        const bgc = p.bg || '#2e6bd6';
        const m = 10;                                // 阴影出血边距
        const key = `btn:${bgc}:${Math.round(w)}x${Math.round(h)}`;
        const tex = canvasTex(key, w + m * 2, h + m * 2 + 3, ctx => {
          const r = 8;
          const rr = (x, y, ww, hh) => { ctx.beginPath(); ctx.roundRect(x, y, ww, hh, r); };
          // 外阴影：0 3px 0 + 0 4px 8px
          ctx.fillStyle = 'rgba(0,0,0,.35)';
          rr(m, m + 3, w, h); ctx.fill();
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,.35)';
          ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
          ctx.fillStyle = bgc; rr(m, m, w, h); ctx.fill();
          ctx.restore();
          // 底色 + 立体渐变
          ctx.fillStyle = bgc; rr(m, m, w, h); ctx.fill();
          const gr = ctx.createLinearGradient(0, m, 0, m + h);
          gr.addColorStop(0, 'rgba(255,255,255,.32)');
          gr.addColorStop(.46, 'rgba(255,255,255,.08)');
          gr.addColorStop(.54, 'rgba(0,0,0,.08)');
          gr.addColorStop(1, 'rgba(0,0,0,.22)');
          ctx.fillStyle = gr; rr(m, m, w, h); ctx.fill();
          // 内侧高光 / 暗边
          ctx.save(); rr(m, m, w, h); ctx.clip();
          ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.fillRect(m, m, w, 1);
          ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(m, m + h - 1, w, 1);
          ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(m, m, 1, h);
          ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(m + w - 1, m, 1, h);
          ctx.restore();
        });
        const sp = new PIXI.Sprite(tex);
        sp.x = -m; sp.y = -m;
        view.addChild(sp);
        const t = txt(p.text || '按钮', {
          size: p.size || 14, color: p.color || '#fff',
          weight: '600', letterSpacing: 1, shadow: true, shadowAlpha: .45,
        });
        t.anchor.set(.5);
        t.x = w / 2; t.y = h / 2;
        view.addChild(t);
        view.__setText = s => { t.text = s; };
        view.__button = { body: sp, label: t };
        break;
      }

      case 'backbutton': {
        const bg = p.bg || '#2b3245';
        const r = p.radius != null ? +p.radius : 10;
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, r, bg);
        strokeRoundRect(g, 0, 0, w, h, r, 1, 0x5a6480);
        view.addChild(g);
        const label = txt(p.text != null && p.text !== '' ? p.text : '←', {
          size: p.size != null ? +p.size : Math.max(12, Math.round(Math.min(w, h) * 0.5)),
          color: p.color || '#ffffff',
          bold: true,
        });
        label.anchor.set(.5);
        label.x = w / 2;
        label.y = h / 2;
        view.addChild(label);
        break;
      }

      case 'progressbar': {
        const v = Math.max(0, Math.min(100, +p.value || 0));
        const r = h / 2;
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, r, 0x40100e);
        strokeRoundRect(g, 0, 0, w, h, r, 1, 0x7a3b2e);
        view.addChild(g);
        if (v > 0) {
          const maskG = new PIXI.Graphics();
          fillRoundRect(maskG, 1, 1, w - 2, h - 2, r - 1, 0xffffff);
          const fg = new PIXI.Graphics();
          fg.rect(1, 1, (w - 2) * v / 100, h - 2).fill(p.color || '#ff5340');
          fg.mask = maskG;
          view.addChild(maskG, fg);
        }
        break;
      }

      case 'tabs': {
        const items = String(p.items || '').split(',').filter(Boolean).map(s => s.trim());
        const n = items.length;
        if (!n) break;
        const gap = 2;
        const cw = (w - (n - 1) * gap) / n;
        const rects = [];
        let active = p.active | 0;
        items.forEach((label, i) => {
          const x = i * (cw + gap);
          const cg = new PIXI.Graphics();
          cg.x = x;
          view.addChild(cg);
          const t = txt(label, { size: 13, color: '#aabbcc' });
          t.anchor.set(.5);
          t.x = x + cw / 2; t.y = h / 2;
          view.addChild(t);
          const draw = on => {
            cg.clear();
            fillRoundRect(cg, 0, 0, cw, h, 0, on ? 0x2e6bd6 : 0x1a2030);
            strokeRoundRect(cg, 0, 0, cw, h, 0, 1, 0x333c56);
            t.style.fill = on ? '#ffffff' : '#aabbcc';
          };
          draw(i === active);
          rects.push({ x, w: cw, draw });
        });
        view.__tabs = {
          items: rects,
          setActive(i) {
            rects.forEach((r2, j) => r2.draw(j === i));
            active = i;
          },
        };
        break;
      }

      case 'input': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 4, 0xffffff);
        strokeRoundRect(g, 0, 0, w, h, 4, 1, 0x999999);
        view.addChild(g);
        const t = txt(p.placeholder || '', { size: 13, color: '#999999' });
        t.anchor.set(0, .5);
        t.x = 9; t.y = h / 2;
        view.addChild(t);
        view.__input = { placeholder: t };
        break;
      }

      case 'navbar': {
        const items = String(p.items || '').split(',').filter(Boolean).map(s => s.trim());
        const n = items.length;
        if (!n) break;
        const cw = w / n;
        const rects = [];
        let active = p.active | 0;
        items.forEach((label, i) => {
          const x = i * cw;
          const cg = new PIXI.Graphics();
          cg.x = x;
          view.addChild(cg);
          const t = txt(label, { size: 14, color: '#cfd6ee' });
          t.anchor.set(.5);
          t.x = x + cw / 2; t.y = h / 2;
          view.addChild(t);
          const draw = on => {
            cg.clear();
            cg.rect(0, 0, cw, h).fill(on ? 0x2e6bd6 : 0x202742);
            if (i < n - 1) cg.rect(cw - 1, 0, 1, h).fill(0x0e1220);
            t.style.fill = on ? '#ffffff' : '#cfd6ee';
          };
          draw(i === active);
          rects.push({ x, w: cw, label, draw });
        });
        view.__navbar = {
          items: rects,
          setActive(i) {
            rects.forEach((r2, j) => r2.draw(j === i));
            active = i;
          },
        };
        break;
      }

      case 'infodialog': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 8, 0x100e08, .92);
        strokeRoundRect(g, 0, 0, w, h, 8, 2, 0xcaa64c);
        view.addChild(g);
        const t = txt(p.text || '', { size: 13, color: '#ffd76a', wrap: Math.max(20, w - 16), align: 'center' });
        t.anchor.set(.5);
        t.x = w / 2; t.y = h / 2;
        view.addChild(t);
        view.__setText = s => { t.text = s; };
        break;
      }

      case 'checkbox': {
        const bs = 15;
        const by = (h - bs) / 2;
        const box = new PIXI.Graphics();
        view.addChild(box);
        const mark = txt('✓', { size: 11, color: '#ffffff' });
        mark.anchor.set(.5);
        mark.x = bs / 2; mark.y = by + bs / 2;
        view.addChild(mark);
        const t = txt(p.text || '', { size: 13, color: '#ffffff' });
        t.anchor.set(0, .5);
        t.x = bs + 6; t.y = h / 2;
        view.addChild(t);
        let checked = !!p.checked;
        const draw = () => {
          box.clear();
          if (checked) fillRoundRect(box, 0, by, bs, bs, 3, 0x2e6bd6);
          strokeRoundRect(box, 0, by, bs, bs, 3, 1, 0x888888);
          mark.visible = checked;
        };
        draw();
        view.__checkbox = {
          get checked() { return checked; },
          setChecked(b) { checked = !!b; draw(); },
        };
        break;
      }

      case 'slider': {
        let val = Math.max(0, Math.min(100, +p.value || 0));
        const g = new PIXI.Graphics();
        view.addChild(g);
        const thumb = new PIXI.Graphics();
        thumb.circle(0, 0, 7).fill(0xffffff).stroke({ width: 2, color: 0x2e6bd6 });
        view.addChild(thumb);
        const draw = () => {
          const ty = (h - 6) / 2;
          g.clear();
          fillRoundRect(g, 0, ty, w, 6, 3, 0x333c56);
          if (val > 0) fillRoundRect(g, 0, ty, w * val / 100, 6, 3, 0x2e6bd6);
          thumb.x = w * val / 100;
          thumb.y = h / 2;
        };
        draw();
        view.__slider = {
          get value() { return val; },
          setValue(v) { val = Math.max(0, Math.min(100, +v || 0)); draw(); },
        };
        break;
      }

      case 'rigidbody': {
        // 运行模式（游戏包/预览运行）不画调试框：这是编辑器辅助显示，不该出现在成品里
        if (runMode) break;
        const col = p.isKinematic ? 0xffa62e : 0x5cd65c;
        const colS = p.isKinematic ? '#ffa62e' : '#5cd65c';
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 4, col, .08);
        dashedRect(g, 0, 0, w, h, 1, col, 1, 5, 4);
        view.addChild(g);
        const meta = `M:${p.mass} · ${p.isKinematic ? 'Kinematic' : (p.useGravity ? 'Gravity' : 'No Gravity')}`;
        const t3 = txt(meta, { size: 9, color: colS });
        t3.alpha = .75;
        vstack(view, [
          txt('◍', { size: 20, color: colS }),
          txt('Rigidbody', { size: 11, color: colS, weight: '600', letterSpacing: .5 }),
          t3,
        ], w, h, 2);
        break;
      }

      case 'collider': {
        // 运行模式不画调试框，理由同上（rigidbody）
        if (runMode) break;
        const MAT = { bouncy: '弹性', icy: '冰面', wooden: '木质', metal: '金属' };
        const col = p.isTrigger ? 0x2ee6c8 : 0x5cd65c;
        const colS = p.isTrigger ? '#2ee6c8' : '#5cd65c';
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 2, col, p.isTrigger ? .06 : .05);
        if (p.isTrigger) dashedRect(g, 0, 0, w, h, 2, col, 1, 2, 3);
        else strokeRoundRect(g, 0, 0, w, h, 2, 2, col);
        view.addChild(g);
        const t3 = txt(p.isTrigger ? 'Trigger' : (MAT[p.material] || 'Collision'), { size: 9, color: colS });
        t3.alpha = .75;
        vstack(view, [
          txt('▣', { size: 16, color: colS }),
          txt('Collider', { size: 11, color: colS, weight: '600', letterSpacing: .5 }),
          t3,
        ], w, h, 1);
        break;
      }

      case 'capsule': {
        // 运行模式不画调试框，理由同上（rigidbody/collider）
        if (runMode) break;
        const MAT = { bouncy: '弹性', icy: '冰面', wooden: '木质', metal: '金属' };
        const unit = Math.min(w, h);
        const r = Math.max(2, (p.radius != null ? +p.radius : 0.5) * unit);
        const H = Math.max((+p.height || 2) * unit, 2 * r);
        let cw2, ch2;                                // 胶囊像素宽高（按方向）
        if (p.direction === 'x') { cw2 = H; ch2 = 2 * r; }
        else if (p.direction === 'z') { cw2 = 2 * r; ch2 = 2 * r; }
        else { cw2 = 2 * r; ch2 = H; }
        cw2 = Math.min(cw2, w); ch2 = Math.min(ch2, h);  // max-width/height:100%
        const col = p.isTrigger ? 0x2ee6c8 : 0x5cd65c;
        const colS = p.isTrigger ? '#2ee6c8' : '#5cd65c';
        const cap = new PIXI.Container();
        cap.x = (w - cw2) / 2; cap.y = (h - ch2) / 2;
        view.addChild(cap);
        const rad = Math.min(cw2, ch2) / 2;
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, cw2, ch2, rad, col, p.isTrigger ? .06 : .05);
        if (p.isTrigger) dashedRect(g, 0, 0, cw2, ch2, 2, col, 1, 2, 3);
        else strokeRoundRect(g, 0, 0, cw2, ch2, rad, 2, col);
        cap.addChild(g);
        const t3 = txt(p.isTrigger ? 'Trigger' : (MAT[p.material] || 'Collision'), { size: 9, color: colS });
        t3.alpha = .75;
        vstack(cap, [
          txt('⬭', { size: 16, color: colS }),
          txt('Capsule', { size: 11, color: colS, weight: '600', letterSpacing: .5 }),
          t3,
        ], cw2, ch2, 1);
        break;
      }

      /* ---------- 游戏 ---------- */
      case 'joystick': {
        // 虚拟摇杆：无底板背景，外层半透明轮盘 + 中心可拖动摇杆帽（王者荣耀式）
        const scalePct = Math.max(50, Math.min(100, p.scale != null && +p.scale > 0 ? +p.scale : 100));
        const size = Math.max(4, Math.min(w, h) * scalePct / 100);
        const R = size / 2;
        const cx = w / 2, cy = h / 2;
        const color = p.color || '#dbe9ff';
        const opacity = Math.max(0, Math.min(1, p.opacity != null ? +p.opacity : .85));
        const deadZone = Math.max(0, Math.min(.9, p.deadZone != null ? +p.deadZone : .12));
        const baseTex = canvasTex('joystick-base:' + Math.round(size), size, size, (ctx, tw, th) => {
          const rr = Math.min(tw, th) / 2;
          const gr = ctx.createRadialGradient(rr, rr, rr * .12, rr, rr, rr);
          gr.addColorStop(0, 'rgba(255,255,255,0.04)');
          gr.addColorStop(.55, 'rgba(255,255,255,0.07)');
          gr.addColorStop(.8, 'rgba(255,255,255,0.16)');
          gr.addColorStop(.92, 'rgba(255,255,255,0.42)');
          gr.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.beginPath(); ctx.arc(rr, rr, rr - .5, 0, Math.PI * 2); ctx.fillStyle = gr; ctx.fill();
          ctx.beginPath(); ctx.arc(rr, rr, rr * .62, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,255,255,0.22)';
          ctx.lineWidth = Math.max(1, rr * .02); ctx.stroke();
          // 四向小箭头指示
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2;
            const tip = rr * .86, back = rr * .74, hw = rr * .055;
            const px = rr + Math.cos(a) * tip, py = rr + Math.sin(a) * tip;
            const bx = rr + Math.cos(a) * back, by = rr + Math.sin(a) * back;
            const nx = -Math.sin(a), ny = Math.cos(a);
            ctx.beginPath(); ctx.moveTo(px, py);
            ctx.lineTo(bx + nx * hw, by + ny * hw);
            ctx.lineTo(bx - nx * hw, by - ny * hw);
            ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fill();
          }
        });
        const knobSize = size * .42;
        const knobTex = canvasTex('joystick-knob:' + Math.round(size), knobSize, knobSize, (ctx, tw, th) => {
          const rr = Math.min(tw, th) / 2;
          const gr = ctx.createRadialGradient(rr * .72, rr * .65, rr * .08, rr, rr, rr);
          gr.addColorStop(0, 'rgba(255,255,255,0.96)');
          gr.addColorStop(.42, 'rgba(255,255,255,0.7)');
          gr.addColorStop(.82, 'rgba(255,255,255,0.38)');
          gr.addColorStop(1, 'rgba(255,255,255,0.55)');
          ctx.beginPath(); ctx.arc(rr, rr, rr - 1, 0, Math.PI * 2); ctx.fillStyle = gr; ctx.fill();
          ctx.beginPath(); ctx.arc(rr, rr, rr - 1, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,255,255,0.85)';
          ctx.lineWidth = Math.max(1.5, rr * .06); ctx.stroke();
        });
        const base = new PIXI.Sprite(baseTex);
        base.anchor.set(.5); base.position.set(cx, cy); base.tint = color;
        const knob = new PIXI.Sprite(knobTex);
        knob.anchor.set(.5); knob.position.set(cx, cy); knob.tint = color;
        const wrap = new PIXI.Container();
        wrap.alpha = opacity;
        wrap.addChild(base, knob);
        view.addChild(wrap);
        const max = Math.max(1, R - knobSize / 2);
        const J = { knob, cx, cy, max, deadZone, value: { x: 0, y: 0 } };
        J.apply = (lx, ly) => {
          let dx = lx - cx, dy = ly - cy;
          const dist = Math.hypot(dx, dy);
          if (dist > max) { dx = dx / dist * max; dy = dy / dist * max; }
          knob.position.set(cx + dx, cy + dy);
          let nx = dx / max, ny = dy / max;
          if (Math.hypot(nx, ny) < deadZone) { nx = 0; ny = 0; }
          J.value.x = nx; J.value.y = ny;
        };
        J.reset = () => {
          knob.position.set(cx, cy);
          J.value.x = 0; J.value.y = 0;
        };
        view.__joystick = J;
        break;
      }
      case 'tilemap': {
        // 瓦片地图：编辑器里画格子线与障碍红块（辅助显示）；
        // 运行模式画绑定地图资源的底图（bgImage），碰撞/寻路仍走 obstacles 数据，
        // 不依赖渲染。视口平移由 camera.js 负责，这里只画世界内容。
        // 未显式绑定地图资源时，退回工程里最新保存的那张（属性面板已无选择器）
        const tList = State.project.tilemaps || [];
        const ref = (p.map && tList.find(t => t.id === p.map)) || (tList.length ? tList[tList.length - 1] : null);
        if (runMode) {
          const bg = ref && (ref.bgImage || ref.src);
          if (bg) {
            loadTexture(assetSrc(bg), tex => {
              if (view.destroyed) return;
              const sp = new PIXI.Sprite(tex);
              sp.width = w; sp.height = h;
              view.addChildAt(sp, 0);
            });
          }
          break;
        }
        const cell = ref ? ref.cell : (p.cell | 0 || 32);
        const obsList = ref ? ref.obstacles : p.obstacles || [];
        const g = new PIXI.Graphics();
        for (let x = 0; x <= w; x += cell) g.rect(x, 0, 1, h).fill({ color: 0x8c7d5a, alpha: .35 });
        for (let y = 0; y <= h; y += cell) g.rect(0, y, w, 1).fill({ color: 0x8c7d5a, alpha: .35 });
        obsList.forEach(k => {
          const [c, r] = String(k).split(',').map(Number);
          const ox = c * cell, oy = r * cell;
          if (c < 0 || r < 0 || ox >= w || oy >= h) return;
          g.rect(ox + 1, oy + 1, Math.min(cell, w - ox) - 2, Math.min(cell, h - oy) - 2).fill({ color: 0xd23a3a, alpha: .4 });
        });
        view.addChild(g);
        break;
      }

      case 'player': {
        // 换装角色：待机 / 走路 / 攻击 三套图集按动作分别配置与播放
        const scale = Math.max(.05, +p.scale || 1);
        let fx = p.flipX ? -1 : 1;
        const nval = (k, fb) => {
          const v = p[k];
          if (v === undefined || v === null || v === '') return fb;
          const n = Number(v);
          return Number.isFinite(n) && n > 0 ? n : fb;
        };
        const idleSrc = p.idleSrc || p.src || '';
        const mk = key => {
          const src = key === 'idle' ? idleSrc : (p[key + 'Src'] || idleSrc);
          const cols = Math.max(1, Math.floor(key === 'idle' ? nval('idleCols', nval('cols', 4)) : nval(key + 'Cols', 4)));
          const rows = Math.max(1, Math.floor(key === 'idle' ? nval('idleRows', nval('rows', 1)) : nval(key + 'Rows', 1)));
          const cap = cols * rows;
          const frames = Math.max(1, Math.min(cap, Math.floor(key === 'idle' ? nval('idleFrames', nval('frames', Math.min(4, cap))) : nval(key + 'Frames', Math.min(4, cap)))));
          const fps = Math.max(1, Math.min(60, key === 'idle' ? nval('idleFps', nval('fps', 8)) : nval(key + 'Fps', 8)));
          return { src, cols, rows, frames, fps };
        };
        const actions = { idle: mk('idle'), walk: mk('walk'), attack: mk('attack') };
        const hasAny = Object.keys(actions).some(k => actions[k].src);
        if (hasAny) {
          const sp = new PIXI.Sprite(PIXI.Texture.EMPTY);
          sp.anchor.set(.5);
          sp.x = w / 2; sp.y = h / 2;
          view.addChild(sp);
          const applyXf = () => {
            if (!sp.texture || sp.texture === PIXI.Texture.EMPTY) return;
            sp.width = w * scale; sp.height = h * scale;
            sp.scale.x = Math.abs(sp.scale.x) * fx;
          };
          const want = p.defaultAction === 'walk' || p.defaultAction === 'attack' ? p.defaultAction : 'idle';
          let current = actions[want].src ? want : (actions.idle.src ? 'idle' : (Object.keys(actions).find(k => actions[k].src) || 'idle'));
          const loaded = {};
          let curFrames = null, curFps = 8, lastFrame = -1, actionStart = performance.now();
          const showAction = name => {
            const d = loaded[name];
            if (!d || !d.frames.length) { curFrames = null; return; }
            curFrames = d.frames; curFps = d.fps; actionStart = performance.now();
            lastFrame = 0; sp.texture = d.frames[0]; applyXf();
          };
          const setAction = name => {
            if (!actions[name] || name === current) return;
            current = name;
            showAction(name);
          };
          Object.keys(actions).forEach(name => {
            const a = actions[name];
            if (!a.src) return;
            loadTexture(assetSrc(a.src), tex => {
              if (view.destroyed) return;
              tex.source.scaleMode = 'nearest';          // image-rendering: pixelated
              const fw = tex.width / a.cols, fh = tex.height / a.rows;
              const frameTexs = [];
              for (let i = 0; i < a.frames; i++) {
                frameTexs.push(new PIXI.Texture({
                  source: tex.source,
                  frame: new PIXI.Rectangle((i % a.cols) * fw, Math.floor(i / a.cols) * fh, fw, fh),
                }));
              }
              loaded[name] = { frames: frameTexs, fps: a.fps };
              if (name === current) showAction(name);
            });
          });
          if (p.autoplay) {
            addTicker(view, () => {
              if (!curFrames || curFrames.length <= 1) return;
              const i = Math.floor((performance.now() - actionStart) / 1000 * curFps) % curFrames.length;
              if (i !== lastFrame) { lastFrame = i; sp.texture = curFrames[i]; applyXf(); }
            });
          }
          view.__setFlipX = f => {
            if (view.destroyed) return;
            fx = f ? -1 : 1;
            sp.scale.x = Math.abs(sp.scale.x) * fx;
          };
          view.__setAction = setAction;
          view.__getAction = () => current;
          break;
        }
        const bw = Math.max(2, Math.round(w * .55));
        const bh = Math.max(2, Math.round(h * .88));
        const tex = canvasTex(`player:${bw}x${bh}`, bw, bh, ctx => {
          const gr = ctx.createLinearGradient(0, 0, 0, bh);
          gr.addColorStop(.3, '#8a8f9c');
          gr.addColorStop(.9, '#565b68');
          ctx.beginPath(); ctx.roundRect(0, 0, bw, bh, [6, 6, 3, 3]);
          ctx.fillStyle = gr; ctx.fill();
          // 头部肤色圆（radial ellipse at 50% 22%, #e8d3b0 18%）
          const cx = bw / 2, cy = bh * .22;
          const R = Math.hypot(Math.max(cx, bw - cx), Math.max(cy, bh - cy)) * .18;
          ctx.save();
          ctx.beginPath(); ctx.roundRect(0, 0, bw, bh, [6, 6, 3, 3]); ctx.clip();
          ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
          ctx.fillStyle = '#e8d3b0'; ctx.fill();
          ctx.restore();
        });
        const sp = new PIXI.Sprite(tex);
        sp.anchor.set(.5);
        sp.x = w / 2; sp.y = h - bh / 2;               // 脚底贴底，围绕躯干中心缩放/翻转
        sp.width = bw * scale; sp.height = bh * scale;
        sp.scale.x = Math.abs(sp.scale.x) * fx;
        view.addChild(sp);
        view.__setFlipX = f => {
          if (view.destroyed) return;
          sp.scale.x = Math.abs(sp.scale.x) * (f ? -1 : 1);
        };
        view.__setAction = () => {};
        view.__getAction = () => 'idle';
        break;
      }

      case 'avatar': {
        const hs = h;                                // 头像框：正方形，高度=组件高
        const headUrl = p.src ? assetSrc(p.src) : '';
        if (headUrl) {
          const maskG = new PIXI.Graphics();
          fillRoundRect(maskG, 2, 2, hs - 4, hs - 4, 4, 0xffffff);
          const sp = new PIXI.Sprite(PIXI.Texture.EMPTY);
          sp.mask = maskG;
          view.addChild(maskG, sp);
          loadTexture(headUrl, tex => {
            if (view.destroyed) return;
            sp.texture = tex;
            const s = Math.max((hs - 4) / tex.width, (hs - 4) / tex.height);
            sp.scale.set(s);
            sp.x = 2 + (hs - 4 - tex.width * s) / 2;
            sp.y = 2 + (hs - 4 - tex.height * s) / 2;
          });
        } else {
          const tex = canvasTex(`avhead:${Math.round(hs)}`, hs, hs, ctx => {
            const cx = hs / 2, cy = hs * .38;
            const R = Math.hypot(cx, hs - cy);
            const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
            gr.addColorStop(0, '#d8b98a'); gr.addColorStop(.30, '#d8b98a');
            gr.addColorStop(.32, '#23324a'); gr.addColorStop(1, '#23324a');
            ctx.beginPath(); ctx.roundRect(1, 1, hs - 2, hs - 2, 5);
            ctx.fillStyle = gr; ctx.fill();
          });
          view.addChild(new PIXI.Sprite(tex));
        }
        const headG = new PIXI.Graphics();
        strokeRoundRect(headG, 0, 0, hs, hs, 6, 2, 0xcaa64c);
        view.addChild(headG);
        // 右侧信息列（相对居中上移 10px）
        const x0 = hs + 6;
        const lvT = txt('lv.' + (p.level | 0 || 1), { size: 12, color: '#ffffff', shadow: true });
        const nickT = p.name ? txt(p.name, { size: 14, color: '#ffffff', shadow: true }) : null;
        const lineH = Math.max(lvT.height, nickT ? nickT.height : 0);
        const total = lineH + 3 + 6;
        const y0 = h / 2 - 10 - total / 2;
        lvT.x = x0; lvT.y = y0 + lineH - lvT.height;
        view.addChild(lvT);
        if (nickT) {
          nickT.x = x0 + lvT.width + 10;
          nickT.y = y0 + lineH - nickT.height;
          view.addChild(nickT);
        }
        // 经验条 100×6（绿色系）
        const barY = y0 + lineH + 3;
        const barG = new PIXI.Graphics();
        fillRoundRect(barG, x0, barY, 100, 6, 3, 0x0b2b16);
        strokeRoundRect(barG, x0, barY, 100, 6, 3, 1, 0x2f7a43);
        view.addChild(barG);
        const exp = Math.max(0, Math.min(100, +((p.exp != null ? p.exp : (p.hp != null ? p.hp : 70))) || 0));
        if (exp > 0) {
          const strip = canvasTex('expfill:4', 4, 4, ctx => {
            const gr = ctx.createLinearGradient(0, 0, 0, 4);
            gr.addColorStop(0, '#9bf67a'); gr.addColorStop(1, '#2e9e4f');
            ctx.fillStyle = gr; ctx.fillRect(0, 0, 4, 4);
          });
          const fsp = new PIXI.Sprite(strip);
          fsp.x = x0 + 1; fsp.y = barY + 1;
          fsp.width = 98 * exp / 100; fsp.height = 4;
          view.addChild(fsp);
        }
        break;
      }

      case 'currency': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, h / 2, 0x000000, .55);
        strokeRoundRect(g, 0, 0, w, h, h / 2, 1, 0x666666);
        view.addChild(g);
        const blue = p.kind === 'blue';
        const tex = canvasTex('coin:' + (blue ? 'blue' : 'gold'), 18, 18, ctx => {
          const gr = ctx.createRadialGradient(18 * .35, 18 * .3, 0, 18 * .35, 18 * .3, 16);
          if (blue) { gr.addColorStop(0, '#a8d8ff'); gr.addColorStop(.7, '#1766c4'); gr.addColorStop(1, '#1766c4'); }
          else { gr.addColorStop(0, '#ffe89a'); gr.addColorStop(.7, '#d4a017'); gr.addColorStop(1, '#d4a017'); }
          ctx.beginPath(); ctx.arc(9, 9, 9, 0, Math.PI * 2);
          ctx.fillStyle = gr; ctx.fill();
        });
        const coin = new PIXI.Sprite(tex);
        coin.x = 4; coin.y = (h - 18) / 2;
        view.addChild(coin);
        const t = txt(formatLargeNumber(p.amount), { size: 13, color: '#ffffff' });
        t.anchor.set(0, .5);
        t.x = 4 + 18 + 6; t.y = h / 2;
        view.addChild(t);
        view.__setText = s => { t.text = formatLargeNumber(s); };
        break;
      }

      case 'skillbar': {
        const slotCount = (typeof SKILLBAR_SLOT_COUNT === 'number') ? SKILLBAR_SLOT_COUNT : 5;
        const gap = Math.max(0, p.gap != null ? +p.gap || 0 : 6);
        const horizontal = p.layout === 'row'; // 默认竖排
        const totalGap = (slotCount - 1) * gap;
        const sw = horizontal ? Math.max(4, (w - totalGap) / slotCount) : w;
        const sh = horizontal ? h : Math.max(4, (h - totalGap) / slotCount);
        const keys = (typeof WIDGET_DEMO !== 'undefined' && Array.isArray(WIDGET_DEMO.skillKeys))
          ? WIDGET_DEMO.skillKeys : ['1', '2', '3', '4', '5'];
        const projSkills = (typeof State !== 'undefined' && State.project && Array.isArray(State.project.skills)) ? State.project.skills : [];
        const configs = (typeof resolveSkillbarSlots === 'function') ? resolveSkillbarSlots(p, projSkills) : [];
        const baseIcon = p.iconSize | 0;
        const iconSize = baseIcon > 0 ? baseIcon : Math.max(10, Math.min(28, Math.round(Math.min(sw, sh) * .5)));
        const bgColor = p.bgColor || '#16181f';
        const borderColor = p.borderColor || '#3a3f52';
        const showKey = p.showKey !== false;
        const bgLayer = new PIXI.Graphics();       // 格子背景/边框
        const cooldownLayer = new PIXI.Graphics(); // 冷却遮罩
        const icons = [], keysViews = [], nums = [];
        const hit = [];
        for (let i = 0; i < slotCount; i++) {
          const cfg = configs[i] || { icon: '?', cooldown: 0, script: '' };
          const x = horizontal ? i * (sw + gap) : 0;
          const y = horizontal ? 0 : i * (sh + gap);
          hit.push({ x, y, w: sw, h: sh });
          fillRoundRect(bgLayer, x, y, sw, sh, 6, bgColor);
          strokeRoundRect(bgLayer, x, y, sw, sh, 6, 1, borderColor);
          const ic = txt(cfg.icon || '?', { size: iconSize });
          ic.anchor.set(.5);
          ic.x = x + sw / 2; ic.y = y + sh / 2;
          icons.push(ic);
          if (showKey) {
            const key = txt(keys[i % keys.length], { size: 9, color: '#cfd6ea', bold: true });
            key.x = x + 3; key.y = y + 1;
            keysViews.push(key);
          }
          const num = txt('', { size: Math.min(16, Math.max(11, Math.round(Math.min(sw, sh) * .42))), color: '#ffffff', bold: true, shadow: true });
          num.anchor.set(.5);
          num.x = x + sw / 2; num.y = y + sh / 2;
          num.visible = false;
          nums.push(num);
        }
        view.addChild(bgLayer);
        icons.forEach(item => view.addChild(item));
        keysViews.forEach(item => view.addChild(item));
        view.addChild(cooldownLayer);
        nums.forEach(item => view.addChild(item));
        const state = configs.map(() => ({ end: 0, total: 0 }));
        const sb = {
          hit, slots: configs, state,
          update(now) {
            now = now != null ? now : performance.now();
            cooldownLayer.clear();
            let active = false;
            for (let i = 0; i < slotCount; i++) {
              const st = state[i];
              const remainingMs = st.end - now;
              if (st.total > 0 && remainingMs > 0) {
                active = true;
                const ratio = Math.max(0, Math.min(1, remainingMs / (st.total * 1000)));
                const r = hit[i];
                cooldownLayer.roundRect(r.x + 1, r.y + 1, Math.max(1, r.w - 2), Math.max(1, (r.h - 2) * ratio), 4)
                  .fill({ color: 0x070a10, alpha: .68 });
                icons[i].alpha = .45;
                nums[i].text = String(Math.ceil(remainingMs / 1000));
                nums[i].visible = true;
              } else {
                if (st.total > 0) { st.end = 0; st.total = 0; }
                icons[i].alpha = 1;
                nums[i].visible = false;
              }
            }
            return active;
          },
        };
        view.__skillbar = sb;
        sb.update();
        break;
      }

      case 'talenttree': {
        const branches = WIDGET_DEMO.talentBranches || [];
        const unlocked = Array.isArray(p.unlocked) ? p.unlocked : [];
        const points = p.points != null ? +p.points || 0 : 5;
        const pad = 12, titleH = 32, headerH = 24;
        const cols = Math.max(1, branches.length);
        const colW = (w - pad * 2) / cols;
        const top = titleH + headerH + 8;
        const rows = Math.max(1, ...branches.map(b => (b.talents || []).length));
        const rowH = Math.max(52, (h - top - 12) / rows);
        const bg = new PIXI.Graphics();
        fillRoundRect(bg, 0, 0, w, h, 10, '#1b2133', .96);
        strokeRoundRect(bg, 0, 0, w, h, 10, 1.5, '#3a425c');
        view.addChild(bg);
        const t = txt(p.title || '流派天赋树', { size: 15, color: '#e8edf8', bold: true });
        t.x = pad; t.y = 9;
        view.addChild(t);
        const pt = txt('天赋点 ' + points, { size: 12, color: '#ffd76a', bold: true });
        pt.anchor.set(1, 0);
        pt.x = w - pad; pt.y = 11;
        view.addChild(pt);
        const links = new PIXI.Graphics();
        view.addChild(links);
        const nodes = new PIXI.Graphics();
        view.addChild(nodes);
        const hit = [], byId = {};
        branches.forEach((b, bi) => {
          const colX = pad + bi * colW;
          const cx = colX + colW / 2;
          const header = new PIXI.Graphics();
          fillRoundRect(header, colX + 3, titleH + 4, colW - 6, headerH - 2, 5, b.color || '#6fb7ff', .18);
          view.addChild(header);
          const hd = txt(b.name || ('流派' + (bi + 1)), { size: 12, color: b.color || '#8fb3ff', bold: true });
          hd.anchor.set(.5, 0);
          hd.x = cx; hd.y = titleH + 7;
          view.addChild(hd);
          const list = b.talents || [];
          const r = Math.max(13, Math.min(22, Math.min(colW * .28, rowH * .28)));
          const cyOf = i => top + i * rowH + r + 4;
          for (let i = 0; i < list.length - 1; i++) {
            links.moveTo(cx, cyOf(i) + r + 12).lineTo(cx, cyOf(i + 1) - r)
              .stroke({ width: 1.5, color: b.color || '#6fb7ff', alpha: .45 });
          }
          list.forEach((tal, i) => {
            byId[tal.id] = tal;
            const cy = cyOf(i);
            const owned = unlocked.includes(tal.id);
            const canBuy = !owned && (tal.require || []).every(id => unlocked.includes(id));
            const col = b.color || '#6fb7ff';
            if (owned) {
              nodes.circle(cx, cy, r).fill({ color: col, alpha: .32 });
              nodes.circle(cx, cy, r).stroke({ width: 2, color: col, alpha: 1 });
            } else if (canBuy) {
              nodes.circle(cx, cy, r).fill({ color: 0x222b42, alpha: 1 });
              nodes.circle(cx, cy, r).stroke({ width: 2, color: col, alpha: .85 });
            } else {
              nodes.circle(cx, cy, r).fill({ color: 0x1a2030, alpha: 1 });
              nodes.circle(cx, cy, r).stroke({ width: 1, color: 0x4a546e, alpha: .8 });
            }
            const ic = txt(tal.icon || '★', { size: Math.max(12, Math.round(r * 1.05)) });
            ic.anchor.set(.5);
            ic.x = cx; ic.y = cy;
            ic.alpha = owned || canBuy ? 1 : .45;
            view.addChild(ic);
            const nm = txt(tal.name || tal.id, { size: 10, color: owned ? '#ffffff' : (canBuy ? '#cfd9f2' : '#707a94') });
            nm.anchor.set(.5, 0);
            nm.x = cx; nm.y = cy + r + 4;
            view.addChild(nm);
            const badge = txt(String(Math.max(0, +tal.cost || 0)) + '点', { size: 8, color: owned ? '#9be7a8' : '#8b96ad' });
            badge.anchor.set(.5, 0);
            badge.x = cx; badge.y = cy + r + 18;
            view.addChild(badge);
            hit.push({ x: cx - colW / 2, y: cy - r - 4, w: colW, h: Math.min(rowH, r * 2 + 36), talent: tal });
          });
        });
        view.__talenttree = { hit, byId };
        break;
      }

      case 'healthbar': {
        const v = Math.max(0, Math.min(100, +p.value || 0));
        const r = h / 2;
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, r, 0x2b0d0b);
        strokeRoundRect(g, 0, 0, w, h, r, 1, 0x86452f);
        view.addChild(g);
        if (v > 0 && h > 2) {
          const ih = h - 2;
          const strip = canvasTex('hbfill:' + Math.round(ih), 4, ih, ctx => {
            const gr = ctx.createLinearGradient(0, 0, 0, ih);
            gr.addColorStop(0, '#ff6a52'); gr.addColorStop(1, '#a51408');
            ctx.fillStyle = gr; ctx.fillRect(0, 0, 4, ih);
          });
          const maskG = new PIXI.Graphics();
          fillRoundRect(maskG, 1, 1, w - 2, ih, r - 1, 0xffffff);
          const sp = new PIXI.Sprite(strip);
          sp.x = 1; sp.y = 1;
          sp.width = (w - 2) * v / 100; sp.height = ih;
          sp.mask = maskG;
          view.addChild(maskG, sp);
        }
        break;
      }

      case 'minimap': {
        // 圆形小地图：地图底图比视口大 3 倍，绑定角色后可随角色移动滚动
        const MAP_SCALE = 3;
        const mapW = w * MAP_SCALE, mapH = h * MAP_SCALE;
        const cx = w / 2, cy = h / 2;
        const radius = Math.max(1, Math.min(w, h) / 2);
        const content = new PIXI.Container();
        const bg = new PIXI.Graphics();
        bg.rect(0, 0, mapW, mapH).fill(0xd8d2c2);
        // 网格纹理
        const grid = Math.max(14, Math.round(mapW / 14));
        for (let x = 0; x <= mapW; x += grid) bg.moveTo(x, 0).lineTo(x, mapH);
        for (let y = 0; y <= mapH; y += grid) bg.moveTo(0, y).lineTo(mapW, y);
        bg.stroke({ width: 1, color: 0x9c9482, alpha: 0.18 });
        // 地形色块：森林 / 水域 / 道路
        const patch = (cx, cy, rx, ry, color, alpha) => {
          bg.ellipse(cx * mapW, cy * mapH, rx * mapW, ry * mapH).fill({ color, alpha });
        };
        patch(.18, .24, .13, .09, 0x9fbf8a, .55);
        patch(.78, .16, .11, .08, 0x9fbf8a, .5);
        patch(.58, .74, .15, .10, 0x9fbf8a, .48);
        patch(.86, .62, .09, .07, 0x9fbf8a, .55);
        patch(.36, .54, .09, .07, 0x9ab8cc, .65);
        bg.moveTo(.04 * mapW, .12 * mapH)
          .bezierCurveTo(.32 * mapW, .28 * mapH, .48 * mapW, .52 * mapH, .72 * mapW, .92 * mapH)
          .stroke({ width: Math.max(6, mapW * .028), color: 0xeee7d5, alpha: .85 });
        const baseX = w / 2 - mapW / 2, baseY = h / 2 - mapH / 2;
        bg.x = baseX; bg.y = baseY;
        content.addChild(bg);
        // 圆形视口遮罩
        const mask = new PIXI.Graphics();
        mask.circle(cx, cy, radius).fill(0xffffff);
        view.addChild(content, mask);
        content.mask = mask;
        // 固定圆形边框
        const border = new PIXI.Graphics();
        border.circle(cx, cy, Math.max(1, radius - 1)).stroke({ width: 2, color: 0x555555 });
        view.addChild(border);
        // 固定角色标记点
        const dot = new PIXI.Graphics();
        dot.circle(w * .46 + 3, h * .46 + 3, 3).fill(0x2ecc71);
        dot.circle(w * .46 + 3, h * .46 + 3, 4.5).stroke({ width: 1, color: 0xffffff, alpha: .85 });
        content.addChild(dot);
        if (p.title) {
          const bar = new PIXI.Graphics();
          bar.rect(2, h - 2 - 20, w - 4, 20).fill({ color: 0x000000, alpha: .65 });
          content.addChild(bar);
          const t = txt(p.title, { size: 12, color: '#ffffff' });
          t.anchor.set(.5);
          t.x = cx; t.y = h - 2 - 10;
          content.addChild(t);
        }
        // 顶部居中坐标文字（绑定角色时由预览逻辑实时更新）
        const coord = txt('X:0 Y:0', { size: 10, color: '#ffffff' });
        coord.anchor.set(.5, 0);
        coord.x = cx; coord.y = Math.max(3, cy - radius * .82);
        content.addChild(coord);
        // 角色移动量 -> 底图反向平移（视差系数 0.2），并限制不露出视口边缘
        view.__minimap = {
          setOffset(rdx, rdy) {
            const k = 0.2;
            bg.x = Math.max(w - mapW, Math.min(0, baseX - rdx * k));
            bg.y = Math.max(h - mapH, Math.min(0, baseY - rdy * k));
          },
          setCoord(x, y) {
            coord.text = `X:${Math.round(x)} Y:${Math.round(y)}`;
          },
        };
        break;
      }

      case 'combatpopup': {
        const fsize = Math.max(6, Math.min(120, p.size != null && +p.size > 0 ? +p.size : 13));
        const t = txt(p.text || '-128', {
          size: fsize,
          color: p.color || '#ff5340',
          font: p.font || '',
          bold: true,
          shadow: p.shadow !== false,
          stroke: !!p.stroke,
          strokeColor: '#000000',
          strokeWidth: Math.max(1, Math.round(fsize * .14)),
        });
        t.anchor.set(.5);
        t.x = w / 2; t.y = h / 2;
        view.addChild(t);
        view.__setText = s => { t.text = s; };
        break;
      }

      case 'supplybar': {
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 4, 0x16181f);
        strokeRoundRect(g, 0, 0, w, h, 4, 1, 0x3a3f52);
        view.addChild(g);
        // 图片资源：在格子内居中完整显示
        if (p.src) {
          const url = assetSrc(p.src);
          if (url) {
            const sp = new PIXI.Sprite(PIXI.Texture.EMPTY);
            sp.anchor.set(.5);
            sp.visible = false;
            view.addChild(sp);
            loadTexture(url, tex => {
              if (view.destroyed) return;
              sp.texture = tex;
              const pad = Math.max(1, Math.min(w, h) * 0.08);
              const s = Math.min((w - pad * 2) / Math.max(1, tex.width), (h - pad * 2) / Math.max(1, tex.height));
              sp.scale.set(s);
              sp.x = w / 2;
              sp.y = h / 2;
              sp.visible = true;
            });
          }
        }
        // 数量：右下角
        const qv = p.count != null && p.count !== '' ? p.count : 1;
        if (qv !== '' && qv != null) {
          const q = txt(String(qv), { size: Math.max(8, Math.round(Math.min(w, h) * 0.34)), color: '#ffffff', bold: true, shadow: true });
          q.anchor.set(1, 1);
          q.x = w - Math.max(2, w * 0.05);
          q.y = h - Math.max(1, h * 0.03);
          view.addChild(q);
        }
        break;
      }

      case 'svgpath': {
        // 路径动画SVG：用浏览器原生 SVG path 解析 d 字符串，按弧长均匀采样后驱动光点沿路径运动
        if (!runMode) {
          const g = new PIXI.Graphics();
          dashedRect(g, 0, 0, w, h, 1, 0xffd76a, .4, 4, 3);
          view.addChild(g);
        }
        const pts = [];
        try {
          const pe = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          pe.setAttribute('d', String(p.path || '').trim());
          const len = pe.getTotalLength();
          if (len > 0) {
            const n = Math.max(2, Math.min(400, Math.ceil(len / 4)));
            for (let i = 0; i <= n; i++) {
              const pt = pe.getPointAtLength(len * i / n);
              pts.push({ x: pt.x, y: pt.y });
            }
          }
        } catch (e) { /* path 非法则不绘制 */ }
        if (pts.length < 2) break;
        if (p.showPath !== false) {
          const line = new PIXI.Graphics();
          pts.forEach((pt, i) => i ? line.lineTo(pt.x, pt.y) : line.moveTo(pt.x, pt.y));
          line.stroke({ width: 1.5, color: p.color || '#ffd76a', alpha: .45 });
          view.addChild(line);
        }
        const size = Math.max(2, +p.size || 14);
        const dur = Math.max(.1, +p.duration || 3);
        const useTex = cb => {
          const url = p.src ? assetSrc(p.src) : '';
          if (url) return loadTexture(url, cb);
          // 无贴图：复用粒子组件的内置白色光点（靠 tint 染色）
          cb(canvasTex('particle-dot', 24, 24, (ctx, tw, th) => {
            const rg = ctx.createRadialGradient(tw / 2, th / 2, 0, tw / 2, th / 2, tw / 2);
            rg.addColorStop(0, 'rgba(255,255,255,1)');
            rg.addColorStop(.4, 'rgba(255,255,255,.9)');
            rg.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = rg;
            ctx.fillRect(0, 0, tw, th);
          }));
        };
        useTex(tex => {
          if (view.destroyed) return;
          const sp = new PIXI.Sprite(tex);
          sp.anchor.set(.5);
          sp.scale.set(size / Math.max(tex.width, 1));
          if (!p.src) sp.tint = p.color || '#ffd76a';
          sp.x = pts[0].x; sp.y = pts[0].y;
          view.addChild(sp);
          let t = 0, done = false;
          addTicker(view, tk => {
            if (done) return;
            t += tk.deltaMS / 1000 / dur;
            if (t >= 1) {
              if (p.loop === false) { t = 1; done = true; } else t %= 1;
            }
            const f = t * (pts.length - 1);
            const i = Math.min(pts.length - 2, f | 0);
            const r = f - i;
            const a = pts[i], b = pts[i + 1];
            sp.x = a.x + (b.x - a.x) * r;
            sp.y = a.y + (b.y - a.y) * r;
            if (p.src) sp.rotation = Math.atan2(b.y - a.y, b.x - a.x); // 贴图时沿切线朝向
          });
        });
        break;
      }

      case 'chatbox': {
        // 聊天框：黑色半透底 + 可切换频道页签 + 多彩频道消息（支持 BBCode）+ 输入栏/纸飞机发送
        // 交互由预览端通过 view.__chatbox API 绑定（setActive / addMessage）
        const op = p.opacity != null ? +p.opacity : .8;
        const fs = Math.max(8, p.size | 0 || 14);
        const g = new PIXI.Graphics();
        fillRoundRect(g, 0, 0, w, h, 4, '#000000', op);
        view.addChild(g);
        const tabs = String(p.tabs || '综合,世界,队伍,公会').split(/[,，]/).map(s => s.trim()).filter(Boolean);
        // 频道色：常见频道固定色（共用 WIDGET_DEMO.chatColors），其余按序取调色板
        const FIXED = Object.assign({}, WIDGET_DEMO.chatColors);
        const PAL = ['#6fb7ff', '#ff9ad5', '#8fe08f', '#f0a35e', '#b892ff', '#5fd4c9'];
        let pi = 0;
        const chColor = name => FIXED[name] || (FIXED[name] = PAL[pi++ % PAL.length]);
        // 布局
        const tabH = fs + 14;
        const inputH = fs + 10;
        const inputRect = { x: 6, y: h - inputH - 4, w: w - 12, h: inputH };
        const lineH = fs + 6;
        const viewH = Math.max(0, h - tabH - 4 - inputH - 8);
        // 页签行与消息区：重建式渲染，切频道/新消息时重画；消息区独立遮罩作滑动视口
        const tabRow = new PIXI.Container(); view.addChild(tabRow);
        const bodyBox = new PIXI.Container(); view.addChild(bodyBox);
        const msgMask = new PIXI.Graphics();
        msgMask.rect(0, tabH + 2, w, viewH + 4).fill(0xffffff);
        view.addChild(msgMask);
        bodyBox.mask = msgMask;
        const hit = [];
        const st = {
          active: 0,
          msgs: WIDGET_DEMO.chatMsgs.map(m => ({ ch: m.ch, text: m.text })),
        };
        const drawTabs = () => {
          tabRow.removeChildren().forEach(c => c.destroy());
          hit.length = 0;
          let tx = 8;
          tabs.forEach((name, i) => {
            const t = txt(name, { size: fs - 1, color: i === st.active ? '#ffd76a' : '#8b96ad' });
            t.x = tx; t.y = 5;
            tabRow.addChild(t);
            if (i === st.active) {
              const u = new PIXI.Graphics();
              u.rect(tx, fs + 9, t.width, 2).fill(0xffd76a);
              tabRow.addChild(u);
            }
            hit.push({ x: tx - 5, w: t.width + 10 });
            tx += t.width + 14;
          });
          const sep = new PIXI.Graphics();
          sep.rect(0, fs + 12, w, 1).fill({ color: 0xffffff, alpha: .12 });
          tabRow.addChild(sep);
        };
        let contentH = 0;
        const scrollMin = () => Math.min(0, viewH - contentH);
        const drawMsgs = () => {
          bodyBox.removeChildren().forEach(c => c.destroy());
          const cur = tabs[st.active];
          // 首个频道视为综合频道显示全部，其余按频道名过滤；全量渲染由遮罩裁剪，支持上下滑动
          const list = st.active === 0 ? st.msgs : st.msgs.filter(m => m.ch === cur);
          contentH = list.length * lineH;
          list.forEach((m, i) => {
            const y = tabH + 4 + i * lineH;
            const pre = txt(`【${m.ch}】`, { size: fs, color: chColor(m.ch) });
            pre.x = 8; pre.y = y;
            bodyBox.addChild(pre);
            // 正文支持 BBCode：转标记后解析为多段彩色文本，单行横向拼接（溢出由遮罩裁剪）
            let mx = 8 + pre.width;
            parseRichText(bbToRich(m.text), { size: fs, color: '#d8dce6' }).forEach(r => {
              if (r.text === '\n') return;   // 聊天消息单行显示，忽略换行
              const t = new PIXI.Text({
                text: r.text,
                style: { fontFamily: FONT, fontSize: r.size, fill: r.color, fontWeight: r.bold ? '700' : '400', fontStyle: r.italic ? 'italic' : 'normal' },
              });
              t.resolution = 2;
              t.x = mx; t.y = y + (fs + 2 - t.height) / 2 + 1;
              mx += t.width;
              bodyBox.addChild(t);
            });
          });
          bodyBox.y = scrollMin();   // 重画后自动滚到最新消息
          if (view.__chatbox && view.__chatbox.onDraw) view.__chatbox.onDraw();   // 通知外部同步滑动控制器
        };
        drawTabs(); drawMsgs();
        // 底部输入栏 + 纸飞机发送按钮（右下角）
        const bar = new PIXI.Graphics();
        fillRoundRect(bar, inputRect.x, inputRect.y, inputRect.w, inputRect.h, 3, '#ffffff', .08);
        view.addChild(bar);
        const hint = txt('按 Enter 输入消息', { size: fs - 1, color: '#7f8ba3' });
        hint.x = 14; hint.y = inputRect.y + (inputRect.h - hint.height) / 2;
        view.addChild(hint);
        const ps = fs + 2;
        const px = inputRect.x + inputRect.w - ps - 7;
        const py = inputRect.y + (inputRect.h - ps) / 2;
        const plane = new PIXI.Graphics();
        plane.poly([px, py, px + ps, py + ps / 2, px, py + ps, px + ps * .28, py + ps / 2]).fill(0xffd76a);
        view.addChild(plane);
        const sendRect = { x: px - 9, y: inputRect.y, w: ps + 16, h: inputRect.h };
        // 整体遮罩防溢出
        const m = new PIXI.Graphics();
        m.rect(0, 0, w, h).fill(0xffffff);
        view.addChild(m);
        view.children.forEach(c => { if (c !== m && c !== g && c !== bodyBox && c !== msgMask) c.mask = m; });
        view.__chatbox = {
          tabH, hit, inputRect, sendRect, hint, viewH,
          get active() { return st.active; },
          get scrollMin() { return scrollMin(); },
          setScroll(off) { bodyBox.y = off; },
          setActive(i) { if (i >= 0 && i < tabs.length && i !== st.active) { st.active = i; drawTabs(); drawMsgs(); } },
          // 场景重建（如手机软键盘弹出触发的重排）后恢复频道与消息
          getState() { return { active: st.active, msgs: st.msgs.map(m => ({ ch: m.ch, text: m.text })) }; },
          setState(s) {
            if (!s) return;
            st.active = (s.active >= 0 && s.active < tabs.length) ? s.active : 0;
            if (Array.isArray(s.msgs)) st.msgs = s.msgs.map(m => ({ ch: m.ch, text: m.text }));
            drawTabs(); drawMsgs();
          },
          addMessage(text, ch) {
            ch = ch || tabs[st.active] || '综合';
            st.msgs.push({ ch, text: String(text) });
            // 每个频道最多保留 30 条，超出时淘汰该频道最旧的一条
            let cnt = 0;
            for (const it of st.msgs) if (it.ch === ch) cnt++;
            if (cnt > 30) st.msgs.splice(st.msgs.findIndex(it => it.ch === ch), 1);
            drawMsgs();
          },
        };
        break;
      }

      default: {
        const g = new PIXI.Graphics();
        g.rect(0, 0, w, h).fill(0x444444);
        view.addChild(g);
      }
    }
  }

  /* =====================================================
   * 场景渲染（清空重建，对应原 renderSceneInto）
   * ===================================================== */
  function renderScenePixi(root, scene, runMode) {
    root.removeChildren().forEach(c => c.destroy({ children: true }));
    const map = new Map();
    // 运行模式：隐藏容器时连带隐藏全部后代（PIXI 容器语义）
    const byId = new Map(scene.nodes.map(n => [n.id, n]));
    const inHiddenChain = n => {
      let cur = n, guard = 0;
      while (cur && guard++ < 99) { if (cur.hidden) return true; cur = byId.get(cur.parent); }
      return false;
    };
    scene.nodes.forEach(node => {
      if (runMode && inHiddenChain(node)) return;
      map.set(node.id, buildNodeView(node, runMode));
    });
    // 真实嵌套：子视图挂进父容器视图，坐标转为相对父（数据层仍保存绝对坐标）
    scene.nodes.forEach(node => {
      const v = map.get(node.id);
      if (!v) return;
      const pv = node.parent ? map.get(node.parent) : null;
      if (pv) {
        const pn = byId.get(node.parent);
        v.__parentNode = pn;
        v.x = node.x - pn.x;
        v.y = node.y - pn.y;
        pv.addChild(v);
      } else {
        root.addChild(v);
      }
    });
    // 置顶（深度排序）：勾选 top 的节点移到根层最上方，最后绘制
    scene.nodes.forEach(node => {
      if (!(node.props && node.props.top)) return;
      const v = map.get(node.id);
      if (!v || v.destroyed) return;
      const curParent = v.parent;
      if (curParent && curParent !== root) curParent.removeChild(v);
      v.__parentNode = null;          // 已提升到根层，坐标按绝对坐标同步
      v.x = node.x;
      v.y = node.y;
      if (v.parent !== root) root.addChild(v);
      else root.setChildIndex(v, root.children.length - 1);
    });
    root.__views = map;
    return map;
  }

  /** 按节点 id 取视图 */
  function getView(root, id) {
    return root.__views ? root.__views.get(id) : null;
  }

  return {
    createPixiStage, resizeStage,
    buildNodeView, rebuildNodeView, syncNodeView,
    renderScenePixi, getView,
    loadTexture, txt,
  };
})();
