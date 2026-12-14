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

  /* ---------------- 当前工程的即时落盘 ----------------
   * 编辑器每次改动都要写 projects/<id>/project.json：手机预览和导出成品
   * 读的就是这份文件，只写 localStorage 的话预览页永远停在上一版画面。
   *
   * 三层节奏，各管一件事：
   *   1) localStorage  —— markDirty 里同步写，编辑器自身刷新恢复用，零延迟；
   *   2) 磁盘短防抖  —— 150ms 内连续改动只发一次 PUT（按住方向键会每键一次）；
   *   3) 在途合并    —— 上一个 PUT 还没回来就先记标记，回来立刻补发最新快照，
   *                     既不堆积请求，也不会丢最后一次改动。
   */
  DISK_DEBOUNCE: 150,
  _diskTimer: null,
  _diskBusy: false,
  _diskPending: false,
  _diskWaiters: [],
  // 当前工程的入库时间戳：磁盘记录的字段是 {id,name,createdAt,updatedAt,data}，
  // 自动落盘必须带上它们，否则工程库按 updatedAt 排序会失效、createdAt 会丢。
  _meta: null,

  /** 记下当前工程的时间戳（载入/切换/新建时调用） */
  rememberMeta(rec) {
    if (!rec || !rec.id) return;
    this._meta = {
      id: rec.id,
      createdAt: rec.createdAt || Date.now(),
      updatedAt: rec.updatedAt || Date.now(),
    };
  },

  /** 安排一次落盘（防抖）。返回的 Promise 在这批改动真正写完时 resolve */
  saveCurrentSoon() {
    const done = new Promise(resolve => this._diskWaiters.push(resolve));
    clearTimeout(this._diskTimer);
    this._diskTimer = setTimeout(() => this._flushDisk(), this.DISK_DEBOUNCE);
    return done;
  },

  /** 立刻落盘，不等防抖（切换工程/关闭前用） */
  saveCurrentNow() {
    clearTimeout(this._diskTimer);
    const done = new Promise(resolve => this._diskWaiters.push(resolve));
    this._flushDisk();
    return done;
  },

  /** 把等待者全部唤醒（成功与否都唤醒，避免调用方永久挂起） */
  _settleDisk(ok) {
    const ws = this._diskWaiters;
    this._diskWaiters = [];
    ws.forEach(fn => fn(ok));
  },

  _flushDisk() {
    const p = State.project;
    if (!p || !p.id) { this._settleDisk(false); return; }
    // 已有请求在飞：记标记，等它回来立刻补发，不并发打服务器
    if (this._diskBusy) { this._diskPending = true; return; }
    // 时间戳还没拿到（页面刚加载，syncCurrent 尚未回来）：先查一次再写。
    // 否则会拿一个临时的 createdAt 覆盖磁盘上真实的创建时间。
    if (!this._meta || this._meta.id !== p.id) {
      this._diskBusy = true;
      this.resolveMeta(p.id)
        .then(() => { this._diskBusy = false; this._flushDisk(); });
      return;
    }
    this._diskBusy = true;
    // 快照此刻的数据：请求在飞的时候用户还会继续改，不能让它读到半路状态
    const snapshot = JSON.parse(JSON.stringify(p));
    const now = Date.now();
    const meta = this._meta;
    const rec = {
      id: snapshot.id,
      name: snapshot.name || '未命名工程',
      createdAt: meta.createdAt,
      updatedAt: now,
      data: snapshot,
    };
    this._meta = { id: rec.id, createdAt: rec.createdAt, updatedAt: now };
    this.persistDisk(rec)
      .catch(e => { console.warn('工程落盘失败', e); return false; })
      .then(ok => {
        this._diskBusy = false;
        if (this._diskPending) {
          this._diskPending = false;
          // 期间又改过：补发一次（用最新的 State.project），等待者留给它唤醒
          this._flushDisk();
          return;
        }
        this._settleDisk(ok);
      });
  },

  /* ---------------- 服务端落盘（projects/<工程ID>/，首次保存自动生成脚手架） ---------------- */
  // 需通过 shell.py 启动才生效；纯静态服务器下 fetch 失败静默降级，不影响 IndexedDB 主存储
  _fsSave(rec) {
    this.persistDisk(rec).catch(() => {});
  },

  /** 把工程写到磁盘 projects/<id>/project.json，返回 Promise（失败 reject）。
   *
   *  手机预览和导出成品读的都是这份文件，所以编辑器每次改动都必须落盘。
   *  只写 localStorage 的话，预览页永远看到上一次保存的画面 —— 这正是
   *  「改了组件，手机预览不更新」的根因。
   */
  persistDisk(rec) {
    const r = rec || (State.project && {
      id: State.project.id,
      name: State.project.name,
      data: State.project,
    });
    if (!r || !r.id) return Promise.resolve(false);
    // 首次进入自动生成的示例工程不落盘：用户还没碰过它，落盘只会在磁盘上
    // 堆出从没创建过的空工程目录（每换一个浏览器 profile 就多一个）。
    // 用户一旦改动（markDirty）或改名，标记即被清除，此后正常落盘。
    if (isAutoCreatedProject() && State.project && r.id === State.project.id) return Promise.resolve(false);
    return fetch('api/projects/' + encodeURIComponent(r.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(r),
    }).then(res => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return true;
    });
  },

  _fsDelete(id) {
    if (!id) return;
    fetch('api/projects/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {});
  },

  /** 从磁盘读回工程记录（projects/<id>/project.json），读不到返回 null。
   *
   *  用来抢救 createdAt：换浏览器 / 清缓存后 IndexedDB 是空的，如果直接
   *  按「本地没有记录 → 现在就是创建时间」处理，一落盘就把磁盘上真实的
   *  创建时间冲掉了。磁盘是跨浏览器的唯一真相，以它为准。
   */
  fetchDisk(id) {
    if (!id) return Promise.resolve(null);
    return fetch('api/projects/' + encodeURIComponent(id), { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(rec => (rec && rec.id ? rec : null))
      .catch(() => null);
  },

  /** 解析某个工程的时间戳，优先级：内存缓存 → IndexedDB → 磁盘 → 现在 */
  resolveMeta(id) {
    if (this._meta && this._meta.id === id) return Promise.resolve(this._meta);
    return this.get(id)
      .catch(() => null)
      .then(rec => rec || this.fetchDisk(id))
      .then(rec => {
        const meta = {
          id,
          createdAt: (rec && rec.createdAt) || Date.now(),
          updatedAt: (rec && rec.updatedAt) || Date.now(),
        };
        this._meta = meta;
        return meta;
      });
  },

  /* ---------------- 当前工程同步入库 ---------------- */
  /** 启动时从磁盘回填当前工程：磁盘记录比本地副本新（或本地没有时间戳）时以磁盘为准。
   *  否则直接改 project.json 或换浏览器后，旧 localStorage 会在刷新时把磁盘冲回旧数据。 */
  async hydrateFromDisk() {
    const p = State.project;
    if (!p || !p.id || isAutoCreatedProject()) return false;
    const rec = await this.fetchDisk(p.id).catch(() => null);
    if (!rec || !rec.data || !Array.isArray(rec.data.scenes) || !rec.data.scenes.length) return false;
    let localAt = 0;
    try { localAt = Number(localStorage.getItem(SAVED_AT_KEY)) || 0; } catch (e) { /* 隐私模式忽略 */ }
    if (localAt > (Number(rec.updatedAt) || 0) + 1000) return false;
    State.project = migrateProject(rec.data);
    this.rememberMeta(rec);
    saveProjectNow();
    return true;
  },

  /** 把 State.project 写入工程库（保留 createdAt，刷新 updatedAt） */
  syncCurrent() {
    const p = State.project;
    if (!p) return Promise.resolve();
    if (!p.id) p.id = 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const now = Date.now();
    return this.resolveMeta(p.id).then(meta => {
      const rec = {
        id: p.id,
        name: p.name || '未命名工程',
        createdAt: meta.createdAt,
        updatedAt: now,
        data: JSON.parse(JSON.stringify(p)),
      };
      this.rememberMeta(rec);
      return this.put(rec);
    });
  },

  /* ---------------- 切换 / 载入工程 ---------------- */
  switchTo(id) {
    if (id === State.project.id) { Dialog.close(); return; }
    // 切换前把当前工程立刻写盘，别丢在防抖里
    this.saveCurrentNow().catch(() => {});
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
