/* 默认行为脚本：随机游走
 * 在初始位置附近随机挑选目标点平滑移动，适合小怪 / NPC 闲逛 */
var el = ctx.el;
if (el) {
  var x0 = ctx.node.x, y0 = ctx.node.y;
  var x = x0, y = y0, tx = x0, ty = y0;
  // 每 2 秒挑一个新目标点（水平 ±60px，垂直 ±40px）
  ctx.setInterval(function () {
    tx = x0 + (Math.random() * 120 - 60);
    ty = y0 + (Math.random() * 80 - 40);
  }, 2000);
  // 平滑逼近目标
  ctx.setInterval(function () {
    x += (tx - x) * 0.04;
    y += (ty - y) * 0.04;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.transform = tx < x ? 'scaleX(-1)' : '';
  }, 30);
}
