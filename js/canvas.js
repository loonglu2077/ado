/* =====================================================
 * canvas.js —— 画布编辑器：缩放/平移、坐标换算、渲染、命中检测、
 *              网格/吸附/对齐线、视口绑定
 *              交互（拖拽/缩放/菜单/快捷键）见 canvas-interactions.js
 *              渲染层：PIXI（pixi-render.js），选择 UI 画在 overlay
 * ===================================================== */

const CanvasEd = {
  vp: null, wrap: null, stage: null, overlay: null, ctx: null,
  app: null, root: null,     // PIXI Application / 场景根容器

  drag: null,          // 当前拖拽状态
  guides: [],          // 当前显示的对齐线 [{dir:'v'|'h', pos}]
  hoverId: null,
  tileSel: null,       // 瓦片地图格子选择 { id, cells:Set<'列,行'> }

  init() {
    this.vp = document.getElementById('canvasViewport');
    this.wrap = document.getElementById('stageWrap');
    this.stage = document.getElementById('stage');
    this.overlay = document.getElementById('overlay');
    this.ctx = this.overlay.getContext('2d');

    this.bindViewport();
    this.bindStage();
    this.bindKeys();
    window.addEventListener('resize', () => this.fitView());
  },

  /** 创建编辑器 PIXI 舞台（App.init 中 await） */
  async initPixi() {
    const p = State.project;
    const { app, root } = await PixiRender.createPixiStage(this.stage, p.designW, p.designH);
    this.app = app;
    this.root = root;
    this.stage.style.width = p.designW + 'px';
    this.stage.style.height = p.designH + 'px';
  },

  /* ================= 视图变换 ================= */
  applyTransform() {
    this.wrap.style.transform = `translate(${State.panX}px, ${State.panY}px) scale(${State.zoom})`;
    if (typeof Statusbar !== 'undefined') Statusbar.syncZoom();   // 缩放显示于底部状态栏
    this.drawOverlay();
  },

  fitView() {
    const p = State.project;
    const r = this.vp.getBoundingClientRect();
    if (State.viewportMode === '100') {
      State.zoom = 1;
    } else if (State.viewportMode === 'design') {
      State.zoom = 1;
    } else { // fit
      const pad = 40;
      State.zoom = Math.min((r.width - pad) / p.designW, (r.height - pad) / p.designH);
      State.zoom = Math.max(0.05, Math.min(4, State.zoom));
    }
    State.panX = (r.width - p.designW * State.zoom) / 2;
    State.panY = Math.max(16, (r.height - p.designH * State.zoom) / 2);
    this.applyTransform();
  },

  setZoom(z, cx, cy) {
    z = Math.max(0.1, Math.min(6, z));
    const r = this.vp.getBoundingClientRect();
    if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
    // 以鼠标为中心缩放
    const sx = (cx - State.panX) / State.zoom;
    const sy = (cy - State.panY) / State.zoom;
    State.zoom = z;
    State.panX = cx - sx * z;
    State.panY = cy - sy * z;
    this.applyTransform();
  },

  /* ================= 坐标换算 ================= */
  toStage(clientX, clientY) {
    const r = this.vp.getBoundingClientRect();
    return {
      x: (clientX - r.left - State.panX) / State.zoom,
      y: (clientY - r.top - State.panY) / State.zoom,
    };
  },

  /* ================= 渲染 ================= */
  render() {
    if (!this.root) return;                    // PIXI 尚未就绪
    const p = State.project;
    this.stage.style.width = p.designW + 'px';
    this.stage.style.height = p.designH + 'px';
    if (this.app.renderer.width !== p.designW || this.app.renderer.height !== p.designH) {
      PixiRender.resizeStage(this.app, p.designW, p.designH);
    }
    PixiRender.renderScenePixi(this.root, curScene(), false);
    this.drawOverlay();
  },

  /** 只更新选中节点的 PIXI 视图位置（拖拽中高频调用，尺寸变化自动重建） */
  syncNodePos(node) {
    if (!this.root) return;
    const v = PixiRender.getView(this.root, node.id);
    if (v) PixiRender.syncNodeView(v, node);
  },

  /** 选中态 + 手柄 + 名称提示（全部画在 overlay） */
  syncSelectionUI() {
    this.drawOverlay();
  },

  /* ================= 命中检测（数据驱动） ================= */
  /** 舞台坐标 -> 最顶层可见节点 */
  hitNodeAt(pt) {
    const nodes = curScene().nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (n.hidden) continue;
      if (pt.x >= n.x && pt.x <= n.x + n.w && pt.y >= n.y && pt.y <= n.y + n.h) return n;
    }
    return null;
  },

  /** 舞台坐标 -> 缩放手柄（仅单选未锁定） */
  hitHandleAt(pt) {
    const sel = selectedNodes();
    if (sel.length !== 1 || sel[0].locked) return null;
    const n = sel[0];
    const half = 4.5 + 5 / State.zoom;         // 手柄半径 + 屏幕 5px 容差
    const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    for (const d of dirs) {
      const cx = d.includes('w') ? n.x : d.includes('e') ? n.x + n.w : n.x + n.w / 2;
      const cy = d.includes('n') ? n.y : d.includes('s') ? n.y + n.h : n.y + n.h / 2;
      if (Math.abs(pt.x - cx) <= half && Math.abs(pt.y - cy) <= half) return { node: n, dir: d };
    }
    return null;
  },

  /* ================= 网格 / 对齐线 ================= */
  drawOverlay() {
    const p = State.project;
    const cv = this.overlay;
    // overlay 覆盖舞台，用设计分辨率坐标 * dpr 简化：直接用设计尺寸
    if (cv.width !== p.designW || cv.height !== p.designH) {
      cv.width = p.designW; cv.height = p.designH;
    }
    cv.style.width = p.designW + 'px';
    cv.style.height = p.designH + 'px';
    const g = this.ctx;
    g.clearRect(0, 0, cv.width, cv.height);

    // 网格
    if (p.grid.show) {
      const s = Math.max(4, p.grid.size | 0 || 20);
      g.strokeStyle = 'rgba(30,60,120,.35)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 0; x <= p.designW; x += s) { g.moveTo(x + .5, 0); g.lineTo(x + .5, p.designH); }
      for (let y = 0; y <= p.designH; y += s) { g.moveTo(0, y + .5); g.lineTo(p.designW, y + .5); }
      g.stroke();
    }

    // 对齐线
    if (this.guides.length) {
      g.strokeStyle = '#ff4fa0';
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath();
      this.guides.forEach(gl => {
        if (gl.dir === 'v') { g.moveTo(gl.pos, 0); g.lineTo(gl.pos, p.designH); }
        else { g.moveTo(0, gl.pos); g.lineTo(p.designW, gl.pos); }
      });
      g.stroke();
      g.setLineDash([]);
    }

    // 瓦片地图选中格子高亮（节点取消选中时自动清空）
    if (this.tileSel && !State.selectedIds.includes(this.tileSel.id)) this.tileSel = null;
    if (this.tileSel) {
      const n = findNode(this.tileSel.id);
      if (n && n.props.static) this.tileSel = null;   // 静态地图：清空格子选择
      else if (n && n.type === 'tilemap' && !n.hidden) {
        const cell = n.props.cell | 0 || 32;
        g.fillStyle = 'rgba(77,141,255,.25)';
        g.strokeStyle = '#4d8dff';
        g.lineWidth = 1;
        this.tileSel.cells.forEach(k => {
          const [c, r] = k.split(',').map(Number);
          g.fillRect(n.x + c * cell, n.y + r * cell, cell, cell);
          g.strokeRect(n.x + c * cell + .5, n.y + r * cell + .5, cell, cell);
        });
      }
    }

    // ---- 选择 UI：悬停高亮 / 选中框 / 手柄 / 名称提示 ----
    const SEL = '#4d8dff';

    // 悬停高亮（虚线框）
    if (this.hoverId && !State.selectedIds.includes(this.hoverId)) {
      const n = findNode(this.hoverId);
      if (n && !n.hidden) {
        g.strokeStyle = '#7ea4ff';
        g.lineWidth = 1;
        g.setLineDash([4, 3]);
        g.strokeRect(n.x + .5, n.y + .5, n.w, n.h);
        g.setLineDash([]);
      }
    }

    const sel = selectedNodes();
    // 选中框
    sel.forEach(n => {
      g.strokeStyle = SEL;
      g.lineWidth = 1.5;
      g.strokeRect(n.x, n.y, n.w, n.h);
    });

    // 缩放手柄（仅单选未锁定：9×9 白底圆角）
    if (sel.length === 1 && !sel[0].locked) {
      const n = sel[0];
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(d => {
        const cx = d.includes('w') ? n.x : d.includes('e') ? n.x + n.w : n.x + n.w / 2;
        const cy = d.includes('n') ? n.y : d.includes('s') ? n.y + n.h : n.y + n.h / 2;
        g.fillStyle = '#fff';
        g.strokeStyle = SEL;
        g.lineWidth = 1.5;
        g.beginPath();
        if (g.roundRect) g.roundRect(cx - 4.5, cy - 4.5, 9, 9, 2);
        else g.rect(cx - 4.5, cy - 4.5, 9, 9);
        g.fill();
        g.stroke();
      });
    }

    // 名称提示条（最后选中的节点）
    if (sel.length >= 1) {
      const n = sel[sel.length - 1];
      const label = (WIDGET_DEFS[n.type] ? WIDGET_DEFS[n.type].label : n.type) + ' ' + n.name;
      g.font = '11px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';
      const tw = g.measureText(label).width + 12;
      const th = 18;
      const tx = n.x, ty = n.y - 4 - th;
      g.fillStyle = 'rgba(26,31,46,.8)';
      g.strokeStyle = 'rgba(255,215,106,.4)';
      g.lineWidth = 1;
      g.beginPath();
      if (g.roundRect) g.roundRect(tx, ty, tw, th, 3);
      else g.rect(tx, ty, tw, th);
      g.fill();
      g.stroke();
      g.fillStyle = '#ffd76a';
      g.textBaseline = 'middle';
      g.fillText(label, tx + 6, ty + th / 2 + .5);
    }
  },

  /** 计算吸附：返回修正后的 x/y 并记录对齐线 */
  applySnapping(node, nx, ny) {
    const p = State.project;
    this.guides = [];
    const TH = 5 / State.zoom; // 吸附阈值（屏幕 5px）

    // 网格吸附
    if (p.grid.snap) {
      const s = Math.max(4, p.grid.size | 0 || 20);
      nx = Math.round(nx / s) * s;
      ny = Math.round(ny / s) * s;
    }

    // 对齐线吸附（其它节点 + 舞台边缘/中线）
    if (p.grid.guides) {
      const targetsV = [0, p.designW / 2, p.designW];
      const targetsH = [0, p.designH / 2, p.designH];
      curScene().nodes.forEach(o => {
        if (State.selectedIds.includes(o.id) || o.hidden) return;
        targetsV.push(o.x, o.x + o.w / 2, o.x + o.w);
        targetsH.push(o.y, o.y + o.h / 2, o.y + o.h);
      });
      const myV = [0, node.w / 2, node.w];   // 相对锚点偏移
      const myH = [0, node.h / 2, node.h];

      let bestV = null, bestH = null;
      targetsV.forEach(t => myV.forEach(off => {
        const d = Math.abs(nx + off - t);
        if (d < TH && (!bestV || d < bestV.d)) bestV = { d, x: t - off, line: t };
      }));
      targetsH.forEach(t => myH.forEach(off => {
        const d = Math.abs(ny + off - t);
        if (d < TH && (!bestH || d < bestH.d)) bestH = { d, y: t - off, line: t };
      }));
      if (bestV) { nx = bestV.x; this.guides.push({ dir: 'v', pos: bestV.line }); }
      if (bestH) { ny = bestH.y; this.guides.push({ dir: 'h', pos: bestH.line }); }
    }
    return { x: nx, y: ny };
  },

  /* ================= 事件绑定 ================= */
  bindViewport() {
    // 滚轮缩放 / 平移
    this.vp.addEventListener('wheel', e => {
      e.preventDefault();
      const r = this.vp.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        this.setZoom(State.zoom * factor, e.clientX - r.left, e.clientY - r.top);
        document.getElementById('viewportSelect').value = State.viewportMode = '100';
      } else {
        State.panX -= e.deltaX;
        State.panY -= e.deltaY;
        this.applyTransform();
      }
    }, { passive: false });

    // 中键 / Alt+左键：拖动平移；空白左键：框选
    this.vp.addEventListener('mousedown', e => {
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        const start = { x: e.clientX, y: e.clientY, px: State.panX, py: State.panY };
        const move = ev => {
          State.panX = start.px + (ev.clientX - start.x);
          State.panY = start.py + (ev.clientY - start.y);
          this.applyTransform();
        };
        const up = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        e.preventDefault();
      } else if (e.button === 0 && e.target === this.vp) {
        this.startMarquee(e);
        e.preventDefault();
      }
    });

    // 组件拖入画布
    this.vp.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    this.vp.addEventListener('drop', e => {
      e.preventDefault();
      const type = e.dataTransfer.getData('widget-type');
      const assetId = e.dataTransfer.getData('asset-id');
      const prefabId = e.dataTransfer.getData('prefab-id');
      const pos = this.toStage(e.clientX, e.clientY);
      if (type) Panels.addWidgetAt(type, pos.x, pos.y);
      else if (assetId) Panels.addAssetImageAt(assetId, pos.x, pos.y);
      else if (prefabId) Panels.addPrefabAt(prefabId, pos.x, pos.y);
    });
  },
};
