/* =====================================================
 * state.js —— 全局状态、自动保存、撤销/重做、通用 UI 工具
 * ===================================================== */

const STORAGE_KEY = 'idle-game-ide-project-v1';
const SAVED_AT_KEY = 'idle-game-ide-project-saved-at';   // 本地副本最后保存时间，用于启动时判断本地/磁盘谁更新
// 首次进入（localStorage 里没有工程）时自动生成的示例工程，其 id 记在这里。
// 这个 id 的工程不落盘到 projects/<id>/——用户还没碰过它，落盘只会在磁盘上堆出
// 从没创建过的空工程目录（每换一个浏览器 profile 就多一个）。
// 标记存在独立的 key 里而不是工程对象上：否则它会跟着导出进 project.json、
// 游戏包和 ZIP 产物，而且撤销/重做快照会把它带回来。
const AUTO_ID_KEY = 'idle-game-ide-auto-id';

const State = {
  project: null,
  selectedIds: [],          // 选中节点 id 列表
  clipboard: null,          // 复制的节点数据
  zoom: 1,
  panX: 0, panY: 0,
  viewportMode: 'fit',      // fit | 100 | design
  undoStack: [],
  redoStack: [],
  saveTimer: null,
  dirty: false,
};

/* ---------------- 工程读写 ---------------- */
function loadProject() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.scenes && p.scenes.length) {
        const hadId = !!p.id;
        State.project = migrateProject(p);
        if (!hadId) saveProjectNow();   // 持久化新分配的工程 id，避免每次加载都生成新 id（否则工程库会重复累积）
        return;
      }
    }
  } catch (e) { console.warn('读取工程失败，使用默认工程', e); }
  State.project = defaultProject();
  // 记下这个 id：它是自动生成的示例工程，用户没动过之前不落盘
  try { localStorage.setItem(AUTO_ID_KEY, State.project.id); } catch (e) { /* 隐私模式忽略 */ }
  saveProjectNow();
}

/** 当前工程是否是「自动生成且用户尚未改动」的示例工程 */
function isAutoCreatedProject() {
  if (!State.project) return false;
  try {
    return localStorage.getItem(AUTO_ID_KEY) === State.project.id;
  } catch (e) { return false; }
}

/** 用户碰过当前工程了：撤销「自动生成」标记，此后正常落盘 */
function clearAutoCreated() {
  try {
    if (localStorage.getItem(AUTO_ID_KEY) === (State.project && State.project.id)) {
      localStorage.removeItem(AUTO_ID_KEY);
    }
  } catch (e) { /* 隐私模式忽略 */ }
}

/** 旧工程数据迁移（本地读取 / JSON 导入共用） */
function migrateProject(p) {
  // 工程稳定 id（多工程管理依赖它，旧工程补齐）
  if (!p.id) p.id = 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  // 「节点 group」已合并为「容器 container」
  const fix = n => { if (n && n.type === 'group') n.type = 'container'; };
  (p.scenes || []).forEach(s => {
    (s.nodes || []).forEach(fix);
    // 「单机战斗 solocombat」组件已移除，旧工程里的节点一并清理
    if (s.nodes) s.nodes = s.nodes.filter(n => n.type !== 'solocombat');
    // 「彩色标签 tag」已改为富文本 richtext，旧节点就地转换
    (s.nodes || []).forEach(n => {
      if (n.type === 'tag') {
        n.type = 'richtext';
        n.props = { text: (n.props && n.props.text) || '', color: (n.props && n.props.color) || '#ffffff', size: (n.props && n.props.size) || 14, lineGap: 4 };
      }
    });
    // 聊天框默认值升级（370×180/字号14/不透明度0.8）：仍为旧默认值的节点同步，showInput 属性已废弃
    (s.nodes || []).forEach(n => {
      if (n.type !== 'chatbox') return;
      if (n.w === 300 && n.h === 150) { n.w = 370; n.h = 180; }
      if (n.props) {
        if (n.props.opacity === 0.55 || n.props.opacity === 0.28) n.props.opacity = 0.8;
        if (n.props.size === 12) n.props.size = 14;
        if (n.props.tabs === '综合,世界,队伍,行会') n.props.tabs = '综合,世界,队伍,公会';
        delete n.props.showInput;
      }
    });
    // 换装角色新增属性补齐（图片资源/图片配置/缩放/水平翻转/战斗标记/行为脚本），name 属性已废弃
    (s.nodes || []).forEach(n => {
      if (n.type !== 'player' || !n.props) return;
      const d = { src: '', cols: 4, rows: 1, frames: 4, fps: 8, autoplay: true, scale: 1, flipX: false, faction: 'neutral', script: '' };
      for (const k in d) if (n.props[k] === undefined) n.props[k] = d[k];
      delete n.props.name;
    });
    // 容器新增战斗标记属性补齐
    (s.nodes || []).forEach(n => {
      if ((n.type === 'container' || n.type === 'group') && n.props && n.props.faction === undefined) n.props.faction = 'neutral';
    });
    // 头像栏经验条字段 hp 更名为 exp
    (s.nodes || []).forEach(n => {
      if (n.type !== 'avatar' || !n.props) return;
      if (n.props.exp === undefined && n.props.hp !== undefined) n.props.exp = n.props.hp;
      if (n.props.exp === undefined) n.props.exp = 70;
      delete n.props.hp;
    });
    // 预制体节点新增战斗标记/行为脚本属性补齐
    (s.nodes || []).forEach(n => {
      if (n.type !== 'prefab' || !n.props) return;
      if (n.props.faction === undefined) n.props.faction = 'neutral';
      if (n.props.script === undefined) n.props.script = '';
    });
    // 清理失效的父容器引用（父节点不存在或非容器）
    const byId = new Map((s.nodes || []).map(n => [n.id, n]));
    (s.nodes || []).forEach(n => {
      if (n.parent && (!byId.has(n.parent) || byId.get(n.parent).type !== 'container')) delete n.parent;
    });
  });
  (p.prefabs || []).forEach(pf => { fix(pf.node); (pf.children || []).forEach(fix); });
  if (p.prefabs) p.prefabs = p.prefabs.filter(pf => !pf.node || pf.node.type !== 'solocombat');
  // 清理旧版遗留的关联字段（prefabId 已废弃）与编辑中临时标记（__pfEdit）；悬空的 prefab 节点引用交由渲染层占位处理
  p.scenes.forEach(s => (s.nodes || []).forEach(n => { delete n.prefabId; delete n.__pfEdit; }));
  return p;
}

