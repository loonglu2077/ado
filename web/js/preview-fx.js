/* =====================================================
 * preview-fx.js —— 预览特效：A* 寻路演示、飘字/刚体物理挂机演示
 * 挂载到 Preview（见 preview.js），A* 核心用共享 PathFind（pathfind.js）
 * ===================================================== */
Object.assign(Preview, {

  /* ================= A* 寻路演示 ================= */
  /** 场景含瓦片地图 +「主角」容器 +「终点」矩形时：A* 避开障碍寻路，
   *  白色虚线标记路径，主角容器沿格心匀速移动到终点格子；
   *  容器内有胶囊碰撞体时以胶囊为碰撞参考：落脚格需保证整个胶囊范围不压障碍 */
  startPathfind(scene, layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const root = layer.container;
    const tm = scene.nodes.find(n => n.type === 'tilemap' && !n.hidden);
    const hero = scene.nodes.find(n => n.type === 'container' && n.name.includes('主角') && !n.hidden);
    const goal = scene.nodes.find(n => n.type === 'rect' && n.name.includes('终点') && !n.hidden);
    if (!tm || !hero || !goal) return;
    const cell = tm.props.cell | 0 || 32;
    const cols = Math.max(1, Math.ceil(tm.w / cell));
    const rows = Math.max(1, Math.ceil(tm.h / cell));
    // 绑定地图资源时以资源数据为准
    const tRef = tm.props.map && State.project.tilemaps ? State.project.tilemaps.find(t => t.id === tm.props.map) : null;
    const blocked = new Set(tRef ? tRef.obstacles : tm.props.obstacles || []);
    // 碰撞参考：主角容器内的胶囊碰撞体优先，无胶囊退化为容器中心点
    const capsule = scene.nodes.find(n => n.type === 'capsule' && n.parent === hero.id && !n.hidden);
    const ref = capsule || hero;
    const cx0 = ref.x + ref.w / 2, cy0 = ref.y + ref.h / 2;
    const SKIN = 1;                        // 皮肤容差：胶囊贴边不算碰撞
    const hw = ref.w / 2 - SKIN, hh = ref.h / 2 - SKIN;
    // 落脚格判定：胶囊中心对齐格心后，胶囊包围盒覆盖的所有格子均不可为障碍
    const passable = (c, r) => {
      if (blocked.has(c + ',' + r)) return false;
      if (!capsule) return true;
      const cx = c * cell + cell / 2, cy = r * cell + cell / 2;   // 相对地图
      const c1 = Math.max(0, Math.floor((cx - hw) / cell)), c2 = Math.min(cols - 1, Math.floor((cx + hw) / cell));
      const r1 = Math.max(0, Math.floor((cy - hh) / cell)), r2 = Math.min(rows - 1, Math.floor((cy + hh) / cell));
      for (let ci = c1; ci <= c2; ci++) for (let ri = r1; ri <= r2; ri++) if (blocked.has(ci + ',' + ri)) return false;
      return true;
    };
    const toCell = (x, y) => ({
      c: Math.max(0, Math.min(cols - 1, Math.floor((x - tm.x) / cell))),
      r: Math.max(0, Math.min(rows - 1, Math.floor((y - tm.y) / cell))),
    });
    const path = PathFind.astar(toCell(cx0, cy0), toCell(goal.x + goal.w / 2, goal.y + goal.h / 2), cols, rows, passable);
    if (!path) { toast('寻路失败：终点被障碍阻断'); return; }
    // 白色虚线画进瓦片地图视图（坐标相对地图，层级在主角下方）
    // 调试可视化：成品运行包（__GAME_RUNTIME__）里不画，但寻路与移动照常
    const tv = PixiRender.getView(root, tm.id);
    const hv = PixiRender.getView(root, hero.id);
    if (!tv || !hv || path.length < 2) return;
    // 路径点：碰撞参考当前中心 -> 逐个格子中心（舞台坐标）
    const pts = path.map(p => ({ x: tm.x + p.c * cell + cell / 2, y: tm.y + p.r * cell + cell / 2 }));
    pts.unshift({ x: cx0, y: cy0 });
    const g = new PIXI.Graphics();
    const DASH = 6, GAP = 5;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i].x - tm.x, ay = pts[i].y - tm.y;
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (!len) continue;
      const ux = (pts[i + 1].x - pts[i].x) / len, uy = (pts[i + 1].y - pts[i].y) / len;
      for (let d = 0; d < len; d += DASH + GAP) {
        const e = Math.min(d + DASH, len);
        g.moveTo(ax + ux * d, ay + uy * d).lineTo(ax + ux * e, ay + uy * e);
      }
    }
    g.stroke({ width: 2, color: 0xffffff, alpha: .9, cap: 'round' });
    if (typeof __GAME_RUNTIME__ === 'undefined' || !__GAME_RUNTIME__) tv.addChild(g);
    else g.destroy();
    // 沿路径匀速移动（子节点随容器视图嵌套跟随）
    const SPEED = 3;                       // px/帧，约 180px/s
    let seg = 0, prog = 0;
    const t = setInterval(() => {
      if (hv.destroyed) return clearInterval(t);
      let remain = SPEED;
      while (remain > 0 && seg < pts.length - 1) {
        const len = Math.hypot(pts[seg + 1].x - pts[seg].x, pts[seg + 1].y - pts[seg].y) || 1;
        const left = len - prog;
        if (remain >= left) { remain -= left; seg++; prog = 0; }
        else { prog += remain; remain = 0; }
      }
      let px, py;
      if (seg >= pts.length - 1) {         // 到达终点格中心
        px = pts[pts.length - 1].x; py = pts[pts.length - 1].y;
        clearInterval(t);
      } else {
        const a = pts[seg], b = pts[seg + 1];
        const k = prog / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
        px = a.x + (b.x - a.x) * k; py = a.y + (b.y - a.y) * k;
      }
      hv.x = hero.x + (px - cx0);
      hv.y = hero.y + (py - cy0);
    }, 16);
    layer.timers.push(t);
  },

  /** 简单挂机演示：飘字、刚体物理 */
  startIdleDemo(scene, layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const root = layer.container;
    // 飘字循环（ticker 补间替代 CSS transition）
    scene.nodes.filter(n => n.type === 'combatpopup' && !n.hidden).forEach(n => {
      const v = PixiRender.getView(root, n.id);
      if (!v || !v.__setText) return;
      const baseY = v.y;   // 嵌套后视图坐标为相对父容器的基准值
      const durMs = Math.max(100, Math.min(60000, (Number(n.props.duration) || 1.2) * 1000));
      let cycleTimer = null;
      const cycle = () => {
        if (v.destroyed) return;
        v.y = baseY;
        v.alpha = 1;
        const t0 = performance.now();
        const anim = setInterval(() => {
          if (v.destroyed) return clearInterval(anim);
          const t = (performance.now() - t0) / durMs;
          if (t >= 1) { v.y = baseY - 50; v.alpha = 0; clearInterval(anim); return; }
          v.y = baseY - 50 * (1 - Math.pow(1 - t, 3));   // ease-out
          v.alpha = 1 - t;
        }, 16);
        layer.timers.push(anim);
        cycleTimer = setTimeout(cycle, durMs + 300);
        layer.timers.push(cycleTimer);
      };
      cycle();
    });

    // 刚体物理模拟（Unity 规则：重力/阻力/运动学/冻结约束 + 与碰撞体交互）
    // 碰撞体列表：中心偏移/大小倍率换算成舞台 AABB（同 Unity Center/Size）
    const colliders = scene.nodes.filter(n => n.type === 'collider' && !n.hidden).map(n => {
      const w = n.w * (+n.props.sizeX || 1), h = n.h * (+n.props.sizeY || 1);
      return {
        node: n, shape: 'box',
        left: n.x + n.w / 2 + (+n.props.centerX || 0) - w / 2,
        top:  n.y + n.h / 2 + (+n.props.centerY || 0) - h / 2,
        w, h,
        trigger: !!n.props.isTrigger,
        material: n.props.material || ''
      };
    });
    // 胶囊碰撞体：线段+半径（同 Unity Capsule Collider Center/Radius/Height/Direction，1单位=节点短边）
    scene.nodes.filter(n => n.type === 'capsule' && !n.hidden).forEach(n => {
      const p = n.props, unit = Math.min(n.w, n.h);
      const r = Math.max(1, (p.radius != null ? +p.radius : 0.5) * unit);
      const H = Math.max((+p.height || 2) * unit, 2 * r);
      const half = H / 2 - r;                        // 轴线段半长
      const cx = n.x + n.w / 2 + (+p.centerX || 0);
      const cy = n.y + n.h / 2 + (+p.centerY || 0);
      let ax = cx, ay = cy, bx = cx, by = cy;        // 轴线段两端（Z 轴投影为点=圆）
      if (p.direction === 'x') { ax -= half; bx += half; }
      else if (p.direction !== 'z') { ay -= half; by += half; }
      colliders.push({
        node: n, shape: 'capsule', ax, ay, bx, by, r,
        trigger: !!p.isTrigger,
        material: p.material || ''
      });
    });
    scene.nodes.filter(n => n.type === 'rigidbody' && !n.hidden).forEach(n => {
      const v = PixiRender.getView(root, n.id);
      if (!v) return;
      const p = n.props;
      if (p.isKinematic) return;                 // 运动学刚体不受物理驱动
      const G = 980;                             // 重力加速度 px/s²（对应 Unity 9.8m/s²）
      const dt = 0.016;
      // 舞台底/右墙取实际画布（expand 模式下画布可能大于设计尺寸）
      const A = this._adapt;
      const floor = A ? A.ch : State.project.designH;
      const wallR = A ? A.cw : State.project.designW;
      let x = n.x, y = n.y, vx = 0, vy = 0, sleep = false;
      const offX = v.x - n.x, offY = v.y - n.y;   // 嵌套后视图相对坐标与数据绝对坐标的偏移
      const entered = new Set();                 // 已进入的触发器（OnTriggerEnter 只派发一次）
      layer.timers.push(setInterval(() => {
        if (sleep || v.destroyed) return;
        if (p.useGravity && !p.freezePY) vy += G * dt;
        // 线性阻力（同 Unity：v *= 1/(1+drag*dt)）
        const k = 1 / (1 + Math.max(0, +p.drag || 0) * dt);
        vx *= k; vy *= k;
        if (!p.freezePX) x += vx * dt;
        if (!p.freezePY) y += vy * dt;
        let grounded = false;
        // 与碰撞体交互（盒体 AABB 最小穿透轴分离 / 胶囊最近点法；触发器穿透并派发事件）
        colliders.forEach(c => {
          if (c.shape === 'capsule') {
            // 刚体 AABB 中心在胶囊轴线段上的最近点 → 以该点为圆心 r 为半径按圆处理
            const rcx = x + n.w / 2, rcy = y + n.h / 2;
            const abx = c.bx - c.ax, aby = c.by - c.ay;
            const len2 = abx * abx + aby * aby;
            const t = len2 ? Math.max(0, Math.min(1, ((rcx - c.ax) * abx + (rcy - c.ay) * aby) / len2)) : 0;
            const scx = c.ax + abx * t, scy = c.ay + aby * t;   // 胶囊面圆心
            // 刚体矩形上离圆心最近的点
            const qx = Math.max(x, Math.min(scx, x + n.w));
            const qy = Math.max(y, Math.min(scy, y + n.h));
            let dx = qx - scx, dy = qy - scy;
            let dist = Math.hypot(dx, dy);
            const overlap = dist < c.r;
            if (c.trigger) {
              if (overlap && !entered.has(c.node.id)) { entered.add(c.node.id); toast('OnTriggerEnter: ' + c.node.name); }
              else if (!overlap && entered.has(c.node.id)) { entered.delete(c.node.id); toast('OnTriggerExit: ' + c.node.name); }
              return;
            }
            if (!overlap) return;
            if (dist < 0.0001) { dx = 0; dy = -1; dist = 1; }   // 圆心恰在矩形内兜底
            const nlx = dx / dist, nly = dy / dist;             // 从胶囊指向刚体的单位法线
            const push = c.r - dist;
            x += nlx * push; y += nly * push;                   // 沿法线推出穿透
            const bounce = c.material === 'bouncy' ? 0.6 : 0;
            const vn = vx * nlx + vy * nly;                     // 法向速度分量
            if (vn < 0) { vx -= (1 + bounce) * vn * nlx; vy -= (1 + bounce) * vn * nly; }
            if (nly < -0.5) {                                   // 法线朝上：着地+摩擦（冰面除外）
              if (Math.abs(vy) < 30) grounded = true;
              if (c.material !== 'icy') vx *= 0.9;
            }
            return;
          }
          const overlap = x < c.left + c.w && x + n.w > c.left && y < c.top + c.h && y + n.h > c.top;
          if (c.trigger) {
            if (overlap && !entered.has(c.node.id)) { entered.add(c.node.id); toast('OnTriggerEnter: ' + c.node.name); }
            else if (!overlap && entered.has(c.node.id)) { entered.delete(c.node.id); toast('OnTriggerExit: ' + c.node.name); }
            return;
          }
          if (!overlap) return;
          const px = Math.min(x + n.w - c.left, c.left + c.w - x);
          const py = Math.min(y + n.h - c.top, c.top + c.h - y);
          const bounce = c.material === 'bouncy' ? 0.6 : 0;   // 弹性材质恢复系数
          if (py <= px) {
            if (y + n.h / 2 < c.top + c.h / 2) {            // 从上方落到碰撞体顶面
              y = c.top - n.h;
              vy = bounce && Math.abs(vy) > 30 ? -Math.abs(vy) * bounce : 0;
              if (vy === 0) grounded = true;
              if (c.material !== 'icy') vx *= 0.9;          // 冰面无摩擦，其余顶面有摩擦
            } else { y = c.top + c.h; vy = bounce ? Math.abs(vy) * bounce : 0; }
          } else {
            x = x + n.w / 2 < c.left + c.w / 2 ? c.left - n.w : c.left + c.w;
            vx = bounce ? -vx * bounce : 0;
          }
        });
        // 与舞台边界碰撞：停住（无弹性材质不反弹）
        if (y + n.h >= floor) { y = floor - n.h; vy = 0; grounded = true; }
        if (y < 0) { y = 0; vy = 0; }
        if (x < 0) { x = 0; vx = 0; }
        if (x + n.w > wallR) { x = wallR - n.w; vx = 0; }
        v.x = x + offX;
        v.y = y + offY;
        // 支撑面上静止 → 休眠（Unity 刚体 sleep 机制）
        if (grounded && Math.abs(vx) < 1 && Math.abs(vy) < 1) sleep = true;
      }, 16));
    });
  },

});
