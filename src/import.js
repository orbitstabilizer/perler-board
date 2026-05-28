// Pixel Art Importer
// Algorithm: cell_width = (imgW + imgH) / 2 / gridN
// Sample point for (row, col): x = offsetX + col * cellWidth
//                              y = offsetY + row * cellWidth
// Default offset = cellWidth / 2  (center of first cell)

const DISPLAY = 512;

const DEFAULT_PALETTE = [
  '#1A1A1A', '#424242', '#9E9E9E', '#EEEEEE', '#F5F5F5',
  '#4E342E', '#8D6E63', '#D7CCC8', '#B71C1C', '#F44336',
  '#FF7043', '#FFC107', '#FFF176', '#CDDC39', '#4CAF50',
  '#1B5E20', '#00BCD4', '#64B5F6', '#1565C0', '#7B1FA2',
  '#CE93D8', '#E91E63',
];

// Load palette from main app's localStorage, fall back to default
function loadPalette() {
  try {
    const d = JSON.parse(localStorage.getItem('bead-art-state') || '{}');
    if (Array.isArray(d.palette) && d.palette.length) return d.palette;
  } catch (_) {}
  return [...DEFAULT_PALETTE];
}

let palette = loadPalette();

function nearestPaletteColor(R, G, B) {
  let best = palette[0], bestD = Infinity;
  for (const hex of palette) {
    const r2 = parseInt(hex.slice(1, 3), 16);
    const g2 = parseInt(hex.slice(3, 5), 16);
    const b2 = parseInt(hex.slice(5, 7), 16);
    const d  = (r2 - R) ** 2 + (g2 - G) ** 2 + (b2 - B) ** 2;
    if (d < bestD) { bestD = d; best = hex; }
  }
  return best;
}

// ── State ─────────────────────────────────────────────────────────────────────
const S = {
  img:        null,
  imgW:       0,
  imgH:       0,
  gridN:      32,
  cellWidth:  10,
  offsetX:    5,
  offsetY:    5,
  mode:        'center',
  quantize:    true,
  whiteThresh: 230,
  alphaThresh: 128,
  boardColor: '#afaaa2',
  holePct:    0.25,
  sampledGrid: null,
  outN:        0,
  crop:        { active: false, x: 0, y: 0, size: 0 },
};

let overlayCanvas, overlayCtx, offCtx;
let previewCanvas, previewCtx;
let gridInfoEl, exportBtn;
let cellWidthInp, offsetXInp, offsetYInp;

// ── Styles ────────────────────────────────────────────────────────────────────

