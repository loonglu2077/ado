/* =====================================================
 * data.js —— 组件注册表 & 默认工程数据
 * ===================================================== */

/** 组件注册表：type -> 定义 */
const WIDGET_DEFS = {
  /* ---------- 基础 ---------- */
  container:  { label: '容器',   en: 'Container',   cat: 'base', w: 200, h: 150, props: { faction: 'neutral', script: '' } },
  rect:       { label: '矩形',   en: 'Rect',        cat: 'base', w: 120, h: 80,  props: { fill: '#3a4568', radius: 0, opacity: 1 } },
  grid:       { label: '网格',   en: 'Grid',        cat: 'base', w: 200, h: 200, props: { cell: 20, color: '#4a5578', thick: 1, opacity: 0.6, fill: '' } },
  label:      { label: '标签',   en: 'Label',       cat: 'base', w: 120, h: 26,  props: { text: '文本', color: '#ffffff', size: 14, bold: false, align: 'left', shadow: true } },
  marquee:    { label: '跑马灯', en: 'Marquee',     cat: 'base', w: 200, h: 26,  props: { text: '跑马灯公告文字', color: '#ffd76a', size: 14, bold: false, speed: 60, dir: 'left' } },
  richtext:   { label: '富文本', en: 'RichText',    cat: 'base', w: 220, h: 60,  props: { text: '富文本<color=#ffd76a>彩色</color><b>加粗</b><i>斜体</i><size=18>大字</size>', color: '#ffffff', size: 14, lineGap: 4 } },
  image:      { label: '图片',   en: 'Image',       cat: 'base', w: 120, h: 120, props: { src: '', fit: 'contain', flipX: false } },
  nineslice:  { label: '九宫格', en: 'NineSlice',   cat: 'base', w: 160, h: 120, props: { src: '', border: 2 } },
  sprite:     { label: '动画',   en: 'Sprite',      cat: 'base', w: 120, h: 120, props: { src: '', cols: 4, rows: 1, frames: 4, fps: 8, autoplay: true, scale: 1, flipX: false, faction: 'neutral', script: '' } },
  spritesheet:{ label: '雪碧图', en: 'SpriteSheet', cat: 'base', w: 120, h: 120, props: { src: '', cols: 4, rows: 1, frames: 4, frame: 0, autoplay: true, fps: 8, fit: 'contain', scale: 1, flipX: false } },
  particle:   { label: '粒子',   en: 'Particle',    cat: 'base', w: 200, h: 200, props: { src: '', mode: 'fountain', trigger: 'loop', angle: 270, spread: 45, count: 30, size: 6, speed: 1, color: '#ffd76a' } },
  particletrail: { label: '粒子拖尾', en: 'ParticleTrail', cat: 'base', w: 120, h: 120, props: { src: '', color: '#ffd76a', size: 8, life: .45, spacing: 6, count: 80 } },
  button:     { label: '按钮',   en: 'Button',      cat: 'base', w: 96,  h: 32, props: { text: '按钮', color: '#ffffff', bg: '#2e6bd6', size: 14, action: 'none', gotoScene: '', toastText: '', script: '' } },

  /* ---------- 控件 ---------- */
  panel:      { label: '面板',   en: 'Panel',       cat: 'control', w: 240, h: 180, props: { opacity: .85 } },
  list:       { label: '列表框', en: 'List',        cat: 'control', w: 200, h: 160, props: { rows: 5 } },
  hlist:      { label: '横向列表', en: 'HList',      cat: 'control', w: 322, h: 214, props: { count: 8, cellW: 100, cellH: 200, gap: 6 } },

  progressbar:{ label: '进度条', en: 'ProgressBar', cat: 'control', w: 160, h: 8,  props: { value: 60, color: '#2ecc40' } },
  tabs:       { label: '页签',   en: 'Tabs',        cat: 'control', w: 240, h: 34, props: { items: '页签1,页签2,页签3', active: 0, tabLinks: {} } },
  input:      { label: '输入框', en: 'Input',       cat: 'control', w: 180, h: 34, props: { placeholder: '请输入内容' } },
  navbar:     { label: '导航栏', en: 'Navbar',      cat: 'control', w: 390, h: 52, props: { items: '首页,背包,商城,设置', active: 0, navLinks: {}, top: false } },
  infodialog: { label: '信息面板', en: 'InfoDialog', cat: 'control', w: 200, h: 70, props: { text: '提示内容' } },
  checkbox:   { label: '复选框', en: 'Checkbox',    cat: 'control', w: 64,  h: 24, props: { text: '选项', checked: true } },
  slider:     { label: '滑动条', en: 'Slider',      cat: 'control', w: 180, h: 20, props: { value: 50 } },
  backbutton: { label: '返回按钮', en: 'BackButton', cat: 'base', x: 24, y: 24, w: 24, h: 24, props: { text: '←', color: '#ffffff', bg: '#2b3245', size: 14, radius: 4, bindNode: '' } },

  /* ---------- 游戏 ---------- */
  tilemap:      { label: '瓦片地图', en: 'TileMap',        cat: 'game', x: 2, y: 2, w: 386, h: 864, props: { cell: 32, obstacles: [], static: false, map: '' } },
  // 预制体实例：单一组件节点，内容实时读取 props.ref 指向的预制体资产（cat: '_hidden' 不进组件库网格）
  prefab:       { label: '预制体', en: 'Prefab',         cat: '_hidden', w: 100, h: 100, props: { ref: '', faction: 'neutral', script: '' } },
  bag:        { label: '背包',   en: 'BagGrid',    cat: 'game', w: 320, h: 280, props: { cols: 8, rows: 8, count: 14, table: '' } },
  healthbar:    { label: '血条',     en: 'HealthBar',      cat: 'game', w: 100, h: 8,  props: { value: 70 } },
  player:       { label: '换装角色', en: 'PaperDoll',      cat: 'game', w: 60,  h: 80, props: {
    defaultAction: 'idle',
    idleSrc: '', idleCols: 4, idleRows: 1, idleFrames: 4, idleFps: 8,
    walkSrc: '', walkCols: 4, walkRows: 1, walkFrames: 4, walkFps: 8,
    attackSrc: '', attackCols: 4, attackRows: 1, attackFrames: 4, attackFps: 8,
    autoplay: true, scale: 1, flipX: false, faction: 'neutral', script: '' } },
  avatar:       { label: '头像栏',   en: 'AvatarBar',      cat: 'game', w: 200, h: 52, props: { level: 1, exp: 70, name: '玩家', src: '' } },
  currency:     { label: '货币胶囊', en: 'CurrencyBar',    cat: 'game', w: 72,  h: 20, props: { amount: 3000, kind: 'gold' } },
  skillbar:     { label: '技能栏',   en: 'SkillBar',       cat: 'game', w: 44,  h: 220, props: { layout: 'col', gap: 6, iconSize: 0, showKey: true, bgColor: '#16181f', borderColor: '#3a3f52', skills: [
    { icon: '🗡️', cooldown: 3, script: '' },
    { icon: '🔥', cooldown: 4, script: '' },
    { icon: '❄️', cooldown: 5, script: '' },
    { icon: '⚡', cooldown: 6, script: '' },
    { icon: '🛡️', cooldown: 8, script: '' },
  ] } },
  minimap:      { label: '小地图',   en: 'MiniMap',        cat: 'game', w: 150, h: 130, props: { title: '', bindRole: '' } },
  combatpopup:  { label: '位图飘字', en: 'CombatPopup',    cat: 'game', w: 90,  h: 30, props: { text: '-128', color: '#ff5340', size: 13, font: '', stroke: false, shadow: true, duration: 1.2 } },
  supplybar:    { label: '补给格子', en: 'SupplyBar',      cat: 'game', w: 28,  h: 28,  props: { src: '', count: 1 } },
  rigidbody:  { label: '刚体',   en: 'Rigidbody',   cat: 'game', w: 80,  h: 80, props: { mass: 1, drag: 0, angularDrag: 0.05, useGravity: true, isKinematic: false, interpolate: 'none', collision: 'discrete', freezePX: false, freezePY: false, freezePZ: false, freezeRX: false, freezeRY: false, freezeRZ: false } },
  collider:   { label: '角色碰撞', en: 'Collider',    cat: 'game', w: 80,  h: 120, props: { isTrigger: false, material: '', centerX: 0, centerY: 0, centerZ: 0, sizeX: 1, sizeY: 1, sizeZ: 1 } },
  capsule:    { label: '胶囊碰撞体', en: 'CapsuleCollider', cat: 'game', w: 80, h: 160, props: { isTrigger: false, material: '', centerX: 0, centerY: 0, centerZ: 0, radius: 0.5, height: 2, direction: 'y' } },
  svgpath:    { label: '路径动画', en: 'SVGPath',    cat: 'game', w: 200, h: 200, props: { path: 'M 20 100 C 60 20 140 180 180 100', src: '', duration: 3, loop: true, showPath: true, size: 14, color: '#ffd76a' } },
  chatbox:    { label: '聊天框', en: 'ChatBox',     cat: 'game', w: 370, h: 180, props: { tabs: '综合,世界,队伍,公会', size: 14, opacity: 0.8 } },
  joystick:   { label: '虚拟摇杆', en: 'Joystick',  cat: 'game', w: 140, h: 140, props: { color: '#dbe9ff', opacity: 0.85, deadZone: 0.12, scale: 100, bindRole: '', bindAction: 'walk', flipFollow: true } },
  talenttree: { label: '流派天赋树', en: 'TalentTree', cat: 'game', w: 330, h: 360, props: { title: '流派天赋树', points: 5, unlocked: [] } },
};

