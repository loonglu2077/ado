/* =====================================================
 * render.js —— 节点控件渲染（编辑器舞台 / 预览运行共用）
 * ===================================================== */

function escapeHTML(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 根据资源 id 查找资源地址：内嵌 dataUrl 优先，其次外置相对路径 url（打包产物里资源独立成文件） */
function assetUrl(idOrName) {
  const a = State.project.assets.find(a => a.id === idOrName || a.name === idOrName);
  return a ? (a.dataUrl || a.url || '') : '';
}

/** 富文本标记转 HTML：支持 <color=#hex> <b> <i> <size=n> <br>，文字内容转义 */
function richTextToHTML(src, base) {
  // 复用共享 parseMarkup（见 richtext-markup.js）解析为 runs，再输出 HTML span/<br>
  return parseMarkup(String(src), base).map(r => {
    if (r.text === '\n') return '<br>';
    return `<span style="color:${escapeHTML(r.color)};font-size:${r.size}px;${r.bold ? 'font-weight:700;' : ''}${r.italic ? 'font-style:italic;' : ''}">${escapeHTML(r.text)}</span>`;
  }).join('');
}

/**
 * 渲染节点内部内容 HTML（不含外层定位容器）
 */
function renderWidgetHTML(node) {
  const p = node.props || {};
  switch (node.type) {
    case 'container':   // 通用容器：自身不渲染，仅作子元素宿主
    case 'group':
      return `<div class="w-group"></div>`;

    case 'rect':
      return `<div class="w-rect" style="background:${escapeHTML(p.fill || '#3a4568')};border-radius:${p.radius | 0}px;opacity:${p.opacity != null ? p.opacity : 1}"></div>`;

    case 'prefab': {
      // 预制体组件：内嵌渲染引用资产的模板树（根+后代），实时读取
      const pf = (typeof findPrefab === 'function') ? findPrefab(p.ref) : null;
      if (!pf) return `<div class="w-group" style="border:1px dashed #5ea0ff;color:#5ea0ff;display:flex;align-items:center;justify-content:center;font-size:12px">预制体缺失</div>`;
      const ox = pf.node.x, oy = pf.node.y;
      let inner = '';
      [pf.node].concat(pf.children || []).forEach(tn => {
        if (tn.hidden) return;
        inner += `<div class="node" style="position:absolute;left:${tn.x - ox}px;top:${tn.y - oy}px;width:${tn.w}px;height:${tn.h}px"><div class="node-inner">${renderWidgetHTML(tn)}</div></div>`;
      });
      return `<div class="w-prefab" style="position:relative;width:100%;height:100%">${inner}</div>`;
    }

    case 'grid': {
      // DOM 路径：重复线性渐变背景画网格
      const cell = Math.max(4, p.cell | 0 || 20);
      const thick = Math.max(1, Math.round(+p.thick || 1));
      const c = escapeHTML(p.color || '#4a5578');
      const op = p.opacity != null ? p.opacity : .6;
      const bg = p.fill ? `background-color:${escapeHTML(p.fill)};` : '';
      return `<div class="w-grid" style="${bg}opacity:${op};background-image:linear-gradient(to right,${c} ${thick}px,transparent ${thick}px),linear-gradient(to bottom,${c} ${thick}px,transparent ${thick}px);background-size:${cell}px ${cell}px"></div>`;
    }

    case 'label': {
      const shadow = p.shadow ? 'text-shadow:0 1px 2px rgba(0,0,0,.8);' : '';
      const justify = p.align === 'center' ? 'center' : (p.align === 'right' ? 'flex-end' : 'flex-start');
      return `<div class="w-label" style="color:${escapeHTML(p.color || '#fff')};font-size:${p.size || 14}px;${p.bold ? 'font-weight:700;' : ''}${shadow}justify-content:${justify};width:100%;height:100%">${escapeHTML(p.text)}</div>`;
    }

    case 'marquee': {
      // DOM 路径：内层 span 带 100% 内边距后整体平移，循环滚动
      const size = Math.max(8, p.size | 0 || 14);
      const speed = Math.max(5, +p.speed || 60);
      const dur = ((node.w + String(p.text || '').length * size) / speed).toFixed(2);
      const rev = p.dir === 'right' ? 'animation-direction:reverse;' : '';
      return `<div class="w-marquee"><span style="color:${escapeHTML(p.color || '#ffd76a')};font-size:${size}px;${p.bold ? 'font-weight:700;' : ''}animation-duration:${dur}s;${rev}">${escapeHTML(p.text || '')}</span></div>`;
    }

    case 'richtext': {
      // DOM 路径：标记解析为内联 span 混排
      return `<div class="w-richtext">${richTextToHTML(p.text || '', { color: p.color || '#ffffff', size: Math.max(8, p.size | 0 || 14) })}</div>`;
    }

    case 'image': {
      const url = p.src ? assetUrl(p.src) : '';
      if (url) return `<div class="w-image" style="background-image:url('${url}');background-size:${p.fit === 'cover' ? 'cover' : 'contain'}"></div>`;
      return `<div class="w-image" style="border:1px dashed #8a90a5;background:rgba(255,255,255,.06)">图片</div>`;
    }

    case 'nineslice': {
      const bw = p.border | 0 || 8;
      const url = p.src ? assetUrl(p.src) : '';
      // 有贴图时用 CSS border-image 实现同样的九宫格拉伸语义；无贴图保留占位样式
      if (url) return `<div class="w-nine" style="border-width:${bw}px;background:none;border-radius:0;border-style:solid;border-color:transparent;border-image:url('${url}') ${bw} fill stretch"></div>`;
      return `<div class="w-nine" style="border-width:${bw}px"></div>`;
    }

    case 'particle': {
      // DOM 路径：若干个 CSS 动画光点循环上浮（PIXI 路径才是完整粒子系统）
      const n = Math.min(14, Math.max(6, ((p.count | 0 || 30) / 3) | 0));
      const sz = Math.max(2, p.size | 0 || 6);
      const c = escapeHTML(p.color || '#ffd76a');
      let dots = '';
      for (let i = 0; i < n; i++) {
        const l = (Math.random() * 90 + 5).toFixed(1);
        const dur = (Math.random() * 1.5 + 1.2).toFixed(2);
        const delay = (Math.random() * 2).toFixed(2);
        dots += `<span style="left:${l}%;width:${sz}px;height:${sz}px;background:${c};animation-duration:${dur}s;animation-delay:-${delay}s"></span>`;
      }
      return `<div class="w-particle">${dots}</div>`;
    }

    case 'svgpath': {
      // DOM 路径：原生 SVG animateMotion 沿路径运动
      const d = escapeHTML(String(p.path || '').trim());
      const c = escapeHTML(p.color || '#ffd76a');
      const dur = Math.max(.1, +p.duration || 3);
      const r = Math.max(1, (+p.size || 14) / 2);
      return `<svg class="w-svgpath" width="100%" height="100%">
        ${p.showPath !== false ? `<path d="${d}" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 3" opacity=".45"/>` : ''}
        <circle r="${r}" fill="${c}"><animateMotion dur="${dur}s" repeatCount="${p.loop === false ? '1' : 'indefinite'}" path="${d}"/></circle>
      </svg>`;
    }

    case 'chatbox': {
      // DOM 路径：黑色半透底 + 频道页签 + 彩色前缀消息（支持 BBCode）+ 输入提示栏
      const op = p.opacity != null ? +p.opacity : .8;
      const fs = Math.max(8, p.size | 0 || 14);
      const tabs = String(p.tabs || '综合,世界,队伍,公会').split(/[,，]/).map(s => s.trim()).filter(Boolean);
      const tabHtml = tabs.map((t, i) => `<span class="cb-tab${i === 0 ? ' on' : ''}">${escapeHTML(t)}</span>`).join('');
      // BBCode 转富文本标记后复用 richTextToHTML（bbToMarkup 见 richtext-markup.js）
      const bb = s => richTextToHTML(bbToMarkup(s), { color: '#d8dce6', size: fs });
      const MSGS = WIDGET_DEMO.chatMsgs.map(m => [m.ch, WIDGET_DEMO.chatColors[m.ch] || '#d8dce6', m.text]);
      const msgHtml = MSGS.map(([ch, c, msg]) => `<div class="cb-msg"><span style="color:${c}">【${ch}】</span>${bb(msg)}</div>`).join('');
      const input = `<div class="cb-input"><span class="cb-hint">按 Enter 输入消息</span><svg class="cb-send" viewBox="0 0 24 24"><path d="M2 3 L22 12 L2 21 L7 12 Z" fill="#ffd76a"/></svg></div>`;
      return `<div class="w-chatbox" style="background:rgba(0,0,0,${op});font-size:${fs}px"><div class="cb-tabs">${tabHtml}</div><div class="cb-body">${msgHtml}</div>${input}</div>`;
    }

    case 'sprite': {
      const cols = Math.max(1, p.cols | 0 || 1);
      const rows = Math.max(1, p.rows | 0 || 1);
      const frames = Math.max(1, Math.min(cols * rows, p.frames | 0 || cols * rows));
      const fps = Math.max(1, Math.min(60, +p.fps || 8));
      const attrs = `data-cols="${cols}" data-rows="${rows}" data-frames="${frames}" data-fps="${fps}" data-play="${p.autoplay ? 1 : 0}"`;
      // 战斗标记（faction）仅作为数据属性保存，不在组件上显示
      // 缩放与翻转：CSS transform 围绕中心生效（翻转用负缩放）
      const scale = Math.max(.05, +p.scale || 1);
      const flip = String(p.flip || '');
      const sx = scale * (flip.includes('x') ? -1 : 1), sy = scale * (flip.includes('y') ? -1 : 1);
      const xf = (sx !== 1 || sy !== 1) ? `;transform:scale(${sx},${sy})` : '';
      const url = p.src ? assetUrl(p.src) : '';
      if (url) return `<div class="w-sprite" ${attrs} style="background-image:url('${url}');background-size:${cols * 100}% ${rows * 100}%;background-position:0% 0%${xf}"></div>`;
      return `<div class="w-sprite no-img" ${attrs}>动画 <span class="fidx">1</span>/${frames}帧</div>`;
    }

    case 'panel':
      return `<div class="w-panel" style="opacity:${p.opacity != null ? p.opacity : .85}"></div>`;

    case 'list': {
      const rows = Math.max(1, Math.min(30, p.rows | 0 || 5));
      let lis = '';
      for (let i = 0; i < rows; i++) lis += '<div class="li"></div>';
      return `<div class="w-list">${lis}</div>`;
    }

    case 'bag': {
      const cols = Math.max(1, Math.min(12, p.cols | 0 || 8));
      const rows = Math.max(1, Math.min(20, p.rows | 0 || 8));
      const count = Math.max(0, Math.min(cols * rows, p.count | 0));
      // 绑定数据表时从工程数据库取物品（名称/图标/品质/数量），否则用演示数据
      const DB = (p.table && State.project.db && State.project.db[p.table] && State.project.db[p.table].length) ? State.project.db[p.table] : null;
      const NAMES = WIDGET_DEMO.bagNames, ICONS = WIDGET_DEMO.bagIcons, QCOLOR = WIDGET_DEMO.bagQColor;  // 共用：名称/图标/品质色
      let cells = '';
      for (let i = 0; i < cols * rows; i++) {
        if (i < count) {
          if (DB) {
            const r = DB[i % DB.length];
            const qc = QCOLOR[(+r.quality || 0) % 5];
            const cnt = (r.count != null && r.count !== '') ? +r.count : 1;
            cells += `<div class="cell"><div class="it" style="--q:${qc}" data-name="${escapeHTML(r.name || '')}" data-cnt="${cnt}">${escapeHTML(r.icon || '')}<b>${cnt}</b></div></div>`;
          } else {
            const cnt = ((i * 37) % 98) + 1;
            cells += `<div class="cell"><div class="it" style="--q:${QCOLOR[(i * 3) % 5]}" data-name="${NAMES[i % 8]}" data-cnt="${cnt}">${ICONS[i % 8]}<b>${cnt}</b></div></div>`;
          }
        } else {
          cells += '<div class="cell"></div>';
        }
      }
      return `<div class="w-bag"><div class="bag-scroll"><div class="bag-grid" style="grid-template-columns:repeat(${cols},1fr)">${cells}</div></div></div>`;
    }

    case 'hlist': {
      // 横向列表：1×N 固定尺寸格子，仅左右滑动
      const count = Math.max(1, Math.min(30, p.count | 0 || 8));
      const cw = Math.max(20, +p.cellW || 100), ch = Math.max(20, +p.cellH || 200), gap = Math.max(0, +p.gap || 0);
      const NAMES = WIDGET_DEMO.hlNames, ICONS = WIDGET_DEMO.hlIcons;  // 共用：名称/图标
      let cells = '';
      for (let i = 0; i < count; i++) {
        cells += `<div class="cell" style="width:${cw}px;height:${ch}px" data-name="${NAMES[i % 8]}"><div class="ic">${ICONS[i % 8]}</div><div class="nm">${NAMES[i % 8]}</div><div class="no">No.${i + 1}</div></div>`;
      }
      return `<div class="w-hlist"><div class="hlist-scroll"><div class="hlist-track" style="gap:${gap}px">${cells}</div></div></div>`;
    }

    case 'button':
      return `<div class="w-button" style="background-color:${escapeHTML(p.bg || '#2e6bd6')};color:${escapeHTML(p.color || '#fff')};font-size:${p.size || 14}px">${escapeHTML(p.text || '按钮')}</div>`;

    case 'progressbar': {
      const v = Math.max(0, Math.min(100, +p.value || 0));
      return `<div class="w-progress-outer"><div class="w-progress-inner" style="width:${v}%;background:${escapeHTML(p.color || '#ff5340')}"></div></div>`;
    }

    case 'tabs': {
      const items = String(p.items || '').split(',').filter(Boolean);
      const act = p.active | 0;
      return `<div class="w-tabs">${items.map((t, i) =>
        `<div class="tab${i === act ? ' on' : ''}" data-tab-i="${i}">${escapeHTML(t.trim())}</div>`).join('')}</div>`;
    }

    case 'input':
      return `<div class="w-input"><span class="ph">${escapeHTML(p.placeholder || '')}</span></div>`;

    case 'navbar': {
      const items = String(p.items || '').split(',').filter(Boolean);
      const act = p.active | 0;
      return `<div class="w-navbar">${items.map((t, i) =>
        `<div class="nv${i === act ? ' on' : ''}" data-nav-i="${i}">${escapeHTML(t.trim())}</div>`).join('')}</div>`;
    }

    case 'infodialog':
      return `<div class="w-infodialog">${escapeHTML(p.text || '').replace(/\n/g, '<br>')}</div>`;

    case 'checkbox':
      return `<div class="w-label" style="color:#fff;font-size:13px;gap:6px"><span style="display:inline-block;width:15px;height:15px;border:1px solid #888;border-radius:3px;background:${p.checked ? '#2e6bd6' : 'transparent'};text-align:center;line-height:14px;color:#fff;font-size:11px">${p.checked ? '✓' : ''}</span>${escapeHTML(p.text || '')}</div>`;

    case 'slider': {
      const v = Math.max(0, Math.min(100, +p.value || 0));
      return `<div class="w-slider" style="width:100%;height:100%;display:flex;align-items:center"><div class="track" style="flex:1;height:6px;background:#333c56;border-radius:3px;position:relative"><div class="fill" style="width:${v}%;height:100%;background:#2e6bd6;border-radius:3px"></div><div class="thumb" style="position:absolute;left:${v}%;top:50%;transform:translate(-50%,-50%);width:14px;height:14px;border-radius:50%;background:#fff;border:2px solid #2e6bd6"></div></div></div>`;
    }

    case 'rigidbody': {
      // Unity 风格物理组件占位：绿色 gizmo 线框，运动学刚体为橙色
      return `<div class="w-rigidbody${p.isKinematic ? ' kinematic' : ''}"><div class="rb-icon">◍</div><div class="rb-name">Rigidbody</div><div class="rb-meta">M:${p.mass} · ${p.isKinematic ? 'Kinematic' : (p.useGravity ? 'Gravity' : 'No Gravity')}</div></div>`;
    }

    case 'collider': {
      // Unity 碰撞体 gizmo：绿色实线框；触发器为青色点线
      const MAT = { bouncy: '弹性', icy: '冰面', wooden: '木质', metal: '金属' };
      return `<div class="w-collider${p.isTrigger ? ' trigger' : ''}"><div class="cl-icon">▣</div><div class="cl-name">Collider</div><div class="cl-meta">${p.isTrigger ? 'Trigger' : (MAT[p.material] || 'Collision')}</div></div>`;
    }

    case 'capsule': {
      // Unity 胶囊碰撞体 gizmo：按 Radius/Height/Direction 画内切胶囊（1单位=节点短边）
      const MAT = { bouncy: '弹性', icy: '冰面', wooden: '木质', metal: '金属' };
      const unit = Math.min(node.w, node.h);
      const r = Math.max(2, (p.radius != null ? +p.radius : 0.5) * unit);
      const H = Math.max((+p.height || 2) * unit, 2 * r);
      let cw, ch;                                   // 胶囊像素宽高（按方向）
      if (p.direction === 'x') { cw = H; ch = 2 * r; }
      else if (p.direction === 'z') { cw = 2 * r; ch = 2 * r; }   // Z 轴在 2D 投影为圆
      else { cw = 2 * r; ch = H; }
      return `<div class="w-capsule${p.isTrigger ? ' trigger' : ''}"><div class="cap-shape" style="width:${cw}px;height:${ch}px;border-radius:${Math.min(cw, ch) / 2}px"><div class="cl-icon">⬭</div><div class="cl-name">Capsule</div><div class="cl-meta">${p.isTrigger ? 'Trigger' : (MAT[p.material] || 'Collision')}</div></div></div>`;
    }

    /* ---------- 游戏控件 ---------- */
    case 'tilemap': {
      // 无背景色只保留格子线；障碍格子红色半透标记；绑定地图资源时以资源数据为准
      const ref = p.map && State.project.tilemaps ? State.project.tilemaps.find(t => t.id === p.map) : null;
      const cell = ref ? ref.cell : (p.cell | 0 || 32);
      const obs = (ref ? ref.obstacles : p.obstacles || []).map(k => {
        const [c, r] = String(k).split(',').map(Number);
        return `<i style="left:${c * cell}px;top:${r * cell}px;width:${cell}px;height:${cell}px"></i>`;
      }).join('');
      return `<div class="w-tilemap" style="background-size:${cell}px ${cell}px">${obs}</div>`;
    }

    case 'player': {
      // 缩放与水平翻转：CSS transform 围绕中心生效（翻转用负缩放）
      const scale = Math.max(.05, +p.scale || 1);
      const sx = scale * (p.flipX ? -1 : 1);
      const xf = (sx !== 1 || scale !== 1) ? `;transform:scale(${sx},${scale})` : '';
      const url = p.src ? assetUrl(p.src) : '';
      if (url) {
        // 绑定雪碧图：复用 .w-sprite 序列帧播放器（图片配置同动画组件）
        const cols = Math.max(1, p.cols | 0 || 1);
        const rows = Math.max(1, p.rows | 0 || 1);
        const frames = Math.max(1, Math.min(cols * rows, p.frames | 0 || cols * rows));
        const fps = Math.max(1, Math.min(60, +p.fps || 8));
        const attrs = `data-cols="${cols}" data-rows="${rows}" data-frames="${frames}" data-fps="${fps}" data-play="${p.autoplay ? 1 : 0}"`;
        return `<div class="w-sprite" ${attrs} style="background-image:url('${url}');background-size:${cols * 100}% ${rows * 100}%;background-position:0% 0%${xf}"></div>`;
      }
      return `<div class="w-player" style="${xf.slice(1)}"><div class="body"></div></div>`;
    }

    case 'avatar': {
      const headUrl = p.src ? assetUrl(p.src) : '';
      const headStyle = headUrl ? ` style="background:url('${headUrl}') center/cover no-repeat"` : '';
      return `<div class="w-avatar"><div class="head"${headStyle}></div><div class="info"><div class="lv">lv.${p.level | 0 || 1}${p.name ? `<span class="nick">${escapeHTML(p.name)}</span>` : ''}</div><div class="bar"><i style="width:${Math.max(0, Math.min(100, +p.hp || 70))}%"></i></div></div></div>`;
    }

    case 'currency':
      return `<div class="w-currency"><div class="coin${p.kind === 'blue' ? ' blue' : ''}"></div><div class="amt">${escapeHTML(p.amount)}</div></div>`;

    case 'skillbar': {
      const slots = Math.max(1, Math.min(12, p.slots | 0 || 6));
      const row = (node.w || 0) > (node.h || 0);       // 自动适应：宽>高横排，否则竖排
      const ICONS = WIDGET_DEMO.skillIcons, KEYS = WIDGET_DEMO.skillKeys;
      let s = '';
      for (let i = 0; i < slots; i++) {
        const cd = (i % 3 === 2);                       // 确定性冷却演示：每第3格
        const remain = ((i * 7) % 8) + 1;               // 倒计时秒数 1..8
        const frac = Math.round((remain / 9) * 100);    // 遮罩高度占比
        const mask = cd ? `<span class="cdmask" style="height:${frac}%"></span><span class="cdnum">${remain}</span>` : '';
        s += `<div class="sk${cd ? ' cd' : ''}"><span class="ic">${ICONS[i % ICONS.length]}</span><span class="key">${KEYS[i % KEYS.length]}</span>${mask}</div>`;
      }
      return `<div class="w-skillbar ${row ? 'row' : 'col'}">${s}</div>`;
    }

    case 'healthbar': {
      const v = Math.max(0, Math.min(100, +p.value || 0));
      return `<div class="w-healthbar"><div class="hb" style="width:${v}%"></div></div>`;
    }

    case 'minimap':
      return `<div class="w-minimap">${p.title ? `<div style="position:absolute;left:0;right:0;bottom:0;background:rgba(0,0,0,.65);color:#fff;font-size:12px;text-align:center;padding:2px 0">${escapeHTML(p.title)}</div>` : ''}</div>`;

    case 'combatpopup':
      return `<div class="w-combatpopup">${escapeHTML(p.text || '-128')}</div>`;

    case 'supplybar':
      return `<div class="w-supplybar"><div class="sp"></div></div>`;

    default:
      return `<div class="w-rect" style="background:#444"></div>`;
  }
}

/**
 * 把场景渲染到容器（编辑模式 / 运行模式共用）
 * @param {HTMLElement} container 目标容器（自身即舞台，尺寸=设计分辨率）
 * @param {Object} scene 场景数据
 * @param {boolean} runMode 运行模式（不渲染隐藏节点提示，绑定交互）
 */
function renderSceneInto(container, scene, runMode) {
  container.innerHTML = '';
  const p = State.project;
  container.style.width = p.designW + 'px';
  container.style.height = p.designH + 'px';
  scene.nodes.forEach(node => {
    if (node.hidden && runMode) return;
    const el = document.createElement('div');
    el.className = 'node' + (node.locked && !runMode ? ' locked' : '');
    el.dataset.id = node.id;
    el.style.left = node.x + 'px';
    el.style.top = node.y + 'px';
    el.style.width = node.w + 'px';
    el.style.height = node.h + 'px';
    if (node.hidden && !runMode) el.style.opacity = '0.3';
    el.innerHTML = `<div class="node-inner">${renderWidgetHTML(node)}</div>`;
    container.appendChild(el);
  });
}

/* =====================================================
 * 雪碧图序列帧全局播放器（仅 DOM 方案使用）
 * 扫描页面上所有 .w-sprite，按各自 fps 推进 background-position。
 * 编辑器/预览已改用 PIXI 渲染（页面无 .w-sprite 节点），
 * 存在 PixiRender 时短路；仅在 APK 单文件产物中生效。
 * ===================================================== */
(function spriteTicker() {
  const t0 = performance.now();
  setInterval(() => {
    if (typeof PixiRender !== 'undefined') return;   // 编辑器/预览已用 PIXI，短路
    const els = document.querySelectorAll('.w-sprite');
    if (!els.length) return;
    const t = (performance.now() - t0) / 1000;
    els.forEach(el => {
      if (el.dataset.play !== '1') return;
      const cols = +el.dataset.cols || 1;
      const rows = +el.dataset.rows || 1;
      const frames = +el.dataset.frames || 1;
      const fps = +el.dataset.fps || 8;
      const i = Math.floor(t * fps) % frames;
      if (el.classList.contains('no-img')) {
        // 无图占位：滚动帧号演示播放节奏
        const s = el.querySelector('.fidx');
        if (s && s.textContent !== String(i + 1)) s.textContent = i + 1;
      } else {
        const col = i % cols, row = Math.floor(i / cols);
        el.style.backgroundPosition =
          (cols > 1 ? col * (100 / (cols - 1)) : 0) + '% ' +
          (rows > 1 ? row * (100 / (rows - 1)) : 0) + '%';
      }
    });
  }, 1000 / 30);
})();
