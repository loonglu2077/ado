/* =====================================================
 * A* 网格寻路（预览寻路演示与行为脚本共用的通用实现）
 * PathFind.astar(s, e, cols, rows, passable)
 *   s / e   : { c, r } 起点、终点格坐标
 *   cols/rows: 网格列数、行数
 *   passable(c, r): 判定格子可通行；返回 true/false
 *   返回：格子序列 [{c,r}...] 或 null（不可达）
 * 4 向移动、曼哈顿启发。
 * ===================================================== */
const PathFind = {
  astar(s, e, cols, rows, passable) {
    const key = (c, r) => c + ',' + r;
    if (!passable(e.c, e.r)) return null;
    if (s.c === e.c && s.r === e.r) return [s];
    const h = (c, r) => Math.abs(c - e.c) + Math.abs(r - e.r);
    const open = [{ c: s.c, r: s.r, g: 0, f: h(s.c, s.r) }];
    const gScore = new Map([[key(s.c, s.r), 0]]);
    const from = new Map();
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur.c === e.c && cur.r === e.r) {
        const path = [];
        let node = { c: cur.c, r: cur.r };
        while (node) { path.unshift(node); node = from.get(key(node.c, node.r)); }
        return path;
      }
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = cur.c + dc, r = cur.r + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows || !passable(c, r)) continue;
        const ng = cur.g + 1, k = key(c, r);
        if (gScore.has(k) && gScore.get(k) <= ng) continue;
        gScore.set(k, ng);
        from.set(k, { c: cur.c, r: cur.r });
        open.push({ c, r, g: ng, f: ng + h(c, r) });
      }
    }
    return null;
  },
};
