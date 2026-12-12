/* =====================================================
 * server.js —— 本地开发服务器（零依赖，Node 内置模块）
 *  - 静态文件服务：托管 index.html / js / css 等
 *  - 工程落盘 API：projects/<工程ID>/ 目录管理
 *      PUT/POST  /api/projects/:id  保存工程（首次自动生成脚手架资源）
 *      GET       /api/projects/:id  读取工程数据
 *      DELETE    /api/projects/:id  删除整个工程目录
 *  - 工程目录结构（首次创建时生成，缺失时保存会自动补齐）：
 *      index.html    游戏运行入口（加载 project.json，保存后刷新即最新）
 *      project.json  工程数据（每次保存刷新）
 *      assets/       美术资源目录
 *      scripts/      行为脚本（内置脚本副本，可自行修改扩展）
 *      README.txt    目录说明
 *  - 启动：node server.js （PORT 环境变量可改端口，默认 8123）
 * ===================================================== */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = __dirname;
const PROJECTS_DIR = path.join(ROOT, 'projects');
const BUILTIN_SCRIPTS_DIR = path.join(ROOT, 'scripts');
const PORT = +process.env.PORT || 8123;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** 工程ID白名单校验（防路径穿越） */
function safeId(id) {
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

/** 取本机局域网 IPv4（供真机扫码预览拼 URL），无外网地址时回退 127.0.0.1 */
function lanIPv4() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      const v4 = String(info.family) === 'IPv4' || info.family === 4;
      if (v4 && !info.internal) return info.address;
    }
  }
  return '127.0.0.1';
}

/** 游戏运行入口：引用 IDE 运行时（相对路径），启动时动态加载 project.json */
function gameIndexHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
<title>加载中…</title>
<link rel="stylesheet" href="../../css/style.css">
<style>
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
<script>
/* ---- 运行时最小环境（State 与工具函数） ---- */
const State = { project: null };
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
</script>
<script src="../../js/widgets-data.js"></script>
<script src="../../js/richtext-markup.js"></script>
<script src="../../js/render.js"></script>
<script src="../../js/preview-dom.js"></script>
<script>
/* ---- 启动：拉取最新工程数据，全屏运行 ---- */
fetch('project.json?t=' + Date.now())
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(rec => {
    State.project = rec.data || rec;
    document.title = State.project.name || '未命名工程';
    Preview.close = function () {};
    Preview.init();
    Preview.open();
  })
  .catch(e => { document.title = '加载失败'; toast('工程数据加载失败：' + e.message, 5000); });
