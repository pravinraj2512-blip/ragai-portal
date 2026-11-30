/**
 * Pure JavaScript Offline QR Code Generator (Canvas & DataURL)
 * Supports Versions 1-10 (up to ~270 chars) for UPI Links & Smart Card QR Text.
 */
(function (global) {
  // GF(256) math for Reed-Solomon
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initTables() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const msg = new Uint8Array(data.length + ecLen);
    msg.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(data.length);
  }

  // Version capacities for EC Level L (Byte mode): [totalCodewords, ecCodewordsPerBlock, numBlocks1, dataCw1, numBlocks2, dataCw2]
  const VERSION_TABLE = [
    null,
    [26, 7, 1, 19, 0, 0],     // V1
    [44, 10, 1, 34, 0, 0],    // V2
    [70, 15, 1, 55, 0, 0],    // V3
    [100, 20, 1, 80, 0, 0],   // V4
    [134, 26, 1, 108, 0, 0],  // V5
    [172, 18, 2, 68, 0, 0],   // V6
    [196, 20, 2, 78, 0, 0],   // V7
    [242, 24, 2, 97, 0, 0],   // V8
    [292, 30, 2, 116, 0, 0],  // V9
    [346, 18, 2, 68, 2, 69]   // V10
  ];

  const ALIGNMENT_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30],
    [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
  ];

  function encodeUTF8(str) {
    return new TextEncoder().encode(String(str || ''));
  }

  function pickVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const info = VERSION_TABLE[v];
      const totalData = info[2] * info[3] + info[4] * info[5];
      const headerBytes = v <= 9 ? 2 : 3;
      if (byteLen + headerBytes <= totalData) return v;
    }
    return 10;
  }

  function buildDataCodewords(bytes, version) {
    const info = VERSION_TABLE[version];
    const totalData = info[2] * info[3] + info[4] * info[5];
    const maxLen = totalData - (version <= 9 ? 2 : 3);
    const clipped = bytes.length > maxLen ? bytes.slice(0, maxLen) : bytes;

    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    }
    // Byte mode indicator (0100)
    pushBits(0b0100, 4);
    pushBits(clipped.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < clipped.length; i++) pushBits(clipped[i], 8);
    // Terminator
    const capBits = totalData * 8;
    for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const cw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      cw.push(b);
    }
    let padToggle = true;
    while (cw.length < totalData) {
      cw.push(padToggle ? 0xEC : 0x11);
      padToggle = !padToggle;
    }

    // Split into blocks and compute RS EC
    const ecLen = info[1];
    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < info[2]; b++) {
      const slice = cw.slice(offset, offset + info[3]);
      offset += info[3];
      blocks.push(slice);
      ecBlocks.push(Array.from(rsEncode(slice, ecLen)));
    }
    for (let b = 0; b < info[4]; b++) {
      const slice = cw.slice(offset, offset + info[5]);
      offset += info[5];
      blocks.push(slice);
      ecBlocks.push(Array.from(rsEncode(slice, ecLen)));
    }

    const interleaved = [];
    const maxBlockLen = Math.max(info[3], info[5]);
    for (let i = 0; i < maxBlockLen; i++) {
      for (let b = 0; b < blocks.length; b++) {
        if (i < blocks[b].length) interleaved.push(blocks[b][i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (let b = 0; b < ecBlocks.length; b++) {
        interleaved.push(ecBlocks[b][i]);
      }
    }
    return interleaved;
  }

  function createMatrix(text) {
    const bytes = encodeUTF8(text || ' ');
    const version = pickVersion(bytes.length);
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunctionModule(r, c, dark) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        modules[r][c] = dark ? 1 : 0;
        isFunc[r][c] = 1;
      }
    }

    function drawFinder(r0, c0) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) || (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6));
          const inInner = (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          setFunctionModule(r, c, inOuter || inInner);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunctionModule(6, i, i % 2 === 0);
      setFunctionModule(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const align = ALIGNMENT_POS[version];
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        const r0 = align[i], c0 = align[j];
        if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFunctionModule(r0 + dr, c0 + dc, dark);
          }
        }
      }
    }

    // Reserve format info areas
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunctionModule(8, i, false);
        setFunctionModule(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) {
      setFunctionModule(8, size - 1 - i, false);
      setFunctionModule(size - 1 - i, 8, false);
    }
    setFunctionModule(size - 8, 8, true); // Dark module

    // Place data bits
    const codewords = buildDataCodewords(bytes, version);
    const dataBits = [];
    for (let i = 0; i < codewords.length; i++) {
      for (let j = 7; j >= 0; j--) dataBits.push((codewords[i] >>> j) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c]) {
            const dark = bitIdx < dataBits.length ? dataBits[bitIdx++] === 1 : false;
            // Mask 0: (r + c) % 2 === 0
            const masked = ((r + c) % 2 === 0) ? !dark : dark;
            modules[r][c] = masked ? 1 : 0;
          }
        }
      }
      upward = !upward;
    }

    // Format info for EC Level L (01) and Mask 0 (000) -> 0x77c4
    const fmt = 0x77c4;
    function getBit(val, i) { return ((val >>> i) & 1) === 1; }
    for (let i = 0; i <= 5; i++) setFunctionModule(8, i, getBit(fmt, i));
    setFunctionModule(8, 7, getBit(fmt, 6));
    setFunctionModule(8, 8, getBit(fmt, 7));
    setFunctionModule(7, 8, getBit(fmt, 8));
    for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, getBit(fmt, i));

    for (let i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, getBit(fmt, i));
    for (let i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, getBit(fmt, i));

    return modules;
  }

  function renderQRToCanvas(text, canvas, sizePx = 240, marginModules = 2) {
    const matrix = createMatrix(text);
    const n = matrix.length;
    const total = n + marginModules * 2;
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sizePx, sizePx);

    const scale = sizePx / total;
    ctx.fillStyle = '#000000';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c] === 1) {
          const x = Math.floor((c + marginModules) * scale);
          const y = Math.floor((r + marginModules) * scale);
          const w = Math.ceil((c + marginModules + 1) * scale) - x;
          const h = Math.ceil((r + marginModules + 1) * scale) - y;
          ctx.fillRect(x, y, w, h);
        }
      }
    }
    return canvas;
  }

  function makeQRDataURL(text, sizePx = 240, marginModules = 2) {
    const c = document.createElement('canvas');
    renderQRToCanvas(text, c, sizePx, marginModules);
    return c.toDataURL('image/png');
  }

  global.OfflineQR = {
    renderToCanvas: renderQRToCanvas,
    toDataURL: makeQRDataURL
  };
})(window);

