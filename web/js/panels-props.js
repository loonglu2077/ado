/* =====================================================
 * panels-props.js —— 属性面板：工程属性 / 节点属性（各组件 switch）/ 脚本导入
 * 挂载到 Panels（见 panels.js）
 * ===================================================== */
Object.assign(Panels, {

  /* ================= 属性面板 ================= */
  renderProps() {
    const body = document.getElementById('propBody');
    const sel = selectedNodes();
    if (!sel.length) { this.renderProjectProps(body); return; }
    if (sel.length > 1) {
      body.innerHTML = `<div class="pp-section-title">已选中 ${sel.length} 个节点</div>
        <div class="pp-sub">
          <div class="pp-row"><label>对齐</label></div>
          <div class="align-grid">
            <button class="tb-btn" data-align="left">左对齐</button>
            <button class="tb-btn" data-align="hcenter">水平居中</button>
            <button class="tb-btn" data-align="right">右对齐</button>
            <button class="tb-btn" data-align="top">顶对齐</button>
            <button class="tb-btn" data-align="vcenter">垂直居中</button>
            <button class="tb-btn" data-align="bottom">底对齐</button>
          </div>
          <div class="pp-row" style="margin-top:8px"><label>分布（需≥3个）</label></div>
          <div class="align-grid two">
            <button class="tb-btn" data-align="hdist">横向均分</button>
            <button class="tb-btn" data-align="vdist">纵向均分</button>
          </div>
        </div>
        <div class="pp-hint">可整体拖动、方向键微调、Del 删除。</div>`;
      body.querySelectorAll('[data-align]').forEach(btn =>
        btn.addEventListener('click', () => App.alignSelection(btn.dataset.align)));
      return;
    }
    this.renderNodeProps(body, sel[0]);
  },

  renderProjectProps(body) {
    const p = State.project;
    body.innerHTML = `
      <div class="pp-section-title">工程设置</div>
      <div class="pp-row"><label>工程ID</label><input type="text" id="ppProjId" value="${escapeHTML(p.id || '')}" readonly title="创建工程时自动生成，不可修改"></div>
      <div class="pp-row"><label>设计宽</label><input type="number" id="ppDesignW" value="${p.designW}"></div>
      <div class="pp-row"><label>设计高</label><input type="number" id="ppDesignH" value="${p.designH}"></div>
      <div class="pp-row"><label>适配模式</label>
        <select id="ppFitMode">
          <option value="expand" ${p.fitMode === 'expand' ? 'selected' : ''}>expand（铺满无黑边，推荐）</option>
          <option value="fit" ${p.fitMode === 'fit' ? 'selected' : ''}>fit（完整显示，可能有黑边）</option>
          <option value="stretch" ${p.fitMode === 'stretch' ? 'selected' : ''}>stretch（拉伸变形）</option>
        </select></div>
      <div class="pp-hint">设计分辨率是布局基准：横屏游戏用 1280×720，竖屏手游用 720×1280。<br><br>选中节点后此处显示节点属性。</div>`;

    const bindNum = (id, fn) => {
      document.getElementById(id).addEventListener('change', e => {
        const v = Math.max(100, Math.min(4096, +e.target.value || 0));
        pushUndo(); fn(v); markDirty(); App.refreshAll();
      });
    };
    bindNum('ppDesignW', v => State.project.designW = v);
    bindNum('ppDesignH', v => State.project.designH = v);
    document.getElementById('ppFitMode').addEventListener('change', e => {
      pushUndo(); State.project.fitMode = e.target.value; markDirty();
    });
  },

  renderNodeProps(body, n) {
    const def = WIDGET_DEFS[n.type];
    let extra = '';
    const P = n.props;

    const row = (label, html) => `<div class="pp-row"><label>${label}</label>${html}</div>`;
    const txt = (key, val) => `<input type="text" data-prop="${key}" value="${escapeHTML(val)}">`;
    const num = (key, val) => `<input type="number" data-prop="${key}" value="${val}">`;
    const color = (key, val) => `<input type="color" data-prop="${key}" value="${val}">`;
    const check = (key, val) => `<input type="checkbox" data-prop="${key}" ${val ? 'checked' : ''}>`;
    const select = (key, val, opts) => `<select data-prop="${key}">${opts.map(([v, t]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const pair = (l1, i1, l2, i2) => `<div class="pp-row pp-pair"><label>${l1}</label><span class="pp-cell">${i1}</span><label>${l2}</label><span class="pp-cell">${i2}</span></div>`;

    switch (n.type) {
      case 'label':
        extra = row('文字', txt('text', P.text)) + row('颜色', color('color', P.color)) + row('字号', num('size', P.size))
          + row('加粗', check('bold', P.bold)) + row('对齐', select('align', P.align, [['left', '左'], ['center', '中'], ['right', '右']]))
          + row('阴影', check('shadow', P.shadow));
        break;
      case 'marquee':
        extra = row('文字', txt('text', P.text)) + row('颜色', color('color', P.color)) + row('字号', num('size', P.size))
          + row('加粗', check('bold', P.bold)) + row('速度', num('speed', P.speed))
          + row('方向', select('dir', P.dir, [['left', '向左'], ['right', '向右']]));
        break;
      case 'richtext':
        extra = row('文字', txt('text', P.text)) + row('默认色', color('color', P.color))
          + row('默认字号', num('size', P.size)) + row('行间距', num('lineGap', P.lineGap));
        break;
      case 'rect':
        extra = row('填充色', color('fill', P.fill)) + row('圆角', num('radius', P.radius)) + row('不透明', num('opacity', P.opacity));
        break;
      case 'grid':
        extra = row('格子大小', num('cell', P.cell)) + row('线颜色', color('color', P.color)) + row('线宽', num('thick', P.thick))
          + row('不透明', num('opacity', P.opacity)) + row('底色', color('fill', P.fill || '#000000'));
        break;
      case 'image': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('图片资源', select('src', P.src, opts))
          + row('填充方式', select('fit', P.fit, [['contain', 'contain 完整'], ['cover', 'cover 裁剪']]))
          + row('水平翻转', check('flipX', !!P.flipX));
        break;
      }
      case 'nineslice': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('图片资源', select('src', P.src, opts)) + row('边框', num('border', P.border));
        break;
      }
      case 'particle': {
        const opts = [['', '（内置光点）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('粒子贴图', select('src', P.src, opts))
          + row('发射模式', select('mode', P.mode, [['fountain', '喷泉'], ['snow', '飘落'], ['burst', '爆发']]))
          + row('数量', num('count', P.count))
          + row('大小', num('size', P.size))
          + row('速度', num('speed', P.speed))
          + row('颜色', color('color', P.color));
        break;
      }
      case 'sprite': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        const scripts = State.project.scripts || [];
        const sOpts = [['', '（无）']].concat(scripts.map(s => [s.id, s.name]));
        const fx = P.flipX !== undefined ? !!P.flipX : String(P.flip || '').includes('x');
        extra = row('自动播放', check('autoplay', P.autoplay))
          + row('水平翻转', check('flipX', fx))
          + row('雪碧图', select('src', P.src, opts))
          + pair('列数', num('cols', P.cols), '行数', num('rows', P.rows))
          + pair('总帧数', num('frames', P.frames), '帧率', num('fps', P.fps))
          + row('缩放', num('scale', P.scale != null ? P.scale : 1))
          + row('战斗标记', select('faction', P.faction || 'neutral', [['ally', '我方'], ['enemy', '敌方'], ['neutral', '中立']]))
          + row('行为脚本', select('script', P.script || '', sOpts) + '<button class="tb-btn" id="ppImportScript" style="flex:0 0 auto;padding:5px 10px" title="导入运行目录下的 js 脚本">导入</button>');
        break;
      }
      case 'spritesheet': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        const fx = P.flipX !== undefined ? !!P.flipX : String(P.flip || '').includes('x');
        extra = row('自动播放', check('autoplay', P.autoplay))
          + row('水平翻转', check('flipX', fx))
          + row('资源', select('src', P.src, opts))
          + pair('列数', num('cols', P.cols), '行数', num('rows', P.rows))
          + pair('总帧数', num('frames', P.frames != null ? P.frames : 4), '帧率', num('fps', P.fps != null ? P.fps : 8))
          + row('缩放', num('scale', P.scale != null ? P.scale : 1))
          + row('填充方式', select('fit', P.fit || 'contain', [['contain', 'contain 完整'], ['cover', 'cover 裁剪']]));
        break;
      }
      case 'container': {
        const scripts = State.project.scripts || [];
        const sOpts = [['', '（无）']].concat(scripts.map(s => [s.id, s.name]));
        extra = row('战斗标记', select('faction', P.faction || 'neutral', [['ally', '我方'], ['enemy', '敌方'], ['neutral', '中立']]))
          + row('行为脚本', select('script', P.script || '', sOpts) + '<button class="tb-btn" id="ppImportScript" style="flex:0 0 auto;padding:5px 10px" title="导入运行目录下的 js 脚本">导入</button>');
        break;
      }
      case 'prefab': {
        const scripts = State.project.scripts || [];
        const sOpts = [['', '（无）']].concat(scripts.map(s => [s.id, s.name]));
        extra = row('战斗标记', select('faction', P.faction || 'neutral', [['ally', '我方'], ['enemy', '敌方'], ['neutral', '中立']]))
          + row('行为脚本', select('script', P.script || '', sOpts) + '<button class="tb-btn" id="ppImportScript" style="flex:0 0 auto;padding:5px 10px" title="导入运行目录下的 js 脚本">导入</button>');
        break;
      }
      case 'panel': extra = row('不透明', num('opacity', P.opacity)); break;
      case 'list': extra = row('行数', num('rows', P.rows)); break;
      case 'bag': {
        const dbOpts = [['', '（演示物品）']].concat(Object.keys(State.project.db || {}).map(k => [k, k]));
        extra = row('列数', num('cols', P.cols)) + row('行数', num('rows', P.rows)) + row('物品数', num('count', P.count))
          + row('数据表', select('table', P.table || '', dbOpts));
        break;
      }
      case 'hlist': extra = row('格子数', num('count', P.count)) + row('格宽', num('cellW', P.cellW)) + row('格高', num('cellH', P.cellH)) + row('间距', num('gap', P.gap)); break;
      case 'button': {
        const act = P.action || 'none';
        const sceneOpts = [['', '（选择要绑定的界面）']].concat(
          (State.project.scenes || []).map(s => [s.name, s.name])
        );
        extra = row('文字', txt('text', P.text)) + row('文字色', color('color', P.color)) + row('背景色', color('bg', P.bg))
          + row('字号', num('size', P.size))
          + row('点击行为', select('action', act, [['none', '无'], ['goto', '切换场景'], ['toast', '弹出信息'], ['script', '执行脚本']]));
        if (act === 'goto') {
          extra += row('绑定界面', select('gotoScene', P.gotoScene || '', sceneOpts));
        } else if (act === 'toast') {
          extra += row('信息内容', txt('toastText', P.toastText || ''));
        } else if (act === 'script') {
          const scripts = State.project.scripts || [];
          const sOpts = [['', '（选择脚本）']].concat(scripts.map(s => [s.id, s.name]));
          extra += row('执行脚本', select('script', P.script || '', sOpts) + '<button class="tb-btn" id="ppImportScript" style="flex:0 0 auto;padding:5px 10px" title="导入运行目录下的 js 脚本">导入</button>');
        }
        break;
      }
      case 'joystick':
        {
        const roleOpts = [['', '（不绑定）']].concat(
          (curScene().nodes || []).filter(c => c.type === 'player').map(c => [c.id, c.name || c.id])
        );
        extra = row('颜色', color('color', P.color || '#dbe9ff'))
          + row('透明度', num('opacity', P.opacity != null ? P.opacity : 0.85))
          + row('死区', num('deadZone', P.deadZone != null ? P.deadZone : 0.12))
          + row('绑定角色', select('bindRole', P.bindRole || '', roleOpts))
          + row('左右跟随', check('flipFollow', P.flipFollow !== false));
        }
        break;
      case 'progressbar': extra = row('进度%', num('value', P.value)) + row('颜色', color('color', P.color)); break;
      case 'tabs': {
        const items = String(P.items || '').split(',').map(s => s.trim()).filter(Boolean);
        const links = P.tabLinks || {};
        const containerOpts = [['', '（不绑定）']].concat(
          (curScene().nodes || [])
            .filter(c => c.type === 'container')
            .map(c => [c.id, c.name || c.id])
        );
        extra = row('页签项', txt('items', P.items)) + row('选中项', num('active', P.active));
        if (items.length) {
          extra += `<div class="pp-row"><label style="color:#8b93ad">绑定容器</label></div>`;
          extra += items.map(label => {
            const opts = containerOpts.map(([v, t]) =>
              `<option value="${escapeHTML(v)}" ${(links[label] || '') === v ? 'selected' : ''}>${escapeHTML(t)}</option>`
            ).join('');
            return `<div class="pp-row"><label title="${escapeHTML(label)}">${escapeHTML(label)}</label><select data-tab-link="${escapeHTML(label)}">${opts}</select></div>`;
          }).join('');
        }
        break;
      }
      case 'input': extra = row('占位文字', txt('placeholder', P.placeholder)); break;
      case 'navbar': {
        const items = String(P.items || '').split(',').map(s => s.trim()).filter(Boolean);
        const links = P.navLinks || {};
        const sceneOpts = [['', '（不绑定）']].concat(
          (State.project.scenes || []).map(s => [s.name, s.name])
        );
        extra = row('导航项', txt('items', P.items)) + row('选中项', num('active', P.active));
        if (items.length) {
          extra += `<div class="pp-row"><label style="color:#8b93ad">绑定界面</label></div>`;
          extra += items.map(label => {
            const opts = sceneOpts.map(([v, t]) =>
              `<option value="${escapeHTML(v)}" ${(links[label] || '') === v ? 'selected' : ''}>${escapeHTML(t)}</option>`
            ).join('');
            return `<div class="pp-row"><label title="${escapeHTML(label)}">${escapeHTML(label)}</label><select data-nav-link="${escapeHTML(label)}">${opts}</select></div>`;
          }).join('');
        }
        break;
      }
      case 'infodialog': extra = row('内容', `<textarea data-prop="text" rows="3">${escapeHTML(P.text)}</textarea>`); break;
      case 'checkbox': extra = row('文字', txt('text', P.text)) + row('勾选', check('checked', P.checked)); break;
      case 'slider': extra = row('值%', num('value', P.value)); break;
      case 'rigidbody': {
        // 1:1 复刻 Unity Rigidbody Inspector：属性与默认值同 Unity
        const triple = (label, k1, k2, k3, v1, v2, v3) => `<div class="pp-row"><label>${label}</label><div class="pp-constraints"><span>X</span>${check(k1, v1)}<span>Y</span>${check(k2, v2)}<span>Z</span>${check(k3, v3)}</div></div>`;
        extra = row('质量', num('mass', P.mass))
          + row('阻力', num('drag', P.drag))
          + row('角阻力', num('angularDrag', P.angularDrag))
          + row('使用重力', check('useGravity', P.useGravity))
          + row('运动学', check('isKinematic', P.isKinematic))
          + row('插值', select('interpolate', P.interpolate, [['none', '无'], ['interpolate', '内插值'], ['extrapolate', '外插值']]))
          + row('碰撞检测', select('collision', P.collision, [['discrete', '离散'], ['continuous', '连续'], ['continuousDynamic', '连续动态'], ['continuousSpeculative', '连续推测']]))
          + `<div class="pp-row"><label style="color:#8b93ad">约束</label></div>`
          + triple('冻结位置', 'freezePX', 'freezePY', 'freezePZ', P.freezePX, P.freezePY, P.freezePZ)
          + triple('冻结旋转', 'freezeRX', 'freezeRY', 'freezeRZ', P.freezeRX, P.freezeRY, P.freezeRZ);
        break;
      }
      case 'collider': {
        // 1:1 复刻 Unity Box Collider Inspector：触发器/物理材质/中心/大小
        const axes = (label, k1, k2, k3, v1, v2, v3) => `<div class="pp-row"><label>${label}</label><div class="pp-axes"><span>X</span>${num(k1, v1)}<span>Y</span>${num(k2, v2)}<span>Z</span>${num(k3, v3)}</div></div>`;
        extra = row('触发器', check('isTrigger', P.isTrigger))
          + row('物理材质', select('material', P.material, [['', '无（默认）'], ['bouncy', '弹性'], ['icy', '冰面'], ['wooden', '木质'], ['metal', '金属']]))
          + axes('中心', 'centerX', 'centerY', 'centerZ', P.centerX, P.centerY, P.centerZ)
          + axes('大小', 'sizeX', 'sizeY', 'sizeZ', P.sizeX, P.sizeY, P.sizeZ);
        break;
      }
      case 'capsule': {
        // 1:1 复刻 Unity Capsule Collider Inspector：触发器/物理材质/中心/半径/高度/方向
        const axes = (label, k1, k2, k3, v1, v2, v3) => `<div class="pp-row"><label>${label}</label><div class="pp-axes"><span>X</span>${num(k1, v1)}<span>Y</span>${num(k2, v2)}<span>Z</span>${num(k3, v3)}</div></div>`;
        extra = row('触发器', check('isTrigger', P.isTrigger))
          + row('物理材质', select('material', P.material, [['', '无（默认）'], ['bouncy', '弹性'], ['icy', '冰面'], ['wooden', '木质'], ['metal', '金属']]))
          + axes('中心', 'centerX', 'centerY', 'centerZ', P.centerX, P.centerY, P.centerZ)
          + row('半径', num('radius', P.radius != null ? P.radius : 0.5))
          + row('高度', num('height', P.height != null ? P.height : 2))
          + row('方向', select('direction', P.direction, [['x', 'X 轴'], ['y', 'Y 轴'], ['z', 'Z 轴']]));
        break;
      }
      case 'tilemap': {
        const mapOpts = [['', '（手动编辑）']].concat((State.project.tilemaps || []).map(t => [t.id, t.name]));
        extra = row('格子大小', num('cell', P.cell)) + row('静态', check('static', P.static))
          + row('地图资源', select('map', P.map || '', mapOpts));
        break;
      }
      case 'player': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        const scripts = State.project.scripts || [];
        const sOpts = [['', '（无）']].concat(scripts.map(s => [s.id, s.name]));
        extra = row('自动播放', check('autoplay', P.autoplay))
          + row('水平翻转', check('flipX', P.flipX))
          + row('图片资源', select('src', P.src || '', opts))
          + pair('列数', num('cols', P.cols), '行数', num('rows', P.rows))
          + pair('总帧数', num('frames', P.frames), '帧率', num('fps', P.fps))
          + row('缩放', num('scale', P.scale != null ? P.scale : 1))
          + row('战斗标记', select('faction', P.faction || 'neutral', [['ally', '我方'], ['enemy', '敌方'], ['neutral', '中立']]))
          + row('行为脚本', select('script', P.script || '', sOpts) + '<button class="tb-btn" id="ppImportScript" style="flex:0 0 auto;padding:5px 10px" title="导入运行目录下的 js 脚本">导入</button>');
        break;
      }
      case 'avatar': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('头像资源', select('src', P.src, opts)) + row('等级', num('level', P.level)) + row('昵称', txt('name', P.name)) + row('经验%', num('exp', P.exp));
        break;
      }
      case 'currency': extra = row('数量', num('amount', P.amount)) + row('类型', select('kind', P.kind, [['gold', '金币'], ['blue', '钻石']])); break;
      case 'skillbar': {
        const skills = State.project.skills || [];
        const sOpts = [['', '（演示图标）']].concat(skills.map(s => [s.id, (s.icon ? s.icon + ' ' : '') + s.name]));
        const slotN = Math.max(1, Math.min(12, P.slots | 0 || 5));
        const bound = Array.isArray(P.skills) ? P.skills : [];
        extra = pair('格子数', num('slots', P.slots != null ? P.slots : 5), '间距', num('gap', P.gap != null ? P.gap : 6))
          + pair('排列方向', select('layout', P.layout || 'auto', [['auto', '自动'], ['row', '横向'], ['col', '纵向']]), '图标大小', num('iconSize', P.iconSize != null ? P.iconSize : 0))
          + pair('快捷键', check('showKey', P.showKey !== false), '冷却演示', check('cooldown', P.cooldown !== false))
          + pair('背景色', color('bgColor', P.bgColor || '#16181f'), '边框色', color('borderColor', P.borderColor || '#3a3f52'));
        for (let i = 0; i < slotN; i++) {
          extra += row('技能' + (i + 1), `<select data-skill-slot="${i}">${sOpts.map(([v, t]) => `<option value="${v}" ${String(bound[i] || '') === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`);
        }
        break;
      }
      case 'talenttree': {
        const unlocked = Array.isArray(P.unlocked) ? P.unlocked.length : 0;
        extra = row('标题', txt('title', P.title != null ? P.title : '流派天赋树'))
          + row('天赋点', num('points', P.points != null ? P.points : 5))
          + row('已解锁', `<span style="flex:1;opacity:.8">${unlocked} 个</span><button class="tb-btn" id="ppTalentReset" style="flex:0 0 auto;padding:5px 10px">重置</button>`);
        break;
      }
      case 'healthbar': extra = row('血量%', num('value', P.value)); break;
      case 'minimap': {
        const roleOpts = [['', '（不绑定）']].concat(
          (curScene().nodes || []).filter(c => c.type === 'player').map(c => [c.id, c.name || c.id])
        );
        extra = row('地名', txt('title', P.title)) + row('绑定角色', select('bindRole', P.bindRole || '', roleOpts));
        break;
      }
      case 'combatpopup': extra = row('文字', txt('text', P.text)); break;
      case 'supplybar': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('图片资源', select('src', P.src || '', opts))
          + row('数量', num('count', P.count != null && P.count !== '' ? P.count : 1));
        break;
      }
      case 'backbutton': {
        const targetOpts = [['', '（选择要绑定的界面）']].concat(
          (State.project.scenes || []).map(s => [s.name, s.name])
        );
        extra = row('文字', txt('text', P.text != null ? P.text : '←'))
          + row('文字色', color('color', P.color || '#ffffff'))
          + row('背景色', color('bg', P.bg || '#2b3245'))
          + row('字号', num('size', P.size != null ? P.size : 20))
          + row('圆角', num('radius', P.radius != null ? P.radius : 10))
          + row('绑定界面', select('bindNode', P.bindNode || '', targetOpts));
        break;
      }
      case 'svgpath': {
        const opts = [['', '（内置光点）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('路径Path', txt('path', P.path))
          + row('移动物贴图', select('src', P.src, opts))
          + row('时长(秒)', num('duration', P.duration))
          + row('循环', check('loop', P.loop))
          + row('显示路径', check('showPath', P.showPath))
          + row('大小', num('size', P.size))
          + row('颜色', color('color', P.color));
        break;
      }
      case 'chatbox':
        extra = row('频道', txt('tabs', P.tabs)) + row('字号', num('size', P.size))
          + row('透明度', num('opacity', P.opacity));
        break;
    }

    // 父容器候选：场景内全部容器，排除自身及其后代（防循环挂接）
    const descSet = new Set(descendantIdsOf(n.id));
    const parentOpts = '<option value="">无</option>' + curScene().nodes
      .filter(c => c.type === 'container' && c.id !== n.id && !descSet.has(c.id))
      .map(c => `<option value="${c.id}" ${n.parent === c.id ? 'selected' : ''}>${escapeHTML(c.name)}</option>`).join('');

    // 预制体组件节点：显示引用资产 + 展开编辑；展开编辑中的根节点：提示回写
    let pfBar = '';
    if (n.type === 'prefab') {
      const asset = findPrefab(n.props.ref);
      pfBar = `
      <div class="pp-sub">
        <div class="pp-row"><label>预制体</label><span style="color:#5ea0ff;font-size:12px">🧩 ${asset ? escapeHTML(asset.name) : '（资产缺失）'}</span></div>
        <div class="pp-btn-row">
          <button class="tb-btn" id="ppPfEdit" title="拆为可编辑节点，改完点顶部「保存预制体」回写并联动全部实例"${asset ? '' : ' disabled'}>展开编辑</button>
        </div>
      </div>`;
    } else if (n.__pfEdit) {
      pfBar = `<div class="pp-sub"><div class="pp-row"><span style="color:#ffd76a;font-size:12px">✒️ 预制体编辑中，点顶部「保存预制体」回写</span></div></div>`;
    }

    body.innerHTML = `
      <div class="pp-section-title">${def ? def.label : n.type} · ${escapeHTML(n.name)}</div>
      <div class="pp-row"><label>名称</label><input type="text" id="ppName" value="${escapeHTML(n.name)}"></div>
      <div class="pp-row"><label>父容器</label><select id="ppParent">${parentOpts}</select></div>
      <div class="pp-row"><label>X</label><input type="number" id="ppX" value="${n.x}"><label style="flex:0 0 20px;text-align:right">Y</label><input type="number" id="ppY" value="${n.y}"></div>
      <div class="pp-row"><label>W</label><input type="number" id="ppW" value="${n.w}"><label style="flex:0 0 20px;text-align:right">H</label><input type="number" id="ppH" value="${n.h}"></div>
      <div class="pp-row"><label>锁定</label><input type="checkbox" id="ppLock" ${n.locked ? 'checked' : ''}></div>
      <div class="pp-row"><label>隐藏</label><input type="checkbox" id="ppHide" ${n.hidden ? 'checked' : ''}></div>
      ${n.type === 'navbar' ? `<div class="pp-row"><label>置顶</label><input type="checkbox" id="ppTop" ${n.props.top ? 'checked' : ''}></div>` : ''}
      ${extra ? `<div class="pp-sub">${extra}</div>` : ''}
      ${pfBar}
      <div class="pp-btn-row">
        <button class="tb-btn" id="ppDup">复制节点</button>
        <button class="tb-btn danger" id="ppDel">删除节点</button>
      </div>`;

    // 基础属性绑定
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      el.addEventListener('change', () => { pushUndo(); fn(el); markDirty(); App.refreshCanvasOnly(); this.refreshCurrentThumb(); });
    };
    bind('ppName', el => { n.name = el.value.trim() || n.name; Panels.renderHierarchy(); });
    bind('ppParent', el => {
      const v = el.value || '';
      if (v && wouldCycle(n.id, v)) { toast('不能挂接到自身或其后代'); el.value = n.parent || ''; return; }
      if (v) n.parent = v; else delete n.parent;
      Panels.renderHierarchy();
    });
    bind('ppX', el => {
      const dx = (+el.value | 0) - n.x;
      n.x += dx;
      descendantIdsOf(n.id).forEach(id => { const c = findNode(id); if (c) c.x += dx; });   // 后代跟随
    });
    bind('ppY', el => {
      const dy = (+el.value | 0) - n.y;
      n.y += dy;
      descendantIdsOf(n.id).forEach(id => { const c = findNode(id); if (c) c.y += dy; });
    });
    bind('ppW', el => n.w = Math.max(8, +el.value | 0));
    bind('ppH', el => n.h = Math.max(8, +el.value | 0));
    bind('ppLock', el => { n.locked = el.checked; Panels.renderHierarchy(); });
    bind('ppHide', el => { n.hidden = el.checked; Panels.renderHierarchy(); });
    const ppTop = document.getElementById('ppTop');
    if (ppTop) bind('ppTop', el => { n.props.top = el.checked; });

    // 自定义属性绑定
    body.querySelectorAll('[data-prop]').forEach(el => {
      el.addEventListener('change', () => {
        pushUndo();
        const key = el.dataset.prop;
        let v;
        if (el.type === 'checkbox') v = el.checked;
        else if (el.type === 'number') v = +el.value;
        else v = el.value;
        n.props[key] = v;
        markDirty();
        App.refreshCanvasOnly();
        this.refreshCurrentThumb();
        if (key === 'action' || (key === 'items' && (n.type === 'navbar' || n.type === 'tabs')) || (key === 'slots' && n.type === 'skillbar')) this.renderProps();
      });
    });

    // 技能栏：每个格子绑定一个技能管理里的技能
    body.querySelectorAll('[data-skill-slot]').forEach(el => {
      el.addEventListener('change', () => {
        pushUndo();
        const idx = +el.dataset.skillSlot;
        const arr = Array.isArray(n.props.skills) ? n.props.skills.slice() : [];
        while (arr.length < idx + 1) arr.push('');
        arr[idx] = el.value;
        n.props.skills = arr;
        markDirty();
        App.refreshCanvasOnly();
        this.refreshCurrentThumb();
      });
    });

    // 页签：每个页签项绑定一个容器
    body.querySelectorAll('[data-tab-link]').forEach(el => {
      el.addEventListener('change', () => {
        pushUndo();
        const label = el.dataset.tabLink;
        n.props.tabLinks = n.props.tabLinks || {};
        if (el.value) n.props.tabLinks[label] = el.value;
        else delete n.props.tabLinks[label];
        markDirty();
        App.refreshCanvasOnly();
        this.refreshCurrentThumb();
      });
    });

    // 导航栏：每个导航项绑定目标界面
    body.querySelectorAll('[data-nav-link]').forEach(el => {
      el.addEventListener('change', () => {
        pushUndo();
        const label = el.dataset.navLink;
        n.props.navLinks = n.props.navLinks || {};
        if (el.value) n.props.navLinks[label] = el.value;
        else delete n.props.navLinks[label];
        markDirty();
        App.refreshCanvasOnly();
        this.refreshCurrentThumb();
      });
    });

    document.getElementById('ppDup').addEventListener('click', () => { App.copySelection(); App.pasteClipboard(); });
    document.getElementById('ppDel').addEventListener('click', () => App.deleteSelection());

    // 预制体组件：展开编辑
    if (n.type === 'prefab') {
      const btn = document.getElementById('ppPfEdit');
      if (btn && !btn.disabled) btn.addEventListener('click', () => this.expandPrefab(n));
    }

    // 行为脚本导入按钮（动画/容器组件有）
    const impScript = document.getElementById('ppImportScript');
    if (impScript) impScript.addEventListener('click', () => this.importScript(n));
    const tReset = document.getElementById('ppTalentReset');
    if (tReset) tReset.addEventListener('click', () => {
      pushUndo();
      n.props.unlocked = [];
      markDirty();
      App.refreshCanvasOnly();
      this.refreshCurrentThumb();
      this.renderProps();
    });
  },

  /** 导入运行目录下的 js 行为脚本并绑定到节点（同名文件覆盖更新） */
  importScript(node) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.js,text/javascript,application/javascript';
    inp.onchange = () => {
      const f = inp.files[0];
      if (!f) return;
      const fr = new FileReader();
      fr.onload = () => {
        pushUndo();
        const list = State.project.scripts = State.project.scripts || [];
        let s = list.find(x => x.name === f.name);
        if (s) { s.code = fr.result; toast('已更新脚本：' + f.name); }
        else { s = { id: uid(), name: f.name, code: fr.result }; list.push(s); toast('已导入脚本：' + f.name); }
        node.props.script = s.id;
        markDirty();
        this.renderProps();
      };
      fr.readAsText(f);
    };
    inp.click();
  },

});
