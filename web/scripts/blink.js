/* 默认行为脚本：闪烁
 * 透明度呼吸式闪烁，适合警示 / 可拾取物 / 新手引导高亮 */
var el = ctx.el;
if (el) {
  var t = 0;
  ctx.setInterval(function () {
    t += 0.12;
    el.style.opacity = 0.35 + (Math.sin(t) + 1) / 2 * 0.65;
  }, 30);
}
