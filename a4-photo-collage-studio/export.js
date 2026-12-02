/**
 * A4 Photo Collage & Print Studio - Export & Print Engine
 * Handles exact 1:1 scale direct printing, multi-page PDF generation, and 300 DPI image export.
 */

(function () {
  'use strict';

  const A4Exporter = {
    /**
     * Direct browser printing with 1:1 scale CSS
     */
    printDirect() {
      const state = window.A4CollageState;
      if (!state) return;

      // Update dynamic print page style to match current orientation
      let printStyle = document.getElementById('dynamic-print-style');
      if (!printStyle) {
        printStyle = document.createElement('style');
        printStyle.id = 'dynamic-print-style';
        document.head.appendChild(printStyle);
      }

      printStyle.textContent = `
        @media print {
          @page {
            size: A4 ${state.orientation};
            margin: 0 !important;
          }
        }
      `;

      // Trigger native print dialog
      window.print();
    },

    /**
     * Export as Print-Ready Multi-page PDF using jsPDF
     */
    async exportPDF() {
      const state = window.A4CollageState;
      if (!state || state.photos.length === 0) {
        alert('Please add at least one photo before exporting.');
        return;
      }

      if (!window.jspdf || !window.jspdf.jsPDF) {
        alert('jsPDF library is loading or not available. Please try Direct Print instead.');
        return;
      }

      const btn = document.getElementById('btn-export-pdf');
      const originalText = btn ? btn.innerHTML : '';
      if (btn) {
        btn.innerHTML = '⏳ Generating PDF...';
        btn.disabled = true;
      }

      try {
        const { jsPDF } = window.jspdf;
        const orientation = state.orientation;
        const isPortrait = orientation === 'portrait';
        const pageW = isPortrait ? 210 : 297;
        const pageH = isPortrait ? 297 : 210;

        const doc = new jsPDF({
          orientation: orientation,
          unit: 'mm',
          format: 'a4',
          compress: true,
        });

        const perPage = state.cols * state.rows;
        const totalPages = Math.max(1, Math.ceil(state.photos.length / perPage));

        const usableW = pageW - (2 * state.pageMargin);
        const usableH = pageH - (2 * state.pageMargin);
        const totalGapsW = (state.cols - 1) * state.photoGap;
        const totalGapsH = (state.rows - 1) * state.photoGap;
        const cellW = (usableW - totalGapsW) / state.cols;
        const cellH = (usableH - totalGapsH) / state.rows;

        // 400 DPI Ultra-HD conversion ratio: 1 mm = 15.748 pixels
        const DPI_RATIO = 15.748;

        for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
          if (pageIdx > 0) {
            doc.addPage('a4', orientation);
          }

          const startIdx = pageIdx * perPage;
          const endIdx = startIdx + perPage;

          for (let slotIdx = startIdx; slotIdx < endIdx; slotIdx++) {
            const relIdx = slotIdx - startIdx;
            const col = relIdx % state.cols;
            const row = Math.floor(relIdx / state.cols);

            const cellX = state.pageMargin + col * (cellW + state.photoGap);
            const cellY = state.pageMargin + row * (cellH + state.photoGap);

            const photo = state.photos[slotIdx];

            if (photo) {
              // High-resolution cell offscreen canvas
              const canvasW = Math.round(cellW * DPI_RATIO);
              const canvasH = Math.round(cellH * DPI_RATIO);

              const cellCanvas = document.createElement('canvas');
              cellCanvas.width = canvasW;
              cellCanvas.height = canvasH;
              const ctx = cellCanvas.getContext('2d');
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';

              // Load image into HTMLImageElement
              const imgElem = await loadImage(photo.url);

              // Render image onto offscreen canvas with rotation, fit, borders
              renderPhotoToCanvas(ctx, imgElem, canvasW, canvasH, photo.rotation, state.fitMode, state.photoBorder * DPI_RATIO, state.cornerRadius * DPI_RATIO);

              const imgData = cellCanvas.toDataURL('image/jpeg', 1.0);
              doc.addImage(imgData, 'JPEG', cellX, cellY, cellW, cellH, undefined, 'FAST');
            }

            // Draw cut/trim guides
            drawCutLinesPDF(doc, cellX, cellY, cellW, cellH, state.cutLines);
          }
        }

        doc.save(`A4_Photo_Collage_${state.cols}x${state.rows}.pdf`);
      } catch (err) {
        console.error('PDF generation error:', err);
        alert('Failed to generate PDF: ' + err.message);
      } finally {
        if (btn) {
          btn.innerHTML = originalText;
          btn.disabled = false;
        }
      }
    },

    /**
     * Export High-Resolution 300 DPI Images for each page
     */
    async exportImages() {
      const state = window.A4CollageState;
      if (!state || state.photos.length === 0) {
        alert('Please add at least one photo before exporting.');
        return;
      }

      const btn = document.getElementById('btn-export-images');
      const originalText = btn ? btn.innerHTML : '';
      if (btn) {
        btn.innerHTML = '⏳ Rendering 300 DPI...';
        btn.disabled = true;
      }

      try {
        const isPortrait = state.orientation === 'portrait';
        // 300 DPI: A4 is 2480 x 3508 px
        const pageWpx = isPortrait ? 2480 : 3508;
        const pageHpx = isPortrait ? 3508 : 2480;

        const mmToPx = (mm) => (mm / (isPortrait ? 210 : 297)) * pageWpx;

        const marginPx = mmToPx(state.pageMargin);
        const gapPx = mmToPx(state.photoGap);
        const borderPx = mmToPx(state.photoBorder);
        const radiusPx = mmToPx(state.cornerRadius);

        const usableW = pageWpx - (2 * marginPx);
        const usableH = pageHpx - (2 * marginPx);
        const totalGapsW = (state.cols - 1) * gapPx;
        const totalGapsH = (state.rows - 1) * gapPx;
        const cellW = (usableW - totalGapsW) / state.cols;
        const cellH = (usableH - totalGapsH) / state.rows;

        const perPage = state.cols * state.rows;
        const totalPages = Math.max(1, Math.ceil(state.photos.length / perPage));

        for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
          const pageCanvas = document.createElement('canvas');
          pageCanvas.width = pageWpx;
          pageCanvas.height = pageHpx;
          const ctx = pageCanvas.getContext('2d');

          // White A4 sheet background
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pageWpx, pageHpx);

          const startIdx = pageIdx * perPage;
          const endIdx = startIdx + perPage;

          for (let slotIdx = startIdx; slotIdx < endIdx; slotIdx++) {
            const relIdx = slotIdx - startIdx;
            const col = relIdx % state.cols;
            const row = Math.floor(relIdx / state.cols);

            const cellX = marginPx + col * (cellW + gapPx);
            const cellY = marginPx + row * (cellH + gapPx);

            const photo = state.photos[slotIdx];

            if (photo) {
              const imgElem = await loadImage(photo.url);
              ctx.save();
              ctx.translate(cellX, cellY);

              renderPhotoToCanvas(ctx, imgElem, cellW, cellH, photo.rotation, state.fitMode, borderPx, radiusPx);
              ctx.restore();
            }

            // Draw cut guides on 300 DPI canvas
            drawCutLinesCanvas(ctx, cellX, cellY, cellW, cellH, state.cutLines);
          }

          // Trigger download
          const link = document.createElement('a');
          link.download = `A4_Photo_Collage_Page_${pageIdx + 1}.png`;
          link.href = pageCanvas.toDataURL('image/png');
          link.click();

          // Small delay between downloads if multi-page
          if (pageIdx < totalPages - 1) {
            await new Promise(r => setTimeout(r, 600));
          }
        }
      } catch (err) {
        console.error('Image export error:', err);
        alert('Failed to export images: ' + err.message);
      } finally {
        if (btn) {
          btn.innerHTML = originalText;
          btn.disabled = false;
        }
      }
    },
  };

  // Helper to load image async
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error('Failed to load image'));
      img.src = src;
    });
  }

  // Draw photo to a canvas context with rotation, aspect fill/contain, borders
  function renderPhotoToCanvas(ctx, img, width, height, rotationDeg, fitMode, borderThickness, cornerRadius) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Clipping path for rounded corners
    if (cornerRadius > 0) {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(0, 0, width, height, cornerRadius);
      } else {
        ctx.rect(0, 0, width, height);
      }
      ctx.clip();
    }

    // Inner photo area (if white border enabled)
    const contentX = borderThickness;
    const contentY = borderThickness;
    const contentW = Math.max(1, width - (2 * borderThickness));
    const contentH = Math.max(1, height - (2 * borderThickness));

    // Fill border area white
    if (borderThickness > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(contentX, contentY, contentW, contentH);
    ctx.clip();

    // Center coordinates for rotation
    const centerX = contentX + contentW / 2;
    const centerY = contentY + contentH / 2;

    ctx.translate(centerX, centerY);
    if (rotationDeg) {
      ctx.rotate((rotationDeg * Math.PI) / 180);
    }

    // Dimensions of source image based on rotation
    const isRotated90 = (rotationDeg % 180 !== 0);
    const imgEffectiveW = isRotated90 ? img.height : img.width;
    const imgEffectiveH = isRotated90 ? img.width : img.height;

    let drawW, drawH;

    if (fitMode === 'cover') {
      // Scale to completely cover the cell (uniform cut size)
      const scale = Math.max(contentW / imgEffectiveW, contentH / imgEffectiveH);
      drawW = img.width * scale;
      drawH = img.height * scale;
    } else {
      // Scale to fit entirely inside without cropping
      const scale = Math.min(contentW / imgEffectiveW, contentH / imgEffectiveH);
      drawW = img.width * scale;
      drawH = img.height * scale;
    }

    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    ctx.restore();
  }

  // Draw cut lines on jsPDF doc
  function drawCutLinesPDF(doc, x, y, w, h, style) {
    if (style === 'none') return;

    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.2);

    if (style === 'dashed') {
      doc.setLineDashPattern([2, 2], 0);
      doc.rect(x, y, w, h, 'S');
      doc.setLineDashPattern([], 0); // Reset
    } else if (style === 'solid') {
      doc.setLineDashPattern([], 0);
      doc.rect(x, y, w, h, 'S');
    } else if (style === 'corner') {
      const tick = 3; // 3mm tick marks
      doc.setLineDashPattern([], 0);
      // Top Left
      doc.line(x, y, x + tick, y);
      doc.line(x, y, x, y + tick);
      // Top Right
      doc.line(x + w, y, x + w - tick, y);
      doc.line(x + w, y, x + w, y + tick);
      // Bottom Left
      doc.line(x, y + h, x + tick, y + h);
      doc.line(x, y + h, x, y + h - tick);
      // Bottom Right
      doc.line(x + w, y + h, x + w - tick, y + h);
      doc.line(x + w, y + h, x + w, y + h - tick);
    }
  }

  // Draw cut lines on Canvas 2D
  function drawCutLinesCanvas(ctx, x, y, w, h, style) {
    if (style === 'none') return;

    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;

    if (style === 'dashed') {
      ctx.setLineDash([8, 8]);
      ctx.strokeRect(x, y, w, h);
    } else if (style === 'solid') {
      ctx.setLineDash([]);
      ctx.strokeRect(x, y, w, h);
    } else if (style === 'corner') {
      const tick = 24;
      ctx.setLineDash([]);
      ctx.beginPath();
      // Top Left
      ctx.moveTo(x, y + tick); ctx.lineTo(x, y); ctx.lineTo(x + tick, y);
      // Top Right
      ctx.moveTo(x + w - tick, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + tick);
      // Bottom Left
      ctx.moveTo(x, y + h - tick); ctx.lineTo(x, y + h); ctx.lineTo(x + tick, y + h);
      // Bottom Right
      ctx.moveTo(x + w - tick, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - tick);
      ctx.stroke();
    }

    ctx.restore();
  }

  // Expose globally
  window.A4Exporter = A4Exporter;
})();