function saveProjectNow() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(State.project));
    localStorage.setItem(SAVED_AT_KEY, String(Date.now()));
    State.dirty = false;
  } catch (e) {
    // 保存失败常驻提示（localStorage 超限最常见），只弹 toast 容易被错过
    const quota = e.name === 'QuotaExceededError' || /quota/i.test(e.message);
    const sizeMB = (JSON.stringify(State.project).length / 1048576).toFixed(1);
    const msg = quota
      ? '保存失败：本地存储超限（工程约' + sizeMB + 'MB，上限约5MB）'
      : '保存失败：' + e.message;
    setSaveHint('❌ ' + msg);
    toast(msg + (quota ? '。请删除过大的图片资源，或用「工程管理→导出」备份' : ''), 6000);
    return;
  }
  // localStorage 只服务于编辑器自身（刷新恢复、工具页联动）；手机预览与导出成品
  // 读的是磁盘上的 projects/<id>/project.json，所以必须同步落盘，否则预览页
  // 永远停在上一版画面。磁盘写走短防抖 + 在途合并，见 Projects.saveCurrentSoon。
  if (typeof Projects !== 'undefined' && Projects.saveCurrentSoon) {
    Projects.saveCurrentSoon().then(ok => {
      if (ok) setSaveHint('已保存 · 改动已写入工程文件', true);
      else if (isAutoCreatedProject()) setSaveHint('已存本地 · 示例工程尚未落盘');
      else setSaveHint('已存本地 · 未写入工程目录（静态服务下正常）');
    });
  }
}

/** 在状态栏右侧提示保存结果（主界面只有 #sbHint，没有独立的保存状态元素）
 *  成功类提示 2.4s 后自动恢复默认操作提示，失败/进行中则常驻。 */
function setSaveHint(msg, transient) {
  if (typeof Statusbar === 'undefined' || !Statusbar.setHint) return;
  Statusbar.setHint(msg);
  clearTimeout(setSaveHint._t);
  if (transient) setSaveHint._t = setTimeout(() => Statusbar.setHint(), 2400);
}

/** 标记有改动，立即保存（localStorage + 磁盘工程文件） */
function markDirty() {
  State.dirty = true;
  // 用户真正碰过这个工程了，此后才会落到 projects/<id>/
  clearAutoCreated();
  setSaveHint('保存中…');
  // 不做防抖：组件属性改动要立刻反映到手机预览。落盘的请求合并交给
  // Projects.saveCurrentSoon()（150ms 合并 + 在途合并，同一时刻只有一个 PUT）。
  clearTimeout(State.saveTimer);
  saveProjectNow();
}

/* ---------------- 撤销 / 重做 ---------------- */
function pushUndo() {
  State.undoStack.push(JSON.stringify(State.project));
  if (State.undoStack.length > 60) State.undoStack.shift();
  State.redoStack.length = 0;
}

function undo() {
  if (!State.undoStack.length) { toast('没有可撤销的操作'); return; }
  State.redoStack.push(JSON.stringify(State.project));
  State.project = JSON.parse(State.undoStack.pop());
  State.selectedIds = [];
  markDirty();
  App.refreshAll();
  toast('已撤销');
}

function redo() {
  if (!State.redoStack.length) { toast('没有可重做的操作'); return; }
  State.undoStack.push(JSON.stringify(State.project));
  State.project = JSON.parse(State.redoStack.pop());
  State.selectedIds = [];
  markDirty();
  App.refreshAll();
  toast('已重做');
}

