/* =====================================================
 * backup.js —— 工程多版本快照备份 / 恢复
 *  - 存储用 IndexedDB（独立于 localStorage 的 5MB 限额，容量几百 MB）
 *  - 手动存档：可命名，数量不限，需自行删除
 *  - 自动快照：每 5 分钟一次，内容无变化时跳过，最多保留 20 份
 *  - 恢复前自动把当前状态另存一份，防止误操作丢数据
 * ===================================================== */

const Backup = {
  DB_NAME: 'ideBackups',
  STORE: 'snapshots',
  AUTO_INTERVAL: 5 * 60 * 1000,
  CHECK_INTERVAL: 30 * 1000,
  LAST_KEY: 'ide-last-auto-backup',
  AUTO_KEEP: 20,
  _db: null,
  _lastAutoData: '',

  init() {
    document.getElementById('btnBackup').addEventListener('click', () => this.openDialog());
    // 打开页面时记录基准，无改动不产生自动快照
    this._lastAutoData = JSON.stringify(State.project);
    // 上次快照时间存 localStorage，刷新页面不重置 5 分钟计时；每 30 秒检查一次到期即补拍
    setInterval(() => this.autoSnapshot(), this.CHECK_INTERVAL);
  },

  /* ---------------- IndexedDB 封装 ---------------- */
  openDB() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(this.STORE)) {
          req.result.createObjectStore(this.STORE, { keyPath: 'id', autoIncrement: true });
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

  /* ---------------- 快照增删 ---------------- */
  add(name, auto, dataStr) {
    const data = dataStr || JSON.stringify(State.project);
    const rec = { time: Date.now(), name: name || '', auto: !!auto, size: data.length, data };
    return this.store('readwrite').then(st => this.reqP(st.add(rec))).then(() => this.prune());
  },

  remove(id) {
    return this.store('readwrite').then(st => this.reqP(st.delete(id)));
  },

  /** 自动快照数量上限：超出删最旧的（手动存档不参与清理） */
  prune() {
    return this.list().then(all => {
      const autos = all.filter(r => r.auto).sort((a, b) => b.time - a.time);
      const excess = autos.slice(this.AUTO_KEEP);
      if (!excess.length) return;
      return this.store('readwrite').then(st => Promise.all(excess.map(r => this.reqP(st.delete(r.id)))));
    });
  },

  autoSnapshot() {
    const last = +localStorage.getItem(this.LAST_KEY) || 0;
    if (Date.now() - last < this.AUTO_INTERVAL) return; // 距上次快照不足 5 分钟
    const data = JSON.stringify(State.project);
    if (data === this._lastAutoData) return;   // 无改动跳过
    this._lastAutoData = data;
    localStorage.setItem(this.LAST_KEY, String(Date.now()));
    this.add('', true, data).catch(e => console.warn('自动快照失败', e));
  },

  /* ---------------- 恢复 ---------------- */
  restore(id) {
    this.store('readonly').then(st => this.reqP(st.get(id))).then(rec => {
      if (!rec) return toast('快照不存在');
      // 恢复前把当前状态另存一份（计入自动快照配额），误恢复可再恢复回来
      this.add('恢复前备份', true).then(() => {
        State.project = migrateProject(JSON.parse(rec.data));
        State.selectedIds = [];
        State.undoStack.length = 0;
        State.redoStack.length = 0;
        this._lastAutoData = JSON.stringify(State.project);
        saveProjectNow();
        Dialog.close();
        App.refreshAll();
        document.getElementById('projectName').textContent = State.project.name || '未命名工程';
        toast('已恢复快照：' + (rec.name || this.fmtTime(rec.time)));
      });
    }).catch(e => toast('恢复失败：' + e.message));
  },

  /* ---------------- 弹窗 UI ---------------- */
  fmtTime(t) {
    const d = new Date(t), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  },

  /** 相对时间：刚刚 / n分钟前 / n小时前 / n天前 / n月前 / n年前 */
  fmtAgo(t) {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return '刚刚';
    if (s < 3600) return `${s / 60 | 0}分钟前`;
    if (s < 86400) return `${s / 3600 | 0}小时前`;
    if (s < 86400 * 30) return `${s / 86400 | 0}天前`;
    if (s < 86400 * 365) return `${s / (86400 * 30) | 0}月前`;
    return `${s / (86400 * 365) | 0}年前`;
  },

  openDialog() {
    this.list().then(all => {
      all.sort((a, b) => b.time - a.time);
      const rows = all.map(r => `
        <div class="bk-row" data-id="${r.id}">
          <div class="bk-info">
            <div class="bk-name">${escapeHTML(r.name || (r.auto ? '自动快照' : '手动存档'))}${r.auto ? '<span class="bk-tag">自动</span>' : ''}</div>
            <div class="bk-meta">${this.fmtTime(r.time)} · ${(r.size / 1024).toFixed(1)} KB<span class="bk-ago">${this.fmtAgo(r.time)}</span></div>
          </div>
          <button class="tb-btn" data-act="restore">恢复</button>
          <button class="tb-btn danger" data-act="del">删除</button>
        </div>`).join('') || '<div class="bk-empty">暂无快照，点击上方「立即存档」创建第一份备份</div>';

      Dialog.open({
        title: '版本备份（自动快照每 5 分钟 · 保留最近 20 份）',
        wide: true, hideOk: true, cancelText: '关闭',
        bodyHTML: `
          <div class="bk-toolbar">
            <input type="text" id="bkNameInput" placeholder="存档名称（可选）">
            <button class="tb-btn primary" id="btnSnapNow">立即存档</button>
          </div>
          <div class="bk-list">${rows}</div>`,
        onOpen: () => {
          document.getElementById('btnSnapNow').addEventListener('click', () => {
            const name = document.getElementById('bkNameInput').value.trim();
            this.add(name, false).then(() => { toast('已存档'); this.openDialog(); });
          });
          document.querySelectorAll('.bk-row [data-act]').forEach(btn => {
            btn.addEventListener('click', () => {
              const id = +btn.closest('.bk-row').dataset.id;
              if (btn.dataset.act === 'del') {
                this.remove(id).then(() => this.openDialog());
              } else {
                if (!confirm('确定恢复该快照？当前工程将被覆盖（恢复前会自动备份当前状态）。')) return;
                this.restore(id);
              }
            });
          });
        },
      });
    });
  },
};
