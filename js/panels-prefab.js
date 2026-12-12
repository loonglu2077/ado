/* =====================================================
 * panels-prefab.js —— 预制体：保存 / 合并为组件节点 / 拖入 / 展开编辑
 * 挂载到 Panels（见 panels.js）
 * ===================================================== */
Object.assign(Panels, {

  /* ================= 预制体 ================= */
  initPrefabs() {
    document.getElementById('btnSavePrefab').addEventListener('click', () => this.savePrefabFromSelection());
  },

  /** 保存预制体：选中节点(+后代)→写入资产，并将其合并为单一预制体组件节点（同头像栏那样的整体组件） */
  savePrefabFromSelection() {
    const sel = selectedNodes();
    if (sel.length !== 1) { toast('请先在画布中选中一个节点'); return; }
    const n = sel[0];
    if (n.type === 'prefab') { toast('已是预制体组件，如需修改请先展开编辑'); return; }
    pushUndo();
    // 容器子成员是场景平铺节点（靠 parent 引用关联），需连同全部后代一起入库
    const children = descendantIdsOf(n.id).map(id => findNode(id)).filter(Boolean);
    const cleanRoot = () => { const t = JSON.parse(JSON.stringify(n)); delete t.__pfEdit; delete t.parent; return t; };
    const editId = n.__pfEdit;
    let pf, updated = 0;
    if (editId && findPrefab(editId)) {
      // 展开编辑后回写：更新资产，全部实例自动联动
      pf = findPrefab(editId);
      pf.node = cleanRoot();
      pf.children = JSON.parse(JSON.stringify(children));
      State.project.scenes.forEach(s => s.nodes.forEach(x => { if (x.type === 'prefab' && x.props.ref === pf.id) updated++; }));
    } else {
      pf = { id: 'p' + Date.now(), name: n.name, node: cleanRoot(), children: JSON.parse(JSON.stringify(children)) };
      State.project.prefabs.push(pf);
    }
    this.mergeToPrefabNode(n, pf);
    markDirty();
    this.renderPrefabs();
    App.refreshAll();
    toast(editId ? ('已更新预制体' + (updated > 1 ? '，联动 ' + updated + ' 个实例' : '')) : ('已保存预制体：' + pf.name));
  },

  /** 将选中根节点及其后代从场景移除，原位插入一个引用该资产的单一 prefab 节点 */
  mergeToPrefabNode(root, pf) {
    const scene = curScene();
    const ids = new Set([root.id, ...descendantIdsOf(root.id, scene)]);
    const idx = scene.nodes.indexOf(root);
    scene.nodes = scene.nodes.filter(x => !ids.has(x.id));
    const node = {
      id: uid(), type: 'prefab', name: pf.name,
      x: root.x, y: root.y, w: root.w, h: root.h,
      locked: false, hidden: false, props: { ref: pf.id, faction: 'neutral', script: '' },
    };
    if (root.parent) node.parent = root.parent;   // 保留原挂接
    scene.nodes.splice(Math.min(idx, scene.nodes.length), 0, node);
    State.selectedIds = [node.id];
  },

  renderPrefabs() {
    const root = document.getElementById('prefabList');
    root.innerHTML = '';
    const list = State.project.prefabs;
    if (!list.length) {
      root.innerHTML = '<div style="color:var(--text-faint);text-align:center;padding:20px 0">暂无预制体<br>选中节点后点击上方按钮保存</div>';
      return;
    }
    list.forEach(pf => {
      const def = WIDGET_DEFS[pf.node.type];
      const el = document.createElement('div');
      el.className = 'prefab-item';
      el.draggable = true;
      el.innerHTML = `<span>🧩</span><span>${escapeHTML(pf.name)}</span><span style="color:var(--text-faint);font-size:11px">${def ? def.label : pf.node.type}</span><button class="del">✕</button>`;
      el.addEventListener('dragstart', e => e.dataTransfer.setData('prefab-id', pf.id));
      el.querySelector('.del').addEventListener('click', e => {
        e.stopPropagation();
        pushUndo();
        State.project.prefabs = State.project.prefabs.filter(x => x.id !== pf.id);
        markDirty();
        this.renderPrefabs();
        App.refreshAll();   // 引用失效的实例渲染为缺失占位
      });
      root.appendChild(el);
    });
  },

  /** 从预制体库拖入：在落点创建一个单一 prefab 组件节点 */
  addPrefabAt(prefabId, x, y) {
    const pf = findPrefab(prefabId);
    if (!pf) return;
    pushUndo();
    const w = pf.node.w, h = pf.node.h;
    const node = {
      id: uid(), type: 'prefab', name: pf.name,
      x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h,
      locked: false, hidden: false, props: { ref: pf.id, faction: 'neutral', script: '' },
    };
    curScene().nodes.push(node);
    State.selectedIds = [node.id];
    markDirty();
    App.refreshAll();
  },

  /** 展开编辑：把 prefab 组件节点临时拆为可编辑的模板节点（根节点标记 __pfEdit，保存时回写资产） */
  expandPrefab(n) {
    const pf = findPrefab(n.props.ref);
    if (!pf) { toast('预制体资产不存在'); return; }
    pushUndo();
    const scene = curScene();
    const idx = scene.nodes.indexOf(n);
    scene.nodes = scene.nodes.filter(x => x.id !== n.id);
    const dx = n.x - pf.node.x, dy = n.y - pf.node.y;
    const idMap = {};
    const root = JSON.parse(JSON.stringify(pf.node));
    idMap[pf.node.id] = root.id = uid();
    root.name = pf.name;
    root.x += dx; root.y += dy;
    root.locked = false;
    root.__pfEdit = pf.id;                 // 编辑上下文（瞬态，保存时剔除）
    if (n.parent) root.parent = n.parent;
    const kids = (pf.children || []).map(src => {
      const c = JSON.parse(JSON.stringify(src));
      idMap[src.id] = c.id = uid();
      c.x += dx; c.y += dy;
      c.locked = false;
      if (c.parent && idMap[c.parent]) c.parent = idMap[c.parent];
      return c;
    });
    scene.nodes.splice(Math.min(idx, scene.nodes.length), 0, root, ...kids);
    State.selectedIds = [root.id];
    markDirty();
    App.refreshAll();
    toast('已展开，编辑后点「保存预制体」回写并联动全部实例');
  },

});
