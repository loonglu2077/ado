/* 默认行为脚本：缩放脉冲
 * 心跳式缩放，适合按钮引导 / 强化提示 / Boss 出场 */
var el = ctx.el;
if (el) {
  var t = 0;
  ctx.setInterval(function () {
    t += 0.1;
    var k = 1 + Math.sin(t) * 0.08;
    el.style.transform = 'scale(' + k.toFixed(3) + ')';
  }, 30);
}