/** 组件分类 */
const WIDGET_CATS = [
  { key: 'base',      label: '基础' },
  { key: 'control',   label: '控件' },
  { key: 'game',      label: '游戏' },
];

/* =====================================================
 * 默认工程（复刻截图中的场景结构）
 * ===================================================== */
let __uid = 1;
function uid() { return 'n' + Date.now().toString(36) + (__uid++).toString(36); }

function mkNode(type, name, x, y, w, h, props) {
  const def = WIDGET_DEFS[type];
  return {
    id: uid(), type, name,
    x, y,
    w: w != null ? w : def.w,
    h: h != null ? h : def.h,
    locked: false, hidden: false,
    props: Object.assign({}, JSON.parse(JSON.stringify(def.props)), props || {}),
  };
}

function defaultProject() {
  const W = 390, H = 867;

  /* ---- 主界面（复刻截图布局，层级：上=底层 下=顶层）---- */
  const mainNodes = [
    Object.assign(mkNode('tilemap', 'tilemap1', 2, 2, 386, 864), { locked: true }),
    mkNode('skillbar', 'skillbar1', 336, 470, 44, 330),
    mkNode('player', '玩家', 165, 430, 60, 80),
    mkNode('image', 'image2', 90, 90, 190, 180, { src: '', fit: 'contain' }),
    mkNode('image', 'image1', 250, 60, 130, 140, { src: '', fit: 'contain' }),
    mkNode('healthbar', 'healthbar1', 62, 32, 130, 12, { value: 85 }),
    mkNode('healthbar', 'healthbar2', 62, 46, 130, 10, { value: 60 }),
    mkNode('minimap', '小地图', 230, 88, 150, 130, { title: '银杏村外' }),
    mkNode('combatpopup', 'combatpopup1', 150, 380, 90, 30),
    mkNode('button', '自动挂机按钮', 12, 140, 92, 36, { text: '自动挂机', bg: '#2e6bd6' }),
    mkNode('navbar', 'navbar1', 0, H - 52, W, 52, { items: '首页,背包,商城,设置', active: 0 }),
    mkNode('supplybar', 'supplybar1', 336, 806, 44, 0),
    mkNode('image', 'image3', 4, 6, 52, 52),
    mkNode('image', 'image4', 60, 6, 130, 22),
    mkNode('label', '铜币数量', 250, 26, 60, 20, { text: '3000', color: '#ffffff', size: 13 }),
    mkNode('label', '钻石数量', 340, 26, 60, 20, { text: '3000', color: '#ffffff', size: 13 }),
    mkNode('currency', '铜币', 218, 22, 96, 26, { amount: 3000, kind: 'gold' }),
    mkNode('currency', '钻石', 292, 22, 96, 26, { amount: 3000, kind: 'blue' }),
mkNode('avatar', '角色头像', 6, 8, 200, 52, { level: 1, exp: 85 }),
  ];
  // supplybar1 h 修正
  mainNodes.find(n => n.name === 'supplybar1').h = 50;

  /* ---- 登录 ---- */
  const loginNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#16233c' }),
    mkNode('panel', '登录面板', 45, 280, 300, 240),
    mkNode('label', '标题', 155, 300, 90, 30, { text: '登录', color: '#ffffff', size: 20, bold: true, align: 'center' }),
    mkNode('input', '账号', 75, 350, 240, 36, { placeholder: '请输入账号' }),
    mkNode('input', '密码', 75, 400, 240, 36, { placeholder: '请输入密码' }),
    mkNode('button', '登录按钮', 75, 456, 240, 40, { text: '登录账号', action: 'goto', gotoScene: '选区界面' }),
  ];

  /* ---- 选区界面 ---- */
  const zoneNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#101420' }),
    mkNode('panel', '选区面板', 40, 200, 310, 420),
    mkNode('button', '仙剑大区', 95, 230, 200, 40, { text: '仙剑大区', action: 'goto', gotoScene: '创角角色' }),
    mkNode('list', '区服列表', 70, 300, 250, 280, { rows: 8 }),
  ];

  /* ---- 创角角色 ---- */
  const roleNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#141824' }),
    mkNode('label', '标题', 145, 60, 100, 30, { text: '创角角色', color: '#ffffff', size: 18, bold: true, align: 'center' }),
    mkNode('player', '预览角色', 165, 300, 60, 80),
    mkNode('input', '名字输入', 95, 480, 200, 34, { placeholder: '请输入名字' }),
    mkNode('button', '确定按钮', 145, 540, 100, 38, { text: '确定', action: 'goto', gotoScene: '主界面' }),
  ];

  /* ---- 背包 ---- */
  const bagNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#1a1c22' }),
    mkNode('panel', '背包面板', 20, 90, 350, 620),
    mkNode('tabs', '分类页签', 30, 100, 330, 34, { items: '装备,道具,材料,其他', active: 0 }),
    mkNode('list', '物品格子', 35, 150, 320, 480, { rows: 10 }),
    mkNode('navbar', '底部导航', 0, H - 52, W, 52, { items: '首页,背包,商城,设置', active: 1 }),
  ];

  /* ---- 物品详情 ---- */
  const itemNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#141620' }),
    mkNode('panel', '详情面板', 35, 220, 320, 380),
    mkNode('image', '物品图标', 155, 250, 80, 80),
    mkNode('label', '物品名称', 145, 345, 100, 24, { text: '玄铁剑', color: '#ffd76a', size: 16, bold: true, align: 'center' }),
    mkNode('infodialog', '属性说明', 75, 390, 240, 110, { text: '攻击 +32\n暴击 +5%' }),
    mkNode('button', '使用按钮', 75, 530, 110, 38, { text: '使用' }),
    mkNode('button', '关闭按钮', 205, 530, 110, 38, { text: '关闭', bg: '#555c6e', action: 'goto', gotoScene: '背包' }),
  ];

  /* ---- 选择地图 ---- */
  const mapNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#10141c' }),
    mkNode('label', '标题', 130, 180, 130, 28, { text: '挂机地图', color: '#ffffff', size: 17, bold: true, align: 'center' }),
    mkNode('button', '地图1', 95, 240, 200, 40, { text: '银杏村外', action: 'goto', gotoScene: '主界面' }),
    mkNode('button', '地图2', 95, 295, 200, 40, { text: '银杏村外·二', action: 'goto', gotoScene: '主界面' }),
    mkNode('button', '地图3', 95, 350, 200, 40, { text: '银杏村外·三', action: 'goto', gotoScene: '主界面' }),
  ];

  /* ---- 商店 ---- */
  const shopNodes = [
    mkNode('rect', '背景', 0, 0, W, H, { fill: '#171922' }),
    mkNode('label', '标题', 165, 100, 60, 28, { text: '商店', color: '#ffffff', size: 17, bold: true, align: 'center' }),
    mkNode('tabs', '商店页签', 30, 140, 330, 34, { items: '热卖,礼包', active: 0 }),
    mkNode('list', '商品列表', 35, 190, 320, 420, { rows: 6 }),
    mkNode('button', '关闭', 145, 640, 100, 38, { text: '关闭', bg: '#555c6e', action: 'goto', gotoScene: '主界面' }),
  ];

  let sid = 1;
  const mkScene = (name, nodes, isStart) => ({
    id: 's' + (sid++), name, nodes,
    sceneType: 'goto',          // 整屏场景（goto:切换）
    isStart: !!isStart,
  });

  return {
    id: 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: '我的放置游戏',
    designW: W, designH: H,
    fitMode: 'expand',          // 适配模式
    grid: { show: false, size: 20, snap: false, guides: true },
    assets: [],                 // { id, name, dataUrl }
    prefabs: [],                // { id, name, node }
    scripts: [],                // { id, name, code } 行为脚本（导入的 js 文件）
    variables: [                // { id, name, value, desc } 全局变量（预览运行时生效）
      { id: 'v1', name: '金币', value: '3000', desc: '玩家金币数量' },
      { id: 'v2', name: '等级', value: '1', desc: '玩家等级' },
    ],
    scenes: [
      mkScene('主界面', mainNodes, false),
      mkScene('登录', loginNodes, true),
      mkScene('选区界面', zoneNodes, false),
      mkScene('创角角色', roleNodes, false),
      mkScene('背包', bagNodes, false),
      mkScene('物品详情', itemNodes, false),
      mkScene('选择地图', mapNodes, false),
      mkScene('商店', shopNodes, false),
    ],
    currentSceneId: 's1',
  };
}

/** 空白工程：单个空场景，供「新建工程」使用 */
function blankProject(name) {
  return {
    id: 'pjt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: name || '新工程',
    designW: 390, designH: 867,
    fitMode: 'expand',
    grid: { show: false, size: 20, snap: false, guides: true },
    assets: [],
    prefabs: [],
    scripts: [],
    variables: [],
    scenes: [
      { id: 's1', name: '场景1', nodes: [], sceneType: 'goto', isStart: true },
    ],
    currentSceneId: 's1',
  };
}
