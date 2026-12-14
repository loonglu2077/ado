/* =====================================================
 * ai-agent.js —— IDE 内 AI 助手（智能体）
 *  - 右侧停靠面板，对话式交互
 *  - 接入 OpenAI 兼容接口（自填 API Key / base URL / 模型，Key 存本地）
 *  - AI 返回结构化操作，IDE 自动执行（增删场景/节点、改属性、改工程），整轮作为一次撤销
 * ===================================================== */

const AiAgent = {
  CFG_KEY: 'ide-ai-config',
  SESS_KEY: 'ide-ai-sessions',
  cfg: { models: [], activeId: '' },   // models: [{ id, name, provider, baseURL, apiKey }]
  history: [],        // { role:'user'|'assistant', text, ops? }
  sessions: [],       // { id, title, history:[], ts }
  _curSessionId: null,
  _pendingImages: [], // 输入框里待发送的图片（dataURL）
  busy: false,
  _popTab: 'custom',
  PRESETS: [
    { provider: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'] },
    { provider: 'OpenAI', baseURL: 'https://api.openai.com/v1', models: ['gpt-4o', 'gpt-4o-mini'] },
    { provider: '智谱 GLM', baseURL: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-flash', 'glm-4-plus'] },
    { provider: '通义千问', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-turbo'] },
  ],

  init() {
    this._loadCfg();
    this._loadSessions();
    this._bind();
    this._render();
    this._refreshModelChip();
  },

  _loadCfg() {
    try {
      const raw = localStorage.getItem(this.CFG_KEY);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (Array.isArray(o.models)) {
        this.cfg.models = o.models;
        this.cfg.activeId = o.activeId || (o.models[0] && o.models[0].id) || '';
      } else if (o.model || o.baseURL || o.apiKey) {
        // 旧版单模型配置迁移为模型列表
        const m = { id: 'm' + Date.now(), name: o.model || '', provider: '自定义', baseURL: o.baseURL || '', apiKey: o.apiKey || '' };
        this.cfg.models = (m.name || m.baseURL) ? [m] : [];
        this.cfg.activeId = this.cfg.models.length ? m.id : '';
      }
    } catch (e) { /* 忽略损坏配置 */ }
  },
  _saveCfg() { localStorage.setItem(this.CFG_KEY, JSON.stringify(this.cfg)); },

  _loadSessions() {
    try {
      const raw = localStorage.getItem(this.SESS_KEY);
      const arr = raw ? JSON.parse(raw) : null;
      if (Array.isArray(arr)) this.sessions = arr;
    } catch (e) { /* 忽略损坏数据 */ }
  },
  _saveSessions() {
    try { localStorage.setItem(this.SESS_KEY, JSON.stringify(this.sessions)); }
    catch (e) {
      // 图片占空间：先丢弃非当前会话的图片，再尝试写入
      this.sessions.forEach(s => {
        if (s.id === this._curSessionId) return;
        (s.history || []).forEach(m => { if (m.images) delete m.images; });
      });
      try { localStorage.setItem(this.SESS_KEY, JSON.stringify(this.sessions)); } catch (e2) { /* 忽略配额错误 */ }
    }
  },

  _active() { return (this.cfg.models || []).find(m => m.id === this.cfg.activeId) || null; },
  _configured() { const m = this._active(); return !!(m && m.baseURL && m.apiKey && m.name); },

  _refreshModelChip() {
    const el = document.getElementById('aiModelName');
    if (el) el.textContent = (this._active() && this._active().name) || '选择模型';
  },

  _bind() {
    document.getElementById('btnAiClose').addEventListener('click', () => this.close());
    document.getElementById('btnAiNew').addEventListener('click', () => this.newSession());
    document.getElementById('btnAiHistory').addEventListener('click', e => { e.stopPropagation(); this._toggleHistPop(); });
    document.getElementById('btnAiSend').addEventListener('click', () => this.send());
    document.getElementById('btnAiModel').addEventListener('click', e => { e.stopPropagation(); this._toggleModelPop(); });
    const input = document.getElementById('aiInput');
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
    });
    input.addEventListener('paste', e => this._onPaste(e));
    // 待发送图片预览条（插在输入框上方）
    const attachBar = document.createElement('div');
    attachBar.id = 'aiAttachBar';
    attachBar.className = 'ai-attach-bar hidden';
    input.parentNode.insertBefore(attachBar, input);
    attachBar.addEventListener('click', e => {
      const del = e.target.closest('[data-ai-rm]');
      if (!del) return;
      this._pendingImages.splice(Number(del.dataset.aiRm), 1);
      this._renderAttachBar();
    });
    this._attachBar = attachBar;
    // 模型选择弹出面板
    document.querySelectorAll('#aiModelPop .ai-pop-tab').forEach(t =>
      t.addEventListener('click', () => { this._popTab = t.dataset.tab; this._renderModelPop(); }));
    document.getElementById('aiPopList').addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); this._deleteModel(del.dataset.del); return; }
      const pre = e.target.closest('[data-preset]');
      if (pre) { const a = pre.dataset.preset.split('||'); this._closeModelPop(); this.openAddModel({ provider: a[0], model: a[1], baseURL: a[2] }); return; }
      const row = e.target.closest('[data-id]');
      if (row) this._selectModel(row.dataset.id);
    });
    document.getElementById('btnAiAddModel').addEventListener('click', () => { this._closeModelPop(); this.openAddModel(); });
    document.addEventListener('mousedown', e => {
      const pop = document.getElementById('aiModelPop');
      if (!pop || pop.classList.contains('hidden')) return;
      if (pop.contains(e.target) || e.target.closest('#btnAiModel')) return;
      this._closeModelPop();
    });
    // 对话历史弹层
    document.getElementById('aiHistList').addEventListener('click', e => {
      const del = e.target.closest('[data-hdel]');
      if (del) { e.stopPropagation(); this._deleteSession(del.dataset.hdel); return; }
      const row = e.target.closest('[data-hid]');
      if (row) this._loadSession(row.dataset.hid);
    });
    // 思考过程折叠 / 展开
    document.getElementById('aiMessages').addEventListener('click', e => {
      const head = e.target.closest('.ai-think-head');
      if (!head) return;
      const wrap = head.closest('.ai-think');
      const msgEl = head.closest('.ai-msg');
      if (!wrap) return;
      const open = wrap.classList.toggle('open');
      const m = msgEl ? this.history[Number(msgEl.dataset.i)] : null;
      if (m) m._thinkOpen = open;
    });
    document.addEventListener('mousedown', e => {
      const hp = document.getElementById('aiHistPop');
      if (!hp || hp.classList.contains('hidden')) return;
      if (hp.contains(e.target) || e.target.closest('#btnAiHistory')) return;
      this._closeHistPop();
    });
  },

  /* ---------------- 图片粘贴 ---------------- */
  _onPaste(e) {
    const cd = e.clipboardData;
    if (!cd) return;
    const files = [];
    if (cd.items && cd.items.length) {
      for (const it of cd.items) {
        if (it.kind === 'file' && /^image\//.test(it.type)) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (!files.length && cd.files && cd.files.length) {
      for (const f of cd.files) if (/^image\//.test(f.type)) files.push(f);
    }
    if (!files.length) return;
    e.preventDefault();
    files.forEach(f => this._addImageFile(f));
  },

  _addImageFile(file) {
    if (!file || !/^image\//.test(file.type)) return;
    if (this._pendingImages.length >= 4) { toast('一次最多发送 4 张图片'); return; }
    if (file.size > 12 * 1024 * 1024) { toast('图片过大（超过 12MB）'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      let dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const max = 1280;
        let w = img.naturalWidth || img.width || 0;
        let h = img.naturalHeight || img.height || 0;
        if (!w || !h) { this._pushPendingImage(dataUrl); return; }
        const scale = Math.min(1, max / Math.max(w, h));
        if (scale < 1 || file.size > 800 * 1024) {
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          dataUrl = cv.toDataURL(/png/i.test(file.type) ? 'image/png' : 'image/jpeg', 0.85);
        }
        this._pushPendingImage(dataUrl);
      };
      img.onerror = () => toast('图片解析失败');
      img.src = dataUrl;
    };
    reader.onerror = () => toast('读取图片失败');
    reader.readAsDataURL(file);
  },

  _pushPendingImage(dataUrl) {
    if (!dataUrl) return;
    this._pendingImages.push(dataUrl);
    this._renderAttachBar();
    const input = document.getElementById('aiInput');
    if (input) input.focus();
  },

  _renderAttachBar() {
    const bar = this._attachBar || document.getElementById('aiAttachBar');
    if (!bar) return;
    if (!this._pendingImages.length) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = this._pendingImages.map((src, i) =>
      `<div class="ai-attach-item"><img src="${escapeHTML(src)}" alt="待发送图片"><button type="button" class="ai-attach-del" data-ai-rm="${i}" title="移除">×</button></div>`
    ).join('');
  },

  /* ---------------- 面板开关 ---------------- */
  isOpen() { return !document.getElementById('aiPanel').classList.contains('hidden'); },
  toggle() { this.isOpen() ? this.close() : this.open(); },
  open() {
    document.getElementById('aiPanel').classList.remove('hidden');
    document.querySelector('.rail-item[data-tool="agent"]').classList.add('active');
    const input = document.getElementById('aiInput');
    if (input) input.focus();
    if (!this._configured()) {
      // 首次使用未配置：提示打开模型面板（不强制打断）
      this._systemHint('尚未选择模型，点击底部「选择模型」添加并选择一个模型后即可开始对话。');
    }
  },
  close() {
    document.getElementById('aiPanel').classList.add('hidden');
    document.querySelector('.rail-item[data-tool="agent"]').classList.remove('active');
  },

  /* ---------------- 模型选择弹出面板 ---------------- */
  _toggleModelPop() {
    const el = document.getElementById('aiModelPop');
    if (el.classList.contains('hidden')) { this._renderModelPop(); el.classList.remove('hidden'); }
    else this._closeModelPop();
  },
  _closeModelPop() { document.getElementById('aiModelPop').classList.add('hidden'); },

  _renderModelPop() {
    document.querySelectorAll('#aiModelPop .ai-pop-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === this._popTab));
    const list = document.getElementById('aiPopList');
    if (this._popTab === 'preset') {
      const rows = [];
      this.PRESETS.forEach(p => p.models.forEach(mm => {
        rows.push(`<div class="ai-mrow" data-preset="${escapeHTML(p.provider)}||${escapeHTML(mm)}||${escapeHTML(p.baseURL)}"><span class="ai-mrow-name">${escapeHTML(mm)}</span><span class="ai-mrow-prov">${escapeHTML(p.provider)}</span></div>`);
      }));
      list.innerHTML = rows.join('');
    } else {
      const ms = this.cfg.models || [];
      list.innerHTML = ms.length
        ? ms.map(m => `<div class="ai-mrow${m.id === this.cfg.activeId ? ' active' : ''}" data-id="${m.id}"><span class="ai-mrow-name">${escapeHTML(m.name)}</span><span class="ai-mrow-prov">${escapeHTML(m.provider || '')}</span><button class="ai-mrow-del" data-del="${m.id}" title="删除">×</button></div>`).join('')
        : '<div class="ai-pop-empty">还没有模型，点下方「添加模型」</div>';
    }
  },

  _selectModel(id) {
    this.cfg.activeId = id;
    this._saveCfg();
    this._refreshModelChip();
    this._closeModelPop();
  },
  _deleteModel(id) {
    this.cfg.models = (this.cfg.models || []).filter(m => m.id !== id);
    if (this.cfg.activeId === id) this.cfg.activeId = (this.cfg.models[0] && this.cfg.models[0].id) || '';
    this._saveCfg();
    this._refreshModelChip();
    this._renderModelPop();
  },

  /* ---------------- 会话 / 对话历史 ---------------- */
  _sessionTitle() {
    const u = this.history.find(m => m.role === 'user');
    const t = (u && u.text || '').replace(/\s+/g, ' ').trim();
    return t ? (t.length > 24 ? t.slice(0, 24) + '…' : t) : '新对话';
  },
  _fmtTime(ts) {
    const d = new Date(ts), pad = n => (n < 10 ? '0' + n : '' + n);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return (sameDay ? '今天 ' : `${d.getMonth() + 1}/${d.getDate()} `) + pad(d.getHours()) + ':' + pad(d.getMinutes());
  },
  /** 把当前对话写回 sessions（有内容才写；已属某会话则原地更新，否则新建置顶） */
  _persistCurrent() {
    if (!this.history.length) return;
    const title = this._sessionTitle();
    let s = this._curSessionId && this.sessions.find(x => x.id === this._curSessionId);
    if (s) { s.title = title; s.history = this.history.slice(); s.ts = Date.now(); }
    else {
      this._curSessionId = 'sess' + Date.now() + Math.floor(Math.random() * 1000);
      this.sessions.unshift({ id: this._curSessionId, title, history: this.history.slice(), ts: Date.now() });
    }
    this._saveSessions();
  },
  newSession() {
    this._persistCurrent();
    this.history = [];
    this._curSessionId = null;
    this._closeHistPop();
    this._render();
    const input = document.getElementById('aiInput');
    if (input) input.focus();
  },
  _toggleHistPop() {
    const el = document.getElementById('aiHistPop');
    if (el.classList.contains('hidden')) { this._persistCurrent(); this._renderHistPop(); el.classList.remove('hidden'); }
    else this._closeHistPop();
  },
  _closeHistPop() { document.getElementById('aiHistPop').classList.add('hidden'); },
  _renderHistPop() {
    const list = document.getElementById('aiHistList');
    list.innerHTML = this.sessions.length
      ? this.sessions.map(s => `<div class="ai-hrow${s.id === this._curSessionId ? ' active' : ''}" data-hid="${s.id}"><div class="ai-hrow-main"><div class="ai-hrow-title">${escapeHTML(s.title || '新对话')}</div><div class="ai-hrow-time">${this._fmtTime(s.ts)}</div></div><button class="ai-hrow-del" data-hdel="${s.id}" title="删除">×</button></div>`).join('')
      : '<div class="ai-hist-empty">还没有历史对话</div>';
  },
  _loadSession(id) {
    if (id === this._curSessionId) { this._closeHistPop(); return; }
    this._persistCurrent();
    const s = this.sessions.find(x => x.id === id);
    if (!s) return;
    this.history = (s.history || []).slice();
    this._curSessionId = id;
    this._closeHistPop();
    this._render();
  },
  _deleteSession(id) {
    this.sessions = this.sessions.filter(x => x.id !== id);
    if (this._curSessionId === id) this._curSessionId = null;
    this._saveSessions();
    this._renderHistPop();
  },

  /* ---------------- 添加 / 配置模型 ---------------- */
  openAddModel(preset) {
    preset = preset || {};
    Dialog.open({
      title: '添加模型',
      wide: false,
      okText: '添加',
      bodyHTML: `
        <div class="ai-cfg">
          <label>模型名称（API model）</label>
          <input type="text" id="amName" value="${escapeHTML(preset.model || '')}" placeholder="如 deepseek-chat / gpt-4o-mini">
          <label>供应商标签</label>
          <input type="text" id="amProv" value="${escapeHTML(preset.provider || '')}" placeholder="如 DeepSeek（仅用于展示）">
          <label>接口地址（base URL）</label>
          <input type="text" id="amUrl" value="${escapeHTML(preset.baseURL || '')}" placeholder="如 https://api.deepseek.com/v1">
          <label>API Key</label>
          <input type="password" id="amKey" value="" placeholder="sk-...">
          <div class="ai-cfg-tip">Key 仅保存在本浏览器 localStorage，直接从浏览器请求该接口。兼容 OpenAI 的 /chat/completions 协议。</div>
        </div>`,
      onOk: () => {
        const name = document.getElementById('amName').value.trim();
        const prov = document.getElementById('amProv').value.trim();
        const url = document.getElementById('amUrl').value.trim();
        const key = document.getElementById('amKey').value.trim();
        if (!name) { toast('请填写模型名称'); return false; }
        if (!url) { toast('请填写接口地址'); return false; }
        if (!key) { toast('请填写 API Key'); return false; }
        const m = { id: 'm' + Date.now() + Math.floor(Math.random() * 1000), name, provider: prov || '自定义', baseURL: url, apiKey: key };
        this.cfg.models.push(m);
        this.cfg.activeId = m.id;
        this._saveCfg();
        this._refreshModelChip();
        toast('已添加并选用模型：' + name);
      },
    });
  },

  /* ---------------- 对话渲染 ---------------- */
  /** 拆分正文里的 <think>…</think>（部分模型把思考写进 content） */
  _splitThink(text) {
    const s = String(text == null ? '' : text);
    const m = s.match(/^\s*<think>([\s\S]*?)(?:<\/think>|$)/);
    if (!m) return { reason: '', text: s };
    return { reason: m[1], text: s.slice(m[0].length) };
  },

  _fmtDur(ms) {
    if (!ms || ms < 0) return '';
    if (ms < 1000) return '不到 1 秒';
    return Math.round(ms / 1000) + ' 秒';
  },

  _msgHTML(m, idx) {
    if (m.role === 'user') {
      const imgs = (m.images && m.images.length)
        ? `<div class="ai-imgs">${m.images.map(src => `<img src="${escapeHTML(src)}" alt="图片">`).join('')}</div>`
        : '';
      const txt = m.text ? escapeHTML(m.text).replace(/\n/g, '<br>') : '';
      return `<div class="ai-msg user" data-i="${idx}"><div class="ai-bubble">${imgs}${txt ? `<div class="ai-text">${txt}</div>` : ''}</div></div>`;
    }
    const split = m.reason ? { reason: m.reason, text: m.text || '' } : this._splitThink(m.text || '');
    const bodyText = split.text || '';
    const streaming = !!m.streaming;
    const thinkLabel = streaming
      ? (bodyText ? '已完成思考' : '深度思考中…')
      : ('已深度思考' + (m.thinkMs ? '（用时 ' + this._fmtDur(m.thinkMs) + '）' : ''));
    const thinkOpen = streaming ? (m._thinkOpen !== false) : !!m._thinkOpen;
    const thinkHTML = split.reason
      ? `<div class="ai-think${thinkOpen ? ' open' : ''}${streaming ? ' streaming' : ''}">
          <button type="button" class="ai-think-head">
            <span class="ai-think-ico">🫧</span>
            <span class="ai-think-label">${escapeHTML(thinkLabel)}</span>
            <span class="ai-think-arrow">▾</span>
          </button>
          <div class="ai-think-body">${escapeHTML(split.reason).replace(/\n/g, '<br>')}</div>
        </div>`
      : '';
    const text = bodyText
      ? escapeHTML(bodyText).replace(/\n/g, '<br>')
      : (streaming && !split.reason ? '<span class="ai-typing"><i></i><i></i><i></i></span>' : '');
    const opsHTML = (m.ops && m.ops.length)
      ? `<div class="ai-ops">${m.ops.map(o => `<span class="ai-op-chip">${escapeHTML(o)}</span>`).join('')}</div>`
      : '';
    return `<div class="ai-msg bot${streaming ? ' streaming' : ''}" data-i="${idx}"><div class="ai-bubble">${thinkHTML}${text ? `<div class="ai-text">${text}</div>` : ''}${opsHTML}</div></div>`;
  },

  _render() {
    const box = document.getElementById('aiMessages');
    if (!box) return;
    if (!this.history.length) {
      box.innerHTML = `<div class="ai-empty">
        <div class="ai-empty-ico">🤖</div>
        <div>描述你想要的界面或改动，我会直接修改当前工程。</div>
        <div class="ai-eg">例如：<br>· 新建一个「设置」场景，加标题和返回按钮<br>· 在当前场景中间放一个蓝色开始按钮，点击跳转到主界面<br>· 把登录场景的标题改成红色</div>
      </div>`;
      return;
    }
    box.innerHTML = this.history.map((m, i) => this._msgHTML(m, i)).join('');
    box.scrollTop = box.scrollHeight;
  },

  _scheduleStreamRender() {
    if (this._streamTimer) return;
    this._streamTimer = setTimeout(() => {
      this._streamTimer = null;
      this._render();
    }, 60);
  },

  _systemHint(text) {
    const box = document.getElementById('aiMessages');
    const div = document.createElement('div');
    div.className = 'ai-msg sys';
    div.innerHTML = `<div class="ai-bubble">${escapeHTML(text)}</div>`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  },

  _setBusy(on) {
    this.busy = on;
    const btn = document.getElementById('btnAiSend');
    btn.disabled = on;
    btn.textContent = on ? '…' : '↑';
  },

  /* ---------------- 发送 / 调用 ---------------- */
  async send() {
    if (this.busy) return;
    const input = document.getElementById('aiInput');
    const text = input.value.trim();
    if (!text && !this._pendingImages.length) return;
    if (!this._configured()) {
      this._toggleModelPop();
      return;
    }
    const images = this._pendingImages.slice();
    this._pendingImages = [];
    this._renderAttachBar();
    input.value = '';
    this.history.push({ role: 'user', text, images: images.length ? images : undefined });
    const msg = { role: 'assistant', text: '', reason: '', streaming: true, ts: Date.now() };
    this.history.push(msg);
    this._render();
    this._setBusy(true);
    let thinkStart = 0;
    try {
      await this.callLLM(text, d => {
        if (d.reasoning) {
          if (!thinkStart) thinkStart = Date.now();
          msg.reason += d.reasoning;
        }
        if (d.content) msg.text += d.content;
        if (d.reasoning || d.content) this._scheduleStreamRender();
      }, images);
      msg.streaming = false;
      if (msg.reason) msg.thinkMs = thinkStart ? Date.now() - thinkStart : 0;
      // 兼容把思考写进正文 <think>…</think> 的模型
      if (!msg.reason) {
        const sp = this._splitThink(msg.text);
        if (sp.reason) { msg.reason = sp.reason; msg.text = sp.text; }
      }
      const content = msg.text;
      let parsed = null;
      try { parsed = this._extractJSON(content); } catch (e) { /* 非结构化回复 */ }
      if (parsed && (parsed.operations || parsed.message)) {
        const summary = (parsed.operations && parsed.operations.length)
          ? this.applyOps(parsed.operations)
          : [];
        msg.text = parsed.message || '已完成。';
        msg.ops = summary;
      }
      if (!msg.text) msg.text = '已完成。';
      this._render();
    } catch (e) {
      msg.streaming = false;
      if (msg.reason) msg.thinkMs = thinkStart ? Date.now() - thinkStart : 0;
      msg.text = (msg.text ? msg.text + '\n' : '') + '请求失败：' + (e && e.message ? e.message : e);
      this._render();
    } finally {
      if (this._streamTimer) { clearTimeout(this._streamTimer); this._streamTimer = null; }
      this._setBusy(false);
      this._persistCurrent();
    }
  },

  async callLLM(userText, onDelta, images) {
    const active = this._active();
    const base = active.baseURL.replace(/\/+$/, '');
    const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
    // 组装消息：系统提示（含最新工程快照）+ 最近对话历史
    const prior = this.history.slice();
    for (let i = prior.length - 1; i >= 0; i--) {
      if (prior[i].streaming) { prior.splice(i, 1); break; }
    }
    if (prior.length && prior[prior.length - 1].role === 'user' && prior[prior.length - 1].text === userText) prior.pop();
    const msgs = [{ role: 'system', content: this._systemPrompt() }];
    prior.slice(-10).forEach(m => {
      if (m.role === 'user') {
        if (m.images && m.images.length) {
          const parts = [];
          if (m.text) parts.push({ type: 'text', text: m.text });
          m.images.forEach(url => parts.push({ type: 'image_url', image_url: { url } }));
          msgs.push({ role: 'user', content: parts });
        } else {
          msgs.push({ role: 'user', content: m.text });
        }
      }
      else if (m.role === 'assistant' && m.text && !m.streaming) msgs.push({ role: 'assistant', content: m.text });
    });
    if (images && images.length) {
      const parts = [];
      if (userText) parts.push({ type: 'text', text: userText });
      images.forEach(url => parts.push({ type: 'image_url', image_url: { url } }));
      msgs.push({ role: 'user', content: parts });
    } else {
      msgs.push({ role: 'user', content: userText });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + active.apiKey },
      body: JSON.stringify({ model: active.name, messages: msgs, temperature: 0.3, stream: true }),
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).error?.message || ''; } catch (e) { try { detail = await res.text(); } catch (_) {} }
      throw new Error('HTTP ' + res.status + (detail ? ' · ' + detail.slice(0, 200) : ''));
    }
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('application/json') && res.body && res.body.getReader) {
      return await this._readSSE(res, onDelta);
    }
    // 部分接口忽略 stream:true，直接返回完整 JSON
    const data = await res.json();
    const m = (data.choices && data.choices[0] && data.choices[0].message) || {};
    const content = m.content || '';
    const reasoning = m.reasoning_content || m.reasoning || '';
    if (content || reasoning) {
      if (onDelta) onDelta({ reasoning: reasoning || '', content: content || '' });
    }
    if (!content && !reasoning) throw new Error('接口返回为空');
    return content || '';
  },

  /** 解析 OpenAI 兼容 SSE 流：同时收集 reasoning_content / reasoning 与 content */
  async _readSSE(res, onDelta) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let content = '';
    let received = false;
    const handle = line => {
      if (!line || line.charAt(0) === ':' || !/^data:/.test(line)) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let json;
      try { json = JSON.parse(payload); } catch (e) { return; }
      if (json.error) throw new Error(json.error.message || json.error || '接口返回错误');
      const choice = json.choices && json.choices[0];
      if (!choice) return;
      const delta = choice.delta || choice.message || {};
      const reasoning = delta.reasoning_content || delta.reasoning || '';
      const piece = delta.content || '';
      if (reasoning || piece) {
        received = true;
        content += piece;
        if (onDelta) onDelta({ reasoning, content: piece });
      }
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '');
          buf = buf.slice(nl + 1);
          handle(line);
        }
      }
      if (buf.trim()) handle(buf.trim());
    } finally {
      try { reader.releaseLock(); } catch (e) { /* 忽略 */ }
    }
    if (!received) throw new Error('接口返回为空');
    return content;
  },

  /* ---------------- 系统提示词（协议 + 工程快照） ---------------- */
  _systemPrompt() {
    const p = State.project;
    const catalog = Object.entries(WIDGET_DEFS)
      .filter(([, d]) => d.cat !== '_hidden')
      .map(([t, d]) => `${t}（${d.label}）默认${d.w}x${d.h}, 属性: ${Object.keys(d.props).join(',') || '无'}`)
      .join('\n');
    const snapshot = {
      designW: p.designW, designH: p.designH,
      currentSceneId: p.currentSceneId,
      variables: (p.variables || []).map(v => v.name),
      scenes: p.scenes.map(s => ({
        id: s.id, name: s.name, sceneType: s.sceneType, isStart: !!s.isStart,
        nodes: s.nodes.map(n => ({ id: n.id, name: n.name, type: n.type, x: n.x, y: n.y, w: n.w, h: n.h })),
      })),
    };
    return `你是一款「放置游戏可视化编辑器」内置的 AI 助手。用户用中文描述需求，你要把需求转成对工程的结构化操作。

【输出格式】只输出一个 JSON 对象（可用 \`\`\`json 代码块包裹），结构：
{"message":"给用户看的简短中文说明","operations":[ ...操作数组... ]}
若只是回答问题、无需改动工程，则 operations 为空数组。不要输出与 JSON 无关的内容。

【坐标系】画布左上角为原点，向右为 x+，向下为 y+，单位像素。设计分辨率 ${p.designW}x${p.designH}。节点 x,y 为左上角坐标。

【可用操作 op 及字段】
- {"op":"add_scene","name":"场景名","sceneType":"goto"}  新建场景（sceneType 可选 goto/overlay，默认 goto）
- {"op":"rename_scene","scene":"场景名或id","name":"新名"}
- {"op":"delete_scene","scene":"场景名或id"}
- {"op":"switch_scene","scene":"场景名或id"}  切换当前编辑场景
- {"op":"add_node","scene":"场景名或id(可省略=当前场景)","type":"组件type","name":"节点名(可选)","x":0,"y":0,"w":100,"h":40,"props":{...}}  新增节点，w/h/props 可省略用默认值
- {"op":"update_node","scene":"(可选)","node":"节点名或id","set":{"x":0,"y":0,"w":0,"h":0,"name":"新名"},"props":{...要覆盖的属性...}}  修改节点位置/尺寸/属性
- {"op":"delete_node","scene":"(可选)","node":"节点名或id"}
- {"op":"set_project","designW":390,"designH":867,"name":"工程名"}  修改工程设计属性
- {"op":"add_variable","name":"变量名","value":"值","desc":"说明(可选)"}

【组件目录】(type：中文名 默认宽高, 可写属性)
${catalog}

【要点】
- 按钮跳转：button 的 props 设 {"action":"goto","gotoScene":"目标场景名"}。
- 按钮弹出信息：button 的 props 设 {"action":"toast","toastText":"要显示的信息"}（点击后在顶部弹出信息框）。
- 按钮执行脚本：button 的 props 设 {"action":"script","script":"脚本id"}（点击时执行工程 scripts 中对应脚本，脚本上下文同行为脚本 ctx）。
- 导航栏绑定界面：navbar 的 props.navLinks 设 {"导航项名称":"目标场景名"}，点击对应导航项直接跳转；props.top 设 true 时置顶显示在最顶层。
- 颜色用 #RRGGBB 字符串。文本类组件常用属性 text/color/size。
- 只使用上面列出的 type 与属性名，不要虚构。node/scene 优先用名称匹配，找不到再按 id。
- 一次可返回多个操作，按顺序执行。新增元素请给出合理的 x,y 使其在画面内不重叠。

【当前工程快照】
${JSON.stringify(snapshot)}`;
  },

  _extractJSON(text) {
    let t = String(text).trim();
    const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) t = fence[1].trim();
    const i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i >= 0 && j > i) t = t.slice(i, j + 1);
    return JSON.parse(t);
  },

  /* ---------------- 操作执行器（整轮一次撤销） ---------------- */
  applyOps(ops) {
    if (!Array.isArray(ops) || !ops.length) return [];
    pushUndo();
    const done = [];
    let switched = false;
    for (const op of ops) {
      try {
        const r = this._exec(op);
        if (r) { done.push(r); if (op.op === 'switch_scene' || op.op === 'add_scene') switched = true; }
      } catch (e) {
        done.push('⚠ ' + (op && op.op) + ' 失败：' + e.message);
      }
    }
    markDirty();
    State.selectedIds = [];
    App.refreshAll();
    return done;
  },

  _resolveScene(ref) {
    const p = State.project;
    if (!ref) return curScene();
    return p.scenes.find(s => s.id === ref) || p.scenes.find(s => s.name === ref) || null;
  },
  _resolveNode(scene, ref) {
    if (!scene || !ref) return null;
    return scene.nodes.find(n => n.id === ref) || scene.nodes.find(n => n.name === ref) || null;
  },

  _exec(op) {
    const p = State.project;
    switch (op.op) {
      case 'add_scene': {
        const name = nextSceneName((op.name || '新场景').trim());
        const s = {
          id: 's' + Date.now() + Math.floor(Math.random() * 1000),
          name,
          sceneType: op.sceneType === 'overlay' ? 'overlay' : 'goto',
          isStart: false,
          nodes: [],
        };
        p.scenes.push(s);
        p.currentSceneId = s.id;
        return '新建场景：' + name;
      }
      case 'rename_scene': {
        const s = this._resolveScene(op.scene);
        if (!s) throw new Error('场景不存在');
        const name = (op.name || '').trim();
        if (!name) throw new Error('缺少新名');
        p.scenes.forEach(sc => sc.nodes.forEach(n => { if (n.props && n.props.gotoScene === s.name) n.props.gotoScene = name; }));
        s.name = name;
        return '场景改名：' + name;
      }
      case 'delete_scene': {
        if (p.scenes.length <= 1) throw new Error('至少保留一个场景');
        const s = this._resolveScene(op.scene);
        if (!s) throw new Error('场景不存在');
        p.scenes = p.scenes.filter(x => x.id !== s.id);
        if (s.isStart && p.scenes.length) p.scenes[0].isStart = true;
        if (p.currentSceneId === s.id) p.currentSceneId = p.scenes[0].id;
        return '删除场景：' + s.name;
      }
      case 'switch_scene': {
        const s = this._resolveScene(op.scene);
        if (!s) throw new Error('场景不存在');
        p.currentSceneId = s.id;
        return '切换到场景：' + s.name;
      }
      case 'add_node': {
        const scene = this._resolveScene(op.scene) || curScene();
        const type = op.type;
        const def = WIDGET_DEFS[type];
        if (!def) throw new Error('未知组件类型：' + type);
        const w = op.w != null ? op.w : def.w;
        const h = op.h != null ? op.h : def.h;
        const name = op.name ? this._uniqueName(scene, op.name) : this._uniqueName(scene, (nextNodeName(type)));
        const x = op.x != null ? Math.round(op.x) : Math.round(p.designW / 2 - w / 2);
        const y = op.y != null ? Math.round(op.y) : Math.round(p.designH / 2 - h / 2);
        const node = {
          id: uid(), type, name, x, y, w, h,
          locked: false, hidden: false,
          props: Object.assign({}, JSON.parse(JSON.stringify(def.props)), op.props || {}),
        };
        scene.nodes.push(node);
        return '新增 ' + def.label + '：' + name + '（' + scene.name + '）';
      }
      case 'update_node': {
        const scene = this._resolveScene(op.scene) || curScene();
        const n = this._resolveNode(scene, op.node);
        if (!n) throw new Error('节点不存在：' + op.node);
        const set = op.set || {};
        ['x', 'y', 'w', 'h'].forEach(k => { if (set[k] != null) n[k] = Math.round(set[k]); });
        if (set.name) n.name = this._uniqueName(scene, set.name, n);
        if (op.props && typeof op.props === 'object') Object.assign(n.props, op.props);
        return '修改节点：' + n.name;
      }
      case 'delete_node': {
        const scene = this._resolveScene(op.scene) || curScene();
        const n = this._resolveNode(scene, op.node);
        if (!n) throw new Error('节点不存在：' + op.node);
        const ids = new Set([n.id]);
        // 容器级联：删除其后代
        (function collect(pid) {
          scene.nodes.forEach(c => { if (c.parent === pid && !ids.has(c.id)) { ids.add(c.id); collect(c.id); } });
        })(n.id);
        scene.nodes = scene.nodes.filter(x => !ids.has(x.id));
        return '删除节点：' + n.name;
      }
      case 'set_project': {
        const changed = [];
        if (op.designW != null) { p.designW = Math.max(1, Math.round(op.designW)); changed.push('宽' + p.designW); }
        if (op.designH != null) { p.designH = Math.max(1, Math.round(op.designH)); changed.push('高' + p.designH); }
        if (op.name) { p.name = String(op.name).trim(); document.getElementById('projectName').textContent = p.name; changed.push('名称' + p.name); }
        if (op.fitMode) { p.fitMode = op.fitMode; }
        return '修改工程：' + (changed.join('、') || '无');
      }
      case 'add_variable': {
        const name = (op.name || '').trim();
        if (!name) throw new Error('缺少变量名');
        p.variables = p.variables || [];
        p.variables.push({ id: 'v' + Date.now() + Math.floor(Math.random() * 1000), name, value: String(op.value != null ? op.value : ''), desc: op.desc || '' });
        return '新增变量：' + name;
      }
      default:
        throw new Error('不支持的操作：' + op.op);
    }
  },

  /** 在场景内生成不与他人重复的节点名（exclude 为允许保留同名的节点，用于改名） */
  _uniqueName(scene, base, exclude) {
    base = String(base).trim() || 'node';
    const names = new Set(scene.nodes.filter(n => n !== exclude).map(n => n.name));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(base + i)) i++;
    return base + i;
  },
};
