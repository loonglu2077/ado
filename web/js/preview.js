/* =====================================================
 * preview.js —— 运行预览：场景切换、按钮交互、简单挂机演示
 *               渲染层：PIXI（pixi-render.js），交互用 PIXI pointer 事件
 *   生命周期在本文件；交互见 preview-interactions.js，特效见 preview-fx.js
 * ===================================================== */

const Preview = {
  curSceneId: null,
  timers: [],               // 兼容保留；各场景定时器在 layer.timers
  vars: {},                 // 全局变量运行时快照（一次预览会话内跨场景共享）
  app: null, root: null,    // 预览专用 PIXI Application / 场景根容器
  domInputs: [],            // 兼容保留；各场景输入框在 layer.domInputs
  sceneLayers: new Map(),   // sceneId -> 常驻场景层（首次进入时挂载，之后只显隐不重建）
  _pixiReady: null,
  _fitK: 1,
  _fitKY: 1,                // stretch 模式下纵向缩放（与 _fitK 不同）
  _adapt: null,             // 当前生效的适配参数（computeAdapt 结果）
  _resizePending: false,    // 软键盘聚焦期间被推迟的视口重排
  _inited: false,           // 全局监听只注册一次，重复 init 不会叠加监听

  async open(sceneId) {
    this.curSceneId = sceneId || startScene().id;
    this._resizePending = false;
    this.initVars();
    document.getElementById('previewMask').classList.remove('hidden');
    await this.ensurePixi();
    if (this.sceneLayers.size) this.destroyAllLayers();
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
        // DOM 输入框叠在画布上方，需每帧跟随对应节点（含父容器）的可见性
        app.ticker.add(() => this.syncDomInputs());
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
    this.destroyAllLayers();
    this._resizePending = false;
    document.getElementById('previewMask').classList.add('hidden');
  },

  /** 兼容旧调用：清理所有场景层的定时器与 stage 监听 */
  clearTimers() {
    this.sceneLayers.forEach(layer => {
      layer.timers.forEach(t => clearInterval(t));
      layer.timers.length = 0;
      this.clearStageListeners(layer);
    });
    this.timers.forEach(t => clearInterval(t));
    this.timers.length = 0;
    if (this.app) this.app.stage.removeAllListeners();   // 清掉拖动残留的 move/up
  },

  /** 移除所有叠加在画布上的 DOM 输入框 */
  clearDomInputs() {
    this.sceneLayers.forEach(layer => {
      layer.domInputs.forEach(el => el.remove());
      layer.domInputs.length = 0;
    });
    this.domInputs.forEach(el => el.remove());
    this.domInputs.length = 0;
  },

  /** 所有场景层的 DOM 输入框 */
  allDomInputs() {
    const out = [];
    this.sceneLayers.forEach(layer => layer.domInputs.forEach(el => out.push(el)));
    this.domInputs.forEach(el => { if (out.indexOf(el) < 0) out.push(el); });
    return out;
  },

  /** 取得/创建场景常驻层：每个场景拥有独立 PIXI 容器、定时器与输入框 */
  ensureLayer(sceneId) {
    let layer = this.sceneLayers.get(sceneId);
    if (!layer) {
      const container = new PIXI.Container();
      container.label = 'scene:' + sceneId;
      container.visible = false;
      this.root.addChild(container);
      layer = {
        id: sceneId, container, views: new Map(), scene: null,
        timers: [], domInputs: [], stageListeners: [],
        built: false, visible: false,
      };
      this.sceneLayers.set(sceneId, layer);
    }
    return layer;
  },

  /** 记录属于某个场景层的 stage 级拖拽监听，切换/隐藏/重建时可单独清理 */
  addStageListener(layer, evt, fn) {
    const stg = this.app.stage;
    stg.on(evt, fn);
    layer.stageListeners.push({ stg, evt, fn });
  },

  removeStageListener(layer, evt, fn) {
    if (this.app) this.app.stage.off(evt, fn);
    if (layer && layer.stageListeners) {
      layer.stageListeners = layer.stageListeners.filter(r => r.fn !== fn);
    }
  },

  clearStageListeners(layer) {
    if (!layer || !layer.stageListeners) return;
    layer.stageListeners.forEach(r => r.stg.off(r.evt, r.fn));
    layer.stageListeners.length = 0;
  },

  /** 清理单层运行时资源（定时器、DOM 输入框、stage 监听），不销毁层容器 */
  clearLayerRuntime(layer) {
    if (!layer) return;
    layer.timers.forEach(t => clearInterval(t));
    layer.timers.length = 0;
    layer.domInputs.forEach(el => el.remove());
    layer.domInputs.length = 0;
    this.clearStageListeners(layer);
  },

  /** 关闭预览或重新打开时销毁全部场景层 */
  destroyAllLayers() {
    this.sceneLayers.forEach(layer => {
      this.clearLayerRuntime(layer);
      this.teardownCamera(layer);
      try {
        if (layer.container.parent) layer.container.parent.removeChild(layer.container);
        layer.container.destroy({ children: true });
      } catch (e) { /* 已销毁 */ }
    });
    this.sceneLayers.clear();
    this.clearDomInputs();
    this.timers.forEach(t => clearInterval(t));
    this.timers.length = 0;
    if (this.root) {
      this.root.removeChildren().forEach(c => { try { c.destroy({ children: true }); } catch (e) {} });
      this.root.__views = null;
    }
    if (this.app) this.app.stage.removeAllListeners();
  },

  /** 场景重建/重排前快照该层的 DOM 输入内容与聊天状态 */
  snapshotRuntime(layer) {
    const texts = {};
    layer.domInputs.forEach(el => {
      const id = el.__node && el.__node.id;
      if (id) texts[id] = el.value;
    });
    const widgets = {};
    if (layer.container && layer.container.__views) {
      layer.container.__views.forEach((v, id) => {
        if (v && v.__chatbox && v.__chatbox.getState) widgets[id] = v.__chatbox.getState();
      });
    }
    return { texts, widgets };
  },

  /** 重建完成后回填 snapshotRuntime 记录的状态 */
  restoreRuntime(draft, layer) {
    if (!draft) return;
    layer.domInputs.forEach(el => {
      const id = el.__node && el.__node.id;
      if (id && draft.texts[id] != null) el.value = draft.texts[id];
    });
    if (layer.container && layer.container.__views) {
      layer.container.__views.forEach((v, id) => {
        const st = draft.widgets[id];
        if (st && v && v.__chatbox && v.__chatbox.setState) v.__chatbox.setState(st);
      });
    }
  },

  /** 首次构建场景层；对已构建层调用时会快照并重建该层，不影响其他场景层 */
  buildLayer(layer) {
    const draft = layer.built ? this.snapshotRuntime(layer) : null;
    this.clearLayerRuntime(layer);
    this.teardownCamera(layer);
    const p = State.project;
    const base = p.scenes.find(s => s.id === layer.id) || p.scenes[0];
    if (!base) return;
    const L = this._adapt || this.computeAdapt();
    let scene = this.applyAdapt(base, L);
    this._adapt = L;
    // 边缘相机：大瓦片地图 + 大背景图按原始世界坐标渲染，不随 expand 压缩
    // 用 base（未适配副本）判断世界尺寸，applyAdapt 会把大背景压到视口宽
    this._grid = this.getWorldGrid(base);
    const useCam = this.shouldUseCamera(base, this._grid);
    if (useCam) scene = this.applyWorldGeometry(base, scene, this._grid);
    layer.__useCam = useCam;
    PixiRender.renderScenePixi(layer.container, scene, true);
    layer.scene = scene;
    layer.views = layer.container.__views;
    layer.built = true;
    this.bindInteractions(scene, layer);
    if (draft) this.restoreRuntime(draft, layer);    // 重建后回填输入内容与聊天消息
    this.layoutInputs();
    this.startIdleDemo(scene, layer);
    this.runScripts(scene, layer);
    this.startPathfind(scene, layer);
    if (useCam) this.setupCamera(scene, layer, this._grid);
    this.bindVarTexts(scene, layer);
    // 清理纯展示视图的命中，避免精灵/文本/图形轮廓吞掉下方按钮、页签的点击
    this.pruneDecorativeHitTargets(layer);
    this.syncDomInputs();
  },

  /** 切换/显示指定场景：已挂载层只做显隐，不销毁其他层，隐藏层定时器与脚本继续运行 */
  activateScene(sceneId) {
    const p = State.project;
    const base = p.scenes.find(s => s.id === sceneId);
    if (!base) { toast('目标场景不存在'); return false; }
    const layer = this.ensureLayer(sceneId);
    if (!layer.built) this.buildLayer(layer);
    this.sceneLayers.forEach(l => {
      if (l === layer) return;
      if (l.visible) this.hideScene(l.id);
    });
    layer.visible = true;
    layer.container.visible = true;
    if (this.root.children[this.root.children.length - 1] !== layer.container) {
      this.root.setChildIndex(layer.container, this.root.children.length - 1);
    }
    this.curSceneId = sceneId;
    this.syncDomInputs();
    return true;
  },

  /** 隐藏一个场景层：保留容器与运行时，只关闭显示、输入框与 stage 拖拽监听 */
  hideScene(sceneId) {
    const layer = this.sceneLayers.get(sceneId);
    if (!layer) return false;
    layer.visible = false;
    if (layer.container) layer.container.visible = false;
    this.clearStageListeners(layer);
    if (this.curSceneId === sceneId) this.curSceneId = null;
    this.syncDomInputs();
    return true;
  },

  /** 重建单个场景层（如天赋解锁后刷新该界面），其他层保持运行 */
  rebuildLayer(layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    this.buildLayer(layer);
    this.syncDomInputs();
  },

  /** 视口变化时重排所有已挂载场景层，逐层快照/恢复状态，不丢失隐藏层 */
  relayoutAll() {
    if (!this.root || !this.sceneLayers.size) return;
    const L = this.computeAdapt();
    this._adapt = L;
    const stage = document.getElementById('previewStage');
    stage.style.width = L.cw + 'px';
    stage.style.height = L.ch + 'px';
    if (this.app && (this.app.renderer.width !== L.cw || this.app.renderer.height !== L.ch)) {
      PixiRender.resizeStage(this.app, L.cw, L.ch);
    }
    this.fitStage();
    this.sceneLayers.forEach(layer => { if (layer.built) this.buildLayer(layer); });
    this.syncDomInputs();
  },

  renderScene() {
    const p = State.project;
    const base = p.scenes.find(s => s.id === this.curSceneId) || p.scenes[0];
    if (!base) return;
    this.curSceneId = base.id;
    const titleEl = document.getElementById('previewTitle');   // 全屏预览已无标题栏，存在时才更新
    if (titleEl) titleEl.textContent = '预览 · ' + base.name + '（' + p.designW + '×' + p.designH + '）';

    // 按工程「适配模式」计算画布尺寸与缩放，再把场景几何适配到该画布
    const L = this.computeAdapt();
    this._adapt = L;
    const stage = document.getElementById('previewStage');
    stage.style.width = L.cw + 'px';
    stage.style.height = L.ch + 'px';
    if (this.app.renderer.width !== L.cw || this.app.renderer.height !== L.ch) {
      PixiRender.resizeStage(this.app, L.cw, L.ch);
    }
    this.fitStage();
    const layer = this.ensureLayer(base.id);
    this.buildLayer(layer);
    this.activateScene(base.id);
  },

  /** 按工程「适配模式」算出画布逻辑尺寸与缩放系数。
   *  expand  ：设计尺寸是最小可视区，画布向外扩展铺满视口，绝不出现黑边；
   *  fit     ：等比缩放完整显示，比例不符时留黑边；
   *  stretch ：横纵各自拉伸填满，画面会变形。
   */
  computeAdapt() {
    const p = State.project;
    const dw = Math.max(1, p.designW | 0), dh = Math.max(1, p.designH | 0);
    const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    const mode = p.fitMode || 'expand';

    if (mode === 'stretch') {
      const kx = vw / dw, ky = vh / dh;
      return { mode, kx, ky, k: Math.min(kx, ky), cw: dw, ch: dh, dx: 0, dy: 0 };
    }
    if (mode === 'fit') {
      const k = Math.min(vw / dw, vh / dh);
      return { mode, kx: k, ky: k, k, cw: dw, ch: dh, dx: 0, dy: 0 };
    }
    // expand：均匀取较小比例，画布逻辑尺寸在宽高上都 ≥ 设计尺寸，缩放后恰好铺满视口
    const k = Math.min(vw / dw, vh / dh);
    const cw = vw / k, ch = vh / k;
    return { mode, kx: k, ky: k, k, cw, ch, dx: (cw - dw) / 2, dy: (ch - dh) / 2 };
  },

  /** 把场景几何适配到目标画布（返回浅克隆，绝不改动 State.project 里的原始数据）。
   *  expand 时多出的空间按锚点重新排布：两侧都贴边的拉伸铺满，只贴一侧的随该侧移动，
   *  居中元素保持相对居中；超过半幅宽的节点视为大背景/地图整体拉伸。
   *  嵌套节点在其父节点的原尺寸内按同一套规则递归排布，父容器变宽时子元素随之重新锚定，
   *  既不会跑出父容器，也不会因父容器平移而错位。
   */
  applyAdapt(scene, L) {
    if (!L || (L.dx === 0 && L.dy === 0)) return scene;
    const p = State.project;
    const dw = p.designW, dh = p.designH;
    const EDGE = 12;                      // 贴边判定容差：控件常留 2~8px 边距，过严会误判为居中
    const BIG = 0.9;                      // 占满该轴 90% 以上视为背景，随画布一起铺满
    const byId = new Map(scene.nodes.map(n => [n.id, n]));
    const out = new Map();               // id -> 适配后的节点
    const box = new Map();               // id -> { ex, ey } 该节点在该轴上向两端各扩张的量

    /** 单轴重排：返回 [新起点, 新长度]。画布在该轴两端各扩 extra。 */
    const axis = (pos, len, total, extra) => {
      if (!extra) return [pos, len];
      const gapL = pos, gapR = total - (pos + len);
      // 满幅/贴两侧/大背景：覆盖整条轴（0 → 画布全长）
      if ((gapL <= EDGE && gapR <= EDGE) || len >= total * BIG) {
        return [0, total + extra * 2];
      }
      if (gapR <= EDGE) return [pos + extra * 2, len];   // 贴右/贴底 → 随该侧移动
      if (gapL <= EDGE) return [pos, len];               // 贴左/贴顶 → 保持
      return [pos + extra, len];                         // 居中 → 相对居中
    };

    /** 递归适配：顶层按设计画布排布，子节点在父节点原尺寸内排布 */
    const resolve = (src, guard = 0) => {
      if (out.has(src.id)) return out.get(src.id);
      if (guard > 99) return src;                       // 防御循环 parent
      const pn = src.parent ? byId.get(src.parent) : null;
      const n = { ...src };
      if (!pn) {
        [n.x, n.w] = axis(src.x, src.w, dw, L.dx);
        [n.y, n.h] = axis(src.y, src.h, dh, L.dy);
        box.set(src.id, { ex: (n.w - src.w) / 2, ey: (n.h - src.h) / 2 });
        out.set(src.id, n);
        return n;
      }
      const pv = resolve(pn, guard + 1);                // 父节点先定位
      const pb = box.get(pn.id) || { ex: 0, ey: 0 };
      // 子节点坐标转为相对父节点的局部坐标，在父节点原尺寸内重新锚定
      const lx = src.x - pn.x, ly = src.y - pn.y;
      const [nx, nw] = axis(lx, src.w, pn.w, pb.ex);
      const [ny, nh] = axis(ly, src.h, pn.h, pb.ey);
      n.x = pv.x + nx; n.y = pv.y + ny; n.w = nw; n.h = nh;
      box.set(src.id, { ex: (nw - src.w) / 2, ey: (nh - src.h) / 2 });
      out.set(src.id, n);
      return n;
    };
    scene.nodes.forEach(src => resolve(src));

    // 按原数组顺序输出，保证渲染层级（后绘制的在上层）不变
    return { ...scene, nodes: scene.nodes.map(src => out.get(src.id) || src) };
  },

  /** 文字里的 {变量名} 实时替换为全局变量当前值（脚本改 ctx.vars 后界面自动刷新） */
  bindVarTexts(scene, layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const TYPES = { label: 1, button: 1, combatpopup: 1, infodialog: 1 };
    const watchers = [];
    scene.nodes.forEach(node => {
      if (!TYPES[node.type] || node.hidden) return;
      const tpl = String(node.props.text || '');
      if (!/\{[^{}]+\}/.test(tpl)) return;
      const v = PixiRender.getView(layer.container, node.id);
      if (v && v.__setText) watchers.push({ v, tpl, last: null });
    });
    if (!watchers.length) return;
    const apply = () => watchers.forEach(w => {
      if (w.v.destroyed) return;
      const txt = w.tpl.replace(/\{([^{}]+)\}/g, (m, k) => this.vars[k] !== undefined ? this.vars[k] : m);
      if (txt !== w.last) { w.last = txt; w.v.__setText(txt); }
    });
    apply();
    layer.timers.push(setInterval(apply, 200));
  },

  /** 运行动画/容器/换装角色节点绑定的行为脚本（ctx 提供节点/视图适配器/场景上下文） */
  runScripts(scene, layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const list = State.project.scripts || [];
    const SCRIPT_TYPES = { sprite: 1, container: 1, player: 1, prefab: 1 };
    scene.nodes.forEach(node => {
      if (!SCRIPT_TYPES[node.type] || node.hidden || !node.props.script) return;
      const s = list.find(x => x.id === node.props.script);
      if (!s) return;
      this.runNodeScript(node, s, scene, layer);
    });
  },

  /** 在指定节点上执行一个行为脚本（供挂载脚本的组件与按钮点击行为共用） */
  runNodeScript(node, script, scene, layer) {
    if (!script) return;
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const v = PixiRender.getView(layer.container, node.id);
    const el = v ? this.makeElAdapter(v, node) : null;
    // ctx.setInterval 注册的定时器随场景切换/关闭预览自动回收
    const addTimer = (fn, ms) => { const t = setInterval(fn, ms); layer.timers.push(t); return t; };
    try {
      new Function('ctx', script.code)({ node, el, scene, project: State.project, vars: this.vars, db: State.project.db, setInterval: addTimer, toast, PIXI, getView: (id) => PixiRender.getView(layer.container, id) });
    } catch (err) {
      console.warn('行为脚本执行出错：' + script.name, err);
      toast('行为脚本出错：' + script.name);
    }
  },

  /** 按适配结果缩放舞台铺满视口（手机竖版全屏，无标题栏）。
   *  expand/stretch 下画布逻辑尺寸已按视口算好，缩放后恰好铺满、四边无黑边；
   *  fit 下等比缩放，比例不符时留黑边（该模式的预期行为）。 */
  fitStage() {
    const L = this._adapt || this.computeAdapt();
    const stage = document.getElementById('previewStage');
    const wrap = document.getElementById('previewStageWrap');
    // 画布尺寸可能在视口变化后重算，这里同步一次
    if (stage.style.width !== L.cw + 'px' || stage.style.height !== L.ch + 'px') {
      stage.style.width = L.cw + 'px';
      stage.style.height = L.ch + 'px';
      if (this.app && (this.app.renderer.width !== L.cw || this.app.renderer.height !== L.ch)) {
        PixiRender.resizeStage(this.app, L.cw, L.ch);
      }
    }
    const sx = L.kx, sy = L.ky;
    stage.style.transform = sx === sy ? `scale(${sx})` : `scale(${sx}, ${sy})`;
    // 外层容器精确等于缩放后尺寸并居中，多余的零头（不足 1px）不再显黑边
    wrap.style.width = Math.ceil(L.cw * sx) + 'px';
    wrap.style.height = Math.ceil(L.ch * sy) + 'px';
    this._fitK = sx;
    this._fitKY = sy;
    this.layoutInputs();
  },

  init() {
    if (this._inited) return;
    this._inited = true;
    // 运行包入口没有关闭钮（全屏运行），此处必须容错
    const btnClose = document.getElementById('btnClosePreview');
    if (btnClose) btnClose.addEventListener('click', () => this.close());
    // 全屏预览下点黑边不再关闭（易误触），退出走 Esc / 右上角悬浮关闭钮
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !document.getElementById('previewMask').classList.contains('hidden')) {
        this.close();
      }
    });
    // 浏览器窗口变化：expand 模式下画布尺寸依赖视口，必须整场景重排才能铺满。
    // 但手机软键盘弹出/收起同样会触发 resize，此时叠加的 DOM 输入框正被聚焦，
    // 重建会立刻销毁它并丢焦点，表现上就像整个页面被刷新。
    // 故聚焦期间只记下待办，失焦后再补做重排。
    let rzTimer = 0;
    const schedule = () => {
      clearTimeout(rzTimer);
      rzTimer = setTimeout(() => {
        if (document.getElementById('previewMask').classList.contains('hidden')) return;
        const ae = document.activeElement;
        if (ae && this.allDomInputs().indexOf(ae) >= 0) { this._resizePending = true; return; }
        this._resizePending = false;
        this.relayoutAll();
      }, 120);
    };
    window.addEventListener('resize', schedule);
    // iOS 上软键盘弹出不一定触发 window.resize，visualViewport 变化更可靠
    if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);
    // 输入框失焦（键盘收起或点走）后补做被推迟的重排
    window.addEventListener('focusout', () => {
      if (!this._resizePending) return;
      this._resizePending = false;
      schedule();
    });
  },
};
