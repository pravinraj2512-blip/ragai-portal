/**
 * A4 Photo Collage & Print Studio - Main Application Logic
 */

(function () {
  'use strict';

  // --- STATE ---
  const state = {
    photos: [], // Array of { id, url, name, rotation: 0, file: File }
    cols: 2,
    rows: 2,
    orientation: 'portrait', // 'portrait' | 'landscape'
    fitMode: 'cover', // 'cover' | 'contain'
    cutLines: 'dashed', // 'dashed' | 'solid' | 'corner' | 'none'
    pageMargin: 10, // mm
    photoGap: 4, // mm
    photoBorder: 0, // mm
    cornerRadius: 0, // mm
    zoomScale: 'fit', // 'fit' | number (e.g. 0.5, 1.0)
  };

  // --- DOM ELEMENTS ---
  const elements = {
    fileInput: document.getElementById('file-input'),
    dropZone: document.getElementById('drop-zone'),
    btnLoadDemo: document.getElementById('btn-load-demo'),
    btnClearPhotos: document.getElementById('btn-clear-photos'),
    btnFillPage: document.getElementById('btn-fill-page'),
    photoCountBadge: document.getElementById('photo-count-badge'),
    photosStripContainer: document.getElementById('photos-strip-container'),
    photosStrip: document.getElementById('photos-strip'),
    gridPresets: document.getElementById('grid-presets'),
    customGridPanel: document.getElementById('custom-grid-panel'),
    customCols: document.getElementById('custom-cols'),
    customRows: document.getElementById('custom-rows'),
    customColsVal: document.getElementById('custom-cols-val'),
    customRowsVal: document.getElementById('custom-rows-val'),
    customTotalVal: document.getElementById('custom-total-val'),
    presetCustomToggle: document.getElementById('preset-custom-toggle'),
    photoExactDimension: document.getElementById('photo-exact-dimension'),
    photoExactDimensionIn: document.getElementById('photo-exact-dimension-in'),
    orientationControl: document.getElementById('orientation-control'),
    fitModeControl: document.getElementById('fit-mode-control'),
    cutLinesSelect: document.getElementById('cut-lines-select'),
    pageMargin: document.getElementById('page-margin'),
    pageMarginVal: document.getElementById('page-margin-val'),
    photoGap: document.getElementById('photo-gap'),
    photoGapVal: document.getElementById('photo-gap-val'),
    photoBorder: document.getElementById('photo-border'),
    photoBorderVal: document.getElementById('photo-border-val'),
    cornerRadius: document.getElementById('corner-radius'),
    cornerRadiusVal: document.getElementById('corner-radius-val'),
    pageCountBadge: document.getElementById('page-count-badge'),
    previewViewport: document.getElementById('preview-viewport'),
    previewContainer: document.getElementById('preview-container'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    btnZoomIn: document.getElementById('btn-zoom-in'),
    btnZoomFit: document.getElementById('btn-zoom-fit'),
    btnZoom100: document.getElementById('btn-zoom-100'),
    zoomLevelText: document.getElementById('zoom-level-text'),
    btnPrintDirect: document.getElementById('btn-print-direct'),
    btnExportPdf: document.getElementById('btn-export-pdf'),
    btnExportImages: document.getElementById('btn-export-images'),
    btnHelpDialog: document.getElementById('btn-help-dialog'),
    helpModal: document.getElementById('help-modal'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    btnCloseModalFooter: document.getElementById('btn-close-modal-footer'),
  };

  // Expose state globally for exporter module
  window.A4CollageState = state;

  // --- INITIALIZATION ---
  function init() {
    setupEventListeners();
    updateDimensionDisplay();
    render();
    applyZoom();

    // Re-adjust zoom on window resize if in 'fit' mode
    window.addEventListener('resize', () => {
      if (state.zoomScale === 'fit') {
        applyZoom();
      }
    });
  }

  // --- EVENT LISTENERS ---
  function setupEventListeners() {
    // File upload
    elements.fileInput.addEventListener('change', handleFileSelect);

    // Drag and Drop
    ['dragenter', 'dragover'].forEach(evtName => {
      elements.dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        elements.dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach(evtName => {
      elements.dropZone.addEventListener(evtName, (e) => {
        e.preventDefault();
        elements.dropZone.classList.remove('drag-over');
      });
    });

    elements.dropZone.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files.length) {
        handleFileList(e.dataTransfer.files);
      }
    });

    // Demo samples
    elements.btnLoadDemo.addEventListener('click', loadDemoPhotos);

    // Clear all
    elements.btnClearPhotos.addEventListener('click', () => {
      if (state.photos.length === 0) return;
      if (confirm('Are you sure you want to remove all photos?')) {
        state.photos = [];
        render();
      }
    });

    // Auto-fill page
    elements.btnFillPage.addEventListener('click', autoFillLastPage);

    // Grid Presets
    elements.gridPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;

      if (btn.id === 'preset-custom-toggle') {
        toggleCustomGrid(true);
        return;
      }

      const cols = parseInt(btn.getAttribute('data-cols'), 10);
      const rows = parseInt(btn.getAttribute('data-rows'), 10);
      if (cols && rows) {
        toggleCustomGrid(false);
        setActivePresetButton(btn);
        state.cols = cols;
        state.rows = rows;
        updateDimensionDisplay();
        render();
      }
    });

    // Custom Grid sliders
    elements.customCols.addEventListener('input', (e) => {
      state.cols = parseInt(e.target.value, 10);
      elements.customColsVal.textContent = state.cols;
      elements.customTotalVal.textContent = state.cols * state.rows;
      updateDimensionDisplay();
      render();
    });

    elements.customRows.addEventListener('input', (e) => {
      state.rows = parseInt(e.target.value, 10);
      elements.customRowsVal.textContent = state.rows;
      elements.customTotalVal.textContent = state.cols * state.rows;
      updateDimensionDisplay();
      render();
    });

    // Orientation toggle
    elements.orientationControl.addEventListener('click', (e) => {
      const btn = e.target.closest('.segment-btn');
      if (!btn) return;
      elements.orientationControl.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.orientation = btn.getAttribute('data-orientation');
      updateDimensionDisplay();
      render();
      if (state.zoomScale === 'fit') applyZoom();
    });

    // Fit Mode toggle
    elements.fitModeControl.addEventListener('click', (e) => {
      const btn = e.target.closest('.segment-btn');
      if (!btn) return;
      elements.fitModeControl.querySelectorAll('.segment-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.fitMode = btn.getAttribute('data-fit');
      render();
    });

    // Cut lines select
    elements.cutLinesSelect.addEventListener('change', (e) => {
      state.cutLines = e.target.value;
      render();
    });

    // Page Margin slider
    elements.pageMargin.addEventListener('input', (e) => {
      state.pageMargin = parseInt(e.target.value, 10);
      elements.pageMarginVal.textContent = `${state.pageMargin} mm`;
      updateDimensionDisplay();
      render();
    });

    // Photo Gap slider
    elements.photoGap.addEventListener('input', (e) => {
      state.photoGap = parseInt(e.target.value, 10);
      elements.photoGapVal.textContent = `${state.photoGap} mm`;
      updateDimensionDisplay();
      render();
    });

    // Photo Border slider
    elements.photoBorder.addEventListener('input', (e) => {
      state.photoBorder = parseInt(e.target.value, 10);
      elements.photoBorderVal.textContent = `${state.photoBorder} mm`;
      render();
    });

    // Corner radius slider
    const cornerInput = document.getElementById('corner-radius');
    const cornerVal = document.getElementById('corner-radius-val');
    if (cornerInput) {
      cornerInput.addEventListener('input', (e) => {
        state.cornerRadius = parseInt(e.target.value, 10);
        if (cornerVal) cornerVal.textContent = `${state.cornerRadius} mm`;
        render();
      });
    }

    // Zoom controls
    elements.btnZoomOut.addEventListener('click', () => adjustZoom(-0.1));
    elements.btnZoomIn.addEventListener('click', () => adjustZoom(0.1));
    elements.btnZoomFit.addEventListener('click', () => {
      state.zoomScale = 'fit';
      applyZoom();
    });
    elements.btnZoom100.addEventListener('click', () => {
      state.zoomScale = 1.0;
      applyZoom();
    });

    // Help modal
    elements.btnHelpDialog.addEventListener('click', () => elements.helpModal.style.display = 'flex');
    elements.btnCloseModal.addEventListener('click', () => elements.helpModal.style.display = 'none');
    elements.btnCloseModalFooter.addEventListener('click', () => elements.helpModal.style.display = 'none');
    elements.helpModal.addEventListener('click', (e) => {
      if (e.target === elements.helpModal) elements.helpModal.style.display = 'none';
    });

    // Print shortcut
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        window.A4Exporter.printDirect();
      }
    });

    // Sidebar Print & Export buttons
    elements.btnPrintDirect.addEventListener('click', () => window.A4Exporter.printDirect());
    elements.btnExportPdf.addEventListener('click', () => window.A4Exporter.exportPDF());
    elements.btnExportImages.addEventListener('click', () => window.A4Exporter.exportImages());
  }

  // --- PHOTO HANDLING ---
  function handleFileSelect(e) {
    if (e.target.files && e.target.files.length) {
      handleFileList(e.target.files);
      e.target.value = ''; // Reset input
    }
  }

  function handleFileList(files) {
    const validFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (validFiles.length === 0) return;

    validFiles.forEach(file => {
      const url = URL.createObjectURL(file);
      state.photos.push({
        id: 'photo_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        name: file.name,
        url: url,
        rotation: 0,
        file: file,
      });
    });

    render();
  }

  // Generate 8 sample demo photos using Canvas
  function loadDemoPhotos() {
    const samplePalettes = [
      { name: 'Golden Sunset', bg: '#f97316', accent: '#fdba74', icon: '🌅' },
      { name: 'Ocean Mist', bg: '#0284c7', accent: '#7dd3fc', icon: '🌊' },
      { name: 'Emerald Forest', bg: '#059669', accent: '#6ee7b7', icon: '🌲' },
      { name: 'Lavender Valley', bg: '#7c3aed', accent: '#c4b5fd', icon: '🪻' },
      { name: 'Crimson Rose', bg: '#e11d48', accent: '#fda4af', icon: '🌺' },
      { name: 'Autumn Woods', bg: '#d97706', accent: '#fde68a', icon: '🍂' },
      { name: 'Midnight Aurora', bg: '#0f766e', accent: '#5eead4', icon: '🌌' },
      { name: 'Cherry Blossom', bg: '#db2777', accent: '#fbcfe8', icon: '🌸' },
    ];

    samplePalettes.forEach(item => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 900;
      const ctx = canvas.getContext('2d');

      // Gradient background
      const grad = ctx.createLinearGradient(0, 0, 1200, 900);
      grad.addColorStop(0, item.bg);
      grad.addColorStop(1, item.accent);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1200, 900);

      // Decorative shapes
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.beginPath();
      ctx.arc(600, 450, 320, 0, Math.PI * 2);
      ctx.fill();

      // Icon & Label
      ctx.font = '140px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.icon, 600, 400);

      ctx.font = 'bold 56px sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 10;
      ctx.fillText(item.name, 600, 580);

      const url = canvas.toDataURL('image/jpeg', 0.92);
      state.photos.push({
        id: 'demo_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        name: item.name + '.jpg',
        url: url,
        rotation: 0,
      });
    });

    render();
  }

  // Auto-fills the remaining empty slots on the last page by repeating uploaded photos
  function autoFillLastPage() {
    if (state.photos.length === 0) return;
    const perPage = state.cols * state.rows;
    const remainder = state.photos.length % perPage;
    if (remainder === 0) return; // Already full!

    const slotsNeeded = perPage - remainder;
    for (let i = 0; i < slotsNeeded; i++) {
      const sourcePhoto = state.photos[i % state.photos.length];
      state.photos.push({
        id: 'dup_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        name: sourcePhoto.name,
        url: sourcePhoto.url,
        rotation: sourcePhoto.rotation,
      });
    }

    render();
  }

  // Duplicate a specific photo
  function duplicatePhoto(photoId) {
    const photo = state.photos.find(p => p.id === photoId);
    if (!photo) return;
    const idx = state.photos.indexOf(photo);
    state.photos.splice(idx + 1, 0, {
      id: 'photo_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      name: photo.name,
      url: photo.url,
      rotation: photo.rotation,
    });
    render();
  }

  // Rotate a photo
  function rotatePhoto(photoId) {
    const photo = state.photos.find(p => p.id === photoId);
    if (!photo) return;
    photo.rotation = (photo.rotation + 90) % 360;
    render();
  }

  // Remove a photo
  function removePhoto(photoId) {
    state.photos = state.photos.filter(p => p.id !== photoId);
    render();
  }

  // --- GRID PRESET SELECTION ---
  function setActivePresetButton(activeBtn) {
    elements.gridPresets.querySelectorAll('.preset-btn').forEach(btn => btn.classList.remove('active'));
    if (activeBtn) activeBtn.classList.add('active');
  }

  function toggleCustomGrid(show) {
    if (show) {
      elements.customGridPanel.style.display = 'block';
      setActivePresetButton(elements.presetCustomToggle);
      state.cols = parseInt(elements.customCols.value, 10);
      state.rows = parseInt(elements.customRows.value, 10);
    } else {
      elements.customGridPanel.style.display = 'none';
    }
  }

  // --- DIMENSION CALCULATIONS ---
  function calculateDimensions() {
    // A4 dimensions in mm
    const a4W = state.orientation === 'portrait' ? 210 : 297;
    const a4H = state.orientation === 'portrait' ? 297 : 210;

    const usableW = a4W - (2 * state.pageMargin);
    const usableH = a4H - (2 * state.pageMargin);

    const totalGapsW = (state.cols - 1) * state.photoGap;
    const totalGapsH = (state.rows - 1) * state.photoGap;

    const cellW = Math.max(0, (usableW - totalGapsW) / state.cols);
    const cellH = Math.max(0, (usableH - totalGapsH) / state.rows);

    return {
      a4W,
      a4H,
      cellW: cellW,
      cellH: cellH,
      cellWInches: cellW / 25.4,
      cellHInches: cellH / 25.4,
    };
  }

  function updateDimensionDisplay() {
    const dim = calculateDimensions();
    elements.photoExactDimension.textContent = `${dim.cellW.toFixed(1)} mm × ${dim.cellH.toFixed(1)} mm`;
    elements.photoExactDimensionIn.textContent = `(${dim.cellWInches.toFixed(2)} in × ${dim.cellHInches.toFixed(2)} in)`;
  }

  // --- RENDER LOGIC ---
  function render() {
    // 1. Update counters
    elements.photoCountBadge.textContent = state.photos.length;

    const perPage = state.cols * state.rows;
    const totalPages = Math.max(1, Math.ceil(state.photos.length / perPage));
    elements.pageCountBadge.textContent = `${totalPages} ${totalPages === 1 ? 'Page' : 'Pages'} (${state.photos.length} Photos)`;

    // 2. Render thumbnail strip in sidebar
    renderThumbnailStrip();

    // 3. Render A4 Pages in main preview
    renderA4Pages(totalPages, perPage);

    // 4. Update body class for print orientation
    if (state.orientation === 'landscape') {
      document.body.classList.add('print-landscape');
    } else {
      document.body.classList.remove('print-landscape');
    }

    // 5. Update zoom scale
    if (state.zoomScale === 'fit') {
      applyZoom();
    }
  }

  function renderThumbnailStrip() {
    if (state.photos.length === 0) {
      elements.photosStripContainer.style.display = 'none';
      elements.photosStrip.innerHTML = '';
      return;
    }

    elements.photosStripContainer.style.display = 'block';
    elements.photosStrip.innerHTML = '';

    state.photos.forEach((photo) => {
      const item = document.createElement('div');
      item.className = 'strip-thumb-item';

      const img = document.createElement('img');
      img.src = photo.url;
      img.style.transform = `rotate(${photo.rotation}deg)`;
      item.appendChild(img);

      const actions = document.createElement('div');
      actions.className = 'strip-thumb-actions';

      // Duplicate button
      const btnDup = document.createElement('button');
      btnDup.className = 'thumb-btn';
      btnDup.title = 'Duplicate photo';
      btnDup.textContent = '+';
      btnDup.onclick = (e) => {
        e.stopPropagation();
        duplicatePhoto(photo.id);
      };
      actions.appendChild(btnDup);

      // Rotate button
      const btnRot = document.createElement('button');
      btnRot.className = 'thumb-btn';
      btnRot.title = 'Rotate 90°';
      btnRot.textContent = '↻';
      btnRot.onclick = (e) => {
        e.stopPropagation();
        rotatePhoto(photo.id);
      };
      actions.appendChild(btnRot);

      // Delete button
      const btnDel = document.createElement('button');
      btnDel.className = 'thumb-btn delete';
      btnDel.title = 'Remove photo';
      btnDel.textContent = '×';
      btnDel.onclick = (e) => {
        e.stopPropagation();
        removePhoto(photo.id);
      };
      actions.appendChild(btnDel);

      item.appendChild(actions);
      elements.photosStrip.appendChild(item);
    });
  }

  function renderA4Pages(totalPages, perPage) {
    elements.previewContainer.innerHTML = '';

    const cutClass = `cut-${state.cutLines}`;
    const fitClass = state.fitMode === 'cover' ? 'photo-fit-cover' : 'photo-fit-contain';

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const pageElem = document.createElement('div');
      pageElem.className = `a4-page ${state.orientation} ${cutClass}`;
      pageElem.dataset.pageIndex = pageIdx + 1;

      const gridElem = document.createElement('div');
      gridElem.className = 'a4-grid';
      gridElem.style.gridTemplateColumns = `repeat(${state.cols}, 1fr)`;
      gridElem.style.gridTemplateRows = `repeat(${state.rows}, 1fr)`;
      gridElem.style.padding = `${state.pageMargin}mm`;
      gridElem.style.gap = `${state.photoGap}mm`;

      const startIdx = pageIdx * perPage;
      const endIdx = startIdx + perPage;

      for (let slotIdx = startIdx; slotIdx < endIdx; slotIdx++) {
        const photo = state.photos[slotIdx];
        const cell = document.createElement('div');
        cell.className = 'photo-cell';

        if (state.photoBorder > 0) {
          cell.style.padding = `${state.photoBorder}mm`;
        }
        if (state.cornerRadius > 0) {
          cell.style.borderRadius = `${state.cornerRadius}mm`;
        }

        if (photo) {
          const wrapper = document.createElement('div');
          wrapper.className = `photo-wrapper ${fitClass}`;
          if (state.cornerRadius > 0) {
            wrapper.style.borderRadius = `${state.cornerRadius}mm`;
          }

          const img = document.createElement('img');
          img.className = 'photo-img';
          img.src = photo.url;
          if (photo.rotation) {
            img.style.transform = `rotate(${photo.rotation}deg)`;
          }
          wrapper.appendChild(img);
          cell.appendChild(wrapper);

          // Interactive cell action buttons (on-screen only)
          const overlay = document.createElement('div');
          overlay.className = 'cell-overlay-actions';

          // Rotate button
          const rotBtn = document.createElement('button');
          rotBtn.className = 'cell-action-btn';
          rotBtn.title = 'Rotate 90°';
          rotBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>';
          rotBtn.onclick = () => rotatePhoto(photo.id);
          overlay.appendChild(rotBtn);

          // Duplicate button
          const dupBtn = document.createElement('button');
          dupBtn.className = 'cell-action-btn';
          dupBtn.title = 'Duplicate photo';
          dupBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
          dupBtn.onclick = () => duplicatePhoto(photo.id);
          overlay.appendChild(dupBtn);

          // Delete button
          const delBtn = document.createElement('button');
          delBtn.className = 'cell-action-btn btn-del';
          delBtn.title = 'Delete photo';
          delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
          delBtn.onclick = () => removePhoto(photo.id);
          overlay.appendChild(delBtn);

          cell.appendChild(overlay);
        } else {
          // Empty slot placeholder
          const empty = document.createElement('div');
          empty.className = 'empty-slot';
          empty.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <circle cx="8.5" cy="8.5" r="1.5"></circle>
              <polyline points="21 15 16 10 5 21"></polyline>
            </svg>
            <span>Photo ${slotIdx + 1}</span>
          `;
          cell.appendChild(empty);
        }

        gridElem.appendChild(cell);
      }

      pageElem.appendChild(gridElem);
      elements.previewContainer.appendChild(pageElem);
    }
  }

  // --- ZOOM CONTROL ---
  function applyZoom() {
    if (state.zoomScale === 'fit') {
      const viewport = elements.previewViewport;
      const vW = viewport.clientWidth - 80;
      const vH = viewport.clientHeight - 80;

      // 1mm = 3.7795px at standard 96 DPI
      const a4WidthPx = (state.orientation === 'portrait' ? 210 : 297) * 3.7795;
      const a4HeightPx = (state.orientation === 'portrait' ? 297 : 210) * 3.7795;

      const scaleX = vW / a4WidthPx;
      const scaleY = vH / a4HeightPx;
      const fitScale = Math.min(scaleX, scaleY, 1.1);

      elements.previewContainer.style.transform = `scale(${fitScale.toFixed(3)})`;
      elements.zoomLevelText.textContent = `${Math.round(fitScale * 100)}%`;
    } else {
      elements.previewContainer.style.transform = `scale(${state.zoomScale.toFixed(2)})`;
      elements.zoomLevelText.textContent = `${Math.round(state.zoomScale * 100)}%`;
    }
  }

  function adjustZoom(delta) {
    let current = typeof state.zoomScale === 'number' ? state.zoomScale : 0.7;
    current = Math.max(0.25, Math.min(2.5, current + delta));
    state.zoomScale = current;
    applyZoom();
  }

  // Run initial setup when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