function injectStyles() {
  document.head.insertAdjacentHTML('beforeend', `<style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin:0; padding:0; background:#1a1a1a; color:#ccc; font-family:monospace; }
    #app { display:flex; flex-direction:column; align-items:center; padding:20px 24px; gap:16px; min-height:100vh; }
    .top-bar { display:flex; align-items:center; gap:16px; width:100%; max-width:780px; }
    .top-bar h1 { margin:0; font-size:14px; color:#ddd; }
    .back-link { color:#555; text-decoration:none; font-size:12px; }
    .back-link:hover { color:#aaa; }
    .layout { display:flex; gap:20px; width:100%; max-width:780px; align-items:flex-start; flex-wrap:wrap; }
    .canvas-col { display:flex; flex-direction:column; gap:6px; }
    .drop-zone {
      width:${DISPLAY}px; height:${DISPLAY}px;
      background:#222; border:2px dashed #3a3a3a; border-radius:4px;
      position:relative; overflow:hidden; cursor:pointer;
      display:flex; align-items:center; justify-content:center; flex-shrink:0;
    }
    .drop-zone:hover { border-color:#666; }
    .drop-zone canvas { position:absolute; top:0; left:0; }
    .drop-hint { color:#444; font-size:13px; }
    .canvas-hint { font-size:10px; color:#3a3a3a; }
    .sidebar { display:flex; flex-direction:column; gap:12px; width:210px; flex-shrink:0; }
    .panel { background:#222; padding:12px 14px; border-radius:6px; display:flex; flex-direction:column; gap:9px; }
    .panel-title { font-size:11px; font-weight:bold; color:#666; letter-spacing:0.04em; }
    .row { display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .row label { font-size:11px; color:#777; }
    input[type=number] {
      width:62px; background:#161616; color:#ddd;
      border:1px solid #333; padding:2px 5px;
      font:11px monospace; border-radius:3px; text-align:right;
    }
    input[type=number]:focus { outline:none; border-color:#555; }
    input[type=color] { width:34px; height:22px; border:none; background:none; cursor:pointer; padding:0; }
    .divider { border:none; border-top:1px solid #2e2e2e; margin:2px 0; }
    .grid-info { font-size:11px; color:#555; background:#1c1c1c; padding:8px 10px; border-radius:5px; line-height:1.7; }
    .preview-wrap { display:flex; flex-direction:column; gap:5px; }
    .preview-label { font-size:11px; color:#555; }
    #export-btn {
      padding:9px 14px; background:#333; color:#bbb;
      border:none; border-radius:4px; cursor:pointer; font:12px monospace; width:100%;
    }
    #export-btn:hover:not(:disabled) { background:#444; }
    #export-btn:disabled { opacity:0.3; cursor:default; }
  </style>`);
}

// ── UI ────────────────────────────────────────────────────────────────────────