</script>
</body>
</html>`;
}

/** 工程目录脚手架（幂等：用户文件只补齐不覆盖；index.html 为 IDE 托管产物，每次刷新保持与运行时同步） */
function scaffold(dir, id, projName) {
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  // 内置行为脚本副本，作为工程自有脚本的起点（已存在的不覆盖，保护用户修改）
  if (fs.existsSync(BUILTIN_SCRIPTS_DIR)) {
    fs.readdirSync(BUILTIN_SCRIPTS_DIR)
      .filter(f => f.endsWith('.js'))
      .forEach(f => {
        const dest = path.join(scriptsDir, f);
        if (!fs.existsSync(dest)) fs.copyFileSync(path.join(BUILTIN_SCRIPTS_DIR, f), dest);
      });
  }
  const indexFile = path.join(dir, 'index.html');
  // IDE 托管、勿手改：始终刷新，确保旧版入口（带标题栏/引用工程内过期副本）自动升级到全屏新格式
  const indexHtml = gameIndexHtml();
  if (!fs.existsSync(indexFile) || fs.readFileSync(indexFile, 'utf8') !== indexHtml) {
    fs.writeFileSync(indexFile, indexHtml, 'utf8');
  }
  const readmeFile = path.join(dir, 'README.txt');
  if (!fs.existsSync(readmeFile)) {
    const readme = (projName || '未命名工程') + '（' + id + '）\n\n'
      + '【目录说明】\n'
      + 'index.html   —— 游戏运行入口，通过服务器访问 /projects/' + id + '/index.html 运行\n'
      + 'project.json —— 工程数据，IDE 每次保存自动刷新，可导回 IDE 恢复编辑\n'
      + 'assets/      —— 美术资源目录（图片、图标等）\n'
      + 'scripts/     —— 行为脚本（内置脚本副本，可修改扩展）\n\n'
      + '创建时间：' + new Date().toLocaleString() + '\n';
    fs.writeFileSync(readmeFile, readme, 'utf8');
  }
}

/* ---------------- 工程落盘 API ---------------- */
function handleApi(req, res, pathname) {
  const m = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (!m) return sendJSON(res, 404, { error: 'not found' });
  const id = safeId(decodeURIComponent(m[1]));
  if (!id) return sendJSON(res, 400, { error: 'invalid project id' });
  const dir = path.join(PROJECTS_DIR, id);
  const file = path.join(dir, 'project.json');

  if (req.method === 'PUT' || req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) req.destroy(); // 50MB 上限
    });
    req.on('end', () => {
      try {
        const data = JSON.parse(body); // 校验必须是合法 JSON
        const first = !fs.existsSync(dir);
        fs.mkdirSync(dir, { recursive: true });
        scaffold(dir, id, data && data.name); // 幂等：首次全量生成，已存在则只补齐缺失文件
        fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
        sendJSON(res, 200, { ok: true, created: first, path: 'projects/' + id + '/' });
      } catch (e) {
        sendJSON(res, 400, { error: 'invalid json: ' + e.message });
      }
    });
    return;
  }

  if (req.method === 'GET') {
    if (!fs.existsSync(file)) return sendJSON(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    fs.createReadStream(file).pipe(res);
    return;
  }

  if (req.method === 'DELETE') {
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      sendJSON(res, 200, { ok: true });
    } catch (e) {
      sendJSON(res, 500, { error: e.message });
    }
    return;
  }

  sendJSON(res, 405, { error: 'method not allowed' });
}

/* ---------------- 静态文件服务 ---------------- */
function handleStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) { // 防路径穿越
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

/* ---------------- AI 生图代理（aniEditor/ 页面使用，规避浏览器跨域限制） ----------------
 *   POST /api/test     -> GET  {baseUrl}/models（校验地址与 Key）
 *   POST /api/generate -> POST {baseUrl}/images/generations（OpenAI 兼容生图）
 *   上游若返回图片 URL，会在服务端下载并转为 b64_json，避免画布跨域污染 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/** 向上游发起请求，返回 { status, text } */
function forward(method, urlStr, headers, bodyStr, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('接口地址无效：' + urlStr)); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('上游请求超时')); });
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

/** 下载二进制资源（用于把上游返回的图片 URL 转成 base64） */
function fetchBinary(urlStr, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('图片地址无效')); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchBinary(res.headers.location, timeoutMs).then(resolve, reject);
      }
      if (res.statusCode !== 200) return reject(new Error('图片下载失败：HTTP ' + res.statusCode));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('图片下载超时')); });
  });
}

function trimBase(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}

async function handleAiTest(req, res) {
  const body = JSON.parse(await readBody(req) || '{}');
  if (!body.baseUrl || !body.apiKey) return sendJSON(res, 200, { status: 0, error: '缺少接口地址或 API Key' });
  try {
    const r = await forward('GET', trimBase(body.baseUrl) + '/models',
      { Authorization: 'Bearer ' + body.apiKey }, null, 10000);
    sendJSON(res, 200, { status: r.status });
  } catch (e) {
    sendJSON(res, 200, { status: 0, error: e.message });
  }
}

async function handleAiGenerate(req, res) {
  const body = JSON.parse(await readBody(req) || '{}');
  if (!body.baseUrl || !body.apiKey || !body.model) {
    return sendJSON(res, 400, { error: '缺少接口地址、API Key 或模型名' });
  }
  const payload = { model: body.model, prompt: String(body.prompt || '') };
  const n = parseInt(body.n, 10);
  if (n > 1) payload.n = n;
  if (body.size) payload.size = body.size;

  let upstream;
  try {
    upstream = await forward('POST', trimBase(body.baseUrl) + '/images/generations', {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + body.apiKey,
    }, JSON.stringify(payload), 120000);
  } catch (e) {
    return sendJSON(res, 502, { error: '上游请求失败：' + e.message });
  }

  let data;
  try { data = JSON.parse(upstream.text); }
  catch (e) { return sendJSON(res, 502, { error: '上游返回非 JSON（HTTP ' + upstream.status + '）' }); }

  if (upstream.status < 200 || upstream.status >= 300) {
    const msg = (data.error && (data.error.message || data.error)) || upstream.text.slice(0, 200);
    return sendJSON(res, upstream.status, { error: String(msg) });
  }

  // 统一输出为 b64_json：URL 图片在服务端下载转码，避免前端画布跨域污染
  const items = Array.isArray(data.data) ? data.data : [];
  const out = [];
  for (const item of items) {
    if (item.b64_json) {
      out.push({ b64_json: item.b64_json });
    } else if (item.url) {
      try {
        const buf = await fetchBinary(item.url, 60000);
        out.push({ b64_json: buf.toString('base64') });
      } catch (e) {
        console.warn('[generate] 图片下载失败：', e.message);
      }
    }
  }
  if (!out.length) return sendJSON(res, 502, { error: 'API 未返回可用图片' });
  sendJSON(res, 200, { data: out });
}

/** 二维码生成（服务端用 qrcode 库输出 PNG dataURL，供真机扫码预览页直接显示） */
function handleQr(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const text = u.searchParams.get('text') || '';
  if (!text) return sendJSON(res, 400, { error: '缺少 text 参数' });
  let QRCode;
  try { QRCode = require('qrcode'); }
  catch (e) { return sendJSON(res, 500, { error: '服务端未安装 qrcode 依赖，请执行 npm install qrcode' }); }
  const size = Math.min(800, Math.max(120, parseInt(u.searchParams.get('size'), 10) || 320));
  QRCode.toDataURL(text, { margin: 1, width: size, errorCorrectionLevel: 'M' })
    .then(dataUrl => sendJSON(res, 200, { dataUrl }))
    .catch(e => sendJSON(res, 500, { error: e.message }));
}

http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'POST' && pathname === '/api/test') {
    return handleAiTest(req, res).catch(e => sendJSON(res, 500, { error: e.message }));
  }
  if (req.method === 'POST' && pathname === '/api/generate') {
    return handleAiGenerate(req, res).catch(e => sendJSON(res, 500, { error: e.message }));
  }
  if (req.method === 'GET' && pathname === '/api/lanip') {
    return sendJSON(res, 200, { ip: lanIPv4(), port: PORT });
  }
  if (req.method === 'GET' && pathname === '/api/qr') {
    return handleQr(req, res);
  }
  if (pathname.startsWith('/api/')) return handleApi(req, res, pathname);
  handleStatic(req, res, pathname);
}).listen(PORT, () => {
  console.log('IDE 服务器已启动: http://127.0.0.1:' + PORT + '/index.html');
  console.log('工程落盘目录: ' + PROJECTS_DIR);
});
