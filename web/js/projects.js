/* =====================================================
 * projects.js —— 多工程管理面板
 *  - 每个工程独立存储于 IndexedDB（ideProjects/projects，容量远大于 localStorage 5MB）
 *  - 当前编辑的工程仍保存在 localStorage（沿用原有同步逻辑不变）
 *  - 支持：多工程并存与切换、新建、重命名、删除、导入/导出 JSON
 * ===================================================== */

const Projects = {
  DB_NAME: 'ideProjects',
  STORE: 'projects',
  _db: null,

  init() {
    // 把当前 localStorage 里的工程登记进工程库（首次运行迁移 / 保持同步）
    this.syncCurrent().catch(e => console.warn('工程库初始化失败', e));
  },

  /* ---------------- IndexedDB 封装（同 backup.js 模式） ---------------- */
  openDB() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(this.STORE)) {
          req.result.createObjectStore(this.STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => { this._db = req.result; resolve(this._db); };
      req.onerror = () => reject(req.error);
    });
  },

  store(mode) {
    return this.openDB().then(db => db.transaction(this.STORE, mode).objectStore(this.STORE));
  },

  reqP(req) {
    return new Promise((res, rej) => {
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  },

  list() { return this.store('readonly').then(st => this.reqP(st.getAll())); },
  get(id) { return this.store('readonly').then(st => this.reqP(st.get(id))); },
  put(rec) { return this.store('readwrite').then(st => this.reqP(st.put(rec))).then(r => { this._fsSave(rec); return r; }); },
  del(id) { return this.store('readwrite').then(st => this.reqP(st.delete(id))).then(r => { this._fsDelete(id); return r; }); },

  /* ---------------- 服务端落盘（projects/<工程ID>/，首次保存自动生成脚手架） ---------------- */
  // 需通过 shell.py 启动才生效；纯静态服务器下 fetch 失败静默降级，不影响 IndexedDB 主存储
  _fsSave(rec) {
    if (!rec || !rec.id) return;
    // 首次进入自动生成的示例工程不落盘：用户还没碰过它，落盘只会在磁盘上
    // 堆出从没创建过的空工程目录（每换一个浏览器 profile 就多一个）。
    // 用户一旦改动（markDirty）或改名，标记即被清除，此后正常落盘。
    if (isAutoCreatedProject() && State.project && rec.id === State.project.id) return;
    fetch('api/projects/' + encodeURIComponent(rec.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rec),
    }).catch(() => {});
  },

  _fsDelete(id) {
    if (!id) return;
    fetch('api/projects/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {});
  },

  /* ---------------- 当前工程同步入库 ---------------- */
  /** 把 State.project 写入工程库（保留 createdAt，刷新 updatedAt） */
  syncCurrent() {
    const p = State.project;
    if (!p) return Promise.resolve();
    if (!p.id) p.id = 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const now = Date.now();
    return this.get(p.id).then(existing => this.put({
      id: p.id,
      name: p.name || '未命名工程',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      data: JSON.parse(JSON.stringify(p)),
    }));
  },

  /* ---------------- 切换 / 载入工程 ---------------- */
  switchTo(id) {
    if (id === State.project.id) { Dialog.close(); return; }
    this.syncCurrent()
      .then(() => this.get(id))
      .then(rec => {
        if (!rec) return toast('工程不存在');
        State.project = migrateProject(JSON.parse(JSON.stringify(rec.data)));
        State.selectedIds = [];
        State.undoStack.length = 0;
        State.redoStack.length = 0;
        saveProjectNow();
        if (typeof Backup !== 'undefined') Backup._lastAutoData = JSON.stringify(State.project);
        Dialog.close();
        App.refreshAll();
        document.getElementById('projectName').textContent = State.project.name;
        toast('已切换到工程：' + State.project.name);
      })
      .catch(e => toast('切换失败：' + e.message));
  },

  /* ---------------- 新建 ---------------- */
  createNew(name) {
    name = (name || '').trim();
    if (!name) return;
    const p = blankProject(name);
    const now = Date.now();
    this.put({ id: p.id, name: p.name, createdAt: now, updatedAt: now, data: p })
      .then(() => this.switchTo(p.id))
      .catch(e => toast('新建失败：' + e.message));
  },

  /* ---------------- 重命名（就地输入） ---------------- */
  rename(id) {
    const card = document.querySelector(`.proj-card[data-id="${id}"]`);
    if (!card) return;
    const nameEl = card.querySelector('.proj-name');
    if (!nameEl || card.querySelector('.proj-rename-input')) return;
    const old = nameEl.textContent;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'proj-rename-input';
    input.value = old;
    input.maxLength = 40;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      const name = input.value.trim();
      if (!name || name === old) { this._renderList(); return; }
      this.get(id).then(rec => {
        if (!rec) return;
        rec.name = name;
        if (rec.data) rec.data.name = name;
        rec.updatedAt = Date.now();
        // 改名算用户碰过这个工程：先撤销自动生成标记，再 put（put 内部就会落盘）
        if (rec.id === State.project.id) clearAutoCreated();
        this.put(rec).then(() => {
          if (id === State.project.id) {
            State.project.name = name;
            document.getElementById('projectName').textContent = name;
            saveProjectNow();
          }
          this._renderList();
          toast('已重命名为：' + name);
        });
      });
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') commit();
      else if (e.key === 'Escape') { done = true; this._renderList(); }
    });
    input.addEventListener('blur', commit);
  },

  /* ---------------- 删除（两步确认） ---------------- */
  removeProject(id, name) {
    if (id === State.project.id) return toast('无法删除当前打开的工程，请先切换到其它工程');
    this.del(id).then(() => { this._renderList(); toast('已删除工程：' + name); })
      .catch(e => toast('删除失败：' + e.message));
  },

  /* ---------------- 导出 ---------------- */
  exportProject(id) {
    this.get(id).then(rec => {
      if (!rec || !rec.data) return toast('工程数据缺失');
      const blob = new Blob([JSON.stringify(rec.data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      // 导出文件名用工程 ID（pjt_xxx.json），便于与工程目录一一对应
      const fileName = (rec.id || rec.name || 'project') + '.json';
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('已导出：' + fileName);
    });
  },

  /* ---------------- 导入为新工程 ---------------- */
  importFromFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(reader.result);
        if (!obj.scenes || !obj.scenes.length) throw new Error('缺少场景数据');
        const p = migrateProject(obj);
        // 导入一律作为新工程：另分配 id，避免覆盖已有工程
        p.id = 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const now = Date.now();
        this.put({ id: p.id, name: p.name || '导入的工程', createdAt: now, updatedAt: now, data: p })
          .then(() => { this._renderList(); toast('已导入为新工程：' + (p.name || '未命名')); });
      } catch (err) { toast('导入失败：' + err.message); }
    };
    reader.readAsText(file);
  },

  /* ---------------- 弹窗 UI ---------------- */
  fmtAgo(t) {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return `${s / 60 | 0}分钟前`;
    if (s < 86400) return `${s / 3600 | 0}小时前`;
    if (s < 2592000) return `${s / 86400 | 0}天前`;
    const d = new Date(t), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },

  openManager() {
    this.syncCurrent().then(() => {
      Dialog.open({
        title: '工程管理',
        wide: true,
        hideOk: true,
        hideCancel: true,
        bodyHTML: `
          <div class="proj-bar">
            <button class="tb-btn primary" id="btnProjNew">＋ 新建工程</button>
            <button class="tb-btn" id="btnProjImport">导入 JSON</button>
            <input type="file" id="projImportFile" accept=".json" hidden>
          </div>
          <div class="proj-newform hidden" id="projNewForm">
            <input type="text" id="projNewName" placeholder="输入工程名称" maxlength="40">
            <button class="tb-btn primary" id="projNewOk">创建</button>
            <button class="tb-btn" id="projNewCancel">取消</button>
          </div>
          <div class="proj-grid" id="projGrid"></div>`,
        onOpen: () => {
          const form = document.getElementById('projNewForm');
          const nameInput = document.getElementById('projNewName');
          const showForm = show => {
            form.classList.toggle('hidden', !show);
            if (show) { nameInput.value = ''; nameInput.focus(); }
          };
          document.getElementById('btnProjNew').addEventListener('click', () => showForm(true));
          document.getElementById('projNewCancel').addEventListener('click', () => showForm(false));
          document.getElementById('projNewOk').addEventListener('click', () => this.createNew(nameInput.value));
          nameInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') this.createNew(nameInput.value);
            else if (e.key === 'Escape') showForm(false);
          });
          const fi = document.getElementById('projImportFile');
          document.getElementById('btnProjImport').addEventListener('click', () => fi.click());
          fi.addEventListener('change', () => { if (fi.files[0]) this.importFromFile(fi.files[0]); fi.value = ''; });
          this._renderList();
        },
      });
    });
  },

  _renderList() {
    const grid = document.getElementById('projGrid');
    if (!grid) return;
    this.list().then(all => {
      all.sort((a, b) => b.updatedAt - a.updatedAt);
      const curId = State.project.id;
      grid.innerHTML = all.map(rec => {
        const scenes = (rec.data && rec.data.scenes) ? rec.data.scenes.length : 0;
        const isCur = rec.id === curId;
        return `
          <div class="proj-card${isCur ? ' current' : ''}" data-id="${rec.id}">
            <div class="proj-thumb">${isCur ? '<span class="proj-cur-badge">当前</span>' : ''}<span class="proj-thumb-icon">🎮</span></div>
            <div class="proj-name" title="${escapeHTML(rec.name)}">${escapeHTML(rec.name)}</div>
            <div class="proj-meta">${scenes} 个场景 · ${this.fmtAgo(rec.updatedAt)}</div>
            <div class="proj-meta proj-id" title="工程ID：${escapeHTML(rec.id)}">ID：${escapeHTML(rec.id)}</div>
            <div class="proj-actions">
              ${isCur ? '<span class="proj-open-lbl">已打开</span>' : '<button class="tb-btn" data-act="open">打开</button>'}
              <button class="tb-btn" data-act="rename">重命名</button>
              <button class="tb-btn" data-act="export">导出</button>
              <button class="tb-btn danger" data-act="delete"${isCur ? ' disabled title="当前工程不可删除"' : ''}>删除</button>
            </div>
          </div>`;
      }).join('') || '<div class="proj-empty">暂无工程</div>';

      grid.querySelectorAll('.proj-card').forEach(card => {
        const id = card.dataset.id;
        const rec = all.find(r => r.id === id);
        card.querySelectorAll('[data-act]').forEach(btn => {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            const act = btn.dataset.act;
            if (act === 'open') this.switchTo(id);
            else if (act === 'rename') this.rename(id);
            else if (act === 'export') this.exportProject(id);
            else if (act === 'delete') {
              // 两步确认：首次点击变「确认删除？」，2.5s 内再次点击才真删
              if (btn.dataset.confirm === '1') { this.removeProject(id, rec ? rec.name : ''); return; }
              btn.dataset.confirm = '1';
              btn.textContent = '确认删除？';
              clearTimeout(btn._t);
              btn._t = setTimeout(() => { btn.dataset.confirm = ''; btn.textContent = '删除'; }, 2500);
            }
          });
        });
        // 双击卡片空白处也可打开
        card.addEventListener('dblclick', () => { if (id !== State.project.id) this.switchTo(id); });
      });
    });
  },
};
