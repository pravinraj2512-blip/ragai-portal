// =========================================================================
// APP #10: RAGAI ALL-IN-ONE PDF EDITOR & PAGE STUDIO (100% Browser-Side)
// Supports: Multi-PDF Merge, Image-to-Page, Blank A4, Reorder, Rotate,
// Delete, Duplicate, Auto Font Match & Click-to-Edit Existing PDF Text,
// English & Tamil Text, Whiteout Eraser, Freehand Pen, Yellow Highlighter,
// Shapes, Tick & Date Stamps, Image/Photo Insert, Live Signature Pad,
// Undo/Redo, Auto Page Numbers, HD PDF Export & Direct Print
// =========================================================================

const pdfEdState = {
  initialized: false,
  pages: [],           // [{ id, baseCanvas, width, height, rotation, textBlocks: [], items: [], undoStack: [], redoStack: [], thumbUrl }]
  activeIdx: -1,
  tool: 'select',      // select | edit_pdf_text | text | whiteout | pen | highlight | rect | check | date
  selectedItemId: null,
  hoverTextBlockIdx: -1,
  zoom: 1.0,
  fileNameBase: 'Edited_Document',
  dragging: false,
  dragMode: null,      // 'move' | 'resize' | 'draw_box' | 'draw_pen'
  dragStartX: 0,
  dragStartY: 0,
  dragOrigItem: null,
  draftItem: null,
  signColor: '#0f172a',
  signDrawing: false,
  signHasInk: false
};

let pdfEdIdCounter = 1;
function pdfEdNextId() {
  return 'pe_' + (pdfEdIdCounter++);
}

function pdfEdToast(msg, color) {
  if (typeof showToast === 'function') {
    showToast(msg, color);
  }
}

function initPdfEditorApp() {
  if (!pdfEdState.initialized) {
    pdfEdState.initialized = true;
    const canvas = document.getElementById('pdfEdMainCanvas');
    if (canvas) {
      canvas.addEventListener('pointerdown', pdfEdOnPointerDown);
      window.addEventListener('pointermove', pdfEdOnPointerMove);
      window.addEventListener('pointerup', pdfEdOnPointerUp);
      canvas.addEventListener('dblclick', pdfEdOnDoubleClick);
    }

    const sCan = document.getElementById('pdfEdSignCanvas');
    if (sCan) {
      sCan.addEventListener('pointerdown', pdfEdSignDown);
      sCan.addEventListener('pointermove', pdfEdSignMove);
      window.addEventListener('pointerup', pdfEdSignUp);
    }

    document.addEventListener('keydown', (e) => {
      const wrap = document.getElementById('pdfEditorAppContainer');
      if (!wrap || wrap.style.display === 'none') return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if ((e.key === 'Delete' || e.key === 'Backspace') && pdfEdState.selectedItemId) {
        e.preventDefault();
        pdfEditorDeleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        pdfEditorUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        pdfEditorRedo();
      }
    });
  }
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
}

function pdfEdGetActivePage() {
  if (pdfEdState.activeIdx < 0 || pdfEdState.activeIdx >= pdfEdState.pages.length) return null;
  return pdfEdState.pages[pdfEdState.activeIdx];
}

function pdfEdPushUndo(page) {
  if (!page) return;
  const snapshot = page.items.map(it => {
    const copy = Object.assign({}, it);
    if (it.points) copy.points = it.points.map(pt => ({ x: pt.x, y: pt.y }));
    return copy;
  });
  page.undoStack.push(snapshot);
  if (page.undoStack.length > 40) page.undoStack.shift();
  page.redoStack = [];
}

function pdfEditorUndo() {
  const page = pdfEdGetActivePage();
  if (!page || page.undoStack.length === 0) {
    pdfEdToast('Nothing to undo on this page.', '#64748b');
    return;
  }
  const currentSnap = page.items.map(it => {
    const copy = Object.assign({}, it);
    if (it.points) copy.points = it.points.map(pt => ({ x: pt.x, y: pt.y }));
    return copy;
  });
  page.redoStack.push(currentSnap);
  page.items = page.undoStack.pop();
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderActivePage();
  pdfEdRefreshActiveThumb();
}

function pdfEditorRedo() {
  const page = pdfEdGetActivePage();
  if (!page || page.redoStack.length === 0) {
    pdfEdToast('Nothing to redo on this page.', '#64748b');
    return;
  }
  const currentSnap = page.items.map(it => {
    const copy = Object.assign({}, it);
    if (it.points) copy.points = it.points.map(pt => ({ x: pt.x, y: pt.y }));
    return copy;
  });
  page.undoStack.push(currentSnap);
  page.items = page.redoStack.pop();
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderActivePage();
  pdfEdRefreshActiveThumb();
}

// =========================================================================
// AUTO FONT DETECTION (REAL PDF FONT DICT + VISUAL BOLD & EXACT SIZE CALIBRATION)
// =========================================================================
function pdfEdResolveRealFontName(pdfPage, rawFontName) {
  let realName = rawFontName || '';
  try {
    if (pdfPage && pdfPage.commonObjs && typeof pdfPage.commonObjs.has === 'function' && pdfPage.commonObjs.has(rawFontName)) {
      const fObj = pdfPage.commonObjs.get(rawFontName);
      if (fObj) {
        realName = [fObj.name, fObj.loadedName, fObj.fallbackName, rawFontName].filter(Boolean).join(' ');
        if (fObj.bold) realName += ' Bold';
        if (fObj.italic) realName += ' Italic';
      }
    } else if (pdfPage && pdfPage.commonObjs && typeof pdfPage.commonObjs.get === 'function') {
      const fObj = pdfPage.commonObjs.get(rawFontName);
      if (fObj && fObj.name) {
        realName = `${fObj.name} ${fObj.loadedName || ''} ${rawFontName}`;
        if (fObj.bold) realName += ' Bold';
        if (fObj.italic) realName += ' Italic';
      }
    }
  } catch (e) {}
  return realName;
}

function pdfEdClassifyFont(str, rawFontName, styleFamily) {
  const hasTamil = /[\u0B80-\u0BFF]/.test(str || '');
  const fn = `${rawFontName || ''} ${styleFamily || ''}`.toLowerCase();
  const bold = /bold|black|heavy|demi|semi|medi|bd\b|b\b|,bold|_bold|-b\b|700|800|900/.test(fn);
  const italic = /italic|oblique|-it\b|slant/.test(fn);

  let fontFamily = "Arial, Helvetica, sans-serif";
  let fontLabel = "Arial / Sans";

  if (hasTamil) {
    if (/tam003|bamini|latha/.test(fn)) {
      fontFamily = "'TAM003', 'Noto Sans Tamil', sans-serif";
      fontLabel = "TAM003 Tamil";
    } else {
      fontFamily = "'Noto Sans Tamil', 'Nirmala UI', sans-serif";
      fontLabel = "Noto Sans Tamil";
    }
  } else if (/courier|mono|consolas|fixed|typewriter/.test(fn)) {
    fontFamily = "'Courier New', Consolas, monospace";
    fontLabel = "Courier (Mono)";
  } else if (/calibri|segoe|verdana|tahoma/.test(fn)) {
    fontFamily = "Calibri, 'Segoe UI', Arial, sans-serif";
    fontLabel = "Calibri / Segoe";
  } else if (/arial|helvetica|sans-serif|sans|tahoma|roboto|inter|open\s*sans|dejavu\s*sans|liberation\s*sans/.test(fn)) {
    fontFamily = "Arial, Helvetica, sans-serif";
    fontLabel = "Arial / Sans";
  } else if (/times|georgia|garamond|cambria|palatino|minion|book|serif/.test(fn)) {
    fontFamily = "'Times New Roman', Georgia, serif";
    fontLabel = "Times New Roman";
  }

  return { fontFamily, fontLabel, bold, italic };
}

