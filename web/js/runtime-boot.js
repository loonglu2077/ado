/* =====================================================
 * runtime-boot.js —— 游戏运行包的最小环境
 *
 * 这个文件只出现在导出的产物里（单文件 HTML / ZIP），IDE 自身不加载它：
 * IDE 里有完整的 state.js，其中同名实现带编辑器所需的额外逻辑
 * （dirty 标记、自动保存、选中态等）。两套实现同时加载会因
 * `const State` 重复声明而直接报错，所以必须二选一。
 *
 * 导出时它被内联进产物，位置在工程数据之后、引擎脚本之前。
 * 产物与 IDE 预览的行为差异就只在这里，改这个文件即可同时影响两者。
 *
 * 顺序约束：State 必须最先建立，sceneByName/startScene 依赖它。
 * ===================================================== */

/* eslint-disable no-unused-vars */

// 成品运行标记：本文件只在导出的游戏包里出现，IDE 预览不加载它，
// 所以这个全局量是「当前是成品运行」的可靠判据。用于让调试可视化
// （寻路虚线等）只在 IDE 里出现，不进玩家看到的画面。
// 与 pixi-render.js 的 runMode 不同：runMode 在 IDE 预览里也是 true，
// 无法区分「IDE 内预览」与「导出后的成品」。
var __GAME_RUNTIME__ = true;

// 工程数据由调用方注入：单文件产物直接内联，ZIP/HTTP 产物随后 fetch 填充
const State = { project: null };

function sceneByName(name) {
  return State.project.scenes.find(s => s.name === name) || null;
}

function startScene() {
  return State.project.scenes.find(s => s.isStart) || State.project.scenes[0];
}

let __toastTimer = null;
function toast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(__toastTimer);
  __toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 1800);
}
