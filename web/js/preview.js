/* =====================================================
 * preview.js —— 运行预览：场景切换、按钮交互、简单挂机演示
 *               渲染层：PIXI（pixi-render.js），交互用 PIXI pointer 事件
 *   生命周期在本文件；交互见 preview-interactions.js，特效见 preview-fx.js
 * ===================================================== */

const Preview = {
  curSceneId: null,
  timers: [],
  vars: {},                 // 全局变量运行时快照（一次预览会话内跨场景共享）
  app: null, root: null,    // 预览专用 PIXI Application / 场景根容器
  domInputs: [],            // 画布上叠加定位的 DOM 输入框（input 组件）
  _pixiReady: null,
  _fitK: 1,

  async open(sceneId) {
    this.curSceneId = sceneId || startScene().id;
    this.initVars();
    document.getElementById('previewMask').classList.remove('hidden');
    await this.ensurePixi();
    this.renderScene();
  },

  /** 首次打开时创建预览 PIXI 舞台（之后复用） */
  async ensurePixi() {
    if (this.app) return;
    if (!this._pixiReady) {
      const p = State.project;
      const stage = document.getElementById('previewStage');
      stage.innerHTML = '';
      this._pixiReady = PixiRender.createPixiStage(stage, p.designW, p.designH).then(({ app, root }) => {
        this.app = app;
        this.root = root;
        // 舞台级指针事件（滚动/滑块拖动时在全舞台捕获 move/up）
        app.stage.eventMode = 'static';
        app.stage.hitArea = app.screen;
        document.getElementById('previewStageWrap').style.position = 'relative';
      });
    }
    await this._pixiReady;
  },

  /** 从工程变量表初始化运行时变量（数字自动转 number） */
  initVars() {
    this.vars = {};
    (State.project.variables || []).forEach(v => {
      const num = Number(v.value);
      this.vars[v.name] = (v.value !== '' && v.value != null && !isNaN(num)) ? num : (v.value || '');
    });
  },

  close() {
    this.clearTimers();
    document.getElementById('previewMask').classList.add('hidden');
  },

  clearTimers() {
    this.timers.forEach(t => clearInterval(t));
    this.timers.length = 0;
    this.domInputs.forEach(el => el.remove());
    this.domInputs.length = 0;
    if (this.app) this.app.stage.removeAllListeners();   // 清掉拖动残留的 move/up
  },

  renderScene() {
    this.clearTimers();
    const p = State.project;
    const scene = p.scenes.find(s => s.id === this.curSceneId) || p.scenes[0];
    const titleEl = document.getElementById('previewTitle');   // 全屏预览已无标题栏，存在时才更新
    if (titleEl) titleEl.textContent = '预览 · ' + scene.name + '（' + p.designW + '×' + p.designH + '）';

    const stage = document.getElementById('previewStage');
    stage.style.width = p.designW + 'px';
    stage.style.height = p.designH + 'px';
    if (this.app.renderer.width !== p.designW || this.app.renderer.height !== p.designH) {
      PixiRender.resizeStage(this.app, p.designW, p.designH);
    }
    PixiRender.renderScenePixi(this.root, scene, true);
    this.fitStage();

    this.bindInteractions(scene);
    this.layoutInputs();          // DOM 输入框在 bindInteractions 中创建，需再定位一次
    this.startIdleDemo(scene);
    this.runScripts(scene);
    this.startPathfind(scene);
    this.bindVarTexts(scene);
  },

  /** 文字里的 {变量名} 实时替换为全局变量当前值（脚本改 ctx.vars 后界面自动刷新） */
  bindVarTexts(scene) {
    const TYPES = { label: 1, button: 1, combatpopup: 1, infodialog: 1 };
    const watchers = [];
    scene.nodes.forEach(node => {
      if (!TYPES[node.type] || node.hidden) return;
      const tpl = String(node.props.text || '');
      if (!/\{[^{}]+\}/.test(tpl)) return;
      const v = PixiRender.getView(this.root, node.id);
      if (v && v.__setText) watchers.push({ v, tpl, last: null });
    });
    if (!watchers.length) return;
    const apply = () => watchers.forEach(w => {
      if (w.v.destroyed) return;
      const txt = w.tpl.replace(/\{([^{}]+)\}/g, (m, k) => this.vars[k] !== undefined ? this.vars[k] : m);
      if (txt !== w.last) { w.last = txt; w.v.__setText(txt); }
    });
    apply();
    this.timers.push(setInterval(apply, 200));
  },

  /** 运行动画/容器/换装角色节点绑定的行为脚本（ctx 提供节点/视图适配器/场景上下文） */
  runScripts(scene) {
    const list = State.project.scripts || [];
    const SCRIPT_TYPES = { sprite: 1, container: 1, player: 1, prefab: 1 };
    scene.nodes.forEach(node => {
      if (!SCRIPT_TYPES[node.type] || node.hidden || !node.props.script) return;
      const s = list.find(x => x.id === node.props.script);
      if (!s) return;
      const v = PixiRender.getView(this.root, node.id);
      const el = v ? this.makeElAdapter(v, node) : null;
      // ctx.setInterval 注册的定时器随场景切换/关闭预览自动回收
      const addTimer = (fn, ms) => { const t = setInterval(fn, ms); this.timers.push(t); return t; };
      try {
        new Function('ctx', s.code)({ node, el, scene, project: State.project, vars: this.vars, db: State.project.db, setInterval: addTimer, toast, PIXI, getView: (id) => PixiRender.getView(this.root, id) });
      } catch (err) {
        console.warn('行为脚本执行出错：' + s.name, err);
        toast('行为脚本出错：' + s.name);
      }
    });
  },

  /** 等比缩放舞台铺满视口（手机竖版全屏，无标题栏），保持居中
   *  调试窗口的客户区已按工程设计尺寸开窗，此处 k 通常恰为 1，
   *  即 1:1 像素映射、四边无黑边；窗口被系统压缩时才等比缩小。 */
  fitStage() {
    const p = State.project;
    const stage = document.getElementById('previewStage');
    const wrap = document.getElementById('previewStageWrap');
    const vw = window.innerWidth, vh = window.innerHeight;
    // 用 ceil 收边：避免取整误差在右侧/底部留出 1~2px 黑缝
    const k = Math.min(vw / p.designW, vh / p.designH);
    stage.style.transform = `scale(${k})`;
    // 外层容器精确等于缩放后尺寸并居中，多余的零头（不足 1px）不再显黑边
    wrap.style.width = Math.ceil(p.designW * k) + 'px';
    wrap.style.height = Math.ceil(p.designH * k) + 'px';
    this._fitK = k;
    this.layoutInputs();
  },

  init() {
    document.getElementById('btnClosePreview').addEventListener('click', () => this.close());
    // 全屏预览下点黑边不再关闭（易误触），退出走 Esc / 右上角悬浮关闭钮
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !document.getElementById('previewMask').classList.contains('hidden')) {
        this.close();
      }
    });
    // 浏览器窗口变化时重新贴合
    window.addEventListener('resize', () => {
      if (!document.getElementById('previewMask').classList.contains('hidden')) this.fitStage();
    });
  },
};