function pdfEdRgbToHex(r, g, b) {
  const toHex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// Check if a vertical table border line separates two horizontal spans on baseCanvas
function pdfEdHasVerticalLineBetween(baseCanvas, x1, x2, y, h) {
  try {
    if (x2 <= x1 + 1) return false;
    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    const sx = Math.max(0, Math.floor(x1));
    const ex = Math.min(baseCanvas.width - 1, Math.ceil(x2));
    const sy = Math.max(0, Math.floor(y - h * 0.45));
    const ey = Math.min(baseCanvas.height - 1, Math.ceil(y + h * 1.45));
    const sw = ex - sx + 1;
    const sh = ey - sy + 1;
    if (sw <= 0 || sh < 8) return false;
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    for (let cx = 0; cx < sw; cx++) {
      let darkCount = 0;
      for (let cy = 0; cy < sh; cy++) {
        const o = (cy * sw + cx) * 4;
        const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        if (lum < 150) darkCount++;
      }
      if (darkCount >= sh * 0.78) return true; // Continuous vertical table line detected!
    }
  } catch (e) {}
  return false;
}

// Sample background color, ink color, tight ink vertical bounds, AND visual stroke boldness!
function pdfEdAnalyzeBlockVisuals(baseCanvas, x, y, w, h, textLen) {
  const fallback = { bgColor: '#ffffff', textColor: '#0f172a', visualBold: null, inkTopY: y, inkH: h };
  try {
    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    const sx = Math.max(0, Math.floor(x));
    const sy = Math.max(0, Math.floor(y));
    const sw = Math.min(baseCanvas.width - sx, Math.max(4, Math.ceil(w)));
    const sh = Math.min(baseCanvas.height - sy, Math.max(4, Math.ceil(h)));
    if (sw <= 0 || sh <= 0) return fallback;

    const imgData = ctx.getImageData(sx, sy, sw, sh).data;
    const pixels = [];
    let darkCount = 0;
    let firstInkRow = sh;
    let lastInkRow = -1;

    for (let py = 0; py < sh; py++) {
      let rowDark = 0;
      for (let px = 0; px < sw; px++) {
        const o = (py * sw + px) * 4;
        const r = imgData[o], g = imgData[o + 1], b = imgData[o + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 145) {
          darkCount++;
          rowDark++;
        }
        if ((py * sw + px) % Math.max(1, Math.floor((sw * sh) / 360)) === 0) {
          pixels.push({ r, g, b, lum });
        }
      }
      if (rowDark >= Math.max(2, Math.floor(textLen * 0.35))) {
        if (py < firstInkRow) firstInkRow = py;
        if (py > lastInkRow) lastInkRow = py;
      }
    }

    if (pixels.length < 4) return fallback;
    pixels.sort((a, b) => a.lum - b.lum);

    const bgSlice = pixels.slice(Math.floor(pixels.length * 0.80));
    const bgAvg = bgSlice.reduce((acc, p) => ({ r: acc.r + p.r, g: acc.g + p.g, b: acc.b + p.b }), { r: 0, g: 0, b: 0 });
    const bgR = bgAvg.r / bgSlice.length, bgG = bgAvg.g / bgSlice.length, bgB = bgAvg.b / bgSlice.length;
    const bgColor = (bgR > 240 && bgG > 240 && bgB > 240) ? '#ffffff' : pdfEdRgbToHex(bgR, bgG, bgB);

    const inkSlice = pixels.slice(0, Math.max(2, Math.floor(pixels.length * 0.08)));
    const inkAvg = inkSlice.reduce((acc, p) => ({ r: acc.r + p.r, g: acc.g + p.g, b: acc.b + p.b }), { r: 0, g: 0, b: 0 });
    const iR = inkAvg.r / inkSlice.length, iG = inkAvg.g / inkSlice.length, iB = inkAvg.b / inkSlice.length;
    const textColor = (iR < 60 && iG < 60 && iB < 60) ? '#0f172a' : pdfEdRgbToHex(iR, iG, iB);

    // Measure ink density inside the actual ink height band -> reliably distinguishes Bold vs Regular!
    const activeH = (lastInkRow >= firstInkRow) ? Math.max(4, lastInkRow - firstInkRow + 1) : sh;
    const inkDensity = darkCount / Math.max(1, sw * activeH);
    // Bold text typically has >= 0.255 ink coverage inside its tight cap-height box; regular is ~0.13-0.21
    let visualBold = null;
    if (textLen >= 3 && activeH >= 7) {
      if (inkDensity >= 0.245) visualBold = true;
      else if (inkDensity <= 0.195) visualBold = false;
    }

    return {
      bgColor,
      textColor,
      visualBold,
      inkTopY: (lastInkRow >= firstInkRow) ? (sy + firstInkRow) : y,
      inkH: activeH
    };
  } catch (e) {
    return fallback;
  }
}

// Calibrate exact canvas fontSize so the original text matches the PDF's exact rendered width & cap height!
function pdfEdCalibrateBlockFontSize(ctx, blk) {
  const txt = (blk.text || '').trim();
  if (!txt || txt.length < 2) return blk.fontSize;
  let fs = blk.fontSize;
  ctx.save();
  ctx.font = `${blk.italic ? 'italic ' : ''}${blk.bold ? '700' : '400'} ${fs}px ${blk.fontFamily}`;
  const measuredW = ctx.measureText(txt).width;
  ctx.restore();
  if (measuredW > 4 && blk.w > 4) {
    const ratio = blk.w / measuredW;
    // Smoothly calibrate within safe bounds so width matches the original PDF line tightly
    const clampedRatio = Math.max(0.84, Math.min(1.18, ratio));
    fs = Math.max(8, Math.round(fs * clampedRatio * 10) / 10);
  }
  return fs;
}

async function pdfEdExtractTextBlocks(pdfPage, vp, baseCanvas) {
  try {
    const tc = await pdfPage.getTextContent();
    if (!tc || !Array.isArray(tc.items) || tc.items.length === 0) return [];
    const styles = tc.styles || {};
    const rawSpans = [];

    for (const item of tc.items) {
      const str = (item.str || '');
      if (!str.trim()) continue;
      let tx = item.transform;
      if (window.pdfjsLib && window.pdfjsLib.Util && window.pdfjsLib.Util.transform) {
        tx = window.pdfjsLib.Util.transform(vp.transform, item.transform);
      }
      const rawFontPx = Math.max(8, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 14);
      const fontSize = Math.round(rawFontPx * 10) / 10;
      const x = tx[4];
      const baselineY = tx[5];
      const y = baselineY - rawFontPx * 0.88;
      const w = Math.max(rawFontPx * 0.5, (item.width || 0) * vp.scale);
      const h = Math.max(rawFontPx * 1.12, (item.height || 0) * vp.scale || rawFontPx * 1.12);

      const stObj = styles[item.fontName] || {};
      const realFontName = pdfEdResolveRealFontName(pdfPage, item.fontName);
      const fontMeta = pdfEdClassifyFont(str, realFontName, stObj.fontFamily);
      rawSpans.push({
        text: str,
        x, y, w, h,
        baselineY,
        fontSize,
        fontFamily: fontMeta.fontFamily,
        fontLabel: fontMeta.fontLabel,
        bold: fontMeta.bold,
        italic: fontMeta.italic,
        fontId: item.fontName
      });
    }

    rawSpans.sort((a, b) => {
      if (Math.abs(a.y - b.y) <= Math.min(a.fontSize, b.fontSize) * 0.40) return a.x - b.x;
      return a.y - b.y;
    });

    const blocks = [];
    for (const sp of rawSpans) {
      const prev = blocks.length > 0 ? blocks[blocks.length - 1] : null;
      const gap = prev ? (sp.x - (prev.x + prev.w)) : 9999;
      const sameLine = prev &&
        Math.abs(sp.baselineY - prev.baselineY) <= Math.min(sp.fontSize, prev.fontSize) * 0.35 &&
        Math.abs(sp.fontSize - prev.fontSize) <= 2.5 &&
        prev.fontId === sp.fontId &&
        gap >= -sp.fontSize * 0.35 &&
        gap <= sp.fontSize * 0.78 &&
        !pdfEdHasVerticalLineBetween(baseCanvas, prev.x + prev.w, sp.x, Math.min(prev.y, sp.y), Math.max(prev.h, sp.h));

      if (sameLine) {
        const needSpace = gap > sp.fontSize * 0.16 && !prev.text.endsWith(' ') && !sp.text.startsWith(' ');
        prev.text += (needSpace ? ' ' : '') + sp.text;
        const rightEdge = Math.max(prev.x + prev.w, sp.x + sp.w);
        prev.w = rightEdge - prev.x;
        prev.h = Math.max(prev.h, sp.h);
        if (/[\u0B80-\u0BFF]/.test(sp.text)) {
          prev.fontFamily = sp.fontFamily;
          prev.fontLabel = sp.fontLabel;
        }
      } else {
        blocks.push(Object.assign({}, sp));
      }
    }

    const measCtx = baseCanvas.getContext('2d');
    for (const blk of blocks) {
      blk.text = blk.text.trim();
      const vis = pdfEdAnalyzeBlockVisuals(baseCanvas, blk.x, blk.y, blk.w, blk.h, blk.text.length);
      blk.bgColor = vis.bgColor;
      blk.color = vis.textColor;
      // If PDF font name didn't explicitly flag bold, trust our pixel stroke-thickness detector!
      if (!blk.bold && vis.visualBold === true) {
        blk.bold = true;
      }
      // Calibrate exact visual font size to match original PDF width!
      blk.fontSize = pdfEdCalibrateBlockFontSize(measCtx, blk);
      // Align vertical y cleanly to match original ink top
      if (vis.inkTopY && Math.abs(vis.inkTopY - blk.y) <= blk.fontSize * 0.45) {
        blk.y = Math.max(0, vis.inkTopY - Math.round(blk.fontSize * 0.14));
      }
    }
    return blocks.filter(b => b.text.length > 0);
  } catch (e) {
    console.warn('PDF text extraction notice:', e);
    return [];
  }
}

// =========================================================================
// FILE LOADING: MULTI-PDF MERGE, IMAGE IMPORT & BLANK A4 PAGE
// =========================================================================
async function pdfEditorHandleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = (window.location.protocol === 'file:') ? '' : './DocumentScannerPro/libs/pdf.worker.min.js';
  }

  let addedPages = 0;
  let totalDetectedLines = 0;
  pdfEdToast(`⏳ Loading ${files.length} file(s) & detecting PDF fonts...`, '#0284c7');

  for (const file of files) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(file.name);

    if (pdfEdState.pages.length === 0 && file.name) {
      pdfEdState.fileNameBase = file.name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Edited_Document';
    }

    if (isPdf) {
      if (!window.pdfjsLib) {
        pdfEdToast('⚠️ PDF engine is still loading — please wait 2 seconds and try again.', '#e11d48');
        continue;
      }
      try {
        const ab = await file.arrayBuffer();
        let pdfDoc = null;
        try {
          pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
        } catch (err) {
          if (err && (err.name === 'PasswordException' || String(err.message || '').toLowerCase().includes('password'))) {
            const pwd = window.prompt(`🔒 "${file.name}" is password-protected. Enter PDF Password:`);
            if (!pwd) continue;
            pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab), password: pwd }).promise;
          } else {
            throw err;
          }
        }

        const total = pdfDoc.numPages;
        for (let p = 1; p <= total; p++) {
          const pdfPage = await pdfDoc.getPage(p);
          const baseVp = pdfPage.getViewport({ scale: 1.0 });
          const targetScale = Math.min(2.4, Math.max(1.4, 1240 / Math.max(300, baseVp.width)));
          const vp = pdfPage.getViewport({ scale: targetScale });
          const c = document.createElement('canvas');
          c.width = Math.round(vp.width);
          c.height = Math.round(vp.height);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;

          const textBlocks = await pdfEdExtractTextBlocks(pdfPage, vp, c);
          totalDetectedLines += textBlocks.length;

          pdfEdState.pages.push({
            id: pdfEdNextId(),
            baseCanvas: c,
            width: c.width,
            height: c.height,
            rotation: 0,
            textBlocks,
            items: [],
            undoStack: [],
            redoStack: [],
            thumbUrl: c.toDataURL('image/jpeg', 0.55)
          });
          addedPages++;
        }
      } catch (err) {
        console.error('PDF load error:', err);
        pdfEdToast(`⚠️ Could not open "${file.name}": ${err.message || 'Invalid PDF'}`, '#e11d48');
      }
    } else if (isImg) {
      try {
        const img = await pdfEdLoadImageFromFile(file);
        const maxDim = 1500;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(400, Math.round(img.width * scale));
        c.height = Math.max(400, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);

        pdfEdState.pages.push({
          id: pdfEdNextId(),
          baseCanvas: c,
          width: c.width,
          height: c.height,
          rotation: 0,
          textBlocks: [],
          items: [],
          undoStack: [],
          redoStack: [],
          thumbUrl: c.toDataURL('image/jpeg', 0.55)
        });
        addedPages++;
      } catch (err) {
        pdfEdToast(`⚠️ Could not load image "${file.name}"`, '#e11d48');
      }
    }
  }

  if (addedPages > 0) {
    if (pdfEdState.activeIdx < 0) pdfEdState.activeIdx = 0;
    pdfEdState.selectedItemId = null;
    pdfEditorRenderThumbs();
    if (totalDetectedLines > 0) {
      pdfEditorSetTool('edit_pdf_text');
      pdfEdToast(`🪄 Loaded ${addedPages} page(s) & detected ${totalDetectedLines} editable text lines with Auto Font Match! Click any line to edit!`);
    } else {
      pdfEditorRenderActivePage();
      pdfEdToast(`✅ Loaded ${addedPages} page(s)! (Scanned image PDF — use Whiteout + Add Text or pick a Font)`);
    }
  }
}

function pdfEdLoadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function pdfEditorAddBlankPage() {
  const c = document.createElement('canvas');
  c.width = 1240;
  c.height = 1754;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  pdfEdState.pages.push({
    id: pdfEdNextId(),
    baseCanvas: c,
    width: c.width,
    height: c.height,
    rotation: 0,
    textBlocks: [],
    items: [],
    undoStack: [],
    redoStack: [],
    thumbUrl: c.toDataURL('image/jpeg', 0.5)
  });
  pdfEdState.activeIdx = pdfEdState.pages.length - 1;
  pdfEdState.selectedItemId = null;
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
  pdfEdToast('📄 Inserted Blank A4 Page!');
}

// =========================================================================
// PAGE MANAGEMENT: SELECT, REORDER, ROTATE, DUPLICATE, DELETE
// =========================================================================
function pdfEditorSelectPage(idx) {
  if (idx < 0 || idx >= pdfEdState.pages.length) return;
  pdfEdState.activeIdx = idx;
  pdfEdState.selectedItemId = null;
  pdfEdState.hoverTextBlockIdx = -1;
  pdfEdSyncSelectedUI();
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
}

function pdfEditorMovePage(idx, dir) {
  const target = idx + dir;
  if (target < 0 || target >= pdfEdState.pages.length) return;
  const [moved] = pdfEdState.pages.splice(idx, 1);
  pdfEdState.pages.splice(target, 0, moved);
  if (pdfEdState.activeIdx === idx) pdfEdState.activeIdx = target;
  else if (pdfEdState.activeIdx === target) pdfEdState.activeIdx = idx;
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
}

function pdfEditorDuplicatePage(idx) {
  const src = pdfEdState.pages[idx];
  if (!src) return;
  const c = document.createElement('canvas');
  c.width = src.baseCanvas.width;
  c.height = src.baseCanvas.height;
  c.getContext('2d').drawImage(src.baseCanvas, 0, 0);
  const clonedItems = src.items.map(it => {
    const cp = Object.assign({}, it, { id: pdfEdNextId() });
    if (it.points) cp.points = it.points.map(pt => ({ x: pt.x, y: pt.y }));
    return cp;
  });
  pdfEdState.pages.splice(idx + 1, 0, {
    id: pdfEdNextId(),
    baseCanvas: c,
    width: src.width,
    height: src.height,
    rotation: src.rotation,
    textBlocks: (src.textBlocks || []).map(b => Object.assign({}, b)),
    items: clonedItems,
    undoStack: [],
    redoStack: [],
    thumbUrl: src.thumbUrl
  });
  pdfEdState.activeIdx = idx + 1;
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
  pdfEdToast('📄 Page duplicated!');
}

