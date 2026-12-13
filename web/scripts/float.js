/* 默认行为脚本：上下浮动
 * 正弦曲线轻柔浮动，适合悬浮道具 / 宠物 / 提示图标 */
var el = ctx.el;
if (el) {
  var y0 = ctx.node.y, t = 0;
  ctx.setInterval(function () {
    t += 0.06;
    el.style.top = (y0 + Math.sin(t) * 10) + 'px';
  }, 30);
}
