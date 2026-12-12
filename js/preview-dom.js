/* =====================================================
 * preview-dom.js —— 运行预览（DOM 版）：仅供 APK 单文件导出内联使用，
 *                    编辑器内预览已改用 PIXI 版 preview.js
 * ===================================================== */

const Preview = {
  curSceneId: null,
  timers: [],
  vars: {},                 // 全局变量运行时快照（一次预览会话内跨场景共享）

  open(sceneId) {
    this.curSceneId = sceneId || startScene().id;
    this.initVars();
    document.getElementById('previewMask').classList.remove('hidden');
    this.renderScene();
  },

  /** 从工程变量表初始化运行时变量（数字自动转 number） */
  initVars() {
    this.vars = {};
    (State.project.variables || []).forEach(v => {
      const num = Number(v.value);
      this.vars[v.name] = (v.value !== '' && v.value != null && !isNaN(num)) ? num : (v.value || '');
    });
  },

  close() {
    this.clearTimers();
    document.getElementById('previewMask').classList.add('hidden');
  },

  clearTimers() {
    this.timers.forEach(t => clearInterval(t));
    this.timers.length = 0;
  },

  renderScene() {
    this.clearTimers();
    const p = State.project;
    const scene = p.scenes.find(s => s.id === this.curSceneId) || p.scenes[0];
    const titleEl = document.getElementById('previewTitle');   // 全屏预览已无标题栏，存在时才更新
    if (titleEl) titleEl.textContent = '预览 · ' + scene.name + '（' + p.designW + '×' + p.designH + '）';

    const stage = document.getElementById('previewStage');
    renderSceneInto(stage, scene, true);
    this.fitStage();

    this.bindInteractions(stage, scene);
    this.startIdleDemo(stage, scene);
    this.runScripts(stage, scene);
    this.bindVarTexts(stage, scene);
  },

  /** 文字里的 {变量名} 实时替换为全局变量当前值（脚本改 ctx.vars 后界面自动刷新） */
  bindVarTexts(stage, scene) {
    const SELS = { label: '.w-label', button: '.w-button', combatpopup: '.w-combatpopup', infodialog: '.w-infodialog' };
    const watchers = [];
    scene.nodes.forEach(node => {
      const sel = SELS[node.type];
      if (!sel || node.hidden) return;
      const tpl = String(node.props.text || '');
      if (!/\{[^{}]+\}/.test(tpl)) return;
      const el = stage.querySelector(`.node[data-id="${node.id}"] ${sel}`);
      if (el) watchers.push({ el, tpl, html: node.type === 'infodialog' });
    });
    if (!watchers.length) return;
    const apply = () => watchers.forEach(w => {
      const txt = w.tpl.replace(/\{([^{}]+)\}/g, (m, k) => this.vars[k] !== undefined ? this.vars[k] : m);
      if (w.html) w.el.innerHTML = escapeHTML(txt).replace(/\n/g, '<br>');
      else if (w.el.textContent !== txt) w.el.textContent = txt;
    });
    apply();
    this.timers.push(setInterval(apply, 200));
  },

  /** 运行动画节点绑定的行为脚本（ctx 提供节点/DOM/场景上下文） */
  runScripts(stage, scene) {
    const list = State.project.scripts || [];
    scene.nodes.forEach(node => {
      if (node.type !== 'sprite' || node.hidden || !node.props.script) return;
      const s = list.find(x => x.id === node.props.script);
      if (!s) return;
      const el = stage.querySelector(`.node[data-id="${node.id}"]`);
      // ctx.setInterval 注册的定时器随场景切换/关闭预览自动回收
      const addTimer = (fn, ms) => { const t = setInterval(fn, ms); this.timers.push(t); return t; };
      try {
        new Function('ctx', s.code)({ node, el, scene, project: State.project, vars: this.vars, db: State.project.db, setInterval: addTimer, toast });
      } catch (err) {
        console.warn('行为脚本执行出错：' + s.name, err);
        toast('行为脚本出错：' + s.name);
      }
    });
  },

  /** 等比缩放舞台铺满视口（手机竖版全屏，无标题栏），保持居中 */
  fitStage() {
    const p = State.project;
    const stage = document.getElementById('previewStage');
    const wrap = document.getElementById('previewStageWrap');
    // 可用空间：整个浏览器视口，内容等比缩放居中，两侧/上下留黑边
    const k = Math.min(window.innerWidth / p.designW, window.innerHeight / p.designH);
    stage.style.transform = `scale(${k})`;
    // 外层容器精确等于缩放后尺寸，避免留黑边或裁切
    wrap.style.width = Math.round(p.designW * k) + 'px';
    wrap.style.height = Math.round(p.designH * k) + 'px';
  },

  /** 绑定按钮 / 导航 / 页签交互 */
  bindInteractions(stage, scene) {
    stage.querySelectorAll('.node').forEach(el => {
      const node = scene.nodes.find(n => n.id === el.dataset.id);
      if (!node) return;

      if (node.type === 'button') {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
          const act = node.props.action;
          if (act === 'goto' && node.props.gotoScene) {
            const target = sceneByName(node.props.gotoScene);
            if (target) { this.curSceneId = target.id; this.renderScene(); }
            else toast('目标场景不存在：' + node.props.gotoScene);
          } else if (act === 'toast') {
            toast(node.props.text || '按钮点击');
          } else {
            toast('点击了「' + (node.props.text || node.name) + '」');
          }
        });
      }

      if (node.type === 'navbar') {
        el.style.cursor = 'pointer';
        el.querySelectorAll('.nv').forEach(nv => {
          nv.style.pointerEvents = 'auto';
          nv.addEventListener('click', () => {
            const name = nv.textContent.trim();
            // 尝试跳到同名场景（如 背包/商城→商店）
            const target = sceneByName(name) || sceneByName(name === '商城' ? '商店' : name === '首页' ? '主界面' : name);
            if (target) { this.curSceneId = target.id; this.renderScene(); }
            else {
              el.querySelectorAll('.nv').forEach(x => x.classList.remove('on'));
              nv.classList.add('on');
              toast('导航：' + name);
            }
          });
        });
        // navbar 内部要能接收点击
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
      }

      if (node.type === 'tabs') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        el.querySelectorAll('.tab').forEach(tab => {
          tab.style.pointerEvents = 'auto';
          tab.style.cursor = 'pointer';
          tab.addEventListener('click', () => {
            el.querySelectorAll('.tab').forEach(x => x.classList.remove('on'));
            tab.classList.add('on');
          });
        });
      }

      if (node.type === 'chatbox') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        const tabsEl = el.querySelector('.cb-tabs');
        const body = el.querySelector('.cb-body');
        const hint = el.querySelector('.cb-hint');
        const sendBtn = el.querySelector('.cb-send');
        if (!tabsEl || !body) return;

        const tabEls = [...tabsEl.querySelectorAll('.cb-tab')];
        const tabNames = tabEls.map(t => t.textContent.trim());
        const fs = Math.max(8, node.props.size | 0 || 14);
        // 频道色：常见频道固定色，其余按序取调色板（与 PIXI 版一致）
        const FIXED = Object.assign({}, WIDGET_DEMO.chatColors);
        const PAL = ['#6fb7ff', '#ff9ad5', '#8fe08f', '#f0a35e', '#b892ff', '#5fd4c9'];
        let pi = 0;
        const chColor = name => FIXED[name] || (FIXED[name] = PAL[pi++ % PAL.length]);

        // 消息状态：一次渲染会话内持有（切场景重建，与 PIXI 版一致）
        const st = { active: 0, msgs: (WIDGET_DEMO.chatMsgs || []).map(m => ({ ch: m.ch, text: m.text })) };

        const renderMsgs = () => {
          // 首个频道视为综合频道显示全部，其余按频道名过滤
          const cur = tabNames[st.active];
          const list = st.active === 0 ? st.msgs : st.msgs.filter(m => m.ch === cur);
          body.innerHTML = list.map(m => `<div class="cb-msg"><span style="color:${chColor(m.ch)}">【${escapeHTML(m.ch)}】</span>${richTextToHTML(bbToMarkup(m.text), { color: '#d8dce6', size: fs })}</div>`).join('');
          body.scrollTop = body.scrollHeight;   // 自动滚到最新消息
        };
        const addMessage = text => {
          const ch = tabNames[st.active] || '综合';
          st.msgs.push({ ch, text: String(text) });
          // 每个频道最多保留 30 条，超出时淘汰该频道最旧的一条
          let cnt = 0;
          for (const m of st.msgs) if (m.ch === ch) cnt++;
          if (cnt > 30) st.msgs.splice(st.msgs.findIndex(m => m.ch === ch), 1);
          renderMsgs();
        };

        tabEls.forEach((t, i) => {
          t.style.pointerEvents = 'auto';
          t.style.cursor = 'pointer';
          t.addEventListener('click', () => {
            if (i === st.active) return;
            st.active = i;
            tabEls.forEach(x => x.classList.remove('on'));
            t.classList.add('on');
            renderMsgs();
          });
        });

        // 输入栏：静态提示换成真实输入框，Enter / 纸飞机发送
        if (hint) {
          const input = document.createElement('input');
          input.type = 'text';
          input.placeholder = '按 Enter 输入消息';
          Object.assign(input.style, {
            flex: '1 1 auto', minWidth: 0, background: 'transparent', border: 'none',
            outline: 'none', color: '#d8dce6', caretColor: '#d8dce6', font: 'inherit', padding: '0',
          });
          hint.replaceWith(input);
          const send = () => {
            const s = input.value.trim();
            if (!s) return;
            addMessage(s);
            input.value = '';
            input.focus();
          };
          input.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
          if (sendBtn) {
            sendBtn.style.cursor = 'pointer';
            sendBtn.style.pointerEvents = 'auto';
            sendBtn.addEventListener('click', send);
          }
        }
      }

      if (node.type === 'input') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        const box = el.querySelector('.w-input');
        if (box) {
          // 运行模式下替换为真实输入框
          box.innerHTML = '';
          const input = document.createElement('input');
          input.type = 'text';
          input.placeholder = node.props.placeholder || '';
          box.appendChild(input);
        }
      }

      if (node.type === 'slider') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        const track = el.querySelector('.track');
        const fill = el.querySelector('.fill');
        const thumb = el.querySelector('.thumb');
        if (track) {
          track.style.cursor = 'pointer';
          const setByX = clientX => {
            const rect = track.getBoundingClientRect();
            // rect 与 clientX 同为屏幕坐标，百分比天然不受舞台缩放影响
            const v = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
            if (fill) fill.style.width = v + '%';
            if (thumb) thumb.style.left = v + '%';
          };
          const onMove = e => setByX((e.touches ? e.touches[0] : e).clientX);
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('touchend', onUp);
          };
          const onDown = e => {
            e.preventDefault();
            onMove(e);
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onUp);
          };
          track.addEventListener('mousedown', onDown);
          track.addEventListener('touchstart', onDown, { passive: false });
        }
      }

      if (node.type === 'bag') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        const scroll = el.querySelector('.bag-scroll');
        const grid = el.querySelector('.bag-grid');
        if (scroll && grid) {
          scroll.style.pointerEvents = 'auto';
          scroll.style.cursor = 'grab';
          let offset = 0;      // 当前位移（负值向上滚）
          let min = 0;         // 最小位移（滚到底）
          let startY = 0, startOffset = 0, dragging = false, lastY = 0, lastT = 0, vel = 0;
          let animTimer = 0, wheelTo = 0;

          const measure = () => {
            // 内容高于可视区才可滚动；min 为负
            min = Math.min(0, scroll.clientHeight - grid.scrollHeight);
          };
          const apply = () => { grid.style.transform = `translateY(${offset}px)`; };
          const clampReboundTarget = () => Math.max(min, Math.min(0, offset));
          const stopAnim = () => { if (animTimer) { clearInterval(animTimer); animTimer = 0; } };

          // 回弹：交给 CSS 过渡完成，丝滑且松手即刻响应
          const rebound = () => {
            const target = clampReboundTarget();
            if (Math.abs(target - offset) < 0.5) { offset = target; apply(); return; }
            offset = target;
            grid.style.transition = 'transform .25s cubic-bezier(.17,.89,.32,1.18)';
            grid.style.transform = `translateY(${target}px)`;
            setTimeout(() => { grid.style.transition = 'none'; }, 280);
          };

          // 惯性滑动（setInterval 驱动），触边按速度过冲后交给 CSS 回弹
          const step = () => {
            if (dragging || !document.body.contains(grid)) return stopAnim();
            if (Math.abs(vel) <= 0.1) { stopAnim(); return rebound(); }
            offset += vel;
            vel *= 0.94;
            if (offset > 0 || offset < min) {
              // 按剩余速度过冲一小段，制造弹出边界的手感
              const over = Math.min(40, Math.abs(vel) * 3);
              offset = offset > 0 ? Math.min(offset, over) : Math.max(offset, min - over);
              stopAnim();
              apply();
              setTimeout(rebound, 50);   // 先画出过冲位置再回弹
              return;
            }
            apply();
          };
          const kick = () => { if (!animTimer) animTimer = setInterval(step, 16); };

          const getY = e => (e.touches ? e.touches[0] : e).clientY;
          const onMove = e => {
            if (!dragging) return;
            e.preventDefault();
            const y = getY(e);
            // 舞台可能被缩放：用缩放系数换算屏幕位移到舞台位移
            const k = grid.getBoundingClientRect().height / grid.scrollHeight || 1;
            let next = startOffset + (y - startY) / (k || 1);
            // 越界时增加阻尼，产生橡皮筋手感
            if (next > 0) next = next * 0.35;
            else if (next < min) next = min + (next - min) * 0.35;
            offset = next;
            const now = performance.now();
            if (now - lastT > 0) vel = (y - lastY) / (k || 1) / (now - lastT) * 16;
            lastY = y; lastT = now;
            apply();
          };
          const onUp = () => {
            if (!dragging) return;
            dragging = false;
            scroll.style.cursor = 'grab';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('touchend', onUp);
            // 越界立即回弹，否则进入惯性滑动
            if (offset > 0 || offset < min) rebound(); else kick();
          };
          const onDown = e => {
            measure();
            if (min >= 0) return;   // 内容未超出，无需滚动
            dragging = true;
            stopAnim();
            grid.style.transition = 'none';
            scroll.style.cursor = 'grabbing';
            startY = lastY = getY(e);
            startOffset = offset;
            lastT = performance.now();
            vel = 0;
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onUp);
          };
          scroll.addEventListener('mousedown', onDown);
          scroll.addEventListener('touchstart', onDown, { passive: false });

          // 鼠标滚轮上下滑动（越界同样回弹）
          scroll.addEventListener('wheel', e => {
            measure();
            if (min >= 0) return;
            e.preventDefault();
            let next = offset - e.deltaY;
            // 越界阻尼，最多超出 50px
            if (next > 0) next = Math.min(50, next * 0.35);
            else if (next < min) next = min + Math.max(-50, (next - min) * 0.35);
            offset = next;
            vel = 0;
            grid.style.transition = 'none';
            apply();
            // 停止滚动 90ms 后若越界则回弹
            clearTimeout(wheelTo);
            wheelTo = setTimeout(rebound, 90);
          }, { passive: false });

          // 点击格子高亮（背包选中功能）
          grid.querySelectorAll('.cell').forEach(cell => {
            cell.addEventListener('click', () => {
              if (Math.abs(offset - startOffset) > 4) return;  // 拖动时不触发选中
              grid.querySelectorAll('.cell').forEach(c => c.classList.remove('on'));
              cell.classList.add('on');
              const it = cell.querySelector('.it');
              if (it) toast(it.dataset.name + ' ×' + it.dataset.cnt);
            });
          });
        }
      }

      // 横向列表：运行模式下仅左右滑动，边界回弹（CSS 过渡，丝滑）
      if (node.type === 'hlist') {
        const inner = el.querySelector('.node-inner');
        if (inner) inner.style.pointerEvents = 'auto';
        const scroll = el.querySelector('.hlist-scroll');
        const track = el.querySelector('.hlist-track');
        if (scroll && track) {
          scroll.style.pointerEvents = 'auto';
          scroll.style.cursor = 'grab';
          let offset = 0;      // 当前位移（负值向左滚）
          let min = 0;         // 最小位移（滚到最右）
          let startX = 0, startOffset = 0, dragging = false, lastX = 0, lastT = 0, vel = 0;
          let animTimer = 0, wheelTo = 0;

          const measure = () => {
            // 内容宽于可视区才可滚动；min 为负
            min = Math.min(0, scroll.clientWidth - track.scrollWidth);
          };
          const apply = () => { track.style.transform = `translateX(${offset}px)`; };
          const clampReboundTarget = () => Math.max(min, Math.min(0, offset));
          const stopAnim = () => { if (animTimer) { clearInterval(animTimer); animTimer = 0; } };

          // 回弹：交给 CSS 过渡完成，丝滑且松手即刻响应
          const rebound = () => {
            const target = clampReboundTarget();
            if (Math.abs(target - offset) < 0.5) { offset = target; apply(); return; }
            offset = target;
            track.style.transition = 'transform .25s cubic-bezier(.17,.89,.32,1.18)';
            track.style.transform = `translateX(${target}px)`;
            setTimeout(() => { track.style.transition = 'none'; }, 280);
          };

          // 惯性滑动（setInterval 驱动），触边按速度过冲后交给 CSS 回弹
          const step = () => {
            if (dragging || !document.body.contains(track)) return stopAnim();
            if (Math.abs(vel) <= 0.1) { stopAnim(); return rebound(); }
            offset += vel;
            vel *= 0.94;
            if (offset > 0 || offset < min) {
              const over = Math.min(40, Math.abs(vel) * 3);
              offset = offset > 0 ? Math.min(offset, over) : Math.max(offset, min - over);
              stopAnim();
              apply();
              setTimeout(rebound, 50);   // 先画出过冲位置再回弹
              return;
            }
            apply();
          };
          const kick = () => { if (!animTimer) animTimer = setInterval(step, 16); };

          const getX = e => (e.touches ? e.touches[0] : e).clientX;
          const onMove = e => {
            if (!dragging) return;
            e.preventDefault();
            const x = getX(e);
            // 舞台可能被缩放：用缩放系数换算屏幕位移到舞台位移
            const k = track.getBoundingClientRect().width / track.scrollWidth || 1;
            let next = startOffset + (x - startX) / (k || 1);
            // 越界时增加阻尼，产生橡皮筋手感
            if (next > 0) next = next * 0.35;
            else if (next < min) next = min + (next - min) * 0.35;
            offset = next;
            const now = performance.now();
            if (now - lastT > 0) vel = (x - lastX) / (k || 1) / (now - lastT) * 16;
            lastX = x; lastT = now;
            apply();
          };
          const onUp = () => {
            if (!dragging) return;
            dragging = false;
            scroll.style.cursor = 'grab';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('touchend', onUp);
            // 越界立即回弹，否则进入惯性滑动
            if (offset > 0 || offset < min) rebound(); else kick();
          };
          const onDown = e => {
            measure();
            if (min >= 0) return;   // 内容未超出，无需滚动
            dragging = true;
            stopAnim();
            track.style.transition = 'none';
            scroll.style.cursor = 'grabbing';
            startX = lastX = getX(e);
            startOffset = offset;
            lastT = performance.now();
            vel = 0;
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            window.addEventListener('touchmove', onMove, { passive: false });
            window.addEventListener('touchend', onUp);
          };
          scroll.addEventListener('mousedown', onDown);
          scroll.addEventListener('touchstart', onDown, { passive: false });

          // 鼠标滚轮左右滑动（纵向滚轮映射为横向，越界同样回弹）
          scroll.addEventListener('wheel', e => {
            measure();
            if (min >= 0) return;
            e.preventDefault();
            let next = offset - (e.deltaX || e.deltaY);
            // 越界阻尼，最多超出 50px
            if (next > 0) next = Math.min(50, next * 0.35);
            else if (next < min) next = min + Math.max(-50, (next - min) * 0.35);
            offset = next;
            vel = 0;
            track.style.transition = 'none';
            apply();
            // 停止滚动 90ms 后若越界则回弹
            clearTimeout(wheelTo);
            wheelTo = setTimeout(rebound, 90);
          }, { passive: false });

          // 点击格子高亮选中
          track.querySelectorAll('.cell').forEach(cell => {
            cell.addEventListener('click', () => {
              if (Math.abs(offset - startOffset) > 4) return;  // 拖动时不触发选中
              track.querySelectorAll('.cell').forEach(c => c.classList.remove('on'));
              cell.classList.add('on');
              toast(cell.dataset.name);
            });
          });
        }
      }
    });
  },

  /** 简单挂机演示：角色移动、飘字、血条波动 */
  startIdleDemo(stage, scene) {
    // 飘字循环
    scene.nodes.filter(n => n.type === 'combatpopup').forEach(n => {
      const el = stage.querySelector(`.node[data-id="${n.id}"]`);
      if (!el) return;
      this.timers.push(setInterval(() => {
        el.style.transition = 'none';
        el.style.top = n.y + 'px';
        el.style.opacity = '1';
        const inner = el.querySelector('.w-combatpopup');
        if (inner) inner.textContent = '-' + (80 + Math.floor(Math.random() * 120));
        requestAnimationFrame(() => {
          el.style.transition = 'top 1.2s ease-out, opacity 1.2s';
          el.style.top = (n.y - 50) + 'px';
          el.style.opacity = '0';
        });
      }, 1500));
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
    scene.nodes.filter(n => n.type === 'rigidbody').forEach(n => {
      const el = stage.querySelector(`.node[data-id="${n.id}"]`);
      if (!el) return;
      const p = n.props;
      if (p.isKinematic) return;                 // 运动学刚体不受物理驱动
      const G = 980;                             // 重力加速度 px/s²（对应 Unity 9.8m/s²）
      const dt = 0.016;
      const floor = State.project.designH;       // 舞台底为地面
      const wallR = State.project.designW;
      let x = n.x, y = n.y, vx = 0, vy = 0, sleep = false;
      const entered = new Set();                 // 已进入的触发器（OnTriggerEnter 只派发一次）
      this.timers.push(setInterval(() => {
        if (sleep) return;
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
        el.style.left = x + 'px';
        el.style.top = y + 'px';
        // 支撑面上静止 → 休眠（Unity 刚体 sleep 机制）
        if (grounded && Math.abs(vx) < 1 && Math.abs(vy) < 1) sleep = true;
      }, 16));
    });
  },

  init() {
    // 关闭钮仅 IDE 预览遮罩有（悬浮 fab）；运行包无此元素，存在才绑定
    const fab = document.getElementById('btnClosePreview');
    if (fab) fab.addEventListener('click', () => this.close());
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !document.getElementById('previewMask').classList.contains('hidden')) {
        this.close();
      }
    });
    // 浏览器窗口变化时重新贴合
    window.addEventListener('resize', () => {
      if (!document.getElementById('previewMask').classList.contains('hidden')) this.fitStage();
    });
  },
};