function pdfEditorDeletePage(idx) {
  if (idx < 0 || idx >= pdfEdState.pages.length) return;
  pdfEdState.pages.splice(idx, 1);
  if (pdfEdState.pages.length === 0) {
    pdfEdState.activeIdx = -1;
  } else if (pdfEdState.activeIdx >= pdfEdState.pages.length) {
    pdfEdState.activeIdx = pdfEdState.pages.length - 1;
  }
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderThumbs();
  pdfEditorRenderActivePage();
  pdfEdToast('🗑️ Page removed.');
}

function pdfEditorRotatePage(idx, degDelta) {
  const page = pdfEdState.pages[idx];
  if (!page) return;
  const src = page.baseCanvas;
  const rot = ((degDelta % 360) + 360) % 360;
  const c = document.createElement('canvas');
  if (rot === 90 || rot === 270) {
    c.width = src.height;
    c.height = src.width;
  } else {
    c.width = src.width;
    c.height = src.height;
  }
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);

  page.baseCanvas = c;
  page.width = c.width;
  page.height = c.height;
  page.textBlocks = []; // Reset text overlay positions after physical rotation
  page.thumbUrl = c.toDataURL('image/jpeg', 0.55);
  pdfEditorRenderThumbs();
  if (idx === pdfEdState.activeIdx) pdfEditorRenderActivePage();
}

function pdfEditorRotateActive(deg) {
  if (pdfEdState.activeIdx < 0) return;
  pdfEditorRotatePage(pdfEdState.activeIdx, deg);
}

function pdfEditorClearPageEdits() {
  const page = pdfEdGetActivePage();
  if (!page || page.items.length === 0) return;
  pdfEdPushUndo(page);
  page.items = [];
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderActivePage();
  pdfEdRefreshActiveThumb();
  pdfEdToast('🧹 Cleared all edits on this page.');
}

function pdfEditorRenderThumbs() {
  const listEl = document.getElementById('pdfEdThumbList');
  const cntEl = document.getElementById('pdfEdPageCount');
  if (cntEl) cntEl.textContent = String(pdfEdState.pages.length);
  if (!listEl) return;

  if (pdfEdState.pages.length === 0) {
    listEl.innerHTML = `
      <div class="pdf-ed-empty-thumbs">
        <div style="font-size:32px; margin-bottom:6px;">📄</div>
        <div style="font-weight:800; color:#334155;">No PDF Loaded Yet</div>
        <div style="font-size:11.5px; color:#64748b; margin-top:4px;">Click <strong>Open / Merge PDF</strong> above or <strong>Blank A4</strong> to start editing.</div>
      </div>`;
    return;
  }

  listEl.innerHTML = pdfEdState.pages.map((p, idx) => `
    <div class="pdf-ed-thumb-item ${idx === pdfEdState.activeIdx ? 'active' : ''}" onclick="pdfEditorSelectPage(${idx})">
      <img src="${p.thumbUrl}" class="pdf-ed-thumb-img" alt="Page ${idx + 1}">
      <div class="pdf-ed-thumb-actions" onclick="event.stopPropagation();">
        <span style="font-size:11.5px; font-weight:900; color:#0f172a;">Page ${idx + 1}</span>
        <div style="display:flex; gap:3px;">
          <button type="button" class="pdf-ed-mini-btn" title="Move Up" onclick="pdfEditorMovePage(${idx}, -1)" ${idx === 0 ? 'disabled style="opacity:0.35;"' : ''}>⬆️</button>
          <button type="button" class="pdf-ed-mini-btn" title="Move Down" onclick="pdfEditorMovePage(${idx}, 1)" ${idx === pdfEdState.pages.length - 1 ? 'disabled style="opacity:0.35;"' : ''}>⬇️</button>
          <button type="button" class="pdf-ed-mini-btn" title="Rotate 90°" onclick="pdfEditorRotatePage(${idx}, 90)">🔄</button>
          <button type="button" class="pdf-ed-mini-btn" title="Duplicate" onclick="pdfEditorDuplicatePage(${idx})">📄</button>
          <button type="button" class="pdf-ed-mini-btn del" title="Delete Page" onclick="pdfEditorDeletePage(${idx})">🗑</button>
        </div>
      </div>
    </div>
  `).join('');
}

function pdfEdRefreshActiveThumb() {
  const page = pdfEdGetActivePage();
  if (!page) return;
  const tmp = pdfEdRenderPageToOffscreenCanvas(page, pdfEdState.activeIdx, false);
  page.thumbUrl = tmp.toDataURL('image/jpeg', 0.45);
  pdfEditorRenderThumbs();
}

// =========================================================================
// TOOLS & PROPERTIES
// =========================================================================
function pdfEditorSetTool(toolName) {
  pdfEdState.tool = toolName;
  pdfEdState.hoverTextBlockIdx = -1;
  document.querySelectorAll('.pdf-ed-tool-btn[data-tool]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-tool') === toolName);
  });
  const hints = {
    select: '🖱️ Click any added item to drag, resize or edit text',
    edit_pdf_text: '🪄 Click any blue-boxed PDF text line to edit in-place with Auto Font Match!',
    text: '🔤 Click anywhere to add English / Tamil text (Auto-Matches nearest PDF font!)',
    whiteout: '⬜ Drag across any text or mistake to cover it cleanly with white',
    pen: '✏️ Drag freely on the page to draw or write',
    highlight: '🖍️ Drag across text to highlight in soft yellow',
    rect: '▭ Drag to draw a clean border rectangle',
    check: '✅ Click anywhere on a form checkbox to stamp ✓',
    date: '📅 Click anywhere to stamp today\'s date'
  };
  const hEl = document.getElementById('pdfEdToolHint');
  if (hEl) hEl.textContent = hints[toolName] || '';

  const canvas = document.getElementById('pdfEdMainCanvas');
  if (canvas) {
    canvas.style.cursor = toolName === 'select' ? 'default' : ((toolName === 'text' || toolName === 'edit_pdf_text') ? 'text' : 'crosshair');
  }
  pdfEditorRenderActivePage();
}

function pdfEditorPickColor(hex) {
  const el = document.getElementById('pdfEdColorPicker');
  if (el) el.value = hex;
  pdfEditorOnPropChange();
}

function pdfEditorGetProps() {
  return {
    color: document.getElementById('pdfEdColorPicker')?.value || '#0f172a',
    fontFamily: document.getElementById('pdfEdFontFamily')?.value || 'auto',
    fontSize: Math.max(8, Math.min(120, Number(document.getElementById('pdfEdFontSize')?.value || 22))),
    bold: Boolean(document.getElementById('pdfEdBoldToggle')?.checked),
    italic: Boolean(document.getElementById('pdfEdItalicToggle')?.checked),
    whiteBg: Boolean(document.getElementById('pdfEdTextBgToggle')?.checked),
    strokeWidth: Math.max(1, Math.min(24, Number(document.getElementById('pdfEdStrokeWidth')?.value || 3)))
  };
}

