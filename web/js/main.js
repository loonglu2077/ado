/* =====================================================
 * main.js —— 应用入口：初始化与全局刷新调度
 * ===================================================== */

const App = {

  async init() {
    loadProject();
    if (typeof Projects !== 'undefined' && Projects.hydrateFromDisk) {
      await Projects.hydrateFromDisk();
    }

    Panels.initTabs();
    Panels.initAssets();
    Panels.initPrefabs();
    Panels.renderComponents();

    CanvasEd.init();
    await CanvasEd.initPixi();     // PIXI 舞台就绪后才能首次渲染
    Toolbar.init();
    Backup.init();
    Projects.init();
    Preview.init();
    Statusbar.init();
    AiAgent.init();
    this.bindDialog();
    this.bindPropResizer();

    this.refreshAll();
    CanvasEd.fitView();
    this.loadBuiltinScripts();
  },

  /* ---------------- 默认行为脚本（启动时从运行目录 scripts/ 加载） ---------------- */
  async loadBuiltinScripts() {
    const defs = [
      ['builtin_patrol', '默认-巡逻往返', 'scripts/patrol.js'],
      ['builtin_float',  '默认-上下浮动', 'scripts/float.js'],
      ['builtin_rotate', '默认-旋转',     'scripts/rotate.js'],
      ['builtin_blink',  '默认-闪烁',     'scripts/blink.js'],
      ['builtin_pulse',  '默认-缩放脉冲', 'scripts/pulse.js'],
      ['builtin_wander', '默认-随机游走', 'scripts/wander.js'],
      ['builtin_gridpath', 'RPG-自动寻路', 'scripts/gridpath.js'],
    ];
    const list = State.project.scripts = State.project.scripts || [];
    let changed = false;
    let dirty = false;
    for (const [id, name, url] of defs) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const code = await res.text();
        const s = list.find(x => x.id === id);
        if (s) {
          // 以文件最新内容为准；记录是否真的变了，变了才需要回写
          if (s.code !== code || s.name !== name) dirty = true;
          s.code = code; s.name = name;
        } else { list.push({ id, name, code }); dirty = true; }
        changed = true;
      } catch (e) { /* 离线或文件缺失时跳过，不影响启动 */ }
    }
    // 脚本文件有改动时落盘：否则工程里内联的仍是旧代码，导出成品会跑旧脚本
    // （改 web/scripts/*.js 后不生效的根因）。这里不走 markDirty()，
    // 因为它会调用 clearAutoCreated()，破坏「未改动的示例工程不落盘」的约定。
    if (dirty) {
      saveProjectNow();
      if (typeof Projects !== 'undefined' && Projects.syncCurrent) {
        Projects.syncCurrent().catch(e => console.warn('脚本回写工程失败', e));
      }
    }
    // 若属性面板正显示动画节点，刷新行为脚本下拉
    if (changed) Panels.renderProps();
  },

  /* ---------------- 属性栏拖拽调宽（300~480px，默认300） ---------------- */
  bindPropResizer() {
    const MIN = 300, MAX = 480;
    const panel = document.getElementById('propPanel');
    const resizer = document.getElementById('propResizer');

    // 恢复上次宽度
    const saved = parseInt(localStorage.getItem('idle-game-ide-prop-w'), 10);
    if (saved >= MIN && saved <= MAX) panel.style.flexBasis = saved + 'px';

    resizer.addEventListener('mousedown', e => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = panel.getBoundingClientRect().width;
      resizer.classList.add('dragging');
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';
      const move = ev => {
        // 手柄在面板左缘：向左拖增宽，向右拖减窄
        const w = Math.max(MIN, Math.min(MAX, Math.round(startW + startX - ev.clientX)));
        panel.style.flexBasis = w + 'px';
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        resizer.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        localStorage.setItem('idle-game-ide-prop-w', Math.round(panel.getBoundingClientRect().width));
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  },

  /* ---------------- 弹窗按钮 ---------------- */
  bindDialog() {
    document.getElementById('dlgOk').addEventListener('click', () => {
      if (Dialog._onOk) {
        const r = Dialog._onOk();
        if (r === false) return;   // 阻止关闭
      }
      Dialog.close();
    });
    document.getElementById('dlgCancel').addEventListener('click', () => Dialog.close());
    document.getElementById('dlgClose').addEventListener('click', () => Dialog.close());
    document.getElementById('dialogMask').addEventListener('mousedown', e => {
      if (e.target === document.getElementById('dialogMask')) Dialog.close();
    });
    // 弹窗内回车=确定
    document.getElementById('dlgBody').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text') {
        document.getElementById('dlgOk').click();
      }
    });
  },

  /* ---------------- 复制 / 粘贴 / 删除 ---------------- */
  copySelection() {
    const sel = selectedNodes();
    if (!sel.length) { toast('未选中节点'); return; }
    // 容器复制自动包含全部子孙（去重）
    const map = new Map(sel.map(n => [n.id, n]));
    sel.forEach(n => descendantIdsOf(n.id).forEach(id => {
      if (!map.has(id)) { const c = findNode(id); if (c) map.set(id, c); }
    }));
    State.clipboard = JSON.parse(JSON.stringify([...map.values()]));
    toast('已复制 ' + map.size + ' 个节点');
  },

  pasteClipboard() {
    if (!State.clipboard || !State.clipboard.length) { toast('剪贴板为空'); return; }
    pushUndo();
    const newIds = [];
    const idMap = {};   // 旧 id -> 新 id，用于重映射父子关系
    const pasted = State.clipboard.map(src => {
      const n = JSON.parse(JSON.stringify(src));
      idMap[src.id] = n.id = uid();
      n.name = nextNodeName(n.type);
      n.x += 16; n.y += 16;
      n.locked = false;
      curScene().nodes.push(n);
      newIds.push(n.id);
      return n;
    });
    // 父在剪贴板内则指向新副本；否则保留原挂接（跨场景失效引用由迁移/层级渲染容错）
    pasted.forEach(n => { if (n.parent && idMap[n.parent]) n.parent = idMap[n.parent]; });
    State.selectedIds = newIds;
    markDirty();
    this.refreshAll();
  },

  deleteSelection() {
    const sel = selectedNodes().filter(n => !n.locked);
    if (!sel.length) { toast('未选中可删除的节点（锁定节点不可删除）'); return; }
    pushUndo();
    const ids = new Set(sel.map(n => n.id));
    // 删除容器时级联删除全部子孙
    sel.forEach(n => descendantIdsOf(n.id).forEach(id => ids.add(id)));
    const s = curScene();
    s.nodes = s.nodes.filter(n => !ids.has(n.id));
    State.selectedIds = [];
    markDirty();
    this.refreshAll();
    toast('已删除 ' + ids.size + ' 个节点');
  },

  /* ---------------- 对齐 / 分布 ----------------
   * 多选：以选区包围盒为基准；单选：以舞台为基准
   * mode: left|hcenter|right|top|vcenter|bottom|hdist|vdist
   */
  alignSelection(mode) {
    const sel = selectedNodes().filter(n => !n.locked);
    if (!sel.length) { toast('未选中可操作的节点'); return; }
    if ((mode === 'hdist' || mode === 'vdist') && sel.length < 3) {
      toast('均分排列需至少选中 3 个节点');
      return;
    }
    pushUndo();
    const p = State.project;
    let L, R, T, B;
    if (sel.length === 1) {
      L = 0; T = 0; R = p.designW; B = p.designH;
    } else {
      L = Math.min(...sel.map(n => n.x)); R = Math.max(...sel.map(n => n.x + n.w));
      T = Math.min(...sel.map(n => n.y)); B = Math.max(...sel.map(n => n.y + n.h));
    }
    switch (mode) {
      case 'left':    sel.forEach(n => n.x = Math.round(L)); break;
      case 'hcenter': sel.forEach(n => n.x = Math.round((L + R) / 2 - n.w / 2)); break;
      case 'right':   sel.forEach(n => n.x = Math.round(R - n.w)); break;
      case 'top':     sel.forEach(n => n.y = Math.round(T)); break;
      case 'vcenter': sel.forEach(n => n.y = Math.round((T + B) / 2 - n.h / 2)); break;
      case 'bottom':  sel.forEach(n => n.y = Math.round(B - n.h)); break;
      case 'hdist': {
        const s = [...sel].sort((a, b) => a.x - b.x);
        const gap = (R - L - s.reduce((a, n) => a + n.w, 0)) / (s.length - 1);
        let x = L;
        s.forEach(n => { n.x = Math.round(x); x += n.w + gap; });
        break;
      }
      case 'vdist': {
        const s = [...sel].sort((a, b) => a.y - b.y);
        const gap = (B - T - s.reduce((a, n) => a + n.h, 0)) / (s.length - 1);
        let y = T;
        s.forEach(n => { n.y = Math.round(y); y += n.h + gap; });
        break;
      }
    }
    markDirty();
    this.refreshAll();
  },

  /* ---------------- 刷新调度 ---------------- */
  /** 全量刷新：画布 + 各面板 */
  refreshAll() {
    Toolbar.refreshSceneSelect();
    Toolbar.syncViewOptions();
    CanvasEd.render();
    Panels.renderHierarchy();
    Panels.renderProps();
    Panels.renderAssets();
    Panels.renderPrefabs();
    Panels.renderSceneThumbs();
    Statusbar.update();
  },

  /** 仅刷新画布（属性面板已在编辑中，避免重建丢焦点） */
  refreshCanvasOnly() {
    CanvasEd.render();
  },

  /** 画布 + 属性 */
  refreshCanvasAndProps() {
    CanvasEd.render();
    Panels.renderProps();
    Panels.refreshCurrentThumb();
  },

  /** 选择变化：画布选中态 + 层级 + 属性 */
  onSelectionChanged() {
    CanvasEd.syncSelectionUI();
    Panels.renderHierarchy();
    Panels.renderProps();
    Statusbar.update();
  },
};

window.addEventListener('DOMContentLoaded', () => App.init());