function buildUI() {
  injectStyles();
  const app = document.getElementById('app');

  const topBar = document.createElement('div');
  topBar.className = 'top-bar';
  topBar.innerHTML = `<a class="back-link" href="./">← Main</a><h1>Pixel Art Importer</h1>`;
  app.appendChild(topBar);

  const layout = document.createElement('div');
  layout.className = 'layout';

  // ── Canvas ──
  const canvasCol = document.createElement('div');
  canvasCol.className = 'canvas-col';

  const dropZone = document.createElement('div');
  dropZone.className = 'drop-zone';

  const dropHint = document.createElement('span');
  dropHint.className = 'drop-hint';
  dropHint.id = 'drop-hint';
  dropHint.textContent = 'Drop image here or click to load';
  dropZone.appendChild(dropHint);

  overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = DISPLAY; overlayCanvas.height = DISPLAY;
  overlayCanvas.style.cssText = 'display:none;cursor:crosshair;';
  overlayCtx = overlayCanvas.getContext('2d');
  dropZone.appendChild(overlayCanvas);

  const fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  // Only open file picker when clicking the backdrop (not the canvas)
  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('dragover',  (e) => { e.preventDefault(); dropZone.style.borderColor = '#888'; });
  dropZone.addEventListener('dragleave', ()  => { dropZone.style.borderColor = ''; });
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault(); dropZone.style.borderColor = '';
    if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); });

  // ── Crop drag on canvas ──
  let cropDrag = null;

  function canvasToImg(e) {
    const rect = overlayCanvas.getBoundingClientRect();
    const scale = Math.min(DISPLAY / S.imgW, DISPLAY / S.imgH);
    const dw = S.imgW * scale, dh = S.imgH * scale;
    return {
      ix: (e.clientX - rect.left  - (DISPLAY - dw) / 2) / scale,
      iy: (e.clientY - rect.top   - (DISPLAY - dh) / 2) / scale,
    };
  }

  function applyCropDrag(sx, sy, ex, ey) {
    const adx = ex - sx, ady = ey - sy;
    const size = Math.max(Math.abs(adx), Math.abs(ady));
    S.crop.x    = sx + (adx < 0 ? -size : 0);
    S.crop.y    = sy + (ady < 0 ? -size : 0);
    S.crop.size = size;
  }

  overlayCanvas.addEventListener('mousedown', (e) => {
    if (!S.img) return;
    e.stopPropagation();  // prevent drop zone from opening file picker
    cropDrag = canvasToImg(e);
  });

  overlayCanvas.addEventListener('mousemove', (e) => {
    if (!cropDrag) return;
    const { ix, iy } = canvasToImg(e);
    applyCropDrag(cropDrag.ix, cropDrag.iy, ix, iy);
    renderOverlay();  // live visual only while dragging
  });

  overlayCanvas.addEventListener('mouseup', (e) => {
    if (!cropDrag) return;
    e.stopPropagation();
    const { ix, iy } = canvasToImg(e);
    applyCropDrag(cropDrag.ix, cropDrag.iy, ix, iy);
    cropDrag = null;
    S.crop.active = S.crop.size >= S.cellWidth;
    resample();
    updateCropPanel();
  });

  canvasCol.appendChild(dropZone);

  const hint = document.createElement('div');
  hint.className = 'canvas-hint';
  hint.textContent = 'Yellow grid = cell boundaries · colored dots = sampled · red dots = skipped';
  canvasCol.appendChild(hint);
  layout.appendChild(canvasCol);

  // ── Sidebar ──
  const sidebar = document.createElement('div');
  sidebar.className = 'sidebar';

  const ctrlPanel = document.createElement('div');
  ctrlPanel.className = 'panel';
  ctrlPanel.innerHTML = '<div class="panel-title">Grid Parameters</div>';

  // Sampling mode
  const modeRow = document.createElement('div');
  modeRow.style.cssText = 'display:flex;gap:6px;';
  for (const [val, label] of [['center', 'Pixel art'], ['average', 'Image']]) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.dataset.mode = val;
    btn.style.cssText = 'flex:1;padding:4px 0;background:#2e2e2e;color:#888;border:1px solid #3a3a3a;border-radius:3px;cursor:pointer;font:11px monospace;';
    if (val === S.mode) { btn.style.background = '#444'; btn.style.color = '#ddd'; }
    btn.addEventListener('click', () => {
      S.mode = val;
      modeRow.querySelectorAll('button').forEach(b => {
        const active = b.dataset.mode === val;
        b.style.background = active ? '#444' : '#2e2e2e';
        b.style.color = active ? '#ddd' : '#888';
      });
      resample();
    });
    modeRow.appendChild(btn);
  }
  ctrlPanel.appendChild(modeRow);
  ctrlPanel.appendChild(document.createElement('hr')).className = 'divider';

  // Quantize toggle
  const quantRow = document.createElement('div');
  quantRow.className = 'row';
  quantRow.innerHTML = '<label>Quantize to palette</label>';
  const quantBtn = document.createElement('button');
  quantBtn.style.cssText = 'padding:3px 8px;background:#444;color:#ddd;border:1px solid #3a3a3a;border-radius:3px;cursor:pointer;font:11px monospace;';
  const updateQuantBtn = () => {
    quantBtn.textContent = S.quantize ? 'On' : 'Off';
    quantBtn.style.background = S.quantize ? '#2a5c2a' : '#3a3a3a';
    quantBtn.style.color = S.quantize ? '#9fdf9f' : '#888';
    renderPaletteStrip();
  };
  quantBtn.addEventListener('click', () => {
    S.quantize = !S.quantize;
    updateQuantBtn();
    resample();
  });
  quantRow.appendChild(quantBtn);
  ctrlPanel.appendChild(quantRow);

  // Palette strip (shown when quantize is on)
  const paletteStripWrap = document.createElement('div');
  paletteStripWrap.id = 'palette-strip-wrap';
  paletteStripWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';

  const paletteStrip = document.createElement('div');
  paletteStrip.id = 'palette-strip';
  paletteStrip.style.cssText = 'display:flex;flex-wrap:wrap;gap:2px;';

  const reloadBtn = document.createElement('button');
  reloadBtn.textContent = '↺ Reload from board';
  reloadBtn.style.cssText = 'padding:3px 6px;background:#2a2a2a;color:#666;border:1px solid #333;border-radius:3px;cursor:pointer;font:10px monospace;width:100%;';
  reloadBtn.addEventListener('click', () => {
    palette = loadPalette();
    renderPaletteStrip();
    resample();
  });

  paletteStripWrap.appendChild(paletteStrip);
  paletteStripWrap.appendChild(reloadBtn);
  ctrlPanel.appendChild(paletteStripWrap);

  function renderPaletteStrip() {
    paletteStripWrap.style.display = S.quantize ? 'flex' : 'none';
    paletteStrip.innerHTML = '';
    for (const hex of palette) {
      const sw = document.createElement('div');
      sw.style.cssText = `width:14px;height:14px;background:${hex};border-radius:2px;flex-shrink:0;`;
      sw.title = hex;
      paletteStrip.appendChild(sw);
    }
  }

  updateQuantBtn();

  ctrlPanel.appendChild(document.createElement('hr')).className = 'divider';

  // Grid N — primary control, drives cellWidth auto-compute
  ctrlPanel.appendChild(makeRow('Grid N', buildNumberInp('gridN', S.gridN, 1, 256, (v) => {
    S.gridN = v;
    if (S.img) {
      S.cellWidth = avgCellWidth();
      S.offsetX   = S.cellWidth / 2;
      S.offsetY   = S.cellWidth / 2;
      syncDerivedInputs();
    }
    resample();
  })));

  ctrlPanel.appendChild(document.createElement('hr')).className = 'divider';

  // Derived controls
  cellWidthInp = buildNumberInp('cellWidth', S.cellWidth, 0.1, 2048, (v) => { S.cellWidth = v; resample(); }, true);
  ctrlPanel.appendChild(makeRow('Cell width px', cellWidthInp));

  offsetXInp = buildNumberInp('offsetX', S.offsetX, -2048, 2048, (v) => { S.offsetX = v; resample(); }, true);
  ctrlPanel.appendChild(makeRow('Offset X', offsetXInp));

  offsetYInp = buildNumberInp('offsetY', S.offsetY, -2048, 2048, (v) => { S.offsetY = v; resample(); }, true);
  ctrlPanel.appendChild(makeRow('Offset Y', offsetYInp));

  ctrlPanel.appendChild(document.createElement('hr')).className = 'divider';

  // Thresholds
  ctrlPanel.appendChild(makeRow('White skip ≥', buildNumberInp('whiteThresh', S.whiteThresh, 0, 255, (v) => { S.whiteThresh = v; resample(); })));
  ctrlPanel.appendChild(makeRow('Alpha skip <',  buildNumberInp('alphaThresh', S.alphaThresh, 0, 255, (v) => { S.alphaThresh = v; resample(); })));

  ctrlPanel.appendChild(document.createElement('hr')).className = 'divider';

  // Output settings
  const boardRow = makeRow('Board color');
  const boardInp = document.createElement('input');
  boardInp.type = 'color'; boardInp.value = S.boardColor;
  boardInp.addEventListener('input', () => { S.boardColor = boardInp.value; renderPreview(); });
  boardRow.appendChild(boardInp);
  ctrlPanel.appendChild(boardRow);

  ctrlPanel.appendChild(makeRow('Hole %', buildNumberInp('holePct', 25, 0, 75, (v) => { S.holePct = v / 100; })));

  sidebar.appendChild(ctrlPanel);

  // Info
  gridInfoEl = document.createElement('div');
  gridInfoEl.className = 'grid-info';
  gridInfoEl.textContent = 'No image loaded';
  sidebar.appendChild(gridInfoEl);

  // Crop panel
  const cropPanel = document.createElement('div');
  cropPanel.className = 'panel';
  cropPanel.innerHTML = '<div class="panel-title">Crop</div>';

  const cropHint = document.createElement('div');
  cropHint.style.cssText = 'font-size:10px;color:#444;line-height:1.5;';
  cropHint.textContent = 'Drag on the image to set a square crop region.';
  cropPanel.appendChild(cropHint);

  const cropInfo = document.createElement('div');
  cropInfo.style.cssText = 'font-size:11px;color:#555;';
  cropInfo.textContent = 'No crop';
  cropPanel.appendChild(cropInfo);

  const clearCropBtn = document.createElement('button');
  clearCropBtn.textContent = 'Clear crop';
  clearCropBtn.style.cssText = 'padding:4px 8px;background:#3a3a3a;color:#999;border:1px solid #444;border-radius:3px;cursor:pointer;font:11px monospace;display:none;';
  clearCropBtn.addEventListener('click', () => {
    S.crop = { active: false, x: 0, y: 0, size: 0 };
    updateCropPanel();
    resample();
  });
  cropPanel.appendChild(clearCropBtn);
  sidebar.appendChild(cropPanel);

  function updateCropPanel() {
    if (S.crop.active) {
      const n = Math.max(1, Math.floor(S.crop.size / S.cellWidth));
      cropInfo.textContent = `${n} × ${n} cells`;
      clearCropBtn.style.display = 'block';
      cropHint.style.display = 'none';
    } else {
      cropInfo.textContent = 'No crop';
      clearCropBtn.style.display = 'none';
      cropHint.style.display = 'block';
    }
  }

  // Preview
  const previewWrap = document.createElement('div');
  previewWrap.className = 'preview-wrap';
  previewWrap.innerHTML = '<div class="preview-label">Output preview</div>';
  previewCanvas = document.createElement('canvas');
  previewCanvas.width = 200; previewCanvas.height = 200;
  previewCtx = previewCanvas.getContext('2d');
  previewWrap.appendChild(previewCanvas);
  sidebar.appendChild(previewWrap);

  // Send to board
  exportBtn = document.createElement('button');
  exportBtn.id = 'export-btn';
  exportBtn.textContent = 'Open in Board →';
  exportBtn.disabled = true;
  exportBtn.addEventListener('click', sendToBoard);
  sidebar.appendChild(exportBtn);

  layout.appendChild(sidebar);
  app.appendChild(layout);
}

