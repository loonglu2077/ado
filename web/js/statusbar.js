/* =====================================================
 * statusbar.js —— 全局底部状态栏（高 20px）
 *   左：当前场景 · 节点数 · 选中数
 *   右：鼠标舞台坐标 · 缩放 · 提示信息
 * 由 App.init 初始化；App.refreshAll / onSelectionChanged 与
 * CanvasEd.applyTransform 中同步刷新。
 * ===================================================== */

const Statusbar = {
  DEFAULT_HINT: '拖拽组件到画布 · 双击命名 · Del 删除 · Ctrl+Z 撤销',

  init() {
    // 鼠标在画布视口内时实时显示舞台坐标
    const vp = CanvasEd.vp;
    if (vp) {
      vp.addEventListener('mousemove', e => {
        const s = CanvasEd.toStage(e.clientX, e.clientY);
        this.setCoord(Math.round(s.x), Math.round(s.y));
      });
      vp.addEventListener('mouseleave', () => this.setCoord(null));
    }
    this.setHint();
    this.update();
  },

  /** 更新鼠标坐标（传 null 表示离开画布） */
  setCoord(x, y) {
    const el = document.getElementById('sbCoord');
    if (el) el.textContent = (x == null) ? '—' : `x ${x}, y ${y}`;
  },

  /** 设置右侧提示信息（不传恢复默认） */
  setHint(msg) {
    const el = document.getElementById('sbHint');
    if (el) el.textContent = msg || this.DEFAULT_HINT;
  },

  /** 仅同步缩放（供 applyTransform 高频调用，避免整体重算） */
  syncZoom() {
    const el = document.getElementById('sbZoom');
    if (el) el.textContent = Math.round(State.zoom * 100) + '%';
  },

  /** 全量刷新左侧上下文与缩放 */
  update() {
    if (!document.getElementById('statusbar')) return;
    const sc = (typeof curScene === 'function') ? curScene() : null;
    const nodes = (sc && sc.nodes) ? sc.nodes.length : 0;
    const sel = (State.selectedIds || []).length;
    document.getElementById('sbScene').textContent = sc ? sc.name : '—';
    document.getElementById('sbNodes').textContent = '节点 ' + nodes;
    document.getElementById('sbSel').textContent = sel ? ('已选 ' + sel) : '未选中';
    this.syncZoom();
  },
};
