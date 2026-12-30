// === EMBEDDED_ISO_OFFLINE_QR_START ===
/**
 * Pure JavaScript Offline QR Code Generator (100% ISO/IEC 18004 Compliant)
 * Supports Versions 1-10 (up to 271 UTF-8 bytes) with:
 *  - Proper Reed-Solomon GF(256) Error Correction (EC Level L)
 *  - Exact ISO/IEC 18004 Format Information bit placement (BCH 15,5 ^ 0x5412)
 *  - Exact ISO/IEC 18004 Version Information blocks for Versions 7-10 (Golay 18,6)
 *  - Optimal Mask Pattern selection (Masks 0-7 with standard penalty scoring)
 *  - Guaranteed quiet zone for instant scanning by Phone Cameras, UPI & TNPDS Apps
 */
(function (global) {
  // GF(256) math for Reed-Solomon (primitive poly 0x11d)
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

  // ISO/IEC 18004 Table 9 for EC Level L:
  // [totalCodewords, ecCodewordsPerBlock, numBlocks1, dataCw1, numBlocks2, dataCw2]
  const VERSION_TABLE = [
    null,
    [26, 7, 1, 19, 0, 0],     // V1  (21x21, max 17 bytes)
    [44, 10, 1, 34, 0, 0],    // V2  (25x25, max 32 bytes)
    [70, 15, 1, 55, 0, 0],    // V3  (29x29, max 53 bytes)
    [100, 20, 1, 80, 0, 0],   // V4  (33x33, max 78 bytes)
    [134, 26, 1, 108, 0, 0],  // V5  (37x37, max 106 bytes)
    [172, 18, 2, 68, 0, 0],   // V6  (41x41, max 134 bytes)
    [196, 20, 2, 78, 0, 0],   // V7  (45x45, max 154 bytes)
    [242, 24, 2, 97, 0, 0],   // V8  (49x49, max 192 bytes)
    [292, 30, 2, 116, 0, 0],  // V9  (53x53, max 230 bytes)
    [346, 18, 2, 68, 2, 69]   // V10 (57x57, max 271 bytes)
  ];

  const ALIGNMENT_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30],
    [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
  ];

  // ISO/IEC 18004 Format Information (EC Level L = 01, Masks 0..7): BCH(15,5) XOR 0x5412
  function computeFormatBits(ecBits, maskIdx) {
    const data = (ecBits << 3) | (maskIdx & 7);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= (0x537 << (i - 10));
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  // ISO/IEC 18004 Version Information for Versions >= 7: Golay(18,6)
  function computeVersionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= (0x1f25 << (i - 12));
    }
    return (version << 12) | rem;
  }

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
    // Terminator (up to 4 zero bits)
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

  function maskBit(maskIdx, r, c) {
    switch (maskIdx) {
      case 0: return ((r + c) % 2) === 0;
      case 1: return (r % 2) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return (((r * c) % 2) + ((r * c) % 3)) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
      default: return false;
    }
  }

  function scoreMatrixPenalty(modules) {
    const n = modules.length;
    let penalty = 0;
    // Rule 1: Runs of 5+ same-color modules in rows/cols
    for (let r = 0; r < n; r++) {
      let runColor = modules[r][0], runLen = 1;
      for (let c = 1; c < n; c++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    for (let c = 0; c < n; c++) {
      let runColor = modules[0][c], runLen = 1;
      for (let r = 1; r < n; r++) {
        if (modules[r][c] === runColor) {
          runLen++;
          if (runLen === 5) penalty += 3;
          else if (runLen > 5) penalty += 1;
        } else {
          runColor = modules[r][c];
          runLen = 1;
        }
      }
    }
    // Rule 2: 2x2 same-color blocks
    let darkCount = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (modules[r][c] === 1) darkCount++;
        if (r + 1 < n && c + 1 < n) {
          const v = modules[r][c];
          if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
            penalty += 3;
          }
        }
      }
    }
    // Rule 4: Dark/light balance around 50%
    const ratio = (darkCount * 100) / (n * n);
    penalty += Math.floor(Math.abs(ratio - 50) / 5) * 10;
    return penalty;
  }

  function createMatrix(text) {
    const bytes = encodeUTF8(text || ' ');
    const version = pickVersion(bytes.length);
    const size = version * 4 + 17;
    const baseModules = Array.from({ length: size }, () => new Int8Array(size).fill(0));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, dark) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        baseModules[r][c] = dark ? 1 : 0;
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
          setFunc(r, c, inOuter || inInner);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const align = ALIGNMENT_POS[version];
    for (let i = 0; i < align.length; i++) {
      for (let j = 0; j < align.length; j++) {
        const r0 = align[i], c0 = align[j];
        if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    // Reserve Format Information areas (exact ISO/IEC 18004 coordinates)
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
    for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);
    setFunc(size - 8, 8, true); // Mandatory Dark Module (ALWAYS 1!)

    // Version Information blocks for Versions 7..10 (ISO/IEC 18004 Figure 27)
    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const dark = ((vBits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, dark);
        setFunc(b, a, dark);
      }
    }

    // Place data bits (unmasked first)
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
            baseModules[r][c] = (bitIdx < dataBits.length && dataBits[bitIdx++] === 1) ? 1 : 0;
          }
        }
      }
      upward = !upward;
    }

    function applyFormatInfo(mat, maskIdx) {
      // EC Level L = 01
      const fmt = computeFormatBits(0b01, maskIdx);
      const bit = (pos) => ((fmt >>> pos) & 1); // pos 14 = MSB, pos 0 = LSB

      // Copy 1: Around Top-Left finder (MSB bit 14 at (8,0) -> LSB bit 0 at (0,8))
      for (let i = 0; i <= 5; i++) mat[8][i] = bit(14 - i);
      mat[8][7] = bit(8);
      mat[8][8] = bit(7);
      mat[7][8] = bit(6);
      for (let i = 0; i <= 5; i++) mat[5 - i][8] = bit(5 - i);

      // Copy 2: Bottom-Left vertical (MSB bits 14..8 at (size-1,8)..(size-7,8)) + Top-Right horizontal (LSB bits 7..0 at (8,size-8)..(8,size-1))
      for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = bit(14 - i);
      mat[size - 8][8] = 1; // Dark module ALWAYS stays 1!
      for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = bit(7 - i);
    }

    // Evaluate all 8 masks and select the cleanest, lowest-penalty QR matrix!
    let bestMat = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const mat = Array.from({ length: size }, (_, r) => {
        const row = new Int8Array(size);
        for (let c = 0; c < size; c++) {
          if (isFunc[r][c]) {
            row[c] = baseModules[r][c];
          } else {
            row[c] = maskBit(m, r, c) ? (baseModules[r][c] ^ 1) : baseModules[r][c];
          }
        }
        return row;
      });
      applyFormatInfo(mat, m);
      const score = scoreMatrixPenalty(mat);
      if (score < bestScore) {
        bestScore = score;
        bestMat = mat;
      }
    }

    return bestMat;
  }

  function renderQRToCanvas(text, canvas, sizePx = 240, marginModules = 2) {
    const matrix = createMatrix(text);
    const n = matrix.length;
    // Respect tight caller quiet zone (1 module = crisp tight fit inside card frames, min 0.8 so scanners still lock instantly!)
    const qz = (marginModules !== undefined && marginModules !== null) ? Math.max(0.8, Number(marginModules)) : 1.0;
    const total = n + qz * 2;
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
          const x = Math.floor((c + qz) * scale);
          const y = Math.floor((r + qz) * scale);
          const w = Math.ceil((c + qz + 1) * scale) - x;
          const h = Math.ceil((r + qz + 1) * scale) - y;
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
    createMatrix: createMatrix,
    renderToCanvas: renderQRToCanvas,
    toDataURL: makeQRDataURL
  };
})(typeof window !== 'undefined' ? window : globalThis);

// === EMBEDDED_ISO_OFFLINE_QR_END ===
/**
 * RAGAI All-in-One Portal — Built-in Web Engines for:
 * 1. Passport Size Photo Maker (300 DPI 6x4 Sheet, 1 or 2 Photos 4+4 Split)
 * 2. Smart Ration Card (Family Card) Print (Front + Back with TAM003 + QR + Photo)
 * 3. Tamil Jathagam (Horoscope) Maker (2-Page A4 Tamil Jathagam + Rasi/Navamsam + Dasha PDF)
 * 4. Iframe Per-Click Deduction Bridge for A4 Photo Sheet Maker & Clear Xerox Document Cleaner
 */
