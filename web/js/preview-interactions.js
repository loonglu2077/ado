/* =====================================================
 * preview-interactions.js —— 预览交互：DOM 适配层、输入框定位、
 *                             惯性滚动、按钮/导航/页签/滑块/背包等 PIXI 交互
 * 挂载到 Preview（见 preview.js）
 * ===================================================== */
Object.assign(Preview, {

  /** 行为脚本 DOM 兼容层：ctx.el.style 写操作映射到 PIXI 容器属性 */
  makeElAdapter(v, node) {
    // 嵌套场景图：视图坐标相对父容器，脚本写的是绝对坐标，记录初始偏移换算
    if (v.__elOffX == null) { v.__elOffX = v.x - node.x; v.__elOffY = v.y - node.y; }
    const offX = v.__elOffX, offY = v.__elOffY;
    // 变换原点移到中心（等效 CSS transform 默认 origin center）
    v.pivot.set(node.w / 2, node.h / 2);
    v.x = node.x + offX + node.w / 2;
    v.y = node.y + offY + node.h / 2;
    const store = {};
    const style = new Proxy(store, {
      set(t, key, val) {
        t[key] = val;
        if (v.destroyed) return true;
        const s = String(val);
        switch (key) {
          case 'left':    v.x = (parseFloat(s) || 0) + offX + node.w / 2; break;
          case 'top':     v.y = (parseFloat(s) || 0) + offY + node.h / 2; break;
          case 'opacity': v.alpha = Math.max(0, Math.min(1, parseFloat(s) || 0)); break;
          case 'visibility': v.visible = s !== 'hidden'; break;
          case 'display':    v.visible = s !== 'none'; break;
          case 'transform': {
            // 支持 scaleX(-1) / rotate(Ndeg) / scale(k) / '' 复位
            let sx = 1, sy = 1, rot = 0;
            const mSc = s.match(/(?:^|\s)scale\(\s*(-?[\d.]+)\s*\)/);
            const mSX = s.match(/scaleX\(\s*(-?[\d.]+)\s*\)/);
            const mRo = s.match(/rotate\(\s*(-?[\d.]+)deg\s*\)/);
            if (mSc) sx = sy = parseFloat(mSc[1]);
            if (mSX) sx *= parseFloat(mSX[1]);
            if (mRo) rot = parseFloat(mRo[1]) * Math.PI / 180;
            v.scale.set(sx, sy);
            v.rotation = rot;
            break;
          }
          default: break;   // transition / filter 等对 PIXI 无意义，忽略
        }
        return true;
      },
      get(t, key) { return t[key] != null ? t[key] : ''; },
    });
    return {
      style,
      setAction(name) { if (v && typeof v.__setAction === 'function') v.__setAction(name); },
      getAction() { return v && typeof v.__getAction === 'function' ? v.__getAction() : 'idle'; },
    };
  },

  /** 释放技能栏第 index 格：冷却中不重复触发；点击后立即进入冷却并执行绑定脚本 */
  castSkillbarSlot(v, node, scene, layer, index) {
    const sb = v && v.__skillbar;
    if (!sb || index < 0 || index >= sb.slots.length) return false;
    const slot = sb.slots[index];
    const st = sb.state[index];
    const now = performance.now();
    if (st.end > now) {
      toast('技能冷却中 ' + Math.ceil((st.end - now) / 1000) + ' 秒', 1200);
      return false;
    }
    const cd = Math.max(0, Number(slot.cooldown) || 0);
    if (cd > 0) {
      st.total = cd;
      st.end = now + cd * 1000;
      sb.update(now);
      if (!sb._timer) {
        sb._timer = setInterval(() => {
          if (!v || v.destroyed) { clearInterval(sb._timer); sb._timer = null; return; }
          if (!sb.update()) { clearInterval(sb._timer); sb._timer = null; }
        }, 50);
        if (layer && Array.isArray(layer.timers)) layer.timers.push(sb._timer);
      }
    }
    if (slot.script) {
      const script = (State.project.scripts || []).find(s => s.id === slot.script);
      if (script) this.runNodeScript(node, script, scene, layer);
      else toast('技能脚本不存在', 1600);
    }
    toast('使用技能 ' + (index + 1), 1400);
    return true;
  },

  /** DOM 输入框随缩放同步定位（叠加在 PIXI 画布上方） */
  layoutInputs() {
    const k = this._fitK || 1;
    const ky = this._fitKY || k;      // stretch 模式下横纵比例不同
    this.allDomInputs().forEach(inp => {
      const r = inp.__rect || inp.__node;   // 支持自定义区域（如聊天框底部输入栏）
      inp.style.left = (r.x * k) + 'px';
      inp.style.top = (r.y * ky) + 'px';
      inp.style.width = (r.w * k) + 'px';
      inp.style.height = (r.h * ky) + 'px';
      inp.style.fontSize = Math.max(8, Math.round((inp.__fs || 13) * k)) + 'px';
    });
    this.syncDomInputs();
  },

  /** DOM 输入框跟随 PIXI 视图可见性：自身或任一父容器隐藏时同步隐藏，避免穿透过上层界面 */
  syncDomInputs() {
    const inputs = this.allDomInputs();
    if (!inputs.length || !this.root) return;
    inputs.forEach(inp => {
      const layer = inp.__layer;
      const node = inp.__node;
      let vis = layer ? !!(layer.built && layer.visible) : true;
      if (vis && node) {
        let cur = PixiRender.getView(layer.container, node.id);
        if (!cur) vis = false;
        let guard = 0;
        while (cur && cur !== this.app.stage && guard++ < 120) {
          if (cur.visible === false) { vis = false; break; }
          cur = cur.parent;
        }
      }
      if (inp.__shown !== vis) {
        inp.__shown = vis;
        inp.style.display = vis ? '' : 'none';
      }
    });
  },

  /** 惯性滚动控制器（bag 纵向 / hlist 横向共用）
   *  o: { min, getPos(e), apply(offset), onTap(e), wheelDelta(e) } */
  bindScroll(v, o, layer) {
    const stg = this.app.stage;
    let offset = 0, dragging = false, start = 0, startOffset = 0;
    let last = 0, lastT = 0, vel = 0, timer = 0, wheelTo = 0;
    const stop = () => { if (timer) { clearInterval(timer); timer = 0; } };
    const apply = () => { if (!v.destroyed) o.apply(offset); };
    // 回弹补间（替代原 CSS transition）
    const rebound = () => {
      const target = Math.max(o.min, Math.min(0, offset));
      if (Math.abs(target - offset) < 0.5) { offset = target; apply(); return; }
      stop();
      timer = setInterval(() => {
        offset += (target - offset) * 0.22;
        if (Math.abs(target - offset) < 0.5) { offset = target; stop(); }
        apply();
      }, 16);
      layer.timers.push(timer);
    };
    // 惯性滑动，触边按速度过冲一小段再回弹
    const step = () => {
      if (dragging || v.destroyed) return stop();
      if (Math.abs(vel) <= 0.1) { stop(); return rebound(); }
      offset += vel;
      vel *= 0.94;
      if (offset > 0 || offset < o.min) {
        const over = Math.min(40, Math.abs(vel) * 3);
        offset = offset > 0 ? Math.min(offset, over) : Math.max(offset, o.min - over);
        stop();
        apply();
        setTimeout(rebound, 50);   // 先画出过冲位置再回弹
        return;
      }
      apply();
    };
    const kick = () => { if (!timer) { timer = setInterval(step, 16); layer.timers.push(timer); } };

    v.eventMode = 'static';
    v.cursor = 'grab';
    v.on('pointerdown', e => {
      dragging = o.min < 0;        // 内容未超出则只处理点击
      stop();
      v.cursor = 'grabbing';
      start = last = o.getPos(e);
      startOffset = offset;
      lastT = performance.now();
      vel = 0;
      let movedDist = 0;
      const move = ev => {
        if (!dragging) return;
        const c = o.getPos(ev);
        movedDist = Math.max(movedDist, Math.abs(c - start));
        let next = startOffset + (c - start);
        // 越界时增加阻尼，产生橡皮筋手感
        if (next > 0) next = next * 0.35;
        else if (next < o.min) next = o.min + (next - o.min) * 0.35;
        offset = next;
        const now = performance.now();
        if (now - lastT > 0) vel = (c - last) / (now - lastT) * 16;
        last = c; lastT = now;
        apply();
      };
      const up = ev => {
        this.removeStageListener(layer, 'pointermove', move);
        this.removeStageListener(layer, 'pointerup', up);
        this.removeStageListener(layer, 'pointerupoutside', up);
        v.cursor = 'grab';
        if (dragging) {
          dragging = false;
          // 越界立即回弹，否则进入惯性滑动
          if (offset > 0 || offset < o.min) rebound(); else kick();
        }
        if (movedDist <= 4 && o.onTap) o.onTap(ev);   // 拖动时不触发选中
      };
      this.addStageListener(layer, 'pointermove', move);
      this.addStageListener(layer, 'pointerup', up);
      this.addStageListener(layer, 'pointerupoutside', up);
    });

    // 鼠标滚轮（越界同样回弹）
    v.on('wheel', e => {
      if (o.min >= 0) return;
      let next = offset - o.wheelDelta(e);
      if (next > 0) next = Math.min(50, next * 0.35);
      else if (next < o.min) next = o.min + Math.max(-50, (next - o.min) * 0.35);
      offset = next;
      vel = 0;
      stop();
      apply();
      clearTimeout(wheelTo);
      wheelTo = setTimeout(rebound, 90);
    });

    // 控制器：内容变化（如聊天框切频道/新消息）后由外部同步滚动位置
    return { set: val => { offset = val; vel = 0; stop(); apply(); } };
  },

  /** 绑定按钮 / 导航 / 页签 / 滑块 / 背包滚动等交互（PIXI pointer 事件） */
  bindInteractions(scene, layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    if (!layer) return;
    const root = layer.container;
    scene.nodes.forEach(node => {
      if (node.hidden) return;
      const v = PixiRender.getView(root, node.id);
      if (!v) return;

      if (node.type === 'button') {
        v.eventMode = 'static';
        v.cursor = 'pointer';
        // 按压态：下沉 + 变暗（等效原 CSS :active 的 translateY(2px)+brightness(.92)）
        const baseY = v.y;   // 嵌套后视图坐标为相对值，以绑定时坐标为基准
        const setPressed = on => {
          if (v.destroyed) return;
          v.y = baseY + (on ? 2 : 0);
          const tint = on ? 0xebebeb : 0xffffff;
          v.children.forEach(c => { if ('tint' in c) c.tint = tint; });
        };
        v.on('pointerdown', () => setPressed(true));
        v.on('pointerup', () => setPressed(false));
        v.on('pointerupoutside', () => setPressed(false));
        v.on('pointertap', () => {
          const act = node.props.action;
          if (act === 'goto') {
            const gn = node.props.gotoScene;
            const target = gn ? sceneByName(gn) : null;
            if (target) { this.activateScene(target.id); }
            else toast(gn ? ('目标场景不存在：' + gn) : '未绑定目标界面');
          } else if (act === 'toast') {
            toast(node.props.toastText || node.props.text || '按钮点击', 2600);
          } else if (act === 'script') {
            if (!node.props.script) { toast('未绑定脚本'); return; }
            const sc = (State.project.scripts || []).find(x => x.id === node.props.script);
            if (!sc) { toast('脚本不存在'); return; }
            this.runNodeScript(node, sc, scene, layer);
          } else {
            toast('点击了「' + (node.props.text || node.name) + '」');
          }
        });
      }

      if (node.type === 'navbar' && v.__navbar) {
        const nb = v.__navbar;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        v.on('pointertap', e => {
          const lp = v.toLocal(e.global);
          const i = nb.items.findIndex(it => lp.x >= it.x && lp.x <= it.x + it.w);
          if (i < 0) return;
          const name = nb.items[i].label;
          const links = node.props.navLinks || {};
          const bound = links[name];
          // 优先跳转属性面板绑定的界面；未绑定时沿用按同名场景猜测
          const target = bound
            ? sceneByName(bound)
            : (sceneByName(name) || sceneByName(name === '商城' ? '商店' : name === '首页' ? '主界面' : name));
          if (target) { this.activateScene(target.id); }
          else {
            nb.setActive(i);
            toast(bound ? ('目标界面不存在：' + bound) : ('导航：' + name));
          }
        });
      }

      if (node.type === 'backbutton') {
        v.eventMode = 'static';
        v.cursor = 'pointer';
        v.on('pointertap', () => {
          const targetId = node.props.bindNode || '';
          if (!targetId) { toast('未绑定要隐藏的界面'); return; }
          // 绑定的是场景（界面）名：切回主界面（renderScene 会重建当前场景视图）
          const sc = sceneByName(targetId);
          if (sc) {
            this.hideScene(sc.id);
            const main = sceneByName('主界面') || State.project.scenes.find(s => s.isStart) || State.project.scenes[0];
            const nextId = (this.curSceneId && this.curSceneId !== sc.id) ? this.curSceneId : (main && main.id);
            if (nextId) this.activateScene(nextId);
            return;
          }
          const tv = PixiRender.getView(root, targetId);
          if (!tv) { toast('绑定的界面不存在'); return; }
          tv.visible = false;
        });
      }

      if (node.type === 'tabs' && v.__tabs) {
        const tb = v.__tabs;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        // 每个页签项绑定一个容器：激活页签显示其容器，其余已绑定的容器隐藏
        const tabItems = String(node.props.items || '').split(',').map(s => s.trim()).filter(Boolean);
        const links = node.props.tabLinks || {};
        const applyBinding = idx => {
          const targetId = links[tabItems[idx]] || '';
          Object.keys(links).forEach(label => {
            const cid = links[label];
            if (!cid) return;
            const pv = PixiRender.getView(root, cid);
            if (pv) pv.visible = (cid === targetId);
          });
        };
        let activeIdx = Number(node.props.active) | 0;
        if (!(activeIdx >= 0 && activeIdx < tabItems.length)) activeIdx = 0;
        applyBinding(activeIdx);
        v.on('pointertap', e => {
          const lp = v.toLocal(e.global);
          const i = tb.items.findIndex(it => lp.x >= it.x && lp.x <= it.x + it.w);
          if (i >= 0) {
            tb.setActive(i);
            applyBinding(i);
          }
        });
      }

      if (node.type === 'skillbar' && v.__skillbar) {
        const sb = v.__skillbar;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        v.on('pointertap', e => {
          const lp = v.toLocal(e.global);
          const i = sb.hit.findIndex(it => lp.x >= it.x && lp.x <= it.x + it.w && lp.y >= it.y && lp.y <= it.y + it.h);
          if (i < 0) return;
          this.castSkillbarSlot(v, node, scene, layer, i);
        });
      }

      if (node.type === 'talenttree' && v.__talenttree) {
        const tt = v.__talenttree;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        v.on('pointertap', e => {
          const lp = v.toLocal(e.global);
          const slot = tt.hit.find(it => lp.x >= it.x && lp.x <= it.x + it.w && lp.y >= it.y && lp.y <= it.y + it.h);
          if (!slot) return;
          const tal = slot.talent;
          const owned = Array.isArray(node.props.unlocked) ? node.props.unlocked.slice() : [];
          if (owned.includes(tal.id)) { toast('已解锁：' + tal.name, 1800); return; }
          const missing = (tal.require || []).filter(id => !owned.includes(id));
          if (missing.length) {
            const names = missing.map(id => (tt.byId[id] && tt.byId[id].name) || id).join('、');
            toast('需要先解锁：' + names, 2200);
            return;
          }
          const cost = Math.max(0, +tal.cost || 0);
          const cur = node.props.points != null ? +node.props.points || 0 : 5;
          if (cur < cost) { toast('天赋点不足（需要 ' + cost + ' 点）', 2000); return; }
          node.props.unlocked = owned.concat(tal.id);
          node.props.points = cur - cost;
          toast('已解锁：' + tal.name + (tal.desc ? ' · ' + tal.desc : ''), 2200);
          this.rebuildLayer(layer);
        });
      }

      if (node.type === 'chatbox' && v.__chatbox) {
        const cb = v.__chatbox;
        // 底部输入栏：隐藏 PIXI 占位提示，叠加真实 DOM 输入框（给右侧纸飞机留出点击区）
        let inp = null;
        if (cb.inputRect) {
          if (cb.hint) cb.hint.visible = false;
          inp = document.createElement('input');
          inp.type = 'text';
          inp.placeholder = '按 Enter 输入消息';
          inp.__node = node;
          inp.__layer = layer;
          const sendW = cb.sendRect ? (cb.inputRect.x + cb.inputRect.w - cb.sendRect.x) : 0;
          inp.__rect = {
            x: node.x + cb.inputRect.x,
            y: node.y + cb.inputRect.y,
            w: cb.inputRect.w - sendW,
            h: cb.inputRect.h,
          };
          inp.__fs = Math.max(9, (node.props.size | 0 || 12) - 1);
          Object.assign(inp.style, {
            position: 'absolute', zIndex: 3, boxSizing: 'border-box',
            background: 'transparent', border: 'none', outline: 'none',
            color: '#d8dce6', caretColor: '#d8dce6', padding: '0 8px',
            fontFamily: 'system-ui, "Segoe UI", "Microsoft YaHei", sans-serif',
          });
          document.getElementById('previewStageWrap').appendChild(inp);
          layer.domInputs.push(inp);
        }
        // 消息区上下滑动（惯性+回弹）；页签切换与纸飞机发送并入 onTap（拖动时不触发）
        const ctl = this.bindScroll(v, {
          get min() { return cb.scrollMin; },   // 消息数随发送/切频道变化，动态取值
          getPos: e => e.global.y,
          apply: off => cb.setScroll(off),
          wheelDelta: e => e.deltaY,
          onTap: e => {
            const lp = v.toLocal(e.global);
            if (lp.y <= cb.tabH) {   // 频道页签切换
              const i = cb.hit.findIndex(t => lp.x >= t.x && lp.x <= t.x + t.w);
              if (i >= 0) cb.setActive(i);
              return;
            }
            const sr = cb.sendRect;   // 纸飞机发送
            if (sr && lp.x >= sr.x && lp.x <= sr.x + sr.w && lp.y >= sr.y && lp.y <= sr.y + sr.h) send();
          },
        }, layer);
        // 消息重画（切频道/新消息）后自动滚底并同步控制器；绑定时先对齐一次
        cb.onDraw = () => ctl.set(cb.scrollMin);
        ctl.set(cb.scrollMin);
        const send = () => {
          if (!inp) return;
          const s = inp.value.trim();
          if (!s) return;
          cb.addMessage(s);
          inp.value = '';
          inp.focus();
        };
        if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
      }

      if (node.type === 'checkbox' && v.__checkbox) {
        const cb = v.__checkbox;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        v.on('pointertap', () => cb.setChecked(!cb.checked));
      }

      if (node.type === 'input') {
        // PIXI 无文本输入：画布上叠加定位一个 DOM 输入框
        if (v.__input) v.__input.placeholder.visible = false;
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.placeholder = node.props.placeholder || '';
        inp.__node = node;
        inp.__layer = layer;
        Object.assign(inp.style, {
          position: 'absolute', zIndex: 3, boxSizing: 'border-box',
          background: 'transparent', border: 'none', outline: 'none',
          color: '#333', caretColor: '#333', padding: '0 9px',
          fontFamily: 'system-ui, "Segoe UI", "Microsoft YaHei", sans-serif',
        });
        document.getElementById('previewStageWrap').appendChild(inp);
        layer.domInputs.push(inp);
      }

      if (node.type === 'slider' && v.__slider) {
        const sl = v.__slider;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        const setByGlobal = g => {
          const lp = v.toLocal(g);
          sl.setValue(lp.x / node.w * 100);   // 舞台坐标百分比，不受缩放影响
        };
        v.on('pointerdown', e => {
          setByGlobal(e.global);
          const move = ev => setByGlobal(ev.global);
          const up = () => {
            this.removeStageListener(layer, 'pointermove', move);
            this.removeStageListener(layer, 'pointerup', up);
            this.removeStageListener(layer, 'pointerupoutside', up);
          };
          this.addStageListener(layer, 'pointermove', move);
          this.addStageListener(layer, 'pointerup', up);
          this.addStageListener(layer, 'pointerupoutside', up);
        });
      }

      if (node.type === 'joystick' && v.__joystick) {
        const J = v.__joystick;
        v.eventMode = 'static';
        v.cursor = 'pointer';
        const js = Math.max(.5, Math.min(1, (node.props.scale != null && +node.props.scale > 0 ? +node.props.scale : 100) / 100));
        v.hitArea = new PIXI.Circle(node.w / 2, node.h / 2, Math.max(1, Math.min(node.w, node.h) / 2 * js));
        v.on('pointerdown', e => {
          const move = ev => {
            if (v.destroyed || !v.__joystick) return;
            const p = v.toLocal(ev.global);
            J.apply(p.x, p.y);
          };
          const up = () => {
            this.removeStageListener(layer, 'pointermove', move);
            this.removeStageListener(layer, 'pointerup', up);
            this.removeStageListener(layer, 'pointerupoutside', up);
            if (!v.destroyed && v.__joystick) J.reset();
          };
          const p = v.toLocal(e.global);
          J.apply(p.x, p.y);
          this.addStageListener(layer, 'pointermove', move);
          this.addStageListener(layer, 'pointerup', up);
          this.addStageListener(layer, 'pointerupoutside', up);
        });
        // 绑定角色：按住摇杆时角色随摇杆方向持续移动（180px/s）
        const roleNode = node.props.bindRole
          ? scene.nodes.find(n => n.id === node.props.bindRole && n.type === 'player')
          : null;
        const rv = roleNode ? PixiRender.getView(root, roleNode.id) : null;
        if (rv) {
          let last = performance.now();
          let moving = false;
          const bindAct = node.props.bindAction || 'walk';
          const defAct = roleNode.props.defaultAction === 'walk' || roleNode.props.defaultAction === 'attack'
            ? roleNode.props.defaultAction : 'idle';
          const mv = setInterval(() => {
            if (v.destroyed || rv.destroyed) { clearInterval(mv); return; }
            const now = performance.now();
            const dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            if (rv.__setFlipX && node.props.flipFollow !== false && Math.abs(J.value.x) > 0.05) {
              rv.__setFlipX(J.value.x < 0);
            }
            if (!J.value.x && !J.value.y) {
              if (moving) { moving = false; if (rv.__setAction) rv.__setAction(defAct); }
              return;
            }
            if (!moving) { moving = true; if (rv.__setAction) rv.__setAction(bindAct); }
            rv.x += J.value.x * 180 * dt;
            rv.y += J.value.y * 180 * dt;
          }, 16);
          layer.timers.push(mv);
        }
      }

      if (node.type === 'minimap' && v.__minimap && node.props.bindRole) {
        const roleNode = scene.nodes.find(n => n.id === node.props.bindRole && n.type === 'player');
        const rv = roleNode ? PixiRender.getView(root, roleNode.id) : null;
        if (rv) {
          // 相机开启时角色在 world 容器内，local 坐标即世界坐标；否则用全局坐标
          const camOf = () => (typeof Preview.cameraOf === 'function' ? Preview.cameraOf(layer) : null);
          const worldPos = () => {
            const cam = camOf();
            if (cam) return { x: rv.x, y: rv.y };
            const gp = rv.getGlobalPosition();
            return { x: gp.x, y: gp.y };
          };
          const p0 = worldPos();
          let m0x = p0.x, m0y = p0.y;
          v.__minimap.setCoord(p0.x, p0.y);
          const sync = setInterval(() => {
            if (v.destroyed || rv.destroyed) { clearInterval(sync); return; }
            const gp = worldPos();
            const rdx = gp.x - m0x, rdy = gp.y - m0y;
            v.__minimap.setOffset(rdx, rdy);
            v.__minimap.setCoord(gp.x, gp.y);
          }, 16);
          layer.timers.push(sync);
        }
      }

      if (node.type === 'bag' && v.__bag) {
        const b = v.__bag;
        this.bindScroll(v, {
          min: Math.min(0, b.viewH - b.contentH),
          getPos: e => e.global.y,
          apply: off => { b.grid.y = b.pad + off; },
          wheelDelta: e => e.deltaY,
          onTap: e => {
            const lp = b.grid.toLocal(e.global);
            const i = b.cells.findIndex(c =>
              lp.x >= c.x && lp.x <= c.x + c.size && lp.y >= c.y && lp.y <= c.y + c.size);
            if (i < 0) return;
            b.setSelected(i);
            const c = b.cells[i];
            if (c.hasItem) toast(c.name + ' ×' + c.cnt);
          },
        }, layer);
      }

      // 横向列表：运行模式下仅左右滑动，边界回弹
      if (node.type === 'hlist' && v.__hlist) {
        const hl = v.__hlist;
        this.bindScroll(v, {
          min: Math.min(0, hl.viewW - hl.contentW),
          getPos: e => e.global.x,
          apply: off => { hl.track.x = hl.pad + off; },
          wheelDelta: e => (e.deltaX || e.deltaY),
          onTap: e => {
            const lp = hl.track.toLocal(e.global);
            const i = hl.cells.findIndex(c =>
              lp.x >= c.x && lp.x <= c.x + c.w && lp.y >= c.y && lp.y <= c.y + c.h);
            if (i < 0) return;
            hl.setSelected(i);
            toast(hl.cells[i].name);
          },
        }, layer);
      }
    });
  },

  /** 只让可交互节点及其祖先参与 PIXI 命中测试。
   * PIXI 8 的 EventBoundary 会把 stage 的 eventMode='static' 一直向子级继承，
   * 导致 passive 的精灵/文本/Graphics 只要轮廓包含点击点就返回空的命中数组，
   * 并提前终止同级遍历，把真正位于下层的按钮 / 页签 / 复选框的点击吞掉。
   * 因而在所有交互绑定、脚本、寻路视图都建好后，把没有交互后代且自身不可交互的
   * 纯展示视图统一设为 eventMode='none'，让命中测试继续遍历到可交互兄弟节点。 */
  pruneDecorativeHitTargets(layer) {
    if (!layer) layer = this.sceneLayers.get(this.curSceneId);
    const container = layer ? layer.container : null;
    if (!container || !container.children) return;
    const visit = (v, underInteractive) => {
      const selfInteractive = v.eventMode === 'static' || v.eventMode === 'dynamic';
      let anyInteractive = selfInteractive;
      if (v.interactiveChildren && v.children) {
        for (const child of v.children) {
          if (visit(child, underInteractive || selfInteractive)) anyInteractive = true;
        }
      }
      if (!anyInteractive && !underInteractive) v.eventMode = 'none';
      return anyInteractive;
    };
    // 场景层自身保持 passive；只处理该场景内的子视图
    for (const child of container.children) visit(child, false);
  },

});
