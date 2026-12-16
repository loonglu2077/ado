/* =====================================================
 * canvas-interactions.js —— 画布交互：舞台鼠标/右键/双击、框选、
 *              瓦片格子编辑、移动/缩放手柄、右键菜单、快捷键
 * 挂载到 CanvasEd（见 canvas.js）
 * ===================================================== */
Object.assign(CanvasEd, {

  bindStage() {
    // 手柄方向 -> 光标
    const HANDLE_CURSOR = {
      nw: 'nwse-resize', se: 'nwse-resize',
      ne: 'nesw-resize', sw: 'nesw-resize',
      n: 'ns-resize', s: 'ns-resize',
      w: 'ew-resize', e: 'ew-resize',
    };

    // 节点按下：手柄缩放 / 选择 + 开始拖拽（数据驱动命中检测）
    this.stage.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.altKey) return;
      const pt = this.toStage(e.clientX, e.clientY);

      // 优先命中缩放手柄（仅单选未锁定）
      const hh = this.hitHandleAt(pt);
      if (hh) {
        this.startResize(hh.node, hh.dir, e);
        e.preventDefault();
        return;
      }

      const node = this.hitNodeAt(pt);
      if (!node) {
        // 点击舞台空白：框选（未拖动则视为取消选择）
        this.startMarquee(e);
        e.preventDefault();
        return;
      }
      const id = node.id;

      // 瓦片地图已单选（非静态且未绑定地图资源）：进入格子编辑——点击选格、拖拽框选（Shift 追加）
      if (node.type === 'tilemap' && !node.props.static && !node.props.map && State.selectedIds.length === 1 && State.selectedIds[0] === id) {
        this.startTileSelect(e, node);
        e.preventDefault();
        return;
      }

      if (node.locked) {
        // 锁定节点不拦截拖动框选；原地单击仍可选中它查看属性
        this.startMarquee(e, id);
        e.preventDefault();
        return;
      }
      if (e.shiftKey) {
        // 多选切换
        const i = State.selectedIds.indexOf(id);
        if (i >= 0) State.selectedIds.splice(i, 1);
        else State.selectedIds.push(id);
        App.onSelectionChanged();
        return;
      }
      if (!State.selectedIds.includes(id)) {
        State.selectedIds = [id];
        App.onSelectionChanged();
      }
      this.startMove(e);
      e.preventDefault();
    });

    // 悬停提示 + 光标反馈（overlay 绘制悬停框）
    this.stage.addEventListener('mousemove', e => {
      const pt = this.toStage(e.clientX, e.clientY);
      const hh = this.hitHandleAt(pt);
      if (hh) {
        this.stage.style.cursor = HANDLE_CURSOR[hh.dir];
        if (this.hoverId) { this.hoverId = null; this.drawOverlay(); }
        return;
      }
      const node = this.hitNodeAt(pt);
      const tileEdit = node && node.type === 'tilemap' && !node.props.static && !node.props.map && State.selectedIds.length === 1 && State.selectedIds[0] === node.id;
      this.stage.style.cursor = node ? (tileEdit ? 'crosshair' : node.locked ? 'not-allowed' : 'move') : 'default';
      const id = node ? node.id : null;
      if (id !== this.hoverId) {
        this.hoverId = id;
        this.drawOverlay();
      }
    });
    this.stage.addEventListener('mouseleave', () => {
      this.stage.style.cursor = 'default';
      if (this.hoverId) { this.hoverId = null; this.drawOverlay(); }
    });

    // 右键菜单
    this.stage.addEventListener('contextmenu', e => {
      e.preventDefault();
      const pt = this.toStage(e.clientX, e.clientY);
      const node = this.hitNodeAt(pt);
      // 瓦片地图格子编辑：右击选中的格子 -> 切换障碍（全为障碍则取消，否则设为障碍）
      if (node && node.type === 'tilemap' && this.tileSel && this.tileSel.id === node.id && this.tileSel.cells.size) {
        const cell = node.props.cell | 0 || 32;
        const key = Math.floor((pt.x - node.x) / cell) + ',' + Math.floor((pt.y - node.y) / cell);
        if (this.tileSel.cells.has(key)) {
          this.toggleTileObstacle(node);
          return;
        }
      }
      if (node) {
        if (!State.selectedIds.includes(node.id)) {
          State.selectedIds = [node.id];
          App.onSelectionChanged();
        }
        this.openNodeMenu(e.clientX, e.clientY);
      } else {
        this.openStageMenu(e.clientX, e.clientY);
      }
    });

    // 双击文本类节点快速编辑
    this.stage.addEventListener('dblclick', e => {
      const node = this.hitNodeAt(this.toStage(e.clientX, e.clientY));
      if (!node) return;
      const key = node.props.text != null ? 'text' : (node.props.placeholder != null ? 'placeholder' : null);
      if (!key) return;
      Dialog.open({
        title: '编辑文字 · ' + node.name,
        bodyHTML: `<input type="text" id="quickText" value="${escapeHTML(node.props[key])}">`,
        onOk() {
          pushUndo();
          node.props[key] = document.getElementById('quickText').value;
          markDirty();
          App.refreshCanvasAndProps();
        },
      });
    });
  },

  /* ---------------- 框选 ---------------- */
  /** @param {string} [clickFallbackId] 原地单击（未拖动）时选中的节点 id（用于锁定节点） */
  startMarquee(e, clickFallbackId) {
    const additive = e.shiftKey;               // Shift 追加选择
    const base = additive ? [...State.selectedIds] : [];
    const vpRect = this.vp.getBoundingClientRect();
    const startC = { x: e.clientX - vpRect.left, y: e.clientY - vpRect.top };
    const startS = this.toStage(e.clientX, e.clientY);
    const box = document.createElement('div');
    box.className = 'marquee';
    let dragged = false;

    const move = ev => {
      const curC = { x: ev.clientX - vpRect.left, y: ev.clientY - vpRect.top };
      if (!dragged && (Math.abs(curC.x - startC.x) > 3 || Math.abs(curC.y - startC.y) > 3)) {
        dragged = true;
        this.vp.appendChild(box);
      }
      if (!dragged) return;
      // 视口坐标画选框（不随缩放变粗）
      box.style.left = Math.min(startC.x, curC.x) + 'px';
      box.style.top = Math.min(startC.y, curC.y) + 'px';
      box.style.width = Math.abs(curC.x - startC.x) + 'px';
      box.style.height = Math.abs(curC.y - startC.y) + 'px';
      // 舞台坐标做碰撞检测
      const curS = this.toStage(ev.clientX, ev.clientY);
      const x1 = Math.min(startS.x, curS.x), x2 = Math.max(startS.x, curS.x);
      const y1 = Math.min(startS.y, curS.y), y2 = Math.max(startS.y, curS.y);
      const ids = curScene().nodes
        .filter(n => !n.hidden && !n.locked && n.x < x2 && n.x + n.w > x1 && n.y < y2 && n.y + n.h > y1)
        .map(n => n.id);
      State.selectedIds = additive ? [...new Set(base.concat(ids))] : ids;
      App.onSelectionChanged();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      box.remove();
      if (!dragged && !additive) {
        // 原地点击：空白取消选择；锁定节点则选中它
        State.selectedIds = clickFallbackId ? [clickFallbackId] : [];
        App.onSelectionChanged();
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  },

  /* ---------------- 瓦片地图格子编辑 ---------------- */
  /** 点击选格 / 拖拽框选（Shift 追加，Shift 点击已选格子可取消） */
  startTileSelect(e, node) {
    const cell = node.props.cell | 0 || 32;
    const cols = Math.max(1, Math.ceil(node.w / cell));
    const rows = Math.max(1, Math.ceil(node.h / cell));
    const clampC = v => Math.max(0, Math.min(cols - 1, v));
    const clampR = v => Math.max(0, Math.min(rows - 1, v));
    const additive = e.shiftKey;
    const base = additive && this.tileSel && this.tileSel.id === node.id ? new Set(this.tileSel.cells) : new Set();
    const start = this.toStage(e.clientX, e.clientY);
    let dragged = false;

    const move = ev => {
      const cur = this.toStage(ev.clientX, ev.clientY);
      if (!dragged && Math.hypot(cur.x - start.x, cur.y - start.y) * State.zoom > 3) dragged = true;
      if (!dragged) return;
      // 框选：起点与当前点覆盖的所有格子
      const c1 = clampC(Math.floor((Math.min(start.x, cur.x) - node.x) / cell));
      const c2 = clampC(Math.floor((Math.max(start.x, cur.x) - node.x) / cell));
      const r1 = clampR(Math.floor((Math.min(start.y, cur.y) - node.y) / cell));
      const r2 = clampR(Math.floor((Math.max(start.y, cur.y) - node.y) / cell));
      const cells = new Set(base);
      for (let c = c1; c <= c2; c++) for (let r = r1; r <= r2; r++) cells.add(c + ',' + r);
      this.tileSel = { id: node.id, cells };
      this.drawOverlay();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (dragged) return;
      // 原地单击：选中单格；Shift 切换该格
      const key = clampC(Math.floor((start.x - node.x) / cell)) + ',' + clampR(Math.floor((start.y - node.y) / cell));
      const cells = new Set(base);
      if (additive && cells.has(key)) cells.delete(key);
      else if (additive) cells.add(key);
      else { cells.clear(); cells.add(key); }
      this.tileSel = { id: node.id, cells };
      this.drawOverlay();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  },

  /** 右键切换选中格子障碍：全为障碍则取消，否则全部设为障碍（存入 props.obstacles 随工程保存） */
  toggleTileObstacle(node) {
    pushUndo();
    const set = new Set(node.props.obstacles || []);
    const cells = [...this.tileSel.cells];
    const allObs = cells.every(k => set.has(k));
    cells.forEach(k => { if (allObs) set.delete(k); else set.add(k); });
    node.props.obstacles = [...set];
    markDirty();
    this.render();
    Panels.refreshCurrentThumb();
    toast(allObs ? '已取消障碍 ×' + cells.length : '已设为障碍 ×' + cells.length);
  },

  /* ---------------- 移动 ---------------- */
  startMove(e) {
    const nodes = selectedNodes().filter(n => !n.locked);
    if (!nodes.length) return;
    const origin = nodes.map(n => ({ id: n.id, x: n.x, y: n.y }));
    // 容器后代跟随父级移动（排除已选节点避免双重位移）
    const selSet = new Set(nodes.map(n => n.id));
    const followers = [];
    nodes.forEach(n => descendantIdsOf(n.id).forEach(id => {
      if (selSet.has(id)) return;
      const c = findNode(id);
      if (c) { followers.push({ n: c, x: c.x, y: c.y }); selSet.add(id); }
    }));
    const start = this.toStage(e.clientX, e.clientY);
    let moved = false;

    const move = ev => {
      const cur = this.toStage(ev.clientX, ev.clientY);
      let dx = cur.x - start.x, dy = cur.y - start.y;
      if (!moved && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) { moved = true; pushUndo(); }
      if (!moved) return;

      if (nodes.length === 1) {
        const n = nodes[0], o = origin[0];
        const snapped = this.applySnapping(n, o.x + dx, o.y + dy);
        n.x = Math.round(snapped.x); n.y = Math.round(snapped.y);
        this.syncNodePos(n);
        dx = n.x - o.x; dy = n.y - o.y;   // 吸附后用实际位移驱动后代
      } else {
        this.guides = [];
        nodes.forEach((n, i) => {
          n.x = Math.round(origin[i].x + dx);
          n.y = Math.round(origin[i].y + dy);
          this.syncNodePos(n);
        });
      }
      followers.forEach(f => {
        f.n.x = Math.round(f.x + dx);
        f.n.y = Math.round(f.y + dy);
        this.syncNodePos(f.n);
      });
      this.syncSelectionUI();
      this.drawOverlay();
      Panels.renderProps();  // 实时刷新坐标
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      this.guides = [];
      this.drawOverlay();
      if (moved) { markDirty(); Panels.refreshCurrentThumb(); }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  },

  /* ---------------- 缩放手柄 ---------------- */
  startResize(node, dir, e) {
    pushUndo();
    const o = { x: node.x, y: node.y, w: node.w, h: node.h };
    const start = this.toStage(e.clientX, e.clientY);
    const MIN = 8;

    const move = ev => {
      const cur = this.toStage(ev.clientX, ev.clientY);
      let dx = cur.x - start.x, dy = cur.y - start.y;
      let { x, y, w, h } = o;
      if (dir.includes('e')) w = o.w + dx;
      if (dir.includes('s')) h = o.h + dy;
      if (dir.includes('w')) { x = o.x + dx; w = o.w - dx; }
      if (dir.includes('n')) { y = o.y + dy; h = o.h - dy; }
      // 等比：按住 Shift
      if (ev.shiftKey && o.w > 0 && o.h > 0) {
        const ratio = o.w / o.h;
        if (w / h > ratio) w = h * ratio; else h = w / ratio;
      }
      if (w < MIN) { w = MIN; if (dir.includes('w')) x = o.x + o.w - MIN; }
      if (h < MIN) { h = MIN; if (dir.includes('n')) y = o.y + o.h - MIN; }
      // 网格吸附尺寸
      const p = State.project;
      if (p.grid.snap) {
        const s = Math.max(4, p.grid.size | 0 || 20);
        w = Math.max(MIN, Math.round(w / s) * s);
        h = Math.max(MIN, Math.round(h / s) * s);
      }
      node.x = Math.round(x); node.y = Math.round(y);
      node.w = Math.round(w); node.h = Math.round(h);
      // 从左侧/顶部缩放父容器时，后代随父容器原点位移
      const ddx = node.x - o.x, ddy = node.y - o.y;
      if (ddx || ddy) {
        descendantIdsOf(node.id).forEach(id => {
          const c = findNode(id);
          if (!c) return;
          c.x += ddx; c.y += ddy;
          this.syncNodePos(c);
        });
      }
      this.syncNodePos(node);   // 尺寸变化时 syncNodeView 自动重建内容
      this.syncSelectionUI();
      Panels.renderProps();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      markDirty();
      Panels.refreshCurrentThumb();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  },

  /* ---------------- 右键菜单 ---------------- */
  openNodeMenu(x, y) {
    const sel = selectedNodes();
    const single = sel.length === 1 ? sel[0] : null;
    const multi = sel.length >= 2;
    CtxMenu.open(x, y, [
      { label: '复制', kbd: 'Ctrl+C', action: () => App.copySelection() },
      { label: '粘贴', kbd: 'Ctrl+V', action: () => App.pasteClipboard() },
      { label: '复制并粘贴', kbd: 'Ctrl+D', action: () => { App.copySelection(); App.pasteClipboard(); } },
      '-',
      { label: '上移一层', action: () => Panels.moveLayer(1) },
      { label: '下移一层', action: () => Panels.moveLayer(-1) },
      { label: '置于顶层', action: () => Panels.moveLayer(Infinity) },
      { label: '置于底层', action: () => Panels.moveLayer(-Infinity) },
      '-',
      single && { label: '水平居中到舞台', action: () => App.alignSelection('hcenter') },
      single && { label: '垂直居中到舞台', action: () => App.alignSelection('vcenter') },
      multi && { label: '左对齐', action: () => App.alignSelection('left') },
      multi && { label: '水平居中', action: () => App.alignSelection('hcenter') },
      multi && { label: '右对齐', action: () => App.alignSelection('right') },
      multi && { label: '顶对齐', action: () => App.alignSelection('top') },
      multi && { label: '垂直居中', action: () => App.alignSelection('vcenter') },
      multi && { label: '底对齐', action: () => App.alignSelection('bottom') },
      sel.length >= 3 && { label: '横向均分', action: () => App.alignSelection('hdist') },
      sel.length >= 3 && { label: '纵向均分', action: () => App.alignSelection('vdist') },
      '-',
      single && { label: single.locked ? '解锁' : '锁定', action: () => Panels.toggleLock(single.id) },
      single && { label: single.hidden ? '显示' : '隐藏', action: () => Panels.toggleHide(single.id) },
      '-',
      { label: '删除', kbd: 'Del', danger: true, action: () => App.deleteSelection() },
    ].filter(Boolean));
  },

  openStageMenu(x, y) {
    CtxMenu.open(x, y, [
      { label: '粘贴', kbd: 'Ctrl+V', action: () => App.pasteClipboard() },
      { label: '全选', kbd: 'Ctrl+A', action: () => { State.selectedIds = curScene().nodes.filter(n => !n.locked).map(n => n.id); App.onSelectionChanged(); } },
      '-',
      { label: '重置视图', action: () => { State.viewportMode = 'fit'; this.fitView(); } },
    ]);
  },

  /* ---------------- 快捷键 ---------------- */
  bindKeys() {
    window.addEventListener('keydown', e => {
      // 输入框内不响应
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (!document.getElementById('previewMask').classList.contains('hidden')) return;
      if (!document.getElementById('dialogMask').classList.contains('hidden')) return;

      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); App.copySelection(); return; }
      if (ctrl && e.key.toLowerCase() === 'v') { e.preventDefault(); App.pasteClipboard(); return; }
      if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); App.copySelection(); App.pasteClipboard(); return; }
      if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); State.selectedIds = curScene().nodes.filter(n => !n.locked).map(n => n.id); App.onSelectionChanged(); return; }
      if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); saveProjectNow(); toast('已保存'); return; }

      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); App.deleteSelection(); return; }
      if (e.key === 'Escape') { State.selectedIds = []; App.onSelectionChanged(); return; }

      // 方向键微调
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[e.key]) {
        const sel = selectedNodes().filter(n => !n.locked);
        if (!sel.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        pushUndo();
        // 选中节点 + 容器后代一起微调（去重）
        const moveMap = new Map(sel.map(n => [n.id, n]));
        sel.forEach(n => descendantIdsOf(n.id).forEach(id => {
          if (!moveMap.has(id)) { const c = findNode(id); if (c) moveMap.set(id, c); }
        }));
        moveMap.forEach(n => { n.x += arrows[e.key][0] * step; n.y += arrows[e.key][1] * step; this.syncNodePos(n); });
        this.syncSelectionUI();
        markDirty();
        Panels.renderProps();
      }
    });
    window.addEventListener('mousedown', e => {
      if (!e.target.closest('#ctxMenu')) CtxMenu.close();
    });
  },

});
