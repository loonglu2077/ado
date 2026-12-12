/* =====================================================
 * panels-hierarchy.js —— 层级面板：树渲染 / 排序 / 显隐锁定 / 层级移动
 * 挂载到 Panels（见 panels.js）
 * ===================================================== */
Object.assign(Panels, {

  /* ================= 层级面板 ================= */
  renderHierarchy() {
    const root = document.getElementById('hierList');
    root.innerHTML = '';
    const scene = curScene();
    // 树序遍历：子接父后，每层缩进 14px
    const ordered = [];
    const pushTree = (n, depth) => {
      ordered.push({ n, depth });
      childNodesOf(n.id, scene).forEach(c => pushTree(c, depth + 1));
    };
    scene.nodes.filter(n => !n.parent || !scene.nodes.some(p => p.id === n.parent)).forEach(n => pushTree(n, 0));
    ordered.forEach(({ n, depth }) => {
      const idx = scene.nodes.indexOf(n);
      const def = WIDGET_DEFS[n.type];
      const isPf = n.type === 'prefab';   // 预制体组件节点蓝色标识
      const el = document.createElement('div');
      el.className = 'hier-item' + (State.selectedIds.includes(n.id) ? ' selected' : '');
      el.draggable = true;
      el.dataset.id = n.id;
      el.innerHTML = `
        ${depth ? `<span style="flex:0 0 ${depth * 14}px"></span>` : ''}
        <span class="htype">${def ? def.label : n.type}</span>
        <span class="hname"${isPf ? ' style="color:#5ea0ff"' : ''}>${isPf ? '🧩 ' : ''}${escapeHTML(n.name)}</span>
        <span class="hbtns">
          <button class="hbtn totop" title="移到列表顶部（渲染最底层）">↑</button>
          <button class="hbtn tobottom" title="移到列表底部（渲染最顶层）">↓</button>
          <button class="hbtn eye" title="${n.hidden ? '显示' : '隐藏'}">${n.hidden ? '🚫' : '👁'}</button>
          <button class="hbtn lock ${n.locked ? 'on' : ''}" title="${n.locked ? '解锁' : '锁定'}">${n.locked ? '🔒' : '🔓'}</button>
        </span>`;
      el.addEventListener('click', e => {
        if (e.target.closest('.hbtn')) return;
        if (e.shiftKey) {
          const i = State.selectedIds.indexOf(n.id);
          if (i >= 0) State.selectedIds.splice(i, 1); else State.selectedIds.push(n.id);
        } else {
          State.selectedIds = [n.id];
        }
        App.onSelectionChanged();
      });
      el.addEventListener('dblclick', () => this.renameNode(n));
      el.querySelector('.totop').addEventListener('click', () => this.moveToTop(n.id));
      el.querySelector('.tobottom').addEventListener('click', () => this.moveToBottom(n.id));
      el.querySelector('.eye').addEventListener('click', () => this.toggleHide(n.id));
      el.querySelector('.lock').addEventListener('click', () => this.toggleLock(n.id));

      // 拖拽排序
      el.addEventListener('dragstart', e => {
        e.dataTransfer.setData('hier-index', String(idx));
        e.dataTransfer.effectAllowed = 'move';
      });
      el.addEventListener('dragover', e => {
        e.preventDefault();
        const r = el.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        el.classList.toggle('drag-over-top', before);
        el.classList.toggle('drag-over-bottom', !before);
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over-top', 'drag-over-bottom'));
      el.addEventListener('drop', e => {
        e.preventDefault();
        el.classList.remove('drag-over-top', 'drag-over-bottom');
        const from = +e.dataTransfer.getData('hier-index');
        if (isNaN(from)) return;
        const r = el.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        let to = idx + (before ? 0 : 1);
        if (from === to || from + 1 === to) return;
        pushUndo();
        const nodes = curScene().nodes;
        const [item] = nodes.splice(from, 1);
        if (from < to) to--;
        nodes.splice(to, 0, item);
        markDirty();
        App.refreshAll();
      });
      root.appendChild(el);
    });
  },

  /** ↑ 移到层级列表最顶部（数组开头） */
  moveToTop(id) {
    const nodes = curScene().nodes;
    const i = nodes.findIndex(n => n.id === id);
    if (i <= 0) return;
    pushUndo();
    const [item] = nodes.splice(i, 1);
    nodes.unshift(item);
    markDirty();
    App.refreshAll();
  },

  /** ↓ 移到层级列表最底部（数组末尾） */
  moveToBottom(id) {
    const nodes = curScene().nodes;
    const i = nodes.findIndex(n => n.id === id);
    if (i < 0 || i === nodes.length - 1) return;
    pushUndo();
    const [item] = nodes.splice(i, 1);
    nodes.push(item);
    markDirty();
    App.refreshAll();
  },

  renameNode(n) {
    Dialog.open({
      title: '重命名节点',
      bodyHTML: `<input type="text" id="nodeNameInput" value="${escapeHTML(n.name)}">`,
      onOk() {
        const v = document.getElementById('nodeNameInput').value.trim();
        if (!v) { toast('名称不能为空'); return false; }
        pushUndo();
        n.name = v;
        markDirty();
        App.refreshAll();
      },
    });
  },

  toggleHide(id) {
    const n = findNode(id);
    if (!n) return;
    pushUndo();
    n.hidden = !n.hidden;
    markDirty();
    App.refreshAll();
  },

  toggleLock(id) {
    const n = findNode(id);
    if (!n) return;
    pushUndo();
    n.locked = !n.locked;
    markDirty();
    App.refreshAll();
  },

  /** 层级移动：dir>0 上移(靠顶层)，dir<0 下移；±Infinity 置顶/置底 */
  moveLayer(dir) {
    const nodes = curScene().nodes;
    const sel = State.selectedIds;
    if (!sel.length) return;
    pushUndo();
    const idx = sel.map(id => nodes.findIndex(n => n.id === id)).sort((a, b) => a - b);
    if (dir === Infinity) {
      const items = idx.map(i => nodes[i]);
      for (let i = idx.length - 1; i >= 0; i--) nodes.splice(idx[i], 1);
      nodes.push(...items);
    } else if (dir === -Infinity) {
      const items = idx.map(i => nodes[i]);
      for (let i = idx.length - 1; i >= 0; i--) nodes.splice(idx[i], 1);
      nodes.unshift(...items);
    } else if (dir > 0) {
      for (let k = idx.length - 1; k >= 0; k--) {
        const i = idx[k];
        if (i < nodes.length - 1 && !idx.includes(i + 1)) {
          [nodes[i], nodes[i + 1]] = [nodes[i + 1], nodes[i]];
        }
      }
    } else {
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        if (i > 0 && !idx.includes(i - 1)) {
          [nodes[i], nodes[i - 1]] = [nodes[i - 1], nodes[i]];
        }
      }
    }
    markDirty();
    App.refreshAll();
  },

});
