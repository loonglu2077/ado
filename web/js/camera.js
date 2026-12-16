/* =====================================================
 * camera.js —— 边缘相机视口（方案 A）
 *  大地图（64×36 格 / 2048×1152）接入竖版小屏：
 *  角色在屏幕内自由移动，靠近视口边缘时相机滚动、地图整体平移，
 *  并钳制在地图边界；HUD（摇杆/小地图/导航/按钮等）留在根层固定不动。
 *  挂载到 Preview（见 preview.js），由 buildLayer 在渲染后调用。
 * ===================================================== */
Object.assign(Preview, {

  _cameras: new Map(),   // layer.id -> 相机状态

  /** 取场景的「世界网格」：瓦片地图 + 大背景图决定世界尺寸与格子规格。
   *  优先绑定地图资源（cols/rows/cell/obstacles/bgWidth/bgHeight）；
   *  否则退化为场景里的大尺寸背景图 + 瓦片节点自身。返回 null 表示无地图。 */
  getWorldGrid(scene) {
    if (!scene || !scene.nodes) return null;
    const p = State.project;
    const tm = scene.nodes.find(n => n.type === 'tilemap' && !n.hidden);
    if (!tm) return null;
    // 地图资源：节点显式绑定的优先；没有绑定（属性面板已移除选择器）时，
    // 退回工程里最新保存的那张地图——瓦片地图工具保存即写入 project.tilemaps
    const tRef = (tm.props && tm.props.map && (p.tilemaps || []).find(t => t.id === tm.props.map))
             || ((p.tilemaps || []).length ? p.tilemaps[p.tilemaps.length - 1] : null);
    const cell = Math.max(1, Math.floor((tRef && tRef.cell) || (tm.props && tm.props.cell) || 32) || 32);

    // 世界尺寸：地图资源背景尺寸 > 场景大图 > 地图资源 cols×cell > 节点自身
    let worldW = 0, worldH = 0, ox = tm.x, oy = tm.y;
    if (tRef && tRef.bgWidth > 0 && tRef.bgHeight > 0) {
      worldW = tRef.bgWidth; worldH = tRef.bgHeight;
    }
    if (!worldW) {
      const big = scene.nodes.find(n => n.type === 'image' && n.w > worldW);
      if (big) { worldW = big.w; worldH = big.h; ox = big.x; oy = big.y; }
    }
    if (!worldW && tRef && tRef.cols && tRef.rows) { worldW = tRef.cols * cell; worldH = tRef.rows * cell; }
    if (!worldW) { worldW = tm.w; worldH = tm.h; }

    const cols = Math.max(1, Math.ceil(worldW / cell));
    const rows = Math.max(1, Math.ceil(worldH / cell));
    const obstacles = tRef ? (tRef.obstacles || []) : ((tm.props && tm.props.obstacles) || []);
    return { tmId: tm.id, ox, oy, cell, cols, rows, worldW, worldH, obstacles, tRef };
  },

  /** 归一化世界节点：把瓦片节点几何改成真实世界网格，供渲染/寻路/相机共用。
   *  只改适配后的场景副本（layer.scene），不动原始工程数据。 */
  normalizeWorld(scene, grid) {
    if (!grid) return;
    const tm = scene.nodes.find(n => n.id === grid.tmId);
    if (!tm) return;
    tm.x = grid.ox; tm.y = grid.oy;
    tm.w = grid.worldW; tm.h = grid.worldH;
    tm.props = Object.assign({}, tm.props, { cell: grid.cell, obstacles: grid.obstacles });
  },

  /** 是否启用边缘相机：世界明显大于视口即启用；props.camera === false 可显式关闭 */
  shouldUseCamera(scene, grid) {
    if (!grid) return false;
    const tm = scene.nodes.find(n => n.id === grid.tmId);
    if (tm && tm.props && tm.props.camera === false) return false;
    const p = State.project, L = this._adapt;
    const vw = L ? L.cw : (p.designW || 390);
    const vh = L ? L.ch : (p.designH || 867);
    return grid.worldW > vw * 1.2 || grid.worldH > vh * 1.2;
  },

  /** 世界节点 id 集合（含后代）：游戏实体与背景进 world 容器，HUD 留在根层。
   *  scene 传原始场景（未适配）——用设计尺寸判断大背景图，避免适配后尺寸被压小。 */
  inferWorldIds(scene, grid) {
    const WORLD_TYPES = { player:1, sprite:1, spritesheet:1, container:1, prefab:1,
      rigidbody:1, collider:1, capsule:1, svgpath:1, particle:1, particletrail:1, tilemap:1 };
    const viewW = State.project.designW || 390;
    const viewH = State.project.designH || 867;
    const roots = scene.nodes.filter(n => {
      if (n.hidden) return false;
      if (n.id === grid.tmId) return true;
      if (WORLD_TYPES[n.type]) return true;
      if (n.type === 'image' && (n.w >= viewW * 1.3 || n.h >= viewH * 1.3)) return true;
      return false;
    });
    const ids = new Set();
    const walk = n => {
      if (ids.has(n.id)) return;
      ids.add(n.id);
      scene.nodes.forEach(c => { if (c.parent === n.id) walk(c); });
    };
    roots.forEach(walk);
    return ids;
  },

  /** 把世界节点恢复到原始设计坐标，并把瓦片节点几何改成真实世界网格。
   *  applyAdapt 会把大背景图当成「满幅背景」拉伸到视口尺寸，这会把 2048×1152
   *  的大地图压扁到 390×867；相机开启时世界必须用固定坐标，故这里按 base 还原。
   *  只改适配后的场景副本，不动 State.project。 */
  applyWorldGeometry(base, adapted, grid) {
    if (!grid) return adapted;
    adapted.__base = base;                          // setupCamera 据此识别世界节点（原始尺寸）
    const baseById = new Map(base.nodes.map(n => [n.id, n]));
    const ids = this.inferWorldIds(base, grid);
    ids.forEach(id => {
      const a = adapted.nodes.find(n => n.id === id);
      const b = baseById.get(id);
      if (a && b) { a.x = b.x; a.y = b.y; a.w = b.w; a.h = b.h; }
    });
    const tm = adapted.nodes.find(n => n.id === grid.tmId);
    if (tm) {
      tm.x = grid.ox; tm.y = grid.oy;
      tm.w = grid.worldW; tm.h = grid.worldH;
      tm.props = Object.assign({}, tm.props, { cell: grid.cell, obstacles: grid.obstacles });
    }
    return adapted;
  },

  /** 视图中心的世界坐标：脚本/摇杆可能把锚点改成中心（pivot=w/2），据此判别 */
  worldCenterOf(rv, node) {
    if (!rv) return null;
    if (rv.pivot && rv.pivot.x > 0) return { x: rv.x, y: rv.y };
    return { x: rv.x + node.w / 2, y: rv.y + node.h / 2 };
  },

  /** 建立相机：把世界节点视图移入 world 容器（保持 z 序），注册每帧边缘跟随。
   *  视口节点（tilemap）本身不移动，只作为寻路网格来源。 */
  setupCamera(scene, layer, grid) {
    if (!grid || !layer || !layer.container || !this.app) return;
    this.teardownCamera(layer);
    const root = layer.container;
    const views = root.__views || new Map();
    const ids = this.inferWorldIds(layer.scene && layer.scene.__base ? layer.scene.__base : scene, grid);
    const wviews = [];
    ids.forEach(id => {
      const v = views.get(id);
      if (v && v.parent === root && id !== grid.tmId) wviews.push(v);
    });
    if (!wviews.length) return;

    const world = new PIXI.Container();
    world.label = 'camera:world';
    // 插到最靠下的世界节点原位置，保持世界与 HUD 的相对层级
    let idx = root.children.length;
    wviews.forEach(v => { const i = root.getChildIndex(v); if (i < idx) idx = i; });
    root.addChildAt(world, idx);
    wviews.forEach(v => world.addChild(v));   // 按原顺序进 world，世界内部 z 序不变

    const role = scene.nodes.find(n => n.id === (this._roleIdOf(scene, grid)) && !n.hidden)
              || scene.nodes.find(n => n.type === 'player' && !n.hidden);
    const rv = role ? views.get(role.id) : null;
    const L = this._adapt || {};
    const viewW = L.cw || State.project.designW || 390;
    const viewH = L.ch || State.project.designH || 867;
    const maxX = Math.max(0, grid.worldW - viewW);
    const maxY = Math.max(0, grid.worldH - viewH);
    const dead = 0.25;                       // 死区：角色进入屏幕 25%~75% 区域才滚动
    const wc = rv ? this.worldCenterOf(rv, role) : { x: viewW / 2, y: viewH / 2 };
    const cam = {
      x: 0, y: 0, world, conf: grid, layer, rv, role,
      wx: wc.x, wy: wc.y, w0x: wc.x, w0y: wc.y,
      maxX, maxY, viewW, viewH, dead,
    };
    cam.x = Math.max(0, Math.min(maxX, wc.x - viewW / 2));
    cam.y = Math.max(0, Math.min(maxY, wc.y - viewH / 2));
    world.x = -cam.x; world.y = -cam.y;
    this._cameras.set(layer.id, cam);

    const tick = () => {
      if (world.destroyed) return;
      if (rv && !rv.destroyed) {
        const c = this.worldCenterOf(rv, role);
        cam.wx = c.x; cam.wy = c.y;
        const dl = viewW * dead, dr = viewW * (1 - dead);
        const dt = viewH * dead, db = viewH * (1 - dead);
        if (c.x - cam.x < dl) cam.x = c.x - dl;
        else if (c.x - cam.x > dr) cam.x = c.x - dr;
        if (c.y - cam.y < dt) cam.y = c.y - dt;
        else if (c.y - cam.y > db) cam.y = c.y - db;
      }
      cam.x = Math.max(0, Math.min(maxX, cam.x));
      cam.y = Math.max(0, Math.min(maxY, cam.y));
      world.x = -cam.x; world.y = -cam.y;
    };
    this.app.ticker.add(tick);
    cam.tick = tick;
  },

  _roleIdOf(scene, grid) {
    const tm = scene.nodes.find(n => n.id === grid.tmId);
    return tm && tm.props && tm.props.bindRole ? tm.props.bindRole : null;
  },

  teardownCamera(layer) {
    const cam = layer && this._cameras.get(layer.id);
    if (!cam) return;
    if (cam.tick && this.app) this.app.ticker.remove(cam.tick);
    this._cameras.delete(layer.id);
  },

  cameraOf(layer) { return layer ? this._cameras.get(layer.id) : null; },
});
