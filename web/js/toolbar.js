/* =====================================================
 * toolbar.js —— 顶部工具栏 / 场景管理 / 打包（ZIP/APK） / 左侧图标栏
 * ===================================================== */

const Toolbar = {

  init() {
    this.bindProject();
    this.bindScenes();
    this.bindViewOptions();
    this.bindPack();
    this.bindRail();
  },

  /* ================= 工程 ================= */
  bindProject() {
    document.getElementById('projectBtn').addEventListener('click', () => Projects.openManager());
  },

  /* ================= 场景管理 ================= */
  refreshSceneSelect() {
    const sel = document.getElementById('sceneSelect');
    sel.innerHTML = '';
    State.project.scenes.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name + (s.isStart ? ' ★' : '');
      if (s.id === State.project.currentSceneId) opt.selected = true;
      sel.appendChild(opt);
    });
  },

  switchScene(id) {
    if (State.project.currentSceneId === id) return;
    State.project.currentSceneId = id;
    State.selectedIds = [];
    markDirty();
    App.refreshAll();
  },

  bindScenes() {
    document.getElementById('sceneSelect').addEventListener('change', e => this.switchScene(e.target.value));

    document.getElementById('btnNewScene').addEventListener('click', () => this.newSceneDialog());
    document.getElementById('btnPanelNewScene').addEventListener('click', () => this.newSceneDialog());

    document.getElementById('btnRenameScene').addEventListener('click', () => {
      const s = curScene();
      Dialog.open({
        title: '场景改名',
        bodyHTML: `<input type="text" id="sceneNameInput" value="${escapeHTML(s.name)}">`,
        onOk() {
          const name = document.getElementById('sceneNameInput').value.trim();
          if (!name) { toast('场景名不能为空'); return false; }
          const dup = sceneByName(name);
          if (dup && dup.id !== s.id) { toast('场景名已存在'); return false; }
          pushUndo();
          // 同步引用了旧场景名的按钮跳转
          State.project.scenes.forEach(sc => sc.nodes.forEach(n => {
            if (n.props && n.props.gotoScene === s.name) n.props.gotoScene = name;
          }));
          s.name = name;
          markDirty();
          App.refreshAll();
        },
      });
    });

    document.getElementById('btnSetStart').addEventListener('click', () => {
      pushUndo();
      State.project.scenes.forEach(s => s.isStart = false);
      curScene().isStart = true;
      markDirty();
      App.refreshAll();
      toast('已将「' + curScene().name + '」设为启动场景');
    });

    document.getElementById('btnDelScene').addEventListener('click', () => this.delSceneDialog());
    document.getElementById('btnPanelDelScene').addEventListener('click', () => this.delSceneDialog());

    document.getElementById('btnPreview').addEventListener('click', () => this.openDebugWindow(State.project.currentSceneId));
  },

  /* 场景新建/删除对话框（顶栏按钮与「界面预览」面板头部共用） */
  newSceneDialog() {
      Dialog.open({
        title: '新建场景',
        bodyHTML: `<input type="text" id="sceneNameInput" value="${nextSceneName('新场景')}">`,
        onOk() {
          const name = document.getElementById('sceneNameInput').value.trim();
          if (!name) { toast('场景名不能为空'); return false; }
          if (sceneByName(name)) { toast('场景名已存在'); return false; }
          pushUndo();
          const p = State.project;
          const s = {
            id: 's' + Date.now(),
            name,
            sceneType: 'goto',
            isStart: false,
            nodes: [mkNode('rect', '背景', 0, 0, p.designW, p.designH, { fill: '#141824' })],
          };
          p.scenes.push(s);
          p.currentSceneId = s.id;
          State.selectedIds = [];
          markDirty();
          App.refreshAll();
          toast('已创建场景：' + name);
        },
      });
  },

  delSceneDialog() {
      const p = State.project;
      if (p.scenes.length <= 1) { toast('至少保留一个场景'); return; }
      const s = curScene();
      Dialog.open({
        title: '删除场景',
        bodyHTML: `<div class="dlg-text">确定删除场景「<b>${escapeHTML(s.name)}</b>」？此操作可通过 Ctrl+Z 撤销。</div>`,
        okText: '删除',
        onOk() {
          pushUndo();
          p.scenes = p.scenes.filter(x => x.id !== s.id);
          if (s.isStart && p.scenes.length) p.scenes[0].isStart = true;
          p.currentSceneId = p.scenes[0].id;
          State.selectedIds = [];
          markDirty();
          App.refreshAll();
          toast('场景已删除');
        },
      });
  },

  /* ================= 调试窗口 ================= */

  /** 调试：把当前场景用运行时打包成独立窗口弹出，编辑器不被打断。
   *  Qt 壳层：window.open 的接管在 PySide6 下不可用（createWindow 返回的页面不导航），
   *  自定义 scheme 又不触发导航回调，故导航到同源 /app-debug/ 路径由壳层拦截弹窗。
   *  系统浏览器：原生 window.open + 运行时打包写入。 */
  async openDebugWindow(sceneId) {
    if (!sceneId) { toast('当前没有可调试的场景'); return; }
    if (/QtWebEngine/i.test(navigator.userAgent)) {
      location.href = location.origin + '/app-debug/open/' + sceneId;
      return;
    }
    // 浏览器路径：必须在用户手势栈内同步开窗，await 之后会被当脚本弹窗拦截
    const w = window.open('', '_blank');
    if (!w) { toast('弹窗被拦截，改为全屏预览'); Preview.open(sceneId); return; }
    w.document.write('<!DOCTYPE html><html><body style="background:#0d0f14;color:#8b93a7;'
      + 'font:13px/1.6 sans-serif;display:flex;align-items:center;justify-content:center;'
      + 'height:100vh;margin:0">正在构建调试窗口…</body></html>');
    try {
      const p = State.project;
      const cfg = { name: (p.name || '123IDE') + ' · 调试', startSceneId: sceneId || '', iconUrl: '' };
      const html = await this.buildGameHtml(cfg, { inlinePixi: true });
      w.document.open();
      w.document.write(html);
      w.document.close();
    } catch (err) {
      console.warn('调试窗口构建失败', err);
      w.close();
      toast('调试窗口构建失败：' + err.message);
      Preview.open(sceneId);
    }
  },

  /* ================= 视图选项 ================= */
  bindViewOptions() {
    const p = () => State.project;

    document.getElementById('viewportSelect').addEventListener('change', e => {
      State.viewportMode = e.target.value;
      CanvasEd.fitView();
    });

    const chkGrid = document.getElementById('chkGrid');
    const chkSnap = document.getElementById('chkSnap');
    const chkGuides = document.getElementById('chkGuides');

    chkGrid.addEventListener('change', () => { p().grid.show = chkGrid.checked; markDirty(); CanvasEd.drawOverlay(); });
    chkSnap.addEventListener('change', () => { p().grid.snap = chkSnap.checked; markDirty(); });
    chkGuides.addEventListener('change', () => { p().grid.guides = chkGuides.checked; markDirty(); });

    // 网格间距（同时作为吸附步长），实时生效
    document.getElementById('gridSizeInput').addEventListener('change', e => {
      const v = Math.max(4, Math.min(200, e.target.value | 0 || 20));
      e.target.value = v;
      p().grid.size = v;
      markDirty();
      CanvasEd.drawOverlay();
    });

    document.getElementById('chkScenePanel').addEventListener('change', e => {
      document.getElementById('scenesPanel').classList.toggle('hidden', !e.target.checked);
    });
    document.getElementById('btnCloseScenesPanel').addEventListener('click', () => {
      document.getElementById('scenesPanel').classList.add('hidden');
      document.getElementById('chkScenePanel').checked = false;
    });
    document.getElementById('btnRefreshThumbs').addEventListener('click', () => {
      Panels.renderSceneThumbs();
      toast('缩略图已刷新');
    });
  },

  /** 把工具栏勾选状态同步为工程数据 */
  syncViewOptions() {
    const g = State.project.grid;
    document.getElementById('chkGrid').checked = !!g.show;
    document.getElementById('chkSnap').checked = !!g.snap;
    document.getElementById('chkGuides').checked = !!g.guides;
    document.getElementById('gridSizeInput').value = g.size | 0 || 20;
    document.getElementById('projectName').textContent = State.project.name;
  },

  /* ================= 打包（ZIP / APK） ================= */

  /* ---- 最小 ZIP 打包器（存储模式不压缩，零依赖） ---- */
  _crcTable: null,
  crc32(buf) {
    if (!this._crcTable) {
      this._crcTable = [];
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        this._crcTable[n] = c >>> 0;
      }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = this._crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  },

  /** files: [{name, text|bytes}] → ZIP Blob（文件名 UTF-8 标记，兼容各解压工具；支持文本与二进制） */
  buildZip(files) {
    const enc = new TextEncoder();
    const chunks = [], central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const u16 = v => [v & 255, (v >> 8) & 255];
    const u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    files.forEach(f => {
      const nameBuf = enc.encode(f.name);
      const data = f.bytes || enc.encode(f.text);
      const crc = this.crc32(data);
      const head = new Uint8Array([
        ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(dosTime), ...u16(dosDate), ...u32(crc), ...u32(data.length), ...u32(data.length),
        ...u16(nameBuf.length), ...u16(0),
      ]);
      chunks.push(head, nameBuf, data);
      central.push({ nameBuf, crc, size: data.length, offset });
      offset += head.length + nameBuf.length + data.length;
    });
    const cdStart = offset;
    central.forEach(c => {
      const rec = new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(dosTime), ...u16(dosDate), ...u32(c.crc), ...u32(c.size), ...u32(c.size),
        ...u16(c.nameBuf.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
        ...u32(0), ...u32(c.offset),
      ]);
      chunks.push(rec, c.nameBuf);
      offset += rec.length + c.nameBuf.length;
    });
    const eocd = new Uint8Array([
      ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
      ...u32(offset - cdStart), ...u32(cdStart), ...u16(0),
    ]);
    chunks.push(eocd);
    return new Blob(chunks, { type: 'application/zip' });
  },

  /** dataUrl 解码为二进制字节（供 ZIP 写入真实图片文件）；非 base64 dataUrl 返回 null */
  dataUrlToBytes(dataUrl) {
    const m = /^data:[^;,]*;base64,(.*)$/s.exec(String(dataUrl || ''));
    if (!m) return null;
    const bin = atob(m[1]);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf;
  },

  /** 工程副本资源外置：内嵌 dataUrl 抽成 assets/ 独立文件，副本改用相对路径 url 引用。
   *  返回 { project: 外置后的工程副本, files: [{name, bytes}] } */
  externalizeAssets() {
    const project = JSON.parse(JSON.stringify(State.project));
    const files = [];
    (project.assets || []).forEach(a => {
      const bytes = this.dataUrlToBytes(a.dataUrl);
      if (!bytes) return;
      const safe = String(a.name || 'asset').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
      const fname = 'assets/' + a.id + '_' + safe;
      files.push({ name: fname, bytes });
      a.url = fname;
      delete a.dataUrl;
    });
    return { project, files };
  },

  /** 工程副本行为脚本外置：script.code 落成 scripts/ 独立文件，副本记录 file 相对路径。
   *  直接修改传入的工程副本，返回 [{name, text}] 文件列表 */
  externalizeScripts(project) {
    const files = [];
    (project.scripts || []).forEach(s => {
      const safe = String(s.name || s.id).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
      const fname = 'scripts/' + s.id + '_' + safe + '.js';
      files.push({ name: fname, text: s.code || '' });
      s.file = fname;
    });
    return files;
  },

  /**
   * 构建游戏运行包 HTML：PIXI 渲染运行时（与 IDE 预览完全一致），内嵌样式 + 引擎层 + 预览运行时 + 工程数据。
   * opt.project    ：内嵌的工程数据（缺省用当前工程；传资源外置副本则产物体积大幅缩小）
   * opt.inlinePixi ：true 内联 pixi.min.js（单文件产物）；false 引用同目录 pixi.min.js（ZIP 产物）
   */
  async buildGameHtml(cfg, opt = {}) {
    const V = 'v=' + Date.now();
    // 内联脚本防提前闭合：源码里的字面 </script 转义（字符串/正则中语义等价）
    const safe = s => s.split('</script').join('<\\/script');
    const RUNTIME = [
      'js/widgets-data.js',        // WIDGET_DEMO 演示数据
      'js/richtext-markup.js',     // bbToMarkup / parseMarkup
      'js/pathfind.js',            // A* 寻路
      'js/render-kit.js',          // canvas 纹理/文本工具
      'js/pixi-render.js',         // PIXI 渲染引擎（IDE 舞台/预览共用）
      'js/preview.js',             // 运行生命周期
      'js/preview-interactions.js',// 按钮/页签/滑块等交互
      'js/preview-fx.js',          // 挂机演示/寻路特效
    ];
    const [css, pixiSrc, ...runtimeSrcs] = await Promise.all([
      fetch('css/style.css?' + V).then(r => r.text()),
      opt.inlinePixi ? fetch('vendor/pixi.min.js').then(r => r.text()) : Promise.resolve(''),
      ...RUNTIME.map(f => fetch(f + '?' + V).then(r => r.text())),
    ]);
    const project = JSON.parse(JSON.stringify(opt.project || State.project));
    project.name = cfg.name;
    // JSON 里可能出现 </script>，需断开避免提前闭合脚本标签
    const projectJSON = JSON.stringify(project).replace(/<\//g, '<\\/');
    const iconLink = cfg.iconUrl ? `<link rel="icon" href="${cfg.iconUrl}">` : '';
    const pixiTag = opt.inlinePixi
      ? `<script>\n${safe(pixiSrc)}\n<\/script>`
      : '<script src="pixi.min.js"><\/script>';
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
<title>${escapeHTML(cfg.name)}</title>
${iconLink}
<style>
${css}
/* ---- 运行包覆盖样式：手机竖版全屏，无标题栏无关闭钮 ---- */
body { overflow: hidden; }
#previewMask { background: #000; }
.preview-fab, #btnClosePreview { display: none !important; }
</style>
</head>
<body>
<div id="previewMask" class="mask hidden">
  <div class="preview-frame">
    <div id="previewStageWrap"><div id="previewStage"></div></div>
  </div>
</div>
<div id="toast" class="toast hidden"></div>
${pixiTag}
<script>
/* ---- 运行时最小环境（State 与工具函数） ---- */
const State = { project: ${projectJSON} };
function sceneByName(name) { return State.project.scenes.find(s => s.name === name) || null; }
function startScene() { return State.project.scenes.find(s => s.isStart) || State.project.scenes[0]; }
let __toastTimer = null;
function toast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(__toastTimer);
  __toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 1800);
}
<\/script>
${runtimeSrcs.map(src => `<script>\n${safe(src)}\n<\/script>`).join('\n')}
<script>
/* ---- 启动：全屏运行，禁止关闭；HTTP 托管时优先加载外置行为脚本（scripts/ 可改可换） ---- */
Preview.close = function () {};
async function loadExternalScripts() {
  if (location.protocol === 'file:') return; // file:// 无法 fetch 本地文件，直接用内嵌脚本副本
  await Promise.all((State.project.scripts || []).map(async s => {
    if (!s.file) return;
    try {
      const r = await fetch(s.file + '?t=' + Date.now());
      if (r.ok) s.code = await r.text();
    } catch (e) { /* 外置文件缺失时用内嵌副本 */ }
  }));
}
loadExternalScripts().then(() => {
  Preview.init();
  Preview.open(${JSON.stringify(cfg.startSceneId || '')} || undefined);
});
<\/script>
</body>
</html>`;
  },

  bindPack() {
    document.getElementById('btnPack').addEventListener('click', () => {
      const scenes = State.project.scenes;
      const imgs = (State.project.assets || []).filter(a => (a.dataUrl || '').startsWith('data:image'));
      const saved = State.project.build || {};
      const sceneOpts = scenes.map(s =>
        `<option value="${s.id}"${(saved.startSceneId ? saved.startSceneId === s.id : s.isStart) ? ' selected' : ''}>${escapeHTML(s.name)}${s.isStart ? ' ★' : ''}</option>`).join('');
      const iconOpts = '<option value="">默认（无图标）</option>' + imgs.map(a =>
        `<option value="${a.id}"${saved.icon === a.id ? ' selected' : ''}>${escapeHTML(a.name)}</option>`).join('');
      Dialog.open({
        title: '打包',
        okText: '开始打包',
        bodyHTML: `
          <div class="pp-row" style="align-items:flex-start"><label style="flex:0 0 70px;margin-top:10px">打包格式</label>
            <div class="pack-fmt" id="packFmt">
              <label class="pack-fmt-opt${(saved.format || 'zip') === 'zip' ? ' active' : ''}" data-fmt="zip"><input type="radio" name="packFmt" value="zip"${(saved.format || 'zip') === 'zip' ? ' checked' : ''}>
                <div class="pf-name">📦 ZIP 压缩包</div>
                <div class="pf-desc">运行包 + 独立资源目录 + 工程数据，体积小、资源可单独替换</div>
              </label>
              <label class="pack-fmt-opt${saved.format === 'apk' ? ' active' : ''}" data-fmt="apk"><input type="radio" name="packFmt" value="apk"${saved.format === 'apk' ? ' checked' : ''}>
                <div class="pf-name">🤖 APK 安装包</div>
                <div class="pf-desc">全内嵌单文件（演示版），双击即可运行</div>
              </label>
            </div></div>
          <div class="pp-row"><label style="flex:0 0 70px">应用名称</label><input type="text" id="apkName" value="${escapeHTML(saved.name || State.project.name)}"></div>
          <div class="pp-row" id="rowPkg"><label style="flex:0 0 70px">包名</label><input type="text" id="apkPkg" value="${escapeHTML(saved.pkg || 'com.demo.idlegame')}"></div>
          <div class="pp-row"><label style="flex:0 0 70px">版本号</label><input type="text" id="apkVer" value="${escapeHTML(saved.ver || '1.0.0')}"></div>
          <div class="pp-row"><label style="flex:0 0 70px">启动场景</label><select id="apkScene" class="tb-select" style="flex:1">${sceneOpts}</select></div>
          <div class="pp-row" id="rowIcon"><label style="flex:0 0 70px">应用图标</label><select id="apkIcon" class="tb-select" style="flex:1">${iconOpts}</select></div>
          <div class="dlg-divider"></div>
          <div class="pack-log" id="packLog">等待开始…</div>`,
        onOpen: () => {
          // 格式切换：高亮选中项，包名/图标仅 APK 需要
          const fmtBox = document.getElementById('packFmt');
          const applyFmt = fmt => {
            fmtBox.querySelectorAll('.pack-fmt-opt').forEach(o => o.classList.toggle('active', o.dataset.fmt === fmt));
            document.getElementById('rowPkg').classList.toggle('hidden', fmt !== 'apk');
            document.getElementById('rowIcon').classList.toggle('hidden', fmt !== 'apk');
          };
          fmtBox.addEventListener('change', () => applyFmt(fmtBox.querySelector('input:checked').value));
          applyFmt(fmtBox.querySelector('input:checked').value);
        },
        onOk: () => {
          const btn = document.getElementById('dlgOk');
          if (btn.disabled) return false;

          // ---- 配置校验 ----
          const fmt = document.querySelector('#packFmt input:checked').value;
          const name = document.getElementById('apkName').value.trim();
          const pkg = document.getElementById('apkPkg').value.trim();
          const ver = document.getElementById('apkVer').value.trim();
          if (!name) { toast('请填写应用名称'); return false; }
          if (fmt === 'apk' && !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(pkg)) { toast('包名格式不正确，示例：com.demo.idlegame'); return false; }
          if (!/^\d+(\.\d+){1,2}$/.test(ver)) { toast('版本号格式不正确，示例：1.0.0'); return false; }
          const startSceneId = document.getElementById('apkScene').value;
          const iconId = document.getElementById('apkIcon').value;

          // 记住本次打包配置
          State.project.build = { format: fmt, name, pkg, ver, startSceneId, icon: iconId };
          markDirty();

          btn.disabled = true;
          const log = document.getElementById('packLog');
          const steps = fmt === 'zip' ? [
            '校验工程配置…',
            '收集场景资源（' + scenes.length + ' 个场景）…',
            '抽取图片资源为独立文件…',
            '导出行为脚本…',
            '生成 PIXI 运行时 game.html…',
            '写入工程数据 project.json…',
            '压缩打包 ZIP…',
          ] : [
            '校验工程配置…',
            '收集场景资源（' + scenes.length + ' 个场景）…',
            '生成 PIXI 运行时代码…',
            '编译资源包…',
            '构建 Android 工程…',
            '打包安装包…',
            '签名与对齐…',
          ];
          log.textContent = '';
          let i = 0;
          let blob = null;
          let manifest = [];        // 产物明细 [{name, size}]
          let playHtml = null;      // 全内嵌试玩版 html（惰性生成缓存）
          const outName = fmt === 'zip' ? name + '-v' + ver + '.zip' : name + '-v' + ver + '.apk.html';
          const cfg = { name, pkg, ver, startSceneId, iconUrl: iconId ? (imgs.find(a => a.id === iconId) || {}).dataUrl : '' };

          const download = () => {
            if (!blob) return;
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = outName;
            a.click();
            URL.revokeObjectURL(a.href);
          };

          // 立即试玩：全内嵌版产物新标签页打开（blob 页面无相对路径，必须内嵌资源与 PIXI）
          const play = () => {
            const open = html => {
              const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
              window.open(url, '_blank');
              setTimeout(() => URL.revokeObjectURL(url), 30000);
            };
            if (playHtml) { open(playHtml); return; }
            this.buildGameHtml(cfg, { inlinePixi: true })
              .then(html => { playHtml = html; open(html); })
              .catch(err => toast('试玩生成失败：' + err.message));
          };

          const fmtSize = n => n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB';

          const finish = () => {
            log.textContent += '✅ 打包完成！' + (fmt === 'zip' ? '压缩包' : '安装包') + '大小 ' + fmtSize(blob.size) + '\n';
            if (manifest.length) {
              log.textContent += '── 产物明细 ──\n';
              manifest.forEach(f => { log.textContent += '  ' + f.name + '  ' + fmtSize(f.size) + '\n'; });
            }
            log.textContent += fmt === 'zip'
              ? '（解压后双击 game.html 运行；assets/ 图片可直接替换，scripts/ 行为脚本经 HTTP 托管可改即生效，project.json 可导回 IDE 继续编辑）\n'
              : '（演示版产物为全内嵌单文件，双击即可运行游戏）\n';
            const mkLink = (text, fn) => {
              const link = document.createElement('a');
              link.href = 'javascript:void(0)';
              link.textContent = text;
              link.style.cssText = 'color:#6ea8ff;margin-right:14px';
              link.addEventListener('click', fn);
              log.appendChild(link);
            };
            mkLink('▶ 立即试玩', play);
            mkLink('↓ 重新下载' + (fmt === 'zip' ? '压缩包' : '安装包'), download);
            log.scrollTop = log.scrollHeight;
            download();
            btn.disabled = false;
            btn.textContent = '重新打包';
            toast('打包完成，' + (fmt === 'zip' ? '压缩包' : '安装包') + '已下载');
          };

          const build = async () => {
            if (fmt === 'zip') {
              // 资源外置：图片抽成 assets/ 独立文件，行为脚本导出 scripts/，game.html 只嵌轻量工程数据
              const ext = this.externalizeAssets();
              const scriptFiles = this.externalizeScripts(ext.project);
              const [html, pixiSrc] = await Promise.all([
                this.buildGameHtml(cfg, { project: ext.project }),
                fetch('vendor/pixi.min.js').then(r => r.text()),
              ]);
              const projJSON = JSON.stringify(State.project, null, 2);   // 保留内嵌资源，供导回 IDE
              const readme = name + ' v' + ver + '\n\n'
                + '【目录说明】\n'
                + 'game.html    —— 游戏运行包（PIXI 渲染），双击即可在浏览器运行\n'
                + 'pixi.min.js  —— 渲染引擎，需与 game.html 同目录\n'
                + 'assets/      —— 图片资源，同名替换即可换图（无需重新打包）\n'
                + 'scripts/     —— 行为脚本源码；经 HTTP 服务器托管运行时修改即生效（file:// 双击运行用内嵌副本）\n'
                + 'project.json —— 工程数据，可在 IDE「工程管理 → 导入」恢复编辑\n\n'
                + '打包时间：' + new Date().toLocaleString() + '\n';
              const files = [
                { name: 'game.html', text: html },
                { name: 'pixi.min.js', text: pixiSrc },
                ...ext.files,
                ...scriptFiles,
                { name: 'project.json', text: projJSON },
                { name: 'README.txt', text: readme },
              ];
              blob = this.buildZip(files);
              const enc = new TextEncoder();
              manifest = files.map(f => ({ name: f.name, size: f.bytes ? f.bytes.length : enc.encode(f.text).length }));
            } else {
              // APK（演示）：全内嵌单文件，PIXI 与资源一并内联
              const html = await this.buildGameHtml(cfg, { inlinePixi: true });
              playHtml = html;                       // 试玩直接复用
              blob = new Blob([html], { type: 'text/html' });
              manifest = [];
            }
            finish();
          };

          const tick = () => {
            if (i >= steps.length) {
              build().catch(err => {
                log.textContent += '❌ 打包失败：' + err.message + '\n';
                btn.disabled = false;
              });
              return;
            }
            const msg = steps[i++];
            log.textContent += msg + '\n';
            log.scrollTop = log.scrollHeight;
            setTimeout(tick, 350 + Math.random() * 400);
          };
          tick();
          return false; // 不关闭弹窗
        },
      });
    });
  },

  /* ================= 左侧图标栏 ================= */
  bindRail() {
    // 已实现的功能模块
    const railActions = {
      agent: () => {
        // 工具页打开时先回到主界面，面板已开则保持，未开则打开
        const toolOpen = !document.getElementById('toolWorkspace').classList.contains('hidden');
        if (typeof closeTool === 'function') closeTool();
        if (toolOpen) { if (!AiAgent.isOpen()) AiAgent.open(); }
        else AiAgent.toggle();
      },
      code: () => openTool('script_manager.html', '行为脚本管理'),
      vars: () => openTool('var_manager.html', '全局变量管理'),
      frames: () => openTool('ani_editor.html', '序列帧切割工具'),
      anim: () => openTool('anim_tween.html', '节点补间动画编辑器'),
      db: () => openTool('db_manager.html', '数据库'),
      map: () => openTool('tilemap_editor.html', '瓦片地图绘制'),
      skill: () => openTool('skill_manager.html', '技能管理'),
      battle: () => openTool('battle_manager.html', '战斗规则'),
      task: () => openTool('task_manager.html', '任务链编辑'),
      phone: () => openTool('phone_preview.html', '真机扫码预览'),
      aigen: () => openTool('ani_maker.html', 'AI 生图工具'),
    };
    // 未实现模块的占位说明（全部模块已落地，暂无占位）
    const railInfo = {};
    document.querySelectorAll('.rail-item').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.rail-item').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const act = railActions[btn.dataset.tool];
        if (act) { act(); return; }
        const info = railInfo[btn.dataset.tool];
        if (!info) return; // 既无跳转动作也无占位说明：忽略，避免报错
        Dialog.open({
          title: info[0],
          hideCancel: true,
          okText: '知道了',
          bodyHTML: `<div class="dlg-text">${info[1]}<br><br>本 IDE 演示版聚焦「场景可视化编辑」核心链路：组件拖拽、层级、属性、多场景、预览与打包。</div>`,
        });
      });
    });
  },
};
