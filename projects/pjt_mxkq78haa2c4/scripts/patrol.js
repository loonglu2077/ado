/* 默认行为脚本：巡逻往返
 * 左右往返移动，并朝移动方向翻转 */
var el = ctx.el;
if (el) {
  var x0 = ctx.node.x, dir = 1, range = 80, step = 2, offset = 0;
  ctx.setInterval(function () {
    offset += step * dir;
    if (offset > range || offset < -range) dir = -dir;
    el.style.left = (x0 + offset) + 'px';
    el.style.transform = dir < 0 ? 'scaleX(-1)' : '';
  }, 30);
}
