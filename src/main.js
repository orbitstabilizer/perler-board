import p5 from 'p5';
import './style.css';

const sketch = (p) => {
  // ── Fixed canvas ──────────────────────────────────────────────────
  const BOARD_PX   = 640;  // canvas is always this size; CELL scales with N

  const DEFAULT_PALETTE = [
    '#1A1A1A', '#424242', '#9E9E9E', '#EEEEEE', '#F5F5F5',
    '#4E342E', '#8D6E63', '#D7CCC8', '#B71C1C', '#F44336',
    '#FF7043', '#FFC107', '#FFF176', '#CDDC39', '#4CAF50',
    '#1B5E20', '#00BCD4', '#64B5F6', '#1565C0', '#7B1FA2',
    '#CE93D8', '#E91E63',
  ];
  let PALETTE = [...DEFAULT_PALETTE];

  const STORAGE_KEY = 'bead-art-state';

  // ── Exposed parameters ────────────────────────────────────────────
  let N           = 29;
  let holePct     = 0.25;
  let boardColor  = '#afaaa2';


  // ── Dynamic layout ────────────────────────────────────────────────
  let CELL;
  function recalcLayout() { CELL = BOARD_PX / N; }
  recalcLayout();

  // ── State ─────────────────────────────────────────────────────────
  let grid;
  let selectedColor = PALETTE[9];
  let customColor   = null;
  let colorInput;
  let tool          = 'paint';
  let hovered       = null;
  let cmdHeld       = false;

  let selPhase    = 'none';
  let selRect     = null;
  let selContents = null;
  let selOffset   = { dr: 0, dc: 0 };
  let drawStart   = null;
  let dragStart   = null;

  let lastUIState = '';
  let lastCountsKey = '';
  let paletteEditMode = false;

  const MAX_HISTORY = 60;
  let history = [];

  // ── Persistence ───────────────────────────────────────────────────

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        n: N, holePct, boardColor, selectedColor, customColor, grid, palette: PALETTE,
      }));
    } catch (_) {}
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (d.n)                   N             = d.n;
      if (d.holePct     != null) holePct       = d.holePct;
      if (d.boardColor)          boardColor    = d.boardColor;

      if (d.selectedColor)         selectedColor = d.selectedColor;
      if (d.customColor)           customColor   = d.customColor;
      if (Array.isArray(d.grid))   grid          = d.grid;
      if (Array.isArray(d.palette) && d.palette.length) PALETTE = d.palette;
    } catch (_) {}
  }

  function applyPendingImport() {
    try {
      const raw = localStorage.getItem('bead-art-pending-import');
      if (!raw) return;
      localStorage.removeItem('bead-art-pending-import');
      const d = JSON.parse(raw);
      if (!Array.isArray(d.grid)) return;
      if (d.n)              { N = d.n; }
      if (d.holePct != null)  holePct    = d.holePct;
      if (d.boardColor)       boardColor = d.boardColor;

      grid = d.grid;
    } catch (_) {}
  }

  // ── Setup ─────────────────────────────────────────────────────────

  p.setup = () => {
    loadState();
    applyPendingImport();
    recalcLayout();

    const canvas = p.createCanvas(BOARD_PX, BOARD_PX);
    canvas.parent('app');

    colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.style.cssText = 'position:fixed;opacity:0;pointer-events:none;width:0;height:0;';
    document.body.appendChild(colorInput);
    colorInput.addEventListener('input', (e) => {
      customColor = e.target.value;
      selectedColor = e.target.value;
      tool = 'paint';
      updateToolbarUI();
    });

    canvas.elt.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      updateHover();
      if (!hovered || tool === 'select') return;
      pushHistory();
      if (tool === 'bucket') floodFill(hovered.r, hovered.c, null);
      else grid[hovered.r][hovered.c] = null;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Meta') cmdHeld = true;
      if (e.key === 'z' && e.metaKey && !e.shiftKey) { e.preventDefault(); undo(); }
    });
    document.addEventListener('keyup', (e) => { if (e.key === 'Meta') cmdHeld = false; });

    if (!grid) grid = Array.from({ length: N }, () => new Array(N).fill(null));

    const container = canvas.elt.parentElement;
    buildToolbar(container);
    buildSettingsPanel(container);
    buildCountsPanel(container);
    updateToolbarUI();
  };

  // ── Toolbar (HTML) ────────────────────────────────────────────────

  function buildToolbar(parent) {
    const style = document.createElement('style');
    style.textContent = `
      #bead-toolbar { margin-top:10px; display:flex; flex-direction:column; gap:8px; width:${BOARD_PX}px; }
      .bead-swatch {
        width:26px; height:26px; border-radius:3px; cursor:pointer;
        border:1px solid rgba(0,0,0,0.35); box-sizing:border-box; flex-shrink:0;
      }
      .bead-swatch.active { outline:3px solid #fff; outline-offset:1px; }
      #bead-buttons { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
      .bead-btn {
        padding:5px 12px; background:#3a3a3a; color:#bbb;
        border:none; border-radius:4px; cursor:pointer; font:11px/1 monospace;
      }
      .bead-btn:hover:not(.dim) { background:#4a4a4a; }
      .bead-btn.active { background:#e0e0e0; color:#1a1a1a; }
      .bead-btn.dim { opacity:0.3; pointer-events:none; }
      .bead-swatch-edit { outline:2px dashed rgba(255,255,255,0.25) !important; outline-offset:1px; }
      .swatch-remove {
        position:absolute; top:-5px; right:-5px; width:13px; height:13px;
        background:#c22; color:#fff; border-radius:50%;
        font-size:9px; line-height:13px; text-align:center;
        cursor:pointer; display:none; z-index:10;
      }
      .bead-swatch:hover .swatch-remove { display:block; }
      .save-wrap { position:relative; display:flex; }
      .save-wrap .bead-btn { border-radius:4px 0 0 4px; }
      .save-arrow {
        padding:5px 7px; background:#3a3a3a; color:#bbb;
        border:none; border-left:1px solid #555; border-radius:0 4px 4px 0;
        cursor:pointer; font:11px/1 monospace;
      }
      .save-arrow:hover { background:#4a4a4a; }
      .save-dropdown {
        display:none; position:absolute; top:calc(100% + 4px); left:0;
        background:#2e2e2e; border:1px solid #555; border-radius:4px;
        overflow:hidden; z-index:999; min-width:100%;
      }
      .save-dropdown.open { display:block; }
      .save-dropdown button {
        display:block; width:100%; padding:6px 12px; background:none; color:#bbb;
        border:none; cursor:pointer; font:11px/1 monospace; text-align:left; white-space:nowrap;
      }
      .save-dropdown button:hover { background:#3e3e3e; }
    `;
    document.head.appendChild(style);

    const toolbar = document.createElement('div');
    toolbar.id = 'bead-toolbar';

    // ── Palette ──
    const paletteRow = document.createElement('div');
    paletteRow.style.cssText = 'display:flex;align-items:flex-start;gap:6px;';

    const paletteDiv = document.createElement('div');
    paletteDiv.id = 'bead-palette';
    paletteDiv.style.cssText = 'display:flex;flex-wrap:wrap;gap:3px;flex:1;';
    paletteRow.appendChild(paletteDiv);

    const editPaletteBtn = document.createElement('button');
    editPaletteBtn.id = 'btn-edit-palette';
    editPaletteBtn.className = 'bead-btn';
    editPaletteBtn.textContent = 'Edit palette';
    editPaletteBtn.addEventListener('click', () => {
      paletteEditMode = !paletteEditMode;
      editPaletteBtn.textContent = paletteEditMode ? 'Done' : 'Edit palette';
      editPaletteBtn.classList.toggle('active', paletteEditMode);
      rebuildPaletteSwatches();
    });
    paletteRow.appendChild(editPaletteBtn);
    toolbar.appendChild(paletteRow);

    // ── Buttons ──
    const buttonsDiv = document.createElement('div');
    buttonsDiv.id = 'bead-buttons';

    const BTNS_DEF = [
      { id: 'btn-select', label: 'Select',
        action: () => { if (tool !== 'select') { commitAndClear(); tool = 'select'; } else { commitAndClear(); tool = 'paint'; } } },
      { id: 'btn-erase',  label: 'Erase',
        action: () => { commitAndClear(); tool = (tool === 'erase'  ? 'paint' : 'erase');  } },
      { id: 'btn-bucket', label: 'Bucket',
        action: () => { commitAndClear(); tool = (tool === 'bucket' ? 'paint' : 'bucket'); } },
      { id: 'btn-fill',   label: 'Fill',   selOnly: true, action: () => fillSelection()  },
      { id: 'btn-del',    label: 'Del',    selOnly: true, action: () => eraseSelection() },
      { id: 'btn-crop',   label: 'Crop',   selOnly: true, action: () => cropToSelection() },
      { id: 'btn-clear',  label: 'Clear',
        action: () => { commitAndClear(); pushHistory(); grid = Array.from({ length: N }, () => new Array(N).fill(null)); } },
      { id: 'btn-undo',   label: 'Undo',      action: () => undo() },
      { id: 'btn-load',   label: 'Load JSON', action: loadJSON },
    ];

    for (const def of BTNS_DEF) {
      const btn = document.createElement('button');
      btn.id = def.id;
      btn.className = 'bead-btn';
      btn.textContent = def.label;
      btn.addEventListener('click', () => { def.action(); updateToolbarUI(); });
      buttonsDiv.appendChild(btn);
    }

    // ── Save As split-button ──
    const saveWrap = document.createElement('div');
    saveWrap.className = 'save-wrap';

    const saveBtn = document.createElement('button');
    saveBtn.id = 'btn-save';
    saveBtn.className = 'bead-btn';
    saveBtn.textContent = 'Save JSON';
    saveBtn.addEventListener('click', () => { saveJSON(); dropdown.classList.remove('open'); });

    const arrowBtn = document.createElement('button');
    arrowBtn.className = 'save-arrow';
    arrowBtn.textContent = '▾';
    arrowBtn.title = 'Save as…';

    const dropdown = document.createElement('div');
    dropdown.className = 'save-dropdown';

    const optJSON = document.createElement('button');
    optJSON.textContent = 'Save JSON';
    optJSON.addEventListener('click', () => { saveJSON(); dropdown.classList.remove('open'); });

    const optPNG = document.createElement('button');
    optPNG.textContent = 'Save PNG';
    optPNG.addEventListener('click', () => { p.saveCanvas('bead-art', 'png'); dropdown.classList.remove('open'); });

    dropdown.appendChild(optJSON);
    dropdown.appendChild(optPNG);

    arrowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('open');
    });
    document.addEventListener('click', () => dropdown.classList.remove('open'));

    saveWrap.appendChild(saveBtn);
    saveWrap.appendChild(arrowBtn);
    saveWrap.appendChild(dropdown);
    buttonsDiv.appendChild(saveWrap);

    toolbar.appendChild(buttonsDiv);

    const navRow = document.createElement('div');
    navRow.style.cssText = 'display:flex;gap:12px;align-items:center;';

    const importerLink = document.createElement('a');
    importerLink.href = './import.html';
    importerLink.textContent = 'Pixel Art Importer →';
    importerLink.style.cssText = 'font:11px monospace;color:#555;text-decoration:none;';
    importerLink.addEventListener('mouseover', () => importerLink.style.color = '#999');
    importerLink.addEventListener('mouseout',  () => importerLink.style.color = '#555');
    navRow.appendChild(importerLink);

    const helpBtn = document.createElement('button');
    helpBtn.className = 'bead-btn';
    helpBtn.textContent = '?';
    helpBtn.title = 'Key bindings';
    helpBtn.style.marginLeft = 'auto';

    const keymapPanel = document.createElement('div');
    keymapPanel.style.cssText = `
      display:none; margin-top:6px;
      background:#222; border:1px solid #333; border-radius:5px;
      padding:10px 14px; font:11px/1.7 monospace; color:#888;
      column-count:2; column-gap:28px;
      width:${BOARD_PX}px; box-sizing:border-box;
    `;
    keymapPanel.innerHTML = `
      <b style="color:#aaa;display:block;margin-bottom:4px;">Mouse</b>
      <span style="color:#666">Left click</span> Paint / Erase / Fill<br>
      <span style="color:#666">Right click</span> Erase bead (or flood-erase with Bucket)<br>
      <span style="color:#666">Drag</span> Continuous paint / erase / move selection<br>
      <span style="color:#666">Cmd + click</span> Eyedropper — pick bead color<br>
      <b style="color:#aaa;display:block;margin-top:6px;margin-bottom:4px;">Select tool</b>
      <span style="color:#666">Drag</span> Draw selection rectangle<br>
      <span style="color:#666">Drag inside</span> Move selection<br>
      <span style="color:#666">Click palette</span> Fill selection with color<br>
      <span style="color:#666">Del / ⌫</span> Erase selection contents<br>
      <b style="color:#aaa;display:block;margin-top:6px;margin-bottom:4px;">Keyboard</b>
      <span style="color:#666">Cmd + Z</span> Undo<br>
      <span style="color:#666">Cmd (hold)</span> Eyedropper mode<br>
      <span style="color:#666">Del / ⌫</span> Erase active selection<br>
    `;

    helpBtn.addEventListener('click', () => {
      const open = keymapPanel.style.display === 'block';
      keymapPanel.style.display = open ? 'none' : 'block';
      helpBtn.classList.toggle('active', !open);
    });

    navRow.appendChild(helpBtn);
    toolbar.appendChild(navRow);
    toolbar.appendChild(keymapPanel);

    parent.appendChild(toolbar);
    rebuildPaletteSwatches();
  }

  function rebuildPaletteSwatches() {
    const paletteDiv = document.getElementById('bead-palette');
    if (!paletteDiv) return;
    paletteDiv.innerHTML = '';

    PALETTE.forEach((hex, i) => {
      const sw = document.createElement('div');
      sw.className = 'bead-swatch' + (paletteEditMode ? ' bead-swatch-edit' : '');
      sw.style.cssText = `background:${hex};position:relative;`;
      sw.dataset.color = hex;
      sw.title = hex;

      if (paletteEditMode) {
        // click → edit color
        sw.addEventListener('click', () => {
          const inp = document.createElement('input');
          inp.type = 'color'; inp.value = hex;
          inp.style.cssText = 'position:fixed;opacity:0;pointer-events:none;width:0;height:0;';
          document.body.appendChild(inp);
          inp.addEventListener('input', (e) => {
            PALETTE[i] = e.target.value;
            sw.style.background = e.target.value;
            sw.dataset.color = e.target.value;
            saveState();
          });
          inp.addEventListener('change', () => {
            rebuildPaletteSwatches();
            document.body.removeChild(inp);
          });
          inp.click();
        });
        // × remove button
        const rm = document.createElement('span');
        rm.className = 'swatch-remove';
        rm.textContent = '×';
        rm.addEventListener('click', (e) => {
          e.stopPropagation();
          PALETTE.splice(i, 1);
          if (selectedColor === hex) selectedColor = PALETTE[0] ?? '#000000';
          rebuildPaletteSwatches();
          saveState();
        });
        sw.appendChild(rm);
      } else {
        sw.addEventListener('click', () => {
          selectedColor = hex;
          if (tool === 'select' && selPhase === 'ready') fillSelection();
          else { commitAndClear(); tool = 'paint'; }
          updateToolbarUI();
        });
      }

      paletteDiv.appendChild(sw);
    });

    if (paletteEditMode) {
      // "+" add new color
      const addSw = document.createElement('div');
      addSw.className = 'bead-swatch';
      addSw.style.cssText = 'background:#2a2a2a;color:rgba(255,255,255,0.45);text-align:center;line-height:24px;font-size:17px;border:1px dashed #555;';
      addSw.textContent = '+';
      addSw.title = 'Add color';
      addSw.addEventListener('click', () => {
        const inp = document.createElement('input');
        inp.type = 'color'; inp.value = '#ffffff';
        inp.style.cssText = 'position:fixed;opacity:0;pointer-events:none;width:0;height:0;';
        document.body.appendChild(inp);
        inp.addEventListener('change', (e) => {
          PALETTE.push(e.target.value);
          rebuildPaletteSwatches();
          saveState();
          document.body.removeChild(inp);
        });
        inp.click();
      });
      paletteDiv.appendChild(addSw);

      // reset to default
      const resetSw = document.createElement('div');
      resetSw.className = 'bead-swatch';
      resetSw.style.cssText = 'background:#2a2a2a;color:rgba(255,255,255,0.35);text-align:center;line-height:24px;font-size:9px;border:1px dashed #555;padding:0 4px;width:auto;';
      resetSw.textContent = 'reset';
      resetSw.title = 'Reset to default palette';
      resetSw.addEventListener('click', () => {
        PALETTE = [...DEFAULT_PALETTE];
        rebuildPaletteSwatches();
        saveState();
      });
      paletteDiv.appendChild(resetSw);
    } else {
      // custom color swatch
      const cpSwatch = document.createElement('div');
      cpSwatch.className = 'bead-swatch';
      cpSwatch.id = 'bead-cp-swatch';
      cpSwatch.style.cssText = `background:${customColor || '#3a3a3a'};color:rgba(255,255,255,0.8);text-align:center;line-height:24px;font-size:16px;font-weight:bold;`;
      cpSwatch.textContent = '+';
      cpSwatch.title = 'Custom color';
      cpSwatch.addEventListener('click', () => {
        if (customColor) colorInput.value = customColor;
        colorInput.click();
      });
      paletteDiv.appendChild(cpSwatch);
    }

    lastUIState = '';  // force updateToolbarUI to re-sync active states
    updateToolbarUI();
  }

  function updateToolbarUI() {
    const hasSel   = selPhase === 'ready';
    const key      = `${tool}|${hasSel}|${selectedColor}|${customColor}`;
    if (key === lastUIState) return;
    lastUIState = key;

    const isPaint = tool === 'paint';
    document.querySelectorAll('.bead-swatch[data-color]').forEach(sw => {
      sw.classList.toggle('active', isPaint && sw.dataset.color === selectedColor);
    });

    const cpEl = document.getElementById('bead-cp-swatch');
    if (cpEl) {
      cpEl.style.background = customColor || '#3a3a3a';
      cpEl.classList.toggle('active', isPaint && !!customColor && selectedColor === customColor);
    }

    document.getElementById('btn-select')?.classList.toggle('active', tool === 'select');
    document.getElementById('btn-erase')?.classList.toggle('active', tool === 'erase');
    document.getElementById('btn-bucket')?.classList.toggle('active', tool === 'bucket');
    document.getElementById('btn-fill')?.classList.toggle('dim', !hasSel);
    document.getElementById('btn-del')?.classList.toggle('dim', !hasSel);
    document.getElementById('btn-crop')?.classList.toggle('dim', !hasSel);
  }

  // ── Settings panel (HTML) ─────────────────────────────────────────

  function buildCountsPanel(parent) {
    const panel = document.createElement('div');
    panel.id = 'bead-counts';
    panel.style.cssText = `margin-top:8px;display:flex;flex-wrap:wrap;gap:5px;align-items:center;width:${BOARD_PX}px;min-height:20px;`;
    parent.appendChild(panel);
  }

  function updateCountsPanel() {
    if (!grid) return;
    const counts = {};
    for (let r = 0; r < N; r++)
      for (let c = 0; c < N; c++)
        if (grid[r][c]) counts[grid[r][c]] = (counts[grid[r][c]] || 0) + 1;
    // also count lifted selection contents
    if (selContents)
      for (const row of selContents)
        for (const hex of row)
          if (hex) counts[hex] = (counts[hex] || 0) + 1;

    const key = Object.entries(counts).sort().join('|');
    if (key === lastCountsKey) return;
    lastCountsKey = key;

    const panel = document.getElementById('bead-counts');
    if (!panel) return;
    panel.innerHTML = '';

    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (total === 0) return;

    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    for (const [hex, count] of sorted) {
      const item = document.createElement('div');
      item.style.cssText = 'display:flex;align-items:center;gap:3px;';
      const sw = document.createElement('div');
      sw.style.cssText = `width:13px;height:13px;background:${hex};border-radius:2px;border:1px solid rgba(0,0,0,0.35);flex-shrink:0;`;
      sw.title = hex;
      const lbl = document.createElement('span');
      lbl.style.cssText = 'font:10px monospace;color:#666;';
      lbl.textContent = count;
      item.appendChild(sw); item.appendChild(lbl);
      panel.appendChild(item);
    }

    const totalEl = document.createElement('span');
    totalEl.style.cssText = 'font:10px monospace;color:#444;margin-left:2px;';
    totalEl.textContent = `/ ${total}`;
    panel.appendChild(totalEl);
  }

  function buildSettingsPanel(parent) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:10px;display:flex;gap:20px;align-items:center;flex-wrap:wrap;font:12px/1 monospace;color:#999;';

    const nCtrl = makeNumberControl('Grid size', N, 4, 64, (v) => {
      commitAndClear();
      N = v;
      recalcLayout();
      grid = Array.from({ length: N }, () => new Array(N).fill(null));
    });
    nCtrl.querySelector('input').id = 'settings-n-input';
    wrap.appendChild(nCtrl);
    wrap.appendChild(makeRangeControl('Hole %', Math.round(holePct * 100), 0, 75, (v) => { holePct = v / 100; }));
    wrap.appendChild(makeColorControl('Board', boardColor, (v) => { boardColor = v; }));


    parent.appendChild(wrap);
  }

  function makeNumberControl(label, initial, min, max, onChange) {
    const el = document.createElement('label');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;';
    el.textContent = label + ' ';
    const inp = document.createElement('input');
    inp.type = 'number'; inp.min = min; inp.max = max; inp.value = initial;
    inp.style.cssText = `width:52px;background:#2a2a2a;color:#ddd;border:1px solid #555;padding:2px 4px;font:11px monospace;border-radius:3px;`;
    inp.addEventListener('change', () => {
      const v = Math.max(min, Math.min(max, parseInt(inp.value) || initial));
      inp.value = v; onChange(v);
    });
    el.appendChild(inp);
    return el;
  }

  function makeRangeControl(label, initial, min, max, onChange) {
    const el = document.createElement('label');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;';
    el.textContent = label + ' ';
    const inp = document.createElement('input');
    inp.type = 'range'; inp.min = min; inp.max = max; inp.value = initial;
    inp.style.accentColor = '#888';
    const val = document.createElement('span');
    val.textContent = `${initial}%`; val.style.minWidth = '34px';
    inp.addEventListener('input', () => { val.textContent = `${inp.value}%`; onChange(parseInt(inp.value)); });
    el.appendChild(inp); el.appendChild(val);
    return el;
  }

  function makeColorControl(label, initial, onChange) {
    const el = document.createElement('label');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;';
    el.textContent = label + ' ';
    const inp = document.createElement('input');
    inp.type = 'color'; inp.value = initial;
    inp.style.cssText = 'width:32px;height:22px;border:none;background:none;cursor:pointer;padding:0;';
    inp.addEventListener('input', () => onChange(inp.value));
    el.appendChild(inp);
    return el;
  }

  // ── Draw ──────────────────────────────────────────────────────────

  p.draw = () => {
    p.background(35);
    drawBoard();
    drawEyedropper();
    updateToolbarUI();
    updateCountsPanel();
    if (p.frameCount % 60 === 0) saveState();
  };

  // ── Board ─────────────────────────────────────────────────────────

  function drawBoard() {
    p.noStroke();
    p.fill(boardColor);
    p.rect(0, 0, BOARD_PX, BOARD_PX);

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cx = (c + 0.5) * CELL;
        const cy = (r + 0.5) * CELL;
        if (grid[r][c]) drawBead(cx, cy, grid[r][c]);
        else            drawPin(cx, cy);
      }
    }

    if (selContents && selRect && selPhase !== 'none') {
      const { r0, c0, r1, c1 } = selRect;
      for (let dr = 0; dr < r1 - r0 + 1; dr++) {
        for (let dc = 0; dc < c1 - c0 + 1; dc++) {
          if (!selContents[dr][dc]) continue;
          const nr = r0 + dr + selOffset.dr;
          const nc = c0 + dc + selOffset.dc;
          if (nr >= 0 && nr < N && nc >= 0 && nc < N)
            drawBead((nc + 0.5) * CELL, (nr + 0.5) * CELL, selContents[dr][dc]);
        }
      }
    }

    if (selRect && selPhase !== 'none') {
      const { r0, c0, r1, c1 } = selRect;
      const x = (c0 + selOffset.dc) * CELL;
      const y = (r0 + selOffset.dr) * CELL;
      const w = (c1 - c0 + 1) * CELL;
      const h = (r1 - r0 + 1) * CELL;
      p.drawingContext.save();
      p.drawingContext.setLineDash([5, 3]);
      p.drawingContext.lineDashOffset = -(p.frameCount % 32) * 0.5;
      p.stroke(255); p.strokeWeight(1.5); p.noFill();
      p.rect(x, y, w, h);
      p.drawingContext.restore();

      // Dimension label
      const cols = c1 - c0 + 1, rows = r1 - r0 + 1;
      const label = `${cols} × ${rows}`;
      p.textFont('monospace'); p.textSize(11);
      const tw = p.textWidth(label);
      const lx = p.constrain(x + w / 2 - tw / 2 - 3, 2, BOARD_PX - tw - 8);
      const ly = p.constrain(y + h + 14, 14, BOARD_PX - 2);
      p.noStroke(); p.fill(0, 0, 0, 170); p.rect(lx, ly - 12, tw + 6, 15, 2);
      p.fill(255); p.text(label, lx + 3, ly);
    }

    if (tool === 'paint' && hovered && !grid[hovered.r][hovered.c]) {
      const col = p.color(selectedColor);
      p.noStroke();
      p.fill(p.red(col), p.green(col), p.blue(col), 110);
      p.circle((hovered.c + 0.5) * CELL, (hovered.r + 0.5) * CELL, CELL - 4);
    }
  }

  function drawPin(x, y) {
    const pr = Math.max(1.5, CELL * 0.14);
    p.noStroke();
    p.fill(140, 135, 128); p.circle(x + 0.5, y + 1, pr * 2);
    p.fill(162, 157, 149); p.circle(x, y, pr * 2);
    p.fill(195, 190, 182); p.circle(x - pr * 0.35, y - pr * 0.35, pr);
  }

  function drawBead(x, y, hex) {
    const r     = Math.max(2, CELL / 2);
    const holeR = r * holePct;
    const col   = p.color(hex);
    const R = p.red(col), G = p.green(col), B = p.blue(col);
    const dr = R * 0.38, dg = G * 0.38, db = B * 0.38;

    p.noStroke();
    p.fill(0, 0, 0, 65);                          p.circle(x + 2, y + 3, r * 2);
    p.fill(dr, dg, db);                           p.circle(x, y, r * 2 + 1.5);
    p.fill(col);                                  p.circle(x, y, r * 2 - 1);
    p.fill(0, 0, 0, 48);                          p.circle(x + r * 0.14, y + r * 0.18, r * 1.65);
    p.fill(col);                                  p.circle(x - r * 0.06, y - r * 0.08, r * 1.05);
    p.fill(255, 255, 255, 38);                    p.circle(x - r * 0.06, y - r * 0.1, r);
    p.fill(dr * 0.40, dg * 0.40, db * 0.40);     p.circle(x, y, (holeR + 2) * 2);
    p.fill(16, 12, 9);                            p.circle(x, y, holeR * 2);
    p.fill(36, 30, 24);                           p.circle(x + holeR * 0.1, y + holeR * 0.12, holeR * 1.3);
    p.fill(54, 46, 38);                           p.circle(x + holeR * 0.06, y + holeR * 0.08, holeR * 0.65);
  }

  // ── Eyedropper ────────────────────────────────────────────────────

  function drawEyedropper() {
    if (!cmdHeld || !hovered) return;
    const beadColor = grid[hovered.r][hovered.c];
    if (!beadColor) return;
    const px = p.mouseX + 14, py = p.mouseY - 30, sw = 22;
    p.noStroke(); p.fill(0, 0, 0, 160); p.rect(px - 1, py - 1, sw + 2, sw + 2, 4);
    p.fill(beadColor); p.rect(px, py, sw, sw, 3);
    p.noFill(); p.stroke(255, 200); p.strokeWeight(1); p.rect(px, py, sw, sw, 3);
  }

  // ── Helpers ───────────────────────────────────────────────────────

  function cellAt(mx, my) {
    if (mx < 0 || my < 0 || mx >= BOARD_PX || my >= BOARD_PX) return null;
    return {
      r: Math.min(N - 1, Math.floor(my / CELL)),
      c: Math.min(N - 1, Math.floor(mx / CELL)),
    };
  }

  function norm(r0, c0, r1, c1) {
    return {
      r0: Math.min(r0, r1), c0: Math.min(c0, c1),
      r1: Math.max(r0, r1), c1: Math.max(c0, c1),
    };
  }

  function insideSel(r, c) {
    if (!selRect || selPhase === 'none' || selPhase === 'drawing') return false;
    const { dr, dc } = selOffset;
    return r >= selRect.r0 + dr && r <= selRect.r1 + dr &&
           c >= selRect.c0 + dc && c <= selRect.c1 + dc;
  }

  function updateHover() {
    hovered = cellAt(p.mouseX, p.mouseY);
  }

  function paint() {
    if (!hovered) return;
    const { r, c } = hovered;
    if (tool === 'erase') grid[r][c] = null;
    else grid[r][c] = selectedColor;
  }

  // ── Selection ─────────────────────────────────────────────────────

  function pushHistory() {
    history.push({ grid: grid.map(row => [...row]), N });
    if (history.length > MAX_HISTORY) history.shift();
  }

  function undo() {
    if (!history.length) return;
    clearSelection();
    const snap = history.pop();
    grid = snap.grid;
    if (snap.N !== N) {
      N = snap.N;
      recalcLayout();
      const inp = document.getElementById('settings-n-input');
      if (inp) inp.value = N;
    }
    lastCountsKey = '';
  }

  function liftSelection() {
    pushHistory();
    const { r0, c0, r1, c1 } = selRect;
    selContents = Array.from({ length: r1 - r0 + 1 }, (_, dr) =>
      Array.from({ length: c1 - c0 + 1 }, (_, dc) => {
        const color = grid[r0 + dr][c0 + dc];
        grid[r0 + dr][c0 + dc] = null;
        return color;
      })
    );
    selOffset = { dr: 0, dc: 0 };
  }

  function commitSelection() {
    if (!selContents || !selRect) return;
    const { r0, c0, r1, c1 } = selRect;
    for (let dr = 0; dr < r1 - r0 + 1; dr++) {
      for (let dc = 0; dc < c1 - c0 + 1; dc++) {
        const nr = r0 + dr + selOffset.dr;
        const nc = c0 + dc + selOffset.dc;
        if (nr >= 0 && nr < N && nc >= 0 && nc < N && selContents[dr][dc])
          grid[nr][nc] = selContents[dr][dc];
      }
    }
    selRect = norm(r0 + selOffset.dr, c0 + selOffset.dc, r1 + selOffset.dr, c1 + selOffset.dc);
    selOffset = { dr: 0, dc: 0 };
  }

  function clearSelection() {
    selPhase = 'none';
    selRect = selContents = drawStart = dragStart = null;
    selOffset = { dr: 0, dc: 0 };
  }

  function commitAndClear() { commitSelection(); clearSelection(); }
  function fillSelection()  { if (selPhase === 'ready' && selContents) for (const row of selContents) row.fill(selectedColor); }
  function eraseSelection() { if (selPhase === 'ready' && selContents) for (const row of selContents) row.fill(null); }

  function cropToSelection() {
    if (selPhase !== 'ready' || !selRect || !selContents) return;
    pushHistory();
    const { r0, c0, r1, c1 } = selRect;
    const cropRows = r1 - r0 + 1;
    const cropCols = c1 - c0 + 1;
    const newN = Math.max(cropRows, cropCols);
    const newGrid = Array.from({ length: newN }, () => new Array(newN).fill(null));
    const rowOff = Math.floor((newN - cropRows) / 2);
    const colOff = Math.floor((newN - cropCols) / 2);
    for (let dr = 0; dr < cropRows; dr++)
      for (let dc = 0; dc < cropCols; dc++)
        if (selContents[dr]?.[dc]) newGrid[rowOff + dr][colOff + dc] = selContents[dr][dc];
    N = newN;
    recalcLayout();
    grid = newGrid;
    const inp = document.getElementById('settings-n-input');
    if (inp) inp.value = N;
    clearSelection();
  }

  function floodFill(startR, startC, fillColor = selectedColor) {
    const target = grid[startR][startC];
    if (target === fillColor) return;
    const queue = [[startR, startC]];
    const seen  = new Set([`${startR},${startC}`]);
    while (queue.length) {
      const [r, c] = queue.shift();
      grid[r][c] = fillColor;
      for (const [nr, nc] of [[r-1,c],[r+1,c],[r,c-1],[r,c+1]]) {
        if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
        const key = `${nr},${nc}`;
        if (seen.has(key) || grid[nr][nc] !== target) continue;
        seen.add(key); queue.push([nr, nc]);
      }
    }
  }

  // ── Selection interaction ─────────────────────────────────────────

  function onSelectPress() {
    const cell = cellAt(p.mouseX, p.mouseY);
    if (!cell) return;
    if (selPhase === 'ready' && insideSel(cell.r, cell.c)) {
      selPhase = 'moving'; dragStart = cell;
    } else {
      if (selPhase === 'ready') commitSelection();
      clearSelection();
      selPhase = 'drawing'; drawStart = cell;
      selRect = norm(cell.r, cell.c, cell.r, cell.c);
    }
  }

  function onSelectDrag() {
    const cell = cellAt(p.mouseX, p.mouseY);
    if (!cell) return;
    if (selPhase === 'drawing' && drawStart) {
      selRect = norm(drawStart.r, drawStart.c, cell.r, cell.c);
    } else if (selPhase === 'moving' && dragStart && selRect) {
      const rawDr = cell.r - dragStart.r, rawDc = cell.c - dragStart.c;
      const rows = selRect.r1 - selRect.r0 + 1, cols = selRect.c1 - selRect.c0 + 1;
      selOffset.dr = Math.max(-selRect.r0, Math.min(N - selRect.r0 - rows, rawDr));
      selOffset.dc = Math.max(-selRect.c0, Math.min(N - selRect.c0 - cols, rawDc));
    }
  }

  function onSelectRelease() {
    if (selPhase === 'drawing') {
      if (selRect) { liftSelection(); selPhase = 'ready'; } else clearSelection();
    } else if (selPhase === 'moving') {
      commitSelection(); selPhase = 'ready';
    }
  }

  // ── Interaction ───────────────────────────────────────────────────

  p.mouseMoved    = () => updateHover();
  p.mouseReleased = () => { if (tool === 'select') onSelectRelease(); };
  p.keyPressed    = () => { if (p.key === 'Delete' || p.key === 'Backspace') eraseSelection(); };

  p.mousePressed = () => {
    if (cmdHeld && hovered && grid[hovered.r][hovered.c]) {
      selectedColor = grid[hovered.r][hovered.c];
      tool = 'paint';
      updateToolbarUI();
      return;
    }
    if (tool === 'select') onSelectPress();
    else if (tool === 'bucket') { if (hovered) { pushHistory(); floodFill(hovered.r, hovered.c); } }
    else { if (hovered) pushHistory(); paint(); }
  };

  p.mouseDragged = () => {
    updateHover();
    if (tool === 'select') onSelectDrag();
    else if (tool !== 'bucket') paint();
  };

  // ── File operations ───────────────────────────────────────────────

  function saveJSON() {
    const blob = new Blob([JSON.stringify({ n: N, holePct, boardColor, grid })], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'bead-art.json'; a.click();
    URL.revokeObjectURL(url);
  }

  function loadJSON() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json';
    input.onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const d = JSON.parse(ev.target.result);
          if (!Array.isArray(d.grid)) return;
          pushHistory();
          commitAndClear();
          if (d.n)              { N = d.n; recalcLayout(); }
          if (d.holePct != null)  holePct    = d.holePct;
          if (d.boardColor)       boardColor = d.boardColor;
    
          grid = d.grid;
        } catch (_) {}
      };
      reader.readAsText(file);
    };
    input.click();
  }
};

new p5(sketch);
