/* 默认行为脚本：RPG-自动寻路（A*）
 * 在「瓦片地图」上用 A* 把本对象（我方）寻路到距离最近的「敌方」格子，
 * 白色虚线标出路径，本对象沿格心匀速走过去。
 * 需要：场景中存在瓦片地图；场景中有战斗标记为「敌方」的对象。
 * 碰撞：优先取本对象内的碰撞体（胶囊/角色碰撞），以其中心为寻路参考且整块碰撞体不能踩在障碍格；无碰撞体时退化为本对象包围盒。 */
var me = ctx.node, scene = ctx.scene, el = ctx.el;
var tiles = (scene.nodes || []).filter(function (n) { return n.type === 'tilemap' && !n.hidden; });
var tm = tiles[0];
if (tm && el) {
  var cell = (tm.props.cell | 0) || 32;
  var cols = Math.max(1, Math.ceil(tm.w / cell));
  var rows = Math.max(1, Math.ceil(tm.h / cell));
  var blocked = {};
  (tm.props.obstacles || []).forEach(function (k) { blocked[k] = 1; });

  // 碰撞体优先：本对象内的胶囊/角色碰撞子节点存在时，以其中心为寻路参考，
  // 且整块碰撞体范围都不能压在障碍格上；无碰撞体时退化为本对象包围盒
  var kids = (scene.nodes || []).filter(function (n) { return n.parent === me.id && !n.hidden; });
  var body = kids.filter(function (n) { return n.type === 'capsule'; })[0]
          || kids.filter(function (n) { return n.type === 'collider'; })[0];
  var cx0, cy0, hw, hh;                          // 碰撞参考中心（舞台坐标）+ 半宽/半高
  if (body) {
    var bp = body.props;
    cx0 = body.x + body.w / 2 + (+bp.centerX || 0);   // Center 偏移同 Unity
    cy0 = body.y + body.h / 2 + (+bp.centerY || 0);
    if (body.type === 'capsule') {                    // 胶囊：半径 r + 高 H（1单位=节点短边）
      var unit = Math.min(body.w, body.h);
      var rr = Math.max(1, (bp.radius != null ? +bp.radius : 0.5) * unit);
      var HH = Math.max((+bp.height || 2) * unit, 2 * rr);
      if (bp.direction === 'x') { hw = HH / 2; hh = rr; }
      else if (bp.direction === 'z') { hw = rr; hh = rr; }
      else { hw = rr; hh = HH / 2; }
    } else {                                          // 角色碰撞（矩形盒）：Size 倍率同 Unity
      hw = body.w * (+bp.sizeX || 1) / 2;
      hh = body.h * (+bp.sizeY || 1) / 2;
    }
  } else {
    cx0 = me.x + me.w / 2; cy0 = me.y + me.h / 2;
    hw = me.w / 2; hh = me.h / 2;
  }
  var SKIN = 1;                                  // 皮肤容差：贴边不算碰撞
  var ehw = Math.max(0, hw - SKIN), ehh = Math.max(0, hh - SKIN);
  var passable = function (c, r) {
    if (blocked[c + ',' + r]) return false;      // 落脚格本身
    if (!body) return true;                      // 无碰撞体：只看落脚格
    // 碰撞中心对齐该格中心时，碰撞体包围盒覆盖的所有格都不能是障碍
    var cx = c * cell + cell / 2, cy = r * cell + cell / 2;   // 相对地图
    var c1 = Math.max(0, Math.floor((cx - ehw) / cell)), c2 = Math.min(cols - 1, Math.floor((cx + ehw) / cell));
    var r1 = Math.max(0, Math.floor((cy - ehh) / cell)), r2 = Math.min(rows - 1, Math.floor((cy + ehh) / cell));
    for (var ci = c1; ci <= c2; ci++) for (var ri = r1; ri <= r2; ri++) if (blocked[ci + ',' + ri]) return false;
    return true;
  };
  var toCell = function (x, y) {
    return {
      c: Math.max(0, Math.min(cols - 1, Math.floor((x - tm.x) / cell))),
      r: Math.max(0, Math.min(rows - 1, Math.floor((y - tm.y) / cell)))
    };
  };

  // A*（4 向，曼哈顿启发）；不可达返回 null
  var astar = function (s, e) {
    var key = function (c, r) { return c + ',' + r; };
    if (!passable(e.c, e.r)) return null;
    if (s.c === e.c && s.r === e.r) return [s];
    var h = function (c, r) { return Math.abs(c - e.c) + Math.abs(r - e.r); };
    var open = [{ c: s.c, r: s.r, g: 0, f: h(s.c, s.r) }];
    var gS = {}; gS[key(s.c, s.r)] = 0;
    var from = {};
    while (open.length) {
      var bi = 0;
      for (var i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      var cur = open.splice(bi, 1)[0];
      if (cur.c === e.c && cur.r === e.r) {
        var path = [], nd = { c: cur.c, r: cur.r };
        while (nd) { path.unshift(nd); nd = from[key(nd.c, nd.r)]; }
        return path;
      }
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var d = 0; d < 4; d++) {
        var c = cur.c + dirs[d][0], r = cur.r + dirs[d][1];
        if (c < 0 || r < 0 || c >= cols || r >= rows || !passable(c, r)) continue;
        var ng = cur.g + 1, k = key(c, r);
        if (gS[k] != null && gS[k] <= ng) continue;
        gS[k] = ng; from[k] = { c: cur.c, r: cur.r };
        open.push({ c: c, r: r, g: ng, f: ng + h(c, r) });
      }
    }
    return null;
  };

  // 起点：碰撞参考中心格
  var start = toCell(cx0, cy0);

  // 敌方对象（战斗标记 enemy）取各自所在格，A* 后选路径最短的可达者
  var enemies = (scene.nodes || []).filter(function (n) {
    return n.props && n.props.faction === 'enemy' && !n.hidden && n.id !== me.id;
  });
  var best = null;
  enemies.forEach(function (en) {
    var goal = toCell(en.x + en.w / 2, en.y + en.h / 2);
    var p = astar(start, goal);
    if (p && p.length > 1 && (!best || p.length < best.length)) best = p;
  });

  if (best) {
    // 路径点（舞台坐标）：当前中心 -> 逐格中心
    var pts = best.map(function (p) {
      return { x: tm.x + p.c * cell + cell / 2, y: tm.y + p.r * cell + cell / 2 };
    });
    pts.unshift({ x: cx0, y: cy0 });

    // 白色虚线画进瓦片地图视图（坐标相对地图，需 PIXI 预览环境）
    // 虚线是调试可视化：只在 IDE 预览里出现。成品运行包由 runtime-boot.js
    // 设置 __GAME_RUNTIME__，此时不画，但寻路与移动逻辑照常执行。
    var tv = ctx.getView ? ctx.getView(tm.id) : null;
    if (tv && ctx.PIXI && !(typeof __GAME_RUNTIME__ !== 'undefined' && __GAME_RUNTIME__)) {
      var g = new ctx.PIXI.Graphics();
      var DASH = 6, GAP = 5;
      for (var i = 0; i < pts.length - 1; i++) {
        var ax = pts[i].x - tm.x, ay = pts[i].y - tm.y;
        var len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
        if (!len) continue;
        var ux = (pts[i + 1].x - pts[i].x) / len, uy = (pts[i + 1].y - pts[i].y) / len;
        for (var dd = 0; dd < len; dd += DASH + GAP) {
          var ee = Math.min(dd + DASH, len);
          g.moveTo(ax + ux * dd, ay + uy * dd).lineTo(ax + ux * ee, ay + uy * ee);
        }
      }
      g.stroke({ width: 2, color: 0xffffff, alpha: 0.9, cap: 'round' });
      tv.addChild(g);
    }

    // 沿路径匀速移动（el 适配器写节点绝对坐标，子节点随容器跟随）
    var SPEED = 3, seg = 0, prog = 0;   // px/帧
    ctx.setInterval(function () {
      var remain = SPEED;
      while (remain > 0 && seg < pts.length - 1) {
        var len = Math.hypot(pts[seg + 1].x - pts[seg].x, pts[seg + 1].y - pts[seg].y) || 1;
        var left = len - prog;
        if (remain >= left) { remain -= left; seg++; prog = 0; }
        else { prog += remain; remain = 0; }
      }
      var px, py;
      if (seg >= pts.length - 1) { px = pts[pts.length - 1].x; py = pts[pts.length - 1].y; }
      else {
        var a = pts[seg], b = pts[seg + 1];
        var k = prog / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
        px = a.x + (b.x - a.x) * k; py = a.y + (b.y - a.y) * k;
      }
      // px,py 为碰撞参考中心；换算回节点左上角写入
      el.style.left = (me.x + (px - cx0)) + 'px';
      el.style.top = (me.y + (py - cy0)) + 'px';
    }, 16);
  }
}