function pdfEdFindNearestBlockStyle(page, pt) {
  const blocks = (page && page.textBlocks) ? page.textBlocks : [];
  if (!blocks.length) {
    return { fontFamily: "'Noto Sans Tamil', 'Nirmala UI', Arial, sans-serif", fontSize: null, bold: null, italic: null, bgColor: '#ffffff' };
  }
  let best = blocks[0];
  let bestDist = Infinity;
  for (const b of blocks) {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const d = Math.hypot(pt.x - cx, pt.y - cy);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return {
    fontFamily: best.fontFamily,
    fontLabel: best.fontLabel,
    fontSize: best.fontSize,
    bold: best.bold,
    italic: best.italic,
    color: best.color,
    bgColor: best.bgColor || '#ffffff'
  };
}

function pdfEditorOnPropChange() {
  const page = pdfEdGetActivePage();
  if (!page || !pdfEdState.selectedItemId) return;
  const it = page.items.find(x => x.id === pdfEdState.selectedItemId);
  if (!it) return;
  const props = pdfEditorGetProps();
  if (it.type === 'text' || it.type === 'check' || it.type === 'date') {
    it.color = props.color;
    it.fontSize = props.fontSize;
    it.bold = props.bold;
    it.italic = props.italic;
    it.whiteBg = props.whiteBg;
    if (props.fontFamily && props.fontFamily !== 'auto') {
      it.fontFamily = props.fontFamily;
    }
  } else if (it.type === 'rect' || it.type === 'pen') {
    it.color = props.color;
    it.strokeWidth = props.strokeWidth;
  }
  pdfEditorRenderActivePage();
}

function pdfEditorZoom(delta) {
  pdfEdState.zoom = Math.max(0.45, Math.min(2.2, Math.round((pdfEdState.zoom + delta) * 100) / 100));
  const lbl = document.getElementById('pdfEdZoomLbl');
  if (lbl) lbl.textContent = `${Math.round(pdfEdState.zoom * 100)}%`;
  pdfEditorRenderActivePage();
}

function pdfEditorDeselect() {
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderActivePage();
}

function pdfEditorDeleteSelected() {
  const page = pdfEdGetActivePage();
  if (!page || !pdfEdState.selectedItemId) return;
  pdfEdPushUndo(page);
  page.items = page.items.filter(x => x.id !== pdfEdState.selectedItemId);
  pdfEdState.selectedItemId = null;
  pdfEdSyncSelectedUI();
  pdfEditorRenderActivePage();
  pdfEdRefreshActiveThumb();
}

function pdfEditorUpdateSelectedText(val) {
  const page = pdfEdGetActivePage();
  if (!page || !pdfEdState.selectedItemId) return;
  const it = page.items.find(x => x.id === pdfEdState.selectedItemId);
  if (!it || (it.type !== 'text' && it.type !== 'date')) return;
  it.text = val;
  // Auto-switch to Tamil font if user starts typing Tamil characters!
  if (/[\u0B80-\u0BFF]/.test(val) && (!it.fontFamily || !/tamil|tam003/i.test(it.fontFamily))) {
    it.fontFamily = "'Noto Sans Tamil', 'Nirmala UI', sans-serif";
  }
  pdfEditorRenderActivePage();
}

function pdfEdSyncSelectedUI() {
  const page = pdfEdGetActivePage();
  const it = (page && pdfEdState.selectedItemId) ? page.items.find(x => x.id === pdfEdState.selectedItemId) : null;
  const delBtn = document.getElementById('pdfEdDeleteSelectedBtn');
  const txtStrip = document.getElementById('pdfEdTextEditStrip');
  const txtInput = document.getElementById('pdfEdSelectedTextInput');

  if (delBtn) delBtn.style.display = it ? 'inline-flex' : 'none';
  if (it && (it.type === 'text' || it.type === 'date')) {
    if (txtStrip) txtStrip.style.display = 'flex';
    if (txtInput) txtInput.value = it.text || '';
    const cEl = document.getElementById('pdfEdColorPicker');
    const fEl = document.getElementById('pdfEdFontFamily');
    const sEl = document.getElementById('pdfEdFontSize');
    const bEl = document.getElementById('pdfEdBoldToggle');
    const iEl = document.getElementById('pdfEdItalicToggle');
    const wEl = document.getElementById('pdfEdTextBgToggle');
    if (cEl && it.color) cEl.value = it.color;
    if (fEl && it.fontFamily) {
      const optExists = Array.from(fEl.options).some(o => o.value === it.fontFamily);
      fEl.value = optExists ? it.fontFamily : 'auto';
    }
    if (sEl && it.fontSize) sEl.value = it.fontSize;
    if (bEl) bEl.checked = Boolean(it.bold);
    if (iEl) iEl.checked = Boolean(it.italic);
    if (wEl) wEl.checked = Boolean(it.whiteBg);
  } else {
    if (txtStrip) txtStrip.style.display = 'none';
  }
}

// =========================================================================
// RENDER ENGINE (CANVAS & CLEAN EXPORT)
// =========================================================================
function pdfEdBuildCssFont(it) {
  const fs = it.fontSize || 24;
  const weight = it.bold ? '700' : '400';
  const style = it.italic ? 'italic ' : '';
  const fam = (it.fontFamily && it.fontFamily !== 'auto')
    ? it.fontFamily
    : "'Noto Sans Tamil', 'Nirmala UI', Arial, sans-serif";
  return `${style}${weight} ${fs}px ${fam}`;
}

function pdfEdMeasureItemBox(ctx, it) {
  if (it.type === 'whiteout' || it.type === 'rect' || it.type === 'image') {
    const x = Math.min(it.x, it.x + it.w);
    const y = Math.min(it.y, it.y + it.h);
    return { x, y, w: Math.abs(it.w), h: Math.abs(it.h) };
  }
  if (it.type === 'text' || it.type === 'check' || it.type === 'date') {
    const fs = it.fontSize || 24;
    ctx.save();
    ctx.font = pdfEdBuildCssFont(it);
    const txt = it.text || '';
    const textW = ctx.measureText(txt || ' ').width + 10;
    const w = Math.max(it.coverW || 0, Math.max(28, textW));
    const h = Math.max(it.coverH || 0, Math.round(fs * 1.28));
    ctx.restore();
    return { x: it.x, y: it.y, w, h };
  }
  if ((it.type === 'pen' || it.type === 'highlight') && it.points && it.points.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const pt of it.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    const pad = Math.max(8, (it.strokeWidth || 4) + 4);
    return { x: minX - pad, y: minY - pad, w: Math.max(20, maxX - minX + pad * 2), h: Math.max(20, maxY - minY + pad * 2) };
  }
  return { x: it.x || 0, y: it.y || 0, w: 40, h: 40 };
}

function pdfEdDrawItem(ctx, it) {
  ctx.save();
  if (it.type === 'whiteout') {
    const b = pdfEdMeasureItemBox(ctx, it);
    ctx.fillStyle = it.fill || '#ffffff';
    ctx.fillRect(b.x, b.y, b.w, b.h);
  } else if (it.type === 'rect') {
    const b = pdfEdMeasureItemBox(ctx, it);
    ctx.strokeStyle = it.color || '#dc2626';
    ctx.lineWidth = it.strokeWidth || 3;
    ctx.strokeRect(b.x, b.y, b.w, b.h);
  } else if (it.type === 'image' && it.imgObj) {
    const b = pdfEdMeasureItemBox(ctx, it);
    ctx.drawImage(it.imgObj, b.x, b.y, b.w, b.h);
  } else if (it.type === 'text' || it.type === 'check' || it.type === 'date') {
    const fs = it.fontSize || 24;
    const b = pdfEdMeasureItemBox(ctx, it);
    if (it.whiteBg) {
      ctx.fillStyle = it.bgColor || '#ffffff';
      ctx.fillRect(b.x - 1, b.y - 1, b.w + 2, b.h + 1);
    }
    ctx.font = pdfEdBuildCssFont(it);
    ctx.fillStyle = it.color || '#0f172a';
    ctx.textBaseline = 'top';
    ctx.fillText(it.text || '', it.x, it.y + Math.round(fs * 0.08));
  } else if ((it.type === 'pen' || it.type === 'highlight') && it.points && it.points.length > 0) {
    ctx.beginPath();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (it.type === 'highlight') {
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
      ctx.lineWidth = Math.max(18, (it.strokeWidth || 4) * 5);
    } else {
      ctx.strokeStyle = it.color || '#0f172a';
      ctx.lineWidth = it.strokeWidth || 3;
    }
    ctx.moveTo(it.points[0].x, it.points[0].y);
    for (let i = 1; i < it.points.length; i++) {
      ctx.lineTo(it.points[i].x, it.points[i].y);
    }
    if (it.points.length === 1) {
      ctx.lineTo(it.points[0].x + 0.5, it.points[0].y + 0.5);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function pdfEdRenderPageToOffscreenCanvas(page, pageIndex, showInteractiveOverlays) {
  const c = document.createElement('canvas');
  c.width = page.width;
  c.height = page.height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page.baseCanvas, 0, 0);

  // Subtle interactive click targets over detected PDF text blocks ONLY in "Edit PDF Text" mode (never exported!)
  if (showInteractiveOverlays && pdfEdState.tool === 'edit_pdf_text' && Array.isArray(page.textBlocks) && page.textBlocks.length > 0) {
    ctx.save();
    for (let i = 0; i < page.textBlocks.length; i++) {
      const b = page.textBlocks[i];
      const isHover = i === pdfEdState.hoverTextBlockIdx;
      ctx.fillStyle = isHover ? 'rgba(37, 99, 235, 0.16)' : 'rgba(56, 189, 248, 0.06)';
      ctx.strokeStyle = isHover ? '#2563eb' : 'rgba(59, 130, 246, 0.40)';
      ctx.lineWidth = isHover ? 2 : 1;
      ctx.setLineDash(isHover ? [] : [4, 3]);
      ctx.fillRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
      ctx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
    }
    ctx.restore();
  }

  for (const it of page.items) {
    pdfEdDrawItem(ctx, it);
  }
  if (showInteractiveOverlays && pdfEdState.draftItem) {
    pdfEdDrawItem(ctx, pdfEdState.draftItem);
  }

  const addNums = document.getElementById('pdfEdAutoPageNumbers')?.checked;
  if (addNums && pdfEdState.pages.length > 0) {
    ctx.save();
    const nfs = Math.max(16, Math.round(c.width * 0.016));
    ctx.font = `700 ${nfs}px Arial, sans-serif`;
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'center';
    ctx.fillText(`Page ${pageIndex + 1} of ${pdfEdState.pages.length}`, c.width / 2, c.height - Math.round(nfs * 1.1));
    ctx.restore();
  }

  if (showInteractiveOverlays && pdfEdState.selectedItemId) {
    const sel = page.items.find(x => x.id === pdfEdState.selectedItemId);
    if (sel) {
      const b = pdfEdMeasureItemBox(ctx, sel);
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      ctx.setLineDash([]);
      if (sel.type !== 'pen' && sel.type !== 'highlight') {
        ctx.fillStyle = '#2563eb';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(b.x + b.w + 4, b.y + b.h + 4, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  return c;
}

function pdfEditorRenderActivePage() {
  const placeholder = document.getElementById('pdfEdDropPlaceholder');
  const wrap = document.getElementById('pdfEdCanvasWrap');
  const canvas = document.getElementById('pdfEdMainCanvas');
  const page = pdfEdGetActivePage();

  if (!page || !canvas) {
    if (placeholder) placeholder.style.display = 'block';
    if (wrap) wrap.style.display = 'none';
    return;
  }
  if (placeholder) placeholder.style.display = 'none';
  if (wrap) wrap.style.display = 'block';

  const rendered = pdfEdRenderPageToOffscreenCanvas(page, pdfEdState.activeIdx, true);
  canvas.width = rendered.width;
  canvas.height = rendered.height;
  canvas.getContext('2d').drawImage(rendered, 0, 0);

  const stage = document.getElementById('pdfEdDarkStage');
  const maxFitW = stage ? Math.max(320, stage.clientWidth - 60) : 780;
  const baseScale = Math.min(1, maxFitW / page.width);
  const dispW = Math.round(page.width * baseScale * pdfEdState.zoom);
  const dispH = Math.round(page.height * baseScale * pdfEdState.zoom);
  canvas.style.width = `${dispW}px`;
  canvas.style.height = `${dispH}px`;
}

// =========================================================================
// INTERACTIVE POINTER EVENTS (CLICK-TO-EDIT PDF TEXT, DRAG, RESIZE, DRAW)
// =========================================================================
function pdfEdGetCanvasCoords(e) {
  const canvas = document.getElementById('pdfEdMainCanvas');
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * canvas.width,
    y: ((e.clientY - rect.top) / rect.height) * canvas.height
  };
}

function pdfEdHitTextBlock(page, pt) {
  const blocks = (page && page.textBlocks) ? page.textBlocks : [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (pt.x >= b.x - 4 && pt.x <= b.x + b.w + 4 && pt.y >= b.y - 4 && pt.y <= b.y + b.h + 4) {
      return i;
    }
  }
  return -1;
}

function pdfEdHitTest(page, pt) {
  const canvas = document.getElementById('pdfEdMainCanvas');
  const ctx = canvas.getContext('2d');
  if (pdfEdState.selectedItemId) {
    const sel = page.items.find(x => x.id === pdfEdState.selectedItemId);
    if (sel && sel.type !== 'pen' && sel.type !== 'highlight') {
      const b = pdfEdMeasureItemBox(ctx, sel);
      const dx = pt.x - (b.x + b.w + 4);
      const dy = pt.y - (b.y + b.h + 4);
      if (Math.hypot(dx, dy) <= 18) {
        return { item: sel, mode: 'resize' };
      }
    }
  }
  for (let i = page.items.length - 1; i >= 0; i--) {
    const it = page.items[i];
    const b = pdfEdMeasureItemBox(ctx, it);
    if (pt.x >= b.x - 6 && pt.x <= b.x + b.w + 6 && pt.y >= b.y - 6 && pt.y <= b.y + b.h + 6) {
      return { item: it, mode: 'move' };
    }
  }
  return null;
}

function pdfEdOnPointerDown(e) {
  const page = pdfEdGetActivePage();
  if (!page) return;
  const pt = pdfEdGetCanvasCoords(e);
  const props = pdfEditorGetProps();
  const tool = pdfEdState.tool;

  // MAGIC CLICK-TO-EDIT EXISTING PDF TEXT WITH AUTO FONT MATCH!
  if (tool === 'edit_pdf_text') {
    // If clicking an already-edited item on top, select & edit it directly
    const existingHit = pdfEdHitTest(page, pt);
    if (existingHit && existingHit.item.type === 'text') {
      pdfEdState.selectedItemId = existingHit.item.id;
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
      const inp = document.getElementById('pdfEdSelectedTextInput');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    const blkIdx = pdfEdHitTextBlock(page, pt);
    if (blkIdx !== -1) {
      const b = page.textBlocks[blkIdx];
      pdfEdPushUndo(page);
      const newItem = {
        id: pdfEdNextId(),
        type: 'text',
        x: b.x,
        y: b.y,
        text: b.text,
        fontFamily: b.fontFamily,
        fontSize: b.fontSize,
        color: b.color || '#0f172a',
        bold: Boolean(b.bold),
        italic: Boolean(b.italic),
        whiteBg: true,
        bgColor: b.bgColor || '#ffffff',
        coverW: Math.ceil(b.w + 2),
        coverH: Math.ceil(b.h)
      };
      page.items.push(newItem);
      pdfEdState.selectedItemId = newItem.id;
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
      pdfEdRefreshActiveThumb();
      pdfEdToast(`🪄 Matched Font: ${b.fontLabel}${b.bold ? ' Bold' : ''}${b.italic ? ' Italic' : ''} (${b.fontSize}px) — type your new text above!`);
      const inp = document.getElementById('pdfEdSelectedTextInput');
      if (inp) { inp.focus(); inp.select(); }
    } else if (!page.textBlocks || page.textBlocks.length === 0) {
      pdfEdToast('ℹ️ This page is a scanned image (no embedded PDF text). Use ⬜ Whiteout + 🔤 Add Text!', '#0284c7');
    } else {
      pdfEdToast('👆 Click directly inside any dashed blue text box to edit it with auto-matched font.', '#0284c7');
    }
    return;
  }

  if (tool === 'select') {
    const hit = pdfEdHitTest(page, pt);
    if (hit) {
      pdfEdPushUndo(page);
      pdfEdState.selectedItemId = hit.item.id;
      pdfEdState.dragging = true;
      pdfEdState.dragMode = hit.mode;
      pdfEdState.dragStartX = pt.x;
      pdfEdState.dragStartY = pt.y;
      pdfEdState.dragOrigItem = Object.assign({}, hit.item, {
        points: hit.item.points ? hit.item.points.map(p => ({ x: p.x, y: p.y })) : null
      });
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
    } else {
      pdfEdState.selectedItemId = null;
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
    }
    return;
  }

  if (tool === 'text') {
    pdfEdPushUndo(page);
    let chosenFont = props.fontFamily;
    let chosenSize = props.fontSize;
    let chosenBold = props.bold;
    let chosenItalic = props.italic;
    let chosenBg = '#ffffff';
    if (chosenFont === 'auto') {
      const near = pdfEdFindNearestBlockStyle(page, pt);
      chosenFont = near.fontFamily;
      if (near.fontSize) chosenSize = near.fontSize;
      if (near.bold !== null) chosenBold = near.bold;
      if (near.italic !== null) chosenItalic = near.italic;
      if (near.bgColor) chosenBg = near.bgColor;
    }
    const newItem = {
      id: pdfEdNextId(),
      type: 'text',
      x: Math.max(10, pt.x - 10),
      y: Math.max(10, pt.y - chosenSize * 0.5),
      text: 'Type Text Here',
      fontFamily: chosenFont,
      fontSize: chosenSize,
      color: props.color,
      bold: chosenBold,
      italic: chosenItalic,
      whiteBg: props.whiteBg,
      bgColor: chosenBg
    };
    page.items.push(newItem);
    pdfEdState.selectedItemId = newItem.id;
    pdfEditorSetTool('select');
    pdfEdSyncSelectedUI();
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
    const inp = document.getElementById('pdfEdSelectedTextInput');
    if (inp) { inp.focus(); inp.select(); }
    return;
  }

  if (tool === 'check') {
    pdfEdPushUndo(page);
    const fs = Math.max(24, props.fontSize + 6);
    const newItem = {
      id: pdfEdNextId(),
      type: 'check',
      x: pt.x - fs * 0.4,
      y: pt.y - fs * 0.6,
      text: '✓',
      fontFamily: 'Arial, sans-serif',
      fontSize: fs,
      color: props.color,
      bold: true,
      italic: false,
      whiteBg: false
    };
    page.items.push(newItem);
    pdfEdState.selectedItemId = newItem.id;
    pdfEdSyncSelectedUI();
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
    return;
  }

  if (tool === 'date') {
    pdfEdPushUndo(page);
    const d = new Date();
    const dateStr = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const near = props.fontFamily === 'auto' ? pdfEdFindNearestBlockStyle(page, pt) : null;
    const newItem = {
      id: pdfEdNextId(),
      type: 'date',
      x: Math.max(10, pt.x - 10),
      y: Math.max(10, pt.y - props.fontSize * 0.5),
      text: dateStr,
      fontFamily: (near && near.fontFamily) ? near.fontFamily : (props.fontFamily !== 'auto' ? props.fontFamily : 'Arial, sans-serif'),
      fontSize: (near && near.fontSize) ? near.fontSize : props.fontSize,
      color: props.color,
      bold: props.bold,
      italic: props.italic,
      whiteBg: props.whiteBg,
      bgColor: (near && near.bgColor) ? near.bgColor : '#ffffff'
    };
    page.items.push(newItem);
    pdfEdState.selectedItemId = newItem.id;
    pdfEditorSetTool('select');
    pdfEdSyncSelectedUI();
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
    return;
  }

  if (tool === 'whiteout' || tool === 'rect') {
    pdfEdState.dragging = true;
    pdfEdState.dragMode = 'draw_box';
    pdfEdState.dragStartX = pt.x;
    pdfEdState.dragStartY = pt.y;
    pdfEdState.draftItem = {
      id: pdfEdNextId(),
      type: tool,
      x: pt.x,
      y: pt.y,
      w: 4,
      h: 4,
      fill: '#ffffff',
      color: props.color,
      strokeWidth: props.strokeWidth
    };
    pdfEditorRenderActivePage();
    return;
  }

  if (tool === 'pen' || tool === 'highlight') {
    pdfEdState.dragging = true;
    pdfEdState.dragMode = 'draw_pen';
    pdfEdState.draftItem = {
      id: pdfEdNextId(),
      type: tool,
      color: props.color,
      strokeWidth: props.strokeWidth,
      points: [{ x: pt.x, y: pt.y }]
    };
    pdfEditorRenderActivePage();
  }
}

function pdfEdOnPointerMove(e) {
  const page = pdfEdGetActivePage();
  if (!page) return;

  // Hover highlight feedback in Edit PDF Text mode
  if (!pdfEdState.dragging && pdfEdState.tool === 'edit_pdf_text') {
    const canvas = document.getElementById('pdfEdMainCanvas');
    if (canvas && e.target === canvas) {
      const pt = pdfEdGetCanvasCoords(e);
      const hitIdx = pdfEdHitTextBlock(page, pt);
      if (hitIdx !== pdfEdState.hoverTextBlockIdx) {
        pdfEdState.hoverTextBlockIdx = hitIdx;
        pdfEditorRenderActivePage();
      }
    }
    return;
  }

  if (!pdfEdState.dragging) return;
  const pt = pdfEdGetCanvasCoords(e);

  if (pdfEdState.dragMode === 'move' && pdfEdState.selectedItemId && pdfEdState.dragOrigItem) {
    const it = page.items.find(x => x.id === pdfEdState.selectedItemId);
    if (!it) return;
    const dx = pt.x - pdfEdState.dragStartX;
    const dy = pt.y - pdfEdState.dragStartY;
    if (it.points && pdfEdState.dragOrigItem.points) {
      it.points = pdfEdState.dragOrigItem.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
    } else {
      it.x = pdfEdState.dragOrigItem.x + dx;
      it.y = pdfEdState.dragOrigItem.y + dy;
    }
    pdfEditorRenderActivePage();
  } else if (pdfEdState.dragMode === 'resize' && pdfEdState.selectedItemId && pdfEdState.dragOrigItem) {
    const it = page.items.find(x => x.id === pdfEdState.selectedItemId);
    if (!it) return;
    const dx = pt.x - pdfEdState.dragStartX;
    const dy = pt.y - pdfEdState.dragStartY;
    if (it.type === 'text' || it.type === 'check' || it.type === 'date') {
      const origFs = pdfEdState.dragOrigItem.fontSize || 24;
      it.fontSize = Math.max(10, Math.min(140, Math.round(origFs + dy * 0.5)));
      const sEl = document.getElementById('pdfEdFontSize');
      if (sEl) sEl.value = it.fontSize;
    } else if (it.type === 'image') {
      const ratio = (pdfEdState.dragOrigItem.w || 100) / Math.max(10, pdfEdState.dragOrigItem.h || 100);
      const newW = Math.max(24, (pdfEdState.dragOrigItem.w || 100) + dx);
      it.w = newW;
      it.h = newW / ratio;
    } else {
      it.w = Math.max(14, (pdfEdState.dragOrigItem.w || 40) + dx);
      it.h = Math.max(14, (pdfEdState.dragOrigItem.h || 40) + dy);
    }
    pdfEditorRenderActivePage();
  } else if (pdfEdState.dragMode === 'draw_box' && pdfEdState.draftItem) {
    pdfEdState.draftItem.w = pt.x - pdfEdState.dragStartX;
    pdfEdState.draftItem.h = pt.y - pdfEdState.dragStartY;
    pdfEditorRenderActivePage();
  } else if (pdfEdState.dragMode === 'draw_pen' && pdfEdState.draftItem) {
    pdfEdState.draftItem.points.push({ x: pt.x, y: pt.y });
    pdfEditorRenderActivePage();
  }
}

function pdfEdOnPointerUp() {
  if (!pdfEdState.dragging) return;
  const page = pdfEdGetActivePage();
  pdfEdState.dragging = false;

  if (page && pdfEdState.draftItem) {
    const d = pdfEdState.draftItem;
    if (pdfEdState.dragMode === 'draw_box') {
      const w = Math.abs(d.w);
      const h = Math.abs(d.h);
      if (w >= 8 && h >= 8) {
        pdfEdPushUndo(page);
        d.x = Math.min(d.x, d.x + d.w);
        d.y = Math.min(d.y, d.y + d.h);
        d.w = w;
        d.h = h;
        page.items.push(d);
        pdfEdState.selectedItemId = d.id;
        pdfEdSyncSelectedUI();
      }
    } else if (pdfEdState.dragMode === 'draw_pen') {
      pdfEdPushUndo(page);
      page.items.push(d);
    }
    pdfEdState.draftItem = null;
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
  } else if (page && (pdfEdState.dragMode === 'move' || pdfEdState.dragMode === 'resize')) {
    pdfEdRefreshActiveThumb();
  }
  pdfEdState.dragMode = null;
  pdfEdState.dragOrigItem = null;
}

function pdfEdOnDoubleClick(e) {
  const page = pdfEdGetActivePage();
  if (!page) return;
  const pt = pdfEdGetCanvasCoords(e);
  const hit = pdfEdHitTest(page, pt);
  if (hit && (hit.item.type === 'text' || hit.item.type === 'date')) {
    pdfEdState.selectedItemId = hit.item.id;
    pdfEdSyncSelectedUI();
    const inp = document.getElementById('pdfEdSelectedTextInput');
    if (inp) { inp.focus(); inp.select(); }
  }
}

// =========================================================================
// INSERT IMAGE / PHOTO / STAMP & LIVE SIGNATURE PAD
// =========================================================================
async function pdfEditorInsertImageFile(file) {
  if (!file) return;
  const page = pdfEdGetActivePage();
  if (!page) {
    pdfEdToast('⚠️ Please open a PDF or add a Blank A4 page first.', '#f59e0b');
    return;
  }
  try {
    const img = await pdfEdLoadImageFromFile(file);
    pdfEdPushUndo(page);
    const maxW = Math.round(page.width * 0.34);
    const scale = Math.min(1, maxW / Math.max(1, img.width));
    const w = Math.max(60, Math.round(img.width * scale));
    const h = Math.max(40, Math.round(img.height * scale));
    const newItem = {
      id: pdfEdNextId(),
      type: 'image',
      x: Math.round((page.width - w) / 2),
      y: Math.round((page.height - h) / 2),
      w,
      h,
      imgObj: img
    };
    page.items.push(newItem);
    pdfEdState.selectedItemId = newItem.id;
    pdfEditorSetTool('select');
    pdfEdSyncSelectedUI();
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
    pdfEdToast('🖼️ Image inserted — drag to move or pull the blue corner dot to resize!');
  } catch (err) {
    pdfEdToast('⚠️ Could not load selected image.', '#e11d48');
  }
}

function pdfEditorOpenSignModal() {
  if (!pdfEdGetActivePage()) {
    pdfEdToast('⚠️ Please open a PDF or add a Blank A4 page first.', '#f59e0b');
    return;
  }
  pdfEditorClearSignPad();
  const modal = document.getElementById('pdfEdSignModal');
  if (modal) modal.classList.add('open');
}

function pdfEditorSetSignColor(hex) {
  pdfEdState.signColor = hex;
}

function pdfEditorClearSignPad() {
  const c = document.getElementById('pdfEdSignCanvas');
  if (!c) return;
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  pdfEdState.signHasInk = false;
}

function pdfEdSignCoords(e) {
  const c = document.getElementById('pdfEdSignCanvas');
  const r = c.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width) * c.width,
    y: ((e.clientY - r.top) / r.height) * c.height
  };
}

function pdfEdSignDown(e) {
  const c = document.getElementById('pdfEdSignCanvas');
  if (!c) return;
  pdfEdState.signDrawing = true;
  pdfEdState.signHasInk = true;
  const ctx = c.getContext('2d');
  const pt = pdfEdSignCoords(e);
  ctx.strokeStyle = pdfEdState.signColor;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pt.x, pt.y);
}

function pdfEdSignMove(e) {
  if (!pdfEdState.signDrawing) return;
  const c = document.getElementById('pdfEdSignCanvas');
  if (!c) return;
  const ctx = c.getContext('2d');
  const pt = pdfEdSignCoords(e);
  ctx.lineTo(pt.x, pt.y);
  ctx.stroke();
}

function pdfEdSignUp() {
  pdfEdState.signDrawing = false;
}

function pdfEditorInsertDrawnSignature() {
  const page = pdfEdGetActivePage();
  const sCan = document.getElementById('pdfEdSignCanvas');
  if (!page || !sCan || !pdfEdState.signHasInk) {
    pdfEdToast('⚠️ Please draw your signature inside the box first.', '#f59e0b');
    return;
  }
  const dataUrl = sCan.toDataURL('image/png');
  const img = new Image();
  img.onload = () => {
    pdfEdPushUndo(page);
    const w = Math.round(page.width * 0.28);
    const h = Math.round(w * (sCan.height / sCan.width));
    const newItem = {
      id: pdfEdNextId(),
      type: 'image',
      x: Math.round(page.width - w - 60),
      y: Math.round(page.height - h - 90),
      w,
      h,
      imgObj: img
    };
    page.items.push(newItem);
    pdfEdState.selectedItemId = newItem.id;
    pdfEditorSetTool('select');
    pdfEdSyncSelectedUI();
    pdfEditorRenderActivePage();
    pdfEdRefreshActiveThumb();
    if (typeof closeModal === 'function') closeModal('pdfEdSignModal');
    pdfEdToast('✍️ Signature placed! Drag to position or resize.');
  };
  img.src = dataUrl;
}

// =========================================================================
// EXPORT EDITED PDF & DIRECT PRINT (WITH WALLET & DEMO PROTECTION!)
// =========================================================================
function pdfEditorExportPDF() {
  if (pdfEdState.pages.length === 0) {
    pdfEdToast('⚠️ Please upload a PDF or create a page before exporting.', '#f59e0b');
    return;
  }
  if (typeof deductWalletForCurrentApp === 'function') {
    if (!deductWalletForCurrentApp(`Download Edited PDF (${pdfEdState.pages.length} Page${pdfEdState.pages.length > 1 ? 's' : ''})`)) {
      return;
    }
  }
  if (!window.jspdf || !window.jspdf.jsPDF) {
    pdfEdToast('⚠️ PDF generator library is still loading. Try again in 2 seconds.', '#e11d48');
    return;
  }

  try {
    const qualityMode = document.getElementById('pdfEdExportQuality')?.value || 'hd';
    const jpegQ = qualityMode === 'compact' ? 0.72 : 0.92;
    const { jsPDF } = window.jspdf;

    let doc = null;
    for (let i = 0; i < pdfEdState.pages.length; i++) {
      const page = pdfEdState.pages[i];
      const rendered = pdfEdRenderPageToOffscreenCanvas(page, i, false);
      const isLand = rendered.width > rendered.height;
      const pageWmm = isLand ? 297 : 210;
      const pageHmm = Math.round((rendered.height / rendered.width) * pageWmm * 10) / 10;

      if (i === 0) {
        doc = new jsPDF({
          orientation: isLand ? 'landscape' : 'portrait',
          unit: 'mm',
          format: [pageWmm, pageHmm]
        });
      } else {
        doc.addPage([pageWmm, pageHmm], isLand ? 'landscape' : 'portrait');
      }
      const imgData = rendered.toDataURL('image/jpeg', jpegQ);
      doc.addImage(imgData, 'JPEG', 0, 0, pageWmm, pageHmm);
    }

    const blob = doc.output('blob');
    const outName = `${pdfEdState.fileNameBase || 'RAGAI_Edited'}_${pdfEdState.pages.length}P_${Date.now()}.pdf`;
    if (typeof triggerReliableDownload === 'function') {
      triggerReliableDownload(blob, outName);
    }
    pdfEdToast(`✅ Exported Edited PDF (${pdfEdState.pages.length} page${pdfEdState.pages.length > 1 ? 's' : ''})!`);
  } catch (err) {
    console.error('PDF Editor Export error:', err);
    pdfEdToast('⚠️ Error generating PDF: ' + (err.message || err), '#e11d48');
  }
}

function pdfEditorPrintDirect() {
  if (pdfEdState.pages.length === 0) {
    pdfEdToast('⚠️ Please upload a PDF or create a page before printing.', '#f59e0b');
    return;
  }
  if (typeof deductWalletForCurrentApp === 'function') {
    if (!deductWalletForCurrentApp(`Direct Print Edited PDF (${pdfEdState.pages.length} Page${pdfEdState.pages.length > 1 ? 's' : ''})`)) {
      return;
    }
  }
  const urls = [];
  let firstLand = false;
  for (let i = 0; i < pdfEdState.pages.length; i++) {
    const rendered = pdfEdRenderPageToOffscreenCanvas(pdfEdState.pages[i], i, false);
    if (i === 0) firstLand = rendered.width > rendered.height;
    urls.push(rendered.toDataURL('image/jpeg', 0.94));
  }
  if (typeof triggerPortalDirectPrint === 'function') {
    if (firstLand) {
      triggerPortalDirectPrint(urls, 'A4 landscape', 297, 210);
    } else {
      triggerPortalDirectPrint(urls, 'A4 portrait', 210, 297);
    }
  }
}