function makeRow(labelText, input) {
  const row = document.createElement('div');
  row.className = 'row';
  const lbl = document.createElement('label');
  lbl.textContent = labelText;
  row.appendChild(lbl);
  if (input) row.appendChild(input);
  return row;
}

function buildNumberInp(key, initial, min, max, onChange, isFloat) {
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.value = isFloat ? initial.toFixed(2) : initial;
  inp.min = min; inp.max = max;
  inp.step = isFloat ? 0.1 : 1;
  inp.addEventListener('input', () => {
    const v = isFloat ? parseFloat(inp.value) : parseInt(inp.value);
    if (!isNaN(v)) onChange(v);
  });
  return inp;
}

function syncDerivedInputs() {
  if (cellWidthInp) cellWidthInp.value = S.cellWidth.toFixed(2);
  if (offsetXInp)   offsetXInp.value   = S.offsetX.toFixed(2);
  if (offsetYInp)   offsetYInp.value   = S.offsetY.toFixed(2);
}

// ── Image loading ─────────────────────────────────────────────────────────────

function loadFile(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    S.imgW = img.width;
    S.imgH = img.height;
    S.img  = img;

    const off = document.createElement('canvas');
    off.width = img.width; off.height = img.height;
    offCtx = off.getContext('2d');
    offCtx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);

    // Auto-derive cell width and offsets from gridN
    S.cellWidth = avgCellWidth();
    S.offsetX   = S.cellWidth / 2;
    S.offsetY   = S.cellWidth / 2;
    syncDerivedInputs();

    document.getElementById('drop-hint').style.display = 'none';
    overlayCanvas.style.display = 'block';
    exportBtn.disabled = false;

    resample();
  };
  img.src = url;
}

