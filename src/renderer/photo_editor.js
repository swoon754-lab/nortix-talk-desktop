'use strict';
/**
 * Nortix Talk+ Pro Photo Studio (HTML5 Canvas)
 * 8 tool categories:
 * 1. Crop & Transform (Free, 1:1, 4:3, 3:4, 16:9, 9:16, Rotate -90/+90, Straighten -45..+45, Flip H/V)
 * 2. Light & Color Adjustments (8 sliders: Brightness, Contrast, Saturation, Warmth, Hue, Blur, Vignette, Fade)
 * 3. 16 Studio Filters (Original, Vivid, B&W, Noir, Warm, Cool, Vintage, Sepia, Cinema, Cyberpunk, Sunset, Pastel, Drama, Retro, Polaroid, Invert)
 * 4. Brushes & Censor (Pen, Highlighter, Neon, Dashed, Pixelate Censor, Eraser + 14 colors + thickness)
 * 5. Shapes (Arrow, Rect, Filled Rect, Circle, Line)
 * 6. Rich Text Layers (4 fonts, 4 background styles, 14 colors, size, drag & delete)
 * 7. Stickers (36 stickers, size & drag)
 * 8. Photo Overlay & Frames (None, Polaroid, White Border, Cinema Bars, Neon Glow, Circle Mask) + Undo/Redo
 */
