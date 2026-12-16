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
    // 可绑定角色的下拉项：玩家（换装角色）+ 带动作图集的动画节点
    const roleOpts = [['', '（不绑定）']].concat(
      State.project.scenes.flatMap(s => s.nodes).filter(x => x.type === 'player' || x.type === 'sprite').map(x => [x.id, x.name])
    );

    const row = (label, html) => `<div class="pp-row"><label>${label}</label>${html}</div>`;
    const txt = (key, val) => `<input type="text" data-prop="${key}" value="${escapeHTML(val)}">`;
    const num = (key, val) => `<input type="number" data-prop="${key}" value="${val}">`;
    const color = (key, val) => `<input type="color" data-prop="${key}" value="${val}">`;
    const check = (key, val) => `<input type="checkbox" data-prop="${key}" ${val ? 'checked' : ''}>`;
    const select = (key, val, opts) => `<select data-prop="${key}">${opts.map(([v, t]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const pair = (l1, i1, l2, i2) => `<div class="pp-row pp-pair"><label>${l1}</label><span class="pp-cell">${i1}</span><label>${l2}</label><span class="pp-cell">${i2}</span></div>`;

    switch (n.type) {
      case 'label':
        extra = row('文本', txt('text', P.text)) + row('颜色', color('color', P.color)) + row('字号', num('size', P.size))
          + row('加粗', check('bold', P.bold)) + row('对齐', select('align', P.align, [['left', '左'], ['center', '中'], ['right', '右']]))
          + row('阴影', check('shadow', P.shadow));
        break;
      case 'marquee':
        extra = row('文本', txt('text', P.text)) + row('颜色', color('color', P.color)) + row('字号', num('size', P.size))
          + row('加粗', check('bold', P.bold)) + row('速度', num('speed', P.speed))
          + row('方向', select('dir', P.dir, [['left', '向左'], ['right', '向右']]));
        break;
      case 'richtext':
        extra = row('文本', txt('text', P.text)) + row('默认色', color('color', P.color))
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
          + row('发射模式', select('mode', P.mode, [
            ['fountain', '喷泉'], ['snow', '飘落'], ['burst', '爆发'],
            ['flame', '火焰'], ['smoke', '烟雾'], ['rain', '下雨'], ['meteor', '流星'],
            ['explode', '爆炸'], ['ring', '环形扩散'], ['converge', '汇聚'],
            ['vortex', '漩涡'], ['orbit', '环绕'], ['sparkle', '星光闪烁'], ['stream', '定向喷射']
          ]))
          + row('触发方式', select('trigger', P.trigger || 'loop', [['loop', '循环'], ['once', '单次'], ['click', '点击触发']]))
          + ((P.mode || 'fountain') === 'stream'
            ? row('方向(度)', num('angle', P.angle != null ? P.angle : 270))
              + row('扩散(度)', num('spread', P.spread != null ? P.spread : 45))
            : '')
          + row('数量', num('count', P.count))
          + row('大小', num('size', P.size))
          + row('速度', num('speed', P.speed))
          + row('颜色', color('color', P.color));
        break;
      }
      case 'particletrail': {
        const opts = [['', '（内置光点）']].concat(State.project.assets.map(a => [a.id, a.name]));
        extra = row('粒子贴图', select('src', P.src, opts))
          + row('粒子大小', num('size', P.size != null ? P.size : 8))
          + row('持续时间', num('life', P.life != null ? P.life : .45))
          + row('发射间距', num('spacing', P.spacing != null ? P.spacing : 6))
          + row('最大粒子数', num('count', P.count != null ? P.count : 80))
          + row('颜色', color('color', P.color || '#ffd76a'));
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
        extra = row('文本', txt('text', P.text)) + row('文本色', color('color', P.color)) + row('背景色', color('bg', P.bg))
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
        const seg = (key, cur) => {
          const list = [['idle', '待机'], ['walk', '走路'], ['attack', '攻击']];
          const active = list.some(o => o[0] === cur) ? cur : 'walk';
          const idx = Math.max(0, list.findIndex(o => o[0] === active));
          return `<div class="pp-seg" data-seg="${key}" data-value="${active}" style="--i:${idx}">`
            + `<span class="pp-seg-thumb"></span>`
            + list.map(([v, t]) => `<button type="button" class="pp-seg-item${v === active ? ' active' : ''}" data-seg-value="${v}">${t}</button>`).join('')
            + `</div><input type="hidden" data-prop="${key}" value="${active}">`;
        };
        const pct = Math.max(50, Math.min(100, P.scale != null && +P.scale > 0 ? +P.scale : 100));
        extra = row('颜色', color('color', P.color || '#dbe9ff'))
          + row('透明度', num('opacity', P.opacity != null ? P.opacity : 0.85))
          + row('死区', num('deadZone', P.deadZone != null ? P.deadZone : 0.12))
          + row('缩放', `<input type="range" min="50" max="100" step="1" data-prop="scale" value="${pct}"><span class="pp-range-val" style="flex:0 0 40px;text-align:right;color:#cfd5e6;font-size:12px">${pct}%</span>`)
          + row('绑定角色', select('bindRole', P.bindRole || '', roleOpts))
          + row('绑定动作', seg('bindAction', P.bindAction || 'walk'))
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
      case 'input': extra = row('占位文本', txt('placeholder', P.placeholder)); break;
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
      case 'checkbox': extra = row('文本', txt('text', P.text)) + row('勾选', check('checked', P.checked)); break;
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
          + row('地图资源', select('map', P.map || '', mapOpts))
          + row('边缘相机', check('camera', P.camera !== false))
          + row('绑定角色', select('bindRole', P.bindRole || '', roleOpts));
        break;
      }
      case 'player': {
        const opts = [['', '（无）']].concat(State.project.assets.map(a => [a.id, a.name]));
        const scripts = State.project.scripts || [];
        const sOpts = [['', '（无）']].concat(scripts.map(s => [s.id, s.name]));
        const val = (v, fb) => v != null && v !== '' ? v : fb;
        const defCols = val(P.cols, 4), defRows = val(P.rows, 1), defFrames = val(P.frames, 4), defFps = val(P.fps, 8);
        const sec = (title) => `<div class="pp-sub" style="font-weight:600;color:#fff;margin:14px 0 8px">${title}</div>`;
        const seg = (key, cur) => {
          const list = [['idle', '待机'], ['walk', '走路'], ['attack', '攻击']];
          const active = list.some(o => o[0] === cur) ? cur : 'idle';
          const idx = Math.max(0, list.findIndex(o => o[0] === active));
          return `<div class="pp-seg" data-seg="${key}" data-value="${active}" style="--i:${idx}">`
            + `<span class="pp-seg-thumb"></span>`
            + list.map(([v, t]) => `<button type="button" class="pp-seg-item${v === active ? ' active' : ''}" data-seg-value="${v}">${t}</button>`).join('')
            + `</div><input type="hidden" data-prop="${key}" value="${active}">`;
        };
        const actionRows = (key, name, src, cols, rows, frames, fps) => sec(name + '动作')
          + row(name + '图集', select(key + 'Src', src, opts))
          + pair('列数', num(key + 'Cols', cols), '行数', num(key + 'Rows', rows))
          + pair('总帧数', num(key + 'Frames', frames), '帧率', num(key + 'Fps', fps));
        extra = row('默认播放', seg('defaultAction', P.defaultAction || 'idle'))
          + actionRows('idle', '待机', P.idleSrc || P.src || '', val(P.idleCols, defCols), val(P.idleRows, defRows), val(P.idleFrames, defFrames), val(P.idleFps, defFps))
          + actionRows('walk', '走路', P.walkSrc || '', val(P.walkCols, 4), val(P.walkRows, 1), val(P.walkFrames, 4), val(P.walkFps, 8))
          + actionRows('attack', '攻击', P.attackSrc || '', val(P.attackCols, 4), val(P.attackRows, 1), val(P.attackFrames, 4), val(P.attackFps, 8))
          + sec('基础属性')
          + row('自动播放', check('autoplay', P.autoplay))
          + row('水平翻转', check('flipX', P.flipX))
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
        const icons = (typeof WIDGET_DEMO !== 'undefined' && Array.isArray(WIDGET_DEMO.skillIcons) && WIDGET_DEMO.skillIcons.length)
          ? WIDGET_DEMO.skillIcons.slice()
          : ['🗡️', '🔥', '❄️', '⚡', '🛡️', '💫', '🏹', '🌀', '💥', '🌿', '🔮'];
        const scripts = State.project.scripts || [];
        const scriptOpts = [['', '（无脚本）']].concat(scripts.map(s => [s.id, s.name]));
        const slots = resolveSkillbarSlots(P, skills);
        let cards = '';
        slots.forEach((cfg, i) => {
          const iconList = icons.includes(cfg.icon) ? icons : [cfg.icon].concat(icons);
          cards += `<div class="pp-skill-card">
            <div class="pp-skill-title">技能 ${i + 1}</div>
            <div class="pp-row"><label>图标</label><select data-skill-index="${i}" data-skill-field="icon">${iconList.map(ic => `<option value="${escapeHTML(ic)}" ${cfg.icon === ic ? 'selected' : ''}>${escapeHTML(ic)}</option>`).join('')}</select></div>
            <div class="pp-row"><label>冷却(秒)</label><input type="number" min="0" step="0.1" value="${cfg.cooldown}" data-skill-index="${i}" data-skill-field="cooldown"></div>
            <div class="pp-row"><label>脚本</label><select data-skill-index="${i}" data-skill-field="script">${scriptOpts.map(([v, t]) => `<option value="${escapeHTML(v)}" ${String(cfg.script) === String(v) ? 'selected' : ''}>${escapeHTML(t)}</option>`).join('')}</select></div>
          </div>`;
        });
        extra = row('排列方向', select('layout', P.layout === 'row' ? 'row' : 'col', [['col', '竖排'], ['row', '横排']]))
          + pair('间距', num('gap', P.gap != null ? P.gap : 6), '图标大小', num('iconSize', P.iconSize != null ? P.iconSize : 0))
          + row('快捷键', check('showKey', P.showKey !== false))
          + pair('背景色', color('bgColor', P.bgColor || '#16181f'), '边框色', color('borderColor', P.borderColor || '#3a3f52'))
          + '<div class="pp-section-title" style="margin-top:14px">技能配置（固定 5 个）</div>'
          + cards;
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
        extra = row('地名', txt('title', P.title)) + row('绑定角色', select('bindRole', P.bindRole || '', roleOpts));
        break;
      }
      case 'combatpopup': {
        extra = row('文本', txt('text', P.text))
          + row('颜色', color('color', P.color || '#ff5340'))
          + row('字号', num('size', P.size != null ? P.size : 13))
          + row('字体', `<input type="text" data-prop="font" value="${escapeHTML(P.font || '')}" placeholder="默认字体">`)
          + row('是否描边', check('stroke', P.stroke))
          + row('是否阴影', check('shadow', P.shadow !== false))
          + row('持续时间', num('duration', P.duration != null ? P.duration : 1.2));
        break;
      }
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
        extra = row('文本', txt('text', P.text != null ? P.text : '←'))
          + row('文本色', color('color', P.color || '#ffffff'))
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
    const parentNode = n.parent ? findNode(n.parent) : null;
    const dispX = parentNode ? n.x - parentNode.x : n.x;
    const dispY = parentNode ? n.y - parentNode.y : n.y;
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
      <div class="pp-row"><label>X</label><input type="number" id="ppX" value="${dispX}"><label style="flex:0 0 20px;text-align:right">Y</label><input type="number" id="ppY" value="${dispY}"></div>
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
      Panels.renderProps();
    });
    bind('ppX', el => {
      const p = n.parent ? findNode(n.parent) : null;
      const target = (+el.value | 0) + (p ? p.x : 0);
      const dx = target - n.x;
      n.x += dx;
      descendantIdsOf(n.id).forEach(id => { const c = findNode(id); if (c) c.x += dx; });   // 后代跟随
    });
    bind('ppY', el => {
      const p = n.parent ? findNode(n.parent) : null;
      const target = (+el.value | 0) + (p ? p.y : 0);
      const dy = target - n.y;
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
        if (key === 'action' || (key === 'items' && (n.type === 'navbar' || n.type === 'tabs')) || (key === 'mode' && n.type === 'particle')) this.renderProps();
      });
    });
    body.querySelectorAll('input[type="range"][data-prop]').forEach(el => {
      const out = el.parentElement.querySelector('.pp-range-val');
      el.addEventListener('input', () => { if (out) out.textContent = el.value + '%'; });
    });
    // 分段滑块：默认播放动作等单选切换
    body.querySelectorAll('[data-seg]').forEach(segEl => {
      const key = segEl.dataset.seg;
      const input = body.querySelector(`[data-prop="${key}"]`);
      const items = Array.from(segEl.querySelectorAll('[data-seg-value]'));
      const selectSeg = v => {
        if (!v || segEl.dataset.value === v) return;
        segEl.dataset.value = v;
        const idx = Math.max(0, items.findIndex(it => it.dataset.segValue === v));
        segEl.style.setProperty('--i', idx);
        items.forEach(it => it.classList.toggle('active', it.dataset.segValue === v));
        if (input) { input.value = v; input.dispatchEvent(new Event('change', { bubbles: true })); }
      };
      items.forEach(it => it.addEventListener('click', () => selectSeg(it.dataset.segValue)));
    });

    // 技能栏：每个技能的图标/冷却时间/脚本
    body.querySelectorAll('[data-skill-field]').forEach(el => {
      el.addEventListener('change', () => {
        pushUndo();
        const idx = +el.dataset.skillIndex;
        const field = el.dataset.skillField;
        const arr = resolveSkillbarSlots(n.props, State.project.skills || []).map(s => Object.assign({}, s));
        const cur = arr[idx];
        if (!cur) return;
        if (field === 'cooldown') {
          let v = parseFloat(el.value);
          if (!isFinite(v) || v < 0) v = 0;
          cur.cooldown = v;
          el.value = v;
        } else {
          cur[field] = el.value;
        }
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