function avgCellWidth() {
  return (S.imgW + S.imgH) / 2 / S.gridN;
}

// ── Sampling ──────────────────────────────────────────────────────────────────

function resample() {
  sample();
  renderOverlay();
  renderPreview();
  updateInfo();
}

function sample() {
  if (!S.img) return;
  const { cellWidth, whiteThresh, alphaThresh, mode } = S;

  let startX, startY, numCells;
  if (S.crop.active && S.crop.size >= cellWidth) {
    numCells = Math.max(1, Math.floor(S.crop.size / cellWidth));
    startX   = S.crop.x + cellWidth / 2;
    startY   = S.crop.y + cellWidth / 2;
  } else {
    numCells = S.gridN;
    startX   = S.offsetX;
    startY   = S.offsetY;
  }
  S.outN = numCells;

  const grid = Array.from({ length: numCells }, () => new Array(numCells).fill(null));

  for (let r = 0; r < numCells; r++) {
    for (let c = 0; c < numCells; c++) {
      const cx = startX + c * cellWidth;
      const cy = startY + r * cellWidth;

      let R, G, B, A;

      if (mode === 'center') {
        const sx = Math.round(cx), sy = Math.round(cy);
        if (sx < 0 || sy < 0 || sx >= S.imgW || sy >= S.imgH) continue;
        [R, G, B, A] = offCtx.getImageData(sx, sy, 1, 1).data;
      } else {
        // average all pixels in the cell
        const x0 = Math.max(0, Math.round(cx - cellWidth / 2));
        const y0 = Math.max(0, Math.round(cy - cellWidth / 2));
        const x1 = Math.min(S.imgW, Math.round(cx + cellWidth / 2));
        const y1 = Math.min(S.imgH, Math.round(cy + cellWidth / 2));
        const aw = x1 - x0, ah = y1 - y0;
        if (aw <= 0 || ah <= 0) continue;
        const d = offCtx.getImageData(x0, y0, aw, ah).data;
        let rs = 0, gs = 0, bs = 0, as = 0;
        const n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) { rs += d[i]; gs += d[i+1]; bs += d[i+2]; as += d[i+3]; }
        R = rs / n; G = gs / n; B = bs / n; A = as / n;
      }

      if (A < alphaThresh) continue;
      if (R >= whiteThresh && G >= whiteThresh && B >= whiteThresh) continue;

      const exact = '#' + [R, G, B].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
      grid[r][c] = S.quantize ? nearestPaletteColor(Math.round(R), Math.round(G), Math.round(B)) : exact;
    }
  }

  S.sampledGrid = grid;
}