(function () {
  const COLORS = [
    '#ffffff', '#000000', '#ff5c5c', '#ff9f43', '#ffd93d', '#3df0a6', '#2dd4bf',
    '#3bbdfa', '#5c7cfa', '#b388ff', '#ff6fa5', '#e84393', '#a29bfe', '#8e8e93'
  ];

  const STICKERS = [
    '🔥', '❤️', '⚡', '⭐', '🎉', '😎', '😂', '😍', '🤩', '🥳', '👑', '💎',
    '🚀', '💯', '✅', '❌', '⚠️', '🔒', '🔑', '🛡️', '🎯', '💡', '🎵', '🎧',
    '📸', '🎬', '🌍', '☀️', '🌙', '🌈', '❄️', '🍀', '🍕', '☕', '🎁', '🏆'
  ];

  const FILTERS = [
    { id: 'none', name: 'Оригінал', css: '' },
    { id: 'vivid', name: 'Яскравий', css: 'saturate(1.45) contrast(1.12)' },
    { id: 'bw', name: 'Ч/Б', css: 'grayscale(1) contrast(1.1)' },
    { id: 'noir', name: 'Нуар', css: 'grayscale(1) contrast(1.45) brightness(0.92)' },
    { id: 'warm', name: 'Теплий', css: 'sepia(0.28) saturate(1.25) brightness(1.04)' },
    { id: 'cool', name: 'Холодний', css: 'hue-rotate(14deg) saturate(1.15) brightness(1.03)' },
    { id: 'vintage', name: 'Вінтаж', css: 'sepia(0.45) contrast(0.95) brightness(1.05) saturate(0.85)' },
    { id: 'sepia', name: 'Сепія', css: 'sepia(0.85) contrast(1.05)' },
    { id: 'cinema', name: 'Кіно', css: 'contrast(1.22) saturate(1.18) sepia(0.15) hue-rotate(-8deg)' },
    { id: 'cyber', name: 'Кіберпанк', css: 'saturate(1.65) contrast(1.2) hue-rotate(-22deg)' },
    { id: 'sunset', name: 'Захід', css: 'sepia(0.35) saturate(1.5) hue-rotate(-12deg) brightness(1.03)' },
    { id: 'pastel', name: 'Пастель', css: 'saturate(0.78) brightness(1.12) contrast(0.9)' },
    { id: 'drama', name: 'Драма', css: 'contrast(1.4) saturate(0.85) brightness(0.94)' },
    { id: 'retro', name: 'Ретро 80s', css: 'sepia(0.25) hue-rotate(25deg) saturate(1.35) contrast(1.08)' },
    { id: 'polaroid', name: 'Поляроїд', css: 'contrast(1.08) brightness(1.08) sepia(0.18) saturate(1.12)' },
    { id: 'invert', name: 'Негатив', css: 'invert(1)' },
  ];

  const FRAMES = [
    { id: 'none', name: 'Без рамки' },
    { id: 'white', name: 'Біла рамка' },
    { id: 'polaroid', name: 'Поляроїд' },
    { id: 'cinema', name: 'Кіноплівка' },
    { id: 'neon', name: 'Неонова' },
    { id: 'circle', name: 'Кругла маска' },
  ];

  function mk(tag, cls, txt) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function openPhotoEditor(srcDataUrl, onSave) {
    const baseImg = new Image();
    baseImg.onload = () => mountEditor(baseImg, onSave);
    baseImg.src = srcDataUrl;
  }

  function mountEditor(initialImg, onSave) {
    let curImg = initialImg;
    const state = {
      tab: 'adjust',
      cropRatio: 0,
      crop: { x: 0, y: 0, w: initialImg.width, h: initialImg.height },
      rotFine: 0,
      flipH: false,
      flipV: false,
      adj: { bright: 0, contrast: 0, sat: 0, warm: 0, hue: 0, blur: 0, vignette: 0, fade: 0 },
      filter: 'none',
      frame: 'none',
      brushType: 'pen', // pen | marker | neon | dash | pixel | eraser
      shapeType: 'arrow', // arrow | rect | fillrect | circle | line
      color: '#ff5c5c',
      size: 8,
      textStyle: 'pill', // outline | pill | accent | neon
      textFont: 'sans-serif',
      ops: [],
      redoStack: [],
    };

    const ov = mk('div', 'pe-overlay');
    const winBox = mk('div', 'pe-window');

    // Top bar
    const top = mk('div', 'pe-top');
    const closeBtn = mk('button', 'pe-btn', '✕ Скасувати');
    const undoBtn = mk('button', 'pe-btn', '↶ Назад');
    const redoBtn = mk('button', 'pe-btn', '↷ Вперед');
    const clearBtn = mk('button', 'pe-btn', 'Скинути все');
    const spacer = mk('div', 'pe-spacer');
    const saveBtn = mk('button', 'pe-btn primary', '✓ Готово');
    top.append(closeBtn, undoBtn, redoBtn, clearBtn, spacer, saveBtn);

    // Canvas stage
    const stage = mk('div', 'pe-stage');
    const cv = document.createElement('canvas');
    cv.className = 'pe-canvas';
    const ctx = cv.getContext('2d');
    stage.appendChild(cv);

    // Sub-panel & Tabs
    const bottom = mk('div', 'pe-bottom');
    const subPanel = mk('div', 'pe-sub');
    const tabBar = mk('div', 'pe-tabs');

    const TABS = [
      { id: 'crop', label: 'Кадр і кут' },
      { id: 'adjust', label: 'Світло і колір' },
      { id: 'filter', label: '16 Фільтрів' },
      { id: 'draw', label: 'Пензлі і цензура' },
      { id: 'shape', label: 'Фігури і стрілки' },
      { id: 'text', label: 'Текст і шрифти' },
      { id: 'sticker', label: 'Стікери' },
      { id: 'frame', label: 'Фото і рамки' },
    ];

    const tabBtns = {};
    for (const tb of TABS) {
      const b = mk('button', 'pe-tab', tb.label);
      b.addEventListener('click', () => {
        state.tab = tb.id;
        syncTabs();
        renderSubPanel();
        renderCanvas();
      });
      tabBtns[tb.id] = b;
      tabBar.appendChild(b);
    }

    bottom.append(subPanel, tabBar);
    winBox.append(top, stage, bottom);
    ov.appendChild(winBox);
    document.body.appendChild(ov);

    function syncTabs() {
      for (const [id, b] of Object.entries(tabBtns)) {
        b.classList.toggle('active', id === state.tab);
      }
      undoBtn.disabled = state.ops.length === 0;
      redoBtn.disabled = state.redoStack.length === 0;
    }

    function pushOp(op) {
      state.ops.push(op);
      state.redoStack = [];
      syncTabs();
      renderCanvas();
    }

    undoBtn.addEventListener('click', () => {
      if (!state.ops.length) return;
      state.redoStack.push(state.ops.pop());
      syncTabs();
      renderCanvas();
    });
    redoBtn.addEventListener('click', () => {
      if (!state.redoStack.length) return;
      state.ops.push(state.redoStack.pop());
      syncTabs();
      renderCanvas();
    });
    clearBtn.addEventListener('click', () => {
      state.rotFine = 0;
      state.flipH = false;
      state.flipV = false;
      state.adj = { bright: 0, contrast: 0, sat: 0, warm: 0, hue: 0, blur: 0, vignette: 0, fade: 0 };
      state.filter = 'none';
      state.frame = 'none';
      state.ops = [];
      state.redoStack = [];
      state.crop = { x: 0, y: 0, w: curImg.width, h: curImg.height };
      syncTabs();
      renderSubPanel();
      renderCanvas();
    });
    closeBtn.addEventListener('click', () => ov.remove());

    function buildFilterCss() {
      const parts = [];
      const fObj = FILTERS.find((x) => x.id === state.filter);
      if (fObj && fObj.css) parts.push(fObj.css);
      const a = state.adj;
      if (a.bright !== 0) parts.push(`brightness(${(1 + a.bright / 100).toFixed(2)})`);
      if (a.contrast !== 0) parts.push(`contrast(${(1 + a.contrast / 100).toFixed(2)})`);
      if (a.sat !== 0) parts.push(`saturate(${Math.max(0, 1 + a.sat / 100).toFixed(2)})`);
      if (a.warm > 0) parts.push(`sepia(${(a.warm / 160).toFixed(2)})`);
      if (a.hue !== 0) parts.push(`hue-rotate(${a.hue}deg)`);
      if (a.blur > 0) parts.push(`blur(${(a.blur / 12).toFixed(1)}px)`);
      return parts.join(' ') || 'none';
    }

    // Offscreen pixelated snapshot for Pixelate censor brush
    let pixelCanvas = null;
    function rebuildPixelCanvas() {
      pixelCanvas = document.createElement('canvas');
      const pw = Math.max(12, Math.round(curImg.width / 28));
      const ph = Math.max(12, Math.round(curImg.height / 28));
      const tiny = document.createElement('canvas');
      tiny.width = pw; tiny.height = ph;
      const tctx = tiny.getContext('2d');
      tctx.drawImage(curImg, 0, 0, pw, ph);
      pixelCanvas.width = curImg.width;
      pixelCanvas.height = curImg.height;
      const pctx = pixelCanvas.getContext('2d');
      pctx.imageSmoothingEnabled = false;
      pctx.drawImage(tiny, 0, 0, pw, ph, 0, 0, curImg.width, curImg.height);
    }
    rebuildPixelCanvas();

    function drawSceneTo(targetCtx, w, h, previewCrop) {
      targetCtx.save();
      targetCtx.clearRect(0, 0, w, h);

      // 1. Base image with transforms + filter + adjustments
      targetCtx.save();
      targetCtx.translate(w / 2, h / 2);
      if (state.rotFine) {
        const rad = (state.rotFine * Math.PI) / 180;
        const zoom = 1 + Math.abs(Math.sin(rad)) * 0.32;
        targetCtx.rotate(rad);
        targetCtx.scale(zoom, zoom);
      }
      targetCtx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
      targetCtx.filter = buildFilterCss();
      targetCtx.drawImage(curImg, -w / 2, -h / 2, w, h);
      targetCtx.filter = 'none';

      // Cool tint if warm < 0
      if (state.adj.warm < 0) {
        targetCtx.fillStyle = `rgba(60, 150, 255, ${Math.min(0.35, -state.adj.warm / 260)})`;
        targetCtx.fillRect(-w / 2, -h / 2, w, h);
      }
      // Matte fade
      if (state.adj.fade > 0) {
        targetCtx.fillStyle = `rgba(255, 250, 242, ${(state.adj.fade / 320).toFixed(3)})`;
        targetCtx.fillRect(-w / 2, -h / 2, w, h);
      }
      targetCtx.restore();

      // Vignette
      if (state.adj.vignette > 0) {
        const g = targetCtx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${(state.adj.vignette / 115).toFixed(2)})`);
        targetCtx.fillStyle = g;
        targetCtx.fillRect(0, 0, w, h);
      }

      // 2. Drawing layer (separate canvas so eraser only erases strokes, never the photo!)
      const drawLayer = document.createElement('canvas');
      drawLayer.width = w; drawLayer.height = h;
      const dctx = drawLayer.getContext('2d');

      for (const op of state.ops) {
        if (op.kind === 'stroke') {
          if (!op.pts || op.pts.length < 1) continue;
          dctx.save();
          dctx.lineCap = 'round';
          dctx.lineJoin = 'round';
          dctx.lineWidth = op.size;
          if (op.brush === 'eraser') {
            dctx.globalCompositeOperation = 'destination-out';
            dctx.strokeStyle = 'rgba(0,0,0,1)';
            dctx.lineWidth = op.size * 2;
          } else if (op.brush === 'pixel' && pixelCanvas) {
            dctx.strokeStyle = dctx.createPattern(pixelCanvas, 'no-repeat');
            dctx.lineWidth = op.size * 2.4;
          } else if (op.brush === 'marker') {
            dctx.globalAlpha = 0.42;
            dctx.lineCap = 'square';
            dctx.strokeStyle = op.color;
            dctx.lineWidth = op.size * 2.2;
          } else if (op.brush === 'neon') {
            dctx.shadowColor = op.color;
            dctx.shadowBlur = op.size * 1.8;
            dctx.strokeStyle = '#ffffff';
          } else if (op.brush === 'dash') {
            dctx.setLineDash([op.size * 2, op.size * 1.5]);
            dctx.strokeStyle = op.color;
          } else {
            dctx.strokeStyle = op.color;
          }
          dctx.beginPath();
          dctx.moveTo(op.pts[0].x, op.pts[0].y);
          for (let i = 1; i < op.pts.length; i++) dctx.lineTo(op.pts[i].x, op.pts[i].y);
          if (op.pts.length === 1) dctx.lineTo(op.pts[0].x + 0.1, op.pts[0].y + 0.1);
          dctx.stroke();
          dctx.restore();
        } else if (op.kind === 'shape') {
          dctx.save();
          dctx.strokeStyle = op.color;
          dctx.fillStyle = op.color;
          dctx.lineWidth = op.size;
          dctx.lineCap = 'round';
          dctx.lineJoin = 'round';
          const x1 = op.x1, y1 = op.y1, x2 = op.x2, y2 = op.y2;
          if (op.shape === 'line') {
            dctx.beginPath(); dctx.moveTo(x1, y1); dctx.lineTo(x2, y2); dctx.stroke();
          } else if (op.shape === 'arrow') {
            const ang = Math.atan2(y2 - y1, x2 - x1);
            const hl = Math.max(16, op.size * 3.4);
            dctx.beginPath(); dctx.moveTo(x1, y1); dctx.lineTo(x2, y2); dctx.stroke();
            dctx.beginPath();
            dctx.moveTo(x2, y2);
            dctx.lineTo(x2 - hl * Math.cos(ang - Math.PI / 6), y2 - hl * Math.sin(ang - Math.PI / 6));
            dctx.moveTo(x2, y2);
            dctx.lineTo(x2 - hl * Math.cos(ang + Math.PI / 6), y2 - hl * Math.sin(ang + Math.PI / 6));
            dctx.stroke();
          } else if (op.shape === 'rect') {
            dctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
          } else if (op.shape === 'fillrect') {
            dctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
          } else if (op.shape === 'circle') {
            const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
            const rx = Math.max(2, Math.abs(x2 - x1) / 2), ry = Math.max(2, Math.abs(y2 - y1) / 2);
            dctx.beginPath(); dctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); dctx.stroke();
          }
          dctx.restore();
        }
      }
      targetCtx.drawImage(drawLayer, 0, 0);

      // 3. Overlay photos, stickers & text items
      for (const op of state.ops) {
        if (op.kind === 'photo' && op.img) {
          targetCtx.save();
          targetCtx.drawImage(op.img, op.x - op.w / 2, op.y - op.h / 2, op.w, op.h);
          targetCtx.restore();
        } else if (op.kind === 'sticker') {
          targetCtx.save();
          targetCtx.font = `${op.size}px sans-serif`;
          targetCtx.textAlign = 'center';
          targetCtx.textBaseline = 'middle';
          targetCtx.fillText(op.text, op.x, op.y);
          targetCtx.restore();
        } else if (op.kind === 'text') {
          targetCtx.save();
          targetCtx.font = `bold ${op.size}px ${op.font || 'sans-serif'}`;
          targetCtx.textAlign = 'center';
          targetCtx.textBaseline = 'middle';
          const lines = String(op.text || '').split('\n');
          const lh = op.size * 1.22;
          let maxW = 0;
          for (const l of lines) maxW = Math.max(maxW, targetCtx.measureText(l).width);
          const totH = lines.length * lh;
          if (op.style === 'pill' || op.style === 'accent') {
            targetCtx.fillStyle = op.style === 'pill' ? 'rgba(0,0,0,0.72)' : op.color;
            const bx = op.x - maxW / 2 - op.size * 0.45;
            const by = op.y - totH / 2 - op.size * 0.2;
            targetCtx.beginPath();
            targetCtx.roundRect(bx, by, maxW + op.size * 0.9, totH + op.size * 0.4, op.size * 0.35);
            targetCtx.fill();
          }
          for (let li = 0; li < lines.length; li++) {
            const ly = op.y - ((lines.length - 1) * lh) / 2 + li * lh;
            if (op.style === 'neon') {
              targetCtx.shadowColor = op.color;
              targetCtx.shadowBlur = op.size * 0.6;
              targetCtx.fillStyle = '#ffffff';
              targetCtx.fillText(lines[li], op.x, ly);
            } else if (op.style === 'accent') {
              targetCtx.fillStyle = op.color === '#ffffff' || op.color === '#ffd93d' || op.color === '#3df0a6' ? '#111111' : '#ffffff';
              targetCtx.fillText(lines[li], op.x, ly);
            } else {
              targetCtx.lineWidth = Math.max(3, op.size * 0.14);
              targetCtx.strokeStyle = '#000000';
              targetCtx.lineJoin = 'round';
              if (op.style === 'outline') targetCtx.strokeText(lines[li], op.x, ly);
              targetCtx.fillStyle = op.color;
              targetCtx.fillText(lines[li], op.x, ly);
            }
          }
          targetCtx.restore();
        }
      }

      // 4. Decorative Frames
      if (state.frame === 'white') {
        const b = Math.round(Math.min(w, h) * 0.035);
        targetCtx.strokeStyle = '#ffffff';
        targetCtx.lineWidth = b * 2;
        targetCtx.strokeRect(0, 0, w, h);
      } else if (state.frame === 'polaroid') {
        const b = Math.round(Math.min(w, h) * 0.045);
        const bot = Math.round(Math.min(w, h) * 0.15);
        targetCtx.fillStyle = '#fafafa';
        targetCtx.fillRect(0, 0, w, b);
        targetCtx.fillRect(0, 0, b, h);
        targetCtx.fillRect(w - b, 0, b, h);
        targetCtx.fillRect(0, h - bot, w, bot);
      } else if (state.frame === 'cinema') {
        const bar = Math.round(h * 0.105);
        targetCtx.fillStyle = '#000000';
        targetCtx.fillRect(0, 0, w, bar);
        targetCtx.fillRect(0, h - bar, w, bar);
      } else if (state.frame === 'neon') {
        const b = Math.round(Math.min(w, h) * 0.02);
        targetCtx.save();
        targetCtx.strokeStyle = state.color || '#3df0a6';
        targetCtx.shadowColor = state.color || '#3df0a6';
        targetCtx.shadowBlur = b * 2.5;
        targetCtx.lineWidth = b;
        targetCtx.strokeRect(b, b, w - b * 2, h - b * 2);
        targetCtx.restore();
      } else if (state.frame === 'circle') {
        targetCtx.save();
        targetCtx.globalCompositeOperation = 'destination-in';
        targetCtx.beginPath();
        targetCtx.arc(w / 2, h / 2, Math.min(w, h) * 0.48, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.restore();
      }

      // 5. Crop overlay guide when in crop tab
      if (previewCrop && state.tab === 'crop') {
        const c = state.crop;
        targetCtx.fillStyle = 'rgba(0,0,0,0.58)';
        targetCtx.fillRect(0, 0, w, c.y);
        targetCtx.fillRect(0, c.y + c.h, w, h - (c.y + c.h));
        targetCtx.fillRect(0, c.y, c.x, c.h);
        targetCtx.fillRect(c.x + c.w, c.y, w - (c.x + c.w), c.h);
        targetCtx.strokeStyle = '#3df0a6';
        targetCtx.lineWidth = Math.max(2, Math.min(w, h) * 0.004);
        targetCtx.strokeRect(c.x, c.y, c.w, c.h);
        // Rule of thirds grid
        targetCtx.strokeStyle = 'rgba(255,255,255,0.4)';
        targetCtx.lineWidth = Math.max(1, Math.min(w, h) * 0.0018);
        for (let i = 1; i <= 2; i++) {
          targetCtx.beginPath();
          targetCtx.moveTo(c.x + (c.w * i) / 3, c.y);
          targetCtx.lineTo(c.x + (c.w * i) / 3, c.y + c.h);
          targetCtx.moveTo(c.x, c.y + (c.h * i) / 3);
          targetCtx.lineTo(c.x + c.w, c.y + (c.h * i) / 3);
          targetCtx.stroke();
        }
      }

      targetCtx.restore();
    }

    function renderCanvas() {
      cv.width = curImg.width;
      cv.height = curImg.height;
      drawSceneTo(ctx, cv.width, cv.height, true);
    }

    // Mouse / Pointer interaction on Canvas
    let activeOp = null;
    let dragItem = null;
    let dragOffX = 0, dragOffY = 0;
    let cropDrag = false, cropStart = null;

    function canvasCoords(ev) {
      const r = cv.getBoundingClientRect();
      const sx = cv.width / Math.max(1, r.width);
      const sy = cv.height / Math.max(1, r.height);
      return {
        x: Math.max(0, Math.min(cv.width, (ev.clientX - r.left) * sx)),
        y: Math.max(0, Math.min(cv.height, (ev.clientY - r.top) * sy)),
      };
    }

    function hitMovable(p) {
      for (let i = state.ops.length - 1; i >= 0; i--) {
        const op = state.ops[i];
        if (op.kind === 'sticker') {
          if (Math.hypot(p.x - op.x, p.y - op.y) <= op.size * 0.7) return op;
        } else if (op.kind === 'text') {
          const hw = Math.max(60, String(op.text).length * op.size * 0.35);
          const hh = Math.max(30, op.size * 0.9);
          if (Math.abs(p.x - op.x) <= hw && Math.abs(p.y - op.y) <= hh) return op;
        } else if (op.kind === 'photo') {
          if (Math.abs(p.x - op.x) <= op.w / 2 && Math.abs(p.y - op.y) <= op.h / 2) return op;
        }
      }
      return null;
    }

    cv.addEventListener('pointerdown', (ev) => {
      const p = canvasCoords(ev);
      cv.setPointerCapture(ev.pointerId);
      const scaleFactor = Math.max(1, cv.width / 850);

      if (state.tab === 'draw') {
        activeOp = {
          kind: 'stroke',
          brush: state.brushType,
          color: state.color,
          size: state.size * scaleFactor,
          pts: [p],
        };
        state.ops.push(activeOp);
        state.redoStack = [];
        syncTabs();
        renderCanvas();
        return;
      }
      if (state.tab === 'shape') {
        activeOp = {
          kind: 'shape',
          shape: state.shapeType,
          color: state.color,
          size: state.size * scaleFactor,
          x1: p.x, y1: p.y, x2: p.x, y2: p.y,
        };
        state.ops.push(activeOp);
        state.redoStack = [];
        syncTabs();
        renderCanvas();
        return;
      }
      const hit = hitMovable(p);
      if (hit) {
        dragItem = hit;
        dragOffX = hit.x - p.x;
        dragOffY = hit.y - p.y;
        return;
      }
      if (state.tab === 'crop') {
        cropDrag = true;
        cropStart = p;
      }
    });

    cv.addEventListener('pointermove', (ev) => {
      const p = canvasCoords(ev);
      if (activeOp && activeOp.kind === 'stroke') {
        activeOp.pts.push(p);
        renderCanvas();
      } else if (activeOp && activeOp.kind === 'shape') {
        activeOp.x2 = p.x;
        activeOp.y2 = p.y;
        renderCanvas();
      } else if (dragItem) {
        dragItem.x = p.x + dragOffX;
        dragItem.y = p.y + dragOffY;
        renderCanvas();
      } else if (cropDrag && cropStart) {
        let w = Math.abs(p.x - cropStart.x);
        let h = Math.abs(p.y - cropStart.y);
        if (state.cropRatio > 0) h = w / state.cropRatio;
        if (w > 40 && h > 40) {
          const x = Math.max(0, Math.min(cv.width - w, Math.min(cropStart.x, p.x)));
          const y = Math.max(0, Math.min(cv.height - h, Math.min(cropStart.y, p.y)));
          state.crop = { x, y, w: Math.min(w, cv.width - x), h: Math.min(h, cv.height - y) };
          renderCanvas();
        }
      }
    });

    cv.addEventListener('pointerup', () => {
      activeOp = null;
      dragItem = null;
      cropDrag = false;
    });

    cv.addEventListener('wheel', (ev) => {
      const p = canvasCoords(ev);
      const hit = hitMovable(p);
      if (!hit) return;
      ev.preventDefault();
      const k = ev.deltaY < 0 ? 1.1 : 0.9;
      if (hit.kind === 'photo') {
        hit.w = Math.max(40, hit.w * k);
        hit.h = Math.max(40, hit.h * k);
      } else {
        hit.size = Math.max(16, Math.min(400, hit.size * k));
      }
      renderCanvas();
    }, { passive: false });

    function rotateBase90(dir) {
      const out = document.createElement('canvas');
      out.width = curImg.height;
      out.height = curImg.width;
      const octx = out.getContext('2d');
      octx.translate(out.width / 2, out.height / 2);
      octx.rotate((dir * Math.PI) / 2);
      octx.drawImage(curImg, -curImg.width / 2, -curImg.height / 2);
      const next = new Image();
      next.onload = () => {
        curImg = next;
        state.crop = { x: 0, y: 0, w: curImg.width, h: curImg.height };
        rebuildPixelCanvas();
        renderCanvas();
      };
      next.src = out.toDataURL('image/png');
    }

    function applyCropNow() {
      const c = state.crop;
      if (c.w < 20 || c.h < 20) return;
      const full = document.createElement('canvas');
      full.width = curImg.width;
      full.height = curImg.height;
      drawSceneTo(full.getContext('2d'), full.width, full.height, false);

      const cropped = document.createElement('canvas');
      cropped.width = Math.round(c.w);
      cropped.height = Math.round(c.h);
      cropped.getContext('2d').drawImage(full, c.x, c.y, c.w, c.h, 0, 0, cropped.width, cropped.height);
      const next = new Image();
      next.onload = () => {
        curImg = next;
        state.rotFine = 0; state.flipH = false; state.flipV = false;
        state.adj = { bright: 0, contrast: 0, sat: 0, warm: 0, hue: 0, blur: 0, vignette: 0, fade: 0 };
        state.filter = 'none'; state.frame = 'none';
        state.ops = []; state.redoStack = [];
        state.crop = { x: 0, y: 0, w: curImg.width, h: curImg.height };
        rebuildPixelCanvas();
        syncTabs();
        renderCanvas();
      };
      next.src = cropped.toDataURL('image/jpeg', 0.94);
    }

    function makeColorRow(onPick) {
      const row = mk('div', 'pe-colors');
      for (const c of COLORS) {
        const sw = mk('button', 'pe-swatch' + (state.color === c ? ' active' : ''));
        sw.style.background = c;
        sw.addEventListener('click', () => {
          state.color = c;
          row.querySelectorAll('.pe-swatch').forEach((el) => el.classList.remove('active'));
          sw.classList.add('active');
          if (onPick) onPick(c);
          renderCanvas();
        });
        row.appendChild(sw);
      }
      return row;
    }

    function makeSlider(label, min, max, val, onChange) {
      const wrap = mk('div', 'pe-slider-item');
      const head = mk('div', 'pe-slider-head');
      const nm = mk('span', null, label);
      const vl = mk('span', 'pe-slider-val', String(val));
      head.append(nm, vl);
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(val);
      inp.addEventListener('input', () => {
        const num = Number(inp.value);
        vl.textContent = String(num);
        onChange(num);
      });
      wrap.append(head, inp);
      return wrap;
    }

    function renderSubPanel() {
      subPanel.textContent = '';

      if (state.tab === 'crop') {
        const r1 = mk('div', 'pe-row');
        const ratios = [
          { l: 'Вільне', v: 0 }, { l: '1:1', v: 1 }, { l: '4:3', v: 4 / 3 },
          { l: '3:4', v: 3 / 4 }, { l: '16:9', v: 16 / 9 }, { l: '9:16', v: 9 / 16 },
        ];
        for (const rt of ratios) {
          const b = mk('button', 'pe-chip' + (Math.abs(state.cropRatio - rt.v) < 0.01 ? ' active' : ''), rt.l);
          b.addEventListener('click', () => {
            state.cropRatio = rt.v;
            if (rt.v === 0) {
              state.crop = { x: 0, y: 0, w: curImg.width, h: curImg.height };
            } else {
              let w = curImg.width, h = w / rt.v;
              if (h > curImg.height) { h = curImg.height; w = h * rt.v; }
              state.crop = { x: (curImg.width - w) / 2, y: (curImg.height - h) / 2, w, h };
            }
            renderSubPanel();
            renderCanvas();
          });
          r1.appendChild(b);
        }
        const bRotL = mk('button', 'pe-chip', '↺ -90°');
        bRotL.addEventListener('click', () => rotateBase90(-1));
        const bRotR = mk('button', 'pe-chip', '↻ +90°');
        bRotR.addEventListener('click', () => rotateBase90(1));
        const bFlipH = mk('button', 'pe-chip' + (state.flipH ? ' active' : ''), '⇆ Дзеркало Г');
        bFlipH.addEventListener('click', () => { state.flipH = !state.flipH; renderSubPanel(); renderCanvas(); });
        const bFlipV = mk('button', 'pe-chip' + (state.flipV ? ' active' : ''), '⇅ Дзеркало В');
        bFlipV.addEventListener('click', () => { state.flipV = !state.flipV; renderSubPanel(); renderCanvas(); });
        const bApply = mk('button', 'pe-chip accent', '✂ Обрізати зараз');
        bApply.addEventListener('click', applyCropNow);
        r1.append(bRotL, bRotR, bFlipH, bFlipV, bApply);
        subPanel.appendChild(r1);
        subPanel.appendChild(makeSlider('Плавний кут вирівнювання (°)', -45, 45, state.rotFine, (v) => {
          state.rotFine = v;
          renderCanvas();
        }));
      } else if (state.tab === 'adjust') {
        const grid = mk('div', 'pe-sliders-grid');
        grid.append(
          makeSlider('Яскравість', -80, 80, state.adj.bright, (v) => { state.adj.bright = v; renderCanvas(); }),
          makeSlider('Контраст', -80, 80, state.adj.contrast, (v) => { state.adj.contrast = v; renderCanvas(); }),
          makeSlider('Насиченість', -100, 100, state.adj.sat, (v) => { state.adj.sat = v; renderCanvas(); }),
          makeSlider('Теплота', -100, 100, state.adj.warm, (v) => { state.adj.warm = v; renderCanvas(); }),
          makeSlider('Відтінок', -180, 180, state.adj.hue, (v) => { state.adj.hue = v; renderCanvas(); }),
          makeSlider('Розмиття', 0, 100, state.adj.blur, (v) => { state.adj.blur = v; renderCanvas(); }),
          makeSlider('Віньєтка', 0, 100, state.adj.vignette, (v) => { state.adj.vignette = v; renderCanvas(); }),
          makeSlider('Матовість (Fade)', 0, 100, state.adj.fade, (v) => { state.adj.fade = v; renderCanvas(); })
        );
        subPanel.appendChild(grid);
      } else if (state.tab === 'filter') {
        const row = mk('div', 'pe-row scroll');
        for (const f of FILTERS) {
          const b = mk('button', 'pe-chip' + (state.filter === f.id ? ' active' : ''), f.name);
          b.addEventListener('click', () => {
            state.filter = f.id;
            renderSubPanel();
            renderCanvas();
          });
          row.appendChild(b);
        }
        subPanel.appendChild(row);
      } else if (state.tab === 'draw') {
        const r1 = mk('div', 'pe-row');
        const brushes = [
          { id: 'pen', l: '✎ Ручка' },
          { id: 'marker', l: '🖍 Маркер' },
          { id: 'neon', l: '⚡ Неон' },
          { id: 'dash', l: '┄ Пунктир' },
          { id: 'pixel', l: '▦ Пікселі (Цензура)' },
          { id: 'eraser', l: '⌫ Гумка' },
        ];
        for (const br of brushes) {
          const b = mk('button', 'pe-chip' + (state.brushType === br.id ? ' active' : ''), br.l);
          b.addEventListener('click', () => { state.brushType = br.id; renderSubPanel(); });
          r1.appendChild(b);
        }
        subPanel.append(
          r1,
          makeSlider('Товщина пензля', 2, 48, state.size, (v) => { state.size = v; }),
          makeColorRow()
        );
      } else if (state.tab === 'shape') {
        const r1 = mk('div', 'pe-row');
        const shapes = [
          { id: 'arrow', l: '→ Стрілка' },
          { id: 'rect', l: '▢ Прямокутник' },
          { id: 'fillrect', l: '■ Плашка (приховати)' },
          { id: 'circle', l: '○ Коло / Овал' },
          { id: 'line', l: '╱ Лінія' },
        ];
        for (const sh of shapes) {
          const b = mk('button', 'pe-chip' + (state.shapeType === sh.id ? ' active' : ''), sh.l);
          b.addEventListener('click', () => { state.shapeType = sh.id; renderSubPanel(); });
          r1.appendChild(b);
        }
        subPanel.append(
          r1,
          makeSlider('Товщина лінії', 2, 32, state.size, (v) => { state.size = v; }),
          makeColorRow()
        );
      } else if (state.tab === 'text') {
        const r1 = mk('div', 'pe-row');
        const inp = mk('input', 'pe-text-in');
        inp.placeholder = 'Введіть текст для фото… (коліщатко миші змінює розмір на фото)';
        const styles = [
          { id: 'pill', l: 'Темна плашка' },
          { id: 'accent', l: 'Кольорова' },
          { id: 'outline', l: 'Контур' },
          { id: 'neon', l: 'Неон' },
        ];
        for (const st of styles) {
          const b = mk('button', 'pe-chip' + (state.textStyle === st.id ? ' active' : ''), st.l);
          b.addEventListener('click', () => { state.textStyle = st.id; renderSubPanel(); });
          r1.appendChild(b);
        }
        const fonts = [
          { id: 'sans-serif', l: 'Sans' },
          { id: 'serif', l: 'Serif' },
          { id: 'monospace', l: 'Mono' },
          { id: 'cursive', l: 'Рукописний' },
        ];
        for (const fn of fonts) {
          const b = mk('button', 'pe-chip' + (state.textFont === fn.id ? ' active' : ''), fn.l);
          b.addEventListener('click', () => { state.textFont = fn.id; renderSubPanel(); });
          r1.appendChild(b);
        }
        const addBtn = mk('button', 'pe-chip accent', '+ Додати напис');
        addBtn.addEventListener('click', () => {
          const t = inp.value.trim();
          if (!t) return;
          pushOp({
            kind: 'text',
            text: t,
            color: state.color,
            style: state.textStyle,
            font: state.textFont,
            size: Math.max(28, Math.round(curImg.width * 0.055)),
            x: curImg.width / 2,
            y: curImg.height / 2,
          });
          inp.value = '';
        });
        const rIn = mk('div', 'pe-row');
        rIn.append(inp, addBtn);
        subPanel.append(rIn, r1, makeColorRow());
      } else if (state.tab === 'sticker') {
        const grid = mk('div', 'pe-stickers');
        for (const st of STICKERS) {
          const b = mk('button', 'pe-st-btn', st);
          b.addEventListener('click', () => {
            pushOp({
              kind: 'sticker',
              text: st,
              size: Math.max(48, Math.round(curImg.width * 0.11)),
              x: curImg.width / 2 + (Math.random() - 0.5) * 60,
              y: curImg.height / 2 + (Math.random() - 0.5) * 60,
            });
          });
          grid.appendChild(b);
        }
        subPanel.appendChild(grid);
      } else if (state.tab === 'frame') {
        const r1 = mk('div', 'pe-row scroll');
        const addOvBtn = mk('button', 'pe-chip accent', '🖼 Додати інше фото поверх');
        addOvBtn.addEventListener('click', async () => {
          if (!window.nx || !window.nx.pickImages) return;
          const res = await window.nx.pickImages();
          if (res && res.data && res.data.length) {
            const oImg = new Image();
            oImg.onload = () => {
              const w = curImg.width * 0.42;
              const h = oImg.height * (w / Math.max(1, oImg.width));
              pushOp({ kind: 'photo', img: oImg, x: curImg.width / 2, y: curImg.height / 2, w, h });
            };
            oImg.src = res.data[0].dataUrl;
          }
        });
        r1.appendChild(addOvBtn);
        for (const fr of FRAMES) {
          const b = mk('button', 'pe-chip' + (state.frame === fr.id ? ' active' : ''), fr.name);
          b.addEventListener('click', () => {
            state.frame = fr.id;
            renderSubPanel();
            renderCanvas();
          });
          r1.appendChild(b);
        }
        subPanel.append(r1, makeColorRow());
      }
    }

    saveBtn.addEventListener('click', () => {
      const full = document.createElement('canvas');
      full.width = curImg.width;
      full.height = curImg.height;
      drawSceneTo(full.getContext('2d'), full.width, full.height, false);

      const c = state.crop;
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(c.w));
      out.height = Math.max(1, Math.round(c.h));
      out.getContext('2d').drawImage(full, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height);
      const mime = state.frame === 'circle' ? 'image/png' : 'image/jpeg';
      const dataUrl = out.toDataURL(mime, 0.93);
      ov.remove();
      if (onSave) onSave(dataUrl);
    });

    syncTabs();
    renderSubPanel();
    renderCanvas();
  }

  window.openPhotoEditor = openPhotoEditor;
})();
