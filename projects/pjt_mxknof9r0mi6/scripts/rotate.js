/* 默认行为脚本：旋转
 * 匀速持续旋转，适合技能特效 / 光环 / 加载图标 */
var el = ctx.el;
if (el) {
  var a = 0;
  ctx.setInterval(function () {
    a = (a + 3) % 360;
    el.style.transform = 'rotate(' + a + 'deg)';
  }, 30);
}
