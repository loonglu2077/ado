/* =====================================================
 * panels-thumbs.js —— 界面预览：场景缩略图渲染
 * 挂载到 Panels（见 panels.js）
 * ===================================================== */
Object.assign(Panels, {

  /* ================= 界面预览（场景缩略图） ================= */
  renderSceneThumbs() {
    const root = document.getElementById('sceneThumbs');
    root.innerHTML = '';
    State.project.scenes.forEach((s, idx) => {
      const card = document.createElement('div');
      card.className = 'scene-card' + (s.id === State.project.currentSceneId ? ' active' : '');
      card.draggable = true;
      card.innerHTML = `
        <div class="sc-thumb"><canvas data-scene="${s.id}"></canvas></div>
        <div class="sc-name">${escapeHTML(s.name)}${s.isStart ? ' ★' : ''}</div>`;
      card.addEventListener('click', () => Toolbar.switchScene(s.id));

      // 拖拽交换场景顺序（2 列网格，按水平中点判定插入前/后）
      card.addEventListener('dragstart', e => {
        e.dataTransfer.setData('scene-index', String(idx));
        e.dataTransfer.effectAllowed = 'move';
      });
      card.addEventListener('dragover', e => {
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const before = e.clientX < r.left + r.width / 2;
        card.classList.toggle('drag-over-left', before);
        card.classList.toggle('drag-over-right', !before);
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over-left', 'drag-over-right'));
      card.addEventListener('drop', e => {
        e.preventDefault();
        card.classList.remove('drag-over-left', 'drag-over-right');
        const from = +e.dataTransfer.getData('scene-index');
        if (isNaN(from)) return;
        const r = card.getBoundingClientRect();
        const before = e.clientX < r.left + r.width / 2;
        let to = idx + (before ? 0 : 1);
        if (from === to || from + 1 === to) return;
        const scenes = State.project.scenes;
        const [item] = scenes.splice(from, 1);
        if (from < to) to--;
        scenes.splice(to, 0, item);
        markDirty();
        App.refreshAll();
      });

      root.appendChild(card);
      this.drawThumb(card.querySelector('canvas'), s);
    });
  },

  /** 用 canvas 画场景缩略图（简化色块表示） */
  drawThumb(cv, scene) {
    const p = State.project;
    const W = 180, H = Math.round(180 * p.designH / p.designW);
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const k = W / p.designW;
    // 背景
    g.fillStyle = '#171a24';
    g.fillRect(0, 0, W, H);
    const colorOf = n => {
      switch (n.type) {
        case 'tilemap': return '#cfc3a0';
        case 'rect': return n.props.fill || '#3a4568';
        case 'grid': return 'rgba(74,85,120,.45)';
        case 'panel': return 'rgba(40,48,72,.9)';
        case 'button': return n.props.bg || '#2e6bd6';
        case 'label': case 'marquee': case 'richtext': return 'rgba(255,255,255,.75)';
        case 'image': return 'rgba(140,150,180,.45)';
        case 'sprite': return 'rgba(170,130,220,.5)';
        case 'spritesheet': return 'rgba(170,130,220,.5)';
        case 'particle': case 'particletrail': case 'svgpath': return 'rgba(255,215,106,.5)';
        case 'chatbox': return 'rgba(0,0,0,.65)';
        case 'navbar': return '#202742';
        case 'list': return 'rgba(30,36,56,.9)';
        case 'input': return '#e8e8e8';
        case 'tabs': return '#1a2030';
        case 'healthbar': case 'progressbar': return '#b31b10';
        case 'minimap': return '#d8d2c2';
        case 'infodialog': return 'rgba(60,50,20,.95)';
        case 'skillbar': case 'supplybar': return '#16181f';
        case 'player': return '#8a8f9c';
        case 'avatar': return '#3d4a6b';
        case 'currency': return 'rgba(0,0,0,.6)';
        case 'joystick': return 'rgba(210,225,255,.28)';
        case 'talenttree': return '#1b2133';
        case 'backbutton': return '#2b3245';
        default: return 'rgba(120,130,160,.5)';
      }
    };
    scene.nodes.forEach(n => {
      if (n.hidden) return;
      if (n.type === 'joystick') {
        const cx = (n.x + n.w / 2) * k, cy = (n.y + n.h / 2) * k;
        const rr = Math.max(1, Math.min(n.w, n.h) * k / 2);
        g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2);
        g.fillStyle = 'rgba(210,225,255,.22)'; g.fill();
        g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.55)'; g.stroke();
        g.beginPath(); g.arc(cx, cy, rr * .42, 0, Math.PI * 2);
        g.fillStyle = 'rgba(235,242,255,.7)'; g.fill();
        return;
      }
      if (n.type === 'talenttree') {
        const branches = WIDGET_DEMO.talentBranches || [];
        g.fillStyle = '#1b2133';
        g.fillRect(n.x * k, n.y * k, n.w * k, n.h * k);
        const cols = Math.max(1, branches.length);
        branches.forEach((b, bi) => {
          const cx = n.x * k + (bi + 0.5) * n.w * k / cols;
          const colTop = n.y * k + n.h * k * 0.22;
          g.strokeStyle = b.color;
          g.lineWidth = 1;
          g.globalAlpha = .55;
          g.beginPath();
          g.moveTo(cx, colTop);
          g.lineTo(cx, n.y * k + n.h * k * 0.86);
          g.stroke();
          g.globalAlpha = 1;
          b.talents.forEach((t, ti) => {
            const cy = colTop + ti * (n.h * k * 0.24);
            const rr = Math.max(1.5, Math.min(n.w * k / cols, n.h * k) * .09);
            g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2);
            g.fillStyle = '#2b3450'; g.fill();
            g.strokeStyle = b.color; g.lineWidth = 1; g.stroke();
          });
        });
        return;
      }
      g.fillStyle = colorOf(n);
      g.fillRect(n.x * k, n.y * k, Math.max(1, n.w * k), Math.max(1, n.h * k));
      // 图片类资源画出真实图
      if (n.type === 'image' && n.props.src) {
        const url = assetUrl(n.props.src);
        if (url) {
          const img = new Image();
          img.onload = () => g.drawImage(img, n.x * k, n.y * k, n.w * k, n.h * k);
          img.src = url;
        }
      }
      if (n.type === 'spritesheet' && n.props.src) {
        const url = assetUrl(n.props.src);
        if (url) {
          const img = new Image();
          img.onload = () => {
            const cols = Math.max(1, n.props.cols | 0 || 1);
            const rows = Math.max(1, n.props.rows | 0 || 1);
            const capacity = cols * rows;
            const total = Math.max(1, Math.min(capacity, n.props.frames | 0 || capacity));
            const frame = Math.max(0, Math.min(total - 1, n.props.frame | 0 || 0));
            const fw = img.width / cols, fh = img.height / rows;
            const sx = (frame % cols) * fw, sy = Math.floor(frame / cols) * fh;
            g.drawImage(img, sx, sy, fw, fh, n.x * k, n.y * k, n.w * k, n.h * k);
          };
          img.src = url;
        }
      }
    });
  },

  refreshCurrentThumb() {
    const cv = document.querySelector(`#sceneThumbs canvas[data-scene="${State.project.currentSceneId}"]`);
    if (cv) this.drawThumb(cv, curScene());
  },

});
