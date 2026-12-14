/* =====================================================
 * panels.js —— 组件库 / 资源（基础面板方法）
 * 层级 / 预制体 / 属性 / 缩略图分别在 panels-hierarchy.js、
 * panels-prefab.js、panels-props.js、panels-thumbs.js 中通过
 * Object.assign(Panels, {...}) 扩展。
 * ===================================================== */

const Panels = {

  /* ================= 左侧页签切换 ================= */
  initTabs() {
    document.querySelectorAll('.lp-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.lp-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.lp-page').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('page-' + tab.dataset.tab).classList.add('active');
      });
    });
    document.querySelector('.lp-gear').addEventListener('click', () => toast('面板设置（演示）'));
  },

  /* ================= 组件库 ================= */
  renderComponents() {
    const root = document.getElementById('compList');
    root.innerHTML = '';
    WIDGET_CATS.forEach(cat => {
      const items = Object.entries(WIDGET_DEFS).filter(([, d]) => d.cat === cat.key);
      const catEl = document.createElement('div');
      catEl.className = 'comp-cat';
      catEl.innerHTML = `
        <div class="comp-cat-head"><span class="tri">▼</span><span>${cat.label}</span><span class="cnt">${items.length}</span></div>
        <div class="comp-grid"></div>`;
      catEl.querySelector('.comp-cat-head').addEventListener('click', () => catEl.classList.toggle('collapsed'));
      const grid = catEl.querySelector('.comp-grid');
      items.forEach(([type, def]) => {
        const it = document.createElement('div');
        it.className = 'comp-item';
        it.draggable = true;
        it.innerHTML = `<div class="cname">${def.label}</div><div class="ctype">${def.en}</div>`;
        it.addEventListener('dragstart', e => e.dataTransfer.setData('widget-type', type));
        it.addEventListener('dblclick', () => {
          const p = State.project;
          // 组件定义带默认 x/y 时按定义放置（如瓦片地图默认铺满 2,2,386,864），否则居中
          const cx = def.x != null ? def.x + def.w / 2 : p.designW / 2;
          const cy = def.y != null ? def.y + def.h / 2 : p.designH / 2;
          this.addWidgetAt(type, cx, cy);
        });
        grid.appendChild(it);
      });
      root.appendChild(catEl);
    });
  },

  /** 在舞台指定位置添加组件（坐标为放置点中心） */
  addWidgetAt(type, x, y) {
    const def = WIDGET_DEFS[type];
    if (!def) return;
    pushUndo();
    const node = mkNode(type, nextNodeName(type), Math.round(x - def.w / 2), Math.round(y - def.h / 2));
    curScene().nodes.push(node);
    State.selectedIds = [node.id];
    markDirty();
    App.refreshAll();
    toast('已添加 ' + def.label);
  },

  /* ================= 资源 ================= */
  initAssets() {
    const fileInput = document.getElementById('assetFileInput');
    document.getElementById('btnUploadAsset').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files];
      if (!files.length) return;
      // 大图预警：工程存在浏览器 localStorage（约5MB），过大的图会导致保存失败
      const bigOnes = files.filter(f => f.size > 1.5 * 1048576);
      if (bigOnes.length) {
        toast('注意：' + bigOnes.map(f => f.name).join('、') + ' 超过1.5MB，可能导致本地存储超限、无法自动保存', 6000);
      }
      let left = files.length;
      files.forEach(f => {
        const reader = new FileReader();
        reader.onload = () => {
          State.project.assets.push({ id: 'a' + Date.now() + Math.random().toString(36).slice(2, 6), name: f.name, dataUrl: reader.result });
          if (--left === 0) { markDirty(); this.renderAssets(); toast('资源已导入'); }
        };
        reader.readAsDataURL(f);
      });
      fileInput.value = '';
    });
  },

  renderAssets() {
    const grid = document.getElementById('assetGrid');
    grid.innerHTML = '';
    const assets = State.project.assets;
    if (!assets.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;color:var(--text-faint);text-align:center;padding:20px 0">暂无资源，点击上方按钮导入图片</div>';
      return;
    }
    assets.forEach(a => {
      const el = document.createElement('div');
      el.className = 'asset-item';
      el.draggable = true;
      el.innerHTML = `<div class="thumb"><img src="${a.dataUrl}" alt=""></div><div class="aname" title="${escapeHTML(a.name)}">${escapeHTML(a.name)}</div><button class="del" title="删除">✕</button>`;
      el.addEventListener('dragstart', e => e.dataTransfer.setData('asset-id', a.id));
      el.querySelector('.del').addEventListener('click', e => {
        e.stopPropagation();
        pushUndo();
        State.project.assets = State.project.assets.filter(x => x.id !== a.id);
        markDirty();
        this.renderAssets();
        App.refreshCanvasAndProps();
      });
      grid.appendChild(el);
    });
  },

  /** 把资源作为图片节点拖入舞台 */
  addAssetImageAt(assetId, x, y) {
    const a = State.project.assets.find(a => a.id === assetId);
    if (!a) return;
    pushUndo();
    const node = mkNode('image', nextNodeName('image'), Math.round(x - 60), Math.round(y - 60), 120, 120, { src: a.id });
    curScene().nodes.push(node);
    State.selectedIds = [node.id];
    markDirty();
    App.refreshAll();
  },

};