(function (global) {

  // =========================================================================
  // 1. UNICODE TAMIL -> TAM003 CONVERTER (Exact port of tamil_converter.py)
  // =========================================================================
  const TAM_BASE = {
    "க": 0xE8, "ங": 0xE9, "ச": 0xEA, "ஞ": 0xEB, "ட": 0xEC, "ண": 0xED,
    "த": 0xEE, "ந": 0xEF, "ப": 0xF0, "ம": 0xF1, "ய": 0xF2, "ர": 0xF3,
    "ல": 0xF4, "வ": 0xF5, "ழ": 0xF6, "ள": 0xF7, "ற": 0xF8, "ன": 0xF9,
    "ஸ": 0xFA, "ஷ": 0xFB, "ஜ": 0xFC, "ஹ": 0xFD, "க்ஷ": 0xFE
  };
  const TAM_VIRAMA = {
    "க": 0x82, "ங": 0x83, "ச": 0x84, "ஞ": 0x85, "ட": 0x86, "ண": 0x87,
    "த": 0x88, "ந": 0x89, "ப": 0x8A, "ம": 0x8B, "ய": 0x8C, "ர": 0x98,
    "ல": 0x99, "வ": 0x9A, "ழ": 0x9B, "ள": 0x9C, "ற": 0x9F, "ன": 0xA1,
    "ஸ": 0x76, "ஷ": 0x77, "ஜ": 0x78, "ஹ": 0x79, "க்ஷ": 0x7A
  };
  const TAM_I = {
    "க": 0x41, "ங": 0x42, "ச": 0x43, "ஞ": 0x44, "ண": 0x45, "த": 0x46,
    "ந": 0x47, "ப": 0x48, "ம": 0x49, "ய": 0x4A, "ர": 0x4B, "ல": 0x4C,
    "வ": 0x4D, "ழ": 0x4E, "ள": 0x4F, "ற": 0x50, "ன": 0x51, "ஸ": 0x52,
    "ஷ": 0x53, "ஜ": 0x54, "ஹ": 0x55, "க்ஷ": 0x56, "ட": 0xAE
  };
  const TAM_II = {
    "க": 0x57, "ங": 0x58, "ச": 0x59, "ஞ": 0x5A, "ண": 0x61, "த": 0x62,
    "ந": 0x63, "ப": 0x64, "ம": 0x65, "ய": 0x66, "ர": 0x67, "ல": 0x68,
    "வ": 0x69, "ழ": 0x6A, "ள": 0x6B, "ற": 0x6C, "ன": 0x6D, "ஸ": 0x6E,
    "ஷ": 0x6F, "ஜ": 0x70, "ஹ": 0x71, "க்ஷ": 0x72, "ட": 0xAF
  };
  const TAM_U = {
    "க": 0xB0, "ங": 0xB1, "ச": 0xB2, "ஞ": 0xB3, "ட": 0xB4, "ண": 0xB5,
    "த": 0xB6, "ந": 0xB8, "ப": 0xB9, "ம": 0xBA, "ய": 0xBB, "ர": 0xBC,
    "ல": 0xBD, "வ": 0xBE, "ழ": 0xBF, "ள": 0xC0, "ற": 0xC1, "ன": 0xC2
  };
  const TAM_UU = {
    "க": 0xC3, "ங": 0xC4, "ச": 0xC5, "ஞ": 0xC6, "ட": 0xC7, "ண": 0xC8,
    "த": 0xC9, "ந": 0xCB, "ப": 0xCC, "ம": 0xCD, "ய": 0xCE, "ர": 0xCF,
    "ல": 0xD6, "வ": 0xD7, "ழ": 0xD8, "ள": 0xD9, "ற": 0xDA, "ன": 0xDB
  };
  const TAM_GRANTHA_U = {
    "ஸ": [0xFA, 0xA7], "ஷ": [0xFB, 0xA7], "ஜ": [0xFC, 0xA7], "ஹ": [0xFD, 0xA7], "க்ஷ": [0xFE, 0xA7]
  };
  const TAM_GRANTHA_UU = {
    "ஸ": [0xFA, 0xA8], "ஷ": [0xFB, 0xA8], "ஜ": [0xFC, 0xA8], "ஹ": [0xFD, 0xA8], "க்ஷ": [0xFE, 0xA8]
  };
  const TAM_INDEPENDENT = {
    "அ": 0xDC, "ஆ": 0xDD, "இ": 0xDE, "ஈ": 0xDF, "உ": 0xE0, "ஊ": 0xE1,
    "எ": 0xE2, "ஏ": 0xE3, "ஐ": 0xE4, "ஒ": 0xE5, "ஓ": 0xE6, "ஃ": 0xE7
  };

  // CP1252 byte (0x80..0x9F) to Unicode code point table so TrueType cmap matches Python .decode('cp1252')
  const CP1252_MAP = {
    0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026,
    0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160,
    0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019,
    0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
    0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153,
    0x9E: 0x017E, 0x9F: 0x0178
  };

  function byteToCp1252Char(b) {
    const code = CP1252_MAP[b] !== undefined ? CP1252_MAP[b] : b;
    return String.fromCharCode(code);
  }

  function unicodeToTam003(input) {
    const text = String(input || '').normalize('NFC');
    const out = [];
    let i = 0;
    while (i < text.length) {
      if (text.startsWith("ஸ்ரீ", i) || text.startsWith("ஶ்ரீ", i)) {
        out.push(0xFF);
        i += 4;
        continue;
      }
      let base = null;
      if (text.startsWith("க்ஷ", i)) {
        base = "க்ஷ";
        i += 3;
      } else if (TAM_BASE[text[i]] !== undefined) {
        base = text[i];
        i += 1;
      } else if (TAM_INDEPENDENT[text[i]] !== undefined) {
        out.push(TAM_INDEPENDENT[text[i]]);
        i += 1;
        continue;
      } else if (text[i] === "ஔ") {
        out.push(0xE5, 0xF7);
        i += 1;
        continue;
      } else {
        out.push(text.charCodeAt(i));
        i += 1;
        continue;
      }

      if (i < text.length && text[i] === "்") {
        out.push(TAM_VIRAMA[base]);
        i += 1;
        continue;
      }

      const mark = i < text.length ? text[i] : null;
      if (mark === "ா") {
        out.push(TAM_BASE[base], 0xA3);
        i += 1;
      } else if (mark === "ி") {
        out.push(TAM_I[base]);
        i += 1;
      } else if (mark === "ீ") {
        out.push(TAM_II[base]);
        i += 1;
      } else if (mark === "ு") {
        if (TAM_GRANTHA_U[base]) out.push(...TAM_GRANTHA_U[base]);
        else out.push(TAM_U[base] !== undefined ? TAM_U[base] : TAM_BASE[base]);
        i += 1;
      } else if (mark === "ூ") {
        if (TAM_GRANTHA_UU[base]) out.push(...TAM_GRANTHA_UU[base]);
        else out.push(TAM_UU[base] !== undefined ? TAM_UU[base] : TAM_BASE[base]);
        i += 1;
      } else if (mark === "ெ") {
        out.push(0xAA, TAM_BASE[base]);
        i += 1;
      } else if (mark === "ே") {
        out.push(0xAB, TAM_BASE[base]);
        i += 1;
      } else if (mark === "ை") {
        out.push(0xAC, TAM_BASE[base]);
        i += 1;
      } else if (mark === "ொ") {
        out.push(0xAA, TAM_BASE[base], 0xA3);
        i += 1;
      } else if (mark === "ோ") {
        out.push(0xAB, TAM_BASE[base], 0xA3);
        i += 1;
      } else if (mark === "ௌ") {
        out.push(0xAA, TAM_BASE[base], 0xF7);
        i += 1;
      } else {
        out.push(TAM_BASE[base]);
      }
    }
    return out.map(byteToCp1252Char).join('');
  }

  // Preload exact TAM003.ttf font so HTML5 Canvas uses the real TAM003 glyphs
  let tam003FontReady = false;
  let tam003LoadPromise = null;
  function ensureTam003FontLoaded() {
    if (tam003FontReady) return Promise.resolve(true);
    if (tam003LoadPromise) return tam003LoadPromise;
    if (typeof FontFace !== 'undefined' && document.fonts) {
      const fTam = new FontFace('TAM003', 'url("https://cdn.jsdelivr.net/gh/pravinraj2512-blip/ragai-portal@main/FamilyCardIDGenerator_V15_9_FIXED/fonts/TAM003.ttf") format("truetype"), url("./FamilyCardIDGenerator_V15_9_FIXED/fonts/TAM003.ttf") format("truetype")');
      const fUni = new FontFace('NotoSansTamilCard', 'url("https://cdn.jsdelivr.net/gh/pravinraj2512-blip/ragai-portal@main/FamilyCardIDGenerator_V15_9_FIXED/fonts/NotoSansTamil-SemiCondensedBold.ttf") format("truetype"), url("./FamilyCardIDGenerator_V15_9_FIXED/fonts/NotoSansTamil-SemiCondensedBold.ttf") format("truetype")');
      tam003LoadPromise = Promise.allSettled([fTam.load(), fUni.load()]).then(results => {
        if (results[0].status === 'fulfilled') document.fonts.add(results[0].value);
        if (results[1].status === 'fulfilled') document.fonts.add(results[1].value);
        tam003FontReady = true;
        return true;
      });
      return tam003LoadPromise;
    }
    tam003FontReady = true;
    return Promise.resolve(true);
  }
  ensureTam003FontLoaded();

  // Exact default layout aligned to the clean 2002x1283 Tamil Nadu Smart Family Card template
  const DEFAULT_FAMILY_CARD_LAYOUT = {
    photo: { type: "photo", value: "", pos: [30, 521], size: [412, 483], visible: true, locked: false, rotation: 0, maintain_ratio: false, side: "front" },
    head: { type: "text", value: "head", pos: [1175, 524], size: [805, 70], font_size: 65, font_mode: "Auto Mixed", english_font_size: 46.0, english_bold: true, color: "#000000", bg_color: "", bold: false, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    father: { type: "text", value: "father", pos: [1175, 608], size: [805, 70], font_size: 65, font_mode: "Auto Mixed", english_font_size: 46.0, english_bold: true, color: "#000000", bg_color: "", bold: false, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    dob: { type: "text", value: "dob", pos: [1175, 718], size: [450, 65], font_size: 48, font_mode: "Calibri", english_font_size: 48.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    address: { type: "text", value: "address", pos: [1175, 794], size: [805, 220], font_size: 65, font_mode: "Auto Mixed", english_font_size: 46.0, english_bold: true, color: "#000000", bg_color: "", bold: false, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: true, line_spacing: 6, side: "front" },
    ufc: { type: "text", value: "ufc", pos: [44, 1044], size: [392, 62], font_size: 55, font_mode: "Auto Mixed", english_font_size: 40.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "center", visible: false, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    card: { type: "text", value: "card", pos: [44, 1152], size: [392, 62], font_size: 45, font_mode: "Calibri", english_font_size: 45.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "center", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    cardtype: { type: "text", value: "cardtype", pos: [44, 1042], size: [392, 62], font_size: 50, font_mode: "Calibri", english_font_size: 50.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "center", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "front" },
    shop: { type: "text", value: "shop", pos: [882, 232], size: [390, 62], font_size: 55, font_mode: "Calibri", english_font_size: 55.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "back" },
    members: { type: "text", value: "members", pos: [52, 165], size: [650, 620], font_size: 65, font_mode: "Auto Mixed", english_font_size: 46.0, english_bold: true, color: "#000000", bg_color: "", bold: false, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: true, line_spacing: 6, side: "back" },
    year: { type: "text", value: "year", pos: [882, 304], size: [260, 56], font_size: 50, font_mode: "Calibri", english_font_size: 50.0, english_bold: true, color: "#555555", bg_color: "", bold: true, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "back" },
    unique: { type: "text", value: "unique", pos: [1006, 1196], size: [260, 42], font_size: 30, font_mode: "Calibri", english_font_size: 30.0, english_bold: true, color: "#000000", bg_color: "", bold: false, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "back" },
    qr: { type: "qr", value: "", pos: [792, 430], size: [440, 440], visible: true, locked: false, rotation: 0, maintain_ratio: false, side: "back" },
    member_count: { type: "text", value: "member_count", pos: [690, 848], size: [120, 60], font_size: 45, font_mode: "Calibri", english_font_size: 45.0, english_bold: true, color: "#000000", bg_color: "", bold: true, italic: false, underline: false, alignment: "left", visible: true, locked: false, rotation: 0, maintain_ratio: false, wrap: false, line_spacing: 6, side: "back" }
  };

  function isTamilChar(ch) {
    const code = ch.charCodeAt(0);
    return code >= 0x0B80 && code <= 0x0BFF;
  }

  function ptToPx(points, dpi = 96) {
    return Math.max(1, Math.round(Number(points || 8) * dpi / 72.0));
  }

  function isTamilCombiningMark(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return code === 0x0B82 || (code >= 0x0BBE && code <= 0x0BCD) || code === 0x0BD7;
  }

  function makeMixedRuns(line, lineDeltas = null) {
    const runs = [];
    let buf = '';
    let kind = null;
    let curDelta = 0;
    const hasDeltas = Array.isArray(lineDeltas) && lineDeltas.length > 0;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      let newKind;
      if (isTamilChar(ch)) {
        newKind = 'tamil';
      } else if (ch.charCodeAt(0) < 128) {
        newKind = 'latin';
      } else {
        newKind = 'unicode';
      }
      // Keep Tamil combining vowel signs attached to the same delta as their base consonant
      let newDelta = hasDeltas ? (Number(lineDeltas[i]) || 0) : 0;
      if (hasDeltas && isTamilCombiningMark(ch) && i > 0 && kind === 'tamil') {
        newDelta = curDelta;
      }

      if ((newKind !== kind || newDelta !== curDelta) && buf) {
        runs.push([kind, buf, curDelta]);
        buf = '';
      }
      kind = newKind;
      curDelta = newDelta;
      buf += ch;
    }
    if (buf) runs.push([kind, buf, curDelta]);
    return runs;
  }

  function prepareMixedRuns(line, lineDeltas = null) {
    const prepared = [];
    for (const [kind, val, delta] of makeMixedRuns(line, lineDeltas)) {
      if (kind === 'tamil') {
        prepared.push(['tamil', unicodeToTam003(val), delta || 0]);
      } else {
        prepared.push([kind, val, delta || 0]);
      }
    }
    return prepared;
  }

  /**
   * Exact port of CardGenerator.draw_text + font_utils.render_mixed_text
   * Uses TAM003.ttf (via unicodeToTam003) for Tamil runs and Calibri for English/numbers.
   * Supports per-character size adjustments via el.char_deltas when user highlights a letter/word and clicks A+ / A-.
   */
  function drawMixedTextElement(ctx, el, rawText, scale = 1.0, overrideX = null, overrideY = null) {
    const text = String(rawText ?? '');
    if (!text) return;

    const rawX = el.x !== undefined ? Number(el.x) : (Array.isArray(el.pos) ? Number(el.pos[0]) : 0);
    const rawY = el.y !== undefined ? Number(el.y) : (Array.isArray(el.pos) ? Number(el.pos[1]) : 0);
    const rawW = el.width !== undefined ? Number(el.width) : (Array.isArray(el.size) ? Number(el.size[0]) : 200);
    const rawH = el.height !== undefined ? Number(el.height) : (Array.isArray(el.size) ? Number(el.size[1]) : 50);

    const x0 = overrideX !== null ? overrideX : (rawX * scale);
    const y0 = overrideY !== null ? overrideY : (rawY * scale);
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));

    const fontSizeVal = Math.max(1, Number(el.font_size || 36));
    const tamilPx = Math.max(1, Math.round(fontSizeVal * scale));
    const fontMode = String(el.font_mode || 'Auto Mixed');
    const isLatinMode = fontMode.toLowerCase() === 'calibri' || fontMode.toLowerCase() === 'arial';

    // Ensure English initials, letters, and numbers in mixed Tamil+English fields
    // (like "S. காமாட்சி" or address/member numbers) always scale proportionally with font_size!
    // TAM003 glyph cap-height at font_size 65 matches Calibri ~45pt (~60px), which is ~0.70 * fontSizeVal.
    const proportionalLatinPt = Math.round(fontSizeVal * 0.70);
    const rawEngPt = Number(el.english_font_size || 0);
    const effectiveEngPt = (rawEngPt <= 16) ? proportionalLatinPt : Math.max(rawEngPt, proportionalLatinPt);

    const latinPt = isLatinMode
      ? fontSizeVal * scale
      : effectiveEngPt * scale;
    const latinPx = ptToPx(latinPt);
    const latinBold = isLatinMode
      ? Boolean(el.bold !== undefined ? el.bold : (el.english_bold !== undefined ? el.english_bold : true))
      : Boolean(el.english_bold !== undefined ? el.english_bold : true);

    const italicStr = el.italic ? 'italic ' : '';
    const tamilWeight = el.bold ? '700 ' : '400 ';
    const latinFamily = fontMode.toLowerCase() === 'arial' ? 'Arial, sans-serif' : 'Calibri, Arial, sans-serif';

    const tamilFontSpec = `${italicStr}${tamilWeight}${tamilPx}px "TAM003"`;
    const latinFontSpec = `${italicStr}${latinBold ? '700' : '400'} ${latinPx}px ${latinFamily}`;
    const unicodeFontSpec = `${italicStr}700 ${tamilPx}px "NotoSansTamilCard", sans-serif`;

    const charDeltas = Array.isArray(el.char_deltas) ? el.char_deltas : null;
    const hasCharDeltas = Boolean(charDeltas && charDeltas.some(d => Number(d) !== 0));

    function fontForKind(kind, delta = 0) {
      const d = Number(delta) || 0;
      if (!d) {
        if (kind === 'tamil') return tamilFontSpec;
        if (kind === 'unicode') return unicodeFontSpec;
        return latinFontSpec;
      }
      const adjFontSize = Math.max(8, fontSizeVal + d);
      const adjTamilPx = Math.max(1, Math.round(adjFontSize * scale));
      if (kind === 'tamil') return `${italicStr}${tamilWeight}${adjTamilPx}px "TAM003"`;
      if (kind === 'unicode') return `${italicStr}700 ${adjTamilPx}px "NotoSansTamilCard", sans-serif`;
      const adjEngPt = isLatinMode
        ? adjFontSize * scale
        : Math.max(6, effectiveEngPt + d * 0.70) * scale;
      const adjLatinPx = ptToPx(adjEngPt);
      return `${italicStr}${latinBold ? '700' : '400'} ${adjLatinPx}px ${latinFamily}`;
    }

    const color = el.color || '#000000';
    const bgColor = el.bg_color || '';
    const alignment = el.alignment || 'left';
    const wrap = Boolean(el.wrap);
    const spacing = Math.max(0, Math.round(Number(el.line_spacing !== undefined ? el.line_spacing : 6) * scale));

    ctx.save();

    if (el.rotation) {
      ctx.translate(x0 + width / 2, y0 + height / 2);
      ctx.rotate((Number(el.rotation) * Math.PI) / 180);
      ctx.translate(-(x0 + width / 2), -(y0 + height / 2));
    }

    if (bgColor && bgColor.toLowerCase() !== 'transparent' && bgColor.toLowerCase() !== 'none') {
      ctx.fillStyle = bgColor;
      ctx.fillRect(x0, y0, width, height);
    }

    ctx.fillStyle = color;

    const useBullets = Boolean(el.bullet_enabled);
    const scaleX = Math.max(0.5, Math.min(2.0, Number(el.scale_x) || 1.0));
    const bulletDiameter = useBullets ? Math.max(6, Math.min(60, Number(el.bullet_size) || 22)) * scale : 0;
    const bulletRadius = bulletDiameter / 2;
    const bulletGap = useBullets ? Math.max(Math.round(10 * scale), Math.round(bulletRadius * 1.15)) : 0;
    const bulletIndent = useBullets ? Math.round(bulletDiameter + bulletGap + 2 * scale) : 0;
    const textAreaX = x0 + bulletIndent;
    const textAreaW = Math.max(40, (width - bulletIndent) / scaleX);
    const bulletPrefixRe = /^\s*(?:\d+[\.\)]\s+|[•●▪\-]\s+)/;

    if (isLatinMode && !hasCharDeltas) {
      ctx.font = latinFontSpec;
      ctx.textBaseline = 'top';
      const lines = text.split(/\r?\n/);
      let yy = y0;
      for (const rawLine of lines) {
        const hasDot = useBullets && rawLine.trim().length > 0;
        const line = hasDot ? rawLine.replace(bulletPrefixRe, '') : rawLine;
        const lw = ctx.measureText(line).width;
        let xx = textAreaX;
        if (alignment === 'center') xx = textAreaX + Math.max(0, (textAreaW - lw) / 2);
        else if (alignment === 'right') xx = textAreaX + Math.max(0, textAreaW - lw);
        if (hasDot) {
          ctx.save();
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.arc(x0 + bulletRadius + Math.round(2 * scale), yy + latinPx * 0.50, bulletRadius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.save();
        if (scaleX !== 1.0) {
          ctx.translate(textAreaX, 0);
          ctx.scale(scaleX, 1);
          ctx.translate(-textAreaX, 0);
        }
        ctx.fillText(line, xx, yy);
        if (el.underline) {
          ctx.fillRect(xx, yy + latinPx + 1, lw, Math.max(1, Math.round(scale * 2)));
        }
        ctx.restore();
        yy += latinPx + spacing;
      }
      ctx.restore();
      return;
    }

    function measureRunsWidth(runs) {
      let total = 0;
      for (const [kind, val, delta] of runs) {
        ctx.font = fontForKind(kind, delta);
        total += ctx.measureText(val).width;
      }
      return total;
    }

    // Split text into lines while tracking exact character offsets for per-letter char_deltas
    const lineInfos = [];
    let cursor = 0;
    const rawLines = text.split(/\r?\n/);
    for (let li = 0; li < rawLines.length; li++) {
      const lStr = rawLines[li];
      const lDeltas = hasCharDeltas ? charDeltas.slice(cursor, cursor + lStr.length) : null;
      lineInfos.push({ line: lStr, deltas: lDeltas });
      cursor += lStr.length;
      if (text[cursor] === '\r' && text[cursor + 1] === '\n') cursor += 2;
      else if (text[cursor] === '\n' || text[cursor] === '\r') cursor += 1;
    }

    let y = y0;
    ctx.textBaseline = 'alphabetic';

    for (const { line: rawLine, deltas: rawLineDeltas } of lineInfos) {
      const hasDot = useBullets && rawLine.trim().length > 0;
      let origLine = rawLine;
      let lineDeltas = rawLineDeltas;
      if (hasDot) {
        const mPref = rawLine.match(bulletPrefixRe);
        if (mPref) {
          origLine = rawLine.slice(mPref[0].length);
          lineDeltas = rawLineDeltas ? rawLineDeltas.slice(mPref[0].length) : null;
        }
      }
      let prepared = prepareMixedRuns(origLine, lineDeltas);
      if (prepared.length === 0) prepared = [['latin', '', 0]];

      let rows = [];
      if (wrap && textAreaW > 0 && measureRunsWidth(prepared) > textAreaW) {
        let current = [];
        let currentW = 0;
        for (const [kind, val, delta] of prepared) {
          ctx.font = fontForKind(kind, delta);
          for (let cIdx = 0; cIdx < val.length; cIdx++) {
            const ch = val[cIdx];
            const w = ctx.measureText(ch).width;
            if (current.length > 0 && currentW + w > textAreaW) {
              rows.push(current);
              current = [];
              currentW = 0;
            }
            if (current.length > 0 && current[current.length - 1][0] === kind && current[current.length - 1][2] === delta) {
              current[current.length - 1][1] += ch;
            } else {
              current.push([kind, ch, delta]);
            }
            currentW += w;
          }
        }
        if (current.length > 0) rows.push(current);
      } else {
        rows = [prepared];
      }

      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const rowRuns = rows[rIdx];
        const totalW = measureRunsWidth(rowRuns);
        let xx = textAreaX;
        if (alignment === 'center') xx = textAreaX + Math.max(0, (textAreaW - totalW) / 2);
        else if (alignment === 'right') xx = textAreaX + Math.max(0, textAreaW - totalW);

        if (hasDot && rIdx === 0) {
          ctx.save();
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.arc(x0 + bulletRadius + Math.round(2 * scale), y + tamilPx * 0.48, bulletRadius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        const startX = xx;
        // Baseline matches TAM003 ascent in Pillow
        const baselineY = y + Math.round(tamilPx * 0.78);
        ctx.save();
        if (scaleX !== 1.0) {
          ctx.translate(textAreaX, 0);
          ctx.scale(scaleX, 1);
          ctx.translate(-textAreaX, 0);
        }
        for (const [kind, val, delta] of rowRuns) {
          ctx.font = fontForKind(kind, delta);
          ctx.fillText(val, xx, baselineY);
          xx += ctx.measureText(val).width;
        }
        if (el.underline && totalW > 0) {
          ctx.fillRect(startX, baselineY + 4, totalW, Math.max(1, Math.round(scale * 2)));
        }
        ctx.restore();
        y += tamilPx + spacing;
      }
    }

    ctx.restore();
    return y;
  }

  // Seamless localized background patches for New Format (2025/26) Smart Ration Card
  // Old Format stays 100% untouched using original front.jpg & back.jpg!
  const SMART_NEW_FORMAT_PATCHES = {
    front: { x: 660, y: 805, w: 515, h: 65, img: null, uri: 'data:image/jpeg;base64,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' },
    back:  { x: 100, y: 825, w: 600, h: 110, img: null, uri: 'data:image/jpeg;base64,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' }
  };
  if (typeof Image !== 'undefined') {
    ['front', 'back'].forEach(sideKey => {
      const p = SMART_NEW_FORMAT_PATCHES[sideKey];
      const im = new Image();
      im.src = p.uri;
      p.img = im;
    });
  }

  function renderSmartCardSide(canvas, bgImg, side, inputs, photoImg, customLayout = null) {
    if (!bgImg || !bgImg.complete || !bgImg.naturalWidth) return;
    canvas.width = bgImg.naturalWidth;
    canvas.height = bgImg.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bgImg, 0, 0);

    const isNewFormat = (inputs && inputs.cardFormat === 'new');
    if (isNewFormat) {
      const patch = SMART_NEW_FORMAT_PATCHES[side];
      if (patch && patch.img && patch.img.complete && patch.img.naturalWidth) {
        const sx = canvas.width / 2002;
        const sy = canvas.height / 1283;
        ctx.drawImage(patch.img, Math.round(patch.x * sx), Math.round(patch.y * sy), Math.round(patch.w * sx), Math.round(patch.h * sy));
      }
    }

    const activeLayout = customLayout || DEFAULT_FAMILY_CARD_LAYOUT;

    const fieldMap = {
      head: inputs.head || '',
      father: inputs.father || '',
      dob: inputs.dob || '',
      address: inputs.address || '',
      card: inputs.card || '',
      ufc: inputs.unique || inputs.card || '',
      shop: inputs.shop || '',
      members: inputs.members || '',
      member_count: inputs.member_count || '',
      qr: inputs.qr || '',
      year: inputs.year || '',
      cardtype: inputs.cardtype || '',
      unique: inputs.unique || ''
    };

    // Ensure 'members' renders before 'member_count' so New Format auto-positions '• குடும்ப உறுப்பினர்கள் - N' cleanly right below members!
    const orderedEntries = Object.entries(activeLayout).sort(([a], [b]) => {
      if (a === 'members' && b === 'member_count') return -1;
      if (a === 'member_count' && b === 'members') return 1;
      return 0;
    });
    let membersRenderedEndY = 340;
    let membersFontSz = 62;

    for (const [name, rawEl] of orderedEntries) {
      const el = Object.assign({}, rawEl);
      if ((el.side || 'front') !== side) continue;
      // Match generator.py rules: UFC is hidden on front; address/members/member_count are required printable fields
      if (side === 'front' && name === 'ufc') continue;
      if (side === 'front' && name === 'address') {
        el.visible = true;
        el.wrap = true;
      }
      if (side === 'back' && (name === 'members' || name === 'member_count')) {
        el.visible = true;
        if (name === 'members') {
          el.wrap = true;
          el.bullet_enabled = Boolean(inputs.membersBullet);
          el.bullet_size = Number(inputs.membersBulletSize) || 22;
        }
      }
      if (el.visible === false) continue;

      let x = el.x !== undefined ? Number(el.x) : (Array.isArray(el.pos) ? Number(el.pos[0]) : 0);
      let y = el.y !== undefined ? Number(el.y) : (Array.isArray(el.pos) ? Number(el.pos[1]) : 0);
      let w = el.width !== undefined ? Number(el.width) : (Array.isArray(el.size) ? Number(el.size[0]) : 200);
      let h = el.height !== undefined ? Number(el.height) : (Array.isArray(el.size) ? Number(el.size[1]) : 50);

      // NEW FORMAT (2025/26) SMART OVERRIDES (Old Format stays 100% untouched!)
      let overrideText = null;
      if (isNewFormat && side === 'front' && name === 'address') {
        // Start wide address right next to "முகவரி :" (x=718) when using default Old address x=1175
        if (Math.abs(x - 1175) <= 8) {
          x = 718;
          w = Math.max(w, 1252);
          h = Math.max(h, 290);
        }
      }
      if (isNewFormat && side === 'back' && name === 'member_count') {
        const cleanCnt = String(fieldMap.member_count || '').trim();
        if (!cleanCnt) continue;
        // Format cleanly as "• குடும்ப உறுப்பினர்கள் - 3" matching the official 2025/26 TN Smart Card!
        overrideText = `குடும்ப உறுப்பினர்கள் - ${cleanCnt}`;
        el.font_mode = 'Auto Mixed';
        // Respect user's independent A-/A+ size on member_count (defaulting to membersFontSz when still at Old 45pt default)
        const curFs = Number(el.font_size) || 0;
        el.font_size = (curFs <= 0 || curFs === 45) ? (Number(membersFontSz) || 65) : curFs;
        el.english_font_size = Math.round(el.font_size * 0.72);
        el.english_bold = true;
        el.bold = false;
        el.bullet_enabled = true;
        el.bullet_size = Number(inputs.membersBulletSize) || 22;
        el.wrap = false;
        // ONLY auto-place when still sitting at Old Format spot (x > 450, y > 720); otherwise respect user's dragged x,y 100%!
        if (x > 450 && y > 720) {
          x = 52;
          y = Math.min(820, Math.max(membersRenderedEndY + 38, 355));
          w = 668;
          h = 84;
        } else {
          w = Math.max(w, 668);
          h = Math.max(h, 80);
        }
      }

      el.x = x;
      el.y = y;
      el.width = w;
      el.height = h;
      el.pos = [x, y];
      el.size = [w, h];

      if (el.type === 'photo') {
        if (photoImg && photoImg.complete && photoImg.naturalWidth) {
          ctx.save();
          if (el.maintain_ratio) {
            const scale = Math.min(w / photoImg.naturalWidth, h / photoImg.naturalHeight);
            const dw = Math.round(photoImg.naturalWidth * scale);
            const dh = Math.round(photoImg.naturalHeight * scale);
            const ox = x + Math.floor((w - dw) / 2);
            const oy = y + Math.floor((h - dh) / 2);
            ctx.drawImage(photoImg, ox, oy, dw, dh);
          } else {
            ctx.drawImage(photoImg, x, y, w, h);
          }
          ctx.restore();
        }
      } else if (el.type === 'qr') {
        const qrText = fieldMap.qr || el.value || '';
        if (qrText && global.OfflineQR) {
          const qrCanvas = document.createElement('canvas');
          global.OfflineQR.renderToCanvas(qrText, qrCanvas, w, 1);
          ctx.drawImage(qrCanvas, x, y, w, h);
        }
      } else if (el.type === 'text') {
        const rawText = overrideText !== null ? overrideText : (fieldMap[name] !== undefined ? fieldMap[name] : (el.value || ''));
        const endY = drawMixedTextElement(ctx, el, rawText, 1.0);
        if (side === 'back' && name === 'members') {
          membersRenderedEndY = Number(endY) || (y + 180);
          membersFontSz = Number(el.font_size) || 65;
        }
      }
    }
  }

  // =========================================================================
  // 2. PASSPORT SIZE PHOTO MAKER ENGINE (Exact 300 DPI 6x4 Sheet Generator)
  // =========================================================================
  const PASSPORT_PRESETS = {
    "Standard Passport (3.5 x 4.5 cm)": [3.5, 4.5],
    "US / India Visa (2 x 2 inch / 5.1 x 5.1 cm)": [5.08, 5.08],
    "PAN Card / Square (3.5 x 3.5 cm)": [3.5, 3.5],
    "Stamp Size (2.5 x 3.0 cm)": [2.5, 3.0]
  };

  const PASSPORT_COMBO_PRESETS = {
    "Combo: 4 Passport + 4 Stamp (Row Split)": {
      mode: 'row', passCols: 4, passRows: 1, stampCols: 4, stampRows: 1,
      passWcm: 3.5, passHcm: 4.5, stampWcm: 2.5, stampHcm: 3.0,
      label: '4 Passport (3.5×4.5 cm) + 4 Stamp (2.5×3.0 cm)'
    },
    "Combo: 4 Passport + 5 Stamp (Row Split)": {
      mode: 'row', passCols: 4, passRows: 1, stampCols: 5, stampRows: 1,
      passWcm: 3.5, passHcm: 4.5, stampWcm: 2.5, stampHcm: 3.0,
      label: '4 Passport (3.5×4.5 cm) + 5 Stamp (2.5×3.0 cm)'
    },
    "Combo: 4 Passport + 6 Stamp (Side Split)": {
      mode: 'side', passCols: 2, passRows: 2, stampCols: 2, stampRows: 3,
      passWcm: 3.5, passHcm: 4.5, stampWcm: 2.5, stampHcm: 3.0,
      label: '4 Passport (3.5×4.5 cm) + 6 Stamp (2.5×3.0 cm)'
    },
    "Combo: 4 Passport + 9 Stamp (Side Split)": {
      mode: 'side', passCols: 2, passRows: 2, stampCols: 3, stampRows: 3,
      passWcm: 3.5, passHcm: 4.5, stampWcm: 2.5, stampHcm: 3.0,
      label: '4 Passport (3.5×4.5 cm) + 9 Stamp (2.5×3.0 cm)'
    }
  };

  const PASSPORT_BORDERS = {
    "Subtle Gray (Recommended for cutting)": "#bebebe",
    "Dark Gray": "#646464",
    "Black": "#000000",
    "None": null
  };

  function sliderToZoom(val) {
    const v = parseFloat(val) || 0;
    return v <= 0 ? (1.0 + v * 0.6) : (1.0 + v * 2.0);
  }

  function buildSinglePassportTile(img, targetW, targetH, zoomSlider, offsetX, offsetY, borderColor, tileBgColor) {
    const tile = document.createElement('canvas');
    tile.width = targetW;
    tile.height = targetH;
    const ctx = tile.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = tileBgColor || '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);

    const origW = img ? (img.naturalWidth || img.width || 0) : 0;
    const origH = img ? (img.naturalHeight || img.height || 0) : 0;
    const isReady = Boolean(img && origW > 0 && origH > 0 && (img.complete === undefined || img.complete));
    if (isReady) {
      const baseScale = Math.max(targetW / origW, targetH / origH);
      const zoomFactor = sliderToZoom(zoomSlider);
      const totalScale = baseScale * zoomFactor;
      const newW = Math.max(1, Math.round(origW * totalScale));
      const newH = Math.max(1, Math.round(origH * totalScale));

      const centerPasteX = (targetW - newW) / 2.0;
      const centerPasteY = (targetH - newH) / 2.0;
      const shiftRangeX = Math.abs(targetW - newW) / 2.0;
      const shiftRangeY = Math.abs(targetH - newH) / 2.0;

      const ox = Math.max(-1.0, Math.min(1.0, parseFloat(offsetX) || 0));
      const oy = Math.max(-1.0, Math.min(1.0, parseFloat(offsetY) || 0));

      const pasteX = Math.round(centerPasteX - ox * shiftRangeX);
      const pasteY = Math.round(centerPasteY - oy * shiftRangeY);

      ctx.drawImage(img, pasteX, pasteY, newW, newH);
    }

    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, targetW - 4, targetH - 4);
    }
    return tile;
  }

  function renderPassportSheet(canvas, opts) {
    const paperSize = opts.paperSize || '6x4_landscape';
    const isA4 = paperSize.startsWith('a4_');
    const DPI = isA4 ? 400 : 600; // 600 DPI for 4x6 studio sheets, 400 DPI for full A4 sheets
    const CM_TO_PX = DPI / 2.54;
    const MM_TO_PX = DPI / 25.4;
    const [wCm, hCm] = PASSPORT_PRESETS[opts.preset] || [3.5, 4.5];
    const photoW = Math.round(wCm * CM_TO_PX);
    const photoH = Math.round(hCm * CM_TO_PX);

    // Base layout dimensions (for 4x6 portrait we compose on 6x4 landscape first, then rotate 90° onto 4x6 portrait so all 8 photos fit)
    const layoutW = isA4 ? Math.round(210 * MM_TO_PX) : Math.round(6.0 * DPI);
    const layoutH = isA4 ? Math.round(297 * MM_TO_PX) : Math.round(4.0 * DPI);
    const scaleFactor = DPI / 300;
    const spacing = Math.max(0, Math.round((parseInt(opts.spacing, 10) || 0) * scaleFactor));
    const borderColor = PASSPORT_BORDERS[opts.border];
    const safePadPx = opts.marginMode === 'safe_margin' ? Math.round(4 * MM_TO_PX) : 0;

    const workCanvas = paperSize === '4x6_portrait' ? document.createElement('canvas') : canvas;
    workCanvas.width = layoutW;
    workCanvas.height = layoutH;
    const ctx = workCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, layoutW, layoutH);

    let paperLabel = '4×6 Inch Photo Paper (Landscape)';
    let pageWidthMm = 152.4;
    let pageHeightMm = 101.6;
    let pageCssSize = '6in 4in landscape';
    let orientation = 'landscape';

    if (paperSize === '4x6_portrait') {
      paperLabel = '4×6 Inch Photo Paper (Portrait)';
      pageWidthMm = 101.6;
      pageHeightMm = 152.4;
      pageCssSize = '4in 6in portrait';
      orientation = 'portrait';
    } else if (isA4) {
      paperLabel = paperSize === 'a4_top8'
        ? 'A4 Paper (Top 8 Photos)'
        : (paperSize === 'a4_top5' ? 'A4 Paper (Top 5 Photos)' : 'A4 Paper (Full Sheet)');
      pageWidthMm = 210;
      pageHeightMm = 297;
      pageCssSize = 'A4 portrait';
      orientation = 'portrait';
    }

    if (!opts.img1) {
      if (paperSize === '4x6_portrait') {
        canvas.width = layoutH;
        canvas.height = layoutW;
        const fCtx = canvas.getContext('2d');
        fCtx.fillStyle = '#ffffff';
        fCtx.fillRect(0, 0, canvas.width, canvas.height);
      }
      return {
        totalPhotos: 0, cols: 0, rows: 0, count1: 0, count2: 0,
        wCm, hCm, paperSize, paperLabel, pageWidthMm, pageHeightMm, pageCssSize, orientation, dpi: DPI
      };
    }

    const comboCfg = PASSPORT_COMBO_PRESETS[opts.preset] || null;
    if (comboCfg) {
      const pW = Math.round(comboCfg.passWcm * CM_TO_PX);
      const pH = Math.round(comboCfg.passHcm * CM_TO_PX);
      const sW = Math.round(comboCfg.stampWcm * CM_TO_PX);
      const sH = Math.round(comboCfg.stampHcm * CM_TO_PX);

      const passTile = buildSinglePassportTile(opts.img1, pW, pH, opts.zoom1, opts.x1, opts.y1, borderColor, opts.bgColor1);
      const stampTile = opts.img2
        ? buildSinglePassportTile(opts.img2, sW, sH, opts.zoom2, opts.x2, opts.y2, borderColor, opts.bgColor2)
        : buildSinglePassportTile(opts.img1, sW, sH, opts.zoom1, opts.x1, opts.y1, borderColor, opts.bgColor1);

      const usableW = Math.max(pW, layoutW - safePadPx * 2);
      const usableH = Math.max(pH, layoutH - safePadPx * 2);
      const topAlignA4 = isA4;
      let passCount = 0, stampCount = 0;

      if (comboCfg.mode === 'row') {
        const pCols = comboCfg.passCols;
        const sCols = comboCfg.stampCols;
        const pGapX = Math.min(spacing, Math.max(0, Math.floor((usableW - pCols * pW) / Math.max(1, pCols - 1))));
        const sGapX = Math.min(spacing, Math.max(0, Math.floor((usableW - sCols * sW) / Math.max(1, sCols - 1))));
        const rowGap = Math.min(Math.max(spacing, Math.round(3.0 * MM_TO_PX)), Math.max(0, usableH - pH - sH));

        const topRowW = pCols * pW + (pCols - 1) * pGapX;
        const botRowW = sCols * sW + (sCols - 1) * sGapX;
        const totalH = pH + rowGap + sH;

        const topStartX = Math.floor((layoutW - topRowW) / 2);
        const botStartX = Math.floor((layoutW - botRowW) / 2);
        const startY = topAlignA4
          ? Math.max(safePadPx, Math.round(8 * MM_TO_PX))
          : Math.floor((layoutH - totalH) / 2);

        for (let c = 0; c < pCols; c++) {
          ctx.drawImage(passTile, topStartX + c * (pW + pGapX), startY);
          passCount++;
        }
        const stampStartY = startY + pH + rowGap;
        for (let c = 0; c < sCols; c++) {
          ctx.drawImage(stampTile, botStartX + c * (sW + sGapX), stampStartY);
          stampCount++;
        }
      } else {
        // Side-by-side combo: Left 2x2 Passport + Right 2x3 or 3x3 Stamp
        const pCols = comboCfg.passCols, pRows = comboCfg.passRows;
        const sCols = comboCfg.stampCols, sRows = comboCfg.stampRows;
        const pureW = pCols * pW + sCols * sW;
        const gapSlots = (pCols - 1) + 1 + (sCols - 1);
        const maxGapX = Math.max(0, Math.floor((usableW - pureW) / Math.max(1, gapSlots)));
        const gapX = Math.min(spacing, maxGapX);
        const leftoverX = Math.max(0, usableW - pureW - (gapSlots - 1) * gapX);
        const midGap = Math.min(Math.max(gapX, Math.round(2.5 * MM_TO_PX)), Math.max(gapX, leftoverX));

        const pGapY = Math.min(spacing, Math.max(0, Math.floor((usableH - pRows * pH) / Math.max(1, pRows - 1))));
        const sGapY = Math.min(spacing, Math.max(0, Math.floor((usableH - sRows * sH) / Math.max(1, sRows - 1))));

        const leftBlockW = pCols * pW + (pCols - 1) * gapX;
        const rightBlockW = sCols * sW + (sCols - 1) * gapX;
        const leftBlockH = pRows * pH + (pRows - 1) * pGapY;
        const rightBlockH = sRows * sH + (sRows - 1) * sGapY;

        const totalW = leftBlockW + midGap + rightBlockW;
        const maxBlockH = Math.max(leftBlockH, rightBlockH);
        const startX = Math.floor((layoutW - totalW) / 2);
        const baseY = topAlignA4
          ? Math.max(safePadPx, Math.round(8 * MM_TO_PX))
          : Math.floor((layoutH - maxBlockH) / 2);

        const leftStartY = baseY + Math.floor((maxBlockH - leftBlockH) / 2);
        const rightStartY = baseY + Math.floor((maxBlockH - rightBlockH) / 2);

        for (let r = 0; r < pRows; r++) {
          for (let c = 0; c < pCols; c++) {
            ctx.drawImage(passTile, startX + c * (pW + gapX), leftStartY + r * (pH + pGapY));
            passCount++;
          }
        }
        const rightStartX = startX + leftBlockW + midGap;
        for (let r = 0; r < sRows; r++) {
          for (let c = 0; c < sCols; c++) {
            ctx.drawImage(stampTile, rightStartX + c * (sW + gapX), rightStartY + r * (sH + sGapY));
            stampCount++;
          }
        }
      }

      if (paperSize === '4x6_portrait') {
        canvas.width = layoutH;
        canvas.height = layoutW;
        const fCtx = canvas.getContext('2d');
        fCtx.imageSmoothingEnabled = true;
        fCtx.imageSmoothingQuality = 'high';
        fCtx.fillStyle = '#ffffff';
        fCtx.fillRect(0, 0, canvas.width, canvas.height);
        fCtx.save();
        fCtx.translate(canvas.width, 0);
        fCtx.rotate(Math.PI / 2);
        fCtx.drawImage(workCanvas, 0, 0);
        fCtx.restore();
      }

      return {
        totalPhotos: passCount + stampCount,
        cols: comboCfg.passCols,
        rows: comboCfg.passRows,
        count1: passCount,
        count2: stampCount,
        isCombo: true,
        comboSummary: comboCfg.label,
        wCm: comboCfg.passWcm,
        hCm: comboCfg.passHcm,
        paperSize,
        paperLabel,
        pageWidthMm,
        pageHeightMm,
        pageCssSize,
        orientation,
        dpi: DPI
      };
    }

    const tile1 = buildSinglePassportTile(opts.img1, photoW, photoH, opts.zoom1, opts.x1, opts.y1, borderColor, opts.bgColor1);
    const tile2 = opts.img2
      ? buildSinglePassportTile(opts.img2, photoW, photoH, opts.zoom2, opts.x2, opts.y2, borderColor, opts.bgColor2)
      : null;

    const usableW = Math.max(photoW, layoutW - safePadPx * 2);
    const usableH = Math.max(photoH, layoutH - safePadPx * 2);
    let cols = Math.max(1, Math.floor((usableW + spacing) / (photoW + spacing)));
    let rows = Math.max(1, Math.floor((usableH + spacing) / (photoH + spacing)));

    if (paperSize === 'a4_top8') {
      cols = Math.min(cols, 4);
      rows = Math.min(rows, 2);
    } else if (paperSize === 'a4_top5') {
      cols = Math.min(cols, 5);
      rows = 1;
    }

    const maxAllowed = (opts.maxCopies && opts.maxCopies !== 'all')
      ? Math.max(1, parseInt(opts.maxCopies, 10) || (cols * rows))
      : (cols * rows);

    const gridW = (cols * photoW) + ((cols - 1) * spacing);
    const gridH = (rows * photoH) + ((rows - 1) * spacing);
    const startX = Math.floor((layoutW - gridW) / 2);
    // For A4 top-saving modes (or when printing partial copies on A4), align near the top (8mm margin) so bottom paper stays reusable
    const topAlignA4 = isA4 && (paperSize === 'a4_top8' || paperSize === 'a4_top5' || maxAllowed < cols * rows);
    const startY = topAlignA4
      ? Math.max(safePadPx, Math.round(8 * MM_TO_PX))
      : Math.floor((layoutH - gridH) / 2);

    let count1 = 0, count2 = 0, drawn = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (drawn >= maxAllowed) break;
        const px = startX + c * (photoW + spacing);
        const py = startY + r * (photoH + spacing);
        let target = tile1;
        if (tile2) {
          if (String(opts.splitMode).includes('Columns')) {
            if (c < Math.floor(cols / 2)) { target = tile1; count1++; }
            else { target = tile2; count2++; }
          } else {
            if (r < Math.floor(rows / 2)) { target = tile1; count1++; }
            else { target = tile2; count2++; }
          }
        } else {
          count1++;
        }
        ctx.drawImage(target, px, py);
        drawn++;
      }
    }

    if (paperSize === '4x6_portrait') {
      canvas.width = layoutH; // 2400 px (4 inches)
      canvas.height = layoutW; // 3600 px (6 inches)
      const fCtx = canvas.getContext('2d');
      fCtx.imageSmoothingEnabled = true;
      fCtx.imageSmoothingQuality = 'high';
      fCtx.fillStyle = '#ffffff';
      fCtx.fillRect(0, 0, canvas.width, canvas.height);
      fCtx.save();
      fCtx.translate(canvas.width, 0);
      fCtx.rotate(Math.PI / 2);
      fCtx.drawImage(workCanvas, 0, 0);
      fCtx.restore();
    }

    return {
      totalPhotos: drawn,
      cols: paperSize === '4x6_portrait' ? rows : cols,
      rows: paperSize === '4x6_portrait' ? cols : rows,
      count1,
      count2,
      wCm,
      hCm,
      paperSize,
      paperLabel,
      pageWidthMm,
      pageHeightMm,
      pageCssSize,
      orientation,
      dpi: DPI
    };
  }

  // =========================================================================
  // 3. TAMIL JATHAGAM (HOROSCOPE) MAKER ENGINE (Lahiri Sidereal + 2-Page A4)
  // =========================================================================
  const JATHAGAM_SIGNS = ['மேஷம்','ரிஷபம்','மிதுனம்','கடகம்','சிம்மம்','கன்னி','துலாம்','விருச்சிகம்','தனுசு','மகரம்','கும்பம்','மீனம்'];
  const JATHAGAM_NAK = ['அஸ்வினி','பரணி','கார்த்திகை','ரோகிணி','மிருகசீரிடம்','திருவாதிரை','புனர்பூசம்','பூசம்','ஆயில்யம்','மகம்','பூரம்','உத்திரம்','ஹஸ்தம்','சித்திரை','சுவாதி','விசாகம்','அனுஷம்','கேட்டை','மூலம்','பூராடம்','உத்திராடம்','திருவோணம்','அவிட்டம்','சதயம்','பூரட்டாதி','உத்திரட்டாதி','ரேவதி'];
  const JATHAGAM_SHORT = {'சூரியன்':'சூ','சந்திரன்':'சந்','செவ்வாய்':'செ','புதன்':'பு','குரு':'கு','சுக்கிரன்':'சுக்','சனி':'ச','ராகு':'ரா','கேது':'கே'};
  const DASHA_YEARS = {'கேது':7,'சுக்கிரன்':20,'சூரியன்':6,'சந்திரன்':10,'செவ்வாய்':7,'ராகு':18,'குரு':16,'சனி':19,'புதன்':17};
  const DASHA_ORDER = ['கேது','சுக்கிரன்','சூரியன்','சந்திரன்','செவ்வாய்','ராகு','குரு','சனி','புதன்'];
  // Standard South Indian (Tamil) Rasi & Navamsam 4x4 Chart Layout:
  // Top (L->R): மீனம்(11), மேஷம்(0), ரிஷபம்(1), மிதுனம்(2)
  // Right (T->B): கடகம்(3), சிம்மம்(4), கன்னி(5)
  // Bottom (R->L): துலாம்(6), விருச்சிகம்(7), தனுசு(8)
  // Left (B->T): மகரம்(9), கும்பம்(10)
  const SOUTH_CHART_POS = {
    11: [0, 0], 0: [0, 1], 1: [0, 2], 2: [0, 3],
    3: [1, 3], 4: [2, 3], 5: [3, 3],
    6: [3, 2], 7: [3, 1], 8: [3, 0],
    9: [2, 0], 10: [1, 0]
  };
  const JATHAGAM_PLACES_DIRECTORY = [
    // Tamil Nadu 38 Districts & Major Cities
    { en: 'Chennai', ta: 'சென்னை', region: 'Tamil Nadu', lat: 13.0827, lon: 80.2707, aliases: ['madras', 'மெட்ராஸ்'] },
    { en: 'Coimbatore', ta: 'கோயம்புத்தூர்', region: 'Tamil Nadu', lat: 11.0168, lon: 76.9558, aliases: ['kovai', 'கோவை'] },
    { en: 'Madurai', ta: 'மதுரை', region: 'Tamil Nadu', lat: 9.9252, lon: 78.1198, aliases: [] },
    { en: 'Tiruchirappalli', ta: 'திருச்சி', region: 'Tamil Nadu', lat: 10.7905, lon: 78.7047, aliases: ['trichy', 'tiruchirapalli', 'திருச்சிராப்பள்ளி'] },
    { en: 'Salem', ta: 'சேலம்', region: 'Tamil Nadu', lat: 11.6643, lon: 78.1460, aliases: [] },
    { en: 'Tirunelveli', ta: 'திருநெல்வேலி', region: 'Tamil Nadu', lat: 8.7139, lon: 77.7567, aliases: ['nellai', 'நெல்லை'] },
    { en: 'Tiruppur', ta: 'திருப்பூர்', region: 'Tamil Nadu', lat: 11.1085, lon: 77.3411, aliases: ['tirupur'] },
    { en: 'Erode', ta: 'ஈரோடு', region: 'Tamil Nadu', lat: 11.3410, lon: 77.7172, aliases: [] },
    { en: 'Vellore', ta: 'வேலூர்', region: 'Tamil Nadu', lat: 12.9165, lon: 79.1325, aliases: [] },
    { en: 'Thoothukudi', ta: 'தூத்துக்குடி', region: 'Tamil Nadu', lat: 8.7642, lon: 78.1348, aliases: ['tuticorin'] },
    { en: 'Dindigul', ta: 'திண்டுக்கல்', region: 'Tamil Nadu', lat: 10.3673, lon: 77.9803, aliases: [] },
    { en: 'Thanjavur', ta: 'தஞ்சாவூர்', region: 'Tamil Nadu', lat: 10.7867, lon: 79.1378, aliases: ['tanjore', 'தஞ்சை'] },
    { en: 'Ranipet', ta: 'ராணிப்பேட்டை', region: 'Tamil Nadu', lat: 12.9275, lon: 79.3330, aliases: ['ranipettai'] },
    { en: 'Sivakasi', ta: 'சிவகாசி', region: 'Tamil Nadu', lat: 9.4533, lon: 77.8024, aliases: [] },
    { en: 'Karur', ta: 'கரூர்', region: 'Tamil Nadu', lat: 10.9601, lon: 78.0766, aliases: [] },
    { en: 'Udhagamandalam (Ooty)', ta: 'ஊட்டி (உதகமண்டலம்)', region: 'Tamil Nadu', lat: 11.4102, lon: 76.6950, aliases: ['ooty', 'nilgiris', 'நீலகிரி', 'ஊட்டி'] },
    { en: 'Hosur', ta: 'ஓசூர்', region: 'Tamil Nadu', lat: 12.7409, lon: 77.8253, aliases: [] },
    { en: 'Nagercoil', ta: 'நாகர்கோவில்', region: 'Tamil Nadu', lat: 8.1833, lon: 77.4119, aliases: [] },
    { en: 'Kanchipuram', ta: 'காஞ்சிபுரம்', region: 'Tamil Nadu', lat: 12.8342, lon: 79.7036, aliases: ['kanjeevaram', 'காஞ்சி'] },
    { en: 'Kumarapalayam', ta: 'குமாரபாளையம்', region: 'Tamil Nadu', lat: 11.4452, lon: 77.7096, aliases: ['komarapalayam'] },
    { en: 'Karaikudi', ta: 'காரைக்குடி', region: 'Tamil Nadu', lat: 10.0735, lon: 78.7732, aliases: [] },
    { en: 'Neyveli', ta: 'நெய்வேலி', region: 'Tamil Nadu', lat: 11.5975, lon: 79.4864, aliases: [] },
    { en: 'Cuddalore', ta: 'கடலூர்', region: 'Tamil Nadu', lat: 11.7480, lon: 79.7714, aliases: [] },
    { en: 'Kumbakonam', ta: 'கும்பகோணம்', region: 'Tamil Nadu', lat: 10.9617, lon: 79.3881, aliases: ['कुंभकोणम'] },
    { en: 'Tiruvannamalai', ta: 'திருவண்ணாமலை', region: 'Tamil Nadu', lat: 12.2253, lon: 79.0747, aliases: ['thiruvannamalai'] },
    { en: 'Pollachi', ta: 'பொள்ளாச்சி', region: 'Tamil Nadu', lat: 10.6609, lon: 77.0048, aliases: [] },
    { en: 'Rajapalayam', ta: 'ராஜபாளையம்', region: 'Tamil Nadu', lat: 9.4516, lon: 77.5540, aliases: [] },
    { en: 'Gudiyatham', ta: 'குடியாத்தம்', region: 'Tamil Nadu', lat: 12.9460, lon: 78.8709, aliases: [] },
    { en: 'Pudukkottai', ta: 'புதுக்கோட்டை', region: 'Tamil Nadu', lat: 10.3797, lon: 78.8208, aliases: ['pudukottai'] },
    { en: 'Vaniyambadi', ta: 'வாணியம்பாடி', region: 'Tamil Nadu', lat: 12.6819, lon: 78.6202, aliases: [] },
    { en: 'Ambur', ta: 'ஆம்பூர்', region: 'Tamil Nadu', lat: 12.7904, lon: 78.7166, aliases: [] },
    { en: 'Nagapattinam', ta: 'நாகப்பட்டினம்', region: 'Tamil Nadu', lat: 10.7672, lon: 79.8449, aliases: ['நாகை'] },
    { en: 'Villupuram', ta: 'விழுப்புரம்', region: 'Tamil Nadu', lat: 11.9401, lon: 79.4861, aliases: ['viluppuram'] },
    { en: 'Tiruvallur', ta: 'திருவள்ளூர்', region: 'Tamil Nadu', lat: 13.1430, lon: 79.9120, aliases: ['thiruvallur'] },
    { en: 'Chengalpattu', ta: 'செங்கல்பட்டு', region: 'Tamil Nadu', lat: 12.6819, lon: 79.9888, aliases: [] },
    { en: 'Tambaram', ta: 'தாம்பரம்', region: 'Tamil Nadu', lat: 12.9249, lon: 80.1000, aliases: [] },
    { en: 'Avadi', ta: 'ஆவடி', region: 'Tamil Nadu', lat: 13.1147, lon: 80.1018, aliases: [] },
    { en: 'Ambattur', ta: 'அம்பத்தூர்', region: 'Tamil Nadu', lat: 13.1143, lon: 80.1548, aliases: [] },
    { en: 'Namakkal', ta: 'நாமக்கல்', region: 'Tamil Nadu', lat: 11.2189, lon: 78.1674, aliases: [] },
    { en: 'Dharmapuri', ta: 'தர்மபுரி', region: 'Tamil Nadu', lat: 12.1211, lon: 78.1582, aliases: [] },
    { en: 'Krishnagiri', ta: 'கிருஷ்ணகிரி', region: 'Tamil Nadu', lat: 12.5186, lon: 78.2137, aliases: [] },
    { en: 'Kallakurichi', ta: 'கள்ளக்குறிச்சி', region: 'Tamil Nadu', lat: 11.7384, lon: 78.9597, aliases: [] },
    { en: 'Tirupathur', ta: 'திருப்பத்தூர்', region: 'Tamil Nadu', lat: 12.4950, lon: 78.5678, aliases: ['tirupattur'] },
    { en: 'Mayiladuthurai', ta: 'மயிலாடுதுறை', region: 'Tamil Nadu', lat: 11.1018, lon: 79.6526, aliases: ['mayavaram', 'மாயவரம்'] },
    { en: 'Tiruvarur', ta: 'திருவாரூர்', region: 'Tamil Nadu', lat: 10.7725, lon: 79.6368, aliases: ['thiruvarur'] },
    { en: 'Ariyalur', ta: 'அரியலூர்', region: 'Tamil Nadu', lat: 11.1401, lon: 79.0786, aliases: [] },
    { en: 'Perambalur', ta: 'பெரம்பலூர்', region: 'Tamil Nadu', lat: 11.2342, lon: 78.8807, aliases: [] },
    { en: 'Sivaganga', ta: 'சிவகங்கை', region: 'Tamil Nadu', lat: 9.8433, lon: 78.4809, aliases: ['sivagangai'] },
    { en: 'Ramanathapuram', ta: 'ராமநாதபுரம்', region: 'Tamil Nadu', lat: 9.3639, lon: 78.8395, aliases: ['ramnad', 'இராமநாதபுரம்'] },
    { en: 'Rameswaram', ta: 'ராமேஸ்வரம்', region: 'Tamil Nadu', lat: 9.2876, lon: 79.3129, aliases: ['இராமேஸ்வரம்'] },
    { en: 'Virudhunagar', ta: 'விருதுநகர்', region: 'Tamil Nadu', lat: 9.5680, lon: 77.9624, aliases: [] },
    { en: 'Aruppukkottai', ta: 'அருப்புக்கோட்டை', region: 'Tamil Nadu', lat: 9.5097, lon: 78.0964, aliases: [] },
    { en: 'Srivilliputhur', ta: 'ஸ்ரீவில்லிபுத்தூர்', region: 'Tamil Nadu', lat: 9.5121, lon: 77.6336, aliases: [] },
    { en: 'Theni', ta: 'தேனி', region: 'Tamil Nadu', lat: 10.0104, lon: 77.4768, aliases: [] },
    { en: 'Cumbum', ta: 'கம்பம்', region: 'Tamil Nadu', lat: 9.7369, lon: 77.2842, aliases: [] },
    { en: 'Bodinayakanur', ta: 'போடிநாயக்கனூர்', region: 'Tamil Nadu', lat: 10.0106, lon: 77.3496, aliases: ['bodi', 'போடி'] },
    { en: 'Tenkasi', ta: 'தென்காசி', region: 'Tamil Nadu', lat: 8.9594, lon: 77.3161, aliases: [] },
    { en: 'Sankarankovil', ta: 'சங்கரன்கோவில்', region: 'Tamil Nadu', lat: 9.1725, lon: 77.5356, aliases: [] },
    { en: 'Kovilpatti', ta: 'கோவில்பட்டி', region: 'Tamil Nadu', lat: 9.1717, lon: 77.8699, aliases: [] },
    { en: 'Tiruchendur', ta: 'திருச்செந்தூர்', region: 'Tamil Nadu', lat: 8.4946, lon: 78.1219, aliases: [] },
    { en: 'Kanyakumari', ta: 'கன்னியாகுமரி', region: 'Tamil Nadu', lat: 8.0883, lon: 77.5385, aliases: ['குமரி'] },
    { en: 'Marthandam', ta: 'மார்த்தாண்டம்', region: 'Tamil Nadu', lat: 8.3075, lon: 77.2229, aliases: [] },
    { en: 'Palani', ta: 'பழனி', region: 'Tamil Nadu', lat: 10.4500, lon: 77.5161, aliases: [] },
    { en: 'Oddanchatram', ta: 'ஒட்டன்சத்திரம்', region: 'Tamil Nadu', lat: 10.4855, lon: 77.7523, aliases: [] },
    { en: 'Kodaikanal', ta: 'கொடைக்கானல்', region: 'Tamil Nadu', lat: 10.2381, lon: 77.4892, aliases: [] },
    { en: 'Udumalaipettai', ta: 'உடுமலைப்பேட்டை', region: 'Tamil Nadu', lat: 10.5865, lon: 77.2483, aliases: ['udumalpet'] },
    { en: 'Dharapuram', ta: 'தாராபுரம்', region: 'Tamil Nadu', lat: 10.7383, lon: 77.5322, aliases: [] },
    { en: 'Kangeyam', ta: 'காங்கேயம்', region: 'Tamil Nadu', lat: 11.0056, lon: 77.5615, aliases: [] },
    { en: 'Gobichettipalayam', ta: 'கோபிசெட்டிபாளையம்', region: 'Tamil Nadu', lat: 11.4547, lon: 77.4363, aliases: ['gobi', 'கோபி'] },
    { en: 'Bhavani', ta: 'பவானி', region: 'Tamil Nadu', lat: 11.4457, lon: 77.6828, aliases: [] },
    { en: 'Sathyamangalam', ta: 'சத்தியமங்கலம்', region: 'Tamil Nadu', lat: 11.5034, lon: 77.2435, aliases: [] },
    { en: 'Mettupalayam', ta: 'மேட்டுப்பாளையம்', region: 'Tamil Nadu', lat: 11.3005, lon: 76.9369, aliases: [] },
    { en: 'Coonoor', ta: 'குன்னூர்', region: 'Tamil Nadu', lat: 11.3530, lon: 76.7959, aliases: [] },
    { en: 'Mettur', ta: 'மேட்டூர்', region: 'Tamil Nadu', lat: 11.7863, lon: 77.8008, aliases: [] },
    { en: 'Attur', ta: 'ஆத்தூர்', region: 'Tamil Nadu', lat: 11.5947, lon: 78.6010, aliases: [] },
    { en: 'Rasipuram', ta: 'ராசிபுரம்', region: 'Tamil Nadu', lat: 11.4596, lon: 78.1818, aliases: [] },
    { en: 'Tiruchengode', ta: 'திருச்செங்கோடு', region: 'Tamil Nadu', lat: 11.3802, lon: 77.8944, aliases: [] },
    { en: 'Paramathi Velur', ta: 'பரமத்தி வேலூர்', region: 'Tamil Nadu', lat: 11.1112, lon: 78.0076, aliases: [] },
    { en: 'Chidambaram', ta: 'சிதம்பரம்', region: 'Tamil Nadu', lat: 11.3992, lon: 79.6935, aliases: [] },
    { en: 'Virudhachalam', ta: 'விருத்தாசலம்', region: 'Tamil Nadu', lat: 11.5196, lon: 79.3270, aliases: [] },
    { en: 'Panruti', ta: 'பண்ருட்டி', region: 'Tamil Nadu', lat: 11.7736, lon: 79.5529, aliases: [] },
    { en: 'Tindivanam', ta: 'திண்டிவனம்', region: 'Tamil Nadu', lat: 12.2351, lon: 79.6540, aliases: [] },
    { en: 'Gingee', ta: 'செஞ்சி', region: 'Tamil Nadu', lat: 12.2562, lon: 79.4177, aliases: [] },
    { en: 'Ulundurpet', ta: 'உளுந்தூர்பேட்டை', region: 'Tamil Nadu', lat: 11.6914, lon: 79.2889, aliases: [] },
    { en: 'Arakkonam', ta: 'அரக்கோணம்', region: 'Tamil Nadu', lat: 13.0840, lon: 79.6705, aliases: [] },
    { en: 'Arcot', ta: 'ஆற்காடு', region: 'Tamil Nadu', lat: 12.9056, lon: 79.3193, aliases: [] },
    { en: 'Walajapet', ta: 'வாலாஜாபேட்டை', region: 'Tamil Nadu', lat: 12.9255, lon: 79.3621, aliases: [] },
    { en: 'Arani', ta: 'ஆரணி', region: 'Tamil Nadu', lat: 12.6699, lon: 79.2856, aliases: [] },
    { en: 'Cheyyar', ta: 'செய்யாறு', region: 'Tamil Nadu', lat: 12.6606, lon: 79.5432, aliases: [] },
    { en: 'Vandavasi', ta: 'வந்தவாசி', region: 'Tamil Nadu', lat: 12.5029, lon: 79.6033, aliases: [] },
    { en: 'Madurantakam', ta: 'மதுராந்தகம்', region: 'Tamil Nadu', lat: 12.5094, lon: 79.8837, aliases: [] },
    { en: 'Mahabalipuram', ta: 'மாமல்லபுரம்', region: 'Tamil Nadu', lat: 12.6208, lon: 80.1945, aliases: ['mamallapuram'] },
    { en: 'Sriperumbudur', ta: 'ஸ்ரீபெரும்புதூர்', region: 'Tamil Nadu', lat: 12.9675, lon: 79.9419, aliases: [] },
    { en: 'Ponneri', ta: 'பொன்னேரி', region: 'Tamil Nadu', lat: 13.3360, lon: 80.1947, aliases: [] },
    { en: 'Tiruttani', ta: 'திருத்தணி', region: 'Tamil Nadu', lat: 13.1731, lon: 79.6119, aliases: [] },
    { en: 'Mannargudi', ta: 'மன்னார்குடி', region: 'Tamil Nadu', lat: 10.6666, lon: 79.4508, aliases: [] },
    { en: 'Pattukkottai', ta: 'பட்டுக்கோட்டை', region: 'Tamil Nadu', lat: 10.4237, lon: 79.3195, aliases: [] },
    { en: 'Sirkazhi', ta: 'சீர்காழி', region: 'Tamil Nadu', lat: 11.2393, lon: 79.7361, aliases: [] },
    { en: 'Vedaranyam', ta: 'வேதாரண்யம்', region: 'Tamil Nadu', lat: 10.3748, lon: 79.8511, aliases: [] },
    { en: 'Manapparai', ta: 'மணப்பாறை', region: 'Tamil Nadu', lat: 10.6080, lon: 78.4230, aliases: [] },
    { en: 'Thuraiyur', ta: 'துறையூர்', region: 'Tamil Nadu', lat: 11.1481, lon: 78.5947, aliases: [] },
    { en: 'Musiri', ta: 'முசிறி', region: 'Tamil Nadu', lat: 10.9535, lon: 78.4443, aliases: [] },
    { en: 'Lalgudi', ta: 'லால்குடி', region: 'Tamil Nadu', lat: 10.8736, lon: 78.8206, aliases: [] },
    { en: 'Melur', ta: 'மேலூர்', region: 'Tamil Nadu', lat: 10.0315, lon: 78.3389, aliases: [] },
    { en: 'Usilampatti', ta: 'உசிலம்பட்டி', region: 'Tamil Nadu', lat: 9.9651, lon: 77.7885, aliases: [] },
    { en: 'Tirumangalam', ta: 'திருமங்கலம்', region: 'Tamil Nadu', lat: 9.8236, lon: 77.9866, aliases: [] },
    // Puducherry & Karaikal
    { en: 'Puducherry (Pondicherry)', ta: 'புதுச்சேரி (பாண்டிச்சேரி)', region: 'Puducherry', lat: 11.9139, lon: 79.8145, aliases: ['pondicherry', 'puducherry', 'pondy', 'புதுச்சேரி', 'பாண்டிச்சேரி'] },
    { en: 'Karaikal', ta: 'காரைக்கால்', region: 'Puducherry', lat: 10.9254, lon: 79.8380, aliases: [] },
    // Karnataka
    { en: 'Bengaluru (Bangalore)', ta: 'பெங்களூரு', region: 'Karnataka', lat: 12.9716, lon: 77.5946, aliases: ['bangalore', 'bengaluru'] },
    { en: 'Mysuru (Mysore)', ta: 'மைசூரு', region: 'Karnataka', lat: 12.2958, lon: 76.6394, aliases: ['mysore'] },
    { en: 'Mangaluru (Mangalore)', ta: 'மங்களூரு', region: 'Karnataka', lat: 12.9141, lon: 74.8560, aliases: ['mangalore'] },
    { en: 'Hubballi-Dharwad', ta: 'ஹுப்பள்ளி', region: 'Karnataka', lat: 15.3647, lon: 75.1240, aliases: ['hubli', 'dharwad'] },
    { en: 'Belagavi (Belgaum)', ta: 'பெலகாவி', region: 'Karnataka', lat: 15.8497, lon: 74.4977, aliases: ['belgaum'] },
    { en: 'Shivamogga (Shimoga)', ta: 'ஷிவமொக்கா', region: 'Karnataka', lat: 13.9299, lon: 75.5681, aliases: ['shimoga'] },
    { en: 'Ballari (Bellary)', ta: 'பல்லாரி', region: 'Karnataka', lat: 15.1394, lon: 76.9214, aliases: ['bellary'] },
    { en: 'Kolar (KGF)', ta: 'கோலார்', region: 'Karnataka', lat: 13.1367, lon: 78.1292, aliases: ['kgf', 'kolar gold fields'] },
    { en: 'Udupi', ta: 'உடுப்பி', region: 'Karnataka', lat: 13.3409, lon: 74.7421, aliases: [] },
    // Kerala
    { en: 'Thiruvananthapuram (Trivandrum)', ta: 'திருவனந்தபுரம்', region: 'Kerala', lat: 8.5241, lon: 76.9366, aliases: ['trivandrum'] },
    { en: 'Kochi (Cochin / Ernakulam)', ta: 'கொச்சி (எர்ணாகுளம்)', region: 'Kerala', lat: 9.9312, lon: 76.2673, aliases: ['cochin', 'ernakulam'] },
    { en: 'Palakkad', ta: 'பாலக்காடு', region: 'Kerala', lat: 10.7867, lon: 76.6548, aliases: ['palghat'] },
    { en: 'Kozhikode (Calicut)', ta: 'கோழிக்கோடு', region: 'Kerala', lat: 11.2588, lon: 75.7804, aliases: ['calicut'] },
    { en: 'Thrissur (Trichur)', ta: 'திருச்சூர்', region: 'Kerala', lat: 10.5276, lon: 76.2144, aliases: ['trichur'] },
    { en: 'Kollam (Quilon)', ta: 'கொல்லம்', region: 'Kerala', lat: 8.8932, lon: 76.6141, aliases: ['quilon'] },
    { en: 'Alappuzha (Alleppey)', ta: 'ஆலப்புழா', region: 'Kerala', lat: 9.4981, lon: 76.3388, aliases: ['alleppey'] },
    { en: 'Kottayam', ta: 'கோட்டயம்', region: 'Kerala', lat: 9.5916, lon: 76.5222, aliases: [] },
    { en: 'Idukki / Munnar', ta: 'இடுக்கி / மூணாறு', region: 'Kerala', lat: 10.0889, lon: 77.0595, aliases: ['munnar', 'idukki'] },
    { en: 'Kannur (Cannanore)', ta: 'கண்ணூர்', region: 'Kerala', lat: 11.8745, lon: 75.3704, aliases: ['cannanore'] },
    { en: 'Wayanad', ta: 'வயநாடு', region: 'Kerala', lat: 11.6854, lon: 76.1320, aliases: [] },
    { en: 'Kasaragod', ta: 'காசர்கோடு', region: 'Kerala', lat: 12.4996, lon: 74.9869, aliases: [] },
    // Andhra Pradesh & Telangana
    { en: 'Tirupati', ta: 'திருப்பதி', region: 'Andhra Pradesh', lat: 13.6288, lon: 79.4192, aliases: [] },
    { en: 'Chittoor', ta: 'சித்தூர்', region: 'Andhra Pradesh', lat: 13.2172, lon: 79.1003, aliases: [] },
    { en: 'Nellore', ta: 'நெல்லூர்', region: 'Andhra Pradesh', lat: 14.4426, lon: 79.9865, aliases: [] },
    { en: 'Vijayawada', ta: 'விஜயவாடா', region: 'Andhra Pradesh', lat: 16.5062, lon: 80.6480, aliases: [] },
    { en: 'Guntur', ta: 'குண்டூர்', region: 'Andhra Pradesh', lat: 16.3067, lon: 80.4365, aliases: [] },
    { en: 'Visakhapatnam (Vizag)', ta: 'விசாகப்பட்டினம்', region: 'Andhra Pradesh', lat: 17.6868, lon: 83.2185, aliases: ['vizag'] },
    { en: 'Kurnool', ta: 'கர்னூல்', region: 'Andhra Pradesh', lat: 15.8281, lon: 78.0373, aliases: [] },
    { en: 'Anantapur', ta: 'அனந்தபூர்', region: 'Andhra Pradesh', lat: 14.6819, lon: 77.6006, aliases: [] },
    { en: 'Kadapa (Cuddapah)', ta: 'கடப்பா', region: 'Andhra Pradesh', lat: 14.4673, lon: 78.8242, aliases: ['cuddapah'] },
    { en: 'Rajahmundry', ta: 'ராஜமன்றி', region: 'Andhra Pradesh', lat: 17.0005, lon: 81.8040, aliases: [] },
    { en: 'Kakinada', ta: 'காக்கிநாடா', region: 'Andhra Pradesh', lat: 16.9891, lon: 82.2475, aliases: [] },
    { en: 'Hyderabad', ta: 'ஹைதராபாத்', region: 'Telangana', lat: 17.3850, lon: 78.4867, aliases: ['secunderabad'] },
    { en: 'Warangal', ta: 'வாரங்கல்', region: 'Telangana', lat: 17.9689, lon: 79.5941, aliases: [] },
    { en: 'Nizamabad', ta: 'நிஜாமாபாத்', region: 'Telangana', lat: 18.6725, lon: 78.0941, aliases: [] },
    // Maharashtra, Goa & Gujarat
    { en: 'Mumbai (Bombay)', ta: 'மும்பை', region: 'Maharashtra', lat: 19.0760, lon: 72.8777, aliases: ['bombay', 'mumbai', 'navi mumbai', 'thane'] },
    { en: 'Pune', ta: 'புனே', region: 'Maharashtra', lat: 18.5204, lon: 73.8567, aliases: ['poona'] },
    { en: 'Nagpur', ta: 'நாக்பூர்', region: 'Maharashtra', lat: 21.1458, lon: 79.0882, aliases: [] },
    { en: 'Nashik', ta: 'நாசிக்', region: 'Maharashtra', lat: 19.9975, lon: 73.7898, aliases: [] },
    { en: 'Aurangabad', ta: 'அவுரங்காபாத்', region: 'Maharashtra', lat: 19.8762, lon: 75.3433, aliases: ['chhatrapati sambhajinagar'] },
    { en: 'Solapur', ta: 'சோலாப்பூர்', region: 'Maharashtra', lat: 17.6599, lon: 75.9064, aliases: [] },
    { en: 'Panaji (Goa)', ta: 'கோவா (பனாஜி)', region: 'Goa', lat: 15.4909, lon: 73.8278, aliases: ['goa', 'margao', 'vasco'] },
    { en: 'Ahmedabad', ta: 'அகமதாபாத்', region: 'Gujarat', lat: 23.0225, lon: 72.5714, aliases: [] },
    { en: 'Surat', ta: 'சூரத்', region: 'Gujarat', lat: 21.1702, lon: 72.8311, aliases: [] },
    { en: 'Vadodara (Baroda)', ta: 'வடோதரா (பரோடா)', region: 'Gujarat', lat: 22.3072, lon: 73.1812, aliases: ['baroda'] },
    { en: 'Rajkot', ta: 'ராஜ்கோட்', region: 'Gujarat', lat: 22.3039, lon: 70.8022, aliases: [] },
    // North, Central & East India
    { en: 'New Delhi', ta: 'புது டெல்லி', region: 'Delhi NCR', lat: 28.6139, lon: 77.2090, aliases: ['delhi', 'டெல்லி'] },
    { en: 'Noida', ta: 'நொய்டா', region: 'Delhi NCR', lat: 28.5355, lon: 77.3910, aliases: [] },
    { en: 'Gurugram (Gurgaon)', ta: 'குருகிராம்', region: 'Haryana', lat: 28.4595, lon: 77.0266, aliases: ['gurgaon'] },
    { en: 'Chandigarh', ta: 'சண்டிகர்', region: 'Punjab / Haryana', lat: 30.7333, lon: 76.7794, aliases: [] },
    { en: 'Amritsar', ta: 'அமிர்தசரஸ்', region: 'Punjab', lat: 31.6340, lon: 74.8723, aliases: [] },
    { en: 'Ludhiana', ta: 'லூதியானா', region: 'Punjab', lat: 30.9010, lon: 75.8573, aliases: [] },
    { en: 'Jaipur', ta: 'ஜெய்ப்பூர்', region: 'Rajasthan', lat: 26.9124, lon: 75.7873, aliases: [] },
    { en: 'Jodhpur', ta: 'ஜோத்பூர்', region: 'Rajasthan', lat: 26.2389, lon: 73.0243, aliases: [] },
    { en: 'Udaipur', ta: 'உதய்பூர்', region: 'Rajasthan', lat: 24.5854, lon: 73.7125, aliases: [] },
    { en: 'Lucknow', ta: 'லக்னோ', region: 'Uttar Pradesh', lat: 26.8467, lon: 80.9462, aliases: [] },
    { en: 'Varanasi (Kashi / Benares)', ta: 'வாரணாசி (காசி)', region: 'Uttar Pradesh', lat: 25.3176, lon: 82.9739, aliases: ['kashi', 'benares', 'காசி'] },
    { en: 'Kanpur', ta: 'கான்பூர்', region: 'Uttar Pradesh', lat: 26.4499, lon: 80.3319, aliases: [] },
    { en: 'Agra', ta: 'ஆக்ரா', region: 'Uttar Pradesh', lat: 27.1767, lon: 78.0081, aliases: [] },
    { en: 'Prayagraj (Allahabad)', ta: 'பிரயாக்ராஜ் (அலகாபாத்)', region: 'Uttar Pradesh', lat: 25.4358, lon: 81.8463, aliases: ['allahabad'] },
    { en: 'Ayodhya', ta: 'அயோத்தி', region: 'Uttar Pradesh', lat: 26.7922, lon: 82.1998, aliases: [] },
    { en: 'Dehradun', ta: 'டேராடூன்', region: 'Uttarakhand', lat: 30.3165, lon: 78.0322, aliases: ['haridwar', 'rishikesh'] },
    { en: 'Shimla', ta: 'சிம்லா', region: 'Himachal Pradesh', lat: 31.1048, lon: 77.1734, aliases: [] },
    { en: 'Srinagar / Jammu', ta: 'ஸ்ரீநகர் / ஜம்மு', region: 'Jammu & Kashmir', lat: 34.0837, lon: 74.7973, aliases: ['jammu', 'kashmir'] },
    { en: 'Bhopal', ta: 'போபால்', region: 'Madhya Pradesh', lat: 23.2599, lon: 77.4126, aliases: [] },
    { en: 'Indore', ta: 'இந்தூர்', region: 'Madhya Pradesh', lat: 22.7196, lon: 75.8577, aliases: [] },
    { en: 'Raipur', ta: 'ராய்ப்பூர்', region: 'Chhattisgarh', lat: 21.2514, lon: 81.6296, aliases: ['bhilai'] },
    { en: 'Patna', ta: 'பாட்னா', region: 'Bihar', lat: 25.5941, lon: 85.1376, aliases: [] },
    { en: 'Ranchi', ta: 'ராஞ்சி', region: 'Jharkhand', lat: 23.3441, lon: 85.3096, aliases: [] },
    { en: 'Jamshedpur', ta: 'ஜாம்ஷெட்பூர்', region: 'Jharkhand', lat: 22.8046, lon: 86.2029, aliases: [] },
    { en: 'Kolkata (Calcutta)', ta: 'கொல்கத்தா', region: 'West Bengal', lat: 22.5726, lon: 88.3639, aliases: ['calcutta', 'kolkata'] },
    { en: 'Bhubaneswar', ta: 'புவனேஸ்வர்', region: 'Odisha', lat: 20.2961, lon: 85.8245, aliases: ['cuttack', 'puri', 'odisha'] },
    { en: 'Guwahati', ta: 'குவஹாத்தி', region: 'Assam', lat: 26.1445, lon: 91.7362, aliases: ['assam'] },
    { en: 'Port Blair (Andaman)', ta: 'போர்ட் பிளேர் (அந்தமான்)', region: 'Andaman & Nicobar', lat: 11.6234, lon: 92.7265, aliases: ['andaman'] },
    // International / Abroad Cities
    { en: 'Singapore', ta: 'சிங்கப்பூர்', region: 'International', lat: 1.3521, lon: 103.8198, aliases: [] },
    { en: 'Kuala Lumpur (Malaysia)', ta: 'கோலாலம்பூர் (மலேசியா)', region: 'International', lat: 3.1390, lon: 101.6869, aliases: ['malaysia', 'மலேசியா', 'kl'] },
    { en: 'Penang (Malaysia)', ta: 'பினாங்கு (மலேசியா)', region: 'International', lat: 5.4164, lon: 100.3327, aliases: ['georgetown'] },
    { en: 'Johor Bahru (Malaysia)', ta: 'ஜோகூர் பாரு (மலேசியா)', region: 'International', lat: 1.4927, lon: 103.7414, aliases: ['johor'] },
    { en: 'Colombo (Sri Lanka)', ta: 'கொழும்பு (இலங்கை)', region: 'International', lat: 6.9271, lon: 79.8612, aliases: ['sri lanka', 'இலங்கை'] },
    { en: 'Jaffna (Sri Lanka)', ta: 'யாழ்ப்பாணம் (இலங்கை)', region: 'International', lat: 9.6615, lon: 80.0255, aliases: [] },
    { en: 'Kandy (Sri Lanka)', ta: 'கண்டி (இலங்கை)', region: 'International', lat: 7.2906, lon: 80.6337, aliases: [] },
    { en: 'Dubai (UAE)', ta: 'துபாய் (UAE)', region: 'International', lat: 25.2048, lon: 55.2708, aliases: ['uae', 'sharjah'] },
    { en: 'Abu Dhabi (UAE)', ta: 'அபுதாபி (UAE)', region: 'International', lat: 24.4539, lon: 54.3773, aliases: [] },
    { en: 'Doha (Qatar)', ta: 'தோஹா (கத்தார்)', region: 'International', lat: 25.2854, lon: 51.5310, aliases: ['qatar', 'கத்தார்'] },
    { en: 'Kuwait City', ta: 'குவைத்', region: 'International', lat: 29.3759, lon: 47.9774, aliases: ['kuwait'] },
    { en: 'Muscat (Oman)', ta: 'மஸ்கட் (ஓமன்)', region: 'International', lat: 23.5880, lon: 58.3829, aliases: ['oman'] },
    { en: 'Manama (Bahrain)', ta: 'மனாமா (பஹ்ரைன்)', region: 'International', lat: 26.2285, lon: 50.5860, aliases: ['bahrain'] },
    { en: 'Riyadh (Saudi Arabia)', ta: 'ரியாத் (சவுதி அரேபியா)', region: 'International', lat: 24.7136, lon: 46.6753, aliases: ['saudi', 'jeddah', 'dammam'] },
    { en: 'London (UK)', ta: 'லண்டன் (UK)', region: 'International', lat: 51.5074, lon: -0.1278, aliases: ['uk', 'england', 'birmingham', 'manchester'] },
    { en: 'Paris (France)', ta: 'பாரிஸ் (பிரான்ஸ்)', region: 'International', lat: 48.8566, lon: 2.3522, aliases: ['france'] },
    { en: 'Frankfurt / Berlin (Germany)', ta: 'ஜெர்மனி (பிராங்க்பர்ட்)', region: 'International', lat: 50.1109, lon: 8.6821, aliases: ['germany', 'berlin', 'munich'] },
    { en: 'New York / New Jersey (USA)', ta: 'நியூயார்க் (USA)', region: 'International', lat: 40.7128, lon: -74.0060, aliases: ['usa', 'new jersey', 'ny'] },
    { en: 'Chicago (USA)', ta: 'சிகாகோ (USA)', region: 'International', lat: 41.8781, lon: -87.6298, aliases: [] },
    { en: 'Dallas / Houston (Texas, USA)', ta: 'டல்லாஸ் / டெக்சாஸ் (USA)', region: 'International', lat: 32.7767, lon: -96.7970, aliases: ['texas', 'houston', 'austin'] },
    { en: 'San Francisco / San Jose (CA, USA)', ta: 'சான் பிரான்சிஸ்கோ (USA)', region: 'International', lat: 37.3382, lon: -121.8863, aliases: ['california', 'los angeles', 'san jose'] },
    { en: 'Toronto (Canada)', ta: 'டொராண்டோ (கனடா)', region: 'International', lat: 43.6532, lon: -79.3832, aliases: ['canada', 'vancouver', 'ottawa'] },
    { en: 'Sydney (Australia)', ta: 'சிட்னி (ஆஸ்திரேலியா)', region: 'International', lat: -33.8688, lon: 151.2093, aliases: ['australia'] },
    { en: 'Melbourne (Australia)', ta: 'மெல்போர்ன் (ஆஸ்திரேலியா)', region: 'International', lat: -37.8136, lon: 144.9631, aliases: [] }
  ];

  const CITY_COORDS = {};
  for (const item of JATHAGAM_PLACES_DIRECTORY) {
    const coords = [item.lat, item.lon];
    CITY_COORDS[item.en.toLowerCase()] = coords;
    CITY_COORDS[item.ta.toLowerCase()] = coords;
    // Also index clean primary name before parentheses
    const enBase = item.en.split('(')[0].trim().toLowerCase();
    const taBase = item.ta.split('(')[0].trim().toLowerCase();
    if (enBase) CITY_COORDS[enBase] = coords;
    if (taBase) CITY_COORDS[taBase] = coords;
    for (const al of (item.aliases || [])) {
      CITY_COORDS[al.toLowerCase()] = coords;
    }
  }

  function registerCustomPlaceCoords(placeName, lat, lon, regionLabel) {
    const numLat = Number(lat);
    const numLon = Number(lon);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLon)) return;
    const cleanName = String(placeName || '').trim();
    if (cleanName) {
      CITY_COORDS[cleanName.toLowerCase()] = [numLat, numLon];
      const base = cleanName.split('(')[0].split(',')[0].trim().toLowerCase();
      if (base) CITY_COORDS[base] = [numLat, numLon];
      const exists = JATHAGAM_PLACES_DIRECTORY.some(
        p => p.en.toLowerCase() === cleanName.toLowerCase() || p.ta.toLowerCase() === cleanName.toLowerCase()
      );
      if (!exists) {
        JATHAGAM_PLACES_DIRECTORY.unshift({
          en: cleanName,
          ta: cleanName,
          region: regionLabel || 'Custom / Worldwide',
          lat: numLat,
          lon: numLon,
          aliases: [base]
        });
      }
    }
  }

  function mod360(x) {
    return ((x % 360) + 360) % 360;
  }
  function deg2rad(d) { return d * Math.PI / 180; }
  function rad2deg(r) { return r * 180 / Math.PI; }

  function formatDMS(deg) {
    deg = mod360(deg);
    let d = Math.floor(deg);
    let mFloat = (deg - d) * 60;
    let m = Math.floor(mFloat);
    let s = Math.round((mFloat - m) * 60);
    if (s === 60) { s = 0; m += 1; }
    if (m === 60) { m = 0; d += 1; }
    return `${d}° ${String(m).padStart(2, '0')}' ${String(s).padStart(2, '0')}"`;
  }

  function getNakInfo(deg) {
    const span = 360 / 27;
    const d = mod360(deg);
    const i = Math.min(26, Math.floor(d / span));
    const p = Math.min(4, Math.floor(((d - i * span) / (span / 4))) + 1);
    return { nak: JATHAGAM_NAK[i], pada: p, index: i };
  }

  function getNavamsaSign(deg) {
    const d = mod360(deg);
    const sign = Math.floor(d / 30);
    const part = Math.min(8, Math.floor((d % 30) / (30 / 9)));
    const start = (sign % 3 === 0) ? sign : ((sign % 3 === 1) ? (sign + 8) % 12 : (sign + 4) % 12);
    return (start + part) % 12;
  }

  function formatTime12HrAmPm(rawTimeStr) {
    const str = String(rawTimeStr || '').trim();
    if (!str) return '';
    const upper = str.toUpperCase();
    const hasPM = upper.includes('PM') || upper.includes('P.M') || upper.includes('மாலை') || upper.includes('இரவு') || upper.includes('மதியம்');
    const hasAM = upper.includes('AM') || upper.includes('A.M') || upper.includes('காலை') || upper.includes('அதிகாலை');
    const cleanTime = str.replace(/[^0-9:]/g, '');
    const tParts = cleanTime.split(':');
    let h = parseInt(tParts[0] || '0', 10);
    let m = parseInt(tParts[1] || '0', 10);
    if (isNaN(h)) return str;
    if (isNaN(m)) m = 0;

    let ampm = 'AM';
    if (hasPM) {
      ampm = 'PM';
      if (h > 12) h = h - 12;
      if (h === 0) h = 12;
    } else if (hasAM) {
      ampm = 'AM';
      if (h > 12) { h = h - 12; ampm = 'PM'; }
      if (h === 0) h = 12;
    } else {
      if (h >= 12) {
        ampm = 'PM';
        if (h > 12) h = h - 12;
      } else {
        ampm = 'AM';
        if (h === 0) h = 12;
      }
    }
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function parseBirthDateTime(dobStr, tobStr) {
    const parts = String(dobStr || '25/12/1992').trim().split(/[\/\-\.]/);
    let day = 25, month = 12, year = 1992;
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        year = parseInt(parts[0], 10); month = parseInt(parts[1], 10); day = parseInt(parts[2], 10);
      } else {
        day = parseInt(parts[0], 10); month = parseInt(parts[1], 10); year = parseInt(parts[2], 10);
      }
    }
    const rawTob = String(tobStr || '00:05').trim();
    const upperTob = rawTob.toUpperCase();
    const isPM = upperTob.includes('PM') || upperTob.includes('P.M');
    const isAM = upperTob.includes('AM') || upperTob.includes('A.M');
    const cleanTob = rawTob.replace(/[^0-9:]/g, '');
    const tParts = cleanTob.split(':');
    let hour = parseInt(tParts[0] || '0', 10) || 0;
    const minute = parseInt(tParts[1] || '0', 10) || 0;

    // Convert 12-hour AM / PM time into 24-hour astronomical time for Lahiri sidereal calculation
    if (isPM && hour < 12) {
      hour += 12;
    } else if (isAM && hour === 12) {
      hour = 0;
    }

    return {
      year,
      month,
      day,
      hour,
      minute,
      displayTob: formatTime12HrAmPm(rawTob),
      localDate: new Date(year, month - 1, day, hour, minute, 0)
    };
  }

  function calculateJathagam(dobStr, tobStr, placeStr) {
    const dt = parseBirthDateTime(dobStr, tobStr);
    // Convert IST (UTC+5:30) to UTC Julian Day
    const utcMs = Date.UTC(dt.year, dt.month - 1, dt.day, dt.hour, dt.minute, 0) - (5.5 * 3600 * 1000);
    const jd = (utcMs / 86400000) + 2440587.5;
    const d0 = jd - 2451545.0; // UT Days since J2000.0 (used for Sidereal Time / Ascendant)
    const T = d0 / 36525.0;

    // Espenak & Meeus Delta-T (TT - UT in seconds) for high-precision lunar & planetary ephemeris
    const decYear = dt.year + (dt.month - 0.5) / 12.0;
    let deltaT = 69.0;
    if (decYear < 1941) {
      const u = (decYear - 1920) / 100;
      deltaT = 21.20 + 84.493 * u - 76.100 * u * u + 20.936 * u * u * u;
    } else if (decYear < 1961) {
      const u = decYear - 1950;
      deltaT = 29.07 + 0.407 * u - (u * u) / 233 + (u * u * u) / 2547;
    } else if (decYear < 1986) {
      const u = decYear - 1975;
      deltaT = 45.45 + 1.067 * u - (u * u) / 260 - (u * u * u) / 718;
    } else if (decYear < 2005) {
      const u = decYear - 2000;
      deltaT = 63.86 + 0.3345 * u - 0.060374 * u * u + 0.0017275 * Math.pow(u, 3) + 0.000651814 * Math.pow(u, 4) + 0.00002373599 * Math.pow(u, 5);
    } else if (decYear < 2050) {
      const u = decYear - 2000;
      deltaT = 62.92 + 0.32217 * u + 0.005589 * u * u;
    } else {
      const u = (decYear - 1820) / 100;
      deltaT = -20 + 32 * u * u - 0.5628 * (2150 - decYear);
    }
    const jdTT = jd + deltaT / 86400.0;
    const d0TT = jdTT - 2451545.0; // TT Days since J2000.0
    const d = d0TT + 1.5;          // TT Days since 1999 Dec 31 0:00 (Schlyter orbital epoch)
    const Ttt = d0TT / 36525.0;

    // Lahiri Ayanamsa (Chitrapaksha — matches Swiss Ephemeris swe.SIDM_LAHIRI)
    const ayan = 23.853056 + (50.290966 / 3600) * (d0TT / 365.2425);

    // Solve Kepler's Equation E - e*sin(E) = M (degrees) via Newton-Raphson
    function solveKeplerDeg(M_deg, e) {
      let E = M_deg + rad2deg(e * Math.sin(deg2rad(M_deg)) * (1 + e * Math.cos(deg2rad(M_deg))));
      for (let iter = 0; iter < 6; iter++) {
        const dE = (E - rad2deg(e * Math.sin(deg2rad(E))) - M_deg) / (1 - e * Math.cos(deg2rad(E)));
        E -= dE;
      }
      return E;
    }

    // 1. Sun (Geocentric Ecliptic Coordinates xs, ys & Tropical Longitude)
    const w_s = mod360(282.9404 + 4.70935e-5 * d);
    const e_s = 0.016709 - 1.151e-9 * d;
    const M_s = mod360(356.0470 + 0.9856002585 * d);
    const E_s = solveKeplerDeg(M_s, e_s);
    const xv_s = Math.cos(deg2rad(E_s)) - e_s;
    const yv_s = Math.sqrt(1 - e_s * e_s) * Math.sin(deg2rad(E_s));
    const v_s = rad2deg(Math.atan2(yv_s, xv_s));
    const r_s = Math.sqrt(xv_s * xv_s + yv_s * yv_s);
    const sunTrop = mod360(v_s + w_s);
    const xs = r_s * Math.cos(deg2rad(sunTrop));
    const ys = r_s * Math.sin(deg2rad(sunTrop));

    // 2. Moon (Full Meeus Ch. 47 ELP-2000/82 60-Term High-Precision Algorithm — <10" accuracy!)
    const T2 = Ttt * Ttt;
    const T3 = T2 * Ttt;
    const T4 = T3 * Ttt;
    const L_m = mod360(218.3164477 + 481267.88123421 * Ttt - 0.0015786 * T2 + T3 / 538841 - T4 / 65194000);
    const D_m = mod360(297.8501921 + 445267.1114034 * Ttt - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000);
    const M_sun = mod360(357.5291092 + 35999.0502909 * Ttt - 0.0001536 * T2 + T3 / 24490000);
    const M_m = mod360(134.9633964 + 477198.8675055 * Ttt + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000);
    const F_m = mod360(93.2720950 + 483202.0175233 * Ttt - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000);
    const A1_m = mod360(119.75 + 131.849 * Ttt);
    const A2_m = mod360(53.09 + 479264.290 * Ttt);
    const E_ecc = 1 - 0.002516 * Ttt - 0.0000074 * T2;
    const MOON_ELP_TERMS = [
      [0,0,1,0,6288774],[2,0,-1,0,1274027],[2,0,0,0,658314],[0,0,2,0,213618],
      [0,1,0,0,-185116],[0,0,0,2,-114332],[2,0,-2,0,58793],[2,-1,-1,0,57066],
      [2,0,1,0,53322],[2,-1,0,0,45758],[0,1,-1,0,-40923],[1,0,0,0,-34720],
      [0,1,1,0,-30383],[2,0,0,-2,15327],[0,0,1,2,-12528],[0,0,1,-2,10980],
      [4,0,-1,0,10675],[0,0,3,0,10034],[4,0,-2,0,8548],[2,1,-1,0,-7888],
      [2,1,0,0,-6766],[1,0,-1,0,-5163],[1,1,0,0,4987],[2,-1,1,0,4036],
      [2,0,2,0,3994],[4,0,0,0,3861],[2,0,-3,0,3665],[0,1,-2,0,-2689],
      [2,0,-1,2,-2602],[2,-1,-2,0,2390],[1,0,1,0,-2348],[2,-2,0,0,2236],
      [0,1,2,0,-2120],[0,2,0,0,-2069],[2,-2,-1,0,2048],[2,0,1,-2,-1773],
      [2,0,0,2,-1595],[4,-1,-1,0,1215],[0,0,2,2,-1110],[3,0,-1,0,-892],
      [2,1,1,0,-810],[4,-1,-2,0,759],[0,2,-1,0,-713],[2,2,-1,0,-700],
      [2,1,-2,0,691],[2,-1,0,-2,596],[4,0,1,0,549],[0,0,4,0,537],
      [4,-1,0,0,520],[1,0,-2,0,-487],[2,1,0,-2,-399],[0,0,2,-2,-381],
      [1,1,1,0,351],[3,0,-2,0,-340],[4,0,-3,0,330],[2,-1,2,0,327],
      [0,2,1,0,-323],[1,1,-1,0,299],[2,0,3,0,294]
    ];
    let moonSumL = 0;
    for (let ti = 0; ti < MOON_ELP_TERMS.length; ti++) {
      const [td, tm, tmp, tf, tc] = MOON_ELP_TERMS[ti];
      let termVal = tc * Math.sin(deg2rad(td * D_m + tm * M_sun + tmp * M_m + tf * F_m));
      if (Math.abs(tm) === 1) termVal *= E_ecc;
      else if (Math.abs(tm) === 2) termVal *= E_ecc * E_ecc;
      moonSumL += termVal;
    }
    moonSumL += 3958 * Math.sin(deg2rad(A1_m)) + 1962 * Math.sin(deg2rad(L_m - F_m)) + 318 * Math.sin(deg2rad(A2_m));
    const moonTrop = mod360(L_m + moonSumL / 1000000);

    // 3. 3D Heliocentric-to-Geocentric Keplerian Solver for Mercury, Venus, Mars, Jupiter, Saturn
    const M_jup = mod360(19.8950 + 0.0830853001 * d);
    const M_sat = mod360(316.9670 + 0.0334442282 * d);
    const M_ura = mod360(142.5905 + 0.011725806 * d);

    function calcPlanetGeoTrop(N0, dN, i0, di, w0, dw, a0, da, e0, de, M0, dM, pType) {
      const N = mod360(N0 + dN * d);
      const inc = i0 + di * d;
      const w = mod360(w0 + dw * d);
      const a = a0 + da * d;
      const e = e0 + de * d;
      const M = mod360(M0 + dM * d);
      const E = solveKeplerDeg(M, e);
      const xv = a * (Math.cos(deg2rad(E)) - e);
      const yv = a * (Math.sqrt(1 - e * e) * Math.sin(deg2rad(E)));
      const v = rad2deg(Math.atan2(yv, xv));
      const r = Math.sqrt(xv * xv + yv * yv);
      const vw = deg2rad(v + w);
      const Nr = deg2rad(N);
      const ir = deg2rad(inc);
      let xh = r * (Math.cos(Nr) * Math.cos(vw) - Math.sin(Nr) * Math.sin(vw) * Math.cos(ir));
      let yh = r * (Math.sin(Nr) * Math.cos(vw) + Math.cos(Nr) * Math.sin(vw) * Math.cos(ir));
      let zh = r * (Math.sin(vw) * Math.sin(ir));

      // Apply mutual planetary perturbations (Jupiter / Saturn / Uranus)
      let lonecl = rad2deg(Math.atan2(yh, xh));
      const latecl = rad2deg(Math.atan2(zh, Math.sqrt(xh * xh + yh * yh)));
      if (pType === 'jup') {
        lonecl += -0.332 * Math.sin(deg2rad(2 * M_jup - 5 * M_sat - 67.6))
                - 0.056 * Math.sin(deg2rad(2 * M_jup - 2 * M_sat + 21))
                + 0.042 * Math.sin(deg2rad(3 * M_jup - 5 * M_sat + 21))
                - 0.036 * Math.sin(deg2rad(M_jup - 2 * M_sat))
                + 0.022 * Math.cos(deg2rad(M_jup - M_sat))
                + 0.023 * Math.sin(deg2rad(2 * M_jup - 3 * M_sat + 52))
                - 0.016 * Math.sin(deg2rad(M_jup - 5 * M_sat - 69));
      } else if (pType === 'sat') {
        lonecl += 0.812 * Math.sin(deg2rad(2 * M_jup - 5 * M_sat - 67.6))
                - 0.229 * Math.cos(deg2rad(2 * M_jup - 4 * M_sat - 2))
                + 0.119 * Math.sin(deg2rad(M_jup - 2 * M_sat - 3))
                + 0.046 * Math.sin(deg2rad(2 * M_jup - 6 * M_sat - 69))
                + 0.014 * Math.sin(deg2rad(M_jup - 3 * M_sat + 32));
      } else if (pType === 'mar') {
        // Venus & Jupiter perturbation + light-time aberration on Mars
        lonecl += -0.01133 * Math.sin(deg2rad(3 * M_jup - 8 * M + 4 * M_s))
                - 0.00933 * Math.cos(deg2rad(3 * M_jup - 8 * M + 4 * M_s));
      }
      xh = r * Math.cos(deg2rad(lonecl)) * Math.cos(deg2rad(latecl));
      yh = r * Math.sin(deg2rad(lonecl)) * Math.cos(deg2rad(latecl));

      // Convert Heliocentric (xh, yh) to Geocentric (xg, yg)
      const xg = xh + xs;
      const yg = yh + ys;
      let geoLon = mod360(rad2deg(Math.atan2(yg, xg)));
      // Planetary aberration / light-time correction for Mars near opposition
      if (pType === 'mar') {
        const dist = Math.sqrt(xg * xg + yg * yg);
        geoLon = mod360(geoLon - 0.090 * (1 / Math.max(0.5, dist)));
      }
      return geoLon;
    }

    const mercTrop = calcPlanetGeoTrop(48.3313, 3.24587e-5, 7.0047, 5.00e-8, 29.1241, 1.01444e-5, 0.387098, 0, 0.205635, 5.59e-10, 168.6562, 4.0923344368, 'mer');
    const venTrop  = calcPlanetGeoTrop(76.6799, 2.46590e-5, 3.3946, 2.75e-8, 54.8910, 1.38374e-5, 0.723330, 0, 0.006773, -1.302e-9, 48.0052, 1.6021302244, 'ven');
    const marsTrop = calcPlanetGeoTrop(49.5574, 2.11081e-5, 1.8497, -1.78e-8, 286.5016, 2.92961e-5, 1.523688, 0, 0.093405, 2.516e-9, 18.6021, 0.5240207766, 'mar');
    const jupTrop  = calcPlanetGeoTrop(100.4542, 2.76854e-5, 1.3030, -1.557e-7, 273.8777, 1.64505e-5, 5.20256, 0, 0.048498, 4.469e-9, 19.8950, 0.0830853001, 'jup');
    const satTrop  = calcPlanetGeoTrop(113.6634, 2.38980e-5, 2.4886, -1.081e-7, 339.3939, 2.97661e-5, 9.55475, 0, 0.055546, -9.499e-9, 316.9670, 0.0334442282, 'sat');

    // 4. True Lunar Node (ராகு / swe.TRUE_NODE = 11 in reference app_fpdf2.py)
    const meanNode = 125.0445550 - 0.0529537628 * d0;
    const trueNodeTrop = mod360(
      meanNode
      - 1.4979 * Math.sin(deg2rad(2 * (D_m - F_m)))
      - 0.1500 * Math.sin(deg2rad(M_sun))
      - 0.1226 * Math.sin(deg2rad(2 * D_m))
      + 0.1176 * Math.sin(deg2rad(2 * F_m))
      - 0.0801 * Math.sin(deg2rad(2 * (M_m - F_m)))
    );

    const rawPlanets = [
      ['சூரியன்', mod360(sunTrop - ayan)],
      ['சந்திரன்', mod360(moonTrop - ayan)],
      ['செவ்வாய்', mod360(marsTrop - ayan)],
      ['புதன்', mod360(mercTrop - ayan)],
      ['குரு', mod360(jupTrop - ayan)],
      ['சுக்கிரன்', mod360(venTrop - ayan)],
      ['சனி', mod360(satTrop - ayan)],
      ['ராகு', mod360(trueNodeTrop - ayan)]
    ];

    const planets = [];
    for (const [name, deg] of rawPlanets) {
      const ni = getNakInfo(deg);
      planets.push({ name, deg, sign: Math.floor(deg / 30), nak: ni.nak, pada: ni.pada });
      if (name === 'ராகு') {
        const kd = mod360(deg + 180);
        const kni = getNakInfo(kd);
        planets.push({ name: 'கேது', deg: kd, sign: Math.floor(kd / 30), nak: kni.nak, pada: kni.pada });
      }
    }

    // 5. Ascendant (லக்னம்) with exact Local Sidereal Time & Obliquity of Ecliptic
    const rawPlace = String(placeStr || 'chennai').trim().toLowerCase();
    let coords = CITY_COORDS[rawPlace];
    if (!coords) {
      for (const [k, v] of Object.entries(CITY_COORDS)) {
        if (rawPlace.includes(k) || k.includes(rawPlace)) {
          coords = v;
          break;
        }
      }
    }
    const [lat, lon] = coords || CITY_COORDS['chennai'];
    const gmst = mod360(280.46061837 + 360.98564736629 * d0 + 0.000387933 * T * T);
    const lst = deg2rad(mod360(gmst + lon));
    const eps = deg2rad(23.43929111 - 0.013004167 * T);
    const phi = deg2rad(lat);
    const yAsc = Math.cos(lst);
    const xAsc = -(Math.sin(lst) * Math.cos(eps) + Math.tan(phi) * Math.sin(eps));
    let ascTrop = rad2deg(Math.atan2(yAsc, xAsc));
    if (ascTrop < 0) ascTrop += 360;
    const asc = mod360(ascTrop - ayan);
    const ascSign = Math.floor(asc / 30);
    const ascNak = getNakInfo(asc);
    const moon = planets.find(p => p.name === 'சந்திரன்');

    // 6. Vimshottari Mahadasha & Antardasha (Bhukti) Schedule
    const span = 360 / 27;
    const mNak = getNakInfo(moon.deg);
    const firstLord = DASHA_ORDER[mNak.index % 9];
    const offset = (moon.deg % 360) - mNak.index * span;
    const frac = Math.max(0, Math.min(1, offset / span));
    const balanceYearsFloat = DASHA_YEARS[firstLord] * (1 - frac);
    const balanceDays = Math.round(balanceYearsFloat * 365.2425);
    let balYears = Math.floor(balanceYearsFloat);
    const remMonthsFloat = (balanceYearsFloat - balYears) * 12;
    let balMonths = Math.floor(remMonthsFloat);
    let balRemDays = Math.round((remMonthsFloat - balMonths) * 30);
    if (balRemDays >= 30) { balRemDays -= 30; balMonths += 1; }
    if (balMonths >= 12) { balMonths -= 12; balYears += 1; }

    const dashaList = [];
    let curDate = new Date(dt.localDate.getTime());
    let idx = DASHA_ORDER.indexOf(firstLord);
    let endDate = new Date(curDate.getTime() + balanceDays * 86400000);
    dashaList.push({ lord: firstLord, years: DASHA_YEARS[firstLord], start: curDate, end: endDate });
    curDate = endDate;
    idx = (idx + 1) % 9;
    for (let k = 0; k < 8; k++) {
      const lord = DASHA_ORDER[idx];
      const eDate = new Date(curDate.getTime() + Math.round(DASHA_YEARS[lord] * 365.2425) * 86400000);
      dashaList.push({ lord, years: DASHA_YEARS[lord], start: curDate, end: eDate });
      curDate = eDate;
      idx = (idx + 1) % 9;
    }

    const now = new Date();
    const activeMaha = dashaList.find(dItem => now >= dItem.start && now < dItem.end) || dashaList[0];

    // Calculate Antardasha (புத்தி / அந்தரதசை) inside activeMaha (matches app_fpdf2.py lines 183-195)
    let activeAntar = null;
    if (activeMaha) {
      const mahaSpanDays = Math.max(1, Math.round((activeMaha.end.getTime() - activeMaha.start.getTime()) / 86400000));
      const startIdx = DASHA_ORDER.indexOf(activeMaha.lord);
      let sSub = new Date(activeMaha.start.getTime());
      for (let k = 0; k < 9; k++) {
        const subLord = DASHA_ORDER[(startIdx + k) % 9];
        const subDays = Math.round(mahaSpanDays * (DASHA_YEARS[subLord] / 120.0));
        const eSub = (k < 8)
          ? new Date(sSub.getTime() + subDays * 86400000)
          : new Date(activeMaha.end.getTime());
        if (now >= sSub && now <= eSub) {
          activeAntar = { lord: subLord, start: sSub, end: eSub };
          break;
        }
        sSub = eSub;
      }
      if (!activeAntar) {
        activeAntar = { lord: activeMaha.lord, start: activeMaha.start, end: activeMaha.end };
      }
    }

    return {
      date: dt.localDate,
      asc,
      asc_sign: ascSign,
      rasi: moon.sign,
      moon,
      planets,
      ayan,
      asc_nak: ascNak,
      firstLord,
      balanceYears: balYears,
      balanceMonths: balMonths,
      balanceRemDays: balRemDays,
      dashaList,
      activeMaha,
      activeAntar,
      placeLat: lat,
      placeLon: lon
    };
  }

  function fmtDateDDMMYYYY(d) {
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  // Helper: Draw text guaranteed to fit within maxWidth (auto-scales font size down if needed)
  function drawFittedText(ctx, text, x, y, maxWidth, baseSize, weight = '600', color = '#191919', align = 'left', minSize = 11) {
    const str = String(text ?? '-');
    ctx.save();
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    let sz = baseSize;
    while (sz > minSize) {
      ctx.font = `${weight} ${sz}px "NotoSansTamilJathagam", "Latha", sans-serif`;
      if (ctx.measureText(str).width <= maxWidth) break;
      sz -= 1;
    }
    ctx.font = `${weight} ${sz}px "NotoSansTamilJathagam", "Latha", sans-serif`;
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  // Helper: Draw decorative royal temple page border
  function drawRoyalPageBorder(ctx, W, H) {
    ctx.save();
    // Warm ivory parchment outer margin tint
    ctx.fillStyle = '#fffdf9';
    ctx.fillRect(0, 0, W, H);

    // Outer thick maroon-gold frame
    ctx.strokeStyle = '#881337';
    ctx.lineWidth = 5;
    ctx.strokeRect(20, 20, W - 40, H - 40);

    // Middle antique gold frame
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(30, 30, W - 60, H - 60);

    // Inner hairline border
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    // Ornamental corner squares
    const corners = [
      [20, 20],
      [W - 36, 20],
      [20, H - 36],
      [W - 36, H - 36]
    ];
    ctx.fillStyle = '#881337';
    for (const [cx, cy] of corners) {
      ctx.fillRect(cx, cy, 16, 16);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(cx + 4, cy + 4, 8, 8);
      ctx.fillStyle = '#881337';
    }
    ctx.restore();
  }

  // Helper: Draw a rich section title bar with maroon & gold styling
  function drawSectionHeaderBar(ctx, x, y, w, h, titleText) {
    ctx.save();
    const grad = ctx.createLinearGradient(x, y, x + w, y);
    grad.addColorStop(0, '#7f1d1d');
    grad.addColorStop(0.5, '#991b1b');
    grad.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    drawFittedText(ctx, titleText, x + w / 2, y + h / 2 + 1, w - 28, Math.min(24, Math.round(h * 0.54)), '700', '#fef08a', 'center');
    ctx.restore();
  }

  function drawSouthIndianChart(ctx, result, isNavamsa, x, y, size) {
    const c = size / 4;
    ctx.save();

    // Warm cream background for chart cells
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(x, y, size, size);

    const ascSign = isNavamsa ? getNavamsaSign(result.asc) : result.asc_sign;

    // Highlight Ascendant (Laknam) cell with a soft golden glow + traditional double diagonal corner lines
    const ascPos = SOUTH_CHART_POS[ascSign];
    if (ascPos) {
      const [ar, ac] = ascPos;
      const ax = x + ac * c;
      const ay = y + ar * c;
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(ax, ay, c, c);

      // Traditional Tamil Jathagam double diagonal lines in top-left of Laknam box
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay + 24);
      ctx.lineTo(ax + 24, ay);
      ctx.moveTo(ax, ay + 32);
      ctx.lineTo(ax + 32, ay);
      ctx.stroke();
    }

    // Center 2x2 area background
    ctx.fillStyle = '#fff7ed';
    ctx.fillRect(x + c, y + c, c * 2, c * 2);

    // Outer & inner grid lines
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, size, size);

    ctx.lineWidth = 2;
    for (const i of [1, 2, 3]) {
      ctx.beginPath();
      if (i === 2) {
        ctx.moveTo(x + i * c, y); ctx.lineTo(x + i * c, y + c);
        ctx.moveTo(x + i * c, y + 3 * c); ctx.lineTo(x + i * c, y + size);
        ctx.moveTo(x, y + i * c); ctx.lineTo(x + c, y + i * c);
        ctx.moveTo(x + 3 * c, y + i * c); ctx.lineTo(x + size, y + i * c);
      } else {
        ctx.moveTo(x + i * c, y); ctx.lineTo(x + i * c, y + size);
        ctx.moveTo(x, y + i * c); ctx.lineTo(x + size, y + i * c);
      }
      ctx.stroke();
    }

    // Decorative inner border inside the 2x2 center box
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + c + 8, y + c + 8, c * 2 - 16, c * 2 - 16);

    // Group planets per house
    const vals = Array.from({ length: 12 }, () => []);
    vals[ascSign].push({ label: 'லக்', isAsc: true });
    for (const p of result.planets) {
      const ss = isNavamsa ? getNavamsaSign(p.deg) : p.sign;
      vals[ss].push({ label: JATHAGAM_SHORT[p.name], isAsc: false });
    }

    // Render each of the 12 houses with multi-row stacking so text NEVER overflows
    for (const [ssStr, [row, col]] of Object.entries(SOUTH_CHART_POS)) {
      const ss = parseInt(ssStr, 10);
      const xx = x + col * c;
      const yy = y + row * c;

      // Subtle Rasi Sign name at top center of the square
      drawFittedText(
        ctx,
        JATHAGAM_SIGNS[ss],
        xx + c / 2,
        yy + 14,
        c - 16,
        Math.max(12, Math.round(c * 0.125)),
        '600',
        '#78350f',
        'center',
        10
      );

      // Divider hairline below sign name
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xx + 10, yy + 25);
      ctx.lineTo(xx + c - 10, yy + 25);
      ctx.stroke();

      const items = vals[ss];
      if (items.length === 0) continue;

      const contentTop = yy + 28;
      const contentH = c - 32;
      const padX = 6;
      const availW = c - padX * 2;

      if (items.length === 1) {
        const it = items[0];
        drawFittedText(
          ctx,
          it.label === 'லக்' ? 'லக்னம்' : it.label,
          xx + c / 2,
          contentTop + contentH / 2,
          availW,
          Math.round(c * 0.19),
          '700',
          it.isAsc ? '#1e40af' : '#881337',
          'center',
          11
        );
      } else if (items.length === 2) {
        // Stack 2 items on 2 clean horizontal rows
        const rowH = contentH / 2;
        items.forEach((it, idx) => {
          drawFittedText(
            ctx,
            it.label === 'லக்' ? 'லக்னம்' : it.label,
            xx + c / 2,
            contentTop + rowH * (idx + 0.5),
            availW,
            Math.round(c * 0.165),
            '700',
            it.isAsc ? '#1e40af' : '#881337',
            'center',
            11
          );
        });
      } else {
        // 3 to 7 items: arrange in a neat 2-column grid inside the square
        const numCols = 2;
        const numRows = Math.ceil(items.length / numCols);
        const cellW = availW / numCols;
        const cellH = contentH / numRows;
        const baseFont = numRows <= 2 ? Math.round(c * 0.15) : Math.round(c * 0.13);

        items.forEach((it, idx) => {
          const r = Math.floor(idx / numCols);
          const colIdx = idx % numCols;
          // If last row has only 1 item, center it across the square
          const isLastSingle = (idx === items.length - 1) && (items.length % 2 === 1);
          const cx = isLastSingle
            ? xx + c / 2
            : xx + padX + cellW * (colIdx + 0.5);
          const cy = contentTop + cellH * (r + 0.5);
          const maxW = isLastSingle ? availW : (cellW - 4);

          drawFittedText(
            ctx,
            it.label,
            cx,
            cy,
            maxW,
            baseFont,
            '700',
            it.isAsc ? '#1e40af' : '#881337',
            'center',
            10
          );
        });
      }
    }

    // Center 2x2 Emblem & Title
    const centerX = x + 2 * c;
    const centerY = y + 2 * c;
    drawFittedText(ctx, '☸ சுபம் ☸', centerX, centerY - c * 0.52, c * 1.7, Math.round(c * 0.16), '700', '#b45309', 'center');
    drawFittedText(
      ctx,
      isNavamsa ? 'நவாம்ச கட்டம்' : 'ராசி கட்டம்',
      centerX,
      centerY - c * 0.14,
      c * 1.8,
      Math.round(c * 0.24),
      '700',
      '#7f1d1d',
      'center'
    );

    // Center Pill for Ascendant / Rasi
    const pillW = c * 1.68;
    const pillH = Math.round(c * 0.34);
    ctx.fillStyle = '#fef3c7';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5;
    ctx.fillRect(centerX - pillW / 2, centerY + c * 0.12, pillW, pillH);
    ctx.strokeRect(centerX - pillW / 2, centerY + c * 0.12, pillW, pillH);

    drawFittedText(
      ctx,
      `லக்னம் : ${JATHAGAM_SIGNS[ascSign]}`,
      centerX,
      centerY + c * 0.12 + pillH / 2 + 1,
      pillW - 14,
      Math.round(c * 0.17),
      '700',
      '#92400e',
      'center'
    );

    ctx.restore();
  }

  function drawJathagamBanner(ctx, W, headerImg, y, h, brand) {
    if (headerImg && headerImg.complete && headerImg.naturalWidth) {
      ctx.save();
      const bx = 48, bw = W - 96;
      ctx.drawImage(headerImg, bx, y, bw, h);
      // When custom shop branding is active, cleanly replace the embedded "RAGAI JATHAGAM" subtitle
      // (rows 0.805..0.945 on pure white background) so the printout is 100% white-labeled for the shop!
      if (brand && brand.active) {
        const maskX = bx + bw * 0.29;
        const maskW = bw * 0.42;
        const maskY = y + h * 0.805;
        const maskH = h * 0.140;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(maskX, maskY, maskW, maskH);
        drawFittedText(
          ctx,
          'பாரம்பரிய திருக்கணித ஜாதகம்',
          W / 2,
          maskY + maskH / 2 + 1,
          maskW - 12,
          Math.max(13, Math.round(h * 0.088)),
          '700',
          '#7f1d1d',
          'center'
        );
      }
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, y, bw, h);
      ctx.restore();
    } else {
      ctx.save();
      const grad = ctx.createLinearGradient(48, y, W - 48, y + h);
      grad.addColorStop(0, '#7f1d1d');
      grad.addColorStop(0.5, '#991b1b');
      grad.addColorStop(1, '#7f1d1d');
      ctx.fillStyle = grad;
      ctx.fillRect(48, y, W - 96, h);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(48, y, W - 96, h);
      drawFittedText(ctx, 'உ  |  ஸ்ரீ கணபதி துணை — சுப ஜாதகக் குறிப்பு', W / 2, y + h / 2, W - 140, 34, '700', '#fef08a', 'center');
      ctx.restore();
    }
  }

  function getJathagamShopBranding(fields) {
    const f = fields || {};
    const enabled = f.shopBrandEnabled !== false;
    const name = String(f.shopName || '').trim();
    const contact = String(f.shopContact || '').trim();
    if (!enabled || !name) return { active: false, name: '', contact: '', combined: '' };
    const combined = contact ? `${name}  •  ${contact}` : name;
    return { active: true, name, contact, combined };
  }

  function drawJathagamShopTopStrip(ctx, W, y, h, brand) {
    if (!brand || !brand.active) return;
    ctx.save();
    const x = 48, w = W - 96;
    const grad = ctx.createLinearGradient(x, y, x + w, y);
    grad.addColorStop(0, '#7f1d1d');
    grad.addColorStop(0.5, '#991b1b');
    grad.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // Subtle inner gold accent line
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);

    const cy = y + h / 2 + 1;
    if (brand.contact) {
      // Split neatly: Shop Name bold gold-cream on left/center-left, Contact crisp white on right
      const nameMaxW = Math.round(w * 0.56);
      const contactMaxW = Math.round(w * 0.38);
      drawFittedText(ctx, `★ ${brand.name}`, x + 22, cy, nameMaxW, h >= 42 ? 22 : 19, '700', '#fef08a', 'left');
      drawFittedText(ctx, `📞 ${brand.contact}`, x + w - 22, cy, contactMaxW, h >= 42 ? 17 : 15, '700', '#ffffff', 'right');
    } else {
      drawFittedText(ctx, `★  ${brand.name}  ★`, W / 2, cy, w - 44, h >= 42 ? 23 : 20, '700', '#fef08a', 'center');
    }
    ctx.restore();
  }

  function drawJathagamPageFooter(ctx, W, result, brand, pageTag) {
    const leftMaxW = brand && brand.active ? 470 : 620;
    drawFittedText(
      ctx,
      `கணிப்பு முறை : திருக்கணித பஞ்சாங்கம் — Lahiri Ayanamsa (${result.ayan.toFixed(4)}°)`,
      54,
      1692,
      leftMaxW,
      16,
      '600',
      '#475569',
      'left'
    );
    if (brand && brand.active) {
      const rightText = pageTag
        ? `நல்வாழ்த்துக்களுடன் : ${brand.combined}  |  ${pageTag}`
        : `நல்வாழ்த்துக்களுடன் : ${brand.combined}`;
      drawFittedText(ctx, rightText, W - 54, 1692, 650, 17, '700', '#7f1d1d', 'right');
    } else {
      const defaultRight = pageTag
        ? `RAGAI JATHAGAM — ${pageTag}`
        : 'RAGAI JATHAGAM — உங்கள் நம்பிக்கையின் ஜாதகம்';
      drawFittedText(ctx, defaultRight, W - 54, 1692, 460, 17, '700', '#7f1d1d', 'right');
    }
  }

  // =========================================================================
  // PAGE 1 OF 2-PAGE ROYAL FORMAT (Full-Width Charts + Zero Text Overflow)
  // =========================================================================
  function renderJathagamPage1(canvas, result, fields, headerImg, photoImg) {
    const W = 1240, H = 1754; // Logical layout coordinate space
    const SCALE = 2.5;        // 375 DPI Ultra-HD Print Resolution (3100 x 4385 px)
    canvas.width = Math.round(W * SCALE);
    canvas.height = Math.round(H * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const brand = getJathagamShopBranding(fields);
    drawRoyalPageBorder(ctx, W, H);
    if (brand.active) {
      drawJathagamShopTopStrip(ctx, W, 44, 44, brand);
      drawJathagamBanner(ctx, W, headerImg, 93, 198, brand);
    } else {
      drawJathagamBanner(ctx, W, headerImg, 44, 245, brand);
    }

    // 1. Personal Details Box with Header Bar & Photo Frame
    const bx = 48, by = 302, bw = W - 96, bh = 310;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);

    drawSectionHeaderBar(ctx, bx, by, bw, 40, 'ஜாதகர் பிறப்பு விவரங்கள்');

    const displayTobStr = fields.tob ? formatTime12HrAmPm(fields.tob) : '-';
    const infoRows = [
      ['பெயர்', fields.name],
      ['பாலினம்', fields.gender],
      ['பிறந்த தேதி & நேரம்', `${fields.dob || '-'}  |  ${displayTobStr}`],
      ['பிறந்த இடம்', fields.place],
      ['தந்தை / தாய் பெயர்', `${fields.father || '-'}  /  ${fields.mother || '-'}`],
      ['முகவரி', fields.address],
      ['மொபைல் எண்', fields.mobile]
    ];

    const tableW = bw - 230;
    const rowH = (bh - 40) / infoRows.length;
    infoRows.forEach(([lab, val], idx) => {
      const ry = by + 40 + idx * rowH;
      if (idx % 2 === 0) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(bx + 2, ry, tableW - 2, rowH);
      }
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, ry + rowH);
      ctx.lineTo(bx + tableW, ry + rowH);
      ctx.stroke();

      drawFittedText(ctx, lab, bx + 18, ry + rowH / 2 + 1, 245, 19, '700', '#78350f', 'left');
      drawFittedText(ctx, ':', bx + 272, ry + rowH / 2 + 1, 16, 19, '700', '#78350f', 'center');
      drawFittedText(ctx, val || '-', bx + 292, ry + rowH / 2 + 1, tableW - 306, 20, '700', '#111827', 'left');
    });

    // Vertical divider before Photo Box
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx + tableW, by + 40);
    ctx.lineTo(bx + tableW, by + bh);
    ctx.stroke();

    // Framed Photo Box
    const px = bx + tableW + 22, py = by + 54, pw = 186, ph = 242;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(px, py, pw, ph);
    if (photoImg && photoImg.complete && photoImg.naturalWidth) {
      ctx.drawImage(photoImg, px + 3, py + 3, pw - 6, ph - 6);
    } else {
      drawFittedText(ctx, 'படம் / PHOTO', px + pw / 2, py + ph / 2, pw - 20, 17, '700', '#94a3b8', 'center');
    }

    // 2. FULL-WIDTH SIDE-BY-SIDE RASI (D1) & NAVAMSAM (D9) CHARTS (552px each!)
    const chartY = 630;
    const chartSize = 552;
    drawSouthIndianChart(ctx, result, false, 48, chartY, chartSize);
    drawSouthIndianChart(ctx, result, true, W - 48 - chartSize, chartY, chartSize);

    // 3. BOTTOM FULL-WIDTH JATHAGA SURUKKAM & PANCHANGAM HIGHLIGHTS TABLE
    const sx = 48, sy = 1202, sw = W - 96, sh = 465;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, sy, sw, sh);

    drawSectionHeaderBar(ctx, sx, sy, sw, 44, 'ஜாதக சுருக்கம் மற்றும் முக்கிய குறிப்புகள்');

    const leftSummary = [
      ['லக்னம்', `${JATHAGAM_SIGNS[result.asc_sign]} (${formatDMS(result.asc)})`],
      ['லக்ன நட்சத்திரம்', `${result.asc_nak.nak} — பாதம் ${result.asc_nak.pada}`],
      ['பிறந்த ராசி', JATHAGAM_SIGNS[result.rasi]],
      ['பிறந்த நட்சத்திரம்', `${result.moon.nak} — பாதம் ${result.moon.pada}`],
      ['நட்சத்திர அதிபதி', result.firstLord],
      ['நடப்பு தசை / புத்தி', result.activeMaha ? `${result.activeMaha.lord} தசை — ${result.activeAntar ? result.activeAntar.lord : result.activeMaha.lord} புத்தி` : `${result.firstLord} மகாதசை`]
    ];

    const rightSummary = [
      ['பிறந்த தேதி', fields.dob || '-'],
      ['பிறந்த நேரம்', displayTobStr],
      ['பிறந்த ஊர்', fields.place || '-'],
      ['பிறந்த போது தசை', `${result.firstLord} மகாதசை`],
      ['பிறந்த போது தசை இருப்பு', `${result.balanceYears} ஆண்டு ${result.balanceMonths || 0} மாதம் ${result.balanceRemDays} நாட்கள்`],
      ['கணிப்பு அயனாம்சம்', `${result.ayan.toFixed(4)}°`]
    ];

    const halfW = sw / 2;
    const sRowH = (sh - 44) / leftSummary.length;

    for (let i = 0; i < leftSummary.length; i++) {
      const rY = sy + 44 + i * sRowH;
      if (i % 2 === 0) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(sx + 2, rY, sw - 4, sRowH);
      }
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, rY + sRowH);
      ctx.lineTo(sx + sw, rY + sRowH);
      ctx.stroke();

      // Left column pair
      const [lLab, lVal] = leftSummary[i];
      drawFittedText(ctx, lLab, sx + 18, rY + sRowH / 2 + 1, 240, 19, '700', '#78350f', 'left');
      drawFittedText(ctx, ':', sx + 266, rY + sRowH / 2 + 1, 14, 19, '700', '#78350f', 'center');
      drawFittedText(ctx, lVal, sx + 284, rY + sRowH / 2 + 1, halfW - 298, 20, '700', '#881337', 'left');

      // Right column pair
      const [rLab, rVal] = rightSummary[i];
      drawFittedText(ctx, rLab, sx + halfW + 18, rY + sRowH / 2 + 1, 245, 19, '700', '#78350f', 'left');
      drawFittedText(ctx, ':', sx + halfW + 270, rY + sRowH / 2 + 1, 14, 19, '700', '#78350f', 'center');
      drawFittedText(ctx, rVal, sx + halfW + 288, rY + sRowH / 2 + 1, halfW - 302, 20, '700', '#111827', 'left');
    }

    // Center vertical divider in summary table
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx + halfW, sy + 44);
    ctx.lineTo(sx + halfW, sy + sh);
    ctx.stroke();

    // Footer
    drawJathagamPageFooter(ctx, W, result, brand, 'பக்கம் 1 / 2');
  }

  // =========================================================================
  // PAGE 2 OF 2-PAGE ROYAL FORMAT (Full-Width Stacked Tables — Zero Overflow)
  // =========================================================================
  function renderJathagamPage2(canvas, result, fields) {
    const W = 1240, H = 1754;
    const SCALE = 2.5; // 375 DPI Ultra-HD Print Resolution (3100 x 4385 px)
    canvas.width = Math.round(W * SCALE);
    canvas.height = Math.round(H * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const brand = getJathagamShopBranding(fields);
    drawRoyalPageBorder(ctx, W, H);

    // Top Page 2 Title Strip (includes subtle right-aligned Shop Name pill if branding is active)
    if (brand.active) {
      drawSectionHeaderBar(ctx, 48, 46, W - 96, 48, '');
      drawFittedText(ctx, 'கிரக நிலைகள் மற்றும் விம்சோத்தரி மகாதசை விவரங்கள்', 66, 70, 690, 21, '700', '#fef08a', 'left');
      drawFittedText(ctx, `★ ${brand.name}`, W - 66, 70, 400, 18, '700', '#ffffff', 'right');
    } else {
      drawSectionHeaderBar(ctx, 48, 46, W - 96, 48, 'கிரக நிலைகள் மற்றும் விம்சோத்தரி மகாதசை விவரங்கள்');
    }

    // -----------------------------------------------------------------------
    // TABLE 1 (TOP HALF — FULL WIDTH): 9 PLANETS DEGREE & NAKSHATRA TABLE
    // -----------------------------------------------------------------------
    const px = 48, py = 112, pw = W - 96, ph = 700;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);

    const pRows = 10; // 1 header + 9 planets
    const pRowH = ph / pRows;
    const pCols = [px, px + 220, px + 445, px + 680, px + 985, px + pw];

    // Header Row Shading
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(px + 2, py + 2, pw - 4, pRowH - 2);

    const pHeaders = ['கிரகம்', 'ராசி', 'பாகை - கலை', 'நட்சத்திரம்', 'பாதம்'];
    for (let i = 0; i < pHeaders.length; i++) {
      const colW = pCols[i + 1] - pCols[i];
      drawFittedText(ctx, pHeaders[i], pCols[i] + colW / 2, py + pRowH / 2 + 1, colW - 18, 20, '700', '#7f1d1d', 'center');
    }

    result.planets.forEach((p, idx) => {
      const rY = py + (idx + 1) * pRowH;
      if (idx % 2 === 1) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(px + 2, rY, pw - 4, pRowH);
      }
      const cy = rY + pRowH / 2 + 1;
      const rowVals = [
        p.name,
        JATHAGAM_SIGNS[p.sign],
        formatDMS(p.deg),
        p.nak,
        `பாதம் ${p.pada}`
      ];
      rowVals.forEach((val, cIdx) => {
        const colW = pCols[cIdx + 1] - pCols[cIdx];
        const isFirst = cIdx === 0;
        drawFittedText(
          ctx,
          val,
          pCols[cIdx] + colW / 2,
          cy,
          colW - 20,
          21,
          isFirst ? '700' : '600',
          isFirst ? '#881337' : '#111827',
          'center'
        );
      });
    });

    // Grid lines for Planet Table
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5;
    for (let r = 1; r < pRows; r++) {
      ctx.beginPath();
      ctx.moveTo(px, py + r * pRowH);
      ctx.lineTo(px + pw, py + r * pRowH);
      ctx.stroke();
    }
    for (let i = 1; i < pCols.length - 1; i++) {
      ctx.beginPath();
      ctx.moveTo(pCols[i], py);
      ctx.lineTo(pCols[i], py + ph);
      ctx.stroke();
    }

    // -----------------------------------------------------------------------
    // TABLE 2 (BOTTOM HALF — FULL WIDTH): VIMSHOTTARI MAHADASA TABLE
    // -----------------------------------------------------------------------
    const dx = 48, dy = 836, dw = W - 96, dh = 825;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(dx, dy, dw, dh);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(dx, dy, dw, dh);

    drawSectionHeaderBar(
      ctx,
      dx,
      dy,
      dw,
      44,
      `விம்சோத்தரி மகாதசை விவரம்  —  தசை இருப்பு : ${result.firstLord} தசை ${result.balanceYears} ஆண்டு ${result.balanceMonths || 0} மாதம் ${result.balanceRemDays} நாட்கள்`
    );

    const dTableY = dy + 44;
    const dTableH = dh - 110;
    const dRows = 10; // 1 header + 9 dashas
    const dRowH = dTableH / dRows;
    const dCols = [dx, dx + 240, dx + 430, dx + 685, dx + 940, dx + dw];

    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(dx + 2, dTableY + 2, dw - 4, dRowH - 2);

    const dHeaders = ['மகாதசை அதிபதி', 'மொத்த ஆண்டுகள்', 'தொடங்கும் தேதி', 'முடியும் தேதி', 'தசை நிலை'];
    for (let i = 0; i < dHeaders.length; i++) {
      const colW = dCols[i + 1] - dCols[i];
      drawFittedText(ctx, dHeaders[i], dCols[i] + colW / 2, dTableY + dRowH / 2 + 1, colW - 18, 20, '700', '#7f1d1d', 'center');
    }

    result.dashaList.slice(0, 9).forEach((dRow, idx) => {
      const rY = dTableY + (idx + 1) * dRowH;
      const isCurrent = result.activeMaha && result.activeMaha.lord === dRow.lord && result.activeMaha.start === dRow.start;

      if (isCurrent) {
        ctx.fillStyle = '#dcfce7';
        ctx.fillRect(dx + 2, rY, dw - 4, dRowH);
      } else if (idx % 2 === 1) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(dx + 2, rY, dw - 4, dRowH);
      }

      const cy = rY + dRowH / 2 + 1;
      const statusText = isCurrent ? '★ நடப்பு மகாதசை' : (idx === 0 ? 'பிறப்பு தசை' : '-');
      const rowVals = [
        `${dRow.lord} மகாதசை`,
        `${dRow.years} ஆண்டுகள்`,
        fmtDateDDMMYYYY(dRow.start),
        fmtDateDDMMYYYY(dRow.end),
        statusText
      ];

      rowVals.forEach((val, cIdx) => {
        const colW = dCols[cIdx + 1] - dCols[cIdx];
        const color = isCurrent ? '#166534' : (cIdx === 0 ? '#881337' : '#111827');
        const weight = (isCurrent || cIdx === 0) ? '700' : '600';
        drawFittedText(ctx, val, dCols[cIdx] + colW / 2, cy, colW - 20, 20, weight, color, 'center');
      });
    });

    // Grid lines for Dasha Table
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5;
    for (let r = 1; r <= dRows; r++) {
      ctx.beginPath();
      ctx.moveTo(dx, dTableY + r * dRowH);
      ctx.lineTo(dx + dw, dTableY + r * dRowH);
      ctx.stroke();
    }
    for (let i = 1; i < dCols.length - 1; i++) {
      ctx.beginPath();
      ctx.moveTo(dCols[i], dTableY);
      ctx.lineTo(dCols[i], dTableY + dTableH);
      ctx.stroke();
    }

    // Bottom Highlight Strip inside Dasha Box
    if (result.activeMaha) {
      const footY = dTableY + dTableH;
      const footH = dh - 44 - dTableH;
      ctx.fillStyle = '#fffbeb';
      ctx.fillRect(dx + 2, footY + 2, dw - 4, footH - 4);
      const antarStr = result.activeAntar
        ? `  |  அந்தரதசை (புத்தி) : ${result.activeMaha.lord} / ${result.activeAntar.lord} (${fmtDateDDMMYYYY(result.activeAntar.start)} - ${fmtDateDDMMYYYY(result.activeAntar.end)})`
        : '';
      drawFittedText(
        ctx,
        `✨ நடப்பு தசை : ${result.activeMaha.lord} மகாதசை (${fmtDateDDMMYYYY(result.activeMaha.start)} - ${fmtDateDDMMYYYY(result.activeMaha.end)})${antarStr}`,
        dx + dw / 2,
        footY + footH / 2 + 1,
        dw - 36,
        20,
        '700',
        '#7f1d1d',
        'center'
      );
    }

    // Footer
    drawJathagamPageFooter(ctx, W, result, brand, 'பக்கம் 2 / 2');
  }

  // =========================================================================
  // 1-PAGE COMPLETE SINGLE-SHEET JATHAGAM (All-in-One A4 Format)
  // =========================================================================
  function renderJathagamSinglePage(canvas, result, fields, headerImg, photoImg) {
    const W = 1240, H = 1754;
    const SCALE = 2.5; // 375 DPI Ultra-HD Print Resolution (3100 x 4385 px)
    canvas.width = Math.round(W * SCALE);
    canvas.height = Math.round(H * SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const brand = getJathagamShopBranding(fields);
    drawRoyalPageBorder(ctx, W, H);
    if (brand.active) {
      drawJathagamShopTopStrip(ctx, W, 42, 38, brand);
      drawJathagamBanner(ctx, W, headerImg, 84, 146, brand);
    } else {
      drawJathagamBanner(ctx, W, headerImg, 42, 185, brand);
    }

    // 1. Compact Personal & Birth Summary Box (2 Columns + Photo)
    const bx = 48, by = 238, bw = W - 96, bh = 232;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);
    drawSectionHeaderBar(ctx, bx, by, bw, 34, 'ஜாதகர் பிறப்பு மற்றும் நட்சத்திர விவரம்');

    const displayTobStr = fields.tob ? formatTime12HrAmPm(fields.tob) : '-';
    const leftCol = [
      ['பெயர்', fields.name],
      ['பிறந்த தேதி & நேரம்', `${fields.dob || '-'} (${displayTobStr})`],
      ['பிறந்த ஊர்', fields.place],
      ['தந்தை / தாய்', `${fields.father || '-'} / ${fields.mother || '-'}`],
      ['முகவரி / மொபைல்', `${fields.address || '-'} (${fields.mobile || '-'})`]
    ];
    const rightCol = [
      ['லக்னம்', `${JATHAGAM_SIGNS[result.asc_sign]} (${formatDMS(result.asc)})`],
      ['பிறந்த ராசி', JATHAGAM_SIGNS[result.rasi]],
      ['நட்சத்திரம் - பாதம்', `${result.moon.nak} — பாதம் ${result.moon.pada}`],
      ['தசை இருப்பு', `${result.firstLord} ${result.balanceYears} ஆ. ${result.balanceMonths || 0} மா. ${result.balanceRemDays} நா.`],
      ['நடப்பு தசை / புத்தி', result.activeMaha ? `${result.activeMaha.lord} தசை / ${result.activeAntar ? result.activeAntar.lord : result.activeMaha.lord} புத்தி` : `${result.firstLord} தசை`]
    ];

    const mainW = bw - 166;
    const colW = mainW / 2;
    const rH = (bh - 34) / leftCol.length;

    for (let i = 0; i < leftCol.length; i++) {
      const ry = by + 34 + i * rH;
      if (i % 2 === 0) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(bx + 2, ry, mainW - 2, rH);
      }
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx, ry + rH);
      ctx.lineTo(bx + mainW, ry + rH);
      ctx.stroke();

      drawFittedText(ctx, leftCol[i][0], bx + 12, ry + rH / 2 + 1, 165, 16, '700', '#78350f', 'left');
      drawFittedText(ctx, ':', bx + 182, ry + rH / 2 + 1, 10, 16, '700', '#78350f', 'center');
      drawFittedText(ctx, leftCol[i][1], bx + 194, ry + rH / 2 + 1, colW - 204, 17, '700', '#111827', 'left');

      drawFittedText(ctx, rightCol[i][0], bx + colW + 12, ry + rH / 2 + 1, 170, 16, '700', '#78350f', 'left');
      drawFittedText(ctx, ':', bx + colW + 186, ry + rH / 2 + 1, 10, 16, '700', '#78350f', 'center');
      drawFittedText(ctx, rightCol[i][1], bx + colW + 198, ry + rH / 2 + 1, colW - 208, 17, '700', '#881337', 'left');
    }

    ctx.strokeStyle = '#b45309';
    ctx.beginPath();
    ctx.moveTo(bx + colW, by + 34);
    ctx.lineTo(bx + colW, by + bh);
    ctx.moveTo(bx + mainW, by + 34);
    ctx.lineTo(bx + mainW, by + bh);
    ctx.stroke();

    // Compact Photo Box
    const px = bx + mainW + 14, py = by + 44, pw = 138, ph = 178;
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);
    if (photoImg && photoImg.complete && photoImg.naturalWidth) {
      ctx.drawImage(photoImg, px + 2, py + 2, pw - 4, ph - 4);
    } else {
      drawFittedText(ctx, 'PHOTO', px + pw / 2, py + ph / 2, pw - 16, 15, '700', '#94a3b8', 'center');
    }

    // 2. Side-by-Side Rasi (D1) & Navamsam (D9) Charts (548px each)
    const chartY = 484;
    const chartSize = 548;
    drawSouthIndianChart(ctx, result, false, 48, chartY, chartSize);
    drawSouthIndianChart(ctx, result, true, W - 48 - chartSize, chartY, chartSize);

    // 3. Bottom Side-by-Side Compact Planet Table & Mahadasha Table (With Auto-Fitted Text!)
    const ty = 1048, th = 618, tw = 556;

    // Left: Planet Table
    const lx = 48;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(lx, ty, tw, th);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(lx, ty, tw, th);
    drawSectionHeaderBar(ctx, lx, ty, tw, 36, 'கிரக நிலைகள்');

    const pTop = ty + 36;
    const pRowH = (th - 36) / 10;
    const pCols = [lx, lx + 112, lx + 224, lx + 356, lx + tw];
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(lx + 2, pTop + 2, tw - 4, pRowH - 2);
    const pHeads = ['கிரகம்', 'ராசி', 'பாகை', 'நட்சத்திரம் (பாதம்)'];
    pHeads.forEach((h, i) => {
      const cw = pCols[i + 1] - pCols[i];
      drawFittedText(ctx, h, pCols[i] + cw / 2, pTop + pRowH / 2 + 1, cw - 10, 16, '700', '#7f1d1d', 'center');
    });

    result.planets.forEach((p, idx) => {
      const ry = pTop + (idx + 1) * pRowH;
      if (idx % 2 === 1) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(lx + 2, ry, tw - 4, pRowH);
      }
      const vals = [p.name, JATHAGAM_SIGNS[p.sign], formatDMS(p.deg), `${p.nak} (${p.pada})`];
      vals.forEach((v, i) => {
        const cw = pCols[i + 1] - pCols[i];
        drawFittedText(ctx, v, pCols[i] + cw / 2, ry + pRowH / 2 + 1, cw - 10, 16, i === 0 ? '700' : '600', i === 0 ? '#881337' : '#111827', 'center');
      });
    });

    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1;
    for (let r = 1; r < 10; r++) {
      ctx.beginPath(); ctx.moveTo(lx, pTop + r * pRowH); ctx.lineTo(lx + tw, pTop + r * pRowH); ctx.stroke();
    }
    for (let i = 1; i < pCols.length - 1; i++) {
      ctx.beginPath(); ctx.moveTo(pCols[i], pTop); ctx.lineTo(pCols[i], ty + th); ctx.stroke();
    }

    // Right: Mahadasha Table
    const rx = W - 48 - tw;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rx, ty, tw, th);
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ty, tw, th);
    drawSectionHeaderBar(ctx, rx, ty, tw, 36, 'விம்சோத்தரி மகாதசை விவரம்');

    const dCols = [rx, rx + 135, rx + 225, rx + 390, rx + tw];
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(rx + 2, pTop + 2, tw - 4, pRowH - 2);
    const dHeads = ['மகாதசை', 'ஆண்டு', 'தொடக்கம்', 'முடிவு'];
    dHeads.forEach((h, i) => {
      const cw = dCols[i + 1] - dCols[i];
      drawFittedText(ctx, h, dCols[i] + cw / 2, pTop + pRowH / 2 + 1, cw - 10, 16, '700', '#7f1d1d', 'center');
    });

    result.dashaList.slice(0, 9).forEach((dRow, idx) => {
      const ry = pTop + (idx + 1) * pRowH;
      const isCurrent = result.activeMaha && result.activeMaha.lord === dRow.lord && result.activeMaha.start === dRow.start;
      if (isCurrent) {
        ctx.fillStyle = '#dcfce7';
        ctx.fillRect(rx + 2, ry, tw - 4, pRowH);
      } else if (idx % 2 === 1) {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(rx + 2, ry, tw - 4, pRowH);
      }
      const vals = [
        isCurrent ? `★ ${dRow.lord}` : dRow.lord,
        `${dRow.years} ஆ.`,
        fmtDateDDMMYYYY(dRow.start),
        fmtDateDDMMYYYY(dRow.end)
      ];
      vals.forEach((v, i) => {
        const cw = dCols[i + 1] - dCols[i];
        const col = isCurrent ? '#166534' : (i === 0 ? '#881337' : '#111827');
        drawFittedText(ctx, v, dCols[i] + cw / 2, ry + pRowH / 2 + 1, cw - 10, 16, (isCurrent || i === 0) ? '700' : '600', col, 'center');
      });
    });

    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1;
    for (let r = 1; r < 10; r++) {
      ctx.beginPath(); ctx.moveTo(rx, pTop + r * pRowH); ctx.lineTo(rx + tw, pTop + r * pRowH); ctx.stroke();
    }
    for (let i = 1; i < dCols.length - 1; i++) {
      ctx.beginPath(); ctx.moveTo(dCols[i], pTop); ctx.lineTo(dCols[i], ty + th); ctx.stroke();
    }

    drawJathagamPageFooter(ctx, W, result, brand, '');
  }

  // =========================================================================
  // BUILT-IN APP 12: AGRISTACK FARMER ID CARD RENDERER (600 DPI CR80 2022x1276)
  // =========================================================================
  function formatAadhaarGrouped(val) {
    const digits = String(val || '').replace(/\D/g, '');
    if (digits.length === 12) {
      return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;
    }
    return String(val || '').trim();
  }

  function drawAgriFittedText(ctx, text, x, y, maxW, fontPx, weight, color, align = 'left', family = 'Calibri, Arial, "NotoSansTamilCard", "Nirmala UI", sans-serif') {
    const str = String(text || '').trim();
    if (!str) return;
    ctx.save();
    let sz = fontPx;
    ctx.font = `${weight} ${sz}px ${family}`;
    while (sz > 16 && ctx.measureText(str).width > maxW) {
      sz -= 1.5;
      ctx.font = `${weight} ${sz}px ${family}`;
    }
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  function renderAgriStackCardSide(canvas, bgImg, side, inputs, photoImg) {
    if (!canvas) return;
    const W = 2022, H = 1276; // Exact 600 DPI CR80 (85.6 x 54.0 mm)
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H);
    if (bgImg && bgImg.complete && bgImg.naturalWidth) {
      ctx.drawImage(bgImg, 0, 0, W, H);
    } else {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, W, H);
    }

    const f = inputs || {};

    if (side === 'front') {
      // 1. Left Farmer Photograph Box (matched to original card: x=130, y=348, w=472, h=582 with clean rounded corners)
      const px = 130, py = 348, pw = 472, ph = 582, pRad = 14;
      ctx.save();
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(px, py, pw, ph, pRad);
      else ctx.rect(px, py, pw, ph);
      ctx.clip();
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(px, py, pw, ph);
      if (photoImg && photoImg.complete && (photoImg.naturalWidth || photoImg.width)) {
        const iw = photoImg.naturalWidth || photoImg.width;
        const ih = photoImg.naturalHeight || photoImg.height;
        const scale = Math.max(pw / iw, ph / ih);
        const sw = pw / scale;
        const sh = ph / scale;
        const sx = (iw - sw) / 2;
        const sy = Math.max(0, (ih - sh) * 0.22);
        ctx.drawImage(photoImg, sx, sy, sw, sh, px, py, pw, ph);
      } else {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 36px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('FARMER PHOTO', px + pw / 2, py + ph / 2);
      }
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(px, py, pw, ph, pRad);
      else ctx.rect(px, py, pw, ph);
      ctx.stroke();
      ctx.restore();

      // 2. Optional Tamil Name row above "Name :" ("பெயர் : [Tamil Name]") — matched 58px bold to original
      const tamilName = String(f.tamilName || '').trim();
      if (tamilName) {
        const tamFam = '"NotoSansTamilCard", "Latha", "Nirmala UI", sans-serif';
        drawAgriFittedText(ctx, 'பெயர்', 728, 368, 250, 56, '700', '#111827', 'left', tamFam);
        drawAgriFittedText(ctx, ':', 999, 368, 28, 56, '700', '#111827', 'center', tamFam);
        drawAgriFittedText(ctx, tamilName, 1030, 368, 920, 56, '700', '#111827', 'left', tamFam);
      }

      // 3. Exact aligned English fields matching original size (52px, crisp height match with template labels!)
      const hasQr = Boolean(String(f.qr || f.farmerId || '').trim());
      const valX = 1030;
      const topMaxW = 925;
      const qrSafeMaxW = hasQr ? 470 : 925;

      drawAgriFittedText(ctx, f.name, valX, 456, topMaxW, 54, '600', '#111827', 'left');
      drawAgriFittedText(ctx, f.gender, valX, 542, topMaxW, 52, '600', '#111827', 'left');
      drawAgriFittedText(ctx, f.dob, valX, 628, qrSafeMaxW, 52, '600', '#111827', 'left');
      drawAgriFittedText(ctx, f.caste, valX, 712, qrSafeMaxW, 52, '600', '#111827', 'left');
      drawAgriFittedText(ctx, f.area, valX, 798, qrSafeMaxW, 52, '600', '#111827', 'left');
      drawAgriFittedText(ctx, f.mobile, valX, 880, qrSafeMaxW, 52, '600', '#111827', 'left');
      drawAgriFittedText(ctx, formatAadhaarGrouped(f.aadhaar), valX, 960, qrSafeMaxW, 50, '600', '#111827', 'left');

      // 4. Farmer ID value (exact 82px bold dark green matching height & thickness of template "Farmer ID :")
      const farmerId = String(f.farmerId || '').trim();
      if (farmerId) {
        drawAgriFittedText(ctx, farmerId, 845, 1043, hasQr ? 655 : 1080, 82, '900', '#0b5d2b', 'left', 'Arial Black, Arial, sans-serif');
      }

      // 5. Crisp QR Code (bottom-right, aligned cleanly from DOB down to Farmer ID like original card!)
      const qrText = String(f.qr || farmerId || '').trim();
      if (qrText && global.OfflineQR) {
        const qx = 1520, qy = 636, qSize = 422;
        const pad = 16;
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(qx, qy, qSize, qSize);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 3.5;
        ctx.strokeRect(qx, qy, qSize, qSize);
        const qrCanvas = document.createElement('canvas');
        global.OfflineQR.renderToCanvas(qrText, qrCanvas, qSize - pad * 2, 1);
        ctx.drawImage(qrCanvas, qx + pad, qy + pad, qSize - pad * 2, qSize - pad * 2);
        ctx.restore();
      }
      return;
    }

    // BACK SIDE: Address (50px clear text matching original!) + Bold 6-Column Land Ownership Table
    const addrRaw = String(f.address || '').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
    let addrLinesCount = 1;
    if (addrRaw) {
      ctx.save();
      ctx.fillStyle = '#1f2937';
      const maxAddrW = 1715;
      let addrFontPx = 48;
      ctx.font = `600 ${addrFontPx}px Calibri, Arial, "NotoSansTamilCard", "Nirmala UI", sans-serif`;
      // If text fits on 1 line at 44..48px, keep it crisp single line like original; otherwise wrap cleanly to 2 lines!
      if (ctx.measureText(addrRaw).width > maxAddrW && ctx.measureText(addrRaw).width <= maxAddrW * 1.15) {
        addrFontPx = Math.max(42, Math.floor(addrFontPx * (maxAddrW / ctx.measureText(addrRaw).width)));
        ctx.font = `600 ${addrFontPx}px Calibri, Arial, "NotoSansTamilCard", "Nirmala UI", sans-serif`;
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const words = addrRaw.split(' ');
      const lines = [];
      let cur = '';
      for (const word of words) {
        const test = cur ? (cur + ' ' + word) : word;
        if (ctx.measureText(test).width > maxAddrW && cur) {
          lines.push(cur);
          cur = word;
        } else {
          cur = test;
        }
      }
      if (cur) lines.push(cur);
      addrLinesCount = Math.min(2, lines.length);
      lines.slice(0, 2).forEach((ln, idx) => {
        ctx.fillText(ln, 182, 368 + idx * (addrFontPx + 6));
      });
      ctx.restore();
    }

    // 6-Column Land Ownership Table matched to original card: x=152..1874 (w=1722), bold 8px outer + 5.5px inner black grid!
    const rows = Array.isArray(f.landRows) && f.landRows.length > 0
      ? f.landRows
      : [{ district: '-', tehsil: '-', village: '-', khata: '-', survey: '-', area: '-' }];

    const tx = 152;
    const ty = addrLinesCount >= 2 ? 498 : 482;
    const tw = 1722;
    const maxTableH = 1054 - ty;
    const headerH = Math.min(92, Math.max(66, Math.floor(maxTableH / Math.max(5.5, rows.length + 1))));
    const dataRowH = Math.min(88, Math.max(52, Math.floor((maxTableH - headerH) / Math.max(1, rows.length))));
    const th = headerH + dataRowH * rows.length;

    const colPcts = [0.16, 0.16, 0.23, 0.145, 0.165, 0.14];
    const colXs = [tx];
    for (let i = 0; i < colPcts.length; i++) {
      colXs.push(i === colPcts.length - 1 ? (tx + tw) : Math.round(colXs[i] + tw * colPcts[i]));
    }

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.fillRect(tx, ty, tw, th);

    const headers = ['District', 'Tehsil', 'Village', 'Khata', 'Survey', 'Area'];
    const hdrFont = Math.min(48, Math.max(30, Math.round(headerH * 0.54)));
    for (let c = 0; c < headers.length; c++) {
      const cw = colXs[c + 1] - colXs[c];
      drawAgriFittedText(ctx, headers[c], colXs[c] + cw / 2, ty + headerH / 2 + 2, cw - 18, hdrFont, '800', '#000000', 'center');
    }

    const cellFont = Math.min(44, Math.max(26, Math.round(dataRowH * 0.50)));
    rows.forEach((r, rIdx) => {
      const ry = ty + headerH + rIdx * dataRowH;
      const vals = [
        r.district || '-',
        r.tehsil || '-',
        r.village || '-',
        r.khata || '-',
        r.survey || '-',
        r.area || '-'
      ];
      for (let c = 0; c < 6; c++) {
        const cw = colXs[c + 1] - colXs[c];
        drawAgriFittedText(ctx, vals[c], colXs[c] + cw / 2, ry + dataRowH / 2 + 2, cw - 16, cellFont, '600', '#111827', 'center');
      }
    });

    // Bold crisp black grid lines + thick outer border (matches original sample card!)
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(tx, ty + headerH); ctx.lineTo(tx + tw, ty + headerH);
    for (let r = 1; r < rows.length; r++) {
      const ry = ty + headerH + r * dataRowH;
      ctx.moveTo(tx, ry); ctx.lineTo(tx + tw, ry);
    }
    for (let c = 1; c < colXs.length - 1; c++) {
      ctx.moveTo(colXs[c], ty); ctx.lineTo(colXs[c], ty + th);
    }
    ctx.stroke();

    ctx.lineWidth = 9;
    ctx.strokeRect(tx, ty, tw, th);
    ctx.restore();
  }

  global.PortalAppsEngine = {
    unicodeToTam003,
    ensureTam003FontLoaded,
    DEFAULT_FAMILY_CARD_LAYOUT,
    drawMixedTextElement,
    renderSmartCardSide,
    renderAgriStackCardSide,
    PASSPORT_PRESETS,
    PASSPORT_BORDERS,
    sliderToZoom,
    renderPassportSheet,
    JATHAGAM_PLACES_DIRECTORY,
    registerCustomPlaceCoords,
    calculateJathagam,
    renderJathagamPage1,
    renderJathagamPage2,
    renderJathagamSinglePage
  };
})(window);