// ── Overlay ───────────────────────────────────────────────────────────────────

function renderOverlay() {
  if (!S.img) return;

  const scale = Math.min(DISPLAY / S.imgW, DISPLAY / S.imgH);
  const dw = S.imgW * scale, dh = S.imgH * scale;
  const dx = (DISPLAY - dw) / 2, dy = (DISPLAY - dh) / 2;

  const ctx = overlayCtx;
  ctx.clearRect(0, 0, DISPLAY, DISPLAY);
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, DISPLAY, DISPLAY);
  ctx.drawImage(S.img, dx, dy, dw, dh);

  const { cellWidth } = S;
  const cw = cellWidth * scale;

  const usingCrop = S.crop.active && S.crop.size >= cellWidth;
  const numCells  = S.outN || S.gridN;
  const startX    = usingCrop ? S.crop.x + cellWidth / 2 : S.offsetX;
  const startY    = usingCrop ? S.crop.y + cellWidth / 2 : S.offsetY;

  // Grid lines
  ctx.strokeStyle = 'rgba(255, 240, 80, 0.4)';
  ctx.lineWidth = 0.5;

  for (let c = 0; c <= numCells; c++) {
    const x = dx + (startX - cellWidth / 2 + c * cellWidth) * scale;
    ctx.beginPath(); ctx.moveTo(x, dy); ctx.lineTo(x, dy + dh); ctx.stroke();
  }
  for (let r = 0; r <= numCells; r++) {
    const y = dy + (startY - cellWidth / 2 + r * cellWidth) * scale;
    ctx.beginPath(); ctx.moveTo(dx, y); ctx.lineTo(dx + dw, y); ctx.stroke();
  }

  // Crop box
  if (S.crop.size > 0) {
    const cx0 = dx + S.crop.x * scale;
    const cy0 = dy + S.crop.y * scale;
    const csz = S.crop.size * scale;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 120, 60, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(cx0, cy0, csz, csz);
    // dim outside crop
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(dx,       dy,       dw,       cy0 - dy);          // top
    ctx.fillRect(dx,       cy0 + csz, dw,      (dy + dh) - (cy0 + csz)); // bottom
    ctx.fillRect(dx,       cy0,       cx0 - dx, csz);              // left
    ctx.fillRect(cx0 + csz, cy0,     (dx + dw) - (cx0 + csz), csz); // right
    ctx.restore();
  }

  // Sample point indicators
  const dotR = Math.max(1.5, cw * 0.12);
  const isAvg = S.mode === 'average';

  for (let r = 0; r < numCells; r++) {
    for (let c = 0; c < numCells; c++) {
      const px = dx + (startX + c * cellWidth) * scale;
      const py = dy + (startY + r * cellWidth) * scale;

      if (px < dx - 1 || px > dx + dw + 1 || py < dy - 1 || py > dy + dh + 1) continue;

      const color = S.sampledGrid?.[r]?.[c];

      if (isAvg) {
        // show filled cell rect for average mode
        const half = cw / 2;
        if (color) {
          ctx.fillStyle = color + '99';
          ctx.fillRect(px - half, py - half, cw, cw);
        } else {
          ctx.fillStyle = 'rgba(255,55,55,0.15)';
          ctx.fillRect(px - half, py - half, cw, cw);
        }
      } else {
        // dot for center-pixel mode
        if (color) {
          ctx.fillStyle = color;
          ctx.beginPath(); ctx.arc(px, py, dotR + 0.5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = 0.5;
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(255, 55, 55, 0.6)';
          ctx.beginPath(); ctx.arc(px, py, dotR, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }
}

// ── Preview ───────────────────────────────────────────────────────────────────

function renderPreview() {
  const PW = 200, PH = 200;
  const ctx = previewCtx;
  ctx.clearRect(0, 0, PW, PH);

  const N = S.outN || S.gridN;
  if (!S.sampledGrid) {
    ctx.fillStyle = '#222'; ctx.fillRect(0, 0, PW, PH); return;
  }

  const cell = Math.min(PW, PH) / N;
  ctx.fillStyle = S.boardColor;
  ctx.fillRect(0, 0, PW, PH);

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const color = S.sampledGrid[r][c];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc((c + 0.5) * cell, (r + 0.5) * cell, cell * 0.46, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ── Info ──────────────────────────────────────────────────────────────────────

function updateInfo() {
  if (!gridInfoEl) return;
  if (!S.img) { gridInfoEl.textContent = 'No image loaded'; return; }
  const n = S.outN || S.gridN;
  gridInfoEl.innerHTML =
    `Image: ${S.imgW} × ${S.imgH} px<br>` +
    `Cell width: ${S.cellWidth.toFixed(2)} px<br>` +
    `Output: ${n} × ${n}` + (S.crop.active ? ' <span style="color:#f84">(cropped)</span>' : '');
}

// ── Send to board ─────────────────────────────────────────────────────────────

function sendToBoard() {
  if (!S.sampledGrid) return;
  localStorage.setItem('bead-art-pending-import', JSON.stringify({
    n:          S.outN || S.gridN,
    holePct:    S.holePct,
    boardColor: S.boardColor,
    grid:       S.sampledGrid,
  }));
  window.location.href = './';
}

// ── Boot ──────────────────────────────────────────────────────────────────────
buildUI();