/* ---------------- 便捷访问 ---------------- */
function curScene() {
  const p = State.project;
  return p.scenes.find(s => s.id === p.currentSceneId) || p.scenes[0];
}
function findNode(id) {
  return curScene().nodes.find(n => n.id === id) || null;
}
function findPrefab(id) {
  return (State.project.prefabs || []).find(p => p.id === id) || null;
}
function selectedNodes() {
  return State.selectedIds.map(findNode).filter(Boolean);
}
function sceneByName(name) {
  return State.project.scenes.find(s => s.name === name) || null;
}
function startScene() {
  return State.project.scenes.find(s => s.isStart) || State.project.scenes[0];
}

/* ---------------- 容器父子层级（节点顶层 parent 字段存父容器 id，根级为 undefined） ---------------- */
/** 直接子节点 */
function childNodesOf(id, scene) {
  return (scene || curScene()).nodes.filter(n => n.parent === id);
}
/** 全部后代 id（递归防环） */
function descendantIdsOf(id, scene) {
  const s = scene || curScene(), out = [], seen = new Set();
  (function walk(pid) {
    s.nodes.forEach(n => {
      if (n.parent === pid && !seen.has(n.id)) { seen.add(n.id); out.push(n.id); walk(n.id); }
    });
  })(id);
  return out;
}
/** 节点在层级树中的深度（根级=0） */
function nodeDepth(n) {
  let d = 0, cur = n;
  while (cur && cur.parent && d < 99) { cur = findNode(cur.parent); d++; }
  return d;
}
/** 把 node 挂到 targetId 下是否会形成循环 */
function wouldCycle(nodeId, targetId) {
  if (!targetId) return false;
  if (nodeId === targetId) return true;
  return descendantIdsOf(nodeId).includes(targetId);
}

/** 生成不重复的节点名，如 button1、button2 */
function nextNodeName(type) {
  // 部分组件使用自定义默认名前缀
  const NAME_BASE = { player: 'roler', avatar: 'avatarbar', currency: 'currencybar' };
  const base = NAME_BASE[type] || type;
  const names = new Set(curScene().nodes.map(n => n.name));
  let i = 1;
  while (names.has(base + i)) i++;
  return base + i;
}

/** 生成不重复的场景名 */
function nextSceneName(base) {
  const names = new Set(State.project.scenes.map(s => s.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(base + i)) i++;
  return base + i;
}

/* ---------------- Toast ---------------- */
let __toastTimer = null;
function toast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(__toastTimer);
  __toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 1800);
}

/* ---------------- 通用弹窗 ----------------
 * openDialog({ title, bodyHTML, okText, hideOk, hideCancel, onOk, onOpen })
 * onOk 返回 false 可阻止关闭
 */
const Dialog = {
  _onOk: null,
  open(opt) {
    document.getElementById('dlgTitle').textContent = opt.title || '提示';
    document.getElementById('dlgBody').innerHTML = opt.bodyHTML || '';
    document.querySelector('#dialogMask .dialog').classList.toggle('wide', !!opt.wide);
    const ok = document.getElementById('dlgOk');
    const cancel = document.getElementById('dlgCancel');
    ok.textContent = opt.okText || '确定';
    ok.style.display = opt.hideOk ? 'none' : '';
    cancel.style.display = opt.hideCancel ? 'none' : '';
    cancel.textContent = opt.cancelText || '取消';
    this._onOk = opt.onOk || null;
    document.getElementById('dialogMask').classList.remove('hidden');
    if (opt.onOpen) opt.onOpen();
    const firstInput = document.querySelector('#dlgBody input[type=text]');
    if (firstInput) { firstInput.focus(); firstInput.select(); }
  },
  close() {
    document.getElementById('dialogMask').classList.add('hidden');
    this._onOk = null;
  },
};

/* ---------------- 右键菜单 ---------------- */
const CtxMenu = {
  open(x, y, items) {
    const el = document.getElementById('ctxMenu');
    el.innerHTML = '';
    items.forEach(it => {
      if (it === '-') {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        el.appendChild(sep);
        return;
      }
      const div = document.createElement('div');
      div.className = 'ctx-item' + (it.danger ? ' danger' : '');
      div.innerHTML = `<span>${it.label}</span>${it.kbd ? `<span class="kbd">${it.kbd}</span>` : ''}`;
      div.addEventListener('click', () => { this.close(); it.action && it.action(); });
      el.appendChild(div);
    });
    el.classList.remove('hidden');
    // 防止超出屏幕
    const r = el.getBoundingClientRect();
    el.style.left = Math.min(x, window.innerWidth - r.width - 6) + 'px';
    el.style.top = Math.min(y, window.innerHeight - r.height - 6) + 'px';
  },
  close() { document.getElementById('ctxMenu').classList.add('hidden'); },
};
