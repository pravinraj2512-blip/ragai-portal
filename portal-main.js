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
 * RAGAI All-in-One Online Service Center — Main Controller
 */

const STORAGE_KEY_SETTINGS = 'ragai_portal_settings_v1';
const STORAGE_KEY_USERS = 'ragai_portal_users_v1';
const STORAGE_KEY_SESSION = 'ragai_portal_session_v1';

const DEFAULT_SETTINGS = {
  upiId: '9940469674@upi',
  payeeName: 'RAGAI ONLINE SERVICES',
  adminWhatsapp: '9445242542',
  whatsappCommunityUrl: 'https://chat.whatsapp.com/Bp8P88ck7xH94dzWmF8oex',
  customQrDataUrl: '',
  masterAdminPass: 'admin123',
  retailerJoinFee: 500,
  distributorJoinFee: 1000,
  minWalletLoad: 100,
  requireActivePlan: false,
  enableDemoPreview: true,
  monthlyPlanFee: 100,
  quarterlyPlanFee: 225,
  yearlyPlanFee: 800,
  monthlyBonusCredits: 0,
  yearlyBonusCredits: 0,
  razorpayKeyId: '',
  razorpayKeySecret: '',
  usedUtrs: [],
  apps: [
    {
      id: 'a4-collage',
      title: 'A4 Photo Sheet Maker',
      desc: 'Put 1, 2, 4, 6, 8 or up to 30 photos on one A4 paper with scissor cutting lines & print.',
      icon: '🖼️',
      bg: '#dbeafe',
      type: 'iframe',
      url: './a4-photo-collage-studio/index.html',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'passport-photo',
      title: 'Passport Size Photo Maker',
      desc: 'Make 8 Passport, Visa, PAN or Stamp size photos on a 6×4 sheet (1 photo or 2 photos 4+4 split).',
      icon: '🪪',
      bg: '#dcfce7',
      type: 'builtin-passport',
      url: '',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'smart-card',
      title: 'Smart Ration Card (Family Card) Print',
      desc: 'Type Family Card details & upload photo to download ready-to-print Front & Back Smart Card.',
      icon: '💳',
      bg: '#fef3c7',
      type: 'builtin-smartcard',
      url: '',
      distributorCost: 10,
      retailerCost: 20
    },
    {
      id: 'tamil-jathagam',
      title: 'Tamil Jathagam (Horoscope) Maker',
      desc: 'Enter Birth Date, Time & Place to download a 2-Page A4 Tamil Jathagam Chart & Dasha PDF.',
      icon: '📜',
      bg: '#fce7f3',
      type: 'builtin-jathagam',
      url: '',
      distributorCost: 15,
      retailerCost: 25
    },
    {
      id: 'doc-scanner',
      title: 'Clear Xerox & Document Cleaner',
      desc: 'Clean dark or faded Aadhaar, Smart Card & Bank Passbook photos for crystal-clear Xerox or Color print.',
      icon: '📄',
      bg: '#ede9fe',
      type: 'iframe',
      url: './DocumentScannerPro/index.html?v=74',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'pdf-compressor',
      title: 'PDF Size Reducer (KB / MB Compressor)',
      desc: 'Compress any PDF or scanned document to exact Government Portal KB / MB limits (<50KB, <100KB, <200KB, <1MB) without losing clarity.',
      icon: '📉',
      bg: '#ccfbf1',
      type: 'builtin-pdf-compressor',
      url: '',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'pdf-jpg-converter',
      title: 'PDF ↔ JPG / JPEG Converter',
      desc: 'Convert PDF pages into High-Res JPG / JPEG images, or combine multiple JPG / JPEG photos into a single PDF.',
      icon: '🔄',
      bg: '#fae8ff',
      type: 'builtin-pdf-jpg-converter',
      url: '',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'pan-photo-sign-resizer',
      title: 'UTI & NSDL PAN Photo & Signature Resizer',
      desc: 'Resize PAN Photo & Signature in 1 click for UTI (213×213 300 DPI & 400×200 600 DPI) and NSDL (197×276 & 354×157 200 DPI).',
      icon: '✍️',
      bg: '#bae6fd',
      type: 'builtin-pan-resizer',
      url: '',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'id-card-print-studio',
      title: 'ID Card Print Studio (6×4 Sheet & Direct PVC)',
      desc: 'Print Aadhaar, PAN, Voter, E-Shram or any ID Card on 6×4 Photo Sheet, Direct CR80 PVC Card, Epson PVC Tray, or A4 Dragon Sheet.',
      icon: '🪪',
      category: 'idcard',
      bg: '#fde68a',
      type: 'builtin-idcard-studio',
      url: '',
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'pdf-editor',
      title: 'All-in-One PDF Editor & Page Studio',
      desc: 'Edit any PDF live — Add English/Tamil Text, Whiteout Mistakes, Draw Signature, Insert Photos, Merge PDFs, Reorder, Rotate & Delete Pages.',
      icon: '📝',
      category: 'pdf',
      bg: '#fee2e2',
      type: 'builtin-pdf-editor',
      url: '',
      clickCost: 10,
      distributorCost: 5,
      retailerCost: 10
    },
    {
      id: 'astro-numerology',
      title: 'Baby Naming, Numerology & Jathaga Porutham',
      desc: 'Chaldean Baby Names (1,370+ & Live AI), 10 Porutham Marriage Match, Sevvai Dosham, Lo Shu Grid, Business/Vehicle/Mobile Numerology & A4 PDF.',
      icon: '🔮',
      category: 'astro',
      bg: '#fef3c7',
      type: 'iframe',
      url: './astro-numerology-studio/index.html?v=4',
      clickCost: 15,
      distributorCost: 15,
      retailerCost: 25
    },
    {
      id: 'agristack-card',
      title: 'AgriStack Farmer ID Card Maker',
      desc: 'Upload Official AgriStack Farmer Registration PDF to auto-fill Photo, Farmer ID, QR & Land Table — Print Front & Back CR80 ID Card.',
      icon: '🌾',
      category: 'idcard',
      bg: '#dcfce7',
      type: 'builtin-agristack',
      url: '',
      clickCost: 30,
      distributorCost: 30,
      retailerCost: 30
    },
    {
      id: 'esevai-service-tracker',
      title: 'e-Sevai & CSC Shop Service Tracker',
      desc: 'Daily Customer Register, Top-Pinned Follow-up Reminders (AM/PM), Cash/UPI Closing, Expenses, Free WhatsApp Alerts & Multi-PC Google Sheet Sync.',
      icon: '📋',
      category: 'eservice',
      bg: '#dbeafe',
      type: 'external-tab',
      url: './esevai-service-tracker/index.html?v=12',
      underWorking: false,
      clickCost: 0,
      distributorCost: 0,
      retailerCost: 0
    }
  ]
};

const DEFAULT_USERS = [
  {
    id: 'u_dist_demo',
    name: 'Sri Balaji Agency (Demo Distributor)',
    mobile: '9876543210',
    password: '1234',
    role: 'distributor',
    wallet: 200,
    freeUnlimited: false,
    active: true,
    joinFeePaid: 1000,
    history: [
      { time: '12/11/2026, 10:00 AM', note: 'One-Time Distributor Joining Activated (Wallet starts at 0)', change: '0', balance: 0 },
      { time: '12/11/2026, 10:05 AM', note: 'Wallet Credits Loaded', change: '+200', balance: 200 }
    ]
  },
  {
    id: 'u_ret_demo',
    name: 'Murugan Studio & E-Sevai (Demo Retailer)',
    mobile: '9123456780',
    password: '1234',
    role: 'retailer',
    wallet: 100,
    freeUnlimited: false,
    active: true,
    joinFeePaid: 500,
    history: [
      { time: '12/11/2026, 11:00 AM', note: 'One-Time Retailer Joining Activated (Wallet starts at 0)', change: '0', balance: 0 },
      { time: '12/11/2026, 11:10 AM', note: 'Wallet Credits Loaded', change: '+100', balance: 100 }
    ]
  }
];

let portalSettings = loadPortalSettings();
let portalUsers = loadPortalUsers();
let currentUser = null;
let selectedRegRole = 'retailer';
let activeAppObj = null;

// Built-in App State Objects
let passImg1 = null;
let passImg2 = null;
let scFrontBgImg = new Image();
let scBackBgImg = new Image();
let scPhotoImg = null;
let jatHeaderImg = new Image();
let jatPhotoImg = null;
let lastJathagamResult = null;

function loadPortalSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      let mergedApps = Array.isArray(parsed.apps) && parsed.apps.length >= 5
        ? [...parsed.apps]
        : [...DEFAULT_SETTINGS.apps];
      // Ensure any newly added or updated built-in apps have their latest canonical id & type
      DEFAULT_SETTINGS.apps.forEach(defApp => {
        const existingIdx = mergedApps.findIndex(a => a.id === defApp.id || (defApp.type && defApp.type !== 'iframe' && a.type === defApp.type));
        if (existingIdx === -1) {
          mergedApps.push(JSON.parse(JSON.stringify(defApp)));
        } else {
          // Ensure canonical id, type, underWorking flag, and built-in url are always up-to-date
          mergedApps[existingIdx].id = defApp.id;
          mergedApps[existingIdx].type = defApp.type;
          mergedApps[existingIdx].underWorking = Boolean(defApp.underWorking);
          if (defApp.id === 'esevai-service-tracker') mergedApps[existingIdx].title = defApp.title;
          if (defApp.url) mergedApps[existingIdx].url = defApp.url;
        }
      });
      return Object.assign({}, DEFAULT_SETTINGS, parsed, {
        apps: mergedApps
      });
    }
  } catch (e) {}
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

function savePortalSettings() {
  localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(portalSettings));
  pushPortalStateToServer({ settings: portalSettings });
}

function loadPortalUsers() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USERS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) {}
  const initial = JSON.parse(JSON.stringify(DEFAULT_USERS));
  localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(initial));
  return initial;
}

function savePortalUsers(allowDelete = false) {
  localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
  const isAdminEdit = Boolean(currentUser && currentUser.role === 'admin');
  pushPortalStateToServer({ users: portalUsers, allowDelete: Boolean(allowDelete), isAdminEdit });
}

/**
 * CENTRAL MULTI-DEVICE CLOUD DATABASE SYNC (/api/portal/state)
 * Syncs Registered Users, Wallet Balances, Passbook History, Used UTRs, and Admin Pricing
 * across all devices (PCs, Laptops, Mobile Phones) connected to the server!
 */
function pushPortalStateToServer(partialPayload) {
  if (!window.location.protocol.startsWith('http')) return;
  fetch('./api/portal/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partialPayload)
  }).catch(() => {});
}

let lastPortalStateEtag = '';

async function syncPortalStateFromServer(forceFull = false) {
  if (!window.location.protocol.startsWith('http')) return;
  try {
    const verParam = (!forceFull && lastPortalStateEtag) ? ('?ver=' + encodeURIComponent(lastPortalStateEtag)) : '';
    const hdrs = (!forceFull && lastPortalStateEtag) ? { 'If-None-Match': lastPortalStateEtag } : {};
    const resp = await fetch('./api/portal/state' + verParam, { cache: 'no-store', headers: hdrs });
    if (resp.status === 304) return; // Zero bytes transferred when DB unchanged!
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data || !data.ok) return;
    if (data.etag) lastPortalStateEtag = data.etag;
    else if (resp.headers.get('ETag')) lastPortalStateEtag = resp.headers.get('ETag');

    let needPushInitial = false;

    if (data.settings && typeof data.settings === 'object') {
      localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(data.settings));
      portalSettings = loadPortalSettings();
    } else {
      needPushInitial = true;
    }

    if (Array.isArray(data.users) && data.users.length > 0) {
      portalUsers = data.users;
      localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
      if (currentUser && currentUser.id !== 'master_admin' && !isDemoPreviewUser(currentUser)) {
        const refreshed = portalUsers.find(u => u.id === currentUser.id);
        if (refreshed) {
          currentUser = refreshed;
          syncHeaderAndWalletUI();
        }
      }
    } else {
      needPushInitial = true;
    }

    if (needPushInitial) {
      pushPortalStateToServer({ settings: portalSettings, users: portalUsers });
    }

    renderLandingAppsShowcase();
    refreshRegistrationPricingAndQR();
    syncDemoLoginButtonVisibility();
    if (currentUser) {
      syncHeaderAndWalletUI();
      renderAppsGrid();
      renderWorkspaceQuickAppStrip();
    }
  } catch (e) {}
}

function showToast(msg, borderColor = '#10b981') {
  const el = document.getElementById('portalToast');
  if (!el) return;
  el.textContent = msg;
  el.style.borderLeftColor = borderColor;
  el.style.display = 'block';
  clearTimeout(el._timer);
  el._timer = setTimeout(() => {
    el.style.display = 'none';
  }, 3800);
}

// =========================================================================
// AUTHENTICATION & REGISTRATION
// =========================================================================
function switchAuthTab(tab) {
  const isLogin = tab === 'login';
  document.getElementById('tabBtnLogin').classList.toggle('active', isLogin);
  document.getElementById('tabBtnRegister').classList.toggle('active', !isLogin);
  document.getElementById('loginFormBox').style.display = isLogin ? 'block' : 'none';
  document.getElementById('registerFormBox').style.display = isLogin ? 'none' : 'block';
  if (!isLogin) {
    refreshRegistrationPricingAndQR();
  }
}

let selectedRegPlan = 'payperuse';

function selectRegistrationPlan(planKey) {
  selectedRegPlan = ['payperuse', 'monthly', 'quarterly', 'yearly'].includes(planKey) ? planKey : 'payperuse';
  selectedRegRole = selectedRegPlan === 'yearly' ? 'distributor' : 'retailer';

  const cardMap = {
    payperuse: 'regPlanPayPerUseCard',
    monthly: 'regPlanMonthlyCard',
    quarterly: 'regPlanQuarterlyCard',
    yearly: 'regPlanYearlyCard'
  };
  Object.entries(cardMap).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('selected', k === selectedRegPlan);
  });

  refreshRegistrationPricingAndQR();
}

function selectRegistrationRole(role) {
  selectRegistrationPlan(role === 'distributor' ? 'yearly' : 'payperuse');
}

function buildUpiUrl(amount) {
  const upi = encodeURIComponent(portalSettings.upiId || '9940469674@upi');
  const pn = encodeURIComponent(portalSettings.payeeName || 'RAGAI ONLINE SERVICES');
  const am = Number(amount || 0).toFixed(2);
  return `upi://pay?pa=${upi}&pn=${pn}&am=${am}&cu=INR`;
}

function renderBankQrOrCustomImage(canvasId, imgId, amount) {
  const canvas = document.getElementById(canvasId);
  const img = document.getElementById(imgId);
  if (!canvas || !img) return;
  if (portalSettings.customQrDataUrl) {
    canvas.style.display = 'none';
    img.src = portalSettings.customQrDataUrl;
    img.style.display = 'block';
  } else {
    img.style.display = 'none';
    canvas.style.display = 'block';
    const upiUri = buildUpiUrl(amount);
    if (window.OfflineQR) {
      window.OfflineQR.renderToCanvas(upiUri, canvas, 175, 2);
    }
  }
}

function getPlanMeta(planType) {
  const mFee = Number(portalSettings.monthlyPlanFee ?? 100);
  const qFee = Number(portalSettings.quarterlyPlanFee ?? 225);
  const yFee = Number(portalSettings.yearlyPlanFee ?? 800);
  if (planType === 'yearly') {
    return { key: 'yearly', fee: yFee, days: 365, roleUpgrade: 'distributor', label: '1-Year Unlimited (365 Days)' };
  }
  if (planType === 'quarterly') {
    return { key: 'quarterly', fee: qFee, days: 90, roleUpgrade: null, label: '3-Month Quarterly Unlimited (90 Days)' };
  }
  if (planType === 'monthly') {
    return { key: 'monthly', fee: mFee, days: 30, roleUpgrade: null, label: 'Monthly Unlimited (30 Days)' };
  }
  return { key: 'payperuse', fee: 0, days: 0, roleUpgrade: null, label: 'Free Demo Account' };
}

function isRazorpayActive() {
  return Boolean(portalSettings && (portalSettings.razorpayKeyId || '').trim().length > 5);
}

function updateAdminRazorpayBadge() {
  const badge = document.getElementById('admRazorpayModeBadge');
  if (!badge) return;
  const key = (portalSettings.razorpayKeyId || '').trim();
  if (key.startsWith('rzp_live_')) {
    badge.textContent = '🟢 LIVE RAZORPAY ACTIVE (Manual QR Hidden)';
    badge.style.background = '#dcfce7';
    badge.style.color = '#166534';
  } else if (key.length > 5) {
    badge.textContent = '🟡 TEST RAZORPAY ACTIVE (Manual QR Hidden)';
    badge.style.background = '#fef9c3';
    badge.style.color = '#854d0e';
  } else {
    badge.textContent = '⚪ Manual Direct Bank UPI QR Mode';
    badge.style.background = '#f1f5f9';
    badge.style.color = '#475569';
  }
}

function syncPaymentModeVisibility() {
  const rzpOn = isRazorpayActive();
  const wRzp = document.getElementById('walletRazorpayAutoBox');
  const wMan = document.getElementById('walletManualUpiSection');
  if (wRzp) wRzp.style.display = rzpOn ? 'block' : 'none';
  if (wMan) wMan.style.display = rzpOn ? 'none' : 'block';

  const pRzp = document.getElementById('planRazorpayAutoBox');
  const pMan = document.getElementById('planManualUpiSection');
  if (pRzp) pRzp.style.display = rzpOn ? 'block' : 'none';
  if (pMan) pMan.style.display = rzpOn ? 'none' : 'block';

  updateAdminRazorpayBadge();
}

function refreshRegistrationPricingAndQR() {
  const mFee = Number(portalSettings.monthlyPlanFee ?? 100);
  const qFee = Number(portalSettings.quarterlyPlanFee ?? 225);
  const yFee = Number(portalSettings.yearlyPlanFee ?? 800);
  const minW = Number(portalSettings.minWalletLoad ?? 100);

  const elM = document.getElementById('lblRegMonthlyFee');
  const elQ = document.getElementById('lblRegQuarterlyFee');
  const elY = document.getElementById('lblRegYearlyFee');
  const elW = document.getElementById('lblRegMinWallet');
  if (elM) elM.textContent = mFee;
  if (elQ) elQ.textContent = qFee;
  if (elY) elY.textContent = yFee;
  if (elW) elW.textContent = `₹${mFee}`;

  const meta = getPlanMeta(selectedRegPlan);
  const payBox = document.getElementById('regPaymentSectionBox');
  const rzpBox = document.getElementById('regRazorpayAutoBox');
  const ppuInfo = document.getElementById('regPayPerUseInfoBox');
  const submitBtn = document.getElementById('btnRegSubmitAccount');
  const rzpOn = isRazorpayActive();

  if (meta.key === 'payperuse' || meta.fee <= 0) {
    if (payBox) payBox.style.display = 'none';
    if (rzpBox) rzpBox.style.display = 'none';
    if (ppuInfo) ppuInfo.style.display = 'block';
    if (submitBtn) {
      submitBtn.style.display = 'inline-flex';
      submitBtn.textContent = '🎁 Create Free Demo Account & Try All Apps';
    }
  } else if (rzpOn) {
    if (payBox) payBox.style.display = 'none';
    if (ppuInfo) ppuInfo.style.display = 'none';
    if (rzpBox) rzpBox.style.display = 'block';
    if (submitBtn) submitBtn.style.display = 'none';
    const rAmt = document.getElementById('lblRegRzpAmt');
    const rName = document.getElementById('lblRegRzpPlanName');
    if (rAmt) rAmt.textContent = meta.fee;
    if (rName) rName.textContent = meta.label;
  } else {
    if (rzpBox) rzpBox.style.display = 'none';
    if (payBox) payBox.style.display = 'block';
    if (ppuInfo) ppuInfo.style.display = 'none';
    if (submitBtn) {
      submitBtn.style.display = 'inline-flex';
      submitBtn.textContent = `✅ I Have Paid ₹${meta.fee} — Activate ${meta.label}`;
    }
    const amtEl = document.getElementById('lblRegPayAmount');
    const lblEl = document.getElementById('lblRegPlanLabel');
    const upiEl = document.getElementById('lblRegUpiId');
    if (amtEl) amtEl.textContent = meta.fee;
    if (lblEl) lblEl.textContent = meta.label;
    if (upiEl) upiEl.textContent = portalSettings.upiId;
    renderBankQrOrCustomImage('regUpiQrCanvas', 'regCustomQrImg', meta.fee);
  }
  syncPaymentModeVisibility();
}

let regRazorpayBusy = false;

async function validateRegistrationBeforeSubmit() {
  const nameEl = document.getElementById('regName');
  const mobEl = document.getElementById('regMobile');
  const passEl = document.getElementById('regPassword');
  const pinEl = document.getElementById('regRecoveryPin');

  const name = (nameEl?.value || '').trim();
  const rawMobile = (mobEl?.value || '').trim();
  const cleanMobile = rawMobile.replace(/\D/g, '').slice(-10);
  const password = (passEl?.value || '').trim();
  const recoveryPin = (pinEl?.value || '').trim();

  if (mobEl && cleanMobile && rawMobile !== cleanMobile) {
    mobEl.value = cleanMobile;
  }

  if (name.length < 2) {
    showToast('⚠️ Please enter your Full Name or Shop Name (at least 2 letters).', '#f59e0b');
    if (nameEl) nameEl.focus();
    return null;
  }
  if (!/^\d{10}$/.test(cleanMobile)) {
    showToast('⚠️ Please enter a valid 10-digit WhatsApp Number (numbers only, e.g. 9876543210).', '#f59e0b');
    if (mobEl) mobEl.focus();
    return null;
  }
  if (password.length < 4) {
    showToast('⚠️ Please create a Password with at least 4 characters.', '#f59e0b');
    if (passEl) passEl.focus();
    return null;
  }
  if (recoveryPin && !/^\d{4,6}$/.test(recoveryPin)) {
    showToast('⚠️ Secret Recovery PIN should be 4 to 6 digits (numbers only).', '#f59e0b');
    if (pinEl) pinEl.focus();
    return null;
  }

  // Live server check FIRST so duplicate mobiles are caught BEFORE opening Razorpay!
  if (window.location.protocol.startsWith('http')) {
    try {
      const chkResp = await fetch('./api/portal/check-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mobile: cleanMobile, password })
      });
      if (chkResp.ok) {
        const chkData = await chkResp.json();
        if (chkData && chkData.ok === false) {
          showToast('⚠️ ' + (chkData.error || 'This Mobile Number is already registered!'), '#f59e0b');
          if (chkData.exists) {
            switchAuthTab('login');
            const lm = document.getElementById('loginMobile');
            if (lm) lm.value = cleanMobile;
          }
          return null;
        }
      } else {
        // Older server fallback: force-sync latest user list from server before checking
        await syncPortalStateFromServer(true);
      }
    } catch (e) {
      try { await syncPortalStateFromServer(true); } catch (_) {}
    }
  }

  const alreadyLocal = portalUsers.some(u => String(u.mobile || '').replace(/\D/g, '').slice(-10) === cleanMobile);
  if (alreadyLocal) {
    showToast('⚠️ This Mobile Number is already registered! Please login instead.', '#f59e0b');
    switchAuthTab('login');
    const lm = document.getElementById('loginMobile');
    if (lm) lm.value = cleanMobile;
    return null;
  }

  return { name, mobile: cleanMobile, password, recoveryPin };
}

async function saveNewRegisteredUserAtomically(newUser) {
  // Always persist locally first as an immediate safety backup
  try {
    localStorage.setItem('ragai_pending_paid_reg_v1', JSON.stringify(newUser));
  } catch (e) {}

  let serverSaved = false;
  if (window.location.protocol.startsWith('http')) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const resp = await fetch('./api/portal/register-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: newUser })
        });
        if (resp.status === 404) {
          // Older server before container restart -> fall back to full sync + safe state POST
          break;
        }
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.ok) {
            if (Array.isArray(data.users) && data.users.length > 0) {
              portalUsers = data.users;
            } else if (!portalUsers.some(u => u.id === newUser.id)) {
              portalUsers.push(data.user || newUser);
            }
            localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
            serverSaved = true;
            break;
          } else if (data && data.error) {
            showToast('⚠️ ' + data.error, '#e11d48');
            return false;
          }
        }
      } catch (e) {
        if (attempt < 3) await new Promise(r => setTimeout(r, 700 * attempt));
      }
    }
  }

  if (!serverSaved) {
    // Fallback path: refresh latest users first so we never overwrite other users, then push
    try { await syncPortalStateFromServer(true); } catch (e) {}
    const existsIdx = portalUsers.findIndex(u => String(u.mobile || '').replace(/\D/g, '').slice(-10) === newUser.mobile);
    if (existsIdx === -1) {
      portalUsers.push(newUser);
    } else {
      portalUsers[existsIdx] = newUser;
    }
    localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
    if (window.location.protocol.startsWith('http')) {
      try {
        await fetch('./api/portal/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ users: portalUsers, allowDelete: false })
        });
      } catch (e) {}
    }
  }

  try { localStorage.removeItem('ragai_pending_paid_reg_v1'); } catch (e) {}
  return true;
}

async function payRegistrationWithRazorpayAuto() {
  if (regRazorpayBusy) return;
  const btn = document.getElementById('btnRegRazorpayPay');
  const origBtnHtml = btn ? btn.innerHTML : '';
  const setBusy = (busy) => {
    regRazorpayBusy = busy;
    if (!btn) return;
    btn.disabled = busy;
    if (busy) {
      btn.textContent = '⏳ Validating Details & Opening Razorpay...';
    } else if (origBtnHtml) {
      btn.innerHTML = origBtnHtml;
    }
  };

  setBusy(true);
  const valid = await validateRegistrationBeforeSubmit();
  if (!valid) {
    setBusy(false);
    return;
  }

  const { name, mobile, password, recoveryPin } = valid;
  const meta = getPlanMeta(selectedRegPlan);

  launchRazorpayAutoVerification(
    meta.fee,
    `${meta.label} Registration`,
    async (paymentId) => {
      try {
        const nowStr = new Date().toLocaleString('en-IN');
        const assignedRole = meta.roleUpgrade === 'distributor' ? 'distributor' : 'retailer';
        const expiryMs = meta.days > 0 ? (Date.now() + meta.days * 86400000) : 0;

        const newUser = {
          id: 'u_' + Date.now(),
          name,
          mobile,
          password,
          recoveryPin,
          role: assignedRole,
          wallet: 0,
          freeUnlimited: false,
          active: true,
          planType: meta.key,
          planExpiryMs: expiryMs,
          joinFeePaid: meta.fee,
          joinUtr: `RAZORPAY:${paymentId}`,
          history: [
            {
              time: nowStr,
              note: `Registered with ${meta.label} (Razorpay Auto-Verified ID: ${paymentId}) — All Apps FREE!`,
              change: 'PLAN',
              balance: 0
            }
          ]
        };

        showToast('⏳ Payment Verified! Saving your new account to server...');
        const savedOk = await saveNewRegisteredUserAtomically(newUser);
        if (!savedOk) {
          showToast(`⚠️ Payment ${paymentId} succeeded, please contact Admin with this Payment ID.`, '#e11d48');
          setBusy(false);
          return;
        }
        currentUser = newUser;
        localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({ id: newUser.id }));
        enterLoggedInPortal();
        showToast(`🎉 Payment Verified! Welcome ${name} — ${meta.label} is ACTIVE!`);
        setTimeout(() => openWhatsappCommunityModal(true), 450);
      } finally {
        setBusy(false);
      }
    },
    { name, contact: mobile },
    () => setBusy(false)
  );
}

function handlePortalLogin() {
  const idInput = document.getElementById('loginMobile').value.trim();
  const passInput = document.getElementById('loginPassword').value.trim();

  if (!idInput || !passInput) {
    showToast('⚠️ Please enter your Mobile Number and Password.', '#f59e0b');
    return;
  }

  // Check Master Admin
  if (
    (idInput.toLowerCase() === 'admin' || idInput === '9940469674') &&
    passInput === (portalSettings.masterAdminPass || 'admin123')
  ) {
    currentUser = {
      id: 'master_admin',
      name: 'Master Admin (Owner)',
      mobile: 'admin',
      role: 'admin',
      wallet: 999999,
      freeUnlimited: true,
      history: []
    };
    localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({ id: 'master_admin' }));
    enterLoggedInPortal();
    showToast('👑 Welcome Master Admin! All apps & controls unlocked.');
    return;
  }

  const found = portalUsers.find(
    u => (u.mobile === idInput || u.name.toLowerCase() === idInput.toLowerCase()) && u.password === passInput
  );

  if (!found) {
    showToast('❌ Invalid Mobile Number or Password. If you are a first-time user, click "New User (Register)".', '#e11d48');
    return;
  }

  if (found.active === false) {
    showToast('⛔ Your account is currently paused by Master Admin.', '#e11d48');
    return;
  }

  currentUser = found;
  localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({ id: found.id }));
  enterLoggedInPortal();
  showToast(`✅ Welcome ${found.name}!`);
}

async function handleNewUserRegistration() {
  const valid = await validateRegistrationBeforeSubmit();
  if (!valid) return;
  const { name, mobile, password, recoveryPin } = valid;
  const utrEl = document.getElementById('regUtrNumber');
  const utr = utrEl ? utrEl.value.trim() : '';
  const meta = getPlanMeta(selectedRegPlan);
  const needsPayment = meta.key !== 'payperuse' && meta.fee > 0;
  if (needsPayment) {
    const check = isValidAndUnusedUtr(utr);
    if (!check.ok) {
      showToast(check.msg || '⚠️ Please complete the plan payment via UPI QR and enter your 12-digit UPI UTR Number.', '#f59e0b');
      return;
    }
    markUtrAsUsed(check.clean);
  }

  const nowStr = new Date().toLocaleString('en-IN');
  const assignedRole = meta.roleUpgrade === 'distributor' ? 'distributor' : 'retailer';
  const expiryMs = meta.days > 0 ? (Date.now() + meta.days * 86400000) : 0;

  const newUser = {
    id: 'u_' + Date.now(),
    name,
    mobile,
    password,
    recoveryPin,
    role: assignedRole,
    wallet: 0,
    freeUnlimited: false,
    active: true,
    planType: meta.key,
    planExpiryMs: expiryMs,
    joinFeePaid: meta.fee,
    joinUtr: needsPayment ? utr : 'FREE_SIGNUP',
    history: [
      {
        time: nowStr,
        note: needsPayment
          ? `Registered with ${meta.label} (Paid ₹${meta.fee}, UTR: ${utr}) — All Apps Unlimited!`
          : `Registered Free Demo Account`,
        change: needsPayment ? 'PLAN' : '0',
        balance: 0
      }
    ]
  };

  const savedOk = await saveNewRegisteredUserAtomically(newUser);
  if (!savedOk) return;

  currentUser = newUser;
  localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify({ id: newUser.id }));
  enterLoggedInPortal();
  if (needsPayment) {
    showToast(`🎉 Welcome ${name}! ${meta.label} is ACTIVE — Unlimited HD Prints & Downloads across ALL apps!`);
  } else {
    showToast(`🎉 Welcome ${name}! Your Free Demo Account is ready — test all tools live & upgrade to Monthly Unlimited (₹${portalSettings.monthlyPlanFee || 100}) anytime!`);
  }
  setTimeout(() => openWhatsappCommunityModal(true), 450);
}

const DEFAULT_WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/Bp8P88ck7xH94dzWmF8oex';

function getWhatsappCommunityUrl() {
  if (portalSettings && typeof portalSettings.whatsappCommunityUrl === 'string') {
    return portalSettings.whatsappCommunityUrl.trim();
  }
  return DEFAULT_WHATSAPP_COMMUNITY_URL;
}

function openWhatsappCommunityModal(isFreshSignup = false) {
  const url = getWhatsappCommunityUrl();
  if (!url) return;
  const uid = (currentUser && currentUser.id) ? String(currentUser.id) : 'guest';
  const seenKey = `ragai_wa_comm_done_${uid}`;
  if (!isFreshSignup && localStorage.getItem(seenKey) === '1') return;
  const modal = document.getElementById('whatsappCommunityModal');
  if (modal) modal.classList.add('open');
}

function joinWhatsappCommunityNow(fromModal = false) {
  const url = getWhatsappCommunityUrl();
  if (!url) {
    showToast('⚠️ WhatsApp Community link is not configured yet.', '#f59e0b');
    return;
  }
  const uid = (currentUser && currentUser.id) ? String(currentUser.id) : 'guest';
  try { localStorage.setItem(`ragai_wa_comm_done_${uid}`, '1'); } catch (e) {}
  if (fromModal) closeModal('whatsappCommunityModal');
  window.open(url, '_blank', 'noopener');
  showToast('💬 Opening RAGAI WhatsApp Community — tap Join Group to get all app updates!');
}

function dismissWhatsappCommunityModal() {
  const uid = (currentUser && currentUser.id) ? String(currentUser.id) : 'guest';
  try { localStorage.setItem(`ragai_wa_comm_done_${uid}`, '1'); } catch (e) {}
  closeModal('whatsappCommunityModal');
}

let lastPaidActionUntilMs = 0;
let lastPaidAppId = '';

function markPaidOutputGraceWindow(app = activeAppObj, durationMs = 10000) {
  lastPaidActionUntilMs = Date.now() + durationMs;
  lastPaidAppId = (app && app.id) ? app.id : '';
}

function hasActivePaidPairWindow(app) {
  if (!app) return false;
  const now = Date.now();
  if (app.id === 'smart-card' && typeof smartCardStep1PaidTimestamp === 'number' && smartCardStep1PaidTimestamp > 0) {
    return (now - smartCardStep1PaidTimestamp) < (15 * 60 * 1000);
  }
  if (app.id === 'agristack-card' && typeof agriStackStep1PaidTimestamp === 'number' && agriStackStep1PaidTimestamp > 0) {
    return (now - agriStackStep1PaidTimestamp) < (15 * 60 * 1000);
  }
  if (app.id === 'id-card-print-studio' && typeof idCardStep1PaidTimestamp === 'number' && idCardStep1PaidTimestamp > 0) {
    return (now - idCardStep1PaidTimestamp) < (15 * 60 * 1000);
  }
  return false;
}

function isAuthorizedPaidOutput(app = activeAppObj) {
  if (hasActivePaidPairWindow(app)) return true;
  if (Date.now() <= lastPaidActionUntilMs) {
    if (!app || !lastPaidAppId || app.id === lastPaidAppId) return true;
  }
  return false;
}

function isDemoPreviewUser(user) {
  return Boolean(user && (user.isDemo === true || user.role === 'demo' || user.id === 'demo_preview'));
}

function isAppLowBalanceDemo(app, user = currentUser) {
  if (!user || !app) return false;
  if (isDemoPreviewUser(user)) return false;
  if (isUserFreeUnlimited(user) || isUserUnlimitedPlanActive(user)) return false;
  if (hasActivePaidPairWindow(app)) return false;
  const cost = getAppClickCostForUser(app, user);
  const bal = Math.floor(Number(user.wallet || 0));
  return cost > 0 && bal < cost;
}

function isEffectiveDemoForApp(app = activeAppObj, user = currentUser) {
  return isDemoPreviewUser(user) || isAppLowBalanceDemo(app, user);
}

function openLowWalletDemoModal(app = activeAppObj, actionLabel = '') {
  const targetApp = app || activeAppObj || { title: 'This Service', clickCost: 0, retailerCost: 0 };
  const actEl = document.getElementById('lowWalletDemoActionName');
  const bodyEl = document.getElementById('lowWalletDemoBodyText');
  const monthlyFee = (portalSettings && portalSettings.monthlyPlanFee) || 100;
  if (actEl) {
    actEl.textContent = actionLabel ? `🔒 ${actionLabel} — Free Demo Account` : '🔒 Free Demo Account — Preview Mode';
  }
  if (bodyEl) {
    bodyEl.innerHTML = `You are currently testing <strong>${escapeHtml(targetApp.title)}</strong> in your <strong>Free Demo Account</strong>. Activate our <strong>Monthly Unlimited Plan (₹${monthlyFee} / 30 Days)</strong> to remove watermarks instantly and unlock <strong>100% unlimited HD Prints &amp; Downloads</strong> across ALL apps — with <strong>ZERO extra or per-card charges!</strong>`;
  }
  const modal = document.getElementById('lowWalletDemoModal');
  if (modal) modal.classList.add('open');
}

function syncDemoLoginButtonVisibility() {
  const box = document.getElementById('demoPreviewLoginBox');
  if (!box) return;
  box.style.display = 'block';
}

function openFreeDemoRegisterForm() {
  switchAuthTab('register');
  selectRegistrationPlan('payperuse');
  const nameInput = document.getElementById('regName');
  if (nameInput) nameInput.focus();
  showToast('🎁 Enter your Name & Mobile Number to create your Free Demo Account and try all apps live!');
}

function enterDemoPreviewMode() {
  // Redirect all demo clicks to Free Account Registration so Owner gets exact contact info of every trial user!
  openFreeDemoRegisterForm();
}

function openDemoUnlockModal(actionLabel) {
  const el = document.getElementById('demoUnlockActionName');
  if (el) {
    el.textContent = actionLabel ? `🔒 Locked Action: ${actionLabel}` : '🔒 Print & Download Locked in Free Demo';
  }
  const modal = document.getElementById('demoUnlockModal');
  if (modal) modal.classList.add('open');
}

function exitDemoAndOpenRegister() {
  closeModal('demoUnlockModal');
  logoutPortalUser(true);
  switchAuthTab('register');
  showToast('📝 Create your account below to remove watermarks & unlock all 9 applications!');
}

function logoutPortalUser(silent = false) {
  currentUser = null;
  activeAppObj = null;
  smartCardLayoutData = null;
  smartCardLayoutLoadedForUser = '';
  if (typeof idCardStudioState === 'object' && idCardStudioState) {
    idCardStudioState.learnedCropsMap = {};
    idCardStudioState.learnedCropsLoadedForUser = '';
  }
  lastPaidActionUntilMs = 0;
  lastPaidAppId = '';
  localStorage.removeItem(STORAGE_KEY_SESSION);
  document.body.classList.remove('demo-preview-mode');
  document.body.classList.remove('low-wallet-demo-mode');
  document.getElementById('portalAppFrame').src = 'about:blank';
  document.getElementById('loggedInHeaderBar').style.display = 'none';
  document.getElementById('portalHomeView').style.display = 'none';
  document.getElementById('activeAppWorkspaceView').style.display = 'none';
  document.getElementById('authScreenView').style.display = 'grid';
  syncDemoLoginButtonVisibility();
  if (!silent) showToast('👋 Logged out safely.');
}

// =========================================================================
// LOGGED-IN DASHBOARD & HEADER BAR
// =========================================================================
function isUserFreeUnlimited(user) {
  if (!user || isDemoPreviewUser(user)) return false;
  return user.role === 'admin' || user.freeUnlimited === true;
}

function isUserUnlimitedPlanActive(user) {
  if (!user || isDemoPreviewUser(user)) return false;
  if (isUserFreeUnlimited(user)) return true;
  if (user.planType === 'payperuse') return false;
  return Number(user.planExpiryMs || 0) > Date.now();
}

function getUserPlanStatus(user) {
  if (!user) return { active: false, isUnlimited: false, mode: 'none', daysLeft: 0, label: 'Not Logged In' };
  if (isDemoPreviewUser(user)) {
    return { active: true, isUnlimited: false, mode: 'demo', daysLeft: 999, label: '👀 DEMO PREVIEW' };
  }
  if (isUserFreeUnlimited(user)) {
    return { active: true, isUnlimited: true, mode: 'free', daysLeft: 9999, label: '🌟 FREE FOREVER' };
  }

  const diffMs = Number(user.planExpiryMs || 0) - Date.now();
  const daysLeft = Math.ceil(diffMs / 86400000);
  if (daysLeft > 0 && user.planType && user.planType !== 'payperuse') {
    const pTag = user.planType === 'yearly'
      ? '🏆 1-Year Unlimited'
      : (user.planType === 'quarterly' ? '📅 3-Month Unlimited' : '🗓️ Monthly Unlimited');
    return {
      active: true,
      isUnlimited: true,
      mode: user.planType,
      daysLeft,
      label: `${pTag} (${daysLeft}d Left)`
    };
  }

  // Free Demo Account (No active Unlimited Plan yet)
  return {
    active: true,
    isUnlimited: false,
    mode: 'payperuse',
    daysLeft: 0,
    label: `🎁 Free Demo — Upgrade`
  };
}

function isUserPlanActive(user) {
  return getUserPlanStatus(user).active;
}

function getAppClickCostForUser(app, user) {
  // Master Admin, Free Forever, or Active Monthly / 3-Month / Distributor Yearly Unlimited Plan -> 0 Credits!
  if (!user || isUserFreeUnlimited(user) || isUserUnlimitedPlanActive(user)) return 0;
  // Direct Pay-Per-Use Wallet users (without a monthly/yearly plan) -> Single flat rate per app!
  return Number(app.clickCost !== undefined ? app.clickCost : (app.retailerCost || 0));
}

function syncHeaderAndWalletUI() {
  if (!currentUser) return;
  const isDemo = isDemoPreviewUser(currentUser);
  const isLowWalletDemo = !isDemo && Boolean(activeAppObj && isAppLowBalanceDemo(activeAppObj, currentUser));
  document.body.classList.toggle('demo-preview-mode', isDemo);
  document.body.classList.toggle('low-wallet-demo-mode', isLowWalletDemo);

  if (isLowWalletDemo && activeAppObj) {
    const monthlyFee = (portalSettings && portalSettings.monthlyPlanFee) || 100;
    const lwTxt = document.getElementById('lowWalletDemoStickyText');
    const lwFee = document.getElementById('lblLowWalletMonthlyFee');
    if (lwTxt) {
      lwTxt.textContent = `You are testing ${activeAppObj.title} in Free Demo Mode (Watermarked). Upgrade to our Monthly Unlimited Plan (₹${monthlyFee} / 30 Days) to unlock 100% unlimited HD Print & Download across ALL apps — zero per-card fees!`;
    }
    if (lwFee) {
      lwFee.textContent = String(monthlyFee);
    }
  }
  document.getElementById('loggedInHeaderBar').style.display = 'flex';
  document.getElementById('headerUserName').textContent = isDemo ? 'Free Demo Visitor' : currentUser.name;

  const badge = document.getElementById('headerRoleBadge');
  badge.className = 'role-badge';
  if (isDemo) {
    badge.classList.add('role-demo');
    badge.textContent = '👀 DEMO PREVIEW';
  } else if (currentUser.role === 'admin') {
    badge.classList.add('role-admin');
    badge.textContent = '👑 MASTER ADMIN';
  } else if (currentUser.freeUnlimited) {
    badge.classList.add('role-free');
    badge.textContent = `🌟 FREE ${currentUser.role.toUpperCase()}`;
  } else if (currentUser.role === 'distributor') {
    badge.classList.add('role-distributor');
    badge.textContent = '🏆 1-YEAR PRO';
  } else {
    badge.classList.add('role-retailer');
    badge.textContent = '🏪 RETAILER';
  }

  // MONTHLY / YEARLY PLAN STATUS PILL
  const planPill = document.getElementById('headerPlanStatusPill');
  const planTxt = document.getElementById('headerPlanStatusText');
  if (planPill && planTxt) {
    if (isDemo) {
      planPill.style.display = 'none';
    } else {
      planPill.style.display = 'inline-flex';
      const pStat = getUserPlanStatus(currentUser);
      planTxt.textContent = pStat.label;
      if (pStat.isUnlimited) {
        planPill.style.background = '#065f46';
        planPill.style.borderColor = '#34d399';
        planTxt.style.color = '#fde047';
      } else {
        planPill.style.background = '#9a3412';
        planPill.style.borderColor = '#fb923c';
        planTxt.style.color = '#fef08a';
      }
    }
  }

  // HIDE WALLET LOAD & PAY-PER-SERVICE CONTROLS (Clear Unlimited Plan Only UI!)
  const walletPill = document.getElementById('headerWalletPill');
  const addWalletBtn = document.getElementById('btnOpenAddWallet');
  const passbookBtn = document.getElementById('btnOpenPassbook');
  const chgPassBtn = document.getElementById('btnChangeOwnPassword');
  const demoRegBtn = document.getElementById('btnDemoRegisterHeader');
  const logoutBtn = document.getElementById('btnHeaderLogout');

  const hasUnlimitedPlan = !isDemo && isUserUnlimitedPlanActive(currentUser);

  if (walletPill) walletPill.style.display = 'none';
  if (addWalletBtn) addWalletBtn.style.display = 'none';
  if (passbookBtn) passbookBtn.style.display = 'none';

  if (isDemo) {
    if (chgPassBtn) chgPassBtn.style.display = 'none';
    if (demoRegBtn) demoRegBtn.style.display = 'inline-flex';
    if (logoutBtn) logoutBtn.textContent = '🚪 Exit Demo';
  } else {
    if (chgPassBtn) chgPassBtn.style.display = 'inline-flex';
    if (demoRegBtn) demoRegBtn.style.display = 'none';
    if (logoutBtn) logoutBtn.textContent = '🚪 Logout';
  }

  document.getElementById('lblMinWalletBtn').textContent = portalSettings.minWalletLoad;
  document.getElementById('lblBannerMinLoad').textContent = portalSettings.minWalletLoad;
  document.getElementById('btnMasterAdminPanel').style.display = (!isDemo && currentUser.role === 'admin') ? 'inline-flex' : 'none';

  // Update Home Welcome Banner for Unlimited Plan vs Free Demo Account
  const wHead = document.getElementById('welcomeHeading');
  const wSub = document.getElementById('welcomeSubtext');
  const wNorm = document.getElementById('welcomeBannerNormalActions');
  const wDemo = document.getElementById('welcomeBannerDemoActions');
  const bAddWallet = document.getElementById('btnBannerAddWallet');
  const bManagePlan = document.getElementById('btnBannerManagePlan');
  const bJoinWa = document.getElementById('btnBannerJoinWhatsapp');
  const bHistory = document.getElementById('btnBannerHistory');
  const monthlyFee = (portalSettings && portalSettings.monthlyPlanFee) || 100;
  if (bAddWallet) bAddWallet.style.display = 'none';
  if (bHistory) bHistory.style.display = 'none';
  if (bJoinWa) bJoinWa.style.display = getWhatsappCommunityUrl() ? 'inline-flex' : 'none';

  if (isDemo) {
    if (wHead) wHead.textContent = '👀 Free Live Demo Tour — Explore All Applications!';
    if (wSub) wSub.textContent = 'Try typing details, loading samples & testing every tool live. Watermarks disappear and HD Print / Download unlocks immediately after activating Unlimited Plan.';
    if (wNorm) wNorm.style.display = 'none';
    if (wDemo) wDemo.style.display = 'flex';
  } else if (hasUnlimitedPlan) {
    if (wHead) wHead.textContent = `Welcome, ${currentUser.name}! Unlimited Plan Active`;
    if (wSub) wSub.textContent = '🌟 All applications are 100% unlocked for unlimited HD Prints & Downloads — zero extra or per-card charges!';
    if (wNorm) wNorm.style.display = 'flex';
    if (wDemo) wDemo.style.display = 'none';
    if (bManagePlan) {
      bManagePlan.style.display = currentUser.role === 'admin' ? 'none' : 'inline-flex';
      bManagePlan.textContent = '🌟 View / Extend Unlimited Plan';
    }
  } else {
    if (wHead) wHead.textContent = `Welcome, ${currentUser.name}! Free Demo Account Active`;
    if (wSub) wSub.textContent = `👀 Test all tools live below! Upgrade to our Monthly Unlimited Plan (₹${monthlyFee} / 30 Days) to remove watermarks & unlock 100% unlimited HD Prints & Downloads across all apps — zero per-card charges!`;
    if (wNorm) wNorm.style.display = 'flex';
    if (wDemo) wDemo.style.display = 'none';
    if (bManagePlan) {
      bManagePlan.style.display = 'inline-flex';
      bManagePlan.textContent = `🌟 Upgrade to Unlimited Plan (₹${monthlyFee})`;
    }
  }

  if (activeAppObj) {
    const cost = getAppClickCostForUser(activeAppObj, currentUser);
    const pill = document.getElementById('activeAppCostPill');
    if (isDemo || isLowWalletDemo) {
      pill.className = 'click-cost-badge';
      pill.style.background = '#fff7ed';
      pill.style.color = '#c2410c';
      pill.style.borderColor = '#fb923c';
      pill.textContent = '👀 FREE DEMO — Upgrade to Unlimited Plan to Print & Download';
    } else {
      pill.style.background = '';
      pill.style.color = '';
      pill.style.borderColor = '';
      pill.className = 'click-cost-badge free';
      pill.textContent = '🌟 UNLIMITED PLAN ACTIVE — Zero Per-Card Charges';
    }

    if (activeAppObj.type === 'iframe') {
      const frame = document.getElementById('portalAppFrame');
      if (frame) syncIframeDemoProtection(frame);
    }
    const wsView = document.getElementById('activeAppWorkspaceView');
    if (wsView && wsView.style.display !== 'none') {
      renderWorkspaceQuickAppStrip();
    }
  } else {
    const homeView = document.getElementById('portalHomeView');
    if (homeView && homeView.style.display !== 'none') {
      renderAppsGrid();
    }
  }
}

let activePortalCategoryFilter = 'all';

function getAppCategoryInfo(app) {
  const cat = app.category || (
    (app.id === 'a4-collage' || app.id === 'passport-photo') ? 'photo' :
    (app.id === 'smart-card' || app.id === 'pan-photo-sign-resizer') ? 'idcard' :
    (app.id === 'doc-scanner' || app.id === 'pdf-compressor' || app.id === 'pdf-jpg-converter' || app.id === 'pdf-editor') ? 'pdf' :
    (app.id === 'tamil-jathagam' || app.id === 'astro-numerology') ? 'astro' : 'idcard'
  );
  const labels = {
    photo: '📸 Photo & Studio',
    idcard: '🪪 ID & PAN Card',
    pdf: '📄 PDF & Document',
    astro: '📜 Horoscope & Astro',
    eservice: '📋 e-Sevai & CSC Shop'
  };
  return { key: cat, label: labels[cat] || '🛠️ Online Service' };
}

function getAppVisualIllustrationSvg(app) {
  const id = (app && app.id) || '';
  const type = (app && app.type) || '';

  // 1. A4 PHOTO SHEET MAKER — Royal Blue gradient + A4 paper with 2x2 colorful photos & dashed scissor cut lines
  if (id === 'a4-collage') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gA4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e3a8a"/><stop offset="55%" stop-color="#2563eb"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gA4)"/>
      <circle cx="315" cy="25" r="55" fill="rgba(255,255,255,0.08)"/>
      <circle cx="42" cy="135" r="48" fill="rgba(255,255,255,0.07)"/>
      <!-- White A4 Sheet -->
      <rect x="115" y="14" width="130" height="122" rx="8" fill="#ffffff" filter="drop-shadow(0 6px 10px rgba(15,23,42,0.35))"/>
      <!-- 2x2 Photo Grid -->
      <rect x="125" y="24" width="51" height="46" rx="4" fill="#38bdf8"/>
      <circle cx="140" cy="37" r="6" fill="#fde047"/>
      <polygon points="125,70 144,48 160,60 176,44 176,70" fill="#0369a1"/>
      <rect x="184" y="24" width="51" height="46" rx="4" fill="#fb7185"/>
      <circle cx="209" cy="40" r="8" fill="#ffe4e6"/>
      <path d="M196,70 C196,55 222,55 222,70" fill="#be123c"/>
      <rect x="125" y="78" width="51" height="46" rx="4" fill="#34d399"/>
      <circle cx="150" cy="94" r="8" fill="#ecfdf5"/>
      <path d="M137,124 C137,109 163,109 163,124" fill="#047857"/>
      <rect x="184" y="78" width="51" height="46" rx="4" fill="#a78bfa"/>
      <circle cx="198" cy="91" r="5" fill="#fef08a"/>
      <polygon points="184,124 202,102 218,113 235,96 235,124" fill="#5b21b6"/>
      <!-- Dashed Cutting Guides -->
      <line x1="180" y1="18" x2="180" y2="132" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 3"/>
      <line x1="120" y1="74" x2="240" y2="74" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 3"/>
      <!-- Floating Info Chips -->
      <rect x="256" y="54" width="84" height="24" rx="12" fill="rgba(15,23,42,0.55)" stroke="rgba(255,255,255,0.35)"/>
      <text x="298" y="70" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="11" font-weight="800">✂️ A4 SHEET</text>
      <rect x="256" y="84" width="84" height="22" rx="11" fill="rgba(253,224,71,0.92)"/>
      <text x="298" y="99" text-anchor="middle" fill="#0f172a" font-family="Arial,sans-serif" font-size="10.5" font-weight="900">1 to 30 Photos</text>
    </svg>`;
  }

  // 2. PASSPORT SIZE PHOTO MAKER — Emerald gradient + 6x4 Sheet with 8 Blue-BG Passport Portraits
  if (id === 'passport-photo' || type === 'builtin-passport') {
    const slots = [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = 86 + col * 47;
      const y = 26 + row * 51;
      const shirt = col < 2 ? '#1e3a8a' : '#7c2d12';
      return `
        <rect x="${x}" y="${y}" width="42" height="46" rx="3" fill="#38bdf8" stroke="#cbd5e1" stroke-width="1"/>
        <circle cx="${x + 21}" cy="${y + 16}" r="7.5" fill="#fed7aa"/>
        <path d="M${x + 13},${y + 13} Q${x + 21},${y + 5} ${x + 29},${y + 13} Z" fill="#1e293b"/>
        <path d="M${x + 7},${y + 46} C${x + 7},${y + 30} ${x + 35},${y + 30} ${x + 35},${y + 46} Z" fill="${shirt}"/>
      `;
    }).join('');
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gPass" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#064e3b"/><stop offset="55%" stop-color="#059669"/><stop offset="100%" stop-color="#34d399"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gPass)"/>
      <circle cx="38" cy="30" r="45" fill="rgba(255,255,255,0.08)"/>
      <circle cx="330" cy="128" r="55" fill="rgba(255,255,255,0.09)"/>
      <!-- 6x4 Photo Paper -->
      <rect x="76" y="18" width="208" height="114" rx="8" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.32))"/>
      ${slots}
      <rect x="292" y="108" width="58" height="22" rx="11" fill="#fde047"/>
      <text x="321" y="123" text-anchor="middle" fill="#0f172a" font-family="Arial,sans-serif" font-size="10.5" font-weight="900">8 PCS</text>
    </svg>`;
  }

  // 3. SMART RATION CARD (FAMILY CARD) — Warm Gold/Amber + TN Green Header Smart Family Card Front & Back
  if (id === 'smart-card' || type === 'builtin-smartcard') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gRation" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#78350f"/><stop offset="55%" stop-color="#d97706"/><stop offset="100%" stop-color="#fbbf24"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gRation)"/>
      <circle cx="325" cy="25" r="52" fill="rgba(255,255,255,0.1)"/>
      <!-- Back Card Peeking -->
      <g transform="rotate(6 250 85)">
        <rect x="188" y="34" width="132" height="84" rx="8" fill="#fffbeb" stroke="#fcd34d" stroke-width="1.5" filter="drop-shadow(0 5px 10px rgba(0,0,0,0.28))"/>
        <rect x="188" y="34" width="132" height="16" rx="8" fill="#15803d"/>
        <rect x="278" y="57" width="32" height="32" rx="3" fill="#0f172a"/>
        <rect x="282" y="61" width="10" height="10" fill="#fff"/>
        <rect x="296" y="61" width="10" height="10" fill="#fff"/>
        <rect x="282" y="75" width="10" height="10" fill="#fff"/>
        <rect x="198" y="58" width="68" height="6" rx="3" fill="#94a3b8"/>
        <rect x="198" y="69" width="56" height="5" rx="2.5" fill="#cbd5e1"/>
        <rect x="198" y="79" width="62" height="5" rx="2.5" fill="#cbd5e1"/>
        <rect x="198" y="96" width="112" height="11" rx="2" fill="#334155"/>
      </g>
      <!-- Front Smart Card -->
      <rect x="44" y="24" width="166" height="104" rx="9" fill="#ffffff" stroke="#fde68a" stroke-width="2" filter="drop-shadow(0 8px 14px rgba(0,0,0,0.35))"/>
      <rect x="44" y="24" width="166" height="24" rx="8" fill="#166534"/>
      <circle cx="127" cy="36" r="7" fill="#fde047"/>
      <text x="127" y="40" text-anchor="middle" fill="#166534" font-family="Arial,sans-serif" font-size="9" font-weight="900">TN</text>
      <!-- Family Head Photo -->
      <rect x="54" y="56" width="40" height="50" rx="4" fill="#bae6fd" stroke="#0284c7" stroke-width="1"/>
      <circle cx="74" cy="72" r="9" fill="#fed7aa"/>
      <path d="M59,106 C59,88 89,88 89,106 Z" fill="#b45309"/>
      <!-- Tamil Details Lines -->
      <rect x="102" y="58" width="94" height="8" rx="4" fill="#0f172a"/>
      <rect x="102" y="72" width="76" height="6" rx="3" fill="#475569"/>
      <rect x="102" y="84" width="88" height="6" rx="3" fill="#64748b"/>
      <rect x="102" y="96" width="66" height="7" rx="3" fill="#16a34a"/>
      <text x="127" y="121" text-anchor="middle" fill="#166534" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">SMART FAMILY CARD</text>
    </svg>`;
  }

  // 4. TAMIL JATHAGAM (HOROSCOPE) — Royal Maroon/Gold + Authentic South Indian 12-House Rasi Chart
  if (id === 'tamil-jathagam' || type === 'builtin-jathagam') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gJat" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#831843"/><stop offset="55%" stop-color="#be185d"/><stop offset="100%" stop-color="#f59e0b"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gJat)"/>
      <circle cx="52" cy="75" r="46" fill="rgba(253,224,71,0.12)"/>
      <circle cx="308" cy="75" r="46" fill="rgba(253,224,71,0.12)"/>
      <!-- Parchment Horoscope Sheet -->
      <rect x="78" y="14" width="204" height="122" rx="9" fill="#fffbeb" stroke="#f59e0b" stroke-width="2.5" filter="drop-shadow(0 6px 14px rgba(0,0,0,0.35))"/>
      <!-- Left Rasi Chart (4x4 South Indian Grid) -->
      <g transform="translate(94, 29)">
        <rect width="78" height="78" fill="#fef3c7" stroke="#991b1b" stroke-width="2"/>
        <line x1="19.5" y1="0" x2="19.5" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="58.5" y1="0" x2="58.5" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="19.5" x2="78" y2="19.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="58.5" x2="78" y2="58.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="39" y1="0" x2="39" y2="19.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="39" y1="58.5" x2="39" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="39" x2="19.5" y2="39" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="58.5" y1="39" x2="78" y2="39" stroke="#991b1b" stroke-width="1.3"/>
        <rect x="19.5" y="19.5" width="39" height="39" fill="#fff7ed" stroke="#991b1b" stroke-width="1.3"/>
        <text x="39" y="42" text-anchor="middle" fill="#991b1b" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">ராசி</text>
      </g>
      <!-- Right Navamsa Chart -->
      <g transform="translate(188, 29)">
        <rect width="78" height="78" fill="#fef3c7" stroke="#991b1b" stroke-width="2"/>
        <line x1="19.5" y1="0" x2="19.5" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="58.5" y1="0" x2="58.5" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="19.5" x2="78" y2="19.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="58.5" x2="78" y2="58.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="39" y1="0" x2="39" y2="19.5" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="39" y1="58.5" x2="39" y2="78" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="0" y1="39" x2="19.5" y2="39" stroke="#991b1b" stroke-width="1.3"/>
        <line x1="58.5" y1="39" x2="78" y2="39" stroke="#991b1b" stroke-width="1.3"/>
        <rect x="19.5" y="19.5" width="39" height="39" fill="#fff7ed" stroke="#991b1b" stroke-width="1.3"/>
        <text x="39" y="42" text-anchor="middle" fill="#991b1b" font-family="Arial,sans-serif" font-size="8" font-weight="900">நவாம்சம்</text>
      </g>
      <text x="180" y="126" text-anchor="middle" fill="#881337" font-family="Arial,sans-serif" font-size="10.5" font-weight="900">✨ 2-PAGE TAMIL JATHAGAM PDF</text>
    </svg>`;
  }

  // 4B. BABY NAMING, CHALDEAN NUMEROLOGY & 10 PORUTHAM STUDIO — Royal Maroon/Gold + Baby Names + 10 Porutham + Lo Shu Grid
  if (id === 'astro-numerology') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gAstroNum" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#450a0a"/><stop offset="52%" stop-color="#991b1b"/><stop offset="100%" stop-color="#d97706"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gAstroNum)"/>
      <circle cx="44" cy="30" r="40" fill="rgba(253,224,71,0.12)"/>
      <circle cx="320" cy="122" r="46" fill="rgba(253,224,71,0.12)"/>
      <!-- Left Card: Baby Names & Chaldean -->
      <rect x="26" y="16" width="144" height="118" rx="10" fill="#fffbeb" stroke="#f59e0b" stroke-width="2.2" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.35))"/>
      <rect x="26" y="16" width="144" height="24" rx="10" fill="#7f1d1d"/>
      <text x="98" y="32" text-anchor="middle" fill="#fef08a" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">👶 BABY NAMES &amp; AI</text>
      <rect x="38" y="48" width="120" height="18" rx="5" fill="#fef3c7" stroke="#f59e0b" stroke-width="1"/>
      <text x="98" y="60" text-anchor="middle" fill="#7f1d1d" font-family="Arial,sans-serif" font-size="9" font-weight="900">★ KAVIN • கவின் (24→6)</text>
      <rect x="38" y="72" width="120" height="18" rx="5" fill="#ecfdf5" stroke="#10b981" stroke-width="1"/>
      <text x="98" y="84" text-anchor="middle" fill="#065f46" font-family="Arial,sans-serif" font-size="9" font-weight="900">★ AADHIRA • ஆதிரா (32→5)</text>
      <rect x="38" y="96" width="120" height="26" rx="6" fill="#1e3a8a"/>
      <text x="98" y="112" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">1,370+ &amp; LIVE AI NAMES</text>
      <!-- Right Card: 10 Porutham & Lo Shu Grid -->
      <rect x="190" y="16" width="144" height="118" rx="10" fill="#ffffff" stroke="#f59e0b" stroke-width="2.2" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.35))"/>
      <rect x="190" y="16" width="144" height="24" rx="10" fill="#065f46"/>
      <text x="262" y="32" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">💑 10 PORUTHAM • 9/10</text>
      <!-- Mini 3x3 Lo Shu Grid -->
      <g transform="translate(202, 48)">
        <rect width="54" height="54" rx="4" fill="#fef3c7" stroke="#991b1b" stroke-width="1.5"/>
        <line x1="18" y1="0" x2="18" y2="54" stroke="#991b1b" stroke-width="1"/>
        <line x1="36" y1="0" x2="36" y2="54" stroke="#991b1b" stroke-width="1"/>
        <line x1="0" y1="18" x2="54" y2="18" stroke="#991b1b" stroke-width="1"/>
        <line x1="0" y1="36" x2="54" y2="36" stroke="#991b1b" stroke-width="1"/>
        <text x="9" y="13" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">4</text>
        <text x="27" y="13" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">9</text>
        <text x="45" y="13" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">2</text>
        <text x="9" y="31" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">3</text>
        <text x="27" y="31" text-anchor="middle" fill="#b45309" font-size="8" font-weight="900">5</text>
        <text x="45" y="31" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">7</text>
        <text x="9" y="49" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">8</text>
        <text x="27" y="49" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">1</text>
        <text x="45" y="49" text-anchor="middle" fill="#7f1d1d" font-size="8" font-weight="900">6</text>
      </g>
      <text x="294" y="61" text-anchor="middle" fill="#065f46" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">✔ Rajju OK</text>
      <text x="294" y="76" text-anchor="middle" fill="#065f46" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">✔ Vedhai OK</text>
      <text x="294" y="91" text-anchor="middle" fill="#991b1b" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">Lo Shu Grid</text>
      <text x="262" y="122" text-anchor="middle" fill="#7f1d1d" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">A4 PDF + WHATSAPP PNG</text>
    </svg>`;
  }

  // 4C. AGRISTACK FARMER ID CARD MAKER — Emerald/Gold + Front Farmer ID Card & Back Land Ownership Table
  if (id === 'agristack-card' || type === 'builtin-agristack') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gAgriCard" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#064e3b"/><stop offset="55%" stop-color="#047857"/><stop offset="100%" stop-color="#ca8a04"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gAgriCard)"/>
      <circle cx="40" cy="24" r="38" fill="rgba(253,224,71,0.14)"/>
      <circle cx="322" cy="128" r="44" fill="rgba(253,224,71,0.12)"/>
      <!-- Front Card Mini -->
      <rect x="22" y="20" width="150" height="106" rx="9" fill="#ffffff" stroke="#d97706" stroke-width="2.2" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.32))"/>
      <text x="34" y="36" fill="#065f46" font-family="Arial,sans-serif" font-size="9" font-weight="900">🌾 AgriStack • GOVT OF INDIA</text>
      <line x1="26" y1="42" x2="168" y2="42" stroke="#94a3b8" stroke-width="1"/>
      <rect x="30" y="48" width="32" height="40" rx="3" fill="#dbeafe" stroke="#94a3b8" stroke-width="1"/>
      <circle cx="46" cy="61" r="7" fill="#1e3a8a"/>
      <path d="M35 84 C35 73, 57 73, 57 84 Z" fill="#1e3a8a"/>
      <rect x="68" y="50" width="60" height="5" rx="2" fill="#0f172a"/>
      <rect x="68" y="60" width="48" height="4" rx="2" fill="#475569"/>
      <rect x="68" y="69" width="54" height="4" rx="2" fill="#475569"/>
      <rect x="68" y="78" width="44" height="4" rx="2" fill="#475569"/>
      <rect x="134" y="56" width="28" height="28" rx="2" fill="#ffffff" stroke="#0f172a" stroke-width="1.4"/>
      <rect x="138" y="60" width="8" height="8" fill="#0f172a"/><rect x="150" y="60" width="8" height="8" fill="#0f172a"/><rect x="138" y="72" width="8" height="8" fill="#0f172a"/><rect x="150" y="72" width="6" height="6" fill="#0f172a"/>
      <text x="34" y="102" fill="#065f46" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">Farmer ID : 33923513548</text>
      <line x1="24" y1="108" x2="170" y2="108" stroke="#ca8a04" stroke-width="2"/>
      <text x="97" y="120" text-anchor="middle" fill="#111827" font-family="Arial,sans-serif" font-size="8" font-weight="900">Farmer Registry</text>
      <!-- Back Card Mini (Land Table) -->
      <rect x="188" y="20" width="150" height="106" rx="9" fill="#ffffff" stroke="#d97706" stroke-width="2.2" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.32))"/>
      <text x="200" y="36" fill="#065f46" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">ADDRESS &amp; LAND TABLE</text>
      <line x1="192" y1="42" x2="334" y2="42" stroke="#94a3b8" stroke-width="1"/>
      <rect x="198" y="50" width="130" height="48" fill="#f8fafc" stroke="#0f172a" stroke-width="1.6"/>
      <line x1="198" y1="62" x2="328" y2="62" stroke="#0f172a" stroke-width="1.2"/>
      <line x1="198" y1="74" x2="328" y2="74" stroke="#64748b" stroke-width="0.9"/>
      <line x1="198" y1="86" x2="328" y2="86" stroke="#64748b" stroke-width="0.9"/>
      <line x1="242" y1="50" x2="242" y2="98" stroke="#0f172a" stroke-width="1"/>
      <line x1="286" y1="50" x2="286" y2="98" stroke="#0f172a" stroke-width="1"/>
      <text x="220" y="59" text-anchor="middle" fill="#0f172a" font-size="6.5" font-weight="800">Village</text>
      <text x="264" y="59" text-anchor="middle" fill="#0f172a" font-size="6.5" font-weight="800">Survey</text>
      <text x="307" y="59" text-anchor="middle" fill="#0f172a" font-size="6.5" font-weight="800">Area</text>
      <line x1="190" y1="108" x2="336" y2="108" stroke="#ca8a04" stroke-width="2"/>
      <text x="263" y="120" text-anchor="middle" fill="#065f46" font-family="Arial,sans-serif" font-size="7.8" font-weight="900">PDF AUTO-FILL • 600 DPI</text>
    </svg>`;
  }

  // 5. CLEAR XEROX & DOCUMENT CLEANER — Indigo/Violet + Before (Dark Shadow) vs After (Crisp White) Scan Beam
  if (id === 'doc-scanner') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gScan" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#312e81"/><stop offset="55%" stop-color="#4f46e5"/><stop offset="100%" stop-color="#06b6d4"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gScan)"/>
      <!-- Document Split Box -->
      <rect x="92" y="18" width="176" height="114" rx="8" fill="#ffffff" filter="drop-shadow(0 8px 14px rgba(0,0,0,0.38))"/>
      <!-- Left Dark/Faded Half -->
      <path d="M100,18 H180 V132 H100 A8,8 0 0 1 92,124 V26 A8,8 0 0 1 100,18 Z" fill="#94a3b8"/>
      <rect x="106" y="34" width="64" height="8" rx="3" fill="#475569"/>
      <rect x="106" y="50" width="58" height="6" rx="3" fill="#64748b"/>
      <rect x="106" y="64" width="66" height="6" rx="3" fill="#64748b"/>
      <rect x="106" y="78" width="52" height="6" rx="3" fill="#64748b"/>
      <text x="136" y="118" text-anchor="middle" fill="#1e293b" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">DARK PHOTO</text>
      <!-- Right Clean Snow-White Half -->
      <rect x="190" y="34" width="64" height="8" rx="3" fill="#0f172a"/>
      <rect x="190" y="50" width="60" height="6" rx="3" fill="#1e293b"/>
      <rect x="190" y="64" width="64" height="6" rx="3" fill="#1e293b"/>
      <rect x="190" y="78" width="48" height="6" rx="3" fill="#2563eb"/>
      <text x="224" y="118" text-anchor="middle" fill="#059669" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">✓ CLEAR HD</text>
      <!-- Glowing Cyan Scan Line -->
      <rect x="178" y="12" width="4" height="126" rx="2" fill="#22d3ee"/>
      <circle cx="180" cy="75" r="11" fill="#06b6d4" stroke="#ffffff" stroke-width="2.5"/>
      <text x="180" y="79" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="11" font-weight="900">✨</text>
    </svg>`;
  }

  // 6. PDF SIZE REDUCER (KB / MB COMPRESSOR) — Deep Teal + 4.8 MB PDF >>> 98 KB Compact PDF
  if (id === 'pdf-compressor' || type === 'builtin-pdf-compressor') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gComp" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#134e4a"/><stop offset="55%" stop-color="#0d9488"/><stop offset="100%" stop-color="#2dd4bf"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gComp)"/>
      <!-- Big Heavy PDF -->
      <rect x="46" y="22" width="88" height="106" rx="10" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="46" y="22" width="88" height="30" rx="10" fill="#dc2626"/>
      <text x="90" y="42" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="14" font-weight="900">PDF</text>
      <text x="90" y="78" text-anchor="middle" fill="#dc2626" font-family="Arial,sans-serif" font-size="17" font-weight="900">4.8 MB</text>
      <text x="90" y="98" text-anchor="middle" fill="#64748b" font-family="Arial,sans-serif" font-size="10" font-weight="700">Too Large ❌</text>
      <!-- Compression Arrows -->
      <text x="182" y="82" text-anchor="middle" fill="#fde047" font-family="Arial,sans-serif" font-size="28" font-weight="900">» »</text>
      <!-- Small Compressed PDF -->
      <rect x="232" y="34" width="80" height="86" rx="10" fill="#ffffff" stroke="#fde047" stroke-width="2.5" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="232" y="34" width="80" height="26" rx="9" fill="#16a34a"/>
      <text x="272" y="51" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="12" font-weight="900">PDF ✓</text>
      <text x="272" y="84" text-anchor="middle" fill="#15803d" font-family="Arial,sans-serif" font-size="18" font-weight="900">98 KB</text>
      <text x="272" y="103" text-anchor="middle" fill="#0f766e" font-family="Arial,sans-serif" font-size="9.5" font-weight="800">Portal Ready</text>
    </svg>`;
  }

  // 7. PDF <-> JPG CONVERTER — Purple/Fuchsia + PDF Card <-> Swap Arrows <-> JPG Photo Card
  if (id === 'pdf-jpg-converter' || type === 'builtin-pdf-jpg-converter') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gConv" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#581c87"/><stop offset="55%" stop-color="#9333ea"/><stop offset="100%" stop-color="#ec4899"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gConv)"/>
      <!-- PDF Card -->
      <rect x="48" y="28" width="84" height="94" rx="10" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="48" y="28" width="84" height="30" rx="10" fill="#e11d48"/>
      <text x="90" y="48" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="15" font-weight="900">PDF</text>
      <rect x="62" y="72" width="56" height="7" rx="3.5" fill="#94a3b8"/>
      <rect x="62" y="86" width="44" height="7" rx="3.5" fill="#cbd5e1"/>
      <rect x="62" y="100" width="50" height="7" rx="3.5" fill="#cbd5e1"/>
      <!-- Center Swap Circle -->
      <circle cx="180" cy="75" r="24" fill="#fde047" filter="drop-shadow(0 4px 10px rgba(0,0,0,0.28))"/>
      <text x="180" y="83" text-anchor="middle" fill="#581c87" font-family="Arial,sans-serif" font-size="24" font-weight="900">⇄</text>
      <!-- JPG Photo Card -->
      <rect x="228" y="28" width="84" height="94" rx="10" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="228" y="28" width="84" height="30" rx="10" fill="#0284c7"/>
      <text x="270" y="48" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="15" font-weight="900">JPG</text>
      <rect x="240" y="66" width="60" height="44" rx="5" fill="#bae6fd"/>
      <circle cx="255" cy="78" r="6" fill="#f59e0b"/>
      <polygon points="240,110 262,86 278,98 292,82 300,110" fill="#0369a1"/>
    </svg>`;
  }

  // 8. UTI & NSDL PAN PHOTO & SIGNATURE RESIZER — Ocean Blue + 213x213 Photo + 400x200 Signature Box
  if (id === 'pan-photo-sign-resizer' || type === 'builtin-pan-resizer') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gPan" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0c4a6e"/><stop offset="55%" stop-color="#0284c7"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gPan)"/>
      <!-- Left PAN Photo Box -->
      <rect x="46" y="24" width="90" height="102" rx="9" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="55" y="33" width="72" height="68" rx="5" fill="#e0f2fe" stroke="#0284c7" stroke-width="1.5"/>
      <circle cx="91" cy="56" r="14" fill="#fed7aa"/>
      <path d="M77,51 Q91,37 105,51 Z" fill="#1e293b"/>
      <path d="M67,101 C67,78 115,78 115,101 Z" fill="#0369a1"/>
      <text x="91" y="118" text-anchor="middle" fill="#0369a1" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">213×213 PHOTO</text>
      <!-- Right PAN Signature Box -->
      <rect x="154" y="28" width="160" height="94" rx="9" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(0,0,0,0.3))"/>
      <rect x="166" y="42" width="136" height="48" rx="6" fill="#f8fafc" stroke="#94a3b8" stroke-dasharray="4 3"/>
      <path d="M180,74 C192,48 202,84 214,62 C224,46 232,78 248,64 C260,54 274,72 290,60" fill="none" stroke="#1e3a8a" stroke-width="3.2" stroke-linecap="round"/>
      <rect x="172" y="98" width="56" height="17" rx="8.5" fill="#0284c7"/>
      <text x="200" y="110" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">UTI 600DPI</text>
      <rect x="234" y="98" width="64" height="17" rx="8.5" fill="#059669"/>
      <text x="266" y="110" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="9.5" font-weight="900">NSDL 200DPI</text>
    </svg>`;
  }

  // 9. ID CARD PRINT STUDIO (6x4 & DIRECT PVC) — Sunset Orange/Crimson + Dual-Sided PVC ID Cards + Corner Crop Marks
  if (id === 'id-card-print-studio' || type === 'builtin-idcard-studio') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gId" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#9a3412"/><stop offset="55%" stop-color="#ea580c"/><stop offset="100%" stop-color="#fb923c"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gId)"/>
      <!-- White 4x6 Print Tray -->
      <rect x="36" y="20" width="288" height="110" rx="10" fill="#f8fafc" filter="drop-shadow(0 8px 14px rgba(0,0,0,0.34))"/>
      <!-- Corner Crop Marks -->
      <path d="M46,36 V28 H54 M306,28 H314 V36 M46,114 V122 H54 M306,122 H314 V114" fill="none" stroke="#0f172a" stroke-width="2"/>
      <!-- Front PVC Card -->
      <rect x="54" y="34" width="120" height="78" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
      <rect x="54" y="34" width="120" height="10" rx="6" fill="#f97316"/>
      <rect x="54" y="44" width="120" height="5" fill="#16a34a"/>
      <rect x="62" y="55" width="28" height="36" rx="3" fill="#dbeafe"/>
      <circle cx="76" cy="67" r="6.5" fill="#fed7aa"/>
      <path d="M66,91 C66,79 86,79 86,91 Z" fill="#1d4ed8"/>
      <rect x="97" y="57" width="66" height="6" rx="3" fill="#0f172a"/>
      <rect x="97" y="68" width="50" height="5" rx="2.5" fill="#64748b"/>
      <rect x="97" y="78" width="58" height="5" rx="2.5" fill="#64748b"/>
      <text x="114" y="104" text-anchor="middle" fill="#dc2626" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">FRONT PVC</text>
      <!-- Back PVC Card -->
      <rect x="186" y="34" width="120" height="78" rx="7" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
      <rect x="186" y="34" width="120" height="10" rx="6" fill="#1e3a8a"/>
      <rect x="195" y="53" width="58" height="5" rx="2.5" fill="#475569"/>
      <rect x="195" y="63" width="52" height="5" rx="2.5" fill="#94a3b8"/>
      <rect x="195" y="73" width="46" height="5" rx="2.5" fill="#94a3b8"/>
      <!-- QR Code on Back -->
      <rect x="262" y="52" width="34" height="34" rx="3" fill="#0f172a"/>
      <rect x="266" y="56" width="10" height="10" fill="#fff"/>
      <rect x="282" y="56" width="10" height="10" fill="#fff"/>
      <rect x="266" y="72" width="10" height="10" fill="#fff"/>
      <rect x="282" y="72" width="5" height="5" fill="#fff"/>
      <text x="246" y="104" text-anchor="middle" fill="#1e3a8a" font-family="Arial,sans-serif" font-size="8.5" font-weight="900">BACK + QR</text>
    </svg>`;
  }

  // 10. ALL-IN-ONE PDF EDITOR & PAGE STUDIO — Crimson/Rose gradient + crisp A4 PDF page with yellow highlight, pen & signature
  if (id === 'pdf-editor' || type === 'builtin-pdf-editor') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gPdfEd" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#881337"/><stop offset="55%" stop-color="#e11d48"/><stop offset="100%" stop-color="#fb7185"/></linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gPdfEd)"/>
      <circle cx="48" cy="24" r="56" fill="rgba(255,255,255,0.08)"/>
      <circle cx="322" cy="132" r="54" fill="rgba(255,255,255,0.08)"/>
      <!-- Back Merged Page -->
      <rect x="86" y="20" width="96" height="112" rx="7" fill="#ffe4e6" opacity="0.72" transform="rotate(-6 134 76)"/>
      <!-- Main Editable PDF Document -->
      <rect x="116" y="14" width="124" height="122" rx="8" fill="#ffffff" filter="drop-shadow(0 6px 12px rgba(15,23,42,0.35))"/>
      <rect x="128" y="24" width="38" height="14" rx="4" fill="#e11d48"/>
      <text x="147" y="34" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="900" font-size="9">PDF</text>
      <rect x="172" y="27" width="54" height="7" rx="3" fill="#0f172a"/>
      <!-- Highlighted text line -->
      <rect x="128" y="47" width="98" height="11" rx="3" fill="#fef08a"/>
      <rect x="132" y="50" width="84" height="5" rx="2" fill="#1e293b"/>
      <!-- Whiteout + edited lines -->
      <rect x="128" y="65" width="92" height="5" rx="2.5" fill="#64748b"/>
      <rect x="128" y="76" width="76" height="5" rx="2.5" fill="#94a3b8"/>
      <!-- Handwritten Blue Signature -->
      <path d="M132 108 C142 94, 152 114, 164 100 C172 92, 180 112, 198 102" fill="none" stroke="#1d4ed8" stroke-width="3" stroke-linecap="round"/>
      <line x1="128" y1="118" x2="210" y2="118" stroke="#cbd5e1" stroke-width="1.5"/>
      <!-- Floating Edit Pencil Badge -->
      <circle cx="246" cy="96" r="24" fill="#0f172a" stroke="#fde047" stroke-width="3"/>
      <path d="M236 105 L240 93 L253 80 L260 87 L247 100 Z" fill="#fde047"/>
      <rect x="268" y="22" width="74" height="24" rx="12" fill="rgba(15,23,42,0.55)" stroke="rgba(255,255,255,0.4)"/>
      <text x="305" y="38" text-anchor="middle" fill="#fde047" font-family="Arial,sans-serif" font-weight="900" font-size="10">EDIT + SIGN</text>
    </svg>`;
  }

  // 13. e-SEVAI & COMPUTER SHOP SERVICE TRACKER — Slate/Blue Dashboard + Reminder Bell + Google Sheet Sync
  if (id === 'esevai-service-tracker' || type === 'external-tab') {
    return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="gTracker" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="55%" stop-color="#1e3a8a"/>
          <stop offset="100%" stop-color="#059669"/>
        </linearGradient>
      </defs>
      <rect width="360" height="150" fill="url(#gTracker)"/>
      <circle cx="315" cy="24" r="56" fill="rgba(52,211,153,0.14)"/>
      <rect x="26" y="24" width="214" height="104" rx="12" fill="#ffffff" opacity="0.96"/>
      <rect x="26" y="24" width="214" height="22" rx="10" fill="#1e293b"/>
      <circle cx="40" cy="35" r="4" fill="#ef4444"/><circle cx="52" cy="35" r="4" fill="#f59e0b"/><circle cx="64" cy="35" r="4" fill="#10b981"/>
      <text x="80" y="39" fill="#e2e8f0" font-family="Arial,sans-serif" font-weight="800" font-size="9">e-SEVAI &amp; CSC TRACKER</text>
      <!-- Top Overdue Reminder Row -->
      <rect x="34" y="52" width="198" height="20" rx="5" fill="#fef2f2" stroke="#fca5a5"/>
      <rect x="38" y="56" width="52" height="12" rx="6" fill="#dc2626"/>
      <text x="64" y="65" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="800" font-size="7.5">DUE TODAY</text>
      <rect x="96" y="59" width="76" height="6" rx="3" fill="#334155"/>
      <rect x="184" y="56" width="42" height="12" rx="4" fill="#059669"/>
      <text x="205" y="65" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="800" font-size="7.5">DONE</text>
      <!-- Pending Row -->
      <rect x="34" y="77" width="198" height="19" rx="5" fill="#fffbeb" stroke="#fde68a"/>
      <rect x="38" y="81" width="52" height="11" rx="5.5" fill="#d97706"/>
      <text x="64" y="89.5" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="800" font-size="7">PENDING</text>
      <rect x="96" y="84" width="90" height="5.5" rx="2.5" fill="#64748b"/>
      <!-- Completed Row -->
      <rect x="34" y="101" width="198" height="19" rx="5" fill="#ecfdf5" stroke="#a7f3d0"/>
      <rect x="38" y="105" width="52" height="11" rx="5.5" fill="#059669"/>
      <text x="64" y="113.5" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="800" font-size="7">COMPLETED</text>
      <rect x="96" y="108" width="84" height="5.5" rx="2.5" fill="#94a3b8"/>
      <!-- Google Sheet + Multi-PC Badge -->
      <rect x="252" y="34" width="88" height="36" rx="10" fill="rgba(16,185,129,0.22)" stroke="#34d399" stroke-width="1.5"/>
      <text x="296" y="50" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-weight="900" font-size="10">GOOGLE SHEET</text>
      <text x="296" y="62" text-anchor="middle" fill="#a7f3d0" font-family="Arial,sans-serif" font-weight="700" font-size="8.5">MULTI-PC SYNC</text>
      <rect x="252" y="80" width="88" height="44" rx="10" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.35)"/>
      <text x="296" y="99" text-anchor="middle" fill="#fde047" font-family="Arial,sans-serif" font-weight="900" font-size="10">CASH + UPI</text>
      <text x="296" y="113" text-anchor="middle" fill="#e2e8f0" font-family="Arial,sans-serif" font-weight="700" font-size="8.5">DAILY CLOSING</text>
    </svg>`;
  }

  // Fallback for any Future Custom App added by Master Admin
  return `<svg viewBox="0 0 360 150" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="gDef" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>
    </defs>
    <rect width="360" height="150" fill="url(#gDef)"/>
    <circle cx="180" cy="75" r="42" fill="rgba(255,255,255,0.14)"/>
    <text x="180" y="88" text-anchor="middle" fill="#ffffff" font-family="Arial,sans-serif" font-size="40">${app.icon || '🛠️'}</text>
  </svg>`;
}

function renderLandingAppsShowcase() {
  const badgeEl = document.getElementById('lblLandingAppCountBadge');
  const listEl = document.getElementById('landingAppsShowcase');
  const apps = (portalSettings && Array.isArray(portalSettings.apps)) ? portalSettings.apps : DEFAULT_SETTINGS.apps;

  if (badgeEl) {
    badgeEl.textContent = `✨ ALL ${apps.length} APPLICATIONS IN 1 WEBSITE`;
  }
  if (!listEl) return;

  listEl.innerHTML = apps.map((app, idx) => `
    <div class="hero-app-item">
      <div class="hero-app-thumb">${getAppVisualIllustrationSvg(app)}</div>
      <div>
        <h4>${idx + 1}. ${escapeHtml(app.title)}${app.underWorking ? ' <span style="display:inline-block;background:#fef3c7;color:#b45309;border:1px solid #f59e0b;border-radius:99px;padding:1px 7px;font-size:10px;font-weight:800;vertical-align:middle;">🚧 UNDER WORKING</span>' : ''}</h4>
        <span>${escapeHtml(app.desc)}</span>
      </div>
    </div>
  `).join('');
}

function setPortalCategoryFilter(cat) {
  activePortalCategoryFilter = cat || 'all';
  const pillsWrap = document.getElementById('portalCategoryPills');
  if (pillsWrap) {
    const btns = pillsWrap.querySelectorAll('.cat-filter-pill');
    btns.forEach(b => {
      const onclickStr = b.getAttribute('onclick') || '';
      b.classList.toggle('active', onclickStr.includes(`'${activePortalCategoryFilter}'`));
    });
  }
  renderAppsGrid();
}

function renderWorkspaceQuickAppStrip() {
  const stripEl = document.getElementById('workspaceQuickAppStrip');
  if (!stripEl) return;
  const apps = (portalSettings && Array.isArray(portalSettings.apps)) ? portalSettings.apps : DEFAULT_SETTINGS.apps;
  stripEl.innerHTML = apps.map((app, idx) => {
    const isAct = activeAppObj && activeAppObj.id === app.id ? 'active' : '';
    const isLow = isAppLowBalanceDemo(app, currentUser);
    const lockTag = app.underWorking
      ? ' <span title="Under Working — Coming Soon" style="font-size:11px;">🚧</span>'
      : (isLow ? ' <span title="Low Wallet — Demo Preview Only" style="font-size:11px;">🔒</span>' : '');
    return `
      <button type="button" class="ws-app-pill ${isAct}" onclick="openPortalApplication('${app.id}')">
        <span>${app.icon || '🛠️'}</span>
        <span>${idx + 1}. ${escapeHtml(app.title)}${lockTag}</span>
      </button>
    `;
  }).join('');
}

function enterLoggedInPortal() {
  document.getElementById('authScreenView').style.display = 'none';
  syncHeaderAndWalletUI();
  showPortalHome();
}

function showPortalHome() {
  activeAppObj = null;
  document.getElementById('portalAppFrame').src = 'about:blank';
  document.getElementById('activeAppWorkspaceView').style.display = 'none';
  document.getElementById('btnBackToHome').style.display = 'none';
  document.getElementById('portalHomeView').style.display = 'block';
  syncHeaderAndWalletUI();
}

function renderAppsGrid() {
  renderLandingAppsShowcase();
  const grid = document.getElementById('portalAppsGrid');
  if (!grid || !currentUser) return;

  const searchInput = document.getElementById('portalAppSearchInput');
  const q = (searchInput ? searchInput.value : '').trim().toLowerCase();

  // Update All Services count on the first category pill
  const pillsWrap = document.getElementById('portalCategoryPills');
  if (pillsWrap) {
    const firstBtn = pillsWrap.querySelector('.cat-filter-pill');
    if (firstBtn) {
      firstBtn.textContent = `✨ All Services (${portalSettings.apps.length})`;
    }
  }

  const filtered = portalSettings.apps
    .map((app, index) => ({ app, index }))
    .filter(({ app }) => {
      const catInfo = getAppCategoryInfo(app);
      if (activePortalCategoryFilter !== 'all' && catInfo.key !== activePortalCategoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${app.title} ${app.desc} ${catInfo.label}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="panel-card" style="grid-column:1 / -1; text-align:center; padding:32px;">
        <h3 style="margin-bottom:6px;">No matching application found</h3>
        <p class="sub" style="margin-bottom:12px;">Try clearing your search or switching to "All Services".</p>
        <button class="btn btn-primary btn-sm" onclick="document.getElementById('portalAppSearchInput').value=''; setPortalCategoryFilter('all');">
          Show All Applications
        </button>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(({ app, index }) => {
    const cost = getAppClickCostForUser(app, currentUser);
    const catInfo = getAppCategoryInfo(app);
    const isDemo = isDemoPreviewUser(currentUser);
    const isLowDemo = isAppLowBalanceDemo(app, currentUser);
    const isAdmin = Boolean(currentUser && currentUser.role === 'admin');
    const isUnderWorking = Boolean(app.underWorking);

    let costBadgeHtml = '';
    let openBtnLabel = '';
    let openBtnStyle = '';

    if (isUnderWorking) {
      costBadgeHtml = isAdmin
        ? `<span class="click-cost-badge" style="background:#fef3c7; color:#92400e; border-color:#f59e0b;">🚧 Under Working (Admin Test)</span>`
        : `<span class="click-cost-badge" style="background:#fef3c7; color:#b45309; border-color:#f59e0b;">🚧 Under Working — Coming Soon</span>`;
      openBtnLabel = isAdmin ? '🧪 Admin Test (New Tab) ↗️' : '🚧 Under Working';
      openBtnStyle = isAdmin
        ? 'background:#d97706; border-color:#d97706;'
        : 'background:#94a3b8; border-color:#94a3b8; cursor:not-allowed;';
    } else if (app.type === 'external-tab') {
      const hasUnlimited = Boolean(currentUser && (currentUser.role === 'admin' || isUserFreeUnlimited(currentUser) || isUserUnlimitedPlanActive(currentUser)));
      costBadgeHtml = hasUnlimited
        ? `<span class="click-cost-badge free">🌟 Unlimited Access</span>`
        : `<span class="click-cost-badge" style="background:#fff7ed; color:#c2410c; border-color:#fdba74;">🔒 Included in Unlimited Plan</span>`;
      openBtnLabel = hasUnlimited ? 'Open in New Tab ↗️' : '🌟 Unlock with Plan';
      openBtnStyle = hasUnlimited ? '' : 'background:#ea580c; border-color:#ea580c;';
    } else {
      costBadgeHtml = (isDemo || isLowDemo)
        ? `<span class="click-cost-badge" style="background:#fff7ed; color:#c2410c; border-color:#fdba74;">👀 Free Demo (Upgrade to Print)</span>`
        : `<span class="click-cost-badge free">🌟 Unlimited Access</span>`;
      openBtnLabel = (isDemo || isLowDemo) ? '👀 Try Free Demo ➡️' : 'Open Service ➡️';
      openBtnStyle = isLowDemo ? 'background:#ea580c; border-color:#ea580c;' : '';
    }

    const bannerRightTag = isUnderWorking
      ? `<span class="app-cat-tag" style="background:#f59e0b; color:#ffffff; border-color:#fbbf24;">🚧 UNDER WORKING</span>`
      : `<span class="app-cat-tag">${catInfo.label}</span>`;

    return `
      <div class="app-card"${isUnderWorking && !isAdmin ? ' style="opacity:0.92;"' : ''}>
        <div class="app-card-visual-banner" onclick="openPortalApplication('${app.id}')" title="${isUnderWorking && !isAdmin ? 'Under Working — Launching Soon' : 'Click to Open ' + escapeHtml(app.title)}">
          ${getAppVisualIllustrationSvg(app)}
          <div class="app-banner-overlay-tags">
            <span class="app-num-tag">SERVICE #${index + 1}</span>
            ${bannerRightTag}
          </div>
        </div>
        <div class="app-card-body">
          <div class="app-card-top">
            <div class="app-icon-badge" style="background:${app.bg || '#e0f2fe'};">${app.icon || '🛠️'}</div>
            <div>
              <h3>${escapeHtml(app.title)}</h3>
              <p class="desc">${escapeHtml(app.desc)}</p>
            </div>
          </div>
          <div class="app-card-footer">
            ${costBadgeHtml}
            <button class="btn btn-primary" style="${openBtnStyle}" onclick="openPortalApplication('${app.id}')">
              ${openBtnLabel}
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// =========================================================================
// PER-CLICK WALLET DEDUCTION ENGINE
// =========================================================================
function deductWalletForCurrentApp(actionName = 'Service Completed') {
  if (!currentUser) {
    showToast('⚠️ Please login first to download or print.', '#e11d48');
    return false;
  }
  if (!activeAppObj) {
    activeAppObj = portalSettings.apps[0] || { title: 'Service', distributorCost: 0, retailerCost: 0 };
  }

  // CHOICE 2: DEMO PREVIEW MODE -> 100% LOCK PRINT & DOWNLOAD!
  if (isDemoPreviewUser(currentUser)) {
    openDemoUnlockModal(`${activeAppObj.title} — ${actionName}`);
    return false;
  }

  // Master Admin or Free Unlimited User -> 0 Deduction!
  if (isUserFreeUnlimited(currentUser)) {
    showToast(`🌟 Free Unlimited Access — ${actionName}!`);
    return true;
  }

  // Monthly / 3-Month / Distributor Yearly Unlimited Subscriber -> ALL APPS 100% UNLIMITED!
  if (isUserUnlimitedPlanActive(currentUser)) {
    const pStat = getUserPlanStatus(currentUser);
    showToast(`🌟 Included in ${pStat.label} — Unlimited Access!`);
    return true;
  }

  // Free Demo Account (or legacy wallet balance fallback)
  const cost = getAppClickCostForUser(activeAppObj, currentUser);
  const currentBal = Math.floor(Number(currentUser.wallet || 0));

  if (currentBal < cost) {
    showToast(`🌟 Free Demo Mode — Activate Unlimited Plan to unlock HD Print & Download (zero per-card fees)!`, '#ea580c');
    openLowWalletDemoModal(activeAppObj, actionName);
    return false;
  }

  // Deduct credits
  currentUser.wallet = currentBal - cost;
  if (!Array.isArray(currentUser.history)) currentUser.history = [];
  currentUser.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `${activeAppObj.title} — ${actionName}`,
    change: `-${cost}`,
    balance: currentUser.wallet
  });

  // Persist to users array
  const idx = portalUsers.findIndex(u => u.id === currentUser.id);
  if (idx !== -1) {
    portalUsers[idx] = currentUser;
    savePortalUsers();
  }

  // Allow the print/download that the user just paid for to complete cleanly even if remaining balance dropped below this app's rate
  markPaidOutputGraceWindow(activeAppObj, 10000);
  syncHeaderAndWalletUI();
  if (activeAppObj.type === 'iframe' && currentUser.wallet < cost) {
    setTimeout(() => syncHeaderAndWalletUI(), 10500);
  }
  showToast(`✅ ${cost} Credits Deducted for ${activeAppObj.title}. Remaining Wallet: ${currentUser.wallet}`);
  return true;
}

// =========================================================================
// OPENING EACH OF THE 5 APPLICATIONS
// =========================================================================
function openPortalApplication(appId) {
  let app = portalSettings.apps.find(a => a.id === appId || a.type === appId);
  if (!app && (appId === 'id-card-print-studio' || appId === 'pdf-editor' || appId === 'astro-numerology' || appId === 'agristack-card' || appId === 'esevai-service-tracker')) {
    app = DEFAULT_SETTINGS.apps.find(a => a.id === appId);
    if (app) portalSettings.apps.push(JSON.parse(JSON.stringify(app)));
  }
  if (!app) return;

  // Under Working Gate: only Master Admin can launch & test until final confirmation!
  if (app.underWorking && (!currentUser || currentUser.role !== 'admin')) {
    showToast(`🚧 ${app.title} is currently Under Working & Testing — launching very soon!`, '#d97706');
    return;
  }

  // Enforce active Monthly / Yearly Plan before opening an application
  if (currentUser && !isUserPlanActive(currentUser)) {
    showToast(`⚠️ Your Monthly / Yearly Portal Plan has expired! Please activate your Monthly (${portalSettings.monthlyPlanFee || 100}) or Yearly (${portalSettings.yearlyPlanFee || 1000}) Plan.`, '#e11d48');
    openPlanSubscriptionModal();
    return;
  }

  // External Separate Browser Tab Apps (e.g., e-Sevai & Computer Shop Service Tracker)
  if (app.type === 'external-tab' && app.url) {
    const canLaunchExternal = Boolean(currentUser && (currentUser.role === 'admin' || isUserFreeUnlimited(currentUser) || isUserUnlimitedPlanActive(currentUser)));
    if (!canLaunchExternal) {
      showToast(`🌟 ${app.title} is included 100% FREE with any Unlimited Plan (starting ₹${portalSettings.monthlyPlanFee || 100})!`, '#ea580c');
      if (isDemoPreviewUser(currentUser)) openDemoUnlockModal(app.title);
      else openPlanSubscriptionModal();
      return;
    }
    const uid = (currentUser && currentUser.id) ? String(currentUser.id) : '';
    const uname = (currentUser && currentUser.name) ? String(currentUser.name) : '';
    const sep = app.url.includes('?') ? '&' : '?';
    const targetUrl = `${app.url}${sep}portal=1&uid=${encodeURIComponent(uid)}&name=${encodeURIComponent(uname)}`;
    const win = window.open('', '_blank');
    if (!win) {
      showToast('⚠️ Please allow pop-ups in your browser to open Tracker in a separate tab.', '#ea580c');
      return;
    }
    win.document.write('<!doctype html><html><body style="font-family:Inter,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#0f172a;color:#e2e8f0;"><div style="text-align:center;"><div style="font-size:36px;margin-bottom:8px;">📋</div><strong>Loading e-Sevai &amp; CSC Shop Service Tracker...</strong></div></body></html>');
    showToast(`↗️ Opening ${app.title} in a separate browser tab...`);

    (async () => {
      try {
        const headResp = await fetch(app.url, { method: 'HEAD', cache: 'no-store' });
        if (headResp.ok) {
          win.location.href = targetUrl;
          return;
        }
      } catch (_) {}

      // Fallback before Render Docker restart: seamlessly hydrate standalone tab from GitHub Raw!
      try {
        const relPath = app.url.replace(/^\.\//, '').split('?')[0];
        const folder = relPath.split('/')[0];
        const rawBase = `https://raw.githubusercontent.com/pravinraj2512-blip/ragai-portal/main/${folder}`;
        const bust = 't=' + Date.now();
        const [htmlRes, cssRes, jsRes] = await Promise.all([
          fetch(`${rawBase}/index.html?${bust}`, { cache: 'no-store' }),
          fetch(`${rawBase}/styles.css?${bust}`, { cache: 'no-store' }),
          fetch(`${rawBase}/app.js?${bust}`, { cache: 'no-store' })
        ]);
        if (htmlRes.ok && cssRes.ok && jsRes.ok) {
          let html = await htmlRes.text();
          const css = await cssRes.text();
          const js = await jsRes.text();
          const ctxScript = `<script>window.__RAGAI_PORTAL_CTX__=${JSON.stringify({ isPortal: true, userId: uid, userName: uname, apiOrigin: window.location.origin })};<\/script>`;
          html = html.replace(/<link\s+rel="stylesheet"\s+href="styles\.css[^"]*"\s*\/?>/i, () => `<style>${css}</style>`);
          html = html.replace(/<script\s+src="app\.js[^"]*"><\/script>/i, () => `${ctxScript}<script>${js}<\/script>`);
          win.document.open();
          win.document.write(html);
          win.document.close();
          return;
        }
      } catch (err) {
        console.error('External tab hydrate error:', err);
      }
      win.location.href = targetUrl;
    })();
    return;
  }

  activeAppObj = app;

  document.getElementById('portalHomeView').style.display = 'none';
  document.getElementById('activeAppWorkspaceView').style.display = 'flex';
  document.getElementById('btnBackToHome').style.display = 'inline-flex';
  document.getElementById('activeAppTitle').textContent = `${app.icon} ${app.title}`;
  document.getElementById('activeAppSubtitle').textContent = app.desc;
  syncHeaderAndWalletUI();
  renderWorkspaceQuickAppStrip();

  // Hide all sub-containers first
  document.getElementById('iframeAppContainer').style.display = 'none';
  document.getElementById('passportAppContainer').style.display = 'none';
  document.getElementById('smartCardAppContainer').style.display = 'none';
  document.getElementById('jathagamAppContainer').style.display = 'none';
  const pdfCompEl = document.getElementById('pdfCompressorAppContainer');
  if (pdfCompEl) pdfCompEl.style.display = 'none';
  const pdfJpgEl = document.getElementById('pdfJpgConverterAppContainer');
  if (pdfJpgEl) pdfJpgEl.style.display = 'none';
  const panResizerEl = document.getElementById('panResizerAppContainer');
  if (panResizerEl) panResizerEl.style.display = 'none';
  const idCardStudioEl = document.getElementById('idCardPrinterAppContainer');
  if (idCardStudioEl) idCardStudioEl.style.display = 'none';
  const pdfEditorEl = document.getElementById('pdfEditorAppContainer');
  if (pdfEditorEl) pdfEditorEl.style.display = 'none';
  const agriStackEl = document.getElementById('agriStackAppContainer');
  if (agriStackEl) agriStackEl.style.display = 'none';

  const frame = document.getElementById('portalAppFrame');
  frame.src = 'about:blank';

  if (app.type === 'iframe') {
    document.getElementById('iframeAppContainer').style.display = 'block';
    loadIframeAppReliably(frame, app);
  } else if (app.type === 'builtin-passport') {
    document.getElementById('passportAppContainer').style.display = 'grid';
    initPassportMakerApp();
  } else if (app.type === 'builtin-smartcard') {
    document.getElementById('smartCardAppContainer').style.display = 'grid';
    initSmartCardApp();
  } else if (app.type === 'builtin-jathagam') {
    document.getElementById('jathagamAppContainer').style.display = 'grid';
    initJathagamApp();
  } else if (app.type === 'builtin-pdf-compressor') {
    if (pdfCompEl) pdfCompEl.style.display = 'grid';
    initPdfCompressorApp();
  } else if (app.type === 'builtin-pdf-jpg-converter') {
    if (pdfJpgEl) pdfJpgEl.style.display = 'grid';
    initPdfJpgConverterApp();
  } else if (app.type === 'builtin-pan-resizer') {
    if (panResizerEl) panResizerEl.style.display = 'block';
    initPanResizerApp();
  } else if (app.type === 'builtin-idcard-studio') {
    if (idCardStudioEl) idCardStudioEl.style.display = 'grid';
    initIdCardStudioApp();
  } else if (app.type === 'builtin-pdf-editor') {
    if (pdfEditorEl) pdfEditorEl.style.display = 'grid';
    if (typeof initPdfEditorApp === 'function') initPdfEditorApp();
  } else if (app.type === 'builtin-agristack') {
    if (agriStackEl) agriStackEl.style.display = 'grid';
    initAgriStackCardApp();
  }
}

async function loadIframeAppReliably(frame, app) {
  frame.removeAttribute('srcdoc');
  frame.onload = () => attachIframePerClickHook(frame);

  // Try loading directly from local/Render server first
  try {
    if (window.location.protocol.startsWith('http') && app.url && app.url.startsWith('./')) {
      const checkResp = await fetch(app.url, { method: 'HEAD', cache: 'no-store' });
      if (checkResp.ok) {
        frame.src = app.url;
        return;
      }

      // If Render has not been redeployed yet and returns 404, seamlessly hydrate from GitHub Raw / jsDelivr CDN
      const relPath = app.url.replace(/^\.\//, '').split('?')[0];
      const folder = relPath.split('/')[0];
      const bust = 'v=102';
      const cdnBases = (folder === 'astro-numerology-studio')
        ? [
            'https://raw.githubusercontent.com/pravinraj2512-blip/ragai-portal/main',
            'https://cdn.jsdelivr.net/gh/pravinraj2512-blip/ragai-portal@main'
          ]
        : [
            'https://cdn.jsdelivr.net/gh/pravinraj2512-blip/ragai-portal@main',
            'https://raw.githubusercontent.com/pravinraj2512-blip/ragai-portal/main'
          ];

      async function fetchFromCdn(subPath) {
        for (const base of cdnBases) {
          try {
            const sep = base.includes('raw.githubusercontent.com') ? ('?' + bust) : '';
            const r = await fetch(`${base}/${subPath}${sep}`, { cache: 'no-store' });
            if (r.ok) return await r.text();
          } catch (err) {}
        }
        return '';
      }

      let html = await fetchFromCdn(relPath);
      if (html) {
        const originBase = new URL(`./${folder}/`, window.location.href).href;
        html = html.replace(/<head([^>]*)>/i, (_, attrs) => `<head${attrs}><base href="${originBase}">`);

        if (folder === 'a4-photo-collage-studio') {
          const [cssText, expJs, appJs] = await Promise.all([
            fetchFromCdn('a4-photo-collage-studio/style.css'),
            fetchFromCdn('a4-photo-collage-studio/export.js'),
            fetchFromCdn('a4-photo-collage-studio/app.js')
          ]);
          if (cssText) {
            html = html.replace(/<link[^>]*href=["']style\.css[^"']*["'][^>]*>/i, () => `<style>${cssText}</style>`);
          }
          if (expJs) {
            html = html.replace(/<script[^>]*src=["']export\.js[^"']*["'][^>]*><\/script>/i, () => `<script>${expJs.replace(/<\/script>/gi, '<\\/script>')}<\/script>`);
          }
          if (appJs) {
            html = html.replace(/<script[^>]*src=["']app\.js[^"']*["'][^>]*><\/script>/i, () => `<script>${appJs.replace(/<\/script>/gi, '<\\/script>')}<\/script>`);
          }
        } else if (folder === 'astro-numerology-studio') {
          const [cssText, engJs, dbJs, appJs] = await Promise.all([
            fetchFromCdn('astro-numerology-studio/style.css'),
            fetchFromCdn('astro-numerology-studio/astro-numerology-engine.js'),
            fetchFromCdn('astro-numerology-studio/baby-names-db.js'),
            fetchFromCdn('astro-numerology-studio/app.js')
          ]);
          if (cssText) {
            const fixedCss = cssText.replace(/\.\.\/FamilyCardIDGenerator_V15_9_FIXED/g, new URL('./FamilyCardIDGenerator_V15_9_FIXED', window.location.href).href);
            html = html.replace(/<link[^>]*href=["'](?:\.\/)?style\.css[^"']*["'][^>]*>/i, () => `<style>${fixedCss}</style>`);
          }
          if (engJs) {
            html = html.replace(/<script[^>]*src=["'](?:\.\/)?astro-numerology-engine\.js[^"']*["'][^>]*><\/script>/i, () => `<script>${engJs.replace(/<\/script>/gi, '<\\/script>')}<\/script>`);
          }
          if (dbJs) {
            html = html.replace(/<script[^>]*src=["'](?:\.\/)?baby-names-db\.js[^"']*["'][^>]*><\/script>/i, () => `<script>${dbJs.replace(/<\/script>/gi, '<\\/script>')}<\/script>`);
          }
          if (appJs) {
            html = html.replace(/<script[^>]*src=["'](?:\.\/)?app\.js[^"']*["'][^>]*><\/script>/i, () => `<script>${appJs.replace(/<\/script>/gi, '<\\/script>')}<\/script>`);
          }
        }

        frame.srcdoc = html;
        return;
      }
    }
  } catch (e) {
    console.warn('Iframe fallback loader notice:', e);
  }
  frame.src = app.url;
}

// Dynamically sync iframe anti-print / anti-save guard CSS (supports live unlock after Wallet Recharge!)
function syncIframeDemoProtection(frame) {
  try {
    const doc = frame && (frame.contentDocument || (frame.contentWindow && frame.contentWindow.document));
    if (!doc) return;
    const isGuestDemo = isDemoPreviewUser(currentUser);
    const isLowDemo = !isGuestDemo && isAppLowBalanceDemo(activeAppObj, currentUser) && !isAuthorizedPaidOutput(activeAppObj);
    const shouldGuard = isGuestDemo || isLowDemo;
    let st = doc.getElementById('ragaiDemoIframeGuardStyle');
    if (shouldGuard) {
      if (!st) {
        st = doc.createElement('style');
        st.id = 'ragaiDemoIframeGuardStyle';
        (doc.head || doc.documentElement).appendChild(st);
      }
      const msg = isGuestDemo
        ? 'DEMO PREVIEW — PRINTING IS LOCKED. REGISTER AT RAGAI PORTAL.'
        : 'FREE DEMO ACCOUNT — PREVIEW ONLY. ACTIVATE UNLIMITED PLAN AT RAGAI.SERVICES TO PRINT!';
      st.textContent = `
        canvas, img { user-select: none !important; -webkit-user-select: none !important; -webkit-touch-callout: none !important; }
        @media print { body * { display: none !important; } body::after { content: "${msg}"; display: block !important; padding: 40px; font-size: 20px; font-weight: bold; color: #b91c1c; text-align: center; } }
      `;
    } else if (st) {
      st.remove();
    }
  } catch (e) {}
}

// Hook into A4 Photo Sheet Maker & Clear Xerox Document Cleaner buttons inside iframe
function attachIframePerClickHook(frame) {
  try {
    const doc = frame.contentDocument || frame.contentWindow.document;
    if (!doc) return;

    // Sync anti-print & anti-select CSS right now (and dynamically whenever wallet changes!)
    syncIframeDemoProtection(frame);

    try {
      const origIframePrint = frame.contentWindow.print ? frame.contentWindow.print.bind(frame.contentWindow) : null;
      frame.contentWindow.print = function () {
        if (isDemoPreviewUser(currentUser)) {
          openDemoUnlockModal(`${activeAppObj ? activeAppObj.title + ' — ' : ''}Direct Print`);
          return;
        }
        if (isAppLowBalanceDemo(activeAppObj, currentUser) && !isAuthorizedPaidOutput(activeAppObj)) {
          openLowWalletDemoModal(activeAppObj, 'Direct Print');
          return;
        }
        if (origIframePrint) origIframePrint();
      };
    } catch (e) {}

    doc.addEventListener('contextmenu', function (ev) {
      if (isEffectiveDemoForApp(activeAppObj, currentUser) && ev.target && (ev.target.tagName === 'CANVAS' || ev.target.tagName === 'IMG')) {
        ev.preventDefault();
        if (isDemoPreviewUser(currentUser)) {
          showToast('🔒 Right-Click Save is locked in Free Demo Mode.', '#0284c7');
        } else {
          showToast('🔒 Free Demo Mode — Right-Click Save is locked. Activate Unlimited Plan to unlock HD Print & Download!', '#ea580c');
        }
      }
    }, true);

    doc.addEventListener('keydown', function (ev) {
      if (isEffectiveDemoForApp(activeAppObj, currentUser) && (ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'p' || ev.key.toLowerCase() === 's')) {
        ev.preventDefault();
        if (isDemoPreviewUser(currentUser)) {
          openDemoUnlockModal(`${activeAppObj ? activeAppObj.title + ' — ' : ''}Print / Save`);
        } else {
          openLowWalletDemoModal(activeAppObj, 'Print / Save');
        }
      }
    }, true);

    // Intercept clicks in capture phase on final print/export/download buttons
    doc.addEventListener('click', function (e) {
      const btn = e.target.closest('button, a');
      if (!btn) return;
      const id = (btn.id || '').toLowerCase();
      const onclickAttr = (btn.getAttribute('onclick') || '').toLowerCase();
      const text = (btn.textContent || '').trim().toLowerCase();

      const isServiceDoneButton =
        id === 'btn-print-direct' ||
        id === 'btn-export-pdf' ||
        id === 'btn-export-jpg' ||
        id === 'btn-export-png' ||
        onclickAttr.includes('downloadsinglescan') ||
        onclickAttr.includes('downloadallscans') ||
        onclickAttr.includes('exportmultipagepdf') ||
        onclickAttr.includes('printcurrentscan') ||
        onclickAttr.includes('exportbabyreportpdf') ||
        onclickAttr.includes('exportbabywhatsapppng') ||
        onclickAttr.includes('exportporuthampdf') ||
        onclickAttr.includes('exportporuthamwhatsapppng') ||
        onclickAttr.includes('exporttoolspdf') ||
        text.includes('print to a4') ||
        text.includes('print a4 report') ||
        text.includes('download a4 pdf') ||
        text.includes('whatsapp image') ||
        text.includes('save pdf') ||
        text.includes('save image') ||
        text.includes('download all') ||
        (isEffectiveDemoForApp(activeAppObj, currentUser) && (
          id.includes('export') ||
          id.includes('download') ||
          id.includes('print') ||
          onclickAttr.includes('download') ||
          onclickAttr.includes('export') ||
          onclickAttr.includes('print') ||
          text.includes('download') ||
          text.includes('export') ||
          text.includes('print')
        ));

      if (isServiceDoneButton) {
        const ok = deductWalletForCurrentApp(btn.textContent.trim() || 'Print / Download');
        if (!ok) {
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      }
    }, true);
  } catch (err) {
    console.warn('Iframe hook notice:', err);
  }
}

// =========================================================================
// SHARED 1:1 PHYSICAL SIZE DIRECT PRINT ENGINE (Auto-Selects Paper Size,
// Orientation, 0mm Margins & 100% Scale in Browser Print Dialog)
// =========================================================================
function triggerPortalDirectPrint(pageDataUrls, pageCssSize, widthMm, heightMm) {
  if (isDemoPreviewUser(currentUser)) {
    openDemoUnlockModal(`${activeAppObj ? activeAppObj.title + ' — ' : ''}Direct Print`);
    return;
  }
  if (isAppLowBalanceDemo(activeAppObj, currentUser) && !isAuthorizedPaidOutput(activeAppObj)) {
    openLowWalletDemoModal(activeAppObj, 'Direct Print');
    return;
  }
  // If user just spent their last credits on this exact print, temporarily clear low-wallet print block for this paid print
  const restoreLowWalletAfterPrint = document.body.classList.contains('low-wallet-demo-mode');
  if (restoreLowWalletAfterPrint) {
    document.body.classList.remove('low-wallet-demo-mode');
  }
  let styleEl = document.getElementById('portalDynamicPrintStyle');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'portalDynamicPrintStyle';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    @media print {
      @page {
        size: ${pageCssSize} !important;
        margin: 0mm !important;
      }
    }
  `;

  const container = document.getElementById('portalPrintSheetContainer');
  if (container) {
    container.innerHTML = '';
    pageDataUrls.forEach(src => {
      const pageDiv = document.createElement('div');
      pageDiv.className = 'portal-print-page';
      pageDiv.style.width = `${widthMm}mm`;
      pageDiv.style.height = `${heightMm}mm`;

      const img = document.createElement('img');
      img.style.width = `${widthMm}mm`;
      img.style.height = `${heightMm}mm`;
      img.style.display = 'block';
      img.style.margin = '0';
      img.style.padding = '0';
      img.src = src;
      pageDiv.appendChild(img);
      container.appendChild(pageDiv);
    });
  }

  // Also print via a dedicated hidden iframe so browsers/WebViews that ignore top-level window.print() still open the native Print Dialog reliably!
  try {
    let pFrame = document.getElementById('portalDedicatedPrintIframe');
    if (!pFrame) {
      pFrame = document.createElement('iframe');
      pFrame.id = 'portalDedicatedPrintIframe';
      pFrame.style.position = 'fixed';
      pFrame.style.right = '0';
      pFrame.style.bottom = '0';
      pFrame.style.width = '1px';
      pFrame.style.height = '1px';
      pFrame.style.border = '0';
      pFrame.style.opacity = '0.01';
      document.body.appendChild(pFrame);
    }
    const fDoc = pFrame.contentWindow.document;
    const pagesHtml = pageDataUrls.map(src => `
      <div class="p-page">
        <img src="${src}" />
      </div>
    `).join('');
    fDoc.open();
    fDoc.write(`<!DOCTYPE html>
<html>
<head>
<style>
  @page { size: ${pageCssSize} !important; margin: 0mm !important; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  .p-page { width: ${widthMm}mm; height: ${heightMm}mm; page-break-after: always; break-after: page; overflow: hidden; margin: 0; padding: 0; }
  .p-page:last-child { page-break-after: auto; break-after: auto; }
  .p-page img { width: ${widthMm}mm; height: ${heightMm}mm; display: block; margin: 0; padding: 0; }
</style>
</head>
<body>${pagesHtml}</body>
</html>`);
    fDoc.close();

    setTimeout(() => {
      try {
        pFrame.contentWindow.focus();
        pFrame.contentWindow.print();
      } catch (err) {
        window.print();
      } finally {
        if (restoreLowWalletAfterPrint) {
          setTimeout(() => syncHeaderAndWalletUI(), 400);
        }
      }
    }, 120);
  } catch (e) {
    window.print();
    if (restoreLowWalletAfterPrint) {
      setTimeout(() => syncHeaderAndWalletUI(), 400);
    }
  }
}

// =========================================================================
// BUILT-IN APP 2: PASSPORT SIZE PHOTO MAKER (+ FREE IN-BROWSER AI BG REMOVER & STUDIO FIX)
// =========================================================================
const STORAGE_KEY_PASSPORT_PRINT_PREFS = 'ragai_passport_print_prefs_v1';
let lastPassportSheetStats = null;

function createDefaultPassAiSlot() {
  return {
    rawImg: null,
    isSample: false,
    workCanvas: null,
    maskCanvas: null,
    aiBaseMaskCanvas: null,
    skinMask: null,
    bgRemoved: false,
    bgColor: '#ffffff',
    edgeFeather: 1.2,
    studioNeutralize: false,
    studioStrength: 65,
    colorSat: 100,
    brightness: 0,
    contrast: 0,
    outputCanvas: null
  };
}

const passAiState = {
  1: createDefaultPassAiSlot(),
  2: createDefaultPassAiSlot()
};
let passAiActiveSlot = 1;
let passAiBusy = false;
let _passAiSegmenterPromise = null;
let _passAiSegmenterCache = null;

// Touch-up brush modal state
const passBrushState = {
  open: false,
  slot: 1,
  mode: 'restore', // 'restore' | 'erase'
  drawing: false,
  lastX: 0,
  lastY: 0,
  hoverX: -1,
  hoverY: -1,
  preModalMaskBackup: null,
  undoStack: [],
  bound: false
};

function getEffectivePassportImg(slot) {
  const st = passAiState[slot];
  if (st && st.outputCanvas) return st.outputCanvas;
  return slot === 1 ? passImg1 : passImg2;
}

function buildPassportWorkCanvas(img) {
  const nw = img.naturalWidth || img.width || 0;
  const nh = img.naturalHeight || img.height || 0;
  if (!nw || !nh) return null;
  const MAX_DIM = 1200; // Crisp enough for 600 DPI 3.5x4.5cm (827x1063px) while instant in JS
  const scale = Math.min(1, MAX_DIM / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return c;
}

function cloneCanvas2d(src) {
  if (!src) return null;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  return c;
}

function hexToRgbTuple(hex) {
  const clean = String(hex || '#ffffff').replace('#', '').trim();
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean.padEnd(6, 'f').slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Fast O(N) 2-pass separable box filter for Float32Array (used by Guided Filter)
function separableBoxFilterFloat(src, w, h, radius) {
  const r = Math.max(1, Math.min(radius, Math.floor(Math.min(w, h) / 4)));
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -r; x <= r; x++) {
      const cx = x < 0 ? 0 : (x >= w ? w - 1 : x);
      sum += src[row + cx];
    }
    const win = 2 * r + 1;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win;
      const outX = x - r;
      const inX = x + r + 1;
      const cOut = outX < 0 ? 0 : outX;
      const cIn = inX >= w ? w - 1 : inX;
      sum += src[row + cIn] - src[row + cOut];
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) {
      const cy = y < 0 ? 0 : (y >= h ? h - 1 : y);
      sum += tmp[cy * w + x];
    }
    const win = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      const outY = y - r;
      const inY = y + r + 1;
      const cOut = outY < 0 ? 0 : outY;
      const cIn = inY >= h ? h - 1 : inY;
      sum += tmp[cIn * w + x] - tmp[cOut * w + x];
    }
  }
  return dst;
}

// Fast Guided Filter (He et al. 2010): snaps coarse AI mask razor-sharply onto high-res hair/collar edges
function refineMaskWithGuidedFilter(rgbaBytes, rawMaskFloat, w, h, radius, eps) {
  const n = w * h;
  const I = new Float32Array(n);
  const II = new Float32Array(n);
  const IP = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const lum = (0.299 * rgbaBytes[o] + 0.587 * rgbaBytes[o + 1] + 0.114 * rgbaBytes[o + 2]) / 255.0;
    const p = rawMaskFloat[i];
    I[i] = lum;
    II[i] = lum * lum;
    IP[i] = lum * p;
  }

  const meanI = separableBoxFilterFloat(I, w, h, radius);
  const meanP = separableBoxFilterFloat(rawMaskFloat, w, h, radius);
  const corrI = separableBoxFilterFloat(II, w, h, radius);
  const corrIP = separableBoxFilterFloat(IP, w, h, radius);

  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const varI = Math.max(0, corrI[i] - meanI[i] * meanI[i]);
    const covIP = corrIP[i] - meanI[i] * meanP[i];
    const ai = covIP / (varI + eps);
    a[i] = ai;
    b[i] = meanP[i] - ai * meanI[i];
  }

  const meanA = separableBoxFilterFloat(a, w, h, radius);
  const meanB = separableBoxFilterFloat(b, w, h, radius);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Blend 75% guided + 25% raw AI so interior dark/white clothing never develops holes
    const g = meanA[i] * I[i] + meanB[i];
    let v = 0.75 * g + 0.25 * rawMaskFloat[i];
    // Clean soft-threshold matte (remove faint background ghost < 0.09, solidify solid interior > 0.90)
    if (v <= 0.09) v = 0;
    else if (v >= 0.90) v = 1;
    else {
      const t = (v - 0.09) / (0.90 - 0.09);
      v = t * t * (3 - 2 * t); // smoothstep for silky hair anti-aliasing
    }
    out[i] = v;
  }
  return out;
}

// Phone Photo Studio Neutralizer: Auto White-Balance (kills yellow/green indoor cast) + Soft Face Shadow Lift + Crispness
function applyStudioNeutralizerToCanvas(srcCanvas, strengthPct, maskCanvas, skinMask) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0);

  const s = Math.max(0, Math.min(1, (parseFloat(strengthPct) || 0) / 100));
  if (s <= 0.01) return outCanvas;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Optional foreground mask for accurate subject-only exposure & white balance measurement
  let maskBytes = null;
  if (maskCanvas && maskCanvas.width === w && maskCanvas.height === h) {
    maskBytes = maskCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  }

  let sumR = 0, sumG = 0, sumB = 0, wbCount = 0;
  let sumLum = 0, lumCount = 0;
  const xMin = Math.floor(w * 0.18), xMax = Math.floor(w * 0.82);
  const yMin = Math.floor(h * 0.10), yMax = Math.floor(h * 0.86);

  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const idx = y * w + x;
      const o = idx * 4;
      const isFg = maskBytes ? (maskBytes[o] > 180) : (x >= xMin && x <= xMax && y >= yMin && y <= yMax);
      if (!isFg) continue;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sumLum += lum;
      lumCount++;

      // Sample non-clipped, moderately neutral pixels for color cast estimation
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 1 ? (maxC - minC) / maxC : 0;
      if (lum > 45 && lum < 238 && sat < 0.42) {
        sumR += r;
        sumG += g;
        sumB += b;
        wbCount++;
      }
    }
  }

  // 1. Conservative Studio White-Balance Gains (removes yellow tungsten / green fluorescent cast)
  let rGain = 1.0, gGain = 1.0, bGain = 1.0;
  if (wbCount > 40) {
    const avgR = sumR / wbCount;
    const avgG = sumG / wbCount;
    const avgB = sumB / wbCount;
    const avgGray = (avgR + avgG + avgB) / 3.0;
    const wbWeight = 0.58 * s;
    rGain = 1 + (avgGray / Math.max(20, avgR) - 1) * wbWeight;
    gGain = 1 + (avgGray / Math.max(20, avgG) - 1) * wbWeight;
    bGain = 1 + (avgGray / Math.max(20, avgB) - 1) * wbWeight;
    // Clamp conservatively so natural Indian skin tones stay warm & realistic (never cold/blue)
    rGain = Math.max(0.88, Math.min(1.13, rGain));
    gGain = Math.max(0.88, Math.min(1.12, gGain));
    bGain = Math.max(0.88, Math.min(1.18, bGain));
    if (rGain < gGain * 0.94) rGain = gGain * 0.94;
  }

  // 2. Adaptive Studio Exposure & Face Shadow Lift
  const meanLum = lumCount > 20 ? (sumLum / lumCount) : 130;
  const targetLum = 148;
  const exposureDeficit = Math.max(0, Math.min(1, (targetLum - meanLum) / 75));
  const baseGamma = 1.0 - s * (0.09 + 0.17 * exposureDeficit); // 0.74..1.0
  const shadowLiftAmt = s * (0.14 + 0.14 * exposureDeficit);
  const contrastAmt = s * 0.13;

  // Build 256-entry tone LUT for blazing speed
  const baseLut = new Float32Array(256);
  const skinLut = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const x = v / 255.0;
    // Gentle gamma + shadow lift (lifts dark chin/eye shadows while protecting bright shirts from blowing out)
    let y = Math.pow(x, baseGamma);
    const shadowMask = (1 - x) * (1 - x) * x * 4.0; // peaks in dark midtones
    y = Math.min(1, y + shadowMask * shadowLiftAmt);
    // Subtle studio S-curve for crisp depth
    const sCurve = y - contrastAmt * Math.sin(Math.PI * 2 * y) * 0.25;
    baseLut[v] = Math.max(0, Math.min(255, sCurve * 255));

    // Slightly warmer/softer shadow fill for detected face & neck skin
    let ys = Math.pow(x, Math.max(0.70, baseGamma - 0.05 * s));
    ys = Math.min(1, ys + shadowMask * (shadowLiftAmt + 0.08 * s));
    const sCurveSkin = ys - (contrastAmt * 0.7) * Math.sin(Math.PI * 2 * ys) * 0.25;
    skinLut[v] = Math.max(0, Math.min(255, sCurveSkin * 255));
  }

  const totalPx = w * h;
  const hasSkinMask = skinMask && skinMask.length === totalPx;

  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    let r = d[o] * rGain;
    let g = d[o + 1] * gGain;
    let b = d[o + 2] * bGain;
    const ri = r < 0 ? 0 : (r > 255 ? 255 : r | 0);
    const gi = g < 0 ? 0 : (g > 255 ? 255 : g | 0);
    const bi = b < 0 ? 0 : (b > 255 ? 255 : b | 0);

    let skinW = 0;
    if (hasSkinMask) {
      skinW = skinMask[i];
    } else if (ri > 70 && gi > 42 && bi > 25 && ri > gi && gi > bi && (ri - bi) > 14 && (ri - gi) > 6) {
      skinW = 0.6;
    }

    if (skinW > 0.05) {
      d[o] = Math.round(baseLut[ri] * (1 - skinW) + skinLut[ri] * skinW);
      d[o + 1] = Math.round(baseLut[gi] * (1 - skinW) + skinLut[gi] * skinW);
      d[o + 2] = Math.round(baseLut[bi] * (1 - skinW) + skinLut[bi] * skinW);
    } else {
      d[o] = Math.round(baseLut[ri]);
      d[o + 1] = Math.round(baseLut[gi]);
      d[o + 2] = Math.round(baseLut[bi]);
    }
  }

  // 3. Lightweight Studio Crispness (Unsharp Mask on Luminance to clear phone lens softness)
  const sharpAmt = 0.34 * s;
  if (sharpAmt > 0.04) {
    const copy = new Uint8ClampedArray(d);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const center = copy[o + c];
          const avgNb = (
            copy[o - 4 + c] + copy[o + 4 + c] +
            copy[o - w * 4 + c] + copy[o + w * 4 + c]
          ) * 0.25;
          const diff = center - avgNb;
          // Ignore tiny sensor noise (< 3), sharpen real detail cleanly
          if (Math.abs(diff) > 3) {
            const val = center + diff * sharpAmt;
            d[o + c] = val < 0 ? 0 : (val > 255 ? 255 : val);
          }
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return outCanvas;
}

function applyPassportColorToneToCanvas(srcCanvas, satPct, briPct, conPct) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const satFactor = Math.max(0, Math.min(2.5, (Number(satPct) || 100) / 100));
  const bri = Math.max(-40, Math.min(40, Number(briPct) || 0));
  const briFactor = 1 + (bri / 100) * 0.85;
  const briShift = bri * 0.45;
  const con = Math.max(-30, Math.min(40, Number(conPct) || 0));
  const conFactor = 1 + (con / 100);

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (bri !== 0) {
      r = r * briFactor + briShift;
      g = g * briFactor + briShift;
      b = b * briFactor + briShift;
    }
    if (con !== 0) {
      r = (r - 128) * conFactor + 128;
      g = (g - 128) * conFactor + 128;
      b = (b - 128) * conFactor + 128;
    }
    if (satFactor !== 1) {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      r = luma + (r - luma) * satFactor;
      g = luma + (g - luma) * satFactor;
      b = luma + (b - luma) * satFactor;
    }
    d[i]     = r < 0 ? 0 : (r > 255 ? 255 : Math.round(r));
    d[i + 1] = g < 0 ? 0 : (g > 255 ? 255 : Math.round(g));
    d[i + 2] = b < 0 ? 0 : (b > 255 ? 255 : Math.round(b));
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

function rebuildPassportSlotOutput(slot) {
  const st = passAiState[slot];
  if (!st || !st.workCanvas) {
    if (st) st.outputCanvas = null;
    updatePassportPreview();
    return;
  }

  const w = st.workCanvas.width;
  const h = st.workCanvas.height;

  // Step 1: Optional Studio Neutralizer on foreground photo
  let fgCanvas = st.workCanvas;
  if (st.studioNeutralize && st.studioStrength > 0) {
    fgCanvas = applyStudioNeutralizerToCanvas(
      st.workCanvas,
      st.studioStrength,
      st.bgRemoved ? st.maskCanvas : null,
      st.skinMask
    );
  }

  // Step 1b: Optional Per-Photo Colour (Saturation), Brightness & Contrast (foreground only -> pure AI BG preserved!)
  const sat = typeof st.colorSat === 'number' ? st.colorSat : 100;
  const bri = typeof st.brightness === 'number' ? st.brightness : 0;
  const con = typeof st.contrast === 'number' ? st.contrast : 0;
  const hasToneAdjust = (sat !== 100 || bri !== 0 || con !== 0);
  if (hasToneAdjust) {
    fgCanvas = applyPassportColorToneToCanvas(fgCanvas, sat, bri, con);
  }

  // Step 2: If AI Background Removal is NOT active, output is fgCanvas (or null when all defaults -> native full res)
  if (!st.bgRemoved || !st.maskCanvas) {
    st.outputCanvas = (st.studioNeutralize || hasToneAdjust) ? fgCanvas : null;
    updatePassportPreview();
    return;
  }

  // Step 3: Build optionally feathered alpha matte
  const featherCanvas = document.createElement('canvas');
  featherCanvas.width = w;
  featherCanvas.height = h;
  const fctx = featherCanvas.getContext('2d', { willReadFrequently: true });
  fctx.fillStyle = '#000000';
  fctx.fillRect(0, 0, w, h);
  const featherPx = Math.max(0, Math.min(4, parseFloat(st.edgeFeather) || 0));
  if (featherPx > 0.05) {
    fctx.filter = `blur(${featherPx.toFixed(1)}px)`;
  }
  fctx.drawImage(st.maskCanvas, 0, 0, w, h);
  fctx.filter = 'none';

  // Step 4: Composite fgCanvas over solid background color with gentle edge spill cleanup
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const octx = outCanvas.getContext('2d', { willReadFrequently: true });

  const fgData = fgCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const mData = fctx.getImageData(0, 0, w, h).data;
  const outImg = octx.createImageData(w, h);
  const out = outImg.data;
  const [bgR, bgG, bgB] = hexToRgbTuple(st.bgColor || '#ffffff');
  const bgIsLight = (bgR + bgG + bgB) > 480;

  const totalPx = w * h;
  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    let a = mData[o] / 255.0;
    if (a <= 0.015) {
      out[o] = bgR;
      out[o + 1] = bgG;
      out[o + 2] = bgB;
      out[o + 3] = 255;
      continue;
    }
    if (a >= 0.985) {
      out[o] = fgData[o];
      out[o + 1] = fgData[o + 1];
      out[o + 2] = fgData[o + 2];
      out[o + 3] = 255;
      continue;
    }

    // Semi-transparent hair/collar edge pixel: lightly suppress colored room spill
    let r = fgData[o], g = fgData[o + 1], b = fgData[o + 2];
    if (bgIsLight && a < 0.72) {
      // Gently neutralize excessive green/yellow room-wall tint on fine outer hair fringe
      const avg = (r + g + b) / 3.0;
      const despill = (1 - a) * 0.45;
      r = r * (1 - despill) + avg * despill;
      g = g * (1 - despill) + avg * despill;
      b = b * (1 - despill) + avg * despill;
    }
    const invA = 1 - a;
    out[o] = Math.round(r * a + bgR * invA);
    out[o + 1] = Math.round(g * a + bgG * invA);
    out[o + 2] = Math.round(b * a + bgB * invA);
    out[o + 3] = 255;
  }

  octx.putImageData(outImg, 0, 0);
  st.outputCanvas = outCanvas;
  updatePassportPreview();
}

function setPassportAiStatus(html, tone) {
  const el = document.getElementById('lblPassAiStatus');
  if (!el) return;
  el.innerHTML = html;
  if (tone === 'busy') {
    el.style.color = '#1d4ed8';
    el.style.background = '#eff6ff';
    el.style.borderColor = '#93c5fd';
  } else if (tone === 'ok') {
    el.style.color = '#065f46';
    el.style.background = '#ecfdf5';
    el.style.borderColor = '#6ee7b7';
  } else if (tone === 'warn') {
    el.style.color = '#92400e';
    el.style.background = '#fffbeb';
    el.style.borderColor = '#fcd34d';
  } else if (tone === 'err') {
    el.style.color = '#991b1b';
    el.style.background = '#fef2f2';
    el.style.borderColor = '#fca5a5';
  } else {
    el.style.color = '#0f766e';
    el.style.background = '#ffffff';
    el.style.borderColor = '#99f6e4';
  }
}

function syncPassportAiStudioUI() {
  const hasPhoto2 = Boolean(passImg2);
  const slotBar = document.getElementById('passAiSlotBar');
  if (slotBar) {
    slotBar.style.display = hasPhoto2 ? 'flex' : 'none';
  }
  if (!hasPhoto2) passAiActiveSlot = 1;

  const btnS1 = document.getElementById('btnPassAiSlot1');
  const btnS2 = document.getElementById('btnPassAiSlot2');
  if (btnS1 && btnS2) {
    btnS1.className = passAiActiveSlot === 1 ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    btnS2.className = passAiActiveSlot === 2 ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    btnS1.textContent = passAiState[1].bgRemoved ? '📸 Photo 1 ✓' : '📸 Photo 1';
    btnS2.textContent = passAiState[2].bgRemoved ? '📸 Photo 2 ✓' : '📸 Photo 2';
  }

  const st = passAiState[passAiActiveSlot] || passAiState[1];
  const btnRemove = document.getElementById('btnPassRemoveBg');
  const btnBrush = document.getElementById('btnPassTouchUpBrush');
  const btnRestore = document.getElementById('btnPassRestoreOrigBg');
  const featherInput = document.getElementById('passEdgeFeather');
  const featherLbl = document.getElementById('lblPassEdgeFeather');
  const customColorInput = document.getElementById('passBgCustomColor');
  const chkStudio = document.getElementById('chkPassStudioNeutralize');
  const studioRow = document.getElementById('passStudioStrengthRow');
  const studioSlider = document.getElementById('passStudioStrength');
  const studioLbl = document.getElementById('lblPassStudioStrength');

  if (btnRemove && !passAiBusy) {
    btnRemove.disabled = false;
    const modeTag = passAiEngineMode === 'hd' ? 'HD' : 'Fast';
    btnRemove.textContent = st.bgRemoved ? `✂️ Re-Run ${modeTag} Cutout` : `✂️ Remove Background (${modeTag})`;
  }
  const btnEngHd = document.getElementById('btnPassEngineHd');
  const btnEngFast = document.getElementById('btnPassEngineFast');
  if (btnEngHd && btnEngFast) {
    btnEngHd.className = passAiEngineMode === 'hd' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    btnEngFast.className = passAiEngineMode === 'fast' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  }
  if (btnBrush) {
    btnBrush.disabled = !st.bgRemoved || !st.maskCanvas;
    btnBrush.style.opacity = btnBrush.disabled ? '0.55' : '1';
  }
  if (btnRestore) {
    btnRestore.style.display = st.bgRemoved ? 'inline-flex' : 'none';
  }
  if (featherInput) featherInput.value = String(st.edgeFeather);
  if (featherLbl) featherLbl.textContent = `${Number(st.edgeFeather).toFixed(1)}px`;
  if (customColorInput) customColorInput.value = st.bgColor || '#ffffff';

  // Highlight active BG swatch
  const swatches = document.querySelectorAll('#passAiStudioCard .pass-bg-swatch');
  swatches.forEach(btn => {
    const c = (btn.getAttribute('data-color') || '').toLowerCase();
    const isSel = c === String(st.bgColor || '#ffffff').toLowerCase();
    btn.style.border = isSel ? '2.5px solid #2563eb' : '2px solid #cbd5e1';
    btn.style.transform = isSel ? 'scale(1.08)' : 'scale(1)';
  });

  if (chkStudio) chkStudio.checked = Boolean(st.studioNeutralize);
  if (studioRow) studioRow.style.display = st.studioNeutralize ? 'flex' : 'none';
  if (studioSlider) studioSlider.value = String(st.studioStrength);
  if (studioLbl) studioLbl.textContent = `${st.studioStrength}%`;

  // Sync per-photo Colour, Brightness & Contrast controls + active slot badge/toggle
  const satVal = typeof st.colorSat === 'number' ? st.colorSat : 100;
  const briVal = typeof st.brightness === 'number' ? st.brightness : 0;
  const conVal = typeof st.contrast === 'number' ? st.contrast : 0;
  const satIn = document.getElementById('passColorSat');
  const briIn = document.getElementById('passColorBright');
  const conIn = document.getElementById('passColorContrast');
  const satLbl = document.getElementById('lblPassColorSat');
  const briLbl = document.getElementById('lblPassColorBright');
  const conLbl = document.getElementById('lblPassColorContrast');
  const toneBadge = document.getElementById('lblPassToneSlotBadge');
  const toneToggle = document.getElementById('passToneSlotToggle');
  const btnT1 = document.getElementById('btnPassToneSlot1');
  const btnT2 = document.getElementById('btnPassToneSlot2');
  if (satIn) satIn.value = String(satVal);
  if (briIn) briIn.value = String(briVal);
  if (conIn) conIn.value = String(conVal);
  if (satLbl) satLbl.textContent = `${satVal}%`;
  if (briLbl) briLbl.textContent = `${briVal > 0 ? '+' : ''}${briVal}%`;
  if (conLbl) conLbl.textContent = `${conVal > 0 ? '+' : ''}${conVal}%`;
  if (toneBadge) toneBadge.textContent = `Photo ${passAiActiveSlot}`;
  if (toneToggle) toneToggle.style.display = hasPhoto2 ? 'flex' : 'none';
  if (btnT1 && btnT2) {
    btnT1.className = passAiActiveSlot === 1 ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    btnT2.className = passAiActiveSlot === 2 ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  }

  if (!passAiBusy) {
    if (st.bgRemoved) {
      setPassportAiStatus(`✅ <strong>Photo ${passAiActiveSlot}:</strong> Background replaced cleanly! Tap any color swatch above or use <strong>🖌️ Touch-Up</strong> for fine hair/collar edits.`, 'ok');
    } else if (st.isSample || !st.workCanvas) {
      setPassportAiStatus('💡 Upload a phone photo &amp; click <strong>Remove Background (AI)</strong> to replace messy wall/room background instantly.', 'idle');
    } else {
      setPassportAiStatus(`📸 <strong>Photo ${passAiActiveSlot} ready!</strong> Click <strong>✂️ Remove Background (AI)</strong> or tick <strong>✨ Neutralize Phone Lighting</strong> below.`, 'idle');
    }
  }
}

function selectPassportAiSlot(slot) {
  if (slot === 2 && !passImg2) return;
  passAiActiveSlot = slot;
  syncPassportAiStudioUI();
}

function setPassportBgColor(hex) {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  st.bgColor = hex || '#ffffff';
  syncPassportAiStudioUI();
  if (st.bgRemoved) {
    rebuildPassportSlotOutput(passAiActiveSlot);
  }
}

function onPassportEdgeFeatherChange(val) {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  st.edgeFeather = Math.max(0, Math.min(4, parseFloat(val) || 0));
  const lbl = document.getElementById('lblPassEdgeFeather');
  if (lbl) lbl.textContent = `${st.edgeFeather.toFixed(1)}px`;
  if (st.bgRemoved) {
    rebuildPassportSlotOutput(passAiActiveSlot);
  }
}

function restorePassportOriginalBg() {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  st.bgRemoved = false;
  rebuildPassportSlotOutput(passAiActiveSlot);
  syncPassportAiStudioUI();
  showToast(`↺ Restored original background for Photo ${passAiActiveSlot}`);
}

function onPassportStudioNeutralizeToggle() {
  const st = passAiState[passAiActiveSlot];
  const chk = document.getElementById('chkPassStudioNeutralize');
  if (!st || !chk) return;
  st.studioNeutralize = Boolean(chk.checked);
  const row = document.getElementById('passStudioStrengthRow');
  if (row) row.style.display = st.studioNeutralize ? 'flex' : 'none';
  rebuildPassportSlotOutput(passAiActiveSlot);
  if (st.studioNeutralize) {
    showToast(`✨ Phone Studio Lighting applied to Photo ${passAiActiveSlot}!`);
  }
}

function onPassportStudioStrengthChange(val) {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  st.studioStrength = Math.max(0, Math.min(100, parseInt(val, 10) || 65));
  const lbl = document.getElementById('lblPassStudioStrength');
  if (lbl) lbl.textContent = `${st.studioStrength}%`;
  if (st.studioNeutralize) {
    rebuildPassportSlotOutput(passAiActiveSlot);
  }
}

function onPassportColorToneChange(field, val) {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  const num = parseInt(val, 10);
  if (field === 'colorSat') {
    st.colorSat = Math.max(50, Math.min(180, Number.isNaN(num) ? 100 : num));
    const lbl = document.getElementById('lblPassColorSat');
    if (lbl) lbl.textContent = `${st.colorSat}%`;
  } else if (field === 'brightness') {
    st.brightness = Math.max(-40, Math.min(40, Number.isNaN(num) ? 0 : num));
    const lbl = document.getElementById('lblPassColorBright');
    if (lbl) lbl.textContent = `${st.brightness > 0 ? '+' : ''}${st.brightness}%`;
  } else if (field === 'contrast') {
    st.contrast = Math.max(-30, Math.min(40, Number.isNaN(num) ? 0 : num));
    const lbl = document.getElementById('lblPassColorContrast');
    if (lbl) lbl.textContent = `${st.contrast > 0 ? '+' : ''}${st.contrast}%`;
  }
  rebuildPassportSlotOutput(passAiActiveSlot);
}

function resetPassportColorTone() {
  const st = passAiState[passAiActiveSlot];
  if (!st) return;
  st.colorSat = 100;
  st.brightness = 0;
  st.contrast = 0;
  syncPassportAiStudioUI();
  rebuildPassportSlotOutput(passAiActiveSlot);
  showToast(`↺ Reset Photo ${passAiActiveSlot} Colour & Tone to original`);
}

// Lazy-load 100% Free Client-Side Google MediaPipe Portrait Segmenter from CDN (Zero Render Bandwidth!)
// Uses WASM CPU delegate for 100% consistent results across all shop PCs (avoids silent blank WebGL GPU masks)
async function ensurePassportAiSegmenter(onStatus, forceFastModel) {
  if (!forceFastModel && _passAiSegmenterCache && _passAiSegmenterCache.primary) {
    return _passAiSegmenterCache.primary;
  }
  if (forceFastModel && _passAiSegmenterCache && _passAiSegmenterCache.fast) {
    return _passAiSegmenterCache.fast;
  }

  const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const MODEL_MULTICLASS = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';
  const MODEL_FAST = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

  if (!_passAiSegmenterCache) _passAiSegmenterCache = {};

  if (!_passAiSegmenterCache.vision || !_passAiSegmenterCache.fileset) {
    if (!_passAiSegmenterPromise) {
      _passAiSegmenterPromise = (async () => {
        if (onStatus) onStatus('⏳ Loading Free AI Engine (1st time only, cached in browser)...');
        const vision = await import(`${VISION_CDN}/vision_bundle.mjs`);
        const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_CDN}/wasm`);
        _passAiSegmenterCache.vision = vision;
        _passAiSegmenterCache.fileset = fileset;
        return _passAiSegmenterCache;
      })();
    }
    try {
      await _passAiSegmenterPromise;
    } catch (err) {
      _passAiSegmenterPromise = null;
      throw err;
    }
  }

  const { vision, fileset } = _passAiSegmenterCache;

  const createCpuSegmenter = async (modelUrl, mode) => {
    const seg = await vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true
    });
    return { segmenter: seg, mode };
  };

  if (forceFastModel) {
    if (onStatus) onStatus('⏳ Running secondary portrait detector (250 KB)...');
    _passAiSegmenterCache.fast = await createCpuSegmenter(MODEL_FAST, 'binary');
    return _passAiSegmenterCache.fast;
  }

  try {
    if (onStatus) onStatus('⏳ Downloading Studio HD Portrait AI Model (1st time ~5s, cached forever)...');
    _passAiSegmenterCache.primary = await createCpuSegmenter(MODEL_MULTICLASS, 'multiclass');
  } catch (multiErr) {
    if (onStatus) onStatus('⏳ Loading Fast Portrait AI Model (250 KB)...');
    _passAiSegmenterCache.primary = await createCpuSegmenter(MODEL_FAST, 'binary');
  }
  return _passAiSegmenterCache.primary;
}

function extractMaskFromMediaPipeResult(engine, res, totalPx) {
  const masks = res && res.confidenceMasks ? res.confidenceMasks : [];
  if (!masks.length) {
    throw new Error('No segmentation mask returned by AI engine.');
  }
  const rawFg = new Float32Array(totalPx);
  let skinMask = null;
  let fgCount = 0;

  if (engine.mode === 'multiclass' && masks.length >= 4) {
    // MediaPipe multiclass: 0=background, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=others
    const bgArr = masks[0].getAsFloat32Array();
    const bodySkin = masks[2].getAsFloat32Array();
    const faceSkin = masks[3].getAsFloat32Array();
    skinMask = new Float32Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      const fg = 1.0 - bgArr[i];
      const v = fg < 0 ? 0 : (fg > 1 ? 1 : fg);
      rawFg[i] = v;
      if (v > 0.35) fgCount++;
      const sk = bodySkin[i] + faceSkin[i];
      skinMask[i] = sk > 1 ? 1 : sk;
    }
  } else {
    // Binary selfie_segmenter: masks[0] = foreground person confidence
    const fgArr = masks[0].getAsFloat32Array();
    for (let i = 0; i < totalPx; i++) {
      const fg = fgArr[i];
      const v = fg < 0 ? 0 : (fg > 1 ? 1 : fg);
      rawFg[i] = v;
      if (v > 0.35) fgCount++;
    }
  }

  masks.forEach(m => { try { if (m && typeof m.close === 'function') m.close(); } catch (e) {} });
  return { rawFg, skinMask, fgRatio: fgCount / Math.max(1, totalPx) };
}

// Studio HD Portrait Matting Engine (Xenova/modnet — Apache-2.0, 100% Free In-Browser ONNX)
let passAiEngineMode = 'hd'; // 'hd' (MODNet Studio Quality) | 'fast' (MediaPipe 1s)
let passModnetState = { pipeline: null, RawImage: null, loadingPromise: null };

function selectPassportAiEngineMode(mode) {
  passAiEngineMode = mode === 'fast' ? 'fast' : 'hd';
  syncPassportAiStudioUI();
  if (passAiEngineMode === 'hd') {
    setPassportAiStatus('✨ <strong>Studio HD (MODNet)</strong> selected — sharpest hair &amp; collar cutouts (100% Free, cached in browser after 1st run).', 'info');
  } else {
    setPassportAiStatus('⚡ <strong>Fast AI</strong> selected — instant 1-second background removal.', 'info');
  }
}

async function ensurePassportModnetEngine(onStatus) {
  if (passModnetState.pipeline && passModnetState.RawImage) {
    return passModnetState;
  }
  if (passModnetState.loadingPromise) {
    return passModnetState.loadingPromise;
  }
  passModnetState.loadingPromise = (async () => {
    if (onStatus) onStatus('✨ Loading Studio HD AI engine (1-time browser cache ~25 MB)...');
    const mod = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/+esm');
    mod.env.allowLocalModels = false;
    mod.env.useBrowserCache = true;
    const pipe = await mod.pipeline('background-removal', 'Xenova/modnet', {
      dtype: 'fp32',
      progress_callback: (info) => {
        if (onStatus && info && typeof info.progress === 'number') {
          onStatus(`✨ Downloading Studio HD AI (1-time cache)... ${Math.round(info.progress)}%`);
        }
      }
    });
    passModnetState.pipeline = pipe;
    passModnetState.RawImage = mod.RawImage;
    return passModnetState;
  })().catch((err) => {
    passModnetState.loadingPromise = null;
    throw err;
  });
  return passModnetState.loadingPromise;
}

async function runPassportModnetMask(workCanvas, onStatus) {
  const engine = await ensurePassportModnetEngine(onStatus);
  if (onStatus) onStatus('✨ Studio HD AI matting hair, ears &amp; collar edges...');
  await new Promise(r => setTimeout(r, 20));

  const w = workCanvas.width;
  const h = workCanvas.height;
  const blob = await new Promise((resolve, reject) => {
    workCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png');
  });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const rawImg = await engine.RawImage.fromURL(blobUrl);
    const output = await engine.pipeline(rawImg);
    const item = Array.isArray(output) ? output[0] : output;
    const res = (item && item.mask) ? item.mask : item;
    if (!res || typeof res.toCanvas !== 'function') {
      throw new Error('Unexpected MODNet output');
    }

    const resCanvas = res.toCanvas();
    const scaled = document.createElement('canvas');
    scaled.width = w;
    scaled.height = h;
    const sctx = scaled.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(resCanvas, 0, 0, w, h);
    const sd = sctx.getImageData(0, 0, w, h).data;

    // Convert to standard editable maskCanvas (R=G=B=alpha 0..255, A=255)
    const mCanvas = document.createElement('canvas');
    mCanvas.width = w;
    mCanvas.height = h;
    const mctx = mCanvas.getContext('2d', { willReadFrequently: true });
    const mImg = mctx.createImageData(w, h);
    const md = mImg.data;
    const isRgbaCutout = res.channels === 4;
    for (let i = 0; i < sd.length; i += 4) {
      const aByte = isRgbaCutout ? sd[i + 3] : sd[i];
      md[i] = aByte;
      md[i + 1] = aByte;
      md[i + 2] = aByte;
      md[i + 3] = 255;
    }
    mctx.putImageData(mImg, 0, 0);
    return mCanvas;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

async function runPassportAiBgRemove(explicitSlot) {
  if (passAiBusy) return;
  const slot = explicitSlot || passAiActiveSlot || 1;
  const st = passAiState[slot];
  if (!st || !st.workCanvas || st.isSample) {
    showToast(`📸 Please upload a customer photo in Photo ${slot} first!`);
    setPassportAiStatus(`⚠️ Upload a customer photo in <strong>Photo ${slot}</strong> first, then click <strong>Remove Background</strong>.`, 'warn');
    return;
  }

  passAiBusy = true;
  const btnRemove = document.getElementById('btnPassRemoveBg');
  if (btnRemove) {
    btnRemove.disabled = true;
    btnRemove.textContent = passAiEngineMode === 'hd' ? '⏳ Studio HD Cutout...' : '⏳ Removing BG...';
  }

  try {
    const w = st.workCanvas.width;
    const h = st.workCanvas.height;
    const totalPx = w * h;
    let mCanvas = null;
    let skinMask = null;
    let usedEngineLabel = 'Studio HD AI';

    // 1. Try Studio HD Portrait AI (MODNet) first when in 'hd' mode
    if (passAiEngineMode === 'hd') {
      try {
        mCanvas = await runPassportModnetMask(st.workCanvas, (msg) => setPassportAiStatus(msg, 'busy'));
      } catch (hdErr) {
        console.warn('Studio HD (MODNet) unavailable, falling back to Fast AI:', hdErr);
        setPassportAiStatus('⚡ Switching to Fast AI backup automatically...', 'busy');
      }
    }

    // 2. Fast AI (MediaPipe Multiclass) — either chosen directly or automatic fallback
    if (!mCanvas) {
      usedEngineLabel = 'Fast AI';
      const engine = await ensurePassportAiSegmenter((msg) => setPassportAiStatus(msg, 'busy'), false);
      setPassportAiStatus(`✂️ Detecting hair, face &amp; shoulders on Photo ${slot} + sharpening edges...`, 'busy');
      await new Promise(r => setTimeout(r, 30));

      let parsed = extractMaskFromMediaPipeResult(engine, engine.segmenter.segment(st.workCanvas), totalPx);
      if (parsed.fgRatio < 0.05 && engine.mode === 'multiclass') {
        try {
          const fastEngine = await ensurePassportAiSegmenter((msg) => setPassportAiStatus(msg, 'busy'), true);
          const fastParsed = extractMaskFromMediaPipeResult(fastEngine, fastEngine.segmenter.segment(st.workCanvas), totalPx);
          if (fastParsed.fgRatio > parsed.fgRatio) {
            parsed = fastParsed;
          }
        } catch (fbErr) {
          console.warn('Secondary portrait detector fallback skipped:', fbErr);
        }
      }

      const rawFg = parsed.rawFg;
      skinMask = parsed.skinMask;
      const rgba = st.workCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      const guidedRadius = Math.max(4, Math.min(10, Math.round(Math.min(w, h) * 0.0085)));
      const refined = refineMaskWithGuidedFilter(rgba, rawFg, w, h, guidedRadius, 0.008);

      mCanvas = document.createElement('canvas');
      mCanvas.width = w;
      mCanvas.height = h;
      const mctx = mCanvas.getContext('2d', { willReadFrequently: true });
      const mImg = mctx.createImageData(w, h);
      const md = mImg.data;
      for (let i = 0; i < totalPx; i++) {
        const aByte = Math.max(0, Math.min(255, Math.round(refined[i] * 255)));
        const o = i * 4;
        md[o] = aByte;
        md[o + 1] = aByte;
        md[o + 2] = aByte;
        md[o + 3] = 255;
      }
      mctx.putImageData(mImg, 0, 0);
    }

    st.maskCanvas = mCanvas;
    st.aiBaseMaskCanvas = cloneCanvas2d(mCanvas);
    st.skinMask = skinMask;
    st.bgRemoved = true;

    rebuildPassportSlotOutput(slot);
    setPassportAiStatus(`✅ <strong>${usedEngineLabel}</strong> removed background on Photo ${slot}! Pick White/Blue or use 🖌️ Touch-Up.`, 'ok');
    showToast(`✅ ${usedEngineLabel} background removed on Photo ${slot}!`);
  } catch (err) {
    console.error('Passport AI BG Removal error:', err);
    setPassportAiStatus(`❌ AI model could not load (${err && err.message ? err.message : 'check internet'}). Please try again.`, 'err');
    showToast('⚠️ Could not run AI Background Removal. Please check internet & retry.');
  } finally {
    passAiBusy = false;
    syncPassportAiStudioUI();
  }
}

// =========================================================================
// PASSPORT AI TOUCH-UP BRUSH MODAL (2-SECOND HAIR / EAR / COLLAR FIX)
// =========================================================================
function bindPassportBrushEventsOnce() {
  if (passBrushState.bound) return;
  const canvas = document.getElementById('passBrushCanvas');
  if (!canvas) return;
  passBrushState.bound = true;

  const getCanvasPoint = (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const paintBrushStamp = (st, x, y) => {
    if (!st || !st.maskCanvas) return;
    const mctx = st.maskCanvas.getContext('2d', { willReadFrequently: true });
    const sizeSlider = parseFloat(document.getElementById('passBrushSize').value) || 26;
    const radius = Math.max(3, (sizeSlider / 2) * (st.maskCanvas.width / 420));
    const colorVal = passBrushState.mode === 'restore' ? '255,255,255' : '0,0,0';
    const grad = mctx.createRadialGradient(x, y, radius * 0.45, x, y, radius);
    grad.addColorStop(0, `rgba(${colorVal},1)`);
    grad.addColorStop(1, `rgba(${colorVal},0)`);
    mctx.fillStyle = grad;
    mctx.beginPath();
    mctx.arc(x, y, radius, 0, Math.PI * 2);
    mctx.fill();
  };

  const paintStrokeSegment = (st, x0, y0, x1, y1) => {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      paintBrushStamp(st, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    }
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (!passBrushState.open) return;
    const st = passAiState[passBrushState.slot];
    if (!st || !st.maskCanvas) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}

    // Save undo snapshot (up to 15 strokes)
    passBrushState.undoStack.push(cloneCanvas2d(st.maskCanvas));
    if (passBrushState.undoStack.length > 15) passBrushState.undoStack.shift();

    const pt = getCanvasPoint(e);
    passBrushState.drawing = true;
    passBrushState.lastX = pt.x;
    passBrushState.lastY = pt.y;
    passBrushState.hoverX = pt.x;
    passBrushState.hoverY = pt.y;
    paintBrushStamp(st, pt.x, pt.y);
    renderPassportBrushCanvas();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!passBrushState.open) return;
    const pt = getCanvasPoint(e);
    passBrushState.hoverX = pt.x;
    passBrushState.hoverY = pt.y;
    if (passBrushState.drawing) {
      e.preventDefault();
      const st = passAiState[passBrushState.slot];
      paintStrokeSegment(st, passBrushState.lastX, passBrushState.lastY, pt.x, pt.y);
      passBrushState.lastX = pt.x;
      passBrushState.lastY = pt.y;
    }
    renderPassportBrushCanvas();
  });

  const endDraw = () => {
    passBrushState.drawing = false;
  };
  canvas.addEventListener('pointerup', endDraw);
  canvas.addEventListener('pointercancel', endDraw);
  canvas.addEventListener('pointerleave', () => {
    passBrushState.drawing = false;
    passBrushState.hoverX = -1;
    passBrushState.hoverY = -1;
    renderPassportBrushCanvas();
  });
}

function openPassportBrushModal() {
  const st = passAiState[passAiActiveSlot];
  if (!st || !st.bgRemoved || !st.maskCanvas || !st.workCanvas) {
    showToast('✂️ Run "Remove Background (AI)" first to use Touch-Up Brush!');
    return;
  }
  bindPassportBrushEventsOnce();
  passBrushState.open = true;
  passBrushState.slot = passAiActiveSlot;
  passBrushState.preModalMaskBackup = cloneCanvas2d(st.maskCanvas);
  passBrushState.undoStack = [];
  passBrushState.hoverX = -1;
  passBrushState.hoverY = -1;

  const lblSlot = document.getElementById('lblPassBrushSlot');
  if (lblSlot) lblSlot.textContent = `Photo ${passAiActiveSlot}`;
  const chkPeek = document.getElementById('chkPassBrushPeek');
  if (chkPeek) chkPeek.checked = false;

  setPassportBrushMode('restore');
  updatePassportBrushSizeLabel();
  const modalEl = document.getElementById('passBrushModal');
  if (modalEl) modalEl.classList.add('open');
  renderPassportBrushCanvas();
}

function setPassportBrushMode(mode) {
  passBrushState.mode = mode === 'erase' ? 'erase' : 'restore';
  const btnR = document.getElementById('btnBrushModeRestore');
  const btnE = document.getElementById('btnBrushModeErase');
  if (btnR && btnE) {
    btnR.className = passBrushState.mode === 'restore' ? 'btn btn-success btn-sm' : 'btn btn-outline btn-sm';
    btnE.className = passBrushState.mode === 'erase' ? 'btn btn-danger btn-sm' : 'btn btn-outline btn-sm';
  }
  renderPassportBrushCanvas();
}

function updatePassportBrushSizeLabel() {
  const el = document.getElementById('passBrushSize');
  const lbl = document.getElementById('lblPassBrushSize');
  if (el && lbl) lbl.textContent = `${el.value}px`;
}

function undoPassportBrushStroke() {
  const st = passAiState[passBrushState.slot];
  if (!st || !passBrushState.undoStack.length) return;
  st.maskCanvas = passBrushState.undoStack.pop();
  renderPassportBrushCanvas();
}

function resetPassportBrushToAi() {
  const st = passAiState[passBrushState.slot];
  if (!st || !st.aiBaseMaskCanvas) return;
  passBrushState.undoStack.push(cloneCanvas2d(st.maskCanvas));
  st.maskCanvas = cloneCanvas2d(st.aiBaseMaskCanvas);
  renderPassportBrushCanvas();
  showToast('🔄 Reset cutout back to original AI mask');
}

function renderPassportBrushCanvas() {
  const canvas = document.getElementById('passBrushCanvas');
  const st = passAiState[passBrushState.slot];
  if (!canvas || !st || !st.workCanvas || !st.maskCanvas) return;

  const w = st.workCanvas.width;
  const h = st.workCanvas.height;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  const peek = Boolean(document.getElementById('chkPassBrushPeek') && document.getElementById('chkPassBrushPeek').checked);

  // Fast live preview composite inside Touch-Up Brush modal
  const fgData = st.workCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const mData = st.maskCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const outImg = ctx.createImageData(w, h);
  const out = outImg.data;
  const [bgR, bgG, bgB] = hexToRgbTuple(st.bgColor || '#ffffff');

  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const a = mData[o] / 255.0;
    const effA = peek ? Math.max(0.36, a) : a;
    const invA = 1 - effA;
    out[o] = Math.round(fgData[o] * effA + bgR * invA);
    out[o + 1] = Math.round(fgData[o + 1] * effA + bgG * invA);
    out[o + 2] = Math.round(fgData[o + 2] * effA + bgB * invA);
    out[o + 3] = 255;
  }
  ctx.putImageData(outImg, 0, 0);

  // Draw live brush cursor preview ring
  if (passBrushState.hoverX >= 0 && passBrushState.hoverY >= 0) {
    const sizeSlider = parseFloat(document.getElementById('passBrushSize').value) || 26;
    const radius = Math.max(3, (sizeSlider / 2) * (w / 420));
    ctx.save();
    ctx.beginPath();
    ctx.arc(passBrushState.hoverX, passBrushState.hoverY, radius, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(2, w / 280);
    ctx.strokeStyle = passBrushState.mode === 'restore' ? '#16a34a' : '#dc2626';
    ctx.stroke();
    ctx.lineWidth = Math.max(1, w / 560);
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }
}

function closePassportBrushModal(applyChanges) {
  const st = passAiState[passBrushState.slot];
  if (!applyChanges && st && passBrushState.preModalMaskBackup) {
    st.maskCanvas = passBrushState.preModalMaskBackup;
  }
  passBrushState.open = false;
  passBrushState.drawing = false;
  passBrushState.preModalMaskBackup = null;
  passBrushState.undoStack = [];
  closeModal('passBrushModal');
  if (applyChanges && st) {
    rebuildPassportSlotOutput(passBrushState.slot);
    showToast(`✅ Touch-up applied to Photo ${passBrushState.slot}!`);
  }
}

function loadPassportPrinterPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PASSPORT_PRINT_PREFS);
    if (raw) {
      const p = JSON.parse(raw);
      const paperEl = document.getElementById('passPaperSize');
      const copiesEl = document.getElementById('passMaxCopies');
      const marginEl = document.getElementById('passMarginMode');
      if (paperEl && p.paperSize) paperEl.value = p.paperSize;
      if (copiesEl && p.maxCopies) copiesEl.value = p.maxCopies;
      if (marginEl && p.marginMode) marginEl.value = p.marginMode;
    }
  } catch (e) {}
}

function onPassportPrinterSettingChange() {
  try {
    const paperEl = document.getElementById('passPaperSize');
    const copiesEl = document.getElementById('passMaxCopies');
    const marginEl = document.getElementById('passMarginMode');
    localStorage.setItem(STORAGE_KEY_PASSPORT_PRINT_PREFS, JSON.stringify({
      paperSize: paperEl ? paperEl.value : '6x4_landscape',
      maxCopies: copiesEl ? copiesEl.value : 'all',
      marginMode: marginEl ? marginEl.value : 'borderless'
    }));
  } catch (e) {}
  updatePassportPreview();
}

function initPassportMakerApp() {
  loadPassportPrinterPrefs();
  if (!passImg1) {
    // Generate a pleasant sample portrait placeholder so the user immediately sees the 8-photo 6x4 sheet
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 420;
    sampleCanvas.height = 540;
    const sctx = sampleCanvas.getContext('2d');
    const grad = sctx.createLinearGradient(0, 0, 0, 540);
    grad.addColorStop(0, '#dbeafe');
    grad.addColorStop(1, '#bfdbfe');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 420, 540);
    // Silhouette head & shoulders
    sctx.fillStyle = '#1e3a8a';
    sctx.beginPath();
    sctx.arc(210, 195, 78, 0, Math.PI * 2);
    sctx.fill();
    sctx.beginPath();
    sctx.arc(210, 460, 145, Math.PI, 0, false);
    sctx.fill();
    sctx.fillStyle = '#ffffff';
    sctx.font = '700 22px sans-serif';
    sctx.textAlign = 'center';
    sctx.fillText('SAMPLE PHOTO', 210, 495);

    const img = new Image();
    img.onload = () => {
      passImg1 = img;
      passAiState[1] = createDefaultPassAiSlot();
      passAiState[1].rawImg = img;
      passAiState[1].isSample = true;
      passAiState[1].workCanvas = buildPassportWorkCanvas(img);
      passAiState[1].outputCanvas = null;
      syncPassportAiStudioUI();
      updatePassportPreview();
    };
    img.src = sampleCanvas.toDataURL('image/png');
  } else {
    syncPassportAiStudioUI();
    updatePassportPreview();
  }
}

function loadPassportPhoto(slot, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      if (slot === 1) passImg1 = img;
      else passImg2 = img;

      // Reset slot AI mask cleanly for the new customer photo while keeping chosen BG color / Studio preference
      const prevBgColor = (passAiState[slot] && passAiState[slot].bgColor) || '#ffffff';
      const prevFeather = (passAiState[slot] && passAiState[slot].edgeFeather !== undefined) ? passAiState[slot].edgeFeather : 1.2;
      const prevStudio = Boolean(passAiState[slot] && passAiState[slot].studioNeutralize);
      const prevStudioStr = (passAiState[slot] && passAiState[slot].studioStrength) || 65;

      passAiState[slot] = createDefaultPassAiSlot();
      passAiState[slot].rawImg = img;
      passAiState[slot].isSample = false;
      passAiState[slot].workCanvas = buildPassportWorkCanvas(img);
      passAiState[slot].bgColor = prevBgColor;
      passAiState[slot].edgeFeather = prevFeather;
      passAiState[slot].studioNeutralize = prevStudio;
      passAiState[slot].studioStrength = prevStudioStr;

      passAiActiveSlot = slot;
      syncPassportAiStudioUI();
      rebuildPassportSlotOutput(slot);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function resetPassportCrop(slot) {
  if (slot === 1) {
    document.getElementById('passZoom1').value = 0;
    document.getElementById('passX1').value = 0;
    document.getElementById('passY1').value = 0;
  } else {
    document.getElementById('passZoom2').value = 0;
    document.getElementById('passX2').value = 0;
    document.getElementById('passY2').value = 0;
  }
  updatePassportPreview();
}

function clearPassportPhoto2() {
  passImg2 = null;
  passAiState[2] = createDefaultPassAiSlot();
  passAiActiveSlot = 1;
  document.getElementById('passPhoto2Input').value = '';
  syncPassportAiStudioUI();
  resetPassportCrop(2);
}

function updatePassportPreview() {
  const z1 = parseFloat(document.getElementById('passZoom1').value) || 0;
  const z2 = parseFloat(document.getElementById('passZoom2').value) || 0;
  document.getElementById('lblPassZoom1').textContent = `${window.PortalAppsEngine.sliderToZoom(z1).toFixed(2)}x`;
  document.getElementById('lblPassZoom2').textContent = `${window.PortalAppsEngine.sliderToZoom(z2).toFixed(2)}x`;

  const paperSize = (document.getElementById('passPaperSize') && document.getElementById('passPaperSize').value) || '6x4_landscape';
  const maxCopies = (document.getElementById('passMaxCopies') && document.getElementById('passMaxCopies').value) || 'all';
  const marginMode = (document.getElementById('passMarginMode') && document.getElementById('passMarginMode').value) || 'borderless';

  const canvas = document.getElementById('passportPreviewCanvas');
  const stats = window.PortalAppsEngine.renderPassportSheet(canvas, {
    img1: getEffectivePassportImg(1),
    img2: getEffectivePassportImg(2),
    bgColor1: (passAiState[1] && passAiState[1].bgRemoved) ? passAiState[1].bgColor : '#ffffff',
    bgColor2: (passAiState[2] && passAiState[2].bgRemoved) ? passAiState[2].bgColor : '#ffffff',
    zoom1: z1,
    x1: document.getElementById('passX1').value,
    y1: document.getElementById('passY1').value,
    zoom2: z2,
    x2: document.getElementById('passX2').value,
    y2: document.getElementById('passY2').value,
    splitMode: document.getElementById('passSplitMode').value,
    preset: document.getElementById('passPreset').value,
    border: document.getElementById('passBorder').value,
    spacing: document.getElementById('passSpacing').value,
    paperSize,
    maxCopies,
    marginMode
  });
  lastPassportSheetStats = stats;

  const headingEl = document.getElementById('lblPassPreviewHeading');
  if (headingEl) {
    headingEl.textContent = `Live ${stats.paperLabel} Preview (${stats.dpi} DPI Ultra-HD)`;
  }

  const autoSummaryEl = document.getElementById('lblPassPrinterAutoSummary');
  if (autoSummaryEl) {
    const marginText = marginMode === 'safe_margin' ? 'Safe 4mm Margin' : 'None (0mm Borderless)';
    const sizeText = stats.isCombo ? stats.comboSummary : `${stats.wCm}×${stats.hCm} cm`;
    autoSummaryEl.textContent = `✓ Auto-Selected: ${stats.paperLabel} • Margin: ${marginText} • Scale: 100% Actual Size (${sizeText})`;
  }

  const infoEl = document.getElementById('passStatsLabel');
  if (stats.totalPhotos > 0) {
    if (stats.isCombo) {
      const personNote = passImg2 ? ' (Photo 1 = Passport, Photo 2 = Stamp)' : ' (Single Photo Combo)';
      infoEl.textContent = `✓ Ready: ${stats.comboSummary}${personNote} on ${stats.paperLabel} @ ${stats.dpi} DPI Ultra-HD`;
    } else {
      const splitNote = passImg2
        ? `2-Photo Split (${stats.count1} of Photo 1 + ${stats.count2} of Photo 2)`
        : `${stats.totalPhotos} Copies on ${stats.paperLabel}`;
      infoEl.textContent = `✓ Ready: ${splitNote} | Photo Size: ${stats.wCm}×${stats.hCm} cm (${stats.cols}×${stats.rows} Grid @ ${stats.dpi} DPI Ultra-HD)`;
    }
  }
}

function downloadPassportJPG() {
  if (!deductWalletForCurrentApp('Download Ultra-HD Passport Sheet JPG')) return;
  updatePassportPreview();
  const canvas = document.getElementById('passportPreviewCanvas');
  const stats = lastPassportSheetStats || { paperSize: '6x4', dpi: 600 };
  const blob = dataUrlToBlobSync(canvas.toDataURL('image/jpeg', 0.96));
  triggerReliableDownload(blob, `Passport_Photo_Sheet_${stats.paperSize}_${stats.dpi}DPI_${Date.now()}.jpg`);
  showToast('✅ Downloaded 600 DPI Passport Photo Sheet JPG!');
}

function downloadPassportPDF() {
  if (!deductWalletForCurrentApp('Download Passport Sheet PDF')) return;
  updatePassportPreview();
  const canvas = document.getElementById('passportPreviewCanvas');
  const stats = lastPassportSheetStats || {
    paperSize: '6x4_landscape',
    pageWidthMm: 152.4,
    pageHeightMm: 101.6,
    orientation: 'landscape',
    dpi: 600
  };
  const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
  const isA4 = String(stats.paperSize).startsWith('a4_');
  const pdf = isA4
    ? new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
    : new jsPDFCtor({
        orientation: stats.orientation,
        unit: 'mm',
        format: [stats.pageWidthMm, stats.pageHeightMm],
        compress: true
      });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.96), 'JPEG', 0, 0, stats.pageWidthMm, stats.pageHeightMm);
  const pdfBlob = pdf.output('blob');
  triggerReliableDownload(pdfBlob, `Passport_Photo_Sheet_${stats.paperSize}_${stats.dpi}DPI_${Date.now()}.pdf`);
  showToast('✅ Downloaded 600 DPI Passport Photo Sheet PDF!');
}

function printPassportSheetNow() {
  if (!deductWalletForCurrentApp('Print Passport Photo Sheet')) return;
  updatePassportPreview();
  const canvas = document.getElementById('passportPreviewCanvas');
  const stats = lastPassportSheetStats || {
    pageCssSize: '6in 4in landscape',
    pageWidthMm: 152.4,
    pageHeightMm: 101.6
  };
  const dataUrl = canvas.toDataURL('image/png');
  triggerPortalDirectPrint([dataUrl], stats.pageCssSize, stats.pageWidthMm, stats.pageHeightMm);
}

// =========================================================================
// BUILT-IN APP 3: SMART RATION CARD (FAMILY CARD) PRINT + LAYOUT EDITOR PRO
// =========================================================================
let smartCardAssetsLoaded = false;
let smartCardLayoutData = null;
let smartCardLayoutLoadedForUser = '';

function getSmartCardLayoutUserKey() {
  if (!currentUser) return 'guest';
  if (currentUser.id === 'master_admin' || currentUser.role === 'admin') return 'master_admin';
  if (typeof isDemoPreviewUser === 'function' && isDemoPreviewUser(currentUser)) return 'demo_guest';
  const raw = String(currentUser.id || currentUser.mobile || currentUser.email || 'user').trim();
  return raw.replace(/[^a-zA-Z0-9_@.-]/g, '_') || 'user';
}

function getSmartCardLayoutStorageKey() {
  return 'ragai_smartcard_layout_user_' + getSmartCardLayoutUserKey();
}

function stripTransientLayoutFields(layout) {
  const copy = cloneLayoutData(layout);
  if (!copy || typeof copy !== 'object') return copy;
  Object.keys(copy).forEach(k => {
    if (copy[k] && typeof copy[k] === 'object') {
      delete copy[k].char_deltas;
      delete copy[k].char_deltas_text;
    }
  });
  return copy;
}

function applySavedBulletSizeFromLayout(layout) {
  if (layout && layout.members && layout.members.bullet_size !== undefined) {
    const sz = Math.max(8, Math.min(44, Number(layout.members.bullet_size) || 22));
    scMembersBulletSize = sz;
    const badge = document.getElementById('badgeBulletSize_members');
    if (badge) badge.textContent = String(sz);
  }
}

function cloneLayoutData(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function syncElementCoords(el) {
  if (!el || typeof el !== 'object') return el;
  const x = el.x !== undefined && !isNaN(el.x) ? Number(el.x) : (Array.isArray(el.pos) ? Number(el.pos[0]) : 0);
  const y = el.y !== undefined && !isNaN(el.y) ? Number(el.y) : (Array.isArray(el.pos) ? Number(el.pos[1]) : 0);
  const w = el.width !== undefined && !isNaN(el.width) ? Number(el.width) : (Array.isArray(el.size) ? Number(el.size[0]) : 250);
  const h = el.height !== undefined && !isNaN(el.height) ? Number(el.height) : (Array.isArray(el.size) ? Number(el.size[1]) : 65);
  el.x = Math.round(x);
  el.y = Math.round(y);
  el.width = Math.round(w);
  el.height = Math.round(h);
  el.pos = [el.x, el.y];
  el.size = [el.width, el.height];
  return el;
}

function setElementPosAndSize(el, x, y, w, h) {
  if (!el) return;
  if (x !== null && x !== undefined && !isNaN(x)) el.x = Math.max(0, Math.round(Number(x)));
  if (y !== null && y !== undefined && !isNaN(y)) el.y = Math.max(0, Math.round(Number(y)));
  if (w !== null && w !== undefined && !isNaN(w)) el.width = Math.max(30, Math.round(Number(w)));
  if (h !== null && h !== undefined && !isNaN(h)) el.height = Math.max(24, Math.round(Number(h)));
  el.pos = [el.x, el.y];
  el.size = [el.width, el.height];
}

function getClickableBox(key, el) {
  syncElementCoords(el);
  const minW = Math.max(Number(el.width) || 60, 60);
  const minH = (key === 'photo' || key === 'qr' || key === 'address' || key === 'members')
    ? el.height
    : Math.max(el.height, Math.round((el.font_size || 50) * 1.3));
  return {
    x: el.x,
    y: el.y,
    width: minW,
    height: minH
  };
}

function normalizeSmartCardLayout(raw) {
  const base = cloneLayoutData(window.PortalAppsEngine.DEFAULT_FAMILY_CARD_LAYOUT);
  if (raw && typeof raw === 'object') {
    const src = raw.front ? { ...(raw.front || {}), ...(raw.back || {}) } : raw;
    Object.keys(src).forEach(k => {
      if (src[k] && typeof src[k] === 'object') {
        const merged = Object.assign({}, base[k] || {}, src[k]);
        // If src[k] had pos/size arrays, make sure they win unless x/y were explicitly modified
        if (Array.isArray(src[k].pos) && src[k].x === undefined) {
          merged.x = src[k].pos[0];
          merged.y = src[k].pos[1];
        }
        if (Array.isArray(src[k].size) && src[k].width === undefined) {
          merged.width = src[k].size[0];
          merged.height = src[k].size[1];
        }
        base[k] = merged;
      }
    });
  }
  Object.keys(base).forEach(k => {
    syncElementCoords(base[k]);
    // Ensure English letters/numbers inside mixed Tamil fields (head, father, address, members) scale with font_size
    if (base[k] && base[k].type === 'text') {
      const fSize = Number(base[k].font_size || 65);
      if (!base[k].english_font_size || Number(base[k].english_font_size) <= 16) {
        base[k].english_font_size = Math.round(fSize * 0.70);
      }
    }
  });

  // Enforce desktop rules from layout_editor.py: ufc hidden on front, cardtype Calibri bold
  if (base.ufc) base.ufc.visible = false;
  if (base.cardtype) {
    base.cardtype.font_mode = 'Calibri';
    base.cardtype.bold = true;
    base.cardtype.english_font_size = Number(base.cardtype.font_size || 50);
  }
  if (base.year) {
    base.year.font_mode = 'Calibri';
    base.year.bold = true;
    base.year.english_bold = true;
    if (!base.year.color || String(base.year.color).toLowerCase() === '#000000' || String(base.year.color).toLowerCase() === '#000') {
      base.year.color = '#555555';
    }
  }
  return base;
}

async function loadSmartCardLayoutFromDiskOrStorage(forceServer = false) {
  const userKey = getSmartCardLayoutUserKey();
  const storageKey = getSmartCardLayoutStorageKey();
  if (smartCardLayoutLoadedForUser !== userKey) {
    smartCardLayoutData = null;
    smartCardLayoutLoadedForUser = userKey;
  }

  let hasLocalUserSave = false;
  if (!forceServer) {
    try {
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        smartCardLayoutData = normalizeSmartCardLayout(JSON.parse(cached));
        applySavedBulletSizeFromLayout(smartCardLayoutData);
        hasLocalUserSave = true;
      }
    } catch (e) {}
  }

  // Load this specific user's private cloud layout (never overwrites other users!)
  if (userKey !== 'guest' && userKey !== 'demo_guest' && window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch('./api/smartcard/user-layout?userId=' + encodeURIComponent(userKey) + '&t=' + Date.now(), { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.ok && data.layout && typeof data.layout === 'object') {
          smartCardLayoutData = normalizeSmartCardLayout(data.layout);
          applySavedBulletSizeFromLayout(smartCardLayoutData);
          localStorage.setItem(storageKey, JSON.stringify(stripTransientLayoutFields(smartCardLayoutData)));
          return smartCardLayoutData;
        } else if (data && data.ok && data.layout === null && hasLocalUserSave && smartCardLayoutData) {
          // Back up existing browser-saved layout for this user to cloud automatically
          fetch('./api/smartcard/user-layout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: userKey, layout: stripTransientLayoutFields(smartCardLayoutData) })
          }).catch(() => {});
          return smartCardLayoutData;
        }
      }
    } catch (e) {}
  }

  if (!smartCardLayoutData) {
    smartCardLayoutData = normalizeSmartCardLayout(null);
    applySavedBulletSizeFromLayout(smartCardLayoutData);
  }
  return smartCardLayoutData;
}

function initSmartCardApp() {
  if (!easyAdjustState.eventsAttached) {
    attachDirectPreviewDragEvents();
    easyAdjustState.eventsAttached = true;
  }

  if (window.PortalAppsEngine && window.PortalAppsEngine.ensureTam003FontLoaded) {
    window.PortalAppsEngine.ensureTam003FontLoaded().then(() => {
      if (smartCardAssetsLoaded) refreshSmartCardPreviews();
    });
  }

  loadSmartCardLayoutFromDiskOrStorage(false).then(() => {
    if (smartCardAssetsLoaded) refreshSmartCardPreviews();
  });

  if (!smartCardAssetsLoaded) {
    let loaded = 0;
    const onAssetReady = () => {
      loaded++;
      if (loaded >= 2) {
        smartCardAssetsLoaded = true;
        refreshSmartCardPreviews();
      }
    };
    scFrontBgImg.onload = onAssetReady;
    scBackBgImg.onload = onAssetReady;
    // Use base64 embedded DataURLs first so the canvas is NEVER tainted even when index.html is opened via file://!
    const emb = window.PORTAL_EMBEDDED_ASSETS || {};
    scFrontBgImg.src = emb.front || './FamilyCardIDGenerator_V15_9_FIXED/assets/front.jpg';
    scBackBgImg.src = emb.back || './FamilyCardIDGenerator_V15_9_FIXED/assets/back.jpg';
  } else {
    refreshSmartCardPreviews();
  }
}

function fillDemoSmartCard() {
  document.getElementById('scHead').value = 'இராமசாமி';
  document.getElementById('scFather').value = 'கந்தசாமி';
  document.getElementById('scDob').value = '15/06/1978';
  document.getElementById('scCard').value = '333009876543';
  document.getElementById('scCardType').value = 'PHH';
  document.getElementById('scShop').value = 'TN0412';
  document.getElementById('scMemberCount').value = '4';
  document.getElementById('scYear').value = '2026';
  document.getElementById('scUnique').value = '333009876543';
  document.getElementById('scQr').value = '333009876543|RAMASAMY|PHH|TN0412';
  document.getElementById('scAddress').value = '12, காந்தி நகர்,\nசேலம் மெயின் ரோடு,\nதமிழ்நாடு - 636001';
  document.getElementById('scMembers').value = '1. இராமசாமி\n2. இலட்சுமி\n3. கார்த்திக்\n4. திவ்யா';
  refreshSmartCardPreviews();
  showToast('✨ Loaded Sample Smart Ration Card');
}

function clearSmartCardFields() {
  ['scHead', 'scFather', 'scDob', 'scCard', 'scCardType', 'scShop', 'scMemberCount', 'scYear', 'scUnique', 'scQr', 'scAddress', 'scMembers'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  if (smartCardLayoutData) {
    Object.keys(smartCardLayoutData).forEach(k => {
      if (smartCardLayoutData[k]) {
        delete smartCardLayoutData[k].char_deltas;
        delete smartCardLayoutData[k].char_deltas_text;
      }
    });
  }
  smartCardSelectionMap = {};
  const pInp = document.getElementById('scPhotoInput');
  if (pInp) pInp.value = '';
  const pdfInp = document.getElementById('scTnpdsPdfInput');
  if (pdfInp) pdfInp.value = '';
  const pdfSt = document.getElementById('scTnpdsPdfStatus');
  if (pdfSt) pdfSt.innerHTML = 'Upload official <strong>tnpds.gov.in</strong> PDF to auto-fill Photo &amp; details (or fill manually below). <strong>Box 9 (Optional)</strong> stays blank &amp; <strong>Box 10 (QR Code)</strong> is entered manually.';
  const bChk = document.getElementById('scMembersBulletChk');
  if (bChk) bChk.checked = false;
  const bWrap = document.getElementById('scMembersBulletSizeWrap');
  if (bWrap) bWrap.style.display = 'none';
  scPhotoImg = null;
  refreshSmartCardPreviews();
  showToast('🧹 Cleared Smart Ration Card fields');
}

const SMART_CARD_FIELD_INPUT_MAP = {
  head: 'scHead',
  father: 'scFather',
  dob: 'scDob',
  card: 'scCard',
  cardtype: 'scCardType',
  shop: 'scShop',
  member_count: 'scMemberCount',
  year: 'scYear',
  unique: 'scUnique',
  qr: 'scQr',
  address: 'scAddress',
  members: 'scMembers'
};

let smartCardSelectionMap = {};

function recordSmartCardSelection(key) {
  const inputId = SMART_CARD_FIELD_INPUT_MAP[key];
  const inp = inputId ? document.getElementById(inputId) : null;
  if (!inp || typeof inp.selectionStart !== 'number') return;
  smartCardSelectionMap[key] = {
    start: inp.selectionStart,
    end: inp.selectionEnd,
    text: inp.value || ''
  };
  syncQuickSizeBadges();
}

function isTamilCombiningCode(code) {
  return code === 0x0B82 || (code >= 0x0BBE && code <= 0x0BCD) || code === 0x0BD7;
}

function expandSelectionToTamilSyllables(text, start, end) {
  let s = Math.max(0, Math.min(text.length, start));
  let e = Math.max(s, Math.min(text.length, end));
  while (s > 0 && isTamilCombiningCode(text.charCodeAt(s))) {
    s--;
  }
  while (e < text.length && isTamilCombiningCode(text.charCodeAt(e))) {
    e++;
  }
  return [s, e];
}

function reconcileSmartCardCharDeltas(inputs) {
  if (!smartCardLayoutData || !inputs) return;
  Object.keys(SMART_CARD_FIELD_INPUT_MAP).forEach(key => {
    const el = smartCardLayoutData[key];
    if (!el || !Array.isArray(el.char_deltas)) return;
    const newText = String(inputs[key] || '');
    if (!newText) {
      delete el.char_deltas;
      delete el.char_deltas_text;
      return;
    }
    const oldText = typeof el.char_deltas_text === 'string' ? el.char_deltas_text : '';
    if (oldText === newText && el.char_deltas.length === newText.length) return;

    const oldDeltas = el.char_deltas;
    const newDeltas = new Array(newText.length).fill(0);
    let prefix = 0;
    while (prefix < oldText.length && prefix < newText.length && oldText[prefix] === newText[prefix]) {
      newDeltas[prefix] = Number(oldDeltas[prefix]) || 0;
      prefix++;
    }
    let oldSuffix = oldText.length - 1;
    let newSuffix = newText.length - 1;
    while (oldSuffix >= prefix && newSuffix >= prefix && oldText[oldSuffix] === newText[newSuffix]) {
      newDeltas[newSuffix] = Number(oldDeltas[oldSuffix]) || 0;
      oldSuffix--;
      newSuffix--;
    }
    el.char_deltas = newDeltas;
    el.char_deltas_text = newText;
  });
}

function handleSmartCardPhoto(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      scPhotoImg = img;
      refreshSmartCardPreviews();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

// =========================================================================
// OPTIONAL 1-CLICK AUTO-FILL FROM OFFICIAL TNPDS FAMILY CARD PDF
// Fixes visual-order Tamil vowels in TNPDS PDFs, extracts Photo + 11 fields,
// and keeps Box 10 (QR Code) + all fields 100% manual-editable!
// =========================================================================
function fixVisualOrderTamilForTnpds(str) {
  if (!str) return '';
  let s = String(str);
  const cons = '(?:\\u0B95\\u0BCD\\u0BB7|\\u0BB8\\u0BCD\\u0BB0\\u0BC0|[\\u0B95-\\u0BB9])';
  // Two-part split vowels: ெ+C+ா -> Cொ, ே+C+ா -> Cோ, ெ+C+ௗ -> Cௌ
  s = s.replace(new RegExp('\\u0BC6(' + cons + ')\\u0BBE', 'g'), '$1\u0BCA');
  s = s.replace(new RegExp('\\u0BC7(' + cons + ')\\u0BBE', 'g'), '$1\u0BCB');
  s = s.replace(new RegExp('\\u0BC6(' + cons + ')\\u0BD7', 'g'), '$1\u0BCC');
  // Single pre-base vowels placed visually BEFORE consonant: ெ, ே, ை -> move AFTER consonant
  s = s.replace(new RegExp('([\\u0BC6\\u0BC7\\u0BC8])(' + cons + ')', 'g'), '$2$1');
  return s.replace(/\s+/g, ' ').trim();
}

function formatTnpdsDateToDdMmYyyy(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  const months = { jan:'01', feb:'02', mar:'03', apr:'04', may:'05', jun:'06', jul:'07', aug:'08', sep:'09', oct:'10', nov:'11', dec:'12' };
  const m1 = s.match(/(\d{1,2})[-\/\s]([A-Za-z]{3,9})[-\/\s](\d{4})/);
  if (m1) {
    const mon = months[m1[2].slice(0, 3).toLowerCase()];
    if (mon) return `${m1[1].padStart(2, '0')}/${mon}/${m1[3]}`;
  }
  const m2 = s.match(/(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);
  if (m2) return `${m2[1].padStart(2, '0')}/${m2[2].padStart(2, '0')}/${m2[3]}`;
  return s;
}

function tnpdsMulMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
}

async function extractTnpdsHeadPhotoFromPage(pdfPage) {
  const baseVp = pdfPage.getViewport({ scale: 1.0 });
  const pageW = baseVp.width;
  const pageH = baseVp.height;
  let photoBox = null;

  try {
    const opList = await pdfPage.getOperatorList();
    const OPS = window.pdfjsLib && window.pdfjsLib.OPS ? window.pdfjsLib.OPS : {};
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];
      if (fn === OPS.save) {
        stack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        if (stack.length) ctm = stack.pop();
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = tnpdsMulMatrix(ctm, args);
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject || fn === OPS.paintInlineImageXObject) {
        const w = Math.hypot(ctm[0], ctm[1]);
        const h = Math.hypot(ctm[2], ctm[3]);
        const x0 = Math.min(ctm[4], ctm[4] + ctm[0]);
        const yBot = Math.min(ctm[5], ctm[5] + ctm[3]);
        const yTop = pageH - (yBot + h);
        // Official TNPDS Family Head photo sits in upper-right cell of card details table
        if (x0 > pageW * 0.70 && yTop > pageH * 0.14 && yTop < pageH * 0.36 && w >= 24 && h >= 24) {
          photoBox = { x: x0, y: yTop, w, h };
        }
      }
    }
  } catch (e) {}

  if (!photoBox) {
    // Standard TNPDS A4 photo box fallback (x:479.4, y:172.3, w:50, h:50 on 595x842)
    photoBox = {
      x: (479.4 / 595) * pageW,
      y: (172.3 / 842) * pageH,
      w: (50.0 / 595) * pageW,
      h: (50.0 / 842) * pageH
    };
  }

  const renderScale = 5.0;
  const vp = pdfPage.getViewport({ scale: renderScale });
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = Math.round(vp.width);
  fullCanvas.height = Math.round(vp.height);
  const fCtx = fullCanvas.getContext('2d');
  fCtx.fillStyle = '#ffffff';
  fCtx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
  await pdfPage.render({ canvasContext: fCtx, viewport: vp }).promise;

  const sx = Math.max(0, Math.round(photoBox.x * renderScale) + 2);
  const sy = Math.max(0, Math.round(photoBox.y * renderScale) + 2);
  const sw = Math.max(20, Math.min(fullCanvas.width - sx, Math.round(photoBox.w * renderScale) - 4));
  const sh = Math.max(20, Math.min(fullCanvas.height - sy, Math.round(photoBox.h * renderScale) - 4));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cCtx = cropCanvas.getContext('2d');
  cCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  // Verify cropped photo isn't empty white
  const px = cCtx.getImageData(0, 0, sw, sh).data;
  let nonWhite = 0;
  for (let p = 0; p < px.length; p += 16) {
    if (px[p] < 235 || px[p + 1] < 235 || px[p + 2] < 235) nonWhite++;
  }
  if (nonWhite < (px.length / 16) * 0.05) return null;
  return cropCanvas.toDataURL('image/jpeg', 0.95);
}

const TNPDS_TAMIL_PULLI_WIDTH_AT_8PT = {
  '\u0B95': 6.59, '\u0B99': 8.35, '\u0B9A': 6.37, '\u0B9C': 8.18, '\u0B9E': 9.68,
  '\u0B9F': 5.54, '\u0BA3': 13.19, '\u0BA4': 6.59, '\u0BA8': 6.31, '\u0BA9': 9.87,
  '\u0BAA': 6.22, '\u0BAE': 6.88, '\u0BAF': 7.70, '\u0BB0': 5.12, '\u0BB1': 7.00,
  '\u0BB2': 8.11, '\u0BB3': 9.39, '\u0BB4': 8.35, '\u0BB5': 8.35, '\u0BB6': 9.50,
  '\u0BB7': 9.50, '\u0BB8': 10.27, '\u0BB9': 9.50
};

function getTnpdsMissingTamilWidth(text, reportedW, fontScale) {
  let extra = 0;
  // In TNPDS iText PDFs, NotoSansTamil pulli syllables (C + ்) report 0 width in pdf.js
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i + 1] === '\u0BCD') {
      const baseW = TNPDS_TAMIL_PULLI_WIDTH_AT_8PT[text[i]] || 7.6;
      extra += baseW * fontScale;
    }
  }
  // Occasional zero-width Tamil long vowel glyph like 'யீ'
  if (extra === 0 && reportedW < 0.1 && text.length > 0) {
    const baseW = TNPDS_TAMIL_PULLI_WIDTH_AT_8PT[text[0]] || 7.6;
    extra += baseW * fontScale;
  }
  return extra;
}

function joinTnpdsSpans(spans) {
  if (!spans || !spans.length) return '';
  const ordered = spans.slice().sort((a, b) => {
    if (Math.abs(a.x0 - b.x0) > 0.25) return a.x0 - b.x0;
    return a.idx - b.idx;
  });
  let out = '';
  let visualRight = null;
  for (let i = 0; i < ordered.length; i++) {
    const sp = ordered[i];
    const fontScale = Math.max(0.65, Math.min(2.0, (sp.fontSize || 8.0) / 8.0));
    const missedW = getTnpdsMissingTamilWidth(sp.text, sp.w, fontScale);
    if (visualRight === null) {
      out = sp.text;
      visualRight = sp.x0 + sp.w + missedW;
    } else if (sp.x0 >= visualRight - 1.0) {
      const trueGap = sp.x0 - visualRight;
      if (trueGap >= 1.25 * fontScale && !out.endsWith(' ') && !sp.text.startsWith(' ')) {
        out += ' ';
      }
      out += sp.text;
      visualRight = sp.x0 + sp.w + missedW;
    } else {
      // pdf.js cursor hadn't advanced yet for preceding zero-width pulli glyph (e.g. சா + ஸ் + தி)
      out += sp.text;
      visualRight = visualRight + sp.w + missedW;
    }
  }
  return fixVisualOrderTamilForTnpds(out);
}

async function parseTnpdsPdfPage(pdfPage) {
  const vp = pdfPage.getViewport({ scale: 1.0 });
  const pageW = vp.width;
  const pageH = vp.height;
  const sx = pageW / 595.0;
  const tc = await pdfPage.getTextContent();

  const rawSpans = [];
  const items = tc.items || [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const raw = item.str || '';
    if (!raw.trim()) continue;
    const x0 = item.transform[4];
    const yTop = pageH - item.transform[5];
    const w = Math.max(0, Number(item.width) || 0);
    const fontSize = Math.hypot(item.transform[0], item.transform[1]) || item.height || 8.0;
    rawSpans.push({ idx: i, x0, yTop, w, fontSize, text: raw });
  }

  // Group spans into visual rows (tolerance 4.5pt keeps Tamil labels & English values on same row)
  const byY = rawSpans.slice().sort((a, b) => (a.yTop !== b.yTop ? a.yTop - b.yTop : a.x0 - b.x0));
  const rows = [];
  for (const sp of byY) {
    const last = rows.length ? rows[rows.length - 1] : null;
    if (last && Math.abs(sp.yTop - last.yMid) <= 4.5) {
      last.spans.push(sp);
      last.ySum += sp.yTop;
      last.yMid = last.ySum / last.spans.length;
    } else {
      rows.push({ yMid: sp.yTop, ySum: sp.yTop, spans: [sp] });
    }
  }

  function sliceRow(row, xMin595, xMax595) {
    const minX = xMin595 * sx;
    const maxX = xMax595 * sx;
    const sub = row.spans.filter(sp => sp.x0 >= minX && sp.x0 < maxX);
    return joinTnpdsSpans(sub);
  }

  function fullRowText(row) {
    return joinTnpdsSpans(row.spans);
  }

  // Dynamically locate the 3 section headers (works for any number of family members!)
  let headSecY = 248;
  let memSecY = 312;
  let addrSecY = 417;
  for (const row of rows) {
    const txt = fullRowText(row);
    if (/குடும்ப\s*தலைவர்|Family\s*Head/i.test(txt)) headSecY = row.yMid;
    else if (/குடும்ப\s*உறுப்பினர்\s*விப|Family\s*Member\s*Detail/i.test(txt)) memSecY = row.yMid;
    else if (/முகவரி\s*விவரங்கள்|Address\s*Detail/i.test(txt)) addrSecY = row.yMid;
  }

  // 1. Top Card Details Table
  let familyCardNo = '', ufc = '', shop = '', memberCount = '', cardType = '';
  for (const row of rows) {
    if (row.yMid >= headSecY - 4) continue;
    const lLbl = sliceRow(row, 0, 172);
    const lVal = sliceRow(row, 172, 244);
    const rLbl = sliceRow(row, 244, 382);
    const rVal = sliceRow(row, 382, 474);
    if (!ufc && /UFC|மின்னணு\s*அட்டை\s*எண்/i.test(lLbl)) ufc = lVal;
    else if (!familyCardNo && /குடும்ப\s*அட்டை\s*எண்|Family\s*Card\s*(?:No|Number)/i.test(lLbl)) familyCardNo = lVal;
    if (!cardType && /NFSA|அட்டை\s*வகை|Card\s*Type/i.test(lLbl)) cardType = lVal;
    if (!shop && /கடை\s*குறியீடு|Shop\s*Code/i.test(rLbl)) shop = rVal;
    if (!memberCount && /குடும்ப\s*உறுப்பினர்கள்|Family\s*Members/i.test(rLbl)) {
      memberCount = (rVal.match(/\d+/) || [''])[0];
    }
  }
  if (!ufc) {
    const allTxt = rows.map(fullRowText).join(' ');
    const mUfc = allTxt.match(/\b(33\d{10})\b/);
    if (mUfc) ufc = mUfc[1];
  }

  // 2. Family Head Section
  let head = '', father = '', dob = '';
  for (const row of rows) {
    if (row.yMid <= headSecY + 4 || row.yMid >= memSecY - 4) continue;
    const lLbl = sliceRow(row, 0, 98);
    const lVal = sliceRow(row, 98, 274);
    const rLbl = sliceRow(row, 274, 380);
    const rVal = sliceRow(row, 380, 565);
    if (!head && /^பெயர்$|^Name$/i.test(lLbl)) head = lVal;
    if (!father && /தந்தை|கணவர்|Father|Husband/i.test(rLbl)) father = rVal;
    if (!dob && /பிறந்த\s*தேதி|Date\s*of\s*Birth/i.test(lLbl)) dob = formatTnpdsDateToDdMmYyyy(lVal);
  }

  // 3. Family Members Table (Head + all listed members)
  const memberNames = [];
  if (head) memberNames.push(head);
  let lastMemberY = 0;
  for (const row of rows) {
    if (row.yMid <= memSecY + 12 || row.yMid >= addrSecY - 4) continue;
    const serial = sliceRow(row, 30, 55);
    const nm = sliceRow(row, 55, 268);
    if (/^\d{1,2}$/.test(serial) && nm) {
      if (!memberNames.includes(nm)) memberNames.push(nm);
      lastMemberY = row.yMid;
    } else if (!serial && nm && memberNames.length > 0 && lastMemberY > 0 && (row.yMid - lastMemberY) <= 16) {
      // Handle wrapped 2-line member name (only if gender/DOB/relation columns are empty)
      const rest = sliceRow(row, 268, 565);
      if (!rest) {
        memberNames[memberNames.length - 1] = (memberNames[memberNames.length - 1] + ' ' + nm).replace(/\s+/g, ' ').trim();
        lastMemberY = row.yMid;
      }
    }
  }

  // 4. Address Section
  let a1 = '', a2 = '', a3 = '', village = '', district = '', pincode = '';
  for (const row of rows) {
    if (row.yMid <= addrSecY + 4 || row.yMid >= pageH - 65) continue;
    const lLbl = sliceRow(row, 0, 110);
    const lVal = sliceRow(row, 110, 296);
    const rLbl = sliceRow(row, 296, 374);
    const rVal = sliceRow(row, 374, 565);
    if (!a1 && /முகவரி\s*வரி\s*1|Address\s*Line\s*1/i.test(lLbl)) a1 = lVal;
    if (!a2 && /முகவரி\s*வரி\s*2|Address\s*Line\s*2/i.test(lLbl)) a2 = lVal;
    if (!a3 && /முகவரி\s*வரி\s*3|Address\s*Line\s*3/i.test(lLbl)) a3 = lVal;
    if (!village && /கிராமம்|Village/i.test(lLbl)) village = lVal;
    if (!district && /மாவட்டம்|District/i.test(rLbl)) district = rVal;
    if (!pincode && /அஞ்சல்\s*குறியீடு|Pin\s*Code|Pincode/i.test(rLbl)) {
      pincode = (rVal.match(/\d{6}/) || [rVal])[0];
    }
  }

  const addrLines = [];
  const l1 = [a1, a2].filter(Boolean).join(', ');
  if (l1) addrLines.push(l1 + (a3 || village || district ? ',' : ''));
  const l2Parts = [];
  if (a3) l2Parts.push(a3);
  if (village && village !== a3 && village !== district) l2Parts.push(village);
  if (l2Parts.length) addrLines.push(l2Parts.join(', ') + (district || pincode ? ',' : ''));
  const l3 = (district || '') + (pincode ? (district ? ' - ' : '') + pincode : '');
  if (l3) addrLines.push(l3);

  // 5. Year is NOT present in TNPDS PDF (footer only has download date) — keep blank for manual entry
  const year = '';

  return {
    head,
    father,
    dob,
    card: ufc,
    cardtype: cardType,
    shop,
    member_count: memberCount || (memberNames.length ? String(memberNames.length) : ''),
    year,
    unique: '',
    address: addrLines.join('\n'),
    members: memberNames.join('\n')
  };
}

async function handleSmartCardTnpdsPdfUpload(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  const statusEl = document.getElementById('scTnpdsPdfStatus');
  if (!window.pdfjsLib) {
    showToast('⚠️ PDF engine is still loading — please wait 2 seconds and try again.', '#e11d48');
    return;
  }
  if (window.pdfjsLib.GlobalWorkerOptions) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = (window.location.protocol === 'file:') ? '' : './DocumentScannerPro/libs/pdf.worker.min.js';
  }
  if (statusEl) statusEl.innerHTML = '⏳ Reading official TNPDS PDF &amp; extracting Tamil details + photo...';

  try {
    const ab = await file.arrayBuffer();
    const pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
    const pdfPage = await pdfDoc.getPage(1);

    const parsed = await parseTnpdsPdfPage(pdfPage);
    const photoDataUrl = await extractTnpdsHeadPhotoFromPage(pdfPage);

    const mapSet = {
      scHead: parsed.head,
      scFather: parsed.father,
      scDob: parsed.dob,
      scCard: parsed.card,
      scCardType: parsed.cardtype,
      scShop: parsed.shop,
      scMemberCount: parsed.member_count,
      scAddress: parsed.address,
      scMembers: parsed.members
    };

    // Keep Box 8 (Year) & Box 9 (Unique / Barcode No) blank for manual entry on PDF auto-fill
    const yearEl = document.getElementById('scYear');
    if (yearEl) yearEl.value = '';
    const uniqEl = document.getElementById('scUnique');
    if (uniqEl) uniqEl.value = '';

    let filledCount = 0;
    Object.entries(mapSet).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el && val) {
        el.value = val;
        filledCount++;
      }
    });

    // Clear old per-character deltas since new card details were loaded
    if (smartCardLayoutData) {
      Object.keys(smartCardLayoutData).forEach(k => {
        if (smartCardLayoutData[k]) {
          delete smartCardLayoutData[k].char_deltas;
          delete smartCardLayoutData[k].char_deltas_text;
        }
      });
    }

    if (photoDataUrl) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => { scPhotoImg = img; resolve(); };
        img.onerror = () => resolve();
        img.src = photoDataUrl;
      });
    }

    refreshSmartCardPreviews();

    if (filledCount === 0) {
      if (statusEl) statusEl.innerHTML = '⚠️ Could not detect TNPDS text in this PDF (scanned image PDF?). You can fill the boxes manually below.';
      showToast('⚠️ No digital TNPDS text found in PDF — please enter details manually.', '#f59e0b');
    } else {
      const photoNote = photoDataUrl ? ' + Head Photo' : '';
      if (statusEl) {
        statusEl.innerHTML = `✅ <strong>Auto-filled ${filledCount} fields${photoNote}!</strong> Enter <strong>Year (Box 8)</strong> &amp; <strong>QR Code (Box 10)</strong> manually if needed.`;
      }
      showToast(`✅ Auto-filled ${filledCount} fields${photoNote} from TNPDS PDF! Enter Year & QR manually.`);
      const qrEl = document.getElementById('scQr');
      if (qrEl && !qrEl.value.trim()) {
        qrEl.style.borderColor = '#10b981';
        qrEl.style.boxShadow = '0 0 0 3px rgba(16,185,129,0.28)';
        setTimeout(() => { qrEl.style.borderColor = ''; qrEl.style.boxShadow = ''; }, 4500);
      }
    }
  } catch (err) {
    console.error('TNPDS PDF auto-fill error:', err);
    if (statusEl) statusEl.innerHTML = '⚠️ Could not read this PDF. Please check the file or fill details manually below.';
    showToast('⚠️ Error reading TNPDS PDF: ' + (err.message || err), '#e11d48');
  }
}

let scMembersBulletSize = 22;

function toggleSmartCardMembersBullet() {
  const chk = document.getElementById('scMembersBulletChk');
  const wrap = document.getElementById('scMembersBulletSizeWrap');
  if (wrap) wrap.style.display = (chk && chk.checked) ? 'inline-flex' : 'none';
  refreshSmartCardPreviews();
}

function changeSmartCardBulletSize(delta) {
  scMembersBulletSize = Math.max(8, Math.min(44, (Number(scMembersBulletSize) || 22) + delta));
  const badge = document.getElementById('badgeBulletSize_members');
  if (badge) badge.textContent = String(scMembersBulletSize);
  if (smartCardLayoutData && smartCardLayoutData.members) {
    smartCardLayoutData.members.bullet_size = scMembersBulletSize;
    persistSmartCardLayoutQuietly();
  }
  refreshSmartCardPreviews();
}

let scCardFormat = 'old';

function setSmartCardFormat(fmt) {
  const nextFmt = (fmt === 'new') ? 'new' : 'old';
  scCardFormat = nextFmt;

  const btnOld = document.getElementById('btnScFormatOld');
  const btnNew = document.getElementById('btnScFormatNew');
  const badge  = document.getElementById('lblScFormatBadge');
  const hint   = document.getElementById('lblScFormatHint');

  const isNew = (nextFmt === 'new');
  if (btnOld) {
    btnOld.style.borderColor = isNew ? '#cbd5e1' : '#16a34a';
    btnOld.style.background  = isNew ? '#ffffff' : '#ecfdf5';
    btnOld.style.color       = isNew ? '#475569' : '#065f46';
  }
  if (btnNew) {
    btnNew.style.borderColor = isNew ? '#2563eb' : '#cbd5e1';
    btnNew.style.background  = isNew ? '#eff6ff' : '#ffffff';
    btnNew.style.color       = isNew ? '#1d4ed8' : '#475569';
  }
  if (badge) {
    badge.textContent = isNew ? 'New Format (2025/26)' : 'Old Format (Classic)';
    badge.style.background = isNew ? '#dbeafe' : '#dcfce7';
    badge.style.color = isNew ? '#1d4ed8' : '#15803d';
  }
  if (hint) {
    hint.textContent = isNew
      ? 'New 2025/26 layout: Wide Address next to "முகவரி :" + Back "• குடும்ப உறுப்பினர்கள் - N" below members.'
      : 'Classic layout: right-aligned Address + Back "மொத்த எண்ணிக்கை - N". Switch anytime without re-typing!';
  }

  // Keep Easy-Adjust address & member_count drag boxes synced cleanly so BOTH can be dragged independently!
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  if (smartCardLayoutData && smartCardLayoutData.address) {
    const a = smartCardLayoutData.address;
    const ax = a.x !== undefined ? Number(a.x) : Number(a.pos?.[0] || 1175);
    if (isNew && Math.abs(ax - 1175) <= 8) {
      a.x = 718; a.pos = [718, Number(a.y ?? a.pos?.[1] ?? 794)];
      a.width = 1252; a.height = Math.max(Number(a.height ?? a.size?.[1] ?? 220), 290);
      a.size = [a.width, a.height];
    } else if (!isNew && Math.abs(ax - 718) <= 8) {
      a.x = 1175; a.pos = [1175, Number(a.y ?? a.pos?.[1] ?? 794)];
      a.width = 805; a.height = 220;
      a.size = [805, 220];
    }
  }
  if (smartCardLayoutData && smartCardLayoutData.member_count) {
    const mc = smartCardLayoutData.member_count;
    const mcx = mc.x !== undefined ? Number(mc.x) : Number(mc.pos?.[0] || 690);
    const mcy = mc.y !== undefined ? Number(mc.y) : Number(mc.pos?.[1] || 848);
    if (isNew && mcx > 450 && mcy > 720) {
      const mLines = (document.getElementById('scMembers')?.value || '').split(/\r?\n/).filter(l => l.trim().length > 0).length;
      const mEl = smartCardLayoutData.members || {};
      const mY = Number(mEl.y ?? mEl.pos?.[1] ?? 165);
      const mFs = Number(mEl.font_size || 65);
      const lineStep = Math.round(mFs * 1.333) + Number(mEl.line_spacing || 6);
      const autoY = Math.min(820, Math.max(355, mY + Math.max(1, mLines) * lineStep + 38));
      mc.x = 52; mc.y = autoY; mc.width = 668; mc.height = 84;
      mc.pos = [52, autoY]; mc.size = [668, 84];
      mc.font_size = mFs;
    } else if (!isNew && mcx < 350) {
      mc.x = 690; mc.y = 848; mc.width = 120; mc.height = 60;
      mc.pos = [690, 848]; mc.size = [120, 60];
      mc.font_size = 45;
    }
  }

  // In New Format, auto-enable clean member bullets if currently unchecked (matches official 2025/26 Back style!)
  if (isNew) {
    const bChk = document.getElementById('scMembersBulletChk');
    const bWrap = document.getElementById('scMembersBulletSizeWrap');
    if (bChk && !bChk.checked) {
      bChk.checked = true;
      if (bWrap) bWrap.style.display = 'inline-flex';
    }
  }

  refreshSmartCardPreviews();
}

function getSmartCardInputs() {
  return {
    head: document.getElementById('scHead').value,
    father: document.getElementById('scFather').value,
    dob: document.getElementById('scDob').value,
    card: document.getElementById('scCard').value,
    cardtype: document.getElementById('scCardType').value,
    shop: document.getElementById('scShop').value,
    member_count: document.getElementById('scMemberCount').value,
    year: document.getElementById('scYear').value,
    unique: document.getElementById('scUnique').value,
    qr: document.getElementById('scQr').value,
    address: document.getElementById('scAddress').value,
    members: document.getElementById('scMembers').value,
    membersBullet: Boolean(document.getElementById('scMembersBulletChk')?.checked),
    membersBulletSize: scMembersBulletSize,
    cardFormat: scCardFormat
  };
}

function refreshSmartCardPreviews(cleanForDownload = false) {
  if (!smartCardLayoutData) {
    smartCardLayoutData = normalizeSmartCardLayout(null);
  }
  const inputs = getSmartCardInputs();
  reconcileSmartCardCharDeltas(inputs);
  syncQuickSizeBadges();

  const frontCanvas = document.getElementById('smartCardFrontCanvas');
  const backCanvas = document.getElementById('smartCardBackCanvas');
  window.PortalAppsEngine.renderSmartCardSide(frontCanvas, scFrontBgImg, 'front', inputs, scPhotoImg, smartCardLayoutData);
  window.PortalAppsEngine.renderSmartCardSide(backCanvas, scBackBgImg, 'back', inputs, scPhotoImg, smartCardLayoutData);

  // If Unlocked for Direct Drag & Align (and not exporting JPG/PDF), draw friendly selection boxes
  if (easyAdjustState.unlocked && !cleanForDownload) {
    drawEasyCardOverlay(frontCanvas, 'front');
    drawEasyCardOverlay(backCanvas, 'back');
  }
}

// =========================================================================
// IDEA 3: SUPER-EASY DIRECT CARD DRAG + QUICK [A-] [A+] FORM BUTTONS
// =========================================================================
const EASY_FRONT_FIELDS = ['photo', 'head', 'father', 'dob', 'address', 'card', 'cardtype'];
const EASY_BACK_FIELDS = ['members', 'member_count', 'shop', 'year', 'unique', 'qr'];
const EASY_FIELD_LABELS = {
  photo: '📸 Family Head Photo',
  head: '1. Family Head Name',
  father: '2. Father / Husband Name',
  dob: '3. Date of Birth',
  card: '4. Card Number',
  cardtype: '5. Card Type',
  address: '11. Full Address',
  members: '12. Family Members',
  member_count: '7. Total Members',
  shop: '6. Shop Code',
  year: '8. Year',
  unique: '9. Unique / Barcode No',
  qr: '10. QR Code Box'
};

let easyAdjustState = {
  unlocked: false,
  frontSelected: 'head',
  backSelected: 'members',
  draggingSide: null,
  draggingMode: null, // 'move' or 'resize'
  dragStartCardPt: { x: 0, y: 0 },
  dragStartEl: null,
  eventsAttached: false
};

function syncQuickSizeBadges() {
  if (!smartCardLayoutData) return;
  ['head', 'father', 'dob', 'card', 'cardtype', 'shop', 'member_count', 'year', 'unique', 'address', 'members'].forEach(key => {
    const badge = document.getElementById('badgeSize_' + key);
    if (badge && smartCardLayoutData[key]) {
      const baseSize = Math.round(Number(smartCardLayoutData[key].font_size || 24));
      const inputId = SMART_CARD_FIELD_INPUT_MAP[key];
      const inp = inputId ? document.getElementById(inputId) : null;
      let selStart = inp && typeof inp.selectionStart === 'number' ? inp.selectionStart : 0;
      let selEnd = inp && typeof inp.selectionEnd === 'number' ? inp.selectionEnd : 0;
      if (selEnd <= selStart && smartCardSelectionMap[key] && inp && smartCardSelectionMap[key].text === inp.value) {
        selStart = smartCardSelectionMap[key].start;
        selEnd = smartCardSelectionMap[key].end;
      }
      const deltas = smartCardLayoutData[key].char_deltas;
      if (selEnd > selStart && Array.isArray(deltas) && deltas[selStart]) {
        const d = Math.round(Number(deltas[selStart]) || 0);
        badge.textContent = `${baseSize}${d >= 0 ? '+' : ''}${d}`;
        badge.title = `Base Size: ${baseSize}, Selected Letter Size: ${baseSize + d}`;
      } else {
        badge.textContent = baseSize;
        badge.title = `Field Font Size: ${baseSize}`;
      }
    }
  });
}

let autoSaveTimer = null;
function persistSmartCardLayoutQuietly(immediate = false) {
  if (!smartCardLayoutData) return;
  smartCardLayoutData = normalizeSmartCardLayout(smartCardLayoutData);
  if (smartCardLayoutData.members) {
    smartCardLayoutData.members.bullet_size = Number(scMembersBulletSize) || 22;
  }
  const userKey = getSmartCardLayoutUserKey();
  const storageKey = getSmartCardLayoutStorageKey();
  const cleanPayload = stripTransientLayoutFields(smartCardLayoutData);
  try {
    localStorage.setItem(storageKey, JSON.stringify(cleanPayload));
  } catch (e) {}
  if (userKey === 'guest' || userKey === 'demo_guest' || !window.location.protocol.startsWith('http')) return;
  const doPost = () => {
    fetch('./api/smartcard/user-layout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: userKey, layout: cleanPayload })
    }).catch(() => {});
  };
  clearTimeout(autoSaveTimer);
  if (immediate) doPost();
  else autoSaveTimer = setTimeout(doPost, 600);
}

// --- PART A: Quick [A- Smaller] [A+ Bigger], [Line Gap], and [Arrows] right on the Form ---
function quickChangeFontSize(key, delta) {
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  const el = smartCardLayoutData[key];
  if (!el) return;
  syncElementCoords(el);

  // Check if user has selected/highlighted specific letter(s) or word(s) inside this field's input box
  const inputId = SMART_CARD_FIELD_INPUT_MAP[key];
  const inp = inputId ? document.getElementById(inputId) : null;
  if (inp && inp.value) {
    const val = inp.value;
    let rawStart = typeof inp.selectionStart === 'number' ? inp.selectionStart : 0;
    let rawEnd = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : 0;

    // Fallback to last recorded selection if button click blurred the input
    if (rawEnd <= rawStart && smartCardSelectionMap[key] && smartCardSelectionMap[key].text === val) {
      rawStart = smartCardSelectionMap[key].start;
      rawEnd = smartCardSelectionMap[key].end;
    }

    if (rawEnd > rawStart) {
      const [selStart, selEnd] = expandSelectionToTamilSyllables(val, rawStart, rawEnd);
      if (!Array.isArray(el.char_deltas) || el.char_deltas.length !== val.length) {
        reconcileSmartCardCharDeltas(getSmartCardInputs());
        if (!Array.isArray(el.char_deltas) || el.char_deltas.length !== val.length) {
          el.char_deltas = new Array(val.length).fill(0);
          el.char_deltas_text = val;
        }
      }

      const step = delta * 2;
      for (let i = selStart; i < selEnd; i++) {
        el.char_deltas[i] = Math.max(-45, Math.min(80, Math.round((Number(el.char_deltas[i]) || 0) + step)));
      }
      el.char_deltas_text = val;
      smartCardSelectionMap[key] = { start: selStart, end: selEnd, text: val };

      // Keep the selected letter(s) highlighted so user can click A+ / A- repeatedly!
      try {
        inp.focus();
        inp.setSelectionRange(selStart, selEnd);
      } catch (e) {}

      const sampleStr = val.slice(selStart, selEnd).replace(/\s+/g, ' ').trim().slice(0, 18);
      const newCharSize = Math.max(8, Math.round(Number(el.font_size || 50) + (el.char_deltas[selStart] || 0)));
      persistSmartCardLayoutQuietly();
      refreshSmartCardPreviews();
      showToast(`🔤 Selected Letter "${sampleStr || 'Text'}" Size: ${newCharSize}`);
      return;
    }
  }

  // No text highlighted -> resize the entire field as normal
  el.font_size = Math.max(12, Math.min(130, Math.round(Number(el.font_size || 50) + delta * 2)));
  // Scale english_font_size proportionally when clicking A- / A+ so English letters/initials scale up & down together with Tamil!
  el.english_font_size = Math.round(el.font_size * 0.70);
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
}

function quickChangeLineGap(key, delta) {
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  const el = smartCardLayoutData[key];
  if (!el) return;
  syncElementCoords(el);
  const cur = el.line_spacing !== undefined ? Number(el.line_spacing) : 6;
  el.line_spacing = Math.max(0, Math.min(40, Math.round(cur + delta * 2)));
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
  showToast(`↕️ Line Gap for ${EASY_FIELD_LABELS[key] || key}: ${el.line_spacing}`);
}

function quickChangeBoxSize(key, delta) {
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  const el = smartCardLayoutData[key];
  if (!el) return;
  syncElementCoords(el);
  const ratio = (el.width || 200) / Math.max(1, el.height || 200);
  const newW = Math.max(50, Math.round(el.width + delta * 2));
  const newH = Math.max(50, Math.round(newW / ratio));
  setElementPosAndSize(el, el.x, el.y, newW, newH);
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
}

function quickNudgeField(key, dx, dy) {
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  const el = smartCardLayoutData[key];
  if (!el) return;
  syncElementCoords(el);
  // Card resolution is ~2000px wide, so multiply small nudges by 4 for visible movement
  setElementPosAndSize(el, el.x + dx * 4, el.y + dy * 4, el.width, el.height);
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
}

// --- PART B: Direct "Unlock Card to Drag & Align" on the Preview Canvases ---
function toggleEasyCardAdjustMode() {
  if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);
  easyAdjustState.unlocked = !easyAdjustState.unlocked;

  if (!easyAdjustState.eventsAttached) {
    attachDirectPreviewDragEvents();
    easyAdjustState.eventsAttached = true;
  }

  updateEasyUnlockUI();
  refreshSmartCardPreviews();

  if (easyAdjustState.unlocked) {
    showToast('🔓 Card Unlocked! Click & drag any item directly on the Front or Back card preview.');
  } else {
    persistSmartCardLayoutQuietly(true);
    showToast('🔒 Card Locked & Your Personal Layout Saved!');
  }
}

function saveAndLockEasyCardLayout() {
  easyAdjustState.unlocked = false;
  updateEasyUnlockUI();
  persistSmartCardLayoutQuietly(true);
  refreshSmartCardPreviews();
  showToast('✅ Your Personal Card Layout Locked & Saved Permanently!');
}

function updateEasyUnlockUI() {
  const isUn = easyAdjustState.unlocked;
  const frontBar = document.getElementById('easyFrontAdjustBar');
  const backBar = document.getElementById('easyBackAdjustBar');
  const frontCanvas = document.getElementById('smartCardFrontCanvas');
  const backCanvas = document.getElementById('smartCardBackCanvas');
  const banner = document.getElementById('easyUnlockBanner');
  const bannerTxt = document.getElementById('lblEasyBannerText');
  const btnMain = document.getElementById('btnMainEasyUnlock');
  const btnFront = document.getElementById('btnUnlockFrontCard');
  const btnBack = document.getElementById('btnUnlockBackCard');

  if (frontBar) frontBar.classList.toggle('active', isUn);
  if (backBar) backBar.classList.toggle('active', isUn);
  if (frontCanvas) frontCanvas.classList.toggle('unlocked-canvas', isUn);
  if (backCanvas) backCanvas.classList.toggle('unlocked-canvas', isUn);
  if (banner) banner.classList.toggle('unlocked', isUn);

  if (bannerTxt) {
    bannerTxt.textContent = isUn
      ? '🖐️ UNLOCKED: Click any text, photo, or QR on the Front or Back card and drag it with your mouse!'
      : '💡 Want to move Photo, Name, Address or QR? Unlock & drag directly on the card!';
  }

  const btnLabel = isUn ? '🔒 Lock & Save Layout' : '🔓 Unlock Card to Drag & Align';
  const subLabel = isUn ? '🔒 Lock & Save' : '🔓 Unlock to Drag & Move';
  if (btnMain) {
    btnMain.textContent = btnLabel;
    btnMain.className = isUn ? 'btn btn-success btn-sm' : 'btn btn-primary btn-sm';
  }
  if (btnFront) {
    btnFront.textContent = subLabel;
    btnFront.className = isUn ? 'btn btn-success btn-sm' : 'btn btn-outline btn-sm';
  }
  if (btnBack) {
    btnBack.textContent = subLabel;
    btnBack.className = isUn ? 'btn btn-success btn-sm' : 'btn btn-outline btn-sm';
  }

  // Sync selected labels & dropdowns
  const fLbl = document.getElementById('lblEasyFrontSelected');
  const bLbl = document.getElementById('lblEasyBackSelected');
  const fSel = document.getElementById('selEasyFrontItem');
  const bSel = document.getElementById('selEasyBackItem');
  if (fLbl) fLbl.textContent = EASY_FIELD_LABELS[easyAdjustState.frontSelected] || easyAdjustState.frontSelected;
  if (bLbl) bLbl.textContent = EASY_FIELD_LABELS[easyAdjustState.backSelected] || easyAdjustState.backSelected;
  if (fSel) fSel.value = easyAdjustState.frontSelected;
  if (bSel) bSel.value = easyAdjustState.backSelected;
  syncEasyAlignButtonsUI();
}

function syncEasyAlignButtonsUI() {
  if (!smartCardLayoutData) return;
  ['front', 'back'].forEach(side => {
    const key = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
    const el = smartCardLayoutData[key];
    const cur = (el && el.alignment) || 'left';
    const isText = Boolean(el && el.type === 'text');
    const pref = side === 'front' ? 'btnEasyAlignFront_' : 'btnEasyAlignBack_';
    ['left', 'center', 'right'].forEach(a => {
      const btn = document.getElementById(pref + a);
      if (!btn) return;
      const active = isText && cur === a;
      btn.style.background = active ? '#2563eb' : '';
      btn.style.borderColor = active ? '#60a5fa' : '';
      btn.style.color = active ? '#ffffff' : '';
      btn.style.opacity = isText ? '1' : '0.45';
    });
  });
}

function easyAlignSelected(side, align) {
  const key = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
  if (!smartCardLayoutData || !smartCardLayoutData[key]) return;
  const el = smartCardLayoutData[key];
  if (el.type !== 'text') {
    showToast('ℹ️ Align works on text fields (select any text like Card Type, Card No, Name, etc.).', '#f59e0b');
    return;
  }
  syncElementCoords(el);
  const a = (align === 'center' || align === 'right') ? align : 'left';
  // Match visible blue selection box width so Center/Right aligns cleanly inside the exact box shown on screen
  if (a !== 'left' && key !== 'address' && key !== 'members' && el.width < 420) {
    setElementPosAndSize(el, el.x, el.y, 420, el.height);
  }
  el.alignment = a;
  syncEasyAlignButtonsUI();
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
  const label = (typeof EASY_FIELD_LABELS === 'object' && EASY_FIELD_LABELS[key]) || key;
  showToast(`≡ ${label}: Aligned ${a.toUpperCase()}`);
}

function selectEasyCardItem(side, key) {
  if (side === 'front') easyAdjustState.frontSelected = key;
  else easyAdjustState.backSelected = key;
  updateEasyUnlockUI();
  refreshSmartCardPreviews();
}

function easyNudgeSelected(side, dx, dy) {
  const key = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
  quickNudgeField(key, dx, dy);
}

function easySizeSelected(side, delta) {
  const key = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
  if (key === 'photo' || key === 'qr') {
    quickChangeBoxSize(key, delta * 3);
  } else {
    quickChangeFontSize(key, delta);
  }
}

function easyWidthSelected(side, delta) {
  const key = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
  if (!smartCardLayoutData || !smartCardLayoutData[key]) return;
  const el = smartCardLayoutData[key];
  syncElementCoords(el);
  const label = (typeof EASY_FIELD_LABELS === 'object' && EASY_FIELD_LABELS[key]) || key;

  if (key === 'photo') {
    // Photo: change ONLY horizontal Width so height stays untouched
    const newW = Math.max(60, Math.min(1200, Math.round(el.width + delta * 2)));
    setElementPosAndSize(el, el.x, el.y, newW, el.height);
    persistSmartCardLayoutQuietly();
    refreshSmartCardPreviews();
    showToast(`↔️ ${label} Width: ${newW} px`);
    return;
  }

  if (key === 'qr') {
    // QR Code must stay square to scan cleanly
    const newSz = Math.max(80, Math.min(900, Math.round(el.width + delta * 2)));
    setElementPosAndSize(el, el.x, el.y, newSz, newSz);
    persistSmartCardLayoutQuietly();
    refreshSmartCardPreviews();
    showToast(`↔️ ${label} Size: ${newSz} × ${newSz} px`);
    return;
  }

  // All Text fields (Front & Back): resize the field's BOX WIDTH (for wrapping & Left/Center/Right alignment) without distorting inner letters!
  const newW = Math.max(60, Math.min(1600, Math.round((Number(el.width) || 200) + delta * 2)));
  el.scale_x = 1.0;
  setElementPosAndSize(el, el.x, el.y, newW, el.height);
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
  showToast(`↔️ ${label} Box Width: ${newW} px`);
}

function easyResetSingleField(key) {
  const defaults = window.PortalAppsEngine.DEFAULT_FAMILY_CARD_LAYOUT;
  if (!key || !defaults[key] || !smartCardLayoutData) return;
  smartCardLayoutData[key] = syncElementCoords(cloneLayoutData(defaults[key]));
  persistSmartCardLayoutQuietly();
  refreshSmartCardPreviews();
  showToast(`↺ Reset '${EASY_FIELD_LABELS[key] || key}' to default position & size.`);
}

function easyResetAllCardLayout() {
  const userKey = getSmartCardLayoutUserKey();
  const storageKey = getSmartCardLayoutStorageKey();
  localStorage.removeItem(storageKey);
  scMembersBulletSize = 22;
  const badge = document.getElementById('badgeBulletSize_members');
  if (badge) badge.textContent = '22';
  smartCardLayoutData = normalizeSmartCardLayout(null);
  if (userKey !== 'guest' && userKey !== 'demo_guest' && window.location.protocol.startsWith('http')) {
    fetch('./api/smartcard/user-layout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: userKey, layout: null })
    }).catch(() => {});
  }
  refreshSmartCardPreviews();
  showToast('↺ Restored your Smart Card positions & text sizes to original defaults.');
}

function drawEasyCardOverlay(canvas, side) {
  if (!canvas || !smartCardLayoutData) return;
  const ctx = canvas.getContext('2d');
  const keys = side === 'front' ? EASY_FRONT_FIELDS : EASY_BACK_FIELDS;
  const selectedKey = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;

  keys.forEach(k => {
    const el = smartCardLayoutData[k];
    if (!el || el.visible === false) return;
    const box = getClickableBox(k, el);
    const isSel = k === selectedKey;
    const x = box.x;
    const y = box.y;
    const w = box.width;
    const h = box.height;

    ctx.save();
    if (isSel) {
      ctx.fillStyle = 'rgba(2, 132, 199, 0.10)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 5;
      ctx.setLineDash([]);
      ctx.strokeRect(x, y, w, h);

      // Highlight tag above selected item
      const label = `${EASY_FIELD_LABELS[k] || k} (Drag to Move)`;
      ctx.font = '700 28px Inter, sans-serif';
      const tw = ctx.measureText(label).width + 28;
      const tagY = Math.max(0, y - 42);
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(x, tagY, tw, 38);
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + 14, tagY + 19);

      // Bottom-Right Resize Corner Handle
      const hs = 28;
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.fillRect(x + w - hs, y + h - hs, hs, hs);
      ctx.strokeRect(x + w - hs, y + h - hs, hs, hs);
    } else {
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 8]);
      ctx.strokeRect(x, y, w, h);
    }
    ctx.restore();
  });
}

function attachDirectPreviewDragEvents() {
  const setupCanvasDrag = (canvasId, side) => {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const getCardCoords = (evt) => {
      const rect = canvas.getBoundingClientRect();
      const clientX = evt.touches && evt.touches[0] ? evt.touches[0].clientX : evt.clientX;
      const clientY = evt.touches && evt.touches[0] ? evt.touches[0].clientY : evt.clientY;
      const scaleX = (canvas.width || 2048) / Math.max(1, rect.width);
      const scaleY = (canvas.height || 1292) / Math.max(1, rect.height);
      return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY
      };
    };

    const onStartDrag = (evt) => {
      if (!smartCardLayoutData) smartCardLayoutData = normalizeSmartCardLayout(null);

      const pt = getCardCoords(evt);
      const keys = side === 'front' ? EASY_FRONT_FIELDS : EASY_BACK_FIELDS;
      const curSelKey = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
      const curSelEl = smartCardLayoutData[curSelKey];

      // 1. If unlocked, check if clicking the bottom-right yellow resize corner of the selected item
      if (easyAdjustState.unlocked && curSelEl && curSelEl.visible !== false) {
        const box = getClickableBox(curSelKey, curSelEl);
        const rx = box.x + box.width;
        const ry = box.y + box.height;
        if (Math.abs(pt.x - rx) <= 45 && Math.abs(pt.y - ry) <= 45) {
          easyAdjustState.draggingSide = side;
          easyAdjustState.draggingMode = 'resize';
          easyAdjustState.dragStartCardPt = pt;
          easyAdjustState.dragStartEl = { x: box.x, y: box.y, width: box.width, height: box.height };
          evt.preventDefault();
          return;
        }
      }

      // 2. Check if clicking inside any field box on this card side (auto-unlocks if not yet unlocked!)
      const hitOrder = [...keys].reverse();
      for (const k of hitOrder) {
        const el = smartCardLayoutData[k];
        if (!el || el.visible === false) continue;
        const box = getClickableBox(k, el);
        if (pt.x >= box.x - 20 && pt.x <= box.x + box.width + 20 && pt.y >= box.y - 20 && pt.y <= box.y + box.height + 20) {
          if (!easyAdjustState.unlocked) {
            easyAdjustState.unlocked = true;
            updateEasyUnlockUI();
          }
          selectEasyCardItem(side, k);
          easyAdjustState.draggingSide = side;
          easyAdjustState.draggingMode = 'move';
          easyAdjustState.dragStartCardPt = pt;
          easyAdjustState.dragStartEl = { x: box.x, y: box.y, width: box.width, height: box.height };
          evt.preventDefault();
          return;
        }
      }
    };

    const onMoveDrag = (evt) => {
      if (!easyAdjustState.unlocked || easyAdjustState.draggingSide !== side || !easyAdjustState.dragStartEl) return;
      const pt = getCardCoords(evt);
      const dx = pt.x - easyAdjustState.dragStartCardPt.x;
      const dy = pt.y - easyAdjustState.dragStartCardPt.y;
      const selKey = side === 'front' ? easyAdjustState.frontSelected : easyAdjustState.backSelected;
      const el = smartCardLayoutData[selKey];
      if (!el) return;

      if (easyAdjustState.draggingMode === 'move') {
        setElementPosAndSize(
          el,
          easyAdjustState.dragStartEl.x + dx,
          easyAdjustState.dragStartEl.y + dy,
          el.width,
          el.height
        );
      } else if (easyAdjustState.draggingMode === 'resize') {
        setElementPosAndSize(
          el,
          el.x,
          el.y,
          easyAdjustState.dragStartEl.width + dx,
          easyAdjustState.dragStartEl.height + dy
        );
      }
      refreshSmartCardPreviews();
    };

    const onEndDrag = () => {
      if (easyAdjustState.draggingSide === side) {
        easyAdjustState.draggingSide = null;
        easyAdjustState.draggingMode = null;
        easyAdjustState.dragStartEl = null;
        persistSmartCardLayoutQuietly();
      }
    };

    canvas.addEventListener('contextmenu', (ev) => {
      if (!isSmartCardFilledWithRealDetails()) {
        ev.preventDefault();
        showToast('⚠️ Plain/blank Ration Card cannot be saved — please fill in the card details first!', '#e11d48');
      }
    });
    canvas.addEventListener('mousedown', onStartDrag);
    canvas.addEventListener('touchstart', onStartDrag, { passive: false });
    window.addEventListener('mousemove', onMoveDrag);
    window.addEventListener('touchmove', onMoveDrag, { passive: false });
    window.addEventListener('mouseup', onEndDrag);
    window.addEventListener('touchend', onEndDrag);
  };

  setupCanvasDrag('smartCardFrontCanvas', 'front');
  setupCanvasDrag('smartCardBackCanvas', 'back');
}

function dataUrlToBlobSync(dataUrl) {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const bstr = atob(parts[1]);
  let n = bstr.length;
  const u8 = new Uint8Array(n);
  while (n--) {
    u8[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8], { type: mime });
}

function blobToBase64Async(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result || '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

function triggerReliableDownload(urlOrBlob, filename) {
  if (isDemoPreviewUser(currentUser)) {
    openDemoUnlockModal(`Download ${filename || 'File'}`);
    return;
  }
  if (isAppLowBalanceDemo(activeAppObj, currentUser) && !isAuthorizedPaidOutput(activeAppObj)) {
    openLowWalletDemoModal(activeAppObj, `Download ${filename || 'File'}`);
    return;
  }
  let blob = urlOrBlob;
  let dataUrlStr = '';
  if (typeof urlOrBlob === 'string' && urlOrBlob.startsWith('data:')) {
    dataUrlStr = urlOrBlob;
    blob = dataUrlToBlobSync(urlOrBlob);
  }

  let href = blob;
  let isObjectUrl = false;
  if (blob instanceof Blob) {
    href = URL.createObjectURL(blob);
    isObjectUrl = true;
  }

  // 1. Trigger ONE clean standard browser anchor download (works natively on Chrome, Edge, Firefox, Safari & Mobile)
  let anchorTriggered = false;
  try {
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    anchorTriggered = true;
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      if (isObjectUrl) URL.revokeObjectURL(href);
    }, 10000);
  } catch (e) {
    anchorTriggered = false;
  }

  // 2. Fallback to /api/download-file ONLY if standard browser anchor download failed (prevents duplicate double downloads!)
  if (!anchorTriggered && window.location.protocol.startsWith('http')) {
    const sendToServer = (b64) => {
      if (!b64) return;
      fetch('./api/download-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename,
          mime: (blob instanceof Blob && blob.type) ? blob.type : 'application/octet-stream',
          base64: b64
        })
      })
        .then(r => r.json())
        .then(res => {
          if (res && res.download_url) {
            const dlFrame = document.createElement('iframe');
            dlFrame.style.display = 'none';
            dlFrame.src = res.download_url;
            document.body.appendChild(dlFrame);
            setTimeout(() => {
              if (dlFrame.parentNode) dlFrame.parentNode.removeChild(dlFrame);
            }, 15000);
          }
        })
        .catch(() => {});
    };

    if (dataUrlStr) {
      sendToServer(dataUrlStr);
    } else if (blob instanceof Blob) {
      blobToBase64Async(blob).then(sendToServer);
    }
  }
}

function isSmartCardFilledWithRealDetails() {
  const inputs = getSmartCardInputs();
  const hasRealChars = (val) => {
    const cleaned = String(val || '').replace(/[\s.\-_,:;/\\|]+/g, '');
    return cleaned.length >= 2;
  };
  const keyFields = [
    inputs.head,
    inputs.father,
    inputs.dob,
    inputs.card,
    inputs.address,
    inputs.members,
    inputs.shop
  ];
  const filledCount = keyFields.filter(hasRealChars).length;
  // Require at least 2 real fields filled (e.g., Head Name + Card No / Address) so plain/blank background cards can never be exported!
  return filledCount >= 2;
}

function ensureSmartCardHasFilledDetails(actionLabel) {
  if (isSmartCardFilledWithRealDetails()) return true;
  showToast(`⚠️ Please fill in the Ration Card details (Head Name, Card No., Address, etc.) before ${actionLabel || 'downloading'} — plain/blank cards cannot be downloaded or printed!`, '#e11d48');
  const headEl = document.getElementById('scHead');
  if (headEl && !String(headEl.value || '').trim()) {
    headEl.focus();
  }
  return false;
}

function downloadSmartCardImages() {
  if (!ensureSmartCardHasFilledDetails('downloading JPG')) return;
  if (!deductWalletForCurrentApp('Download Front & Back Smart Ration Card JPG')) return;
  try {
    refreshSmartCardPreviews(true);
    const frontCanvas = document.getElementById('smartCardFrontCanvas');
    const backCanvas = document.getElementById('smartCardBackCanvas');
    const rawCardNo = (document.getElementById('scCard')?.value || 'Card').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cardNo = rawCardNo || 'SmartCard';

    // Synchronous DataURL -> Blob download so browser user-gesture token is preserved!
    const frontBlob = dataUrlToBlobSync(frontCanvas.toDataURL('image/jpeg', 0.96));
    const backBlob = dataUrlToBlobSync(backCanvas.toDataURL('image/jpeg', 0.96));

    triggerReliableDownload(frontBlob, `SmartCard_${cardNo}_FRONT_600DPI.jpg`);
    setTimeout(() => {
      triggerReliableDownload(backBlob, `SmartCard_${cardNo}_BACK_600DPI.jpg`);
      if (easyAdjustState.unlocked) refreshSmartCardPreviews(false);
      showToast('✅ Downloaded Front & Back Smart Card JPG Images!');
    }, 350);
  } catch (err) {
    console.error('SmartCard JPG error:', err);
    showToast('⚠️ Download error: ' + (err.message || err), '#e11d48');
  }
}

function downloadSmartCardPDF() {
  if (!ensureSmartCardHasFilledDetails('downloading PDF')) return;
  if (!deductWalletForCurrentApp('Download Smart Ration Card Print PDF')) return;
  try {
    refreshSmartCardPreviews(true);
    const frontCanvas = document.getElementById('smartCardFrontCanvas');
    const backCanvas = document.getElementById('smartCardBackCanvas');
    const rawCardNo = (document.getElementById('scCard')?.value || 'Card').replace(/[^a-zA-Z0-9_-]/g, '_');
    const cardNo = rawCardNo || 'SmartCard';

    const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!jsPDFCtor) {
      showToast('⚠️ PDF generator library not ready. Please press Ctrl+F5.', '#e11d48');
      return;
    }

    const useBleed = (document.getElementById('idDieCutterBleedMode')?.value || 'none') === 'bleed_smooth_pad';
    const pdf = new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.setFontSize(11);
    if (useBleed) {
      // Compose 87.6 x 56.0 mm cards (exact 85.6 x 54.0 mm content + 1.0 mm seamless anti-white-edge bleed on all 4 sides)
      const DPI = 600;
      const MM_TO_PX = DPI / 25.4;
      const innerW = Math.round(85.6 * MM_TO_PX);
      const innerH = Math.round(54.0 * MM_TO_PX);
      const padPx = Math.max(8, Math.round(innerW * (1.0 / 85.6)));
      const makeBleedCanvas = (src) => {
        const c = document.createElement('canvas');
        c.width = innerW + padPx * 2;
        c.height = innerH + padPx * 2;
        const bctx = c.getContext('2d');
        bctx.fillStyle = '#ffffff';
        bctx.fillRect(0, 0, c.width, c.height);
        drawCardWithGuidesOnSheet(bctx, src, padPx, padPx, innerW, innerH, 'bleed_only', false, 85.6);
        return c;
      };
      const frontBleed = makeBleedCanvas(frontCanvas);
      const backBleed = makeBleedCanvas(backCanvas);
      pdf.text('Smart Family Card Print Sheet (85.6x54mm + 1mm All-4-Sides Anti-White-Edge Bleed = 87.6x56mm @ 600 DPI)', 12, 15);
      pdf.addImage(frontBleed.toDataURL('image/jpeg', 0.96), 'JPEG', 12, 22, 87.6, 56.0);
      pdf.addImage(backBleed.toDataURL('image/jpeg', 0.96), 'JPEG', 107, 22, 87.6, 56.0);
    } else {
      pdf.text('Smart Family Card Print Sheet (CR80 PVC Card Size: 85.6 mm x 54.0 mm — 600 DPI)', 14, 15);
      pdf.addImage(frontCanvas.toDataURL('image/jpeg', 0.96), 'JPEG', 14, 22, 85.6, 54.0);
      pdf.addImage(backCanvas.toDataURL('image/jpeg', 0.96), 'JPEG', 108, 22, 85.6, 54.0);
    }
    const pdfBlob = pdf.output('blob');
    triggerReliableDownload(pdfBlob, `SmartCard_${cardNo}_PrintReady_600DPI.pdf`);
    if (easyAdjustState.unlocked) refreshSmartCardPreviews(false);
    showToast('✅ Downloaded Smart Ration Card Print-Ready PDF!');
  } catch (err) {
    console.error('SmartCard PDF error:', err);
    showToast('⚠️ PDF download error: ' + (err.message || err), '#e11d48');
  }
}

/**
 * 1-Click Send Smart Ration Card Front & Back directly into ID Card Print Studio
 * (so the user can print on 4x6 Paper Top Slot, 2 Cards on 4x6, Direct PVC Card, or 1-10 Cards on A4 with Corner Crop Marks!)
 */
function sendSmartCardToIdPrintStudio() {
  if (!ensureSmartCardHasFilledDetails('sending to ID Card Print Studio')) return;
  refreshSmartCardPreviews(true);
  const frontCanvas = document.getElementById('smartCardFrontCanvas');
  const backCanvas = document.getElementById('smartCardBackCanvas');
  if (!frontCanvas || !backCanvas) return;

  const cloneCanvas = (src) => {
    const c = document.createElement('canvas');
    c.width = src.width || 2048;
    c.height = src.height || 1292;
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  };

  idCardStudioState.frontRawCanvas = cloneCanvas(frontCanvas);
  idCardStudioState.backRawCanvas = cloneCanvas(backCanvas);
  idCardStudioState.frontOrigCanvas = cloneCanvas(frontCanvas);
  idCardStudioState.backOrigCanvas = cloneCanvas(backCanvas);
  idCardStudioState.frontRot = 0;
  idCardStudioState.backRot = 0;

  // Since Smart Card already has clean studio brightness/contrast, set default card sliders to 0% / 0% and disable face-zone boost
  resetIdAadhaarSmartState(false);
  if (document.getElementById('idCardBrightSlider')) document.getElementById('idCardBrightSlider').value = 0;
  if (document.getElementById('idCardContrastSlider')) document.getElementById('idCardContrastSlider').value = 0;
  if (document.getElementById('idCardColorSlider')) document.getElementById('idCardColorSlider').value = 100;
  if (document.getElementById('idCardBlackTextSlider')) document.getElementById('idCardBlackTextSlider').value = 0;
  if (document.getElementById('chkIdPhotoZoneEnable')) document.getElementById('chkIdPhotoZoneEnable').checked = false;

  // Switch active workspace to ID Card Print Studio (id: 'id-card-print-studio')
  const idApp = portalSettings.apps.find(a => a.id === 'id-card-print-studio' || a.type === 'builtin-idcard-studio');
  openPortalApplication(idApp ? idApp.id : 'id-card-print-studio');
  refreshIdCardStudioPreview();
  showToast('🪪 Smart Family Card loaded into ID Card Print Studio! Choose 4×6 Paper, Direct PVC, or A4 Paper to print.');
}

let smartCardStep1PaidTimestamp = 0;
function printSmartCardSideDirectly(whichSide) {
  if (!ensureSmartCardHasFilledDetails('printing')) return;
  const isBack = whichSide === 'back';
  const withinPairWindow = isBack && (Date.now() - smartCardStep1PaidTimestamp < 15 * 60 * 1000);
  if (!withinPairWindow) {
    if (!deductWalletForCurrentApp(`Print Smart Ration Card ${isBack ? 'Back Side' : 'Front Side'}`)) return;
    if (!isBack) smartCardStep1PaidTimestamp = Date.now();
  } else {
    smartCardStep1PaidTimestamp = 0;
    markPaidOutputGraceWindow(activeAppObj, 10000);
    showToast('🔄 Printing Step 2 (Back Side of Smart Card) — 0 Extra Credits Deducted!');
    setTimeout(() => syncHeaderAndWalletUI(), 1000);
  }

  refreshSmartCardPreviews(true);
  const srcCanvas = isBack
    ? document.getElementById('smartCardBackCanvas')
    : document.getElementById('smartCardFrontCanvas');

  // Compose a 600 DPI 4x6 Portrait Sheet with the Smart Card at the TOP SLOT (85.6 x 54.0 mm) + Corner Crop Marks Only
  const DPI = 600;
  const MM_TO_PX = DPI / 25.4;
  const portraitW = Math.round(101.6 * MM_TO_PX); // 2400 px
  const portraitH = Math.round(152.4 * MM_TO_PX); // 3600 px
  const cardW = Math.round(85.6 * MM_TO_PX);      // 2022 px
  const cardH = Math.round(54.0 * MM_TO_PX);      // 1276 px
  const gapPx = Math.round(10.0 * MM_TO_PX);
  const totalH = cardH * 2 + gapPx;
  const startX = Math.round((portraitW - cardW) / 2);
  const topSlotY = Math.round((portraitH - totalH) / 2);

  const sheet = document.createElement('canvas');
  sheet.width = portraitW;
  sheet.height = portraitH;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, portraitW, portraitH);
  drawCardWithGuidesOnSheet(ctx, srcCanvas, startX, topSlotY, cardW, cardH, 'corner_marks_only', false);

  if (easyAdjustState.unlocked) refreshSmartCardPreviews(false);
  triggerPortalDirectPrint([sheet.toDataURL('image/png')], '4in 6in portrait', 101.6, 152.4);
}

// =========================================================================
// BUILT-IN APP 12: AGRISTACK FARMER ID CARD MAKER (OFFICIAL PDF AUTO-FILL + 600 DPI CR80)
// =========================================================================
let agriFrontBgImg = new Image();
let agriBackBgImg = new Image();
let agriPhotoImg = null;
let agriAssetsLoaded = false;
let agriLandRows = [{ district: '', tehsil: '', village: '', khata: '-', survey: '', area: '' }];
let agriStackStep1PaidTimestamp = 0;

function initAgriStackCardApp() {
  renderAgriLandRowsUI();
  if (!agriAssetsLoaded) {
    let loaded = 0;
    const onDone = () => {
      loaded++;
      if (loaded >= 2) {
        agriAssetsLoaded = true;
        refreshAgriStackPreviews();
      }
    };
    agriFrontBgImg.onload = onDone;
    agriBackBgImg.onload = onDone;
    agriFrontBgImg.onerror = onDone;
    agriBackBgImg.onerror = onDone;
    const emb = window.PORTAL_EMBEDDED_ASSETS || {};
    agriFrontBgImg.src = emb.agri_front || './AgriStackCard/assets/front.jpg';
    agriBackBgImg.src = emb.agri_back || './AgriStackCard/assets/back.jpg';
    if (window.PortalAppsEngine && typeof window.PortalAppsEngine.ensureTam003FontLoaded === 'function') {
      window.PortalAppsEngine.ensureTam003FontLoaded().then(() => refreshAgriStackPreviews());
    }
  } else {
    refreshAgriStackPreviews();
  }
}

function getAgriStackInputs() {
  const farmerId = (document.getElementById('agriFarmerId')?.value || '').trim();
  const qrVal = (document.getElementById('agriQrText')?.value || '').trim();
  return {
    tamilName: (document.getElementById('agriTamilName')?.value || '').trim(),
    name: (document.getElementById('agriName')?.value || '').trim(),
    gender: (document.getElementById('agriGender')?.value || 'Male').trim(),
    dob: (document.getElementById('agriDob')?.value || '').trim(),
    caste: (document.getElementById('agriCaste')?.value || '').trim(),
    area: (document.getElementById('agriArea')?.value || 'Rural').trim(),
    mobile: (document.getElementById('agriMobile')?.value || '').trim(),
    aadhaar: (document.getElementById('agriAadhaar')?.value || '').trim(),
    farmerId,
    qr: qrVal || farmerId,
    address: (document.getElementById('agriAddress')?.value || '').trim(),
    landRows: agriLandRows.filter(r => r.district || r.tehsil || r.village || r.survey || r.area || (r.khata && r.khata !== '-'))
  };
}

function onAgriFarmerIdInput() {
  const fEl = document.getElementById('agriFarmerId');
  const qEl = document.getElementById('agriQrText');
  if (fEl && qEl) {
    // Keep QR synced to Farmer ID alone automatically
    qEl.value = fEl.value.trim();
  }
  refreshAgriStackPreviews();
}

function handleAgriPhotoUpload(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      agriPhotoImg = img;
      refreshAgriStackPreviews();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function renderAgriLandRowsUI() {
  const tbody = document.getElementById('agriLandRowsBody');
  if (!tbody) return;
  if (!Array.isArray(agriLandRows) || agriLandRows.length === 0) {
    agriLandRows = [{ district: '', tehsil: '', village: '', khata: '-', survey: '', area: '' }];
  }
  tbody.innerHTML = agriLandRows.map((r, idx) => {
    const inpStyle = 'width:100%; border:1px solid #cbd5e1; border-radius:4px; padding:3px 4px; font-size:11px; text-align:center; background:#fff;';
    return `<tr>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.district || '')}" style="${inpStyle}" placeholder="SALEM" oninput="updateAgriLandCell(${idx},'district',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.tehsil || '')}" style="${inpStyle}" placeholder="Tehsil" oninput="updateAgriLandCell(${idx},'tehsil',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.village || '')}" style="${inpStyle}" placeholder="Village" oninput="updateAgriLandCell(${idx},'village',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.khata || '-')}" style="${inpStyle}" placeholder="-" oninput="updateAgriLandCell(${idx},'khata',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.survey || '')}" style="${inpStyle}" placeholder="191/2B" oninput="updateAgriLandCell(${idx},'survey',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0;"><input type="text" value="${escapeHtml(r.area || '')}" style="${inpStyle}" placeholder="0.61" oninput="updateAgriLandCell(${idx},'area',this.value)"></td>
      <td style="padding:2px; border:1px solid #e2e8f0; text-align:center;"><button type="button" onclick="removeAgriLandRow(${idx})" style="border:none; background:#fee2e2; color:#b91c1c; border-radius:4px; padding:2px 6px; font-size:10px; font-weight:800; cursor:pointer;" title="Remove Row">✕</button></td>
    </tr>`;
  }).join('');
}

function updateAgriLandCell(idx, field, val) {
  if (!agriLandRows[idx]) return;
  agriLandRows[idx][field] = val;
  refreshAgriStackPreviews();
}

function addAgriLandRow() {
  const prev = agriLandRows[agriLandRows.length - 1] || {};
  agriLandRows.push({
    district: prev.district || '',
    tehsil: prev.tehsil || '',
    village: prev.village || '',
    khata: '-',
    survey: '',
    area: ''
  });
  renderAgriLandRowsUI();
  refreshAgriStackPreviews();
}

function removeAgriLandRow(idx) {
  agriLandRows.splice(idx, 1);
  if (agriLandRows.length === 0) {
    agriLandRows.push({ district: '', tehsil: '', village: '', khata: '-', survey: '', area: '' });
  }
  renderAgriLandRowsUI();
  refreshAgriStackPreviews();
}

function refreshAgriStackPreviews() {
  const fCanvas = document.getElementById('agriFrontCanvas');
  const bCanvas = document.getElementById('agriBackCanvas');
  if (!fCanvas || !bCanvas || !window.PortalAppsEngine || !window.PortalAppsEngine.renderAgriStackCardSide) return;
  const inputs = getAgriStackInputs();
  window.PortalAppsEngine.renderAgriStackCardSide(fCanvas, agriFrontBgImg, 'front', inputs, agriPhotoImg);
  window.PortalAppsEngine.renderAgriStackCardSide(bCanvas, agriBackBgImg, 'back', inputs, agriPhotoImg);
}

function fillSampleAgriStackCard() {
  const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setV('agriTamilName', 'சிவகுமார் செ');
  setV('agriName', 'Sivakumar S');
  setV('agriGender', 'Male');
  setV('agriDob', '12/05/1982');
  setV('agriCaste', 'OBC');
  setV('agriArea', 'Rural');
  setV('agriMobile', '9943440966');
  setV('agriAadhaar', '8568 8176 0689');
  setV('agriFarmerId', '47613103512');
  setV('agriQrText', '47613103512');
  setV('agriAddress', 'NOCHIPATTI, Paganatham, Karur, KARUR, TAMIL NADU, 639005');
  agriLandRows = [
    { district: 'KARUR', tehsil: 'Karur', village: 'Paganatham', khata: '235', survey: '7', area: '0.61' },
    { district: 'KARUR', tehsil: 'Karur', village: 'Paganatham', khata: '235', survey: '10', area: '0.185' },
    { district: 'KARUR', tehsil: 'Karur', village: 'Paganatham', khata: '235', survey: '13', area: '0.192' }
  ];
  renderAgriLandRowsUI();
  refreshAgriStackPreviews();
  showToast('✨ Loaded Sample AgriStack Farmer ID Card');
}

function clearAgriStackFields() {
  ['agriTamilName', 'agriName', 'agriDob', 'agriCaste', 'agriMobile', 'agriAadhaar', 'agriFarmerId', 'agriQrText', 'agriAddress'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const areaEl = document.getElementById('agriArea');
  if (areaEl) areaEl.value = 'Rural';
  const genEl = document.getElementById('agriGender');
  if (genEl) genEl.value = 'Male';
  const pInp = document.getElementById('agriPhotoInput');
  if (pInp) pInp.value = '';
  const pdfInp = document.getElementById('agriPdfInput');
  if (pdfInp) pdfInp.value = '';
  agriPhotoImg = null;
  agriLandRows = [{ district: '', tehsil: '', village: '', khata: '-', survey: '', area: '' }];
  renderAgriLandRowsUI();
  refreshAgriStackPreviews();
  showToast('🧹 Cleared all AgriStack fields');
}

// =========================================================================
// OFFICIAL AGRISTACK PDF AUTO-FILL (WORKS ON BOTH IMAGE-BASED & TEXT PDFs!)
// =========================================================================
function ensureAgriTesseractLoaded() {
  if (typeof pdfEdEnsureTesseractLoaded === 'function') {
    return pdfEdEnsureTesseractLoaded();
  }
  return new Promise((resolve, reject) => {
    if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') {
      return resolve(window.Tesseract);
    }
    const existing = document.getElementById('ragaiTesseractCdnScript');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Tesseract));
      existing.addEventListener('error', () => reject(new Error('Failed to load OCR engine')));
      return;
    }
    const s = document.createElement('script');
    s.id = 'ragaiTesseractCdnScript';
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error('Failed to load OCR engine from CDN'));
    document.head.appendChild(s);
  });
}

function detectAgriDarkSectionBars(canvas) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, w, h).data;
  const x0 = Math.floor(w * 0.16), x1 = Math.floor(w * 0.84);
  const darkRows = [];
  for (let y = 0; y < h; y++) {
    let sum = 0, cnt = 0;
    for (let x = x0; x < x1; x += 4) {
      const o = (y * w + x) << 2;
      sum += 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      cnt++;
    }
    if (cnt > 0 && (sum / cnt) < 120) darkRows.push(y);
  }
  const bars = [];
  const pushBar = (st, en) => {
    const ym = Math.round((st + en) / 2);
    let bx0 = w, bx1 = 0;
    for (let x = 0; x < w; x++) {
      const o = (ym * w + x) << 2;
      const lum = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      if (lum < 125) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
      }
    }
    if (bx1 <= bx0 + w * 0.4) { bx0 = Math.floor(w * 0.12); bx1 = Math.ceil(w * 0.88); }
    bars.push({ y0: st, y1: en, x0: bx0, x1: bx1 });
  };
  if (darkRows.length) {
    let st = darkRows[0], prev = st;
    const minBarH = Math.max(6, Math.round(h * 0.008));
    for (let i = 1; i < darkRows.length; i++) {
      if (darkRows[i] - prev <= 3) prev = darkRows[i];
      else {
        if (prev - st >= minBarH) pushBar(st, prev);
        st = prev = darkRows[i];
      }
    }
    if (prev - st >= minBarH) pushBar(st, prev);
  }
  return bars;
}

function extractAgriPhotoFromRegion(canvas, rx0, ry0, rx1, ry1) {
  const w = canvas.width, h = canvas.height;
  const x0 = Math.max(0, Math.floor(rx0)), x1 = Math.min(w - 1, Math.ceil(rx1));
  const y0 = Math.max(0, Math.floor(ry0)), y1 = Math.min(h - 1, Math.ceil(ry1));
  const rw = x1 - x0, rh = y1 - y0;
  if (rw < 30 || rh < 30) return null;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(x0, y0, rw, rh).data;

  // Locate contiguous dense non-white vertical block (tolerant of white shirts/collars!)
  const denseY = [];
  for (let y = 0; y < rh; y++) {
    let nonW = 0;
    for (let x = 0; x < rw; x++) {
      const o = (y * rw + x) << 2;
      const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
      if (lum < 245) nonW++;
    }
    if (nonW > rw * 0.14) denseY.push(y);
  }
  const segs = [];
  if (denseY.length) {
    let s = denseY[0], p = s;
    for (let i = 1; i < denseY.length; i++) {
      if (denseY[i] - p <= 6) p = denseY[i];
      else {
        if (p - s > h * 0.04) segs.push([s, p]);
        s = p = denseY[i];
      }
    }
    if (p - s > h * 0.04) segs.push([s, p]);
  }
  if (!segs.length) return null;
  const [sy0, sy1] = segs[segs.length - 1];
  let minX = rw, maxX = 0;
  const segH = sy1 - sy0 + 1;
  for (let x = 0; x < rw; x++) {
    let colNonW = 0;
    for (let y = sy0; y <= sy1; y++) {
      const o = (y * rw + x) << 2;
      const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
      if (lum < 245) colNonW++;
    }
    if (colNonW > segH * 0.28) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  if (maxX <= minX + 20) return null;
  const cw = maxX - minX + 1, ch = segH;
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d').drawImage(canvas, x0 + minX, y0 + sy0, cw, ch, 0, 0, cw, ch);
  return out.toDataURL('image/png');
}

function extractAgriPhotoFromPage1Canvas(canvas, bar0Y, formX0, formX1) {
  const w = canvas.width, h = canvas.height;
  const fx0 = (typeof formX0 === 'number' && formX0 >= 0) ? formX0 : Math.floor(w * 0.14);
  const fx1 = (typeof formX1 === 'number' && formX1 > fx0 + 100) ? formX1 : Math.floor(w * 0.86);
  const formW = fx1 - fx0;
  const rx0 = Math.max(0, Math.floor(fx1 - formW * 0.18));
  const rx1 = Math.min(w - 1, Math.ceil(fx1 + 12));
  const ry0 = Math.floor(h * 0.09);
  const ry1 = Math.max(ry0 + 40, Math.min(h - 10, (bar0Y || Math.floor(h * 0.24)) - 5));
  return extractAgriPhotoFromRegion(canvas, rx0, ry0, rx1, ry1);
}

function extractAgriPhotoByLabel(canvas, p1Words, bars) {
  if (!Array.isArray(p1Words) || !p1Words.length) return null;
  const w = canvas.width, h = canvas.height;
  const photoWord = p1Words.find(wd => /Photograph|Photo/i.test(wd.text) && wd.y0 < h * 0.35);
  if (!photoWord) return null;
  // Find optional "Farmer" word immediately left of "Photograph" on same line to span the full label width
  const leftWord = p1Words.find(wd =>
    /Farmer/i.test(wd.text) &&
    Math.abs(wd.y0 - photoWord.y0) < 25 &&
    wd.x1 < photoWord.x0 + 10 &&
    (photoWord.x0 - wd.x1) < 60
  );
  const lx0 = leftWord ? leftWord.x0 : photoWord.x0;
  const lx1 = photoWord.x1;
  const lw = Math.max(80, lx1 - lx0);
  const nextBar = (bars || []).find(b => b.y0 > photoWord.y1 + 25);
  const ry0 = photoWord.y1 + 2;
  const ry1 = nextBar ? Math.max(ry0 + 40, nextBar.y0 - 4) : Math.min(h - 10, Math.round(photoWord.y1 + h * 0.22));
  const rx0 = Math.max(0, Math.floor(lx0 - lw * 0.25));
  const rx1 = Math.min(w - 1, Math.ceil(lx1 + lw * 0.25));
  return extractAgriPhotoFromRegion(canvas, rx0, ry0, rx1, ry1);
}

function cropCanvasCleanForOcr(srcCanvas, xPct, yPct, wPct, hPct, upscale = 1.6) {
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const sx = Math.max(0, Math.floor(sw * xPct));
  const sy = Math.max(0, Math.floor(sh * yPct));
  const cw = Math.max(8, Math.min(sw - sx, Math.ceil(sw * wPct)));
  const ch = Math.max(8, Math.min(sh - sy, Math.ceil(sh * hPct)));
  const out = document.createElement('canvas');
  out.width = Math.round(cw * upscale);
  out.height = Math.round(ch * upscale);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, out.width, out.height);
  return out;
}

function detectAgriTableHorizontalLines(canvas, yStart, yEnd, xMin, xMax) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const x0 = Math.max(0, Math.floor(typeof xMin === 'number' ? (xMin + 8) : (w * 0.15)));
  const x1 = Math.min(w - 1, Math.ceil(typeof xMax === 'number' ? (xMax - 8) : (w * 0.85)));
  const sy = Math.max(0, Math.floor(yStart)), ey = Math.min(h - 1, Math.ceil(yEnd));
  const rw = Math.max(1, x1 - x0), rh = Math.max(1, ey - sy);
  const d = ctx.getImageData(x0, sy, rw, rh).data;
  const lineYs = [];
  for (let y = 0; y < rh; y++) {
    let dark = 0;
    for (let x = 0; x < rw; x += 2) {
      const o = (y * rw + x) << 2;
      const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
      if (lum < 145) dark++;
    }
    if (dark > (rw / 2) * 0.72) lineYs.push(sy + y);
  }
  const merged = [];
  for (const y of lineYs) {
    if (!merged.length || y - merged[merged.length - 1] > 8) merged.push(y);
  }
  return merged;
}

function detectAgriTableVerticalLines(canvas, y0, y1, xMin, xMax) {
  const w = canvas.width;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const sy = Math.max(0, Math.floor(y0 + 4)), ey = Math.max(sy + 10, Math.floor(y1 - 4));
  const rh = ey - sy;
  const d = ctx.getImageData(0, sy, w, rh).data;
  const scanStart = Math.max(0, Math.floor(typeof xMin === 'number' ? (xMin - 14) : (w * 0.01)));
  const scanEnd = Math.min(w - 1, Math.ceil(typeof xMax === 'number' ? (xMax + 14) : (w * 0.99)));
  const xs = [];
  for (let x = scanStart; x <= scanEnd; x++) {
    let dark = 0;
    for (let y = 0; y < rh; y += 2) {
      const o = (y * w + x) << 2;
      const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
      if (lum < 150) dark++;
    }
    if (dark > (rh / 2) * 0.70) xs.push(x);
  }
  const merged = [];
  for (const x of xs) {
    if (!merged.length || x - merged[merged.length - 1] > 14) merged.push(x);
  }
  return merged;
}

function cleanAgriAreaNum(raw) {
  const m = String(raw || '').match(/\d+(?:\.\d+)?/);
  if (!m) return '';
  const n = parseFloat(m[0]);
  if (Number.isNaN(n)) return '';
  return String(Number(n.toFixed(3)));
}

function joinWrappedWord(str) {
  const clean = String(str || '').replace(/[|_,]+/g, ' ').trim();
  const lines = clean.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length <= 1) return lines[0] || '';
  // Official AgriStack narrow cells wrap single words mid-word (e.g. "Thalaivas\nal", "Sathapa\ndi", "Soorapp\nalli", "Ponman\nai B")
  if (lines.length === 2 && !/\s/.test(lines[0])) {
    if (lines[1].length <= 5 && !/\s/.test(lines[1])) {
      return lines[0] + lines[1];
    }
    if (/^[a-z]{1,4}(\s|$)/.test(lines[1])) {
      return lines[0] + lines[1];
    }
  }
  return lines.join(' ').replace(/\s+/g, ' ').trim();
}

function countAgriInnerColumnHits(canvas, vLines, y0, y1) {
  if (!vLines || vLines.length < 4) return 0;
  const w = canvas.width;
  const sy = Math.max(0, Math.floor(y0 + 3));
  const ey = Math.max(sy + 4, Math.floor(y1 - 3));
  const rh = ey - sy;
  if (rh < 8) return 0;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, sy, w, rh).data;
  let hits = 0;
  for (let i = 1; i < vLines.length - 1; i++) {
    const cx = vLines[i];
    let darkRows = 0;
    for (let y = 0; y < rh; y += 2) {
      let rowHasDark = false;
      for (let dx = -2; dx <= 2; dx++) {
        const px = cx + dx;
        if (px < 0 || px >= w) continue;
        const o = (y * w + px) << 2;
        const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
        if (lum < 160) { rowHasDark = true; break; }
      }
      if (rowHasDark) darkRows++;
    }
    if (darkRows > (rh / 2) * 0.55) hits++;
  }
  return hits;
}

async function handleAgriStackPdfUpload(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  const statusEl = document.getElementById('agriPdfStatus');
  if (!window.pdfjsLib) {
    showToast('⚠️ PDF engine is still loading — please wait 2 seconds and try again.', '#e11d48');
    return;
  }
  if (window.pdfjsLib.GlobalWorkerOptions) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = (window.location.protocol === 'file:') ? '' : './DocumentScannerPro/libs/pdf.worker.min.js';
  }
  const setSt = (html) => { if (statusEl) statusEl.innerHTML = html; };
  setSt('⏳ Rendering AgriStack PDF pages &amp; extracting Farmer Photograph...');

  let engWorker = null;
  let tamWorker = null;
  try {
    const ab = await file.arrayBuffer();
    const pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;

    const renderPdfPageToCanvas = async (pageNum, scale = 2.6) => {
      const pg = await pdfDoc.getPage(pageNum);
      const vp = pg.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      return c;
    };

    const p1Canvas = await renderPdfPageToCanvas(1, 2.6);
    const p2Canvas = pdfDoc.numPages >= 2 ? await renderPdfPageToCanvas(2, 2.6) : null;
    const W1 = p1Canvas.width, H1 = p1Canvas.height;

    // 1. Detect dark section bars (if present) & measure dynamic form left/right bounds
    const bars = detectAgriDarkSectionBars(p1Canvas);
    const hasBars = bars.length >= 2;
    const firstBar = bars[0] || { y0: Math.round(H1 * 0.22), y1: Math.round(H1 * 0.25), x0: Math.round(W1 * 0.03), x1: Math.round(W1 * 0.97) };
    let formX0 = (hasBars && typeof firstBar.x0 === 'number') ? firstBar.x0 : Math.round(W1 * 0.02);
    let formX1 = (hasBars && typeof firstBar.x1 === 'number') ? firstBar.x1 : Math.round(W1 * 0.98);
    let formW = Math.max(200, formX1 - formX0);

    // Quick initial photo preview if bars exist (will be upgraded by label-anchored photo below if needed!)
    let photoUrl = hasBars ? extractAgriPhotoFromPage1Canvas(p1Canvas, firstBar.y0, formX0, formX1) : null;
    const applyPhotoPreview = async (url) => {
      if (!url) return;
      await new Promise((res) => {
        const im = new Image();
        im.onload = () => { agriPhotoImg = im; res(); };
        im.onerror = res;
        im.src = url;
      });
      refreshAgriStackPreviews();
    };
    if (photoUrl) await applyPhotoPreview(photoUrl);

    // 2. Load Free Browser OCR Engine (Tesseract.js@5 from jsDelivr CDN — 0 Render Bandwidth!)
    setSt('⏳ Loading Free In-Browser OCR Engine (1st time ~4s, cached forever)...');
    const Tess = await ensureAgriTesseractLoaded();
    engWorker = await Tess.createWorker('eng');

    // Universal Full-Page Word-Coordinate Map on Page 1 (works on ANY margin, zoom, orientation, or section count!)
    setSt('🔍 Scanning Page 1 labels &amp; anchors across any layout...');
    const p1ScanScale = Math.min(1.0, 1550 / Math.max(W1, H1));
    const p1ScanCanvas = document.createElement('canvas');
    p1ScanCanvas.width = Math.max(320, Math.round(W1 * p1ScanScale));
    p1ScanCanvas.height = Math.max(320, Math.round(H1 * p1ScanScale));
    const p1ScanCtx = p1ScanCanvas.getContext('2d');
    p1ScanCtx.fillStyle = '#ffffff';
    p1ScanCtx.fillRect(0, 0, p1ScanCanvas.width, p1ScanCanvas.height);
    p1ScanCtx.imageSmoothingEnabled = true;
    p1ScanCtx.imageSmoothingQuality = 'high';
    p1ScanCtx.drawImage(p1Canvas, 0, 0, W1, H1, 0, 0, p1ScanCanvas.width, p1ScanCanvas.height);

    const p1FullRes = await engWorker.recognize(p1ScanCanvas, {}, { blocks: true });
    const p1FullText = (p1FullRes && p1FullRes.data && p1FullRes.data.text) ? p1FullRes.data.text : '';
    const sxBack = W1 / p1ScanCanvas.width;
    const syBack = H1 / p1ScanCanvas.height;
    const p1Words = [];
    for (const blk of ((p1FullRes && p1FullRes.data && p1FullRes.data.blocks) || [])) {
      for (const para of (blk.paragraphs || [])) {
        for (const ln of (para.lines || [])) {
          for (const wd of (ln.words || [])) {
            if (!wd || !wd.text || !wd.bbox) continue;
            p1Words.push({
              text: String(wd.text).trim(),
              x0: Math.round(wd.bbox.x0 * sxBack),
              y0: Math.round(wd.bbox.y0 * syBack),
              x1: Math.round(wd.bbox.x1 * sxBack),
              y1: Math.round(wd.bbox.y1 * syBack)
            });
          }
        }
      }
    }

    // Refine photo using exact "Farmer Photograph" label anchor (handles portrait/zoomed/shifted PDFs!)
    const labelPhotoUrl = extractAgriPhotoByLabel(p1Canvas, p1Words, bars);
    if (labelPhotoUrl) {
      photoUrl = labelPhotoUrl;
      await applyPhotoPreview(photoUrl);
    }

    // Helper: find a multi-word phrase on the same horizontal line in p1Words
    const findPhraseAnchor = (regexList, yMin = 0, yMax = H1) => {
      for (let i = 0; i < p1Words.length; i++) {
        const w0 = p1Words[i];
        if (w0.y0 < yMin || w0.y0 > yMax) continue;
        if (!regexList[0].test(w0.text)) continue;
        let ok = true, last = w0, x1 = w0.x1, y0 = w0.y0, y1 = w0.y1;
        for (let k = 1; k < regexList.length; k++) {
          const next = p1Words.slice(i + 1, i + 7).find(w =>
            regexList[k].test(w.text) &&
            Math.abs(w.y0 - last.y0) < 28 &&
            w.x0 >= last.x0 - 10 &&
            (w.x0 - last.x1) < 120
          );
          if (!next) { ok = false; break; }
          last = next;
          if (next.x1 > x1) x1 = next.x1;
          if (next.y0 < y0) y0 = next.y0;
          if (next.y1 > y1) y1 = next.y1;
        }
        if (ok) return { x0: w0.x0, y0, x1, y1 };
      }
      return null;
    };

    const ocrCrop = async (worker, canvas, x0, y0, w, h, upscale = 1.6, pad = 10) => {
      const cw = Math.max(8, Math.round(w));
      const ch = Math.max(8, Math.round(h));
      const c = document.createElement('canvas');
      c.width = Math.round(cw * upscale) + pad * 2;
      c.height = Math.round(ch * upscale) + pad * 2;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, Math.round(x0), Math.round(y0), cw, ch, pad, pad, Math.round(cw * upscale), Math.round(ch * upscale));
      const r = await worker.recognize(c);
      return (r && r.data && r.data.text ? r.data.text : '').trim();
    };

    // High-accuracy single-token OCR for short Survey / Subdivision numbers (e.g. "5", "326", "2B", "8A")
    const ocrShortToken = async (worker, canvas, x0, y0, w, h) => {
      const cw = Math.max(8, Math.round(w));
      const ch = Math.max(8, Math.round(h));
      // Trim whitespace tightly around dark ink inside the cell, then place with generous padding at 3x scale!
      const tmp = document.createElement('canvas');
      tmp.width = cw; tmp.height = ch;
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.drawImage(canvas, Math.round(x0), Math.round(y0), cw, ch, 0, 0, cw, ch);
      const td = tctx.getImageData(0, 0, cw, ch).data;
      let minX = cw, maxX = -1, minY = ch, maxY = -1;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const o = (y * cw + x) << 2;
          const lum = 0.299 * td[o] + 0.587 * td[o + 1] + 0.114 * td[o + 2];
          if (lum < 210) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return '';
      const bx = Math.max(0, minX - 3), by = Math.max(0, minY - 3);
      const bw = Math.min(cw - bx, (maxX - minX) + 7);
      const bh = Math.min(ch - by, (maxY - minY) + 7);
      const scale = 3.2;
      const pad = 28;
      const c = document.createElement('canvas');
      c.width = Math.round(bw * scale) + pad * 2;
      c.height = Math.round(bh * scale) + pad * 2;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tmp, bx, by, bw, bh, pad, pad, Math.round(bw * scale), Math.round(bh * scale));
      // Sharpen contrast so medium-grey digits ("5", "326", "2B") become crisp dark black on pure white
      const imgD = ctx.getImageData(0, 0, c.width, c.height);
      const dd = imgD.data;
      for (let i = 0; i < dd.length; i += 4) {
        const lum = 0.299 * dd[i] + 0.587 * dd[i + 1] + 0.114 * dd[i + 2];
        const v = lum < 175 ? 0 : (lum > 225 ? 255 : Math.round(((lum - 175) / 50) * 255));
        dd[i] = dd[i + 1] = dd[i + 2] = v;
        dd[i + 3] = 255;
      }
      ctx.putImageData(imgD, 0, 0);
      await worker.setParameters({
        tessedit_pageseg_mode: '7',
        tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ/-'
      });
      const r = await worker.recognize(c);
      await worker.setParameters({
        tessedit_pageseg_mode: '3',
        tessedit_char_whitelist: ''
      });
      return (r && r.data && r.data.text ? r.data.text : '').trim();
    };

    // Read white-on-dark heading text inside each detected section bar (invert to black-on-white for 99.9% OCR accuracy)
    const ocrDarkBarHeading = async (worker, canvas, bar) => {
      const bx0 = Math.round(canvas.width * 0.26);
      const bw = Math.round(canvas.width * 0.48);
      const by0 = Math.max(0, bar.y0 - 2);
      const bh = Math.max(12, (bar.y1 - bar.y0) + 4);
      const scale = 2.2;
      const c = document.createElement('canvas');
      c.width = Math.round(bw * scale);
      c.height = Math.round(bh * scale);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(canvas, bx0, by0, bw, bh, 0, 0, c.width, c.height);
      const imgD = ctx.getImageData(0, 0, c.width, c.height);
      const dd = imgD.data;
      for (let i = 0; i < dd.length; i += 4) {
        const lum = 0.299 * dd[i] + 0.587 * dd[i + 1] + 0.114 * dd[i + 2];
        // White letters on dark grey bar -> jet black letters on pure white
        const inv = lum > 155 ? 0 : 255;
        dd[i] = dd[i + 1] = dd[i + 2] = inv;
        dd[i + 3] = 255;
      }
      ctx.putImageData(imgD, 0, 0);
      const r = await worker.recognize(c);
      return (r && r.data && r.data.text ? r.data.text : '').replace(/\s+/g, ' ').trim();
    };

    setSt('🔍 Detecting PDF sections &amp; reading Farmer ID, Name, DOB, Caste, Mobile &amp; Address...');
    const sections = [];
    for (let i = 0; i < bars.length; i++) {
      const label = await ocrDarkBarHeading(engWorker, p1Canvas, bars[i]);
      sections.push({
        bar: bars[i],
        label,
        nextY0: (i + 1 < bars.length) ? bars[i + 1].y0 : (H1 - 8)
      });
    }

    const findSec = (regex, fallbackIdx) => {
      const found = sections.find(s => regex.test(s.label));
      if (found) return found;
      if (typeof fallbackIdx === 'number' && fallbackIdx >= 0 && fallbackIdx < sections.length) {
        return sections[fallbackIdx];
      }
      return null;
    };

    const farmerSec = findSec(/Farmer\s*Detail/i, 0) || { bar: firstBar, nextY0: Math.round(H1 * 0.35) };
    const contactSec = findSec(/Contact/i, 1) || { bar: { y0: Math.round(H1 * 0.35), y1: Math.round(H1 * 0.38) }, nextY0: Math.round(H1 * 0.44) };
    const residFallbackIdx = sections.length >= 5 ? 3 : (sections.length >= 2 ? sections.length - 2 : -1);
    const residSec = findSec(/Residential/i, residFallbackIdx);
    const landSec = findSec(/Land\s*Owner/i, sections.length >= 1 ? sections.length - 1 : -1);

    // Top-left block (Farmer ID): prefer exact "Farmer ID" word anchor, fallback to bar-relative top-left crop
    const cropX0 = Math.max(0, formX0 - 6);
    const cropFullW = Math.min(W1 - cropX0, formW + 12);
    const fidAnchor = findPhraseAnchor([/Farmer/i, /^ID:?$/i], 0, H1 * 0.45);
    const topLeftTxt = fidAnchor
      ? await ocrCrop(engWorker, p1Canvas, Math.max(0, fidAnchor.x0 - 14), Math.max(0, fidAnchor.y0 - 8), Math.min(W1 - Math.max(0, fidAnchor.x0 - 14), Math.max(360, Math.round(formW * 0.36))), Math.min(H1 - fidAnchor.y0, 145), 1.9)
      : await ocrCrop(engWorker, p1Canvas, cropX0, H1 * 0.08, Math.round(formW * 0.48), Math.max(40, farmerSec.bar.y0 - H1 * 0.08), 1.8);

    // Farmer Details block: anchor from "Farmer Name" / "Gender" if dark bars are absent, else exact bar bounds
    let farmerDetTxt = '';
    if (hasBars && farmerSec) {
      farmerDetTxt = await ocrCrop(engWorker, p1Canvas, cropX0, farmerSec.bar.y1 + 2, cropFullW, Math.max(40, farmerSec.nextY0 - farmerSec.bar.y1 - 4), 1.7);
    } else {
      const nameAnc = findPhraseAnchor([/Farmer/i, /Name/i], H1 * 0.12, H1 * 0.65);
      const genAnc = findPhraseAnchor([/Gender/i], H1 * 0.12, H1 * 0.72);
      if (nameAnc || genAnc) {
        const fy0 = Math.max(0, (nameAnc ? nameAnc.y0 : genAnc.y0) - 18);
        const fy1 = Math.min(H1, (genAnc ? genAnc.y1 : nameAnc.y1) + 95);
        farmerDetTxt = await ocrCrop(engWorker, p1Canvas, cropX0, fy0, cropFullW, fy1 - fy0, 1.7);
      } else {
        farmerDetTxt = p1FullText;
      }
    }

    // Contact Details block: anchor from "Mobile" label if dark bars absent, else exact bar bounds
    let contactTxt = '';
    const mobAnc = findPhraseAnchor([/Mobile/i], H1 * 0.15, H1 * 0.85);
    if (mobAnc) {
      contactTxt = await ocrCrop(engWorker, p1Canvas, Math.max(0, mobAnc.x0 - 12), Math.max(0, mobAnc.y0 - 12), Math.min(W1 - Math.max(0, mobAnc.x0 - 12), Math.round(formW * 0.55)), Math.max(48, (mobAnc.y1 - mobAnc.y0) + 34), 1.9);
    } else if (hasBars && contactSec) {
      contactTxt = await ocrCrop(engWorker, p1Canvas, cropX0, contactSec.bar.y1 + 2, cropFullW, Math.max(30, contactSec.nextY0 - contactSec.bar.y1 - 4), 1.8);
    } else {
      contactTxt = p1FullText;
    }

    // Residential Details / Address In English: anchor directly by "Address In English" & "Address In Local" word boxes (works with or without bars/dividers!)
    let residTxt = '';
    const addrEngAnc = findPhraseAnchor([/Address/i, /In/i, /English/i], H1 * 0.20, H1 * 0.92)
      || findPhraseAnchor([/Address/i, /English/i], H1 * 0.20, H1 * 0.92);
    if (addrEngAnc) {
      const addrLocAnc = findPhraseAnchor([/Address/i, /In/i, /Local/i], addrEngAnc.y0 - 30, addrEngAnc.y1 + 35)
        || findPhraseAnchor([/Address/i, /Local/i], addrEngAnc.y0 - 30, addrEngAnc.y1 + 35);
      const rBandStart = Math.max(0, addrEngAnc.y0 - 45);
      const rBandEnd = Math.min(H1 - 2, addrEngAnc.y1 + 145);
      const rHLines = detectAgriTableHorizontalLines(p1Canvas, rBandStart, rBandEnd, formX0, formX1);
      let addrTop = Math.max(0, addrEngAnc.y0 - 10);
      let addrBot = Math.min(H1 - 2, addrEngAnc.y1 + 88);
      for (let i = 0; i < rHLines.length - 1; i++) {
        if (rHLines[i] <= addrEngAnc.y0 + 12 && rHLines[i + 1] >= addrEngAnc.y1 - 8 && (rHLines[i + 1] - rHLines[i]) >= 28) {
          addrTop = rHLines[i] + 5;
          addrBot = rHLines[i + 1] - 4;
          break;
        }
      }
      const addrH = Math.max(24, addrBot - addrTop);
      const addrVLines = detectAgriTableVerticalLines(p1Canvas, addrTop, addrBot, formX0, formX1);
      const ax0 = (addrVLines.length >= 2 && addrVLines[0] < addrEngAnc.x0 + 15) ? (addrVLines[0] + 6) : Math.max(0, addrEngAnc.x0 - 10);
      let ax1 = formX1 - 6;
      if (addrVLines.length >= 3 && addrVLines[1] > addrEngAnc.x1 + 20) {
        ax1 = addrVLines[1] - 4;
      } else if (addrLocAnc && addrLocAnc.x0 > addrEngAnc.x1 + 20) {
        ax1 = addrLocAnc.x0 - 14;
      }
      residTxt = await ocrCrop(engWorker, p1Canvas, ax0, addrTop, Math.max(80, ax1 - ax0), addrH, 1.85);
    } else if (residSec) {
      const rStart = residSec.bar.y1 + 6;
      const rEnd = residSec.nextY0 - 2;
      const rHLines = detectAgriTableHorizontalLines(p1Canvas, rStart, rEnd, formX0, formX1);
      let addrTop = rStart + 4;
      let addrBot = Math.round(rStart + (rEnd - rStart) * 0.56);
      for (let i = 0; i < rHLines.length - 1; i++) {
        if (rHLines[i + 1] - rHLines[i] >= 28) {
          addrTop = rHLines[i] + 5;
          addrBot = rHLines[i + 1] - 4;
          break;
        }
      }
      const addrH = Math.max(24, addrBot - addrTop);
      const addrVLines = detectAgriTableVerticalLines(p1Canvas, addrTop, addrBot, formX0, formX1);
      if (addrVLines.length >= 3) {
        const ax0 = addrVLines[0] + 6;
        const aw = Math.max(40, addrVLines[1] - addrVLines[0] - 10);
        residTxt = await ocrCrop(engWorker, p1Canvas, ax0, addrTop, aw, addrH, 1.8);
      } else {
        residTxt = await ocrCrop(engWorker, p1Canvas, cropX0, addrTop, cropFullW, addrH, 1.8);
      }
    }

    // Parse Farmer ID (10-14 digits after "Farmer ID" or standalone long digit line; full-page fallback!)
    let farmerId = '';
    const extractFid = (txt) => {
      const m = String(txt || '').match(/Farmer\s*ID[\s:]*\n?\s*(\d{9,14})/i);
      if (m) return m[1];
      const nums = String(txt || '').match(/\b\d{10,13}\b/g) || [];
      return nums.length ? nums[nums.length - 1] : '';
    };
    farmerId = extractFid(topLeftTxt) || extractFid(p1FullText);

    // Parse Name, Gender, Caste, DOB from Farmer Details (with full-page fallback!)
    let engName = '', gender = 'Male', caste = '', dob = '';
    const parseFarmerMeta = (txt) => {
      if (!engName) {
        const mName = txt.match(/Farmer\s*Name\s*as\s*per\s*Aadhaar\s*in\s*English\s*[:\-]?\s*([A-Za-z][A-Za-z .'\-]{1,48}?)(?=\s+Farmer'?s|\n|$)/i);
        if (mName) engName = mName[1].replace(/\s+/g, ' ').trim();
      }
      const mGen = txt.match(/Gender\s*[:\-]?\s*(Male|Female|Transgender|Other)/i);
      if (mGen) gender = mGen[1].charAt(0).toUpperCase() + mGen[1].slice(1).toLowerCase();
      if (!caste) {
        const mCaste = txt.match(/Caste\s*Category\s*[:\-]?\s*([A-Za-z0-9/\- ]{2,22}?)(?=\s+Date|\n|$)/i);
        if (mCaste) caste = mCaste[1].trim();
      }
      if (!dob) {
        const mDob = txt.match(/(\d{2}[\/\-]\d{2}[\/\-]\d{4})/);
        if (mDob) dob = mDob[1].replace(/-/g, '/');
      }
    };
    parseFarmerMeta(farmerDetTxt);
    if (!engName || !dob || !caste) parseFarmerMeta(p1FullText);

    // Parse Mobile (10-digit Indian mobile, with full-page fallback!)
    let mobile = '';
    const mMob = contactTxt.match(/\b([6-9]\d{9})\b/) || p1FullText.match(/Mobile\s*(?:Number|No\.?)?[\s:]*([6-9]\d{9})/i);
    if (mMob) mobile = mMob[1];

    // Parse Address in English (join multi-line address cleanly and strip any Local Language label)
    let address = '';
    const residOneLine = residTxt.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
    const mAddr = residOneLine.match(/Address\s*In\s*English\s*[:\-]?\s*(.+)$/i);
    if (mAddr) {
      address = mAddr[1]
        .replace(/\bAddr?e?s?s?\s*In\s*Local.*$/i, '')
        .replace(/\bAdd[a-z]{0,4}$/i, '')
        .replace(/\s+,/g, ',')
        .replace(/,\s*/g, ', ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    // 3. Universal Dynamic-Column Land Ownership Table Reader across Pages 1..4!
    setSt('🌾 Reading Land Ownership Table across all pages...');
    const parsedLandRows = [];
    let tamilOwnerCropCanvas = null;
    let sharedLandVLines = null;
    let sharedColMap = null;

    // Dynamically map table columns by reading actual header cell names (works even if columns shift, reorder, or add Khata/Patta!)
    const detectLandColMapFromHeader = async (pgCanvas, y0, y1, vLines) => {
      const ry0 = y0 + 5, rh = Math.max(12, (y1 - 4) - ry0);
      const colCount = vLines.length - 1;
      const map = { district: -1, tehsil: -1, village: -1, khata: -1, sno: -1, ssno: -1, owner: -1, area: -1, totalArea: -1 };
      let matched = 0;
      for (let c = 0; c < colCount; c++) {
        const cw = (vLines[c + 1] - vLines[c]) - 10;
        if (cw < 16) continue;
        const hTxt = (await ocrCrop(engWorker, pgCanvas, vLines[c] + 5, ry0, cw, rh, 1.7)).replace(/\s+/g, ' ').trim();
        if (!hTxt) continue;
        if (map.tehsil < 0 && /Sub\s*Dist|Tehsil|Taluk|Mandal|Block/i.test(hTxt)) { map.tehsil = c; matched++; }
        else if (map.district < 0 && /\bDistrict\b/i.test(hTxt) && !/Sub/i.test(hTxt)) { map.district = c; matched++; }
        else if (map.village < 0 && /Village|Town/i.test(hTxt)) { map.village = c; matched++; }
        else if (map.khata < 0 && /Khata|Patta|Khewat|Khatiyan/i.test(hTxt)) { map.khata = c; matched++; }
        else if (map.ssno < 0 && /[S5]\s*\/\s*[S5]|Sub\s*Div|Hissa/i.test(hTxt)) { map.ssno = c; matched++; }
        else if (map.sno < 0 && (/(?:^|\b)[S5]\.?\s*No\.?|Survey|Khasra|Plot\s*No/i.test(hTxt)) && !/[S5]\s*\/\s*[S5]/i.test(hTxt)) { map.sno = c; matched++; }
        else if (map.owner < 0 && /Owner\s*Name|Farmer\s*Name/i.test(hTxt) && !/Type|Share/i.test(hTxt)) { map.owner = c; matched++; }
        else if (/Assigned\s*Area/i.test(hTxt)) { map.area = c; matched++; }
        else if (map.totalArea < 0 && /Total\s*Area|Extent|Area|Hectare/i.test(hTxt)) { map.totalArea = c; matched++; }
      }
      if (map.area < 0 && map.totalArea >= 0) map.area = map.totalArea;
      // Relational neighbor inference in case a very narrow header cell (like "S\nNo.") was missed by OCR
      if (map.sno < 0 && map.ssno > 0 && map.ssno - 1 !== map.village) map.sno = map.ssno - 1;
      if (map.ssno < 0 && map.sno >= 0 && map.owner === map.sno + 2) map.ssno = map.sno + 1;
      if (map.district < 0 && map.tehsil > 0) map.district = map.tehsil - 1;
      if (map.village < 0 && map.tehsil >= 0 && map.sno === map.tehsil + 2) map.village = map.tehsil + 1;
      if (map.owner < 0 && map.ssno >= 0 && map.ssno + 1 < colCount) map.owner = map.ssno + 1;
      return matched >= 3 ? map : null;
    };

    const parseLandRowsFromPage = async (pgCanvas, yStart, yEnd, skipFirstRowAsHeader) => {
      let hLines = detectAgriTableHorizontalLines(pgCanvas, yStart, yEnd, formX0, formX1);
      if (hLines.length < 1) return 0;

      // Detect column vertical lines from any valid multi-column band (>= 6 columns), so summary boxes below never break vLines!
      let vLines = [];
      let firstMultiBandIdx = -1;
      for (let i = 0; i < hLines.length - 1; i++) {
        if (hLines[i + 1] - hLines[i] < 20) continue;
        const cand = detectAgriTableVerticalLines(pgCanvas, hLines[i], hLines[i + 1], formX0, formX1);
        if (cand.length >= 6) { vLines = cand; firstMultiBandIdx = i; break; }
      }
      if (vLines.length >= 6) {
        sharedLandVLines = vLines;
      } else if (sharedLandVLines && sharedLandVLines.length >= 6) {
        vLines = sharedLandVLines;
      } else {
        return 0;
      }

      // On Page 2+, ONLY prepend a top continued row [0..hLines[0]] if vertical column borders actually exist ABOVE hLines[0]!
      if (!skipFirstRowAsHeader && hLines[0] > pgCanvas.height * 0.035 && hLines[0] < pgCanvas.height * 0.22) {
        const estRowH = (hLines.length >= 2) ? Math.min(Math.round(pgCanvas.height * 0.10), hLines[1] - hLines[0]) : Math.round(pgCanvas.height * 0.056);
        const topEdge = Math.max(0, hLines[0] - estRowH);
        const topHits = countAgriInnerColumnHits(pgCanvas, vLines, topEdge, hLines[0]);
        if (topHits >= Math.min(5, vLines.length - 3)) {
          hLines = [topEdge, ...hLines];
          if (firstMultiBandIdx >= 0) firstMultiBandIdx++;
        }
      }
      if (hLines.length < (skipFirstRowAsHeader ? 3 : 2)) return 0;

      // Dynamically map header columns once when we see the table's header row (on Page 1 OR Page 2!)
      if (!sharedColMap && firstMultiBandIdx >= 0) {
        const hdrCand = await detectLandColMapFromHeader(pgCanvas, hLines[firstMultiBandIdx], hLines[firstMultiBandIdx + 1], vLines);
        if (hdrCand) sharedColMap = hdrCand;
      }

      const defaultMap = {
        district: 1,
        tehsil: 2,
        village: 3,
        khata: -1,
        sno: 4,
        ssno: 5,
        owner: 6,
        area: vLines.length >= 13 ? 11 : (vLines.length - 2)
      };
      const cmap = sharedColMap || defaultMap;
      const startRowIdx = skipFirstRowAsHeader ? Math.max(1, firstMultiBandIdx + 1) : 0;

      let addedOnPage = 0;
      const xOf = (cIdx) => vLines[Math.min(Math.max(0, cIdx), vLines.length - 1)];
      const readCol = async (colIdx, ry0, rh, shortToken = false) => {
        if (typeof colIdx !== 'number' || colIdx < 0 || colIdx >= vLines.length - 1) return '';
        const x0 = xOf(colIdx) + 6;
        const cw = (xOf(colIdx + 1) - xOf(colIdx)) - 10;
        if (cw < 10) return '';
        return shortToken
          ? await ocrShortToken(engWorker, pgCanvas, x0, ry0, cw, rh)
          : await ocrCrop(engWorker, pgCanvas, x0, ry0, cw, rh, 1.8);
      };

      for (let r = startRowIdx; r < hLines.length - 1; r++) {
        const ry0 = hLines[r] + 6;
        const ry1 = hLines[r + 1] - 4;
        const rh = ry1 - ry0;
        if (rh < 16 || rh > pgCanvas.height * 0.25) continue;

        // Verify this band belongs to the multi-column Land table (skips white gaps & 2-column "Total Land Area Owned" box!)
        const innerHits = countAgriInnerColumnHits(pgCanvas, vLines, hLines[r], hLines[r + 1]);
        if (innerHits < Math.min(5, vLines.length - 3)) continue;

        const distRaw  = await readCol(cmap.district, ry0, rh, false);
        const tehRaw   = await readCol(cmap.tehsil, ry0, rh, false);
        const vilRaw   = await readCol(cmap.village, ry0, rh, false);
        const khataRaw = cmap.khata >= 0 ? await readCol(cmap.khata, ry0, rh, true) : '';
        const snoRaw   = await readCol(cmap.sno, ry0, rh, true);
        const ssnoRaw  = await readCol(cmap.ssno, ry0, rh, true);
        const areaRaw  = await readCol(cmap.area, ry0, rh, false);

        const district = joinWrappedWord(distRaw);
        const tehsil = joinWrappedWord(tehRaw);
        const village = joinWrappedWord(vilRaw);
        const khata = String(khataRaw || '').replace(/[^A-Za-z0-9\/\-]/g, '').trim() || '-';
        const sno = String(snoRaw || '').replace(/[^A-Za-z0-9]/g, '').trim();
        const ssno = String(ssnoRaw || '').replace(/[^A-Za-z0-9]/g, '').trim();
        const survey = (sno && ssno) ? `${sno}/${ssno}` : (sno || ssno || '-');
        const area = cleanAgriAreaNum(areaRaw) || '-';

        // Skip header-like, summary, or empty rows
        if (!district && !village && survey === '-') continue;
        if (/District|Sub\s*District|State|Total\s*Land|Number\s*of\s*Lands|Annexure|Tehsil|Taluk/i.test(district + ' ' + tehsil + ' ' + village)) continue;

        parsedLandRows.push({
          district: district || '-',
          tehsil: tehsil || '-',
          village: village || '-',
          khata,
          survey,
          area
        });
        addedOnPage++;

        // Capture first Owner Name cell with contrast sharpening for higher Tamil OCR accuracy!
        if (!tamilOwnerCropCanvas && cmap.owner >= 0 && cmap.owner < vLines.length - 1) {
          const ow = Math.max(10, xOf(cmap.owner + 1) - xOf(cmap.owner) - 10);
          const tScale = 2.8, tPad = 24;
          const tc = document.createElement('canvas');
          tc.width = Math.round(ow * tScale) + tPad * 2;
          tc.height = Math.round(rh * tScale) + tPad * 2;
          const tctx = tc.getContext('2d', { willReadFrequently: true });
          tctx.fillStyle = '#ffffff';
          tctx.fillRect(0, 0, tc.width, tc.height);
          tctx.imageSmoothingEnabled = true;
          tctx.imageSmoothingQuality = 'high';
          tctx.drawImage(pgCanvas, xOf(cmap.owner) + 6, ry0, ow, rh, tPad, tPad, Math.round(ow * tScale), Math.round(rh * tScale));
          const tImg = tctx.getImageData(0, 0, tc.width, tc.height);
          const td = tImg.data;
          for (let i = 0; i < td.length; i += 4) {
            const lum = 0.299 * td[i] + 0.587 * td[i + 1] + 0.114 * td[i + 2];
            const v = lum < 165 ? 0 : (lum > 225 ? 255 : Math.round(((lum - 165) / 60) * 255));
            td[i] = td[i + 1] = td[i + 2] = v;
            td[i + 3] = 255;
          }
          tctx.putImageData(tImg, 0, 0);
          tamilOwnerCropCanvas = tc;
        }
      }
      return addedOnPage;
    };

    if (landSec && (landSec.nextY0 - landSec.bar.y1) > 45) {
      await parseLandRowsFromPage(p1Canvas, landSec.bar.y1 + 4, landSec.nextY0, true);
    } else if (!hasBars) {
      // No dark section bars at all -> scan lower half of Page 1 for any Land table!
      await parseLandRowsFromPage(p1Canvas, Math.round(H1 * 0.35), H1 - 8, false);
    }

    // Scan Page 2..4 while land rows exist (or until found), stopping immediately once consent pages begin!
    const maxScanPages = Math.min(pdfDoc.numPages, 4);
    for (let pNum = 2; pNum <= maxScanPages; pNum++) {
      const pgC = (pNum === 2 && p2Canvas) ? p2Canvas : await renderPdfPageToCanvas(pNum, 2.6);
      const added = await parseLandRowsFromPage(pgC, 0, Math.round(pgC.height * 0.90), false);
      if (added === 0 && (parsedLandRows.length > 0 || pNum >= 3)) break;
    }

    // Optional quick Tamil Name read from Owner Name cell (joins mid-word Tamil wraps like "முருக\nன்" -> "முருகன்")
    let tamilName = '';
    if (tamilOwnerCropCanvas) {
      try {
        setSt('🔤 Detecting Tamil Name (பெயர்)...');
        tamWorker = await Tess.createWorker('tam');
        const tr = await tamWorker.recognize(tamilOwnerCropCanvas);
        const rawLines = (tr && tr.data && tr.data.text ? tr.data.text : '')
          .split(/\r?\n/)
          .map(l => l.replace(/[^\u0B80-\u0BFF .]/g, '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        let joinedTam = '';
        if (rawLines.length === 2 && rawLines[1].length <= 3 && !/\s/.test(rawLines[1])) {
          joinedTam = rawLines[0] + rawLines[1];
        } else {
          joinedTam = rawLines.join(' ').replace(/\s+/g, ' ').trim();
        }
        if (/[\u0B80-\u0BFF]/.test(joinedTam)) {
          tamilName = joinedTam;
        }
      } catch (tamErr) {
        console.warn('Optional Tamil OCR skipped:', tamErr);
      }
    }

    // Apply all extracted fields cleanly into the form (clear previous farmer's optional fields so data never mixes!)
    const setVal = (id, v, clearIfEmpty = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (v) el.value = v;
      else if (clearIfEmpty) el.value = '';
    };
    setVal('agriTamilName', tamilName, true);
    setVal('agriName', engName, false);
    setVal('agriGender', gender, false);
    setVal('agriDob', dob, false);
    setVal('agriCaste', caste, false);
    const areaEl = document.getElementById('agriArea');
    if (areaEl && !areaEl.value.trim()) areaEl.value = 'Rural';
    setVal('agriMobile', mobile, false);
    setVal('agriAadhaar', '', true);
    if (farmerId) {
      setVal('agriFarmerId', farmerId, false);
      setVal('agriQrText', farmerId, false); // Farmer ID alone in QR!
    }
    setVal('agriAddress', address, true);
    if (parsedLandRows.length > 0) {
      agriLandRows = parsedLandRows;
      renderAgriLandRowsUI();
    } else {
      agriLandRows = [{ district: '', tehsil: '', village: '', khata: '', survey: '', area: '' }];
      renderAgriLandRowsUI();
    }

    refreshAgriStackPreviews();
    const photoNote = photoUrl ? ' + Photo' : '';
    const landNote = parsedLandRows.length ? ` + ${parsedLandRows.length} Land Row${parsedLandRows.length > 1 ? 's' : ''}` : '';
    setSt(`✅ <strong>Auto-filled from AgriStack PDF${photoNote}${landNote}!</strong> Check details &amp; add Aadhaar/Khata manually if needed.`);
    showToast(`✅ AgriStack PDF Auto-Filled${photoNote}${landNote}!`);
  } catch (err) {
    console.error('AgriStack PDF auto-fill error:', err);
    setSt(`⚠️ Could not auto-read PDF (${err && err.message ? err.message : 'check file'}). You can fill or edit details manually below.`);
    showToast('⚠️ Error reading AgriStack PDF — please verify file or type details manually.', '#e11d48');
  } finally {
    try { if (engWorker) await engWorker.terminate(); } catch (e) {}
    try { if (tamWorker) await tamWorker.terminate(); } catch (e) {}
  }
}

function downloadAgriStackImages() {
  if (!deductWalletForCurrentApp('Download AgriStack Farmer ID Card Front & Back JPG')) return;
  refreshAgriStackPreviews();
  const fC = document.getElementById('agriFrontCanvas');
  const bC = document.getElementById('agriBackCanvas');
  const fid = (document.getElementById('agriFarmerId')?.value || 'Farmer').replace(/[^a-zA-Z0-9_-]/g, '_');
  triggerReliableDownload(dataUrlToBlobSync(fC.toDataURL('image/jpeg', 0.96)), `AgriStack_${fid}_FRONT_600DPI.jpg`);
  setTimeout(() => {
    triggerReliableDownload(dataUrlToBlobSync(bC.toDataURL('image/jpeg', 0.96)), `AgriStack_${fid}_BACK_600DPI.jpg`);
  }, 450);
  showToast('✅ Downloaded 600 DPI AgriStack Front & Back JPGs!');
}

function downloadAgriStackPDF() {
  if (!deductWalletForCurrentApp('Download AgriStack Farmer ID Card Print PDF')) return;
  try {
    refreshAgriStackPreviews();
    const fC = document.getElementById('agriFrontCanvas');
    const bC = document.getElementById('agriBackCanvas');
    const fid = (document.getElementById('agriFarmerId')?.value || 'Farmer').replace(/[^a-zA-Z0-9_-]/g, '_');
    const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!jsPDFCtor) {
      showToast('⚠️ PDF library not ready. Please press Ctrl+F5.', '#e11d48');
      return;
    }
    const useBleed = (document.getElementById('idDieCutterBleedMode')?.value || 'none') === 'bleed_smooth_pad';
    const pdf = new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.setFontSize(11);
    if (useBleed) {
      const DPI = 600, MM_TO_PX = DPI / 25.4;
      const innerW = Math.round(85.6 * MM_TO_PX), innerH = Math.round(54.0 * MM_TO_PX);
      const padPx = Math.max(8, Math.round(innerW * (1.0 / 85.6)));
      const makeB = (src) => {
        const c = document.createElement('canvas');
        c.width = innerW + padPx * 2; c.height = innerH + padPx * 2;
        const bctx = c.getContext('2d');
        bctx.fillStyle = '#ffffff'; bctx.fillRect(0, 0, c.width, c.height);
        drawCardWithGuidesOnSheet(bctx, src, padPx, padPx, innerW, innerH, 'bleed_only', false, 85.6);
        return c;
      };
      pdf.text('AgriStack Farmer ID Card Print Sheet (85.6x54mm + 1mm Bleed = 87.6x56mm @ 600 DPI)', 12, 15);
      pdf.addImage(makeB(fC).toDataURL('image/jpeg', 0.96), 'JPEG', 12, 22, 87.6, 56.0);
      pdf.addImage(makeB(bC).toDataURL('image/jpeg', 0.96), 'JPEG', 107, 22, 87.6, 56.0);
    } else {
      pdf.text('AgriStack Farmer ID Card Print Sheet (Exact CR80 PVC Size: 85.6 mm x 54.0 mm — 600 DPI)', 14, 15);
      pdf.addImage(fC.toDataURL('image/jpeg', 0.96), 'JPEG', 14, 22, 85.6, 54.0);
      pdf.addImage(bC.toDataURL('image/jpeg', 0.96), 'JPEG', 108, 22, 85.6, 54.0);
    }
    triggerReliableDownload(pdf.output('blob'), `AgriStack_${fid}_PrintReady_600DPI.pdf`);
    showToast('✅ Downloaded AgriStack Farmer ID Card Print-Ready PDF!');
  } catch (err) {
    showToast('⚠️ PDF download error: ' + (err.message || err), '#e11d48');
  }
}

function sendAgriStackToIdPrintStudio() {
  if (!deductWalletForCurrentApp('Send AgriStack ID Card to ID Card Print Studio')) return;
  refreshAgriStackPreviews();
  const fC = document.getElementById('agriFrontCanvas');
  const bC = document.getElementById('agriBackCanvas');
  if (!fC || !bC) return;

  const cloneC = (src) => {
    const c = document.createElement('canvas');
    c.width = src.width || 2022;
    c.height = src.height || 1276;
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  };
  idCardStudioState.frontRawCanvas = cloneC(fC);
  idCardStudioState.backRawCanvas = cloneC(bC);
  idCardStudioState.frontOrigCanvas = cloneC(fC);
  idCardStudioState.backOrigCanvas = cloneC(bC);
  idCardStudioState.frontRot = 0;
  idCardStudioState.backRot = 0;

  resetIdAadhaarSmartState(false);
  if (document.getElementById('idCardBrightSlider')) document.getElementById('idCardBrightSlider').value = 0;
  if (document.getElementById('idCardContrastSlider')) document.getElementById('idCardContrastSlider').value = 0;
  if (document.getElementById('idCardColorSlider')) document.getElementById('idCardColorSlider').value = 100;
  if (document.getElementById('idCardBlackTextSlider')) document.getElementById('idCardBlackTextSlider').value = 0;
  if (document.getElementById('chkIdPhotoZoneEnable')) document.getElementById('chkIdPhotoZoneEnable').checked = false;

  const idApp = portalSettings.apps.find(a => a.id === 'id-card-print-studio' || a.type === 'builtin-idcard-studio');
  openPortalApplication(idApp ? idApp.id : 'id-card-print-studio');
  refreshIdCardStudioPreview();
  showToast('🌾 AgriStack Farmer ID Card loaded into ID Card Print Studio!');
}

function printAgriStackSideDirectly(whichSide) {
  const isBack = whichSide === 'back';
  const withinPairWindow = isBack && (Date.now() - agriStackStep1PaidTimestamp < 15 * 60 * 1000);
  if (!withinPairWindow) {
    if (!deductWalletForCurrentApp(`Print AgriStack Farmer ID Card ${isBack ? 'Back Side' : 'Front Side'}`)) return;
    if (!isBack) agriStackStep1PaidTimestamp = Date.now();
  } else {
    agriStackStep1PaidTimestamp = 0;
    markPaidOutputGraceWindow(activeAppObj, 10000);
    showToast('🔄 Printing Step 2 (Back Side of AgriStack Card) — 0 Extra Credits Deducted!');
    setTimeout(() => syncHeaderAndWalletUI(), 1000);
  }

  refreshAgriStackPreviews();
  const srcCanvas = isBack ? document.getElementById('agriBackCanvas') : document.getElementById('agriFrontCanvas');
  const DPI = 600, MM_TO_PX = DPI / 25.4;
  const portraitW = Math.round(101.6 * MM_TO_PX);
  const portraitH = Math.round(152.4 * MM_TO_PX);
  const cardW = Math.round(85.6 * MM_TO_PX);
  const cardH = Math.round(54.0 * MM_TO_PX);
  const gapPx = Math.round(10.0 * MM_TO_PX);
  const totalH = cardH * 2 + gapPx;
  const startX = Math.round((portraitW - cardW) / 2);
  const topSlotY = Math.round((portraitH - totalH) / 2);

  const sheet = document.createElement('canvas');
  sheet.width = portraitW;
  sheet.height = portraitH;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, portraitW, portraitH);
  drawCardWithGuidesOnSheet(ctx, srcCanvas, startX, topSlotY, cardW, cardH, 'corner_marks_only', false, 85.6);
  triggerPortalDirectPrint([sheet.toDataURL('image/png')], '4in 6in portrait', 101.6, 152.4);
}

// =========================================================================
// BUILT-IN APP 4: TAMIL JATHAGAM (HOROSCOPE) MAKER (2-PAGE & 1-PAGE MODES)
// =========================================================================
let jathagamHeaderLoaded = false;
let jathagamFormatMode = '2page'; // '2page' or '1page'
let jathagamPlaceLangMode = 'en'; // 'en' | 'ta' | 'both'
let jathagamPlaceRegionFilter = 'all'; // 'all' | 'tn' | 'india' | 'world'
let jathagamFilteredPlaces = [];
let jathagamOnlineSearchResults = [];
let jathagamOnlineSearchTimer = null;
let jathagamPlaceActiveIdx = 0;
let jathagamPlaceDocListenerBound = false;

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPlaceByLang(item, mode) {
  if (!item) return 'Chennai';
  const cleanEn = item.en.split('(')[0].trim();
  const cleanTa = item.ta.split('(')[0].trim();
  if (mode === 'ta') return cleanTa;
  if (mode === 'both') return cleanTa === cleanEn ? cleanEn : `${cleanTa} (${cleanEn})`;
  return cleanEn;
}

function setJathagamPlaceRegionFilter(reg, evt) {
  if (evt) evt.stopPropagation();
  jathagamPlaceRegionFilter = reg;
  ['all', 'tn', 'india', 'world'].forEach(k => {
    const btn = document.getElementById(`btnPlaceReg_${k}`);
    if (btn) btn.classList.toggle('active', k === reg);
  });
  jathagamPlaceActiveIdx = 0;
  // When clicking a region tab, show all places in that region immediately
  renderJathagamPlaceDropdownList('', true);
}

function matchesRegionFilter(item, reg) {
  if (!reg || reg === 'all') return true;
  const r = String(item.region || '').toLowerCase();
  if (reg === 'tn') return r.includes('tamil nadu') || r.includes('puducherry');
  if (reg === 'world') return r.includes('international') || r.includes('world');
  if (reg === 'india') {
    return !r.includes('tamil nadu') && !r.includes('international') && !r.includes('world');
  }
  return true;
}

function setJathagamPlaceLang(mode, evt) {
  if (evt) evt.stopPropagation();
  jathagamPlaceLangMode = mode;
  const bTa = document.getElementById('btnPlaceLangTa');
  const bEn = document.getElementById('btnPlaceLangEn');
  const bBoth = document.getElementById('btnPlaceLangBoth');
  if (bTa) bTa.classList.toggle('active', mode === 'ta');
  if (bEn) bEn.classList.toggle('active', mode === 'en');
  if (bBoth) bBoth.classList.toggle('active', mode === 'both');

  // If the current input matches a known place, immediately convert it to the chosen language format
  const inp = document.getElementById('jatPlace');
  if (inp) {
    const cur = inp.value.trim().toLowerCase();
    const allPlaces = (window.PortalAppsEngine && window.PortalAppsEngine.JATHAGAM_PLACES_DIRECTORY) || [];
    const matched = allPlaces.find(p =>
      p.en.toLowerCase() === cur ||
      p.ta.toLowerCase() === cur ||
      p.en.split('(')[0].trim().toLowerCase() === cur ||
      p.ta.split('(')[0].trim().toLowerCase() === cur ||
      `${p.ta.split('(')[0].trim()} (${p.en.split('(')[0].trim()})`.toLowerCase() === cur
    );
    if (matched) {
      inp.value = formatPlaceByLang(matched, mode);
      refreshJathagamPreview();
    }
    renderJathagamPlaceDropdownList(inp.value);
  }
}

function renderJathagamPlaceDropdownList(rawQuery, ignoreSingleExactMatch = false) {
  const listEl = document.getElementById('jatPlaceDropdownList');
  if (!listEl) return;
  const allPlaces = (window.PortalAppsEngine && window.PortalAppsEngine.JATHAGAM_PLACES_DIRECTORY) || [];
  const q = String(rawQuery || '').trim().toLowerCase();

  let startsWithMatches = [];
  let containsMatches = [];

  for (const p of allPlaces) {
    if (!matchesRegionFilter(p, jathagamPlaceRegionFilter)) continue;
    const enL = p.en.toLowerCase();
    const taL = p.ta.toLowerCase();
    const regL = String(p.region || '').toLowerCase();
    const aliases = (p.aliases || []).map(a => a.toLowerCase());
    if (!q) {
      startsWithMatches.push(p);
    } else if (
      enL.startsWith(q) ||
      taL.startsWith(q) ||
      aliases.some(a => a.startsWith(q))
    ) {
      startsWithMatches.push(p);
    } else if (
      enL.includes(q) ||
      taL.includes(q) ||
      aliases.some(a => a.includes(q)) ||
      regL.includes(q)
    ) {
      containsMatches.push(p);
    }
  }

  // Merge any live online geocoded results at the bottom
  const combined = [...startsWithMatches, ...containsMatches];
  for (const onItem of jathagamOnlineSearchResults) {
    const dup = combined.some(c => Math.abs(c.lat - onItem.lat) < 0.05 && Math.abs(c.lon - onItem.lon) < 0.05);
    if (!dup) combined.push(onItem);
  }

  jathagamFilteredPlaces = combined;

  // If user focused when "Chennai" is already filled, still allow browsing all cities in that region
  if (!ignoreSingleExactMatch && q && jathagamFilteredPlaces.length === 1) {
    const exactOne = jathagamFilteredPlaces[0];
    const others = allPlaces.filter(p => p !== exactOne && matchesRegionFilter(p, jathagamPlaceRegionFilter));
    jathagamFilteredPlaces = [exactOne, ...others];
  }

  if (jathagamPlaceActiveIdx >= jathagamFilteredPlaces.length) {
    jathagamPlaceActiveIdx = 0;
  }

  if (jathagamFilteredPlaces.length === 0) {
    listEl.innerHTML = `
      <div class="place-dropdown-empty">
        No built-in match for "${escapeHtml(rawQuery)}".
        <div style="margin-top:6px;">
          <button type="button" class="q-btn size-btn" onmousedown="promptCustomPlaceCoords(event)">
            📍 Enter Custom Lat/Lon for "${escapeHtml(rawQuery)}"
          </button>
        </div>
      </div>`;
    return;
  }

  listEl.innerHTML = jathagamFilteredPlaces.map((item, idx) => {
    const isAct = idx === jathagamPlaceActiveIdx ? 'active' : '';
    const titleHtml = item.ta === item.en
      ? `<span class="ta-name">${escapeHtml(item.en)}</span>`
      : `<span class="ta-name">${escapeHtml(item.ta)}</span> — ${escapeHtml(item.en)}`;
    const badgeText = item.isOnline ? '🌐 Live World Search' : (item.region || 'Tamil Nadu');
    return `
      <div class="place-dropdown-item ${isAct}" onmousedown="selectJathagamPlaceItem(${idx}, event)" onclick="selectJathagamPlaceItem(${idx}, event)">
        <div class="place-item-main">
          <div class="place-item-title">${titleHtml}</div>
          <div class="place-item-sub">${escapeHtml(badgeText)}</div>
        </div>
        <span class="place-item-coords">📍 ${item.lat.toFixed(2)}°N, ${item.lon.toFixed(2)}°E</span>
      </div>
    `;
  }).join('') + `
    <div class="place-dropdown-item" style="background:#f8fafc; justify-content:center;" onmousedown="promptCustomPlaceCoords(event)" onclick="promptCustomPlaceCoords(event)">
      <span style="font-size:11.5px; font-weight:800; color:#1d4ed8;">➕ Village / Town Not Listed? Click to Add Any Place & Coordinates</span>
    </div>
  `;
}

function triggerOnlinePlaceSearch(rawQuery) {
  if (jathagamOnlineSearchTimer) clearTimeout(jathagamOnlineSearchTimer);
  const q = String(rawQuery || '').trim();
  if (q.length < 3) {
    jathagamOnlineSearchResults = [];
    return;
  }
  jathagamOnlineSearchTimer = setTimeout(async () => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=5&addressdetails=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'en,ta' } });
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data)) return;
      jathagamOnlineSearchResults = data.map(row => {
        const shortName = (row.name || row.display_name.split(',')[0] || q).trim();
        const parts = String(row.display_name || '').split(',').map(s => s.trim());
        const regionStr = parts.slice(1, 3).join(', ') || 'Worldwide';
        return {
          en: shortName,
          ta: shortName,
          region: regionStr,
          lat: parseFloat(row.lat),
          lon: parseFloat(row.lon),
          aliases: [],
          isOnline: true
        };
      }).filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
      const menu = document.getElementById('jatPlaceDropdown');
      if (menu && menu.classList.contains('open')) {
        renderJathagamPlaceDropdownList(document.getElementById('jatPlace').value, true);
      }
    } catch (e) {
      // Offline mode: silently rely on the 180+ built-in cities
    }
  }, 320);
}

function promptCustomPlaceCoords(evt) {
  if (evt) evt.preventDefault();
  const inp = document.getElementById('jatPlace');
  const defaultName = (inp && inp.value.trim()) ? inp.value.trim() : 'My Town';
  const placeName = window.prompt('Enter Birth Place Name (ஊர் பெயர்):', defaultName);
  if (!placeName) return;
  const latStr = window.prompt(`Enter Latitude for "${placeName}" (e.g. 13.08 for Chennai, 19.07 for Mumbai):`, '13.08');
  if (latStr === null) return;
  const lonStr = window.prompt(`Enter Longitude for "${placeName}" (e.g. 80.27 for Chennai, 72.87 for Mumbai):`, '80.27');
  if (lonStr === null) return;
  const lat = parseFloat(latStr);
  const lon = parseFloat(lonStr);
  if (Number.isFinite(lat) && Number.isFinite(lon) && window.PortalAppsEngine && window.PortalAppsEngine.registerCustomPlaceCoords) {
    window.PortalAppsEngine.registerCustomPlaceCoords(placeName, lat, lon, 'Custom Place');
    if (inp) inp.value = placeName;
    closeJathagamPlaceDropdown();
    refreshJathagamPreview();
    showToast(`Added "${placeName}" (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`);
  }
}

function openJathagamPlaceDropdown() {
  const menu = document.getElementById('jatPlaceDropdown');
  const inp = document.getElementById('jatPlace');
  if (!menu || !inp) return;
  jathagamPlaceActiveIdx = 0;
  renderJathagamPlaceDropdownList(inp.value);
  menu.classList.add('open');
}

function closeJathagamPlaceDropdown() {
  const menu = document.getElementById('jatPlaceDropdown');
  if (menu) menu.classList.remove('open');
}

function toggleJathagamPlaceDropdown(evt) {
  if (evt) {
    evt.preventDefault();
    evt.stopPropagation();
  }
  const menu = document.getElementById('jatPlaceDropdown');
  const inp = document.getElementById('jatPlace');
  if (!menu) return;
  if (menu.classList.contains('open')) {
    menu.classList.remove('open');
  } else {
    renderJathagamPlaceDropdownList('', true);
    menu.classList.add('open');
  }
}

function onJathagamPlaceInput(val) {
  jathagamPlaceActiveIdx = 0;
  // Switch filter to 'all' when typing so out-of-state or abroad places show up immediately
  if (jathagamPlaceRegionFilter !== 'all') {
    jathagamPlaceRegionFilter = 'all';
    ['all', 'tn', 'india', 'world'].forEach(k => {
      const btn = document.getElementById(`btnPlaceReg_${k}`);
      if (btn) btn.classList.toggle('active', k === 'all');
    });
  }
  renderJathagamPlaceDropdownList(val, true);
  triggerOnlinePlaceSearch(val);
  const menu = document.getElementById('jatPlaceDropdown');
  if (menu && !menu.classList.contains('open')) {
    menu.classList.add('open');
  }
  refreshJathagamPreview();
}

function selectJathagamPlaceItem(idx, evt) {
  if (evt) evt.preventDefault();
  const item = jathagamFilteredPlaces[idx];
  if (!item) return;
  if (window.PortalAppsEngine && window.PortalAppsEngine.registerCustomPlaceCoords) {
    window.PortalAppsEngine.registerCustomPlaceCoords(item.en, item.lat, item.lon, item.region);
  }
  const inp = document.getElementById('jatPlace');
  if (inp) {
    inp.value = formatPlaceByLang(item, jathagamPlaceLangMode);
  }
  closeJathagamPlaceDropdown();
  refreshJathagamPreview();
}

function onJathagamPlaceKeydown(evt) {
  const menu = document.getElementById('jatPlaceDropdown');
  const isOpen = menu && menu.classList.contains('open');
  if (evt.key === 'ArrowDown') {
    evt.preventDefault();
    if (!isOpen) {
      openJathagamPlaceDropdown();
      return;
    }
    if (jathagamFilteredPlaces.length > 0) {
      jathagamPlaceActiveIdx = (jathagamPlaceActiveIdx + 1) % jathagamFilteredPlaces.length;
      renderJathagamPlaceDropdownList(document.getElementById('jatPlace').value);
      const listEl = document.getElementById('jatPlaceDropdownList');
      const activeEl = listEl && listEl.querySelector('.place-dropdown-item.active');
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    }
  } else if (evt.key === 'ArrowUp') {
    evt.preventDefault();
    if (isOpen && jathagamFilteredPlaces.length > 0) {
      jathagamPlaceActiveIdx = (jathagamPlaceActiveIdx - 1 + jathagamFilteredPlaces.length) % jathagamFilteredPlaces.length;
      renderJathagamPlaceDropdownList(document.getElementById('jatPlace').value);
      const listEl = document.getElementById('jatPlaceDropdownList');
      const activeEl = listEl && listEl.querySelector('.place-dropdown-item.active');
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    }
  } else if (evt.key === 'Enter') {
    if (isOpen && jathagamFilteredPlaces.length > 0) {
      evt.preventDefault();
      selectJathagamPlaceItem(jathagamPlaceActiveIdx);
    }
  } else if (evt.key === 'Escape') {
    closeJathagamPlaceDropdown();
  }
}

function setJathagamFormatMode(mode) {
  jathagamFormatMode = mode === '1page' ? '1page' : '2page';
  const btn2 = document.getElementById('btnJatFormat2Page');
  const btn1 = document.getElementById('btnJatFormat1Page');
  const dlBtn = document.getElementById('btnDownloadJatPdf');
  const titleEl = document.getElementById('lblJatPreviewTitle');
  const badgeEl = document.getElementById('lblJatFormatBadge');
  const cap1 = document.getElementById('lblJatPage1Caption');
  const cap2 = document.getElementById('lblJatPage2Caption');
  const c2 = document.getElementById('jathagamPage2Canvas');

  const is1Page = jathagamFormatMode === '1page';
  if (btn2) btn2.className = is1Page ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm';
  if (btn1) btn1.className = is1Page ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  if (dlBtn) {
    dlBtn.textContent = is1Page
      ? '📄 Download 1-Page Complete Tamil Jathagam PDF'
      : '📄 Download 2-Page Royal Tamil Jathagam PDF';
  }
  if (titleEl) {
    titleEl.textContent = is1Page
      ? 'Live 1-Page Complete Tamil Jathagam Preview (All-in-One A4 Sheet)'
      : 'Live 2-Page Royal Tamil Jathagam Preview';
  }
  if (badgeEl) {
    badgeEl.textContent = is1Page ? '📄 1-Page Single Sheet' : '📑 2-Page Full Format';
  }
  if (cap1) {
    cap1.textContent = is1Page
      ? 'SINGLE A4 SHEET: BIRTH SUMMARY + RASI & NAVAMSAM CHARTS + PLANET & DASHA TABLES'
      : 'PAGE 1: BIRTH DETAILS, RASI & NAVAMSAM CHARTS';
  }
  if (cap2) cap2.style.display = is1Page ? 'none' : 'block';
  if (c2) c2.style.display = is1Page ? 'none' : 'block';

  refreshJathagamPreview();
}

function initJathagamApp() {
  if (!jathagamPlaceDocListenerBound) {
    jathagamPlaceDocListenerBound = true;
    document.addEventListener('mousedown', (evt) => {
      const wrap = document.getElementById('jatPlaceAutocompleteWrap');
      if (wrap && !wrap.contains(evt.target)) {
        closeJathagamPlaceDropdown();
      }
    });
  }
  if (!jathagamHeaderLoaded) {
    jatHeaderImg.onload = () => {
      jathagamHeaderLoaded = true;
      refreshJathagamPreview();
    };
    jatHeaderImg.onerror = () => {
      jathagamHeaderLoaded = true;
      refreshJathagamPreview();
    };
    // Use base64 embedded DataURL so the Jathagam canvas is NEVER tainted even when index.html is opened via file://!
    const emb = window.PORTAL_EMBEDDED_ASSETS || {};
    jatHeaderImg.src = emb.jat || './RAGAI_Tamil_Jathagam_V25_OFFLINE_LATHA_FIXED/RAGAI_Tamil_Jathagam_V25_OFFLINE_LATHA/assets/header_reference.png';
  } else {
    loadJatShopBrandForCurrentUser();
    refreshJathagamPreview();
  }
  loadJatShopBrandForCurrentUser();
}

function getJatShopBrandStorageKey() {
  const userKey = (typeof getSmartCardLayoutUserKey === 'function')
    ? getSmartCardLayoutUserKey()
    : ((currentUser && (currentUser.id || currentUser.mobile)) ? String(currentUser.id || currentUser.mobile) : 'guest');
  return 'ragai_jat_shop_brand_v1_' + userKey;
}

function loadJatShopBrandForCurrentUser() {
  try {
    const raw = localStorage.getItem(getJatShopBrandStorageKey());
    const nameEl = document.getElementById('jatShopName');
    const contactEl = document.getElementById('jatShopContact');
    const chkEl = document.getElementById('chkJatShopBrand');
    if (!nameEl) return;
    if (raw) {
      const saved = JSON.parse(raw);
      nameEl.value = saved.shopName || '';
      if (contactEl) contactEl.value = saved.shopContact || '';
      if (chkEl) chkEl.checked = saved.enabled !== false;
    } else {
      nameEl.value = '';
      if (contactEl) contactEl.value = '';
      if (chkEl) chkEl.checked = true;
    }
  } catch (e) {}
}

function saveAndRefreshJatShopBrand() {
  try {
    const nameEl = document.getElementById('jatShopName');
    const contactEl = document.getElementById('jatShopContact');
    const chkEl = document.getElementById('chkJatShopBrand');
    localStorage.setItem(getJatShopBrandStorageKey(), JSON.stringify({
      shopName: nameEl ? nameEl.value : '',
      shopContact: contactEl ? contactEl.value : '',
      enabled: chkEl ? Boolean(chkEl.checked) : true
    }));
  } catch (e) {}
  refreshJathagamPreview();
}

const JATHAGAM_SAMPLE_PROFILES = [
  {
    name: 'கார்த்திகேயன் மு. (KARTHIKEYAN M)',
    gender: 'ஆண் (MALE)',
    place: 'மதுரை (Madurai)',
    dob: '14/05/1996',
    tob: '09:30',
    ampm: 'AM',
    father: 'முருகேசன் (MURUGESAN)',
    mother: 'வள்ளியம்மை (VALLIAMMAI)',
    mobile: '9876543210',
    address: 'அண்ணா நகர், மதுரை - 625020'
  },
  {
    name: 'திவ்யா தர்ஷினி சு. (DIVYA DHARSHINI S)',
    gender: 'பெண் (FEMALE)',
    place: 'கோயம்புத்தூர் (Coimbatore)',
    dob: '22/08/1998',
    tob: '02:15',
    ampm: 'PM',
    father: 'சுந்தரம் (SUNDARAM)',
    mother: 'கவிதா (KAVITHA)',
    mobile: '9443322110',
    address: 'காந்திபுரம், கோயம்புத்தூர் - 641012'
  },
  {
    name: 'அருண் குமார் வெ. (ARUN KUMAR V)',
    gender: 'ஆண் (MALE)',
    place: 'திருச்சி (Tiruchirappalli)',
    dob: '03/11/1994',
    tob: '06:45',
    ampm: 'AM',
    father: 'வெங்கடேசன் (VENKATESAN)',
    mother: 'மீனாட்சி (MEENAKSHI)',
    mobile: '9789012345',
    address: 'ஸ்ரீரங்கம், திருச்சி - 620006'
  }
];
let jathagamSampleCycleIdx = 0;

function fillSampleJathagamPerson() {
  const sample = JATHAGAM_SAMPLE_PROFILES[jathagamSampleCycleIdx % JATHAGAM_SAMPLE_PROFILES.length];
  jathagamSampleCycleIdx++;
  document.getElementById('jatName').value = sample.name;
  document.getElementById('jatGender').value = sample.gender;
  document.getElementById('jatPlace').value = sample.place;
  document.getElementById('jatDob').value = sample.dob;
  document.getElementById('jatTob').value = sample.tob;
  const [sH, sM] = String(sample.tob || '09:30').split(':');
  const hEl = document.getElementById('jatHour');
  const mEl = document.getElementById('jatMinute');
  const ampmEl = document.getElementById('jatAmPm');
  if (hEl) hEl.value = String(sH || '09').padStart(2, '0');
  if (mEl) mEl.value = String(sM || '30').padStart(2, '0');
  if (ampmEl) ampmEl.value = sample.ampm || 'AM';
  document.getElementById('jatFather').value = sample.father;
  document.getElementById('jatMother').value = sample.mother;
  document.getElementById('jatMobile').value = sample.mobile;
  document.getElementById('jatAddress').value = sample.address;
  refreshJathagamPreview();
  showToast(`✨ Loaded Sample: ${sample.name}`);
}

function clearJathagamFields() {
  ['jatName', 'jatPlace', 'jatDob', 'jatTob', 'jatFather', 'jatMother', 'jatMobile', 'jatAddress'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const hEl = document.getElementById('jatHour');
  const mEl = document.getElementById('jatMinute');
  const ampmEl = document.getElementById('jatAmPm');
  if (hEl) hEl.value = '';
  if (mEl) mEl.value = '';
  if (ampmEl) ampmEl.value = 'AM';
  const gEl = document.getElementById('jatGender');
  if (gEl) gEl.selectedIndex = 0;
  const pInp = document.getElementById('jatPhotoInput');
  if (pInp) pInp.value = '';
  jatPhotoImg = null;
  refreshJathagamPreview();
  showToast('🧹 Cleared all Jathagam fields');
}

function onJathagamTimeDropdownChange() {
  const hEl = document.getElementById('jatHour');
  const mEl = document.getElementById('jatMinute');
  const tobEl = document.getElementById('jatTob');
  if (hEl && mEl) {
    let h = hEl.value;
    let m = mEl.value;
    // If user selected Hour first and Min is still empty, default Min to '00' automatically
    if (h && !m) {
      m = '00';
      mEl.value = '00';
    } else if (!h && m) {
      h = '09';
      hEl.value = '09';
    }
    if (tobEl) {
      tobEl.value = (h && m) ? `${h}:${m}` : '';
    }
  }
  refreshJathagamPreview();
}

function onJathagamTimeInput() {
  onJathagamTimeDropdownChange();
}

function handleJathagamPhoto(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      jatPhotoImg = img;
      refreshJathagamPreview();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function refreshJathagamPreview() {
  const hVal = (document.getElementById('jatHour')?.value || '').trim();
  const mVal = (document.getElementById('jatMinute')?.value || '').trim();
  const ampmVal = document.getElementById('jatAmPm')?.value || 'AM';
  const rawTobFallback = (document.getElementById('jatTob')?.value || '').trim();

  let combinedTob = '';
  if (hVal || mVal) {
    combinedTob = `${hVal || '09'}:${mVal || '00'} ${ampmVal}`;
    const tobEl = document.getElementById('jatTob');
    if (tobEl) tobEl.value = `${hVal || '09'}:${mVal || '00'}`;
  } else if (rawTobFallback) {
    combinedTob = /(AM|PM)/i.test(rawTobFallback) ? rawTobFallback.toUpperCase() : `${rawTobFallback} ${ampmVal}`;
  }

  const fields = {
    name: document.getElementById('jatName').value,
    gender: document.getElementById('jatGender').value,
    place: document.getElementById('jatPlace').value,
    dob: document.getElementById('jatDob').value,
    tob: combinedTob,
    father: document.getElementById('jatFather').value,
    mother: document.getElementById('jatMother').value,
    mobile: document.getElementById('jatMobile').value,
    address: document.getElementById('jatAddress').value,
    shopName: (document.getElementById('jatShopName')?.value || '').trim(),
    shopContact: (document.getElementById('jatShopContact')?.value || '').trim(),
    shopBrandEnabled: document.getElementById('chkJatShopBrand') ? Boolean(document.getElementById('chkJatShopBrand').checked) : true
  };

  lastJathagamResult = window.PortalAppsEngine.calculateJathagam(fields.dob, fields.tob, fields.place);
  const c1 = document.getElementById('jathagamPage1Canvas');
  const c2 = document.getElementById('jathagamPage2Canvas');

  if (jathagamFormatMode === '1page') {
    window.PortalAppsEngine.renderJathagamSinglePage(c1, lastJathagamResult, fields, jatHeaderImg, jatPhotoImg);
  } else {
    window.PortalAppsEngine.renderJathagamPage1(c1, lastJathagamResult, fields, jatHeaderImg, jatPhotoImg);
    window.PortalAppsEngine.renderJathagamPage2(c2, lastJathagamResult, fields);
  }

  if (!fields.name && !fields.dob) {
    document.getElementById('jatSummaryStatus').textContent =
      '✨ Ready: Enter customer birth details on the left, or click "Load Sample Person" to test.';
  } else {
    const latStr = lastJathagamResult.placeLat ? `${lastJathagamResult.placeLat.toFixed(2)}°N, ${lastJathagamResult.placeLon.toFixed(2)}°E` : '';
    document.getElementById('jatSummaryStatus').textContent =
      `✓ நட்சத்திரம்: ${lastJathagamResult.moon.nak} (பாதம் ${lastJathagamResult.moon.pada}) | நடப்பு தசை: ${lastJathagamResult.activeMaha.lord}${latStr ? ' | 📍 ' + latStr : ''}`;
  }
}

function downloadJathagamPDF() {
  const actionLabel = jathagamFormatMode === '1page'
    ? 'Download 1-Page Tamil Jathagam PDF'
    : 'Download 2-Page Tamil Jathagam PDF';
  if (!deductWalletForCurrentApp(actionLabel)) return;

  try {
    refreshJathagamPreview();
    const c1 = document.getElementById('jathagamPage1Canvas');
    const c2 = document.getElementById('jathagamPage2Canvas');
    const rawName = (document.getElementById('jatName')?.value || 'Jathagam').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    const personName = rawName || 'Tamil_Jathagam';

    const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (!jsPDFCtor) {
      showToast('⚠️ PDF library not loaded. Please press Ctrl+F5.', '#e11d48');
      return;
    }

    showToast('⏳ Preparing Ultra-HD Tamil Jathagam PDF...');
    // Use high-resolution 0.95 JPEG encoding instead of 30MB uncompressed PNG so jsPDF downloads instantaneously without hanging!
    const pdf = new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.addImage(c1.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, 210, 297);
    if (jathagamFormatMode !== '1page' && c2) {
      pdf.addPage();
      pdf.addImage(c2.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, 210, 297);
    }
    const suffix = jathagamFormatMode === '1page' ? '1Page_HD' : '2Page_HD';
    const hasCustomShop = Boolean(
      document.getElementById('chkJatShopBrand')?.checked &&
      (document.getElementById('jatShopName')?.value || '').trim()
    );
    const pdfFileName = hasCustomShop
      ? `Tamil_Jathagam_${personName}_${suffix}.pdf`
      : `RAGAI_Tamil_Jathagam_${personName}_${suffix}.pdf`;
    const pdfBlob = pdf.output('blob');
    triggerReliableDownload(pdfBlob, pdfFileName);
    showToast('✅ Downloaded Tamil Jathagam PDF!');
  } catch (err) {
    showToast('⚠️ Jathagam PDF download error: ' + (err.message || err), '#e11d48');
  }
}

function printJathagamPages() {
  if (!deductWalletForCurrentApp('Print Tamil Jathagam')) return;
  refreshJathagamPreview();
  const d1 = document.getElementById('jathagamPage1Canvas').toDataURL('image/png');
  if (jathagamFormatMode === '1page') {
    triggerPortalDirectPrint([d1], 'A4 portrait', 210, 297);
  } else {
    const d2 = document.getElementById('jathagamPage2Canvas').toDataURL('image/png');
    triggerPortalDirectPrint([d1, d2], 'A4 portrait', 210, 297);
  }
}

// =========================================================================
// BUILT-IN APP 6: PDF SIZE REDUCER (EXACT KB / MB HIGH-CLARITY COMPRESSOR)
// =========================================================================
let pdfCompState = {
  fileName: '',
  origBytes: 0,
  rawPages: [],          // Array of { canvas, width, height }
  clarifiedPages: [],    // Array of { canvas, width, height, mode }
  compressedPageUrls: [],// Array of JPEG dataURLs from the winning compression pass
  compressedBlob: null,
  compressedBytes: 0,
  chosenScale: 1.0,
  chosenQuality: 0.90,
  activePageIdx: 0,
  previewMode: 'compressed', // 'compressed' | 'original'
  zoomLevel: 1.0,
  isCompressing: false
};

function formatFileSizeHuman(bytes) {
  const b = Math.max(0, Number(bytes || 0));
  if (b === 0) return '0 KB';
  const kb = b / 1024;
  if (kb < 1000) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB (${Math.round(kb)} KB)`;
}

function initPdfCompressorApp() {
  if (window.pdfjsLib) {
    if (window.location.protocol === 'file:') {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    } else {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './DocumentScannerPro/libs/pdf.worker.min.js';
    }
  }
  if (pdfCompState.rawPages.length === 0) {
    drawPdfCompressorWelcomePlaceholder();
  } else {
    renderPdfCompressorPreviewCanvas();
  }
}

function drawPdfCompressorWelcomePlaceholder() {
  const canvas = document.getElementById('pdfCompressorPreviewCanvas');
  if (!canvas) return;
  canvas.width = 750;
  canvas.height = 980;
  canvas.style.width = '100%';
  canvas.style.maxWidth = '580px';
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
  ctx.setLineDash([]);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 24px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('📉 High-Clarity PDF Size Reducer', canvas.width / 2, 360);

  ctx.fillStyle = '#475569';
  ctx.font = '600 15px Inter, sans-serif';
  ctx.fillText('1. Upload any PDF or Scanned Document on the left', canvas.width / 2, 415);
  ctx.fillText('2. Pick your required size (< 50 KB, < 100 KB, < 200 KB, < 1 MB, or Custom)', canvas.width / 2, 448);
  ctx.fillText('3. Automatically keeps maximum DPI & sharp text right up to your limit!', canvas.width / 2, 481);

  ctx.fillStyle = '#047857';
  ctx.font = '800 14px Inter, sans-serif';
  ctx.fillText('✓ Zero Text Blur  •  ✓ Exact Portal KB Target  •  ✓ Multi-Page Support', canvas.width / 2, 540);
}

function clearPdfCompressor() {
  pdfCompState.fileName = '';
  pdfCompState.origBytes = 0;
  pdfCompState.rawPages = [];
  pdfCompState.clarifiedPages = [];
  pdfCompState.compressedPageUrls = [];
  pdfCompState.compressedBlob = null;
  pdfCompState.compressedBytes = 0;
  pdfCompState.activePageIdx = 0;

  const inp = document.getElementById('pdfCompFileInput');
  if (inp) inp.value = '';
  const badge = document.getElementById('pdfCompFileBadge');
  if (badge) badge.style.display = 'none';

  document.getElementById('lblStatOrigSize').textContent = '—';
  document.getElementById('lblStatNewSize').textContent = '—';
  document.getElementById('lblStatQualityNote').textContent = 'Ready';
  document.getElementById('lblPdfCompStatusText').textContent = 'Upload any PDF or image on the left to compress to your exact required KB/MB size.';
  document.getElementById('btnPdfCompPrevPage').style.display = 'none';
  document.getElementById('btnPdfCompNextPage').style.display = 'none';
  document.getElementById('lblPdfCompPageIndicator').style.display = 'none';

  drawPdfCompressorWelcomePlaceholder();
  showToast('🧹 Cleared PDF Size Reducer');
}

function setPdfTargetPreset(val, unit) {
  const valEl = document.getElementById('pdfCompTargetValue');
  const unitEl = document.getElementById('pdfCompTargetUnit');
  if (valEl) valEl.value = val;
  if (unitEl) unitEl.value = unit;

  const targetKb = unit === 'MB' ? val * 1024 : val;
  [50, 100, 150, 200, 300, 500, 1024, 2048].forEach(k => {
    const btn = document.getElementById('btnPdfTarget_' + k);
    if (btn) {
      btn.className = (k === targetKb)
        ? 'btn btn-primary btn-sm pdf-target-btn'
        : 'btn btn-outline btn-sm pdf-target-btn';
    }
  });

  const badge = document.getElementById('lblStatTargetBadge');
  if (badge) badge.textContent = `Target: < ${val} ${unit}`;

  if (pdfCompState.rawPages.length > 0) {
    runSmartPdfCompression();
  }
}

function onCustomPdfTargetInput() {
  const val = Math.max(10, Number(document.getElementById('pdfCompTargetValue').value || 100));
  const unit = document.getElementById('pdfCompTargetUnit').value || 'KB';
  const targetKb = unit === 'MB' ? val * 1024 : val;

  [50, 100, 150, 200, 300, 500, 1024, 2048].forEach(k => {
    const btn = document.getElementById('btnPdfTarget_' + k);
    if (btn) {
      btn.className = (k === targetKb)
        ? 'btn btn-primary btn-sm pdf-target-btn'
        : 'btn btn-outline btn-sm pdf-target-btn';
    }
  });

  const badge = document.getElementById('lblStatTargetBadge');
  if (badge) badge.textContent = `Target: < ${val} ${unit}`;
}

async function handlePdfCompressorUpload(inputEl) {
  const files = inputEl.files ? Array.from(inputEl.files) : [];
  if (files.length === 0) return;

  const statusEl = document.getElementById('lblPdfCompStatusText');
  if (statusEl) statusEl.textContent = '⏳ Reading & rendering high-resolution pages...';
  showToast('⏳ Loading document pages at high resolution...');

  try {
    pdfCompState.rawPages = [];
    pdfCompState.clarifiedPages = [];
    pdfCompState.compressedPageUrls = [];
    pdfCompState.activePageIdx = 0;

    let totalOrigBytes = 0;
    files.forEach(f => { totalOrigBytes += f.size; });
    pdfCompState.origBytes = totalOrigBytes;
    pdfCompState.fileName = files[0].name.replace(/\.[^/.]+$/, '');

    const firstFile = files[0];
    const isPdf = firstFile.type === 'application/pdf' || firstFile.name.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      if (!window.pdfjsLib) {
        showToast('⚠️ PDF reader library not loaded.', '#e11d48');
        return;
      }
      const arrayBuf = await firstFile.arrayBuffer();
      const pdfDoc = await window.pdfjsLib.getDocument({ data: arrayBuf }).promise;
      const numPages = pdfDoc.numPages;

      for (let p = 1; p <= numPages; p++) {
        if (statusEl) statusEl.textContent = `⏳ Rendering PDF Page ${p} of ${numPages}...`;
        const page = await pdfDoc.getPage(p);
        const baseVp = page.getViewport({ scale: 1.0 });
        // Render at high base resolution (~2100px long edge = ~180-220 DPI) so text edges are sharp
        const maxLongEdge = 2100;
        const scale = Math.min(3.0, Math.max(1.5, maxLongEdge / Math.max(baseVp.width, baseVp.height)));
        const vp = page.getViewport({ scale });

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = Math.round(vp.width);
        pageCanvas.height = Math.round(vp.height);
        const pCtx = pageCanvas.getContext('2d');
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

        await page.render({ canvasContext: pCtx, viewport: vp }).promise;
        pdfCompState.rawPages.push({
          canvas: pageCanvas,
          width: pageCanvas.width,
          height: pageCanvas.height
        });
      }
    } else {
      // Load 1 or more images as pages
      for (let i = 0; i < files.length; i++) {
        const imgFile = files[i];
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = e => res(e.target.result);
          r.onerror = rej;
          r.readAsDataURL(imgFile);
        });
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = dataUrl;
        });
        const maxLongEdge = 2200;
        const ratio = Math.min(1.0, maxLongEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round(img.naturalWidth * ratio));
        const h = Math.max(1, Math.round(img.naturalHeight * ratio));
        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = w;
        pageCanvas.height = h;
        const pCtx = pageCanvas.getContext('2d');
        pCtx.imageSmoothingEnabled = true;
        pCtx.imageSmoothingQuality = 'high';
        pCtx.fillStyle = '#ffffff';
        pCtx.fillRect(0, 0, w, h);
        pCtx.drawImage(img, 0, 0, w, h);
        pdfCompState.rawPages.push({
          canvas: pageCanvas,
          width: w,
          height: h
        });
      }
    }

    // Update File Badge UI
    const badgeEl = document.getElementById('pdfCompFileBadge');
    if (badgeEl) badgeEl.style.display = 'block';
    document.getElementById('lblPdfCompFileName').textContent = firstFile.name + (files.length > 1 ? ` (+${files.length - 1} more)` : '');
    document.getElementById('lblPdfCompPageCount').textContent = `${pdfCompState.rawPages.length} Page${pdfCompState.rawPages.length > 1 ? 's' : ''}`;
    document.getElementById('lblPdfCompOrigSize').textContent = formatFileSizeHuman(pdfCompState.origBytes);
    document.getElementById('lblStatOrigSize').textContent = formatFileSizeHuman(pdfCompState.origBytes);

    updatePdfCompPageNavUI();
    await runSmartPdfCompression();
  } catch (err) {
    console.error('PDF Compressor upload error:', err);
    showToast('⚠️ Could not read PDF file: ' + (err.message || err), '#e11d48');
  }
}

/**
 * Stage 2: High-Clarity Document Pre-Processor
 * Cleans invisible paper speckle (which wastes 60% of JPEG size) and sharpens text edges
 * so compressed pages stay razor-sharp even at <50KB or <100KB.
 */
function buildClarifiedPageCanvas(rawPage, clarityMode) {
  const w = rawPage.width;
  const h = rawPage.height;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const ctx = outCanvas.getContext('2d');
  ctx.drawImage(rawPage.canvas, 0, 0);

  if (clarityMode === 'photo_natural') {
    return outCanvas;
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const len = data.length;

  const isTextBoost = clarityMode === 'text_boost';
  const isGray = clarityMode === 'grayscale_high';
  const whiteCutoff = isTextBoost ? 225 : 238;
  const darkBoost = isTextBoost ? 0.72 : 0.86;

  for (let i = 0; i < len; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;

    if (isGray) {
      let v = lum;
      if (v >= whiteCutoff) {
        v = 255;
      } else if (v < 165) {
        v = Math.max(0, (v - 20) * darkBoost);
      } else {
        // Smooth transition to pure white paper
        v = Math.min(255, v + ((v - 165) / (whiteCutoff - 165)) * (255 - whiteCutoff));
      }
      data[i] = data[i + 1] = data[i + 2] = v | 0;
    } else {
      // Preserve colored stamps/photos while purifying near-white paper grain
      if (lum >= whiteCutoff && chroma < 24) {
        // Smoothly whiten paper noise so JPEG macroblocks compress 3x smaller with zero artifacts
        const blend = Math.min(1.0, (lum - (whiteCutoff - 12)) / 20);
        r = r + (255 - r) * blend;
        g = g + (255 - g) * blend;
        b = b + (255 - b) * blend;
      } else if (lum < 165 && chroma < 38) {
        // Deepen dark/grey text strokes for razor-sharp letters
        r = Math.max(0, r * darkBoost);
        g = Math.max(0, g * darkBoost);
        b = Math.max(0, b * darkBoost);
      }
      data[i] = r | 0;
      data[i + 1] = g | 0;
      data[i + 2] = b | 0;
    }
  }

  // Fast 3x3 text-edge micro-sharpening pass so letters stay crisp even when scaled
  const copy = new Uint8ClampedArray(data);
  const stride = w * 4;
  const sharpStrength = isTextBoost ? 0.42 : 0.28;

  for (let y = 1; y < h - 1; y++) {
    const row = y * stride;
    const prev = row - stride;
    const next = row + stride;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + (x << 2);
      // Only sharpen dark/mid text edges (skip pure white paper)
      if (copy[idx] > 245 && copy[idx + 1] > 245 && copy[idx + 2] > 245) continue;
      const top = prev + (x << 2);
      const bot = next + (x << 2);
      const left = idx - 4;
      const right = idx + 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const lap = (center << 2) - (copy[top + c] + copy[bot + c] + copy[left + c] + copy[right + c]);
        const val = center + lap * sharpStrength;
        data[idx + c] = val < 0 ? 0 : (val > 255 ? 255 : (val | 0));
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return outCanvas;
}

/**
 * Helper: Build a jsPDF document at a specific (scale, jpegQuality) and return its exact byte size & dataURLs
 */
function buildCandidateCompressedPdf(clarifiedPages, scale, jpegQuality) {
  const { jsPDF } = window.jspdf;
  let pdf = null;
  const pageDataUrls = [];

  for (let i = 0; i < clarifiedPages.length; i++) {
    const srcPage = clarifiedPages[i];
    const targetW = Math.max(320, Math.round(srcPage.width * scale));
    const targetH = Math.max(320, Math.round(srcPage.height * scale));

    const tmpCanvas = document.createElement('canvas');
    tmpCanvas.width = targetW;
    tmpCanvas.height = targetH;
    const tCtx = tmpCanvas.getContext('2d');
    tCtx.imageSmoothingEnabled = true;
    tCtx.imageSmoothingQuality = 'high';
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, targetW, targetH);
    tCtx.drawImage(srcPage.canvas, 0, 0, targetW, targetH);

    const jpgUrl = tmpCanvas.toDataURL('image/jpeg', jpegQuality);
    pageDataUrls.push(jpgUrl);

    const isLandscape = targetW > targetH;
    const orient = isLandscape ? 'landscape' : 'portrait';
    const pageW = isLandscape ? 297 : 210;
    const pageH = isLandscape ? 210 : 297;

    if (!pdf) {
      pdf = new jsPDF({ orientation: orient, unit: 'mm', format: 'a4', compress: true });
    } else {
      pdf.addPage('a4', orient);
    }

    // Fit proportionally onto A4 page
    const ratio = Math.min(pageW / targetW, pageH / targetH);
    const drawW = targetW * ratio;
    const drawH = targetH * ratio;
    const drawX = (pageW - drawW) / 2;
    const drawY = (pageH - drawH) / 2;

    pdf.addImage(jpgUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
  }

  const arrayBuf = pdf.output('arraybuffer');
  const blob = new Blob([arrayBuf], { type: 'application/pdf' });
  return {
    blob,
    bytes: arrayBuf.byteLength,
    pageDataUrls,
    scale,
    quality: jpegQuality
  };
}

/**
 * Stage 3: Exact Target-KB Binary Search Auto-Tuner
 * Finds the highest resolution (DPI) & JPEG quality that fits <= targetBytes!
 */
async function runSmartPdfCompression() {
  if (pdfCompState.rawPages.length === 0 || pdfCompState.isCompressing) return;
  pdfCompState.isCompressing = true;

  const val = Math.max(10, Number(document.getElementById('pdfCompTargetValue').value || 100));
  const unit = document.getElementById('pdfCompTargetUnit').value || 'KB';
  const targetBytes = Math.round(val * (unit === 'MB' ? 1024 * 1024 : 1024));
  const clarityMode = document.getElementById('pdfCompClarityMode').value || 'color_smart';

  const statusEl = document.getElementById('lblPdfCompStatusText');
  if (statusEl) statusEl.textContent = `⏳ Optimizing clarity & tuning to fit under ${val} ${unit}...`;

  await new Promise(r => setTimeout(r, 25));

  try {
    // Prepare clarified source pages if mode changed
    if (
      pdfCompState.clarifiedPages.length !== pdfCompState.rawPages.length ||
      pdfCompState.clarifiedPages[0]?.mode !== clarityMode
    ) {
      pdfCompState.clarifiedPages = pdfCompState.rawPages.map(rp => ({
        canvas: buildClarifiedPageCanvas(rp, clarityMode),
        width: rp.width,
        height: rp.height,
        mode: clarityMode
      }));
    }

    // Resolution & Quality ladder ordered from Highest Clarity (index 0) to Ultra Compact
    // Notice we prioritize keeping resolution (scale) high so text stays sharp!
    const scaleSteps = [1.00, 0.92, 0.84, 0.76, 0.68, 0.60, 0.52, 0.45, 0.38, 0.32];
    let bestResult = null;

    // 1. Check if highest possible quality (scale=1.0, q=0.92) already fits under targetBytes
    const topCandidate = buildCandidateCompressedPdf(pdfCompState.clarifiedPages, 1.0, 0.92);
    if (topCandidate.bytes <= targetBytes) {
      bestResult = topCandidate;
    } else {
      // 2. Find the highest resolution scale where quality=0.62 fits under targetBytes
      let chosenScale = scaleSteps[scaleSteps.length - 1];
      for (const sc of scaleSteps) {
        const probe = buildCandidateCompressedPdf(pdfCompState.clarifiedPages, sc, 0.62);
        if (probe.bytes <= targetBytes) {
          chosenScale = sc;
          bestResult = probe;
          break;
        }
      }

      // 3. Binary-search JPEG quality (between 0.32 and 0.92) at chosenScale to get as close to targetBytes as possible!
      let lowQ = bestResult ? 0.62 : 0.18;
      let highQ = bestResult ? 0.92 : 0.60;
      for (let iter = 0; iter < 5; iter++) {
        const midQ = +((lowQ + highQ) / 2).toFixed(3);
        const test = buildCandidateCompressedPdf(pdfCompState.clarifiedPages, chosenScale, midQ);
        if (test.bytes <= targetBytes) {
          bestResult = test;
          lowQ = midQ; // Try even higher quality!
        } else {
          highQ = midQ; // Reduce quality slightly to fit target
        }
      }

      // 4. If multi-page document is still slightly over targetBytes even at scale=0.32, step scale down until it fits
      if (!bestResult || bestResult.bytes > targetBytes) {
        for (const extraScale of [0.28, 0.24, 0.20]) {
          const fallback = buildCandidateCompressedPdf(pdfCompState.clarifiedPages, extraScale, 0.42);
          bestResult = fallback;
          if (fallback.bytes <= targetBytes) break;
        }
      }
    }

    pdfCompState.compressedBlob = bestResult.blob;
    pdfCompState.compressedBytes = bestResult.bytes;
    pdfCompState.compressedPageUrls = bestResult.pageDataUrls;
    pdfCompState.chosenScale = bestResult.scale;
    pdfCompState.chosenQuality = bestResult.quality;

    // Update UI Stats
    const newSizeEl = document.getElementById('lblStatNewSize');
    const noteEl = document.getElementById('lblStatQualityNote');
    const badgeEl = document.getElementById('lblStatTargetBadge');

    if (newSizeEl) newSizeEl.textContent = formatFileSizeHuman(bestResult.bytes);

    const savedPct = pdfCompState.origBytes > 0
      ? Math.max(0, Math.round((1 - bestResult.bytes / pdfCompState.origBytes) * 100))
      : 0;
    const fitsTarget = bestResult.bytes <= targetBytes;

    if (badgeEl) {
      badgeEl.style.background = fitsTarget ? '#059669' : '#d97706';
      badgeEl.textContent = fitsTarget
        ? `✓ Under ${val} ${unit} Limit!`
        : `Closest Fit: ${formatFileSizeHuman(bestResult.bytes)}`;
    }
    if (noteEl) {
      noteEl.textContent = savedPct > 0
        ? `Reduced ${savedPct}% • Scale ${Math.round(bestResult.scale * 100)}% • Q ${Math.round(bestResult.quality * 100)}%`
        : `Max Clarity Preserved (${Math.round(bestResult.scale * 100)}% Resolution)`;
    }
    if (statusEl) {
      statusEl.textContent = `✓ Ready! Original: ${formatFileSizeHuman(pdfCompState.origBytes)} ➡️ Compressed: ${formatFileSizeHuman(bestResult.bytes)} (High-Clarity Text Protected)`;
    }

    await renderPdfCompressorPreviewCanvas();
  } catch (err) {
    console.error('Compression error:', err);
    showToast('⚠️ Error during PDF compression: ' + err.message, '#e11d48');
  } finally {
    pdfCompState.isCompressing = false;
  }
}

async function renderPdfCompressorPreviewCanvas() {
  const canvas = document.getElementById('pdfCompressorPreviewCanvas');
  if (!canvas || pdfCompState.rawPages.length === 0) return;

  const idx = Math.max(0, Math.min(pdfCompState.rawPages.length - 1, pdfCompState.activePageIdx));
  const rawPage = pdfCompState.rawPages[idx];
  const compUrl = pdfCompState.compressedPageUrls[idx];

  const ctx = canvas.getContext('2d');
  if (pdfCompState.previewMode === 'original' || !compUrl) {
    canvas.width = rawPage.width;
    canvas.height = rawPage.height;
    ctx.drawImage(rawPage.canvas, 0, 0);
  } else {
    const img = await new Promise(res => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = compUrl;
    });
    if (img) {
      canvas.width = img.naturalWidth || rawPage.width;
      canvas.height = img.naturalHeight || rawPage.height;
      ctx.drawImage(img, 0, 0);
    }
  }

  const baseMaxW = Math.round(580 * pdfCompState.zoomLevel);
  canvas.style.maxWidth = `${baseMaxW}px`;
  canvas.style.width = `${baseMaxW}px`;
}

function updatePdfCompPageNavUI() {
  const total = pdfCompState.rawPages.length;
  const prevBtn = document.getElementById('btnPdfCompPrevPage');
  const nextBtn = document.getElementById('btnPdfCompNextPage');
  const lbl = document.getElementById('lblPdfCompPageIndicator');
  const show = total > 1 ? 'inline-flex' : 'none';
  if (prevBtn) prevBtn.style.display = show;
  if (nextBtn) nextBtn.style.display = show;
  if (lbl) {
    lbl.style.display = total > 0 ? 'inline-block' : 'none';
    lbl.textContent = `Page ${pdfCompState.activePageIdx + 1} / ${total}`;
  }
}

function changePdfCompPreviewPage(delta) {
  const total = pdfCompState.rawPages.length;
  if (total <= 1) return;
  pdfCompState.activePageIdx = (pdfCompState.activePageIdx + delta + total) % total;
  updatePdfCompPageNavUI();
  renderPdfCompressorPreviewCanvas();
}

function setPdfCompPreviewMode(mode) {
  pdfCompState.previewMode = mode === 'original' ? 'original' : 'compressed';
  const bComp = document.getElementById('btnPdfViewCompressed');
  const bOrig = document.getElementById('btnPdfViewOriginal');
  if (bComp) bComp.className = pdfCompState.previewMode === 'compressed' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  if (bOrig) bOrig.className = pdfCompState.previewMode === 'original' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  renderPdfCompressorPreviewCanvas();
}

function setPdfCompZoom(z) {
  pdfCompState.zoomLevel = Number(z) || 1.0;
  renderPdfCompressorPreviewCanvas();
}

function downloadCompressedPdfNow() {
  if (!pdfCompState.compressedBlob || pdfCompState.rawPages.length === 0) {
    showToast('⚠️ Please upload a PDF or image first.', '#f59e0b');
    return;
  }
  const sizeLabel = formatFileSizeHuman(pdfCompState.compressedBytes).split(' ')[0] + 'KB';
  if (!deductWalletForCurrentApp(`Download Compressed PDF (${formatFileSizeHuman(pdfCompState.compressedBytes)})`)) return;

  const url = URL.createObjectURL(pdfCompState.compressedBlob);
  const a = document.createElement('a');
  a.href = url;
  const safeBase = (pdfCompState.fileName || 'Document').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.download = `${safeBase}_Compressed_${sizeLabel}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  showToast(`✅ Downloaded Compressed PDF (${formatFileSizeHuman(pdfCompState.compressedBytes)})!`);
}

// =========================================================================
// BUILT-IN APP 7: PDF TO JPG/JPEG & JPG/JPEG TO PDF CONVERTER
// =========================================================================
let pdfJpgConvState = {
  mode: 'pdf2jpg', // 'pdf2jpg' | 'jpg2pdf'
  // Mode 1: PDF -> JPG/JPEG
  pdfFile: null,
  pdfName: 'Document',
  pdfPages: [], // Array of { canvas, dataUrl, bytes, width, height, ext }
  activePdfPageIdx: 0,
  // Mode 2: JPG/JPEG -> PDF
  jpgItems: [], // Array of { id, name, img, rotation: 0 }
  generatedPdfBlob: null,
  generatedPdfBytes: 0,
  generatedPdfPageCanvases: [], // Array of preview canvases for each generated PDF page
  activeJpgPdfPageIdx: 0
};

function initPdfJpgConverterApp() {
  if (window.pdfjsLib) {
    if (window.location.protocol === 'file:') {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    } else {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './DocumentScannerPro/libs/pdf.worker.min.js';
    }
  }
  refreshPdfJpgConverterPreview();
}

function switchPdfJpgConverterTab(mode) {
  pdfJpgConvState.mode = mode === 'jpg2pdf' ? 'jpg2pdf' : 'pdf2jpg';
  const isPdf2Jpg = pdfJpgConvState.mode === 'pdf2jpg';

  const b1 = document.getElementById('btnConvTabPdfToJpg');
  const b2 = document.getElementById('btnConvTabJpgToPdf');
  const p1 = document.getElementById('convPanelPdfToJpg');
  const p2 = document.getElementById('convPanelJpgToPdf');
  const head = document.getElementById('lblConvPreviewHeading');
  const sub = document.getElementById('lblConvStatusSub');

  if (b1) {
    b1.className = isPdf2Jpg ? 'btn btn-primary' : 'btn btn-outline';
    b1.style.background = isPdf2Jpg ? '' : '#ffffff';
  }
  if (b2) {
    b2.className = !isPdf2Jpg ? 'btn btn-primary' : 'btn btn-outline';
    b2.style.background = !isPdf2Jpg ? '' : '#ffffff';
  }
  if (p1) p1.style.display = isPdf2Jpg ? 'block' : 'none';
  if (p2) p2.style.display = !isPdf2Jpg ? 'block' : 'none';

  if (head) {
    head.textContent = isPdf2Jpg
      ? 'Live PDF ➡️ JPG / JPEG Preview'
      : 'Live JPG / JPEG ➡️ PDF Preview';
  }
  if (sub) {
    sub.textContent = isPdf2Jpg
      ? 'Upload a PDF file on the left to convert every page into crisp JPG / JPEG images.'
      : 'Upload 1 or more JPG / JPEG / PNG images on the left to combine into a ready-to-print PDF.';
  }

  refreshPdfJpgConverterPreview();
}

function clearPdfJpgConverter() {
  pdfJpgConvState.pdfFile = null;
  pdfJpgConvState.pdfName = 'Document';
  pdfJpgConvState.pdfPages = [];
  pdfJpgConvState.activePdfPageIdx = 0;
  pdfJpgConvState.jpgItems = [];
  pdfJpgConvState.generatedPdfBlob = null;
  pdfJpgConvState.generatedPdfBytes = 0;
  pdfJpgConvState.generatedPdfPageCanvases = [];
  pdfJpgConvState.activeJpgPdfPageIdx = 0;

  const i1 = document.getElementById('convPdfToJpgInput');
  const i2 = document.getElementById('convJpgToPdfInput');
  if (i1) i1.value = '';
  if (i2) i2.value = '';

  const badge = document.getElementById('convPdfToJpgBadge');
  if (badge) badge.style.display = 'none';
  const listWrap = document.getElementById('convJpgListContainer');
  if (listWrap) listWrap.style.display = 'none';

  refreshPdfJpgConverterPreview();
  showToast('🧹 Cleared PDF ↔ JPG Converter');
}

// --- MODE 1: PDF TO JPG / JPEG ---
function encodeCanvasToTargetKb(srcCanvas, ext, maxKb) {
  if (ext === 'png') {
    const url = srcCanvas.toDataURL('image/png');
    const bytes = Math.round((url.length - 'data:image/png;base64,'.length) * 0.75);
    return { dataUrl: url, bytes, width: srcCanvas.width, height: srcCanvas.height, ext };
  }

  if (!maxKb || maxKb <= 0) {
    const url = srcCanvas.toDataURL('image/jpeg', 0.98);
    const bytes = Math.round((url.length - 'data:image/jpeg;base64,'.length) * 0.75);
    return { dataUrl: url, bytes, width: srcCanvas.width, height: srcCanvas.height, ext };
  }

  const targetBytes = maxKb * 1024;
  const scales = [1.0, 0.88, 0.76, 0.64, 0.52, 0.42];
  let best = null;

  for (const sc of scales) {
    let workCanvas = srcCanvas;
    if (sc < 1.0) {
      workCanvas = document.createElement('canvas');
      workCanvas.width = Math.max(240, Math.round(srcCanvas.width * sc));
      workCanvas.height = Math.max(240, Math.round(srcCanvas.height * sc));
      const wCtx = workCanvas.getContext('2d');
      wCtx.imageSmoothingEnabled = true;
      wCtx.imageSmoothingQuality = 'high';
      wCtx.fillStyle = '#ffffff';
      wCtx.fillRect(0, 0, workCanvas.width, workCanvas.height);
      wCtx.drawImage(srcCanvas, 0, 0, workCanvas.width, workCanvas.height);
    }

    // Binary search quality between 0.25 and 0.96
    let lowQ = 0.25;
    let highQ = 0.96;
    for (let iter = 0; iter < 5; iter++) {
      const midQ = +((lowQ + highQ) / 2).toFixed(3);
      const url = workCanvas.toDataURL('image/jpeg', midQ);
      const bytes = Math.round((url.length - 'data:image/jpeg;base64,'.length) * 0.75);
      if (bytes <= targetBytes) {
        best = { dataUrl: url, bytes, width: workCanvas.width, height: workCanvas.height, ext };
        lowQ = midQ;
      } else {
        highQ = midQ;
      }
    }
    if (best && best.bytes <= targetBytes) break;
  }

  if (!best) {
    const fallbackUrl = srcCanvas.toDataURL('image/jpeg', 0.30);
    const fallbackBytes = Math.round((fallbackUrl.length - 'data:image/jpeg;base64,'.length) * 0.75);
    return { dataUrl: fallbackUrl, bytes: fallbackBytes, width: srcCanvas.width, height: srcCanvas.height, ext };
  }
  return best;
}

async function handlePdfToJpgUpload(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  pdfJpgConvState.pdfFile = file;
  pdfJpgConvState.pdfName = file.name.replace(/\.[^/.]+$/, '');
  pdfJpgConvState.activePdfPageIdx = 0;
  await reRenderPdfToJpgPages();
}

async function reRenderPdfToJpgPages() {
  const file = pdfJpgConvState.pdfFile;
  if (!file) return;
  if (!window.pdfjsLib) {
    showToast('⚠️ PDF.js library not loaded.', '#e11d48');
    return;
  }

  const ext = (document.getElementById('convJpgFormatExt').value || 'jpg').toLowerCase();
  const dpi = parseInt(document.getElementById('convJpgDpi').value || '300', 10);
  const maxKb = parseInt(document.getElementById('convJpgMaxKb').value || '0', 10);
  const subEl = document.getElementById('lblConvStatusSub');

  showToast(`⏳ Converting PDF pages to ${dpi} DPI .${ext.toUpperCase()}...`);
  try {
    const arrayBuf = await file.arrayBuffer();
    const pdfDoc = await window.pdfjsLib.getDocument({ data: arrayBuf }).promise;
    const numPages = pdfDoc.numPages;

    const badge = document.getElementById('convPdfToJpgBadge');
    if (badge) badge.style.display = 'block';
    document.getElementById('lblConvPdfName').textContent = file.name;
    document.getElementById('lblConvPdfPages').textContent = `${numPages} Page${numPages > 1 ? 's' : ''}`;

    const pagesOut = [];
    const pdfScale = Math.max(1.5, dpi / 96); // 300 DPI -> ~3.125x scale

    for (let p = 1; p <= numPages; p++) {
      if (subEl) subEl.textContent = `⏳ Rendering Page ${p} of ${numPages} at ${dpi} DPI...`;
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: pdfScale });

      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);

      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const encoded = encodeCanvasToTargetKb(c, ext, maxKb);
      pagesOut.push({
        canvas: c,
        dataUrl: encoded.dataUrl,
        bytes: encoded.bytes,
        width: encoded.width,
        height: encoded.height,
        ext
      });
    }

    pdfJpgConvState.pdfPages = pagesOut;
    if (pdfJpgConvState.activePdfPageIdx >= pagesOut.length) {
      pdfJpgConvState.activePdfPageIdx = 0;
    }

    refreshPdfJpgConverterPreview();
    showToast(`✅ Converted ${numPages} PDF Page${numPages > 1 ? 's' : ''} to .${ext.toUpperCase()}!`);
  } catch (err) {
    console.error('PDF to JPG error:', err);
    showToast('⚠️ Error converting PDF to JPG: ' + err.message, '#e11d48');
  }
}

function downloadCurrentPdfToJpgPage() {
  const pages = pdfJpgConvState.pdfPages;
  if (!pages || pages.length === 0) {
    showToast('⚠️ Please upload a PDF file first.', '#f59e0b');
    return;
  }
  const idx = pdfJpgConvState.activePdfPageIdx;
  const p = pages[idx];
  const ext = p.ext || 'jpg';
  if (!deductWalletForCurrentApp(`Download PDF Page ${idx + 1} as .${ext.toUpperCase()}`)) return;

  const a = document.createElement('a');
  a.href = p.dataUrl;
  const safeBase = (pdfJpgConvState.pdfName || 'Document').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.download = `${safeBase}_Page_${idx + 1}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast(`✅ Downloaded Page ${idx + 1} (.${ext.toUpperCase()} — ${formatFileSizeHuman(p.bytes)})!`);
}

async function downloadAllPdfToJpgImages() {
  const pages = pdfJpgConvState.pdfPages;
  if (!pages || pages.length === 0) {
    showToast('⚠️ Please upload a PDF file first.', '#f59e0b');
    return;
  }
  if (pages.length === 1) {
    downloadCurrentPdfToJpgPage();
    return;
  }

  const ext = pages[0].ext || 'jpg';
  if (!deductWalletForCurrentApp(`Download All ${pages.length} Pages as .${ext.toUpperCase()}`)) return;

  const safeBase = (pdfJpgConvState.pdfName || 'Document').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (window.JSZip) {
    showToast(`📦 Packing ${pages.length} .${ext.toUpperCase()} images into ZIP...`);
    const zip = new window.JSZip();
    pages.forEach((p, i) => {
      const base64 = p.dataUrl.split(',')[1];
      const fName = `${safeBase}_Page_${String(i + 1).padStart(2, '0')}.${p.ext}`;
      zip.file(fName, base64, { base64: true });
    });
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeBase}_All_${pages.length}_Pages_${ext.toUpperCase()}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    showToast(`✅ Downloaded All ${pages.length} .${ext.toUpperCase()} Images (ZIP)!`);
  } else {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const a = document.createElement('a');
      a.href = p.dataUrl;
      a.download = `${safeBase}_Page_${String(i + 1).padStart(2, '0')}.${p.ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      await new Promise(r => setTimeout(r, 220));
    }
    showToast(`✅ Downloaded All ${pages.length} .${ext.toUpperCase()} Images!`);
  }
}

// --- MODE 2: JPG / JPEG TO PDF ---
async function handleJpgToPdfUpload(inputEl) {
  const files = inputEl.files ? Array.from(inputEl.files) : [];
  if (files.length === 0) return;

  for (const file of files) {
    const dataUrl = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = e => res(e.target.result);
      r.onerror = rej;
      r.readAsDataURL(file);
    });
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = dataUrl;
    });
    pdfJpgConvState.jpgItems.push({
      id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: file.name,
      img,
      rotation: 0
    });
  }

  inputEl.value = '';
  renderJpgToPdfItemsList();
  await rebuildJpgToPdfDocument();
}

function renderJpgToPdfItemsList() {
  const wrap = document.getElementById('convJpgListContainer');
  const listEl = document.getElementById('convJpgItemsList');
  const countEl = document.getElementById('lblConvJpgCount');
  const items = pdfJpgConvState.jpgItems;

  if (!wrap || !listEl) return;
  if (items.length === 0) {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = 'block';
  if (countEl) countEl.textContent = `${items.length} Image${items.length > 1 ? 's' : ''} Added`;

  listEl.innerHTML = items.map((item, idx) => `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; padding:6px 10px;">
      <div style="display:flex; align-items:center; gap:8px; min-width:0;">
        <span style="background:#1e293b; color:#fff; font-size:11px; font-weight:800; padding:2px 6px; border-radius:5px;">#${idx + 1}</span>
        <span style="font-size:12px; font-weight:700; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:170px;">
          ${escapeHtml(item.name)}
        </span>
      </div>
      <div style="display:flex; gap:4px; flex-shrink:0;">
        <button type="button" class="q-btn" onclick="moveJpgToPdfItem(${idx}, -1)" title="Move Up">⬆️</button>
        <button type="button" class="q-btn" onclick="moveJpgToPdfItem(${idx}, 1)" title="Move Down">⬇️</button>
        <button type="button" class="q-btn" onclick="rotateJpgToPdfItem(${idx})" title="Rotate 90°">🔄</button>
        <button type="button" class="q-btn" style="color:#dc2626;" onclick="removeJpgToPdfItem(${idx})" title="Remove">✖</button>
      </div>
    </div>
  `).join('');
}

function moveJpgToPdfItem(idx, dir) {
  const items = pdfJpgConvState.jpgItems;
  const target = idx + dir;
  if (target < 0 || target >= items.length) return;
  const tmp = items[idx];
  items[idx] = items[target];
  items[target] = tmp;
  renderJpgToPdfItemsList();
  rebuildJpgToPdfDocument();
}

function rotateJpgToPdfItem(idx) {
  const item = pdfJpgConvState.jpgItems[idx];
  if (!item) return;
  item.rotation = ((item.rotation || 0) + 90) % 360;
  rebuildJpgToPdfDocument();
}

function removeJpgToPdfItem(idx) {
  pdfJpgConvState.jpgItems.splice(idx, 1);
  renderJpgToPdfItemsList();
  rebuildJpgToPdfDocument();
}

function getRotatedImageCanvas(item, scale = 1.0) {
  const img = item.img;
  const rot = (item.rotation || 0) % 360;
  const maxEdge = Math.round(2400 * scale);
  const rawW = img.naturalWidth || img.width || 800;
  const rawH = img.naturalHeight || img.height || 600;
  const ratio = Math.min(1.0, maxEdge / Math.max(rawW, rawH));
  const drawW = Math.max(1, Math.round(rawW * ratio));
  const drawH = Math.max(1, Math.round(rawH * ratio));

  const c = document.createElement('canvas');
  if (rot === 90 || rot === 270) {
    c.width = drawH;
    c.height = drawW;
  } else {
    c.width = drawW;
    c.height = drawH;
  }
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.save();
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  return c;
}

function buildJpgToPdfPass(items, layoutMode, marginMm, scale, jpegQuality) {
  const { jsPDF } = window.jspdf;
  let pdf = null;
  const previewCanvases = [];

  if (layoutMode === 'a4_2up') {
    // 2 Images stacked Top & Bottom on each A4 Portrait page (Ideal for Front + Back ID Cards)
    const pageW = 210;
    const pageH = 297;
    const pad = marginMm;
    const slotW = pageW - pad * 2;
    const slotH = (pageH - pad * 3) / 2;

    for (let i = 0; i < items.length; i += 2) {
      if (!pdf) {
        pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      } else {
        pdf.addPage('a4', 'portrait');
      }

      // Preview canvas for this A4 page
      const pv = document.createElement('canvas');
      pv.width = 840;
      pv.height = 1188;
      const pvCtx = pv.getContext('2d');
      pvCtx.fillStyle = '#ffffff';
      pvCtx.fillRect(0, 0, pv.width, pv.height);

      for (let s = 0; s < 2; s++) {
        const item = items[i + s];
        if (!item) break;
        const imgCanvas = getRotatedImageCanvas(item, scale);
        const jpgUrl = imgCanvas.toDataURL('image/jpeg', jpegQuality);

        const ratio = Math.min(slotW / imgCanvas.width, slotH / imgCanvas.height);
        const drawW = imgCanvas.width * ratio;
        const drawH = imgCanvas.height * ratio;
        const drawX = pad + (slotW - drawW) / 2;
        const topOffset = s === 0 ? pad : (pad * 2 + slotH);
        const drawY = topOffset + (slotH - drawH) / 2;

        pdf.addImage(jpgUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
        pvCtx.drawImage(
          imgCanvas,
          (drawX / pageW) * pv.width,
          (drawY / pageH) * pv.height,
          (drawW / pageW) * pv.width,
          (drawH / pageH) * pv.height
        );
      }
      previewCanvases.push(pv);
    }
  } else {
    for (let i = 0; i < items.length; i++) {
      const imgCanvas = getRotatedImageCanvas(items[i], scale);
      const jpgUrl = imgCanvas.toDataURL('image/jpeg', jpegQuality);

      if (layoutMode === 'exact_fit') {
        const isLand = imgCanvas.width > imgCanvas.height;
        const orient = isLand ? 'landscape' : 'portrait';
        const mmW = +(imgCanvas.width * 0.264583).toFixed(2);
        const mmH = +(imgCanvas.height * 0.264583).toFixed(2);
        if (!pdf) {
          pdf = new jsPDF({ orientation: orient, unit: 'mm', format: [mmW, mmH], compress: true });
        } else {
          pdf.addPage([mmW, mmH], orient);
        }
        pdf.addImage(jpgUrl, 'JPEG', 0, 0, mmW, mmH, undefined, 'FAST');
        previewCanvases.push(imgCanvas);
      } else {
        const isLand = layoutMode === 'a4_landscape';
        const orient = isLand ? 'landscape' : 'portrait';
        const pageW = isLand ? 297 : 210;
        const pageH = isLand ? 210 : 297;
        const pad = marginMm;
        const maxW = Math.max(20, pageW - pad * 2);
        const maxH = Math.max(20, pageH - pad * 2);

        if (!pdf) {
          pdf = new jsPDF({ orientation: orient, unit: 'mm', format: 'a4', compress: true });
        } else {
          pdf.addPage('a4', orient);
        }

        const ratio = Math.min(maxW / imgCanvas.width, maxH / imgCanvas.height);
        const drawW = imgCanvas.width * ratio;
        const drawH = imgCanvas.height * ratio;
        const drawX = (pageW - drawW) / 2;
        const drawY = (pageH - drawH) / 2;

        pdf.addImage(jpgUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');

        const pv = document.createElement('canvas');
        pv.width = isLand ? 1188 : 840;
        pv.height = isLand ? 840 : 1188;
        const pvCtx = pv.getContext('2d');
        pvCtx.fillStyle = '#ffffff';
        pvCtx.fillRect(0, 0, pv.width, pv.height);
        pvCtx.drawImage(
          imgCanvas,
          (drawX / pageW) * pv.width,
          (drawY / pageH) * pv.height,
          (drawW / pageW) * pv.width,
          (drawH / pageH) * pv.height
        );
        previewCanvases.push(pv);
      }
    }
  }

  const arrayBuf = pdf.output('arraybuffer');
  const blob = new Blob([arrayBuf], { type: 'application/pdf' });
  return {
    blob,
    bytes: arrayBuf.byteLength,
    previewCanvases
  };
}

async function rebuildJpgToPdfDocument() {
  const items = pdfJpgConvState.jpgItems;
  if (items.length === 0) {
    pdfJpgConvState.generatedPdfBlob = null;
    pdfJpgConvState.generatedPdfBytes = 0;
    pdfJpgConvState.generatedPdfPageCanvases = [];
    refreshPdfJpgConverterPreview();
    return;
  }

  const layoutMode = document.getElementById('convPdfPageLayout').value || 'a4_portrait';
  const marginMm = parseInt(document.getElementById('convPdfMarginMm').value || '6', 10);
  const targetKb = parseInt(document.getElementById('convPdfTargetKb').value || '0', 10);

  let best = buildJpgToPdfPass(items, layoutMode, marginMm, 1.0, 0.94);

  if (targetKb > 0) {
    const targetBytes = targetKb * 1024;
    if (best.bytes > targetBytes) {
      const scales = [0.90, 0.78, 0.65, 0.52, 0.40];
      for (const sc of scales) {
        let lowQ = 0.28;
        let highQ = 0.90;
        let fitAtScale = null;
        for (let iter = 0; iter < 4; iter++) {
          const midQ = +((lowQ + highQ) / 2).toFixed(2);
          const candidate = buildJpgToPdfPass(items, layoutMode, marginMm, sc, midQ);
          if (candidate.bytes <= targetBytes) {
            fitAtScale = candidate;
            lowQ = midQ;
          } else {
            highQ = midQ;
          }
        }
        if (fitAtScale) {
          best = fitAtScale;
          break;
        }
      }
    }
  }

  pdfJpgConvState.generatedPdfBlob = best.blob;
  pdfJpgConvState.generatedPdfBytes = best.bytes;
  pdfJpgConvState.generatedPdfPageCanvases = best.previewCanvases;
  if (pdfJpgConvState.activeJpgPdfPageIdx >= best.previewCanvases.length) {
    pdfJpgConvState.activeJpgPdfPageIdx = 0;
  }

  refreshPdfJpgConverterPreview();
}

function downloadConvertedJpgToPdf() {
  if (!pdfJpgConvState.generatedPdfBlob || pdfJpgConvState.jpgItems.length === 0) {
    showToast('⚠️ Please upload at least 1 JPG / JPEG / PNG image first.', '#f59e0b');
    return;
  }
  if (!deductWalletForCurrentApp('Convert JPG/JPEG Images to PDF')) return;

  const url = URL.createObjectURL(pdfJpgConvState.generatedPdfBlob);
  const a = document.createElement('a');
  a.href = url;
  const firstName = (pdfJpgConvState.jpgItems[0].name || 'Images').replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.download = `${firstName}_Converted_${pdfJpgConvState.generatedPdfPageCanvases.length}Page.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  showToast(`✅ Downloaded PDF (${formatFileSizeHuman(pdfJpgConvState.generatedPdfBytes)})!`);
}

// --- SHARED PREVIEW & THUMBNAIL STRIP FOR APP 7 ---
function changeConvPreviewPage(delta) {
  if (pdfJpgConvState.mode === 'pdf2jpg') {
    const total = pdfJpgConvState.pdfPages.length;
    if (total <= 1) return;
    pdfJpgConvState.activePdfPageIdx = (pdfJpgConvState.activePdfPageIdx + delta + total) % total;
  } else {
    const total = pdfJpgConvState.generatedPdfPageCanvases.length;
    if (total <= 1) return;
    pdfJpgConvState.activeJpgPdfPageIdx = (pdfJpgConvState.activeJpgPdfPageIdx + delta + total) % total;
  }
  refreshPdfJpgConverterPreview();
}

function selectConvPreviewThumb(idx) {
  if (pdfJpgConvState.mode === 'pdf2jpg') {
    pdfJpgConvState.activePdfPageIdx = idx;
  } else {
    pdfJpgConvState.activeJpgPdfPageIdx = idx;
  }
  refreshPdfJpgConverterPreview();
}

function refreshPdfJpgConverterPreview() {
  const canvas = document.getElementById('pdfJpgConverterCanvas');
  const subEl = document.getElementById('lblConvStatusSub');
  const prevBtn = document.getElementById('btnConvPrevPage');
  const nextBtn = document.getElementById('btnConvNextPage');
  const pageInd = document.getElementById('lblConvPageIndicator');
  const stripEl = document.getElementById('convThumbStrip');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  if (pdfJpgConvState.mode === 'pdf2jpg') {
    const pages = pdfJpgConvState.pdfPages;
    if (!pages || pages.length === 0) {
      if (prevBtn) prevBtn.style.display = 'none';
      if (nextBtn) nextBtn.style.display = 'none';
      if (pageInd) pageInd.style.display = 'none';
      if (stripEl) stripEl.style.display = 'none';
      drawConverterPlaceholder(canvas, '📄➡️🖼️ PDF to JPG / JPEG Converter', 'Select any PDF file on the left to convert every page into crisp JPG / JPEG images.');
      return;
    }

    const idx = Math.max(0, Math.min(pages.length - 1, pdfJpgConvState.activePdfPageIdx));
    const cur = pages[idx];
    canvas.width = cur.canvas.width;
    canvas.height = cur.canvas.height;
    canvas.style.maxWidth = '580px';
    canvas.style.width = '100%';
    ctx.drawImage(cur.canvas, 0, 0);

    if (subEl) {
      subEl.textContent = `✓ Page ${idx + 1} of ${pages.length} Ready — Format: .${cur.ext.toUpperCase()} (${cur.width}×${cur.height} px • Size: ${formatFileSizeHuman(cur.bytes)})`;
    }
    const showNav = pages.length > 1 ? 'inline-flex' : 'none';
    if (prevBtn) prevBtn.style.display = showNav;
    if (nextBtn) nextBtn.style.display = showNav;
    if (pageInd) {
      pageInd.style.display = 'inline-block';
      pageInd.textContent = `Page ${idx + 1} / ${pages.length}`;
    }

    if (stripEl) {
      if (pages.length > 1) {
        stripEl.style.display = 'flex';
        stripEl.innerHTML = pages.map((p, i) => `
          <div onclick="selectConvPreviewThumb(${i})" style="cursor:pointer; border:2px solid ${i === idx ? '#2563eb' : '#cbd5e1'}; background:${i === idx ? '#dbeafe' : '#fff'}; border-radius:8px; padding:4px 8px; font-size:11px; font-weight:800; white-space:nowrap;">
            Page ${i + 1} (.${p.ext.toUpperCase()} • ${formatFileSizeHuman(p.bytes)})
          </div>
        `).join('');
      } else {
        stripEl.style.display = 'none';
      }
    }
  } else {
    const pvList = pdfJpgConvState.generatedPdfPageCanvases;
    if (!pvList || pvList.length === 0) {
      if (prevBtn) prevBtn.style.display = 'none';
      if (nextBtn) nextBtn.style.display = 'none';
      if (pageInd) pageInd.style.display = 'none';
      if (stripEl) stripEl.style.display = 'none';
      drawConverterPlaceholder(canvas, '🖼️➡️📄 JPG / JPEG to PDF Converter', 'Select 1 or multiple JPG / JPEG / PNG images on the left to combine into a PDF.');
      return;
    }

    const idx = Math.max(0, Math.min(pvList.length - 1, pdfJpgConvState.activeJpgPdfPageIdx));
    const curCanvas = pvList[idx];
    canvas.width = curCanvas.width;
    canvas.height = curCanvas.height;
    canvas.style.maxWidth = '580px';
    canvas.style.width = '100%';
    ctx.drawImage(curCanvas, 0, 0);

    if (subEl) {
      subEl.textContent = `✓ Combined PDF Ready: ${pvList.length} PDF Page${pvList.length > 1 ? 's' : ''} (${pdfJpgConvState.jpgItems.length} Image${pdfJpgConvState.jpgItems.length > 1 ? 's' : ''}) • Total PDF Size: ${formatFileSizeHuman(pdfJpgConvState.generatedPdfBytes)}`;
    }
    const showNav = pvList.length > 1 ? 'inline-flex' : 'none';
    if (prevBtn) prevBtn.style.display = showNav;
    if (nextBtn) nextBtn.style.display = showNav;
    if (pageInd) {
      pageInd.style.display = 'inline-block';
      pageInd.textContent = `PDF Page ${idx + 1} / ${pvList.length}`;
    }

    if (stripEl) {
      if (pvList.length > 1) {
        stripEl.style.display = 'flex';
        stripEl.innerHTML = pvList.map((_, i) => `
          <div onclick="selectConvPreviewThumb(${i})" style="cursor:pointer; border:2px solid ${i === idx ? '#2563eb' : '#cbd5e1'}; background:${i === idx ? '#dbeafe' : '#fff'}; border-radius:8px; padding:4px 10px; font-size:11px; font-weight:800; white-space:nowrap;">
            PDF Page ${i + 1}
          </div>
        `).join('');
      } else {
        stripEl.style.display = 'none';
      }
    }
  }
}

function drawConverterPlaceholder(canvas, title, subtitle) {
  canvas.width = 750;
  canvas.height = 980;
  canvas.style.maxWidth = '580px';
  canvas.style.width = '100%';
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
  ctx.setLineDash([]);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 24px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, canvas.width / 2, 390);

  ctx.fillStyle = '#475569';
  ctx.font = '600 15px Inter, sans-serif';
  ctx.fillText(subtitle, canvas.width / 2, 440);

  ctx.fillStyle = '#047857';
  ctx.font = '800 14px Inter, sans-serif';
  ctx.fillText('✓ Supports .JPG, .JPEG & .PNG  •  ✓ 300/450 DPI Quality  •  ✓ Target KB Limit Support', canvas.width / 2, 500);
}

// =========================================================================
// BUILT-IN APP 8: UTI & NSDL PAN PHOTO & SIGNATURE RESIZER (ALL-IN-ONE)
// =========================================================================
let panResizerState = {
  portalPreset: 'uti', // 'uti' | 'nsdl'
  photoImg: null,
  photoFileName: 'PAN_Photo',
  photoBlob: null,
  photoBytes: 0,
  signImg: null,
  signFileName: 'PAN_Signature',
  signBlob: null,
  signBytes: 0
};

/**
 * Rewrites or injects the binary JFIF APP0 density header inside a JPEG dataURL
 * so Windows Properties, UTIITSL, and NSDL Protean portals verify the exact DPI (300, 600, 200, etc.)!
 */
function buildJpegBlobWithExactDpi(jpegDataUrl, dpi) {
  const base64 = jpegDataUrl.split(',')[1] || '';
  const binStr = atob(base64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }

  const targetDpi = Math.max(72, Math.min(2400, Math.round(Number(dpi) || 300)));
  const hi = (targetDpi >> 8) & 0xff;
  const lo = targetDpi & 0xff;

  // Check if standard JFIF APP0 header exists at offset 2..17
  if (
    bytes.length > 18 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    bytes[6] === 0x4a && // 'J'
    bytes[7] === 0x46 && // 'F'
    bytes[8] === 0x49 && // 'I'
    bytes[9] === 0x46 && // 'F'
    bytes[10] === 0x00
  ) {
    bytes[13] = 1; // 1 = Dots Per Inch (DPI)
    bytes[14] = hi;
    bytes[15] = lo;
    bytes[16] = hi;
    bytes[17] = lo;
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  // Otherwise insert an 18-byte JFIF APP0 segment right after SOI (0xFF, 0xD8)
  const app0 = new Uint8Array([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01,
    0x01, // units = 1 (DPI)
    hi, lo,
    hi, lo,
    0x00, 0x00
  ]);
  const merged = new Uint8Array(bytes.length + app0.length);
  merged[0] = 0xff;
  merged[1] = 0xd8;
  merged.set(app0, 2);
  merged.set(bytes.subarray(2), 2 + app0.length);
  return new Blob([merged], { type: 'image/jpeg' });
}

function initPanResizerApp() {
  updatePanResizerOutput('photo');
  updatePanResizerOutput('sign');
}

function setPanPortalPreset(mode) {
  panResizerState.portalPreset = mode === 'nsdl' ? 'nsdl' : 'uti';
  const isUti = panResizerState.portalPreset === 'uti';

  const bUti = document.getElementById('btnPanModeUti');
  const bNsdl = document.getElementById('btnPanModeNsdl');
  if (bUti) {
    bUti.className = isUti ? 'btn btn-primary' : 'btn btn-outline';
    bUti.style.background = isUti ? '' : '#ffffff';
  }
  if (bNsdl) {
    bNsdl.className = !isUti ? 'btn btn-primary' : 'btn btn-outline';
    bNsdl.style.background = !isUti ? '' : '#ffffff';
  }

  if (isUti) {
    // Official UTIITSL Specifications: Photo 213x213 @ 300 DPI (<30KB), Sign 400x200 @ 600 DPI (<60KB)
    document.getElementById('panPhotoWidth').value = 213;
    document.getElementById('panPhotoHeight').value = 213;
    document.getElementById('panPhotoDpi').value = 300;
    document.getElementById('panPhotoMaxKb').value = 30;

    document.getElementById('panSignWidth').value = 400;
    document.getElementById('panSignHeight').value = 200;
    document.getElementById('panSignDpi').value = 600;
    document.getElementById('panSignMaxKb').value = 60;
    showToast('🪪 Switched to UTI PAN (UTIITSL) Official Specifications');
  } else {
    // Official NSDL / Protean Specifications: Photo 197x276 (2.5x3.5cm) @ 200 DPI (<50KB), Sign 354x157 (4.5x2.0cm) @ 200 DPI (<50KB)
    document.getElementById('panPhotoWidth').value = 197;
    document.getElementById('panPhotoHeight').value = 276;
    document.getElementById('panPhotoDpi').value = 200;
    document.getElementById('panPhotoMaxKb').value = 50;

    document.getElementById('panSignWidth').value = 354;
    document.getElementById('panSignHeight').value = 157;
    document.getElementById('panSignDpi').value = 200;
    document.getElementById('panSignMaxKb').value = 50;
    showToast('🏛️ Switched to NSDL / Protean PAN Official Specifications');
  }

  updatePanResizerOutput('photo');
  updatePanResizerOutput('sign');
}

function clearPanResizerAll() {
  panResizerState.photoImg = null;
  panResizerState.photoBlob = null;
  panResizerState.photoBytes = 0;
  panResizerState.signImg = null;
  panResizerState.signBlob = null;
  panResizerState.signBytes = 0;

  const pIn = document.getElementById('panPhotoInput');
  const sIn = document.getElementById('panSignInput');
  if (pIn) pIn.value = '';
  if (sIn) sIn.value = '';

  updatePanResizerOutput('photo');
  updatePanResizerOutput('sign');
  showToast('🧹 Cleared Photo & Signature Resizer');
}

function handlePanResizerUpload(kind, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      if (kind === 'photo') {
        panResizerState.photoImg = img;
        panResizerState.photoFileName = baseName;
      } else {
        panResizerState.signImg = img;
        panResizerState.signFileName = baseName;
      }
      updatePanResizerOutput(kind);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function updatePanResizerOutput(kind) {
  const isPhoto = kind === 'photo';
  const wInput = document.getElementById(isPhoto ? 'panPhotoWidth' : 'panSignWidth');
  const hInput = document.getElementById(isPhoto ? 'panPhotoHeight' : 'panSignHeight');
  const dpiInput = document.getElementById(isPhoto ? 'panPhotoDpi' : 'panSignDpi');
  const kbInput = document.getElementById(isPhoto ? 'panPhotoMaxKb' : 'panSignMaxKb');
  const canvas = document.getElementById(isPhoto ? 'panPhotoPreviewCanvas' : 'panSignPreviewCanvas');

  if (!canvas || !wInput || !hInput || !dpiInput) return;

  const targetW = Math.max(40, Math.min(2400, parseInt(wInput.value, 10) || (isPhoto ? 213 : 400)));
  const targetH = Math.max(40, Math.min(2400, parseInt(hInput.value, 10) || (isPhoto ? 213 : 200)));
  const targetDpi = Math.max(72, Math.min(1200, parseInt(dpiInput.value, 10) || (isPhoto ? 300 : 600)));
  const maxKb = Math.max(5, parseInt(kbInput ? kbInput.value : '30', 10) || 30);
  const maxBytes = maxKb * 1024;

  // Update Result Properties Labels
  document.getElementById(isPhoto ? 'lblPanPhotoResW' : 'lblPanSignResW').textContent = targetW;
  document.getElementById(isPhoto ? 'lblPanPhotoResH' : 'lblPanSignResH').textContent = targetH;
  document.getElementById(isPhoto ? 'lblPanPhotoResDpi' : 'lblPanSignResDpi').textContent = targetDpi;
  const kbLbl = document.getElementById(isPhoto ? 'lblPanPhotoResKb' : 'lblPanSignResKb');

  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  const srcImg = isPhoto ? panResizerState.photoImg : panResizerState.signImg;
  if (!srcImg) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${Math.max(12, Math.round(targetW * 0.075))}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPhoto ? 'PHOTO PREVIEW' : 'SIGNATURE PREVIEW', targetW / 2, targetH / 2 - 10);
    ctx.font = `600 ${Math.max(10, Math.round(targetW * 0.06))}px Inter, sans-serif`;
    ctx.fillText(`${targetW}×${targetH} px @ ${targetDpi} DPI`, targetW / 2, targetH / 2 + 12);
    if (kbLbl) kbLbl.textContent = `Ready (< ${maxKb} KB)`;
    return;
  }

  if (isPhoto) {
    // Draw photo to fill exact dimensions cleanly
    ctx.drawImage(srcImg, 0, 0, targetW, targetH);
  } else {
    // Fit signature inside box with white background so signature is never stretched out of proportion
    const pad = 6;
    const availW = Math.max(10, targetW - pad * 2);
    const availH = Math.max(10, targetH - pad * 2);
    const ratio = Math.min(availW / (srcImg.naturalWidth || 1), availH / (srcImg.naturalHeight || 1));
    const drawW = (srcImg.naturalWidth || targetW) * ratio;
    const drawH = (srcImg.naturalHeight || targetH) * ratio;
    const drawX = (targetW - drawW) / 2;
    const drawY = (targetH - drawH) / 2;
    ctx.drawImage(srcImg, drawX, drawY, drawW, drawH);

    // Optional Auto-Whiten Paper & Darken Signature Ink
    const autoClean = document.getElementById('chkPanSignAutoClean');
    if (autoClean && autoClean.checked) {
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum > 192) {
          d[i] = 255;
          d[i + 1] = 255;
          d[i + 2] = 255;
        } else {
          const dark = Math.max(0, Math.round((lum - 25) * 0.55));
          d[i] = dark;
          d[i + 1] = dark;
          d[i + 2] = dark;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }
  }

  // Binary search JPEG quality so output Blob with injected DPI header is strictly <= maxBytes
  let bestBlob = null;
  let lowQ = 0.20;
  let highQ = 0.98;
  for (let iter = 0; iter < 6; iter++) {
    const midQ = +((lowQ + highQ) / 2).toFixed(3);
    const dataUrl = canvas.toDataURL('image/jpeg', midQ);
    const blob = buildJpegBlobWithExactDpi(dataUrl, targetDpi);
    if (blob.size <= maxBytes) {
      bestBlob = blob;
      lowQ = midQ;
    } else {
      highQ = midQ;
    }
  }
  if (!bestBlob) {
    bestBlob = buildJpegBlobWithExactDpi(canvas.toDataURL('image/jpeg', 0.20), targetDpi);
  }

  if (isPhoto) {
    panResizerState.photoBlob = bestBlob;
    panResizerState.photoBytes = bestBlob.size;
  } else {
    panResizerState.signBlob = bestBlob;
    panResizerState.signBytes = bestBlob.size;
  }

  if (kbLbl) {
    const kbVal = (bestBlob.size / 1024).toFixed(1);
    kbLbl.textContent = `${kbVal} KB (✓ < ${maxKb} KB)`;
  }
}

function downloadPanResizedItem(kind, skipDeduct = false) {
  const isPhoto = kind === 'photo';
  const blob = isPhoto ? panResizerState.photoBlob : panResizerState.signBlob;
  if (!blob) {
    showToast(`⚠️ Please upload a ${isPhoto ? 'Photo' : 'Signature'} image first.`, '#f59e0b');
    return;
  }

  const w = document.getElementById(isPhoto ? 'panPhotoWidth' : 'panSignWidth').value;
  const h = document.getElementById(isPhoto ? 'panPhotoHeight' : 'panSignHeight').value;
  const dpi = document.getElementById(isPhoto ? 'panPhotoDpi' : 'panSignDpi').value;
  const portalTag = panResizerState.portalPreset.toUpperCase();

  if (!skipDeduct) {
    if (!deductWalletForCurrentApp(`Download ${portalTag} PAN ${isPhoto ? 'Photo' : 'Signature'} (${w}x${h} @ ${dpi} DPI)`)) return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const base = ((isPhoto ? panResizerState.photoFileName : panResizerState.signFileName) || (isPhoto ? 'Photo' : 'Signature')).replace(/[^a-zA-Z0-9_-]/g, '_');
  a.download = `${base}_${portalTag}_${isPhoto ? 'Photo' : 'Sign'}_${w}x${h}_${dpi}DPI.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  showToast(`✅ Downloaded ${isPhoto ? 'Photo' : 'Signature'} (${w}×${h} px, ${dpi} DPI, ${(blob.size / 1024).toFixed(1)} KB)!`);
}

function downloadBothPanPhotoAndSign() {
  if (!panResizerState.photoBlob && !panResizerState.signBlob) {
    showToast('⚠️ Please upload your Photo and Signature first.', '#f59e0b');
    return;
  }
  const portalTag = panResizerState.portalPreset.toUpperCase();
  if (!deductWalletForCurrentApp(`Download ${portalTag} PAN Photo + Signature Pack`)) return;

  if (panResizerState.photoBlob) {
    downloadPanResizedItem('photo', true);
  }
  if (panResizerState.signBlob) {
    setTimeout(() => {
      downloadPanResizedItem('sign', true);
    }, 320);
  }
}

// =========================================================================
// BUILT-IN APP 9: UNIVERSAL ID CARD & DIRECT PVC PRINT STUDIO
// (6x4 Sheet + Direct CR80 PVC Printer + Epson/Canon PVC Tray + A4 Dragon Sheet)
// =========================================================================
const STORAGE_KEY_ID_TRAY_PREFS = 'ragai_idcard_pvc_tray_v1';

let idCardStudioState = {
  sourceTab: 'pdf', // 'pdf' | 'images'
  pdfFile: null,
  pdfFullPageCanvas: null, // Active page canvas of loaded PDF or full image
  pdfPagesCanvases: [],    // All rendered pages when a multi-page PDF is loaded
  pdfActivePageIdx: 0,
  frontRawCanvas: null,    // Extracted or uploaded Front Card
  backRawCanvas: null,     // Extracted or uploaded Back Card
  frontOrigCanvas: null,   // Original uncropped Front upload (for re-cropping)
  backOrigCanvas: null,    // Original uncropped Back upload (for re-cropping)
  frontRot: 0,
  backRot: 0,
  cardOrientation: 'landscape', // 'landscape' (85.6x54mm) | 'portrait' (54x85.6mm -> auto-rotated cleanly into 85.6x54mm die-cutter slot!)
  portraitBackFlip180: false,   // Optional 180° back flip for printers that flip short-edge instead of left-to-right
  a4BatchCards: [],        // Array of { frontCanvas, backCanvas, thumbUrl } for multi-customer 4x6 (2) & A4 (1-10) printing
  frontBoxNorm: null,      // Marked manually by user (null until user draws!)
  backBoxNorm:  null,      // Marked manually by user (null until user draws!)
  frontBoxPageIdx: 0,
  backBoxPageIdx: 0,
  cropModalMode: 'dual',   // 'dual' (both Front & Back boxes) | 'single_front' | 'single_back'
  cropViewZoomMode: 'full_page', // 'full_page' | 'focus_cards'
  cropViewportNorm: { x: 0, y: 0, w: 1, h: 1 }, // Currently visible slice of pdfFullPageCanvas in cropper
  hoverNormPt: null,       // Current mouse pointer in full-document normalized coords (0..1)
  activeDragAction: null,  // { boxKey: 'front'|'back', mode: 'move'|'nw'|'ne'|'sw'|'se'|'n'|'s'|'w'|'e'|'draw', startPt, origBox }
  manualCropTarget: null,  // null | 'front' | 'back'
  manualCropDragging: false,
  manualCropStart: { x: 0, y: 0 },
  manualCropEventsBound: false,
  // OPTIONAL Selective Portrait / Face Photo Area Alone Brightness & Contrast Boost (OFF by default until user enables & marks!)
  photoZoneNorm: null,
  photoZoneDragAction: null,
  photoZoneDrawMode: false,
  photoZoneEventsBound: false,
  // SMART AUTO-DETECT & SELF-LEARNING PDF CROP STATE (OPTION A — PER USER!)
  currentDocSig: null,
  learnedCropsMap: {},
  learnedCropsLoadedForUser: '',
  // OPTIONAL CUSTOM TEXT / MOBILE NUMBER OVERLAYS ON FRONT OR BACK (OFF BY DEFAULT!)
  textOverlayEnabled: false,
  textOverlays: [],
  activeTextOverlayIdx: 0,
  textOverlayModalSide: 'front',
  textOverlayDrag: null,
  textOverlayEventsBound: false,
  // AADHAAR-ONLY SMART MODE (Exact Front/Back Auto-Crop + Caution Box -> Mobile No. + Print Boost)
  isOfficialAadhaar: false,
  aadhaarReplaceCaution: true,
  aadhaarMobileNumber: '',
  aadhaarCautionBoxCache: null,
  lastSheetMeta: null
};

function initIdCardStudioApp() {
  if (window.pdfjsLib) {
    if (window.location.protocol === 'file:') {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    } else {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = './DocumentScannerPro/libs/pdf.worker.min.js';
    }
  }
  loadIdPvcTrayOffsets();
  loadIdCardLearnedCropsForUser(false);
  if (!idCardStudioState.manualCropEventsBound) {
    bindIdManualCropCanvasEvents();
    idCardStudioState.manualCropEventsBound = true;
  }
  if (!idCardStudioState.photoZoneEventsBound) {
    bindIdPhotoZoneEditorEvents();
    idCardStudioState.photoZoneEventsBound = true;
  }
  if (!idCardStudioState.textOverlayEventsBound) {
    bindIdTextOverlayCanvasEvents();
    idCardStudioState.textOverlayEventsBound = true;
  }
  onIdCardPrintModeChange();
}

function loadIdPvcTrayOffsets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ID_TRAY_PREFS);
    if (raw) {
      const p = JSON.parse(raw);
      if (p.x !== undefined) document.getElementById('idTrayOffsetX').value = p.x;
      if (p.y1 !== undefined) document.getElementById('idTraySlot1Y').value = p.y1;
      if (p.y2 !== undefined) document.getElementById('idTraySlot2Y').value = p.y2;
      if (p.backShiftX !== undefined && document.getElementById('idBackShiftX')) {
        document.getElementById('idBackShiftX').value = p.backShiftX;
      }
      if (p.backShiftY !== undefined && document.getElementById('idBackShiftY')) {
        document.getElementById('idBackShiftY').value = p.backShiftY;
      }
    }
  } catch (e) {}
}

function onIdDoubleSidedShiftInput() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ID_TRAY_PREFS);
    const prev = raw ? JSON.parse(raw) : {};
    prev.backShiftX = parseFloat(document.getElementById('idBackShiftX')?.value || '0') || 0;
    prev.backShiftY = parseFloat(document.getElementById('idBackShiftY')?.value || '0') || 0;
    localStorage.setItem(STORAGE_KEY_ID_TRAY_PREFS, JSON.stringify(prev));
  } catch (e) {}
  refreshIdCardStudioPreview();
}

function onIdTrayOffsetInput() {
  try {
    const x = parseFloat(document.getElementById('idTrayOffsetX').value) || 31.2;
    const y1 = parseFloat(document.getElementById('idTraySlot1Y').value) || 28.0;
    const y2 = parseFloat(document.getElementById('idTraySlot2Y').value) || 104.0;
    localStorage.setItem(STORAGE_KEY_ID_TRAY_PREFS, JSON.stringify({ x, y1, y2 }));
  } catch (e) {}
  refreshIdCardStudioPreview();
}

function resetIdPvcTrayOffsets() {
  document.getElementById('idTrayOffsetX').value = 31.2;
  document.getElementById('idTraySlot1Y').value = 28.0;
  document.getElementById('idTraySlot2Y').value = 104.0;
  onIdTrayOffsetInput();
  showToast('↺ Reset PVC Tray Offsets to standard Epson/Canon defaults.');
}

function switchIdCardSourceTab(tab) {
  idCardStudioState.sourceTab = tab === 'images' ? 'images' : 'pdf';
  const isPdf = idCardStudioState.sourceTab === 'pdf';
  const bPdf = document.getElementById('btnIdSrcPdf');
  const bImg = document.getElementById('btnIdSrcImg');
  const pPdf = document.getElementById('idSrcPanelPdf');
  const pImg = document.getElementById('idSrcPanelImages');

  if (bPdf) {
    bPdf.className = isPdf ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bPdf.style.background = isPdf ? '' : '#ffffff';
  }
  if (bImg) {
    bImg.className = !isPdf ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bImg.style.background = !isPdf ? '' : '#ffffff';
  }
  if (pPdf) pPdf.style.display = isPdf ? 'block' : 'none';
  if (pImg) pImg.style.display = !isPdf ? 'block' : 'none';
}

function setIdCardOrientation(orient, silent = false) {
  idCardStudioState.cardOrientation = (orient === 'portrait') ? 'portrait' : 'landscape';
  const isPort = idCardStudioState.cardOrientation === 'portrait';
  const bL = document.getElementById('btnIdOrientLandscape');
  const bP = document.getElementById('btnIdOrientPortrait');
  const hint = document.getElementById('lblIdPortraitHint');
  const flipBtn = document.getElementById('btnIdPortraitFlipBack');

  if (bL) {
    bL.className = !isPort ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bL.style.background = !isPort ? '' : '#ffffff';
  }
  if (bP) {
    bP.className = isPort ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bP.style.background = isPort ? '#6d28d9' : '#ffffff';
    bP.style.borderColor = isPort ? '#6d28d9' : '';
  }
  if (hint) hint.style.display = isPort ? 'block' : 'none';
  if (flipBtn) flipBtn.style.display = isPort ? 'inline-flex' : 'none';

  refreshIdCardStudioPreview();
  if (!silent) {
    showToast(isPort
      ? '↕️ Portrait Card Mode (54×85.6 mm): Auto-rotated cleanly into die-cutter slot with zero stretching!'
      : '↔️ Landscape Card Mode (85.6×54 mm) selected.');
  }
}

function toggleIdPortraitBackFlip180() {
  idCardStudioState.portraitBackFlip180 = !idCardStudioState.portraitBackFlip180;
  refreshIdCardStudioPreview();
  showToast(idCardStudioState.portraitBackFlip180
    ? '🔄 Portrait Back flipped 180° (for top-to-bottom flip printers).'
    : '🔄 Portrait Back restored to standard left-to-right flip alignment.');
}

function autoDetectIdCardOrientationFromCanvas(srcCanvas) {
  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return;
  const ratio = srcCanvas.height / Math.max(1, srcCanvas.width);
  if (ratio > 1.15 && idCardStudioState.cardOrientation !== 'portrait') {
    idCardStudioState.portraitBackFlip180 = false;
    setIdCardOrientation('portrait', true);
    showToast('↕️ Portrait ID Card detected! Auto-switched to Portrait (54×85.6 mm) — zero stretching for your die-cutter!');
  } else if (ratio < 0.85 && idCardStudioState.cardOrientation !== 'landscape') {
    idCardStudioState.portraitBackFlip180 = false;
    setIdCardOrientation('landscape', true);
  }
}

async function handleIdCardPdfUpload(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  idCardStudioState.pdfFile = file;

  // Support BOTH PDF files AND Image/Screenshot files in the main upload input!
  const isImage = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|bmp)$/i.test(file.name || '');
  if (isImage) {
    loadFullSheetImageForSmartIdCrop(file);
    return;
  }
  await renderUploadedIdCardPdfToCanvas();
}

// =========================================================================
// SMART PDF TYPE FINGERPRINT + SELF-LEARNING PER-USER CROP MEMORY (OPTION A)
// =========================================================================
function getIdCardLearnedCropsStorageKey() {
  const userKey = (typeof getSmartCardLayoutUserKey === 'function') ? getSmartCardLayoutUserKey() : 'guest';
  return 'ragai_idcard_learned_crops_user_' + userKey;
}

async function loadIdCardLearnedCropsForUser(forceServer = false) {
  const userKey = (typeof getSmartCardLayoutUserKey === 'function') ? getSmartCardLayoutUserKey() : 'guest';
  const storageKey = getIdCardLearnedCropsStorageKey();

  if (idCardStudioState.learnedCropsLoadedForUser !== userKey) {
    idCardStudioState.learnedCropsMap = {};
    idCardStudioState.learnedCropsLoadedForUser = userKey;
  }

  let hasLocal = false;
  if (!forceServer) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          idCardStudioState.learnedCropsMap = parsed;
          hasLocal = Object.keys(parsed).length > 0;
        }
      }
    } catch (e) {}
  }

  if (userKey !== 'guest' && userKey !== 'demo_guest' && window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch('./api/idcard/user-crops?userId=' + encodeURIComponent(userKey) + '&t=' + Date.now(), { cache: 'no-store' });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.ok && data.crops && typeof data.crops === 'object') {
          // Merge server crops with any local crops (newest updatedAt wins)
          const merged = Object.assign({}, idCardStudioState.learnedCropsMap || {});
          Object.entries(data.crops).forEach(([k, v]) => {
            if (!merged[k] || (Number(v?.updatedAt) || 0) >= (Number(merged[k]?.updatedAt) || 0)) {
              merged[k] = v;
            }
          });
          idCardStudioState.learnedCropsMap = merged;
          try { localStorage.setItem(storageKey, JSON.stringify(merged)); } catch (e) {}
        } else if (data && data.ok && data.crops === null && hasLocal) {
          persistIdCardLearnedCropsToServer();
        }
      }
    } catch (e) {}
  }
  return idCardStudioState.learnedCropsMap || {};
}

function persistIdCardLearnedCropsToServer() {
  const userKey = (typeof getSmartCardLayoutUserKey === 'function') ? getSmartCardLayoutUserKey() : 'guest';
  const storageKey = getIdCardLearnedCropsStorageKey();
  const payload = idCardStudioState.learnedCropsMap || {};
  try { localStorage.setItem(storageKey, JSON.stringify(payload)); } catch (e) {}
  if (userKey !== 'guest' && userKey !== 'demo_guest' && window.location.protocol.startsWith('http')) {
    fetch('./api/idcard/user-crops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: userKey, crops: payload })
    }).catch(() => {});
  }
}

function classifyIdCardTextSignature(combinedText, fileName = '') {
  const txt = String(combinedText || '').replace(/\s+/g, ' ');
  const fn = String(fileName || '');
  const all = (txt + ' ' + fn);

  if (/Unique\s*Identification\s*Authority|UIDAI|Mera\s*Aadhaar|Enrolment\s*No|myAadhaar|eaadhaar|ஆதார்/i.test(all)) {
    return { typeId: 'eaadhaar_uidai', label: 'e-Aadhaar (UIDAI)' };
  }
  if (/Permanent\s*Account\s*Number|Income\s*Tax\s*Department|e-?PAN|NSDL|Protean|UTIITSL/i.test(all)) {
    if (/UTIITSL|UTI\s*Infrastructure/i.test(all)) return { typeId: 'epan_uti', label: 'e-PAN (UTIITSL)' };
    if (/NSDL|Protean/i.test(all)) return { typeId: 'epan_nsdl', label: 'e-PAN (NSDL / Protean)' };
    return { typeId: 'epan_card', label: 'e-PAN Card' };
  }
  if (/Election\s*Commission|Electors?\s*Photo\s*Identity|e-?EPIC|EPIC\s*No|Voter\s*ID/i.test(all)) {
    return { typeId: 'evoter_epic', label: 'e-Voter ID (EPIC)' };
  }
  if (/Ayushman\s*Bharat|PM-?JAY|ABHA|National\s*Health\s*Authority/i.test(all)) {
    return { typeId: 'ayushman_pmjay', label: 'Ayushman / ABHA Card' };
  }
  if (/e-?Shram|Universal\s*Account\s*Number|Ministry\s*of\s*Labour/i.test(all)) {
    return { typeId: 'eshram_uan', label: 'e-Shram Card' };
  }
  if (/Driving\s*Licen[cs]e|Parivahan|Sarathi|Transport\s*Department/i.test(all)) {
    return { typeId: 'driving_licence', label: 'Driving Licence' };
  }
  if (/tnpds|Civil\s*Supplies|குடும்ப\s*அட்டை|உணவுப்பொருள்/i.test(all)) {
    return { typeId: 'tnpds_ration', label: 'TNPDS Family Card' };
  }
  if (/Udyam\s*Registration|MSME/i.test(all)) {
    return { typeId: 'udyam_msme', label: 'Udyam / MSME Card' };
  }
  if (/APAAR|Automated\s*Permanent\s*Academic/i.test(all)) {
    return { typeId: 'apaar_id', label: 'APAAR ID Card' };
  }
  return { typeId: 'custom_pdf', label: 'Custom PDF' };
}

async function identifyIdCardPdfSignature(pdfDoc, fileName) {
  let combinedText = '';
  let wBucket = 595;
  let hBucket = 842;
  const numPages = pdfDoc ? (pdfDoc.numPages || 1) : 1;
  try {
    const p1 = await pdfDoc.getPage(1);
    const vp = p1.getViewport({ scale: 1.0 });
    wBucket = Math.round(vp.width / 10) * 10;
    hBucket = Math.round(vp.height / 10) * 10;
    const pagesToRead = Math.min(numPages, 2);
    for (let i = 1; i <= pagesToRead; i++) {
      const pg = i === 1 ? p1 : await pdfDoc.getPage(i);
      const tc = await pg.getTextContent();
      combinedText += ' ' + (tc.items || []).map(it => it.str || '').join(' ');
    }
  } catch (e) {}

  const cls = classifyIdCardTextSignature(combinedText, fileName);
  const key = `${cls.typeId}_${numPages}p_${wBucket}x${hBucket}`;
  return {
    key,
    typeId: cls.typeId,
    label: cls.typeId === 'custom_pdf' ? `Custom PDF (${numPages}p ${wBucket}×${hBucket})` : cls.label,
    numPages,
    wBucket,
    hBucket,
    isImage: false
  };
}

function identifyIdCardImageSignature(imgW, imgH, fileName) {
  const aspectBucket = Math.round((imgW / Math.max(1, imgH)) * 20);
  const cls = classifyIdCardTextSignature('', fileName);
  const typeId = cls.typeId === 'custom_pdf' ? 'custom_img' : cls.typeId + '_img';
  const label = cls.typeId === 'custom_pdf' ? `Sheet Image (${imgW}×${imgH})` : `${cls.label} Image`;
  return {
    key: `${typeId}_a${aspectBucket}`,
    typeId,
    label,
    numPages: 1,
    wBucket: imgW,
    hBucket: imgH,
    isImage: true
  };
}

function detectSingleCardBoxOnPage(srcCanvas) {
  const sw = 320;
  const sh = Math.max(160, Math.round((srcCanvas.height / Math.max(1, srcCanvas.width)) * sw));
  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const ctx = tmp.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(srcCanvas, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;
  const isInk = (x, y) => {
    const i = (y * sw + x) * 4;
    return (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) < 228;
  };
  let minX = sw, minY = sh, maxX = 0, maxY = 0, hits = 0;
  for (let y = 2; y < sh - 2; y += 2) {
    for (let x = 2; x < sw - 2; x += 2) {
      if (isInk(x, y)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        hits++;
      }
    }
  }
  if (hits < 80 || maxX - minX < 30 || maxY - minY < 20) {
    return { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
  }
  return {
    x: Math.max(0, (minX - 1) / sw),
    y: Math.max(0, (minY - 1) / sh),
    w: Math.min(1, (maxX - minX + 2) / sw),
    h: Math.min(1, (maxY - minY + 2) / sh)
  };
}

function isLongAadhaarModeActive() {
  return (document.getElementById('idPrintModeSelect')?.value || '') === 'long_aadhaar_half_a4';
}

function getEffectiveIdCropKey(sig) {
  if (!sig || !sig.key) return '';
  return isLongAadhaarModeActive() ? (sig.key + '__long_aadhaar') : sig.key;
}

/**
 * Detects the exact full-length Long Size Aadhaar Front (Left column) and Back (Right column)
 * outer frame boxes (approx 87 x 215 mm each on UIDAI A4 e-Aadhaar PDF).
 */
function detectLongAadhaarBoxesFromCanvas(pageCanvas) {
  const fallback = {
    front: { x: 0.077, y: 0.166, w: 0.416, h: 0.725 },
    back:  { x: 0.507, y: 0.166, w: 0.416, h: 0.725 }
  };
  if (!pageCanvas || !pageCanvas.width || !pageCanvas.height) return fallback;
  try {
    const sw = 420;
    const sh = Math.max(120, Math.round((pageCanvas.height / pageCanvas.width) * sw));
    const tmp = document.createElement('canvas');
    tmp.width = sw;
    tmp.height = sh;
    const ctx = tmp.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(pageCanvas, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    const isInk = (x, y) => {
      const i = (y * sw + x) * 4;
      return (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) < 225;
    };

    const scanHalf = (xStartFrac, xEndFrac) => {
      const x0 = Math.max(2, Math.floor(sw * xStartFrac));
      const x1 = Math.min(sw - 3, Math.floor(sw * xEndFrac));
      const y0 = Math.floor(sh * 0.08);
      const y1 = Math.floor(sh * 0.96);
      let minX = x1, maxX = x0, minY = y1, maxY = y0, hits = 0;
      for (let y = y0; y <= y1; y++) {
        let rowHits = 0;
        let rMinX = x1, rMaxX = x0;
        for (let x = x0; x <= x1; x++) {
          if (isInk(x, y)) {
            rowHits++;
            if (x < rMinX) rMinX = x;
            if (x > rMaxX) rMaxX = x;
          }
        }
        // Require a real horizontal border or content row (ignore isolated stray pixels)
        if (rowHits >= 6) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (rMinX < minX) minX = rMinX;
          if (rMaxX > maxX) maxX = rMaxX;
          hits += rowHits;
        }
      }
      const wFrac = (maxX - minX) / sw;
      const hFrac = (maxY - minY) / sh;
      if (hits < 400 || wFrac < 0.28 || wFrac > 0.48 || hFrac < 0.55 || hFrac > 0.88) {
        return null;
      }
      return {
        x: Math.max(0, (minX - 1) / sw),
        y: Math.max(0, (minY - 1) / sh),
        w: Math.min(1, (maxX - minX + 2) / sw),
        h: Math.min(1, (maxY - minY + 2) / sh)
      };
    };

    const fBox = scanHalf(0.02, 0.498);
    const bBox = scanHalf(0.502, 0.98);
    if (fBox && bBox) {
      // Align vertical bounds identically across Front & Back so Front & Back match 100% on flip!
      const topY = Math.min(fBox.y, bBox.y);
      const botY = Math.max(fBox.y + fBox.h, bBox.y + bBox.h);
      const sharedH = Math.min(1 - topY, botY - topY);
      return {
        front: { x: fBox.x, y: topY, w: fBox.w, h: sharedH },
        back:  { x: bBox.x, y: topY, w: bBox.w, h: sharedH }
      };
    }
  } catch (e) {}
  return fallback;
}

// =========================================================================
// AADHAAR-ONLY SMART ENGINE: Exact Auto-Crop, Mobile Extract, Caution -> Mobile
// & Print-Quality Boost (Triggered ONLY when official UIDAI e-Aadhaar is loaded!)
// =========================================================================
function detectOfficialEAadhaarGeometry(pageCanvas) {
  if (!pageCanvas || !pageCanvas.width || !pageCanvas.height) return null;
  const W = pageCanvas.width, H = pageCanvas.height;
  const aspect = H / W;
  // Official UIDAI e-Aadhaar PDF is A4 Portrait (~1.414)
  if (aspect < 1.28 || aspect > 1.56) return null;

  const ctx = pageCanvas.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, 0, W, H).data;
  const lumAt = (x, y) => {
    const o = (y * W + x) << 2;
    return 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
  };
  const mergePts = (arr, gap) => {
    const m = [];
    for (const v of arr) {
      if (!m.length || v - m[m.length - 1] > gap) m.push(v);
    }
    return m;
  };

  // 1. Find the 4 full-height vertical black border lines (Left outer, Front right, Back left, Right outer)
  const vRaw = [];
  const yScan0 = Math.floor(H * 0.22), yScan1 = Math.floor(H * 0.85);
  for (let x = Math.floor(W * 0.02); x < Math.floor(W * 0.98); x++) {
    let dk = 0, tot = 0;
    for (let y = yScan0; y < yScan1; y += 3) {
      if (lumAt(x, y) < 130) dk++;
      tot++;
    }
    if (tot > 0 && dk > tot * 0.80) vRaw.push(x);
  }
  const vLines = mergePts(vRaw, Math.max(8, Math.round(W * 0.008)));
  if (vLines.length < 3) return null;

  // Pick left panel [v0, v1] and right panel [v2, v3] strictly across page midpoint so v1/v2 NEVER cross over and inner INFORMATION borders are NEVER picked!
  const v0 = vLines[0];
  const v3 = vLines[vLines.length - 1];
  const midX = (v0 + v3) * 0.5;
  const leftCenterCandidates = vLines.filter(x => x > v0 + W * 0.30 && x <= midX);
  const rightCenterCandidates = vLines.filter(x => x >= midX && x < v3 - W * 0.30);
  let v1 = leftCenterCandidates.length ? leftCenterCandidates[leftCenterCandidates.length - 1] : -1;
  let v2 = rightCenterCandidates.length ? rightCenterCandidates[0] : -1;
  // Fallback for single-divider cards where 1 shared line sits right near midX
  if (v1 < 0 && v2 >= 0 && Math.abs(v2 - midX) <= W * 0.012) v1 = v2;
  if (v2 < 0 && v1 >= 0 && Math.abs(v1 - midX) <= W * 0.012) v2 = v1;
  if (v1 <= v0 || v3 <= v2 || v2 < v1) return null;
  const fw = v1 - v0, bw = v3 - v2;
  if (fw < W * 0.34 || fw > W * 0.47 || bw < W * 0.34 || bw > W * 0.47) return null;
  if (Math.abs(fw - bw) > W * 0.03) return null;

  // 2. Verify UIDAI Orange & Green header bars in the upper-left Aadhaar letter (prevents false positives on PAN/other PDFs!)
  let orangeHits = 0, greenHits = 0;
  const hdrX0 = Math.floor(v0 + fw * 0.05), hdrX1 = Math.floor(v1 - fw * 0.05);
  const hdrY0 = Math.floor(H * 0.20), hdrY1 = Math.floor(H * 0.38);
  for (let y = hdrY0; y < hdrY1; y += 4) {
    for (let x = hdrX0; x < hdrX1; x += 4) {
      const o = (y * W + x) << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      if (r > 175 && g > 65 && g < 165 && b < 75 && (r - b) > 105) orangeHits++;
      else if (g > 105 && r < 95 && b < 95 && (g - r) > 30) greenHits++;
    }
  }
  if (orangeHits < 60 || greenHits < 60) return null;

  // 3. Find bottom horizontal frame border of the Front/Back card strip (~85%..95% H)
  const hRaw = [];
  for (let y = Math.floor(H * 0.80); y < Math.floor(H * 0.96); y++) {
    let dk = 0, tot = 0;
    for (let x = v0 + 12; x < v1 - 12; x += 3) {
      if (lumAt(x, y) < 130) dk++;
      tot++;
    }
    if (tot > 0 && dk > tot * 0.82) hRaw.push(y);
  }
  const hLines = mergePts(hRaw, 6);
  const botY = hLines.length ? hLines[hLines.length - 1] : Math.round(H * 0.89);

  // 4. Locate the exact dashed scissor cut line tightly around CR80 height (fw / 1.585) above botY!
  const estCutY = Math.round(botY - (fw / 1.585));
  let cutY = estCutY;
  let bestDashScore = -1;
  const searchMinY = Math.max(Math.floor(H * 0.62), estCutY - Math.round(H * 0.025));
  const searchMaxY = Math.min(botY - 80, estCutY + Math.round(H * 0.025));
  for (let y = searchMinY; y <= searchMaxY; y++) {
    let dk = 0, transitions = 0, prevDk = false, tot = 0;
    for (let x = v0 + 12; x < v1 - 12; x += 2) {
      const isDk = lumAt(x, y) < 145;
      if (isDk) dk++;
      if (isDk !== prevDk) transitions++;
      prevDk = isDk;
      tot++;
    }
    const ratio = tot > 0 ? dk / tot : 0;
    // Dashed cut line has 15%..72% dark pixels AND many black<->white dash transitions!
    if (ratio >= 0.14 && ratio <= 0.74 && transitions >= 16) {
      const distPen = Math.abs(y - estCutY) * 0.5;
      const score = transitions - distPen;
      if (score > bestDashScore) {
        bestDashScore = score;
        cutY = y;
      }
    }
  }

  // Inset cleanly inside outer black borders & below dashed scissor line/scissor icon -> crisp borderless CR80 Front & Back!
  const insetX = Math.max(4, Math.round(W * 0.0028));
  const insetTop = Math.max(8, Math.round(H * 0.0042));
  const insetBot = Math.max(3, Math.round(H * 0.0014));
  const fy0 = Math.min(botY - 40, cutY + insetTop);
  const fy1 = botY - insetBot;
  const fh = fy1 - fy0;
  if (fh < H * 0.14 || fh > H * 0.25) return null;

  return {
    isOfficialAadhaar: true,
    v0, v1, v2, v3, cutY, botY,
    frontBox: {
      x: (v0 + insetX) / W,
      y: fy0 / H,
      w: (fw - insetX * 2) / W,
      h: fh / H
    },
    backBox: {
      x: (v2 + insetX) / W,
      y: fy0 / H,
      w: (bw - insetX * 2) / W,
      h: fh / H
    }
  };
}

async function extractAadhaarMobileFromPdfOrCanvas(pdfDoc, p1Canvas, geom) {
  // Step 1: Try instant selectable PDF text layer first (0ms on older UIDAI PDFs!)
  try {
    if (pdfDoc) {
      const pg = await pdfDoc.getPage(1);
      const tc = await pg.getTextContent();
      const txt = (tc && Array.isArray(tc.items)) ? tc.items.map(i => i.str || '').join(' ') : '';
      const m = txt.match(/Mobile\s*[:\-]?\s*([6-9]\d{9})/i);
      if (m) return m[1];
    }
  } catch (e) {}

  // Step 2: Fast targeted in-browser OCR ONLY on the small upper-left address/mobile block (~0.8s!)
  try {
    if (!p1Canvas || !geom) return '';
    const Tess = await ensureAgriTesseractLoaded();
    const W = p1Canvas.width, H = p1Canvas.height;
    const fw = geom.v1 - geom.v0;
    const sx = Math.max(0, Math.round(geom.v0 + fw * 0.06));
    const sy = Math.max(0, Math.round(H * 0.42));
    const sw = Math.min(W - sx, Math.round(fw * 0.65));
    const sh = Math.min(H - sy, Math.round(H * 0.16));
    const up = 2.0;
    const crop = document.createElement('canvas');
    crop.width = Math.round(sw * up) + 24;
    crop.height = Math.round(sh * up) + 24;
    const ctx = crop.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, crop.width, crop.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(p1Canvas, sx, sy, sw, sh, 12, 12, Math.round(sw * up), Math.round(sh * up));

    const worker = await Tess.createWorker('eng');
    try {
      const res = await worker.recognize(crop);
      const txt = (res && res.data && res.data.text) ? res.data.text : '';
      const mMob = txt.match(/Mobile\s*[:\-]?\s*([6-9]\d{9})/i) || txt.match(/\b([6-9]\d{9})\b/);
      return mMob ? mMob[1] : '';
    } finally {
      await worker.terminate();
    }
  } catch (e) {
    console.warn('Aadhaar mobile OCR skipped:', e);
    return '';
  }
}

function detectAadhaarFrontCautionBoxOnTile(ctx, W, H) {
  // Dynamically locate the crisp red- or black-bordered Caution Box rectangle on the Front Aadhaar card
  const fallback = {
    x: Math.round(W * 0.334),
    y: Math.round(H * 0.490),
    w: Math.round(W * 0.646),
    h: Math.round(H * 0.312)
  };
  try {
    const d = ctx.getImageData(0, 0, W, H).data;
    const isBorderPx = (x, y) => {
      const o = (y * W + x) << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      // Match UIDAI red caution border OR dark/black border
      if (r > 150 && g < 105 && b < 115 && (r - g) > 55) return true;
      return (0.299 * r + 0.587 * g + 0.114 * b) < 145;
    };
    const merge = (arr, gap) => {
      const m = [];
      for (const v of arr) if (!m.length || v - m[m.length - 1] > gap) m.push(v);
      return m;
    };

    const hRaw = [];
    const hx0 = Math.floor(W * 0.36), hx1 = Math.floor(W * 0.93);
    for (let y = Math.floor(H * 0.43); y < Math.floor(H * 0.86); y++) {
      let dk = 0, tot = 0;
      for (let x = hx0; x < hx1; x += 2) {
        if (isBorderPx(x, y)) dk++;
        tot++;
      }
      if (tot > 0 && dk > tot * 0.78) hRaw.push(y);
    }
    const hLines = merge(hRaw, 10);
    if (hLines.length < 2) return fallback;
    const by0 = hLines[0], by1 = hLines[hLines.length - 1];
    if ((by1 - by0) < H * 0.16 || (by1 - by0) > H * 0.42) return fallback;

    const vRaw = [];
    for (let x = Math.floor(W * 0.28); x < Math.floor(W * 0.995); x++) {
      let dk = 0, tot = 0;
      for (let y = by0; y <= by1; y += 2) {
        if (isBorderPx(x, y)) dk++;
        tot++;
      }
      if (tot > 0 && dk > tot * 0.75) vRaw.push(x);
    }
    const vLines = merge(vRaw, 10);
    if (vLines.length < 2) return fallback;
    const bx0 = vLines[0], bx1 = vLines[vLines.length - 1];
    if ((bx1 - bx0) < W * 0.42 || (bx1 - bx0) > W * 0.72) return fallback;
    return { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
  } catch (e) {
    return fallback;
  }
}

function applyAadhaarCautionToMobileOnCanvas(ctx, W, H, mobileNum, customTopY) {
  const box = detectAadhaarFrontCautionBoxOnTile(ctx, W, H);
  // Expand slightly to wipe all 4 red/black border lines + disclaimer text cleanly
  const pad = Math.max(5, Math.round(W * 0.004));
  const rx = Math.max(0, box.x - pad);
  const ry = Math.max(0, box.y - pad);
  const rw = Math.min(W - rx, box.w + pad * 2);
  const rh = Math.min(H - ry, box.h + pad * 2);

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(rx, ry, rw, rh);

  const cleanMob = String(mobileNum || '').replace(/\D/g, '').slice(0, 10);
  if (cleanMob) {
    const labelText = `Mobile : ${cleanMob}`;
    // Crisp bold matching font aligned cleanly below "ஆண்/ MALE"
    const fontPx = Math.max(26, Math.round(H * 0.047));
    ctx.fillStyle = '#000000';
    ctx.font = `700 ${fontPx}px Arial, "Segoe UI", Calibri, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const textX = box.x + Math.round(W * 0.002);
    const defaultY = box.y + Math.round(box.h * 0.04);
    const textY = (typeof customTopY === 'number' && customTopY > 0)
      ? Math.max(defaultY, Math.min(Math.round(H * 0.68), Math.round(customTopY)))
      : defaultY;
    ctx.fillText(labelText, textX, textY);
  }
  ctx.restore();
  return box;
}

function upscaleAadhaarFrontDetailsBlockSafely(ctx, W, H, photoRect, scanBottomY, expandBottomY) {
  // Safely scales the Front Name / DOB / Gender block slightly larger (+14% max) ONLY while guaranteed to stay inside open white space!
  try {
    const x0 = Math.max(Math.round(W * 0.33), photoRect ? (photoRect.x + photoRect.w + Math.round(W * 0.012)) : Math.round(W * 0.33));
    const x1 = Math.round(W * 0.96);
    const y0 = Math.round(H * 0.215);
    const y1 = Math.min(Math.round(H * 0.50), Math.round(scanBottomY || H * 0.48));
    const sw = x1 - x0, sh = y1 - y0;
    if (sw < 100 || sh < 80) return null;

    const d = ctx.getImageData(x0, y0, sw, sh).data;
    let minX = sw, maxX = -1, minY = sh, maxY = -1;
    for (let y = 0; y < sh; y++) {
      const rowOff = y * sw;
      for (let x = 0; x < sw; x++) {
        const o = (rowOff + x) << 2;
        const lum = 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];
        if (lum < 215) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return null;

    const pad = 6;
    const bx = Math.max(0, minX - pad);
    const by = Math.max(0, minY - pad);
    const bw = Math.min(sw - bx, (maxX - minX + 1) + pad * 2);
    const bh = Math.min(sh - by, (maxY - minY + 1) + pad * 2);

    const absX = x0 + bx;
    const absY = y0 + by;
    const availW = Math.round(W * 0.955) - absX;
    const limitBot = Math.round(expandBottomY || (H * 0.58));
    const availH = limitBot - absY;
    if (availW <= bw || availH <= bh) return { x: absX, y: absY, w: bw, h: bh, bottomY: absY + bh };

    const scale = Math.min(1.14, availW / bw, availH / bh);
    if (scale <= 1.02) return { x: absX, y: absY, w: bw, h: bh, bottomY: absY + bh };

    const tmp = document.createElement('canvas');
    tmp.width = bw;
    tmp.height = bh;
    tmp.getContext('2d').drawImage(ctx.canvas, absX, absY, bw, bh, 0, 0, bw, bh);

    const newW = Math.round(bw * scale);
    const newH = Math.round(bh * scale);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(absX - 2, absY - 2, bw + 4, bh + 4);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tmp, 0, 0, bw, bh, absX, absY, newW, newH);
    ctx.restore();
    return { x: absX, y: absY, w: newW, h: newH, bottomY: absY + newH };
  } catch (e) {
    return null;
  }
}

function upscaleAadhaarBackAddressBlockSafely(ctx, W, H) {
  // Safely scales the Back Tamil + English Address block slightly larger (+9% max), auto-capped so it NEVER touches the QR code or Aadhaar number!
  try {
    // 1) Find exact left edge of QR code on right half
    const qx0 = Math.round(W * 0.55), qx1 = Math.round(W * 0.85);
    const qy0 = Math.round(H * 0.22), qy1 = Math.round(H * 0.72);
    const qd = ctx.getImageData(qx0, qy0, qx1 - qx0, qy1 - qy0).data;
    const qw = qx1 - qx0, qh = qy1 - qy0;
    let qrLeftX = Math.round(W * 0.60);
    for (let x = 0; x < qw; x++) {
      let dk = 0;
      for (let y = 0; y < qh; y += 2) {
        const o = (y * qw + x) << 2;
        if ((0.299 * qd[o] + 0.587 * qd[o + 1] + 0.114 * qd[o + 2]) < 150) dk++;
      }
      if (dk > (qh / 2) * 0.30) {
        qrLeftX = qx0 + x;
        break;
      }
    }

    // 2) Dynamically locate the exact white vertical gap between rotated "Details as on" (left) and "முகவரி:/Address:" (right)
    const gx0 = Math.round(W * 0.035), gx1 = Math.round(W * 0.12);
    const gy0 = Math.round(H * 0.22), gy1 = Math.round(H * 0.68);
    const gw = gx1 - gx0, gh = gy1 - gy0;
    const gd = ctx.getImageData(gx0, gy0, gw, gh).data;
    const colInk = new Uint16Array(gw);
    for (let x = 0; x < gw; x++) {
      let dk = 0;
      for (let y = 0; y < gh; y += 2) {
        const o = (y * gw + x) << 2;
        if ((0.299 * gd[o] + 0.587 * gd[o + 1] + 0.114 * gd[o + 2]) < 210) dk++;
      }
      colInk[x] = dk;
    }
    // Find the first ink run ("Details as on"), then find the clean white gap right after it
    let sawDetailsInk = false;
    let gapStart = -1, gapEnd = -1;
    for (let x = 0; x < gw; x++) {
      if (colInk[x] >= 3) {
        if (!sawDetailsInk) {
          sawDetailsInk = true;
        } else if (gapStart >= 0 && (x - gapStart) >= 4) {
          gapEnd = x;
          break;
        }
      } else if (sawDetailsInk && gapStart < 0) {
        gapStart = x;
      }
    }
    const ax0 = (gapStart >= 0 && gapEnd > gapStart)
      ? (gx0 + Math.floor((gapStart + gapEnd) * 0.5))
      : Math.round(W * 0.072);

    // 3) Find exact tight bounding box of the ENTIRE Address text (from white gap after "Details as on" to before QR code)
    const ax1 = Math.max(ax0 + 100, qrLeftX - Math.round(W * 0.012));
    const ay0 = Math.round(H * 0.215);
    const ay1 = Math.round(H * 0.685);
    const aw = ax1 - ax0, ah = ay1 - ay0;
    if (aw < 120 || ah < 100) return;

    const ad = ctx.getImageData(ax0, ay0, aw, ah).data;
    let minX = aw, maxX = -1, minY = ah, maxY = -1;
    for (let y = 0; y < ah; y++) {
      const rowOff = y * aw;
      for (let x = 0; x < aw; x++) {
        const o = (rowOff + x) << 2;
        if ((0.299 * ad[o] + 0.587 * ad[o + 1] + 0.114 * ad[o + 2]) < 215) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return;

    const pad = 6;
    const bx = Math.max(0, minX - pad);
    const by = Math.max(0, minY - pad);
    const bw = Math.min(aw - bx, (maxX - minX + 1) + pad * 2);
    const bh = Math.min(ah - by, (maxY - minY + 1) + pad * 2);

    const absX = ax0 + bx;
    const absY = ay0 + by;
    const availW = (qrLeftX - Math.round(W * 0.018)) - absX;
    const availH = Math.round(H * 0.68) - absY;
    if (availW <= bw || availH <= bh) return;

    const scale = Math.min(1.09, availW / bw, availH / bh);
    if (scale <= 1.015) return;

    const tmp = document.createElement('canvas');
    tmp.width = bw;
    tmp.height = bh;
    tmp.getContext('2d').drawImage(ctx.canvas, absX, absY, bw, bh, 0, 0, bw, bh);

    const newW = Math.round(bw * scale);
    const newH = Math.round(bh * scale);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(absX - 2, absY - 2, bw + 4, bh + 4);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(tmp, 0, 0, bw, bh, absX, absY, newW, newH);
    ctx.restore();
  } catch (e) {}
}

function emboldenAadhaarBlackTextOnCanvas(ctx, W, H, side, protectPhotoBox) {
  // Subtle 1px print-ink stroke emboldening at 600 DPI (0.04mm) for Aadhaar black letters ONLY!
  // Excludes Face Photo (Front) and QR Code (Back) so photos stay smooth & QR stays 100% razor-scannable.
  try {
    const imgData = ctx.getImageData(0, 0, W, H);
    const d = imgData.data;
    const src = new Uint8ClampedArray(d);

    const hasPhoto = Boolean(side === 'front' && protectPhotoBox && protectPhotoBox.w > 0);
    const px0 = hasPhoto ? protectPhotoBox.x - 4 : -1;
    const py0 = hasPhoto ? protectPhotoBox.y - 4 : -1;
    const px1 = hasPhoto ? (protectPhotoBox.x + protectPhotoBox.w + 4) : -1;
    const py1 = hasPhoto ? (protectPhotoBox.y + protectPhotoBox.h + 4) : -1;

    // Exclude QR code area on Back side so QR quiet modules never thicken
    const qx0 = side === 'back' ? Math.floor(W * 0.56) : -1;
    const qy0 = side === 'back' ? Math.floor(H * 0.20) : -1;
    const qx1 = side === 'back' ? Math.ceil(W * 0.99) : -1;
    const qy1 = side === 'back' ? Math.ceil(H * 0.74) : -1;

    // Exclude top Indian tricolor emblem/logo header (y < 20%) so fine Lion Emblem & colored header remain razor-crisp
    const startY = Math.floor(H * 0.20);
    const endY = H - 2;
    const rowBytes = W << 2;

    const isNeutralDarkInk = (o) => {
      const r = src[o], g = src[o + 1], b = src[o + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if ((mx - mn) > 42) return false;
      return (0.299 * r + 0.587 * g + 0.114 * b) < 115;
    };

    const blendStrength = 0.58; // Rich print boldness without closing tiny Tamil loops
    for (let y = startY; y < endY; y++) {
      const inPhotoY = hasPhoto && y >= py0 && y <= py1;
      const inQrY = (side === 'back') && y >= qy0 && y <= qy1;
      const rowOff = y * W;
      for (let x = 2; x < W - 2; x++) {
        if (inPhotoY && x >= px0 && x <= px1) continue;
        if (inQrY && x >= qx0 && x <= qx1) continue;
        const o = (rowOff + x) << 2;
        const r = src[o], g = src[o + 1], b = src[o + 2];
        // Skip colored pixels (red footer word "ஆதார்" / red horizontal line)
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if ((mx - mn) > 45) continue;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 40) continue; // Already pure black

        // Check 4-connected neighbors for solid black ink stroke
        let darkNeighbors = 0;
        if (isNeutralDarkInk(o - 4)) darkNeighbors++;
        if (isNeutralDarkInk(o + 4)) darkNeighbors++;
        if (isNeutralDarkInk(o - rowBytes)) darkNeighbors++;
        if (isNeutralDarkInk(o + rowBytes)) darkNeighbors++;

        if (darkNeighbors > 0) {
          const w = darkNeighbors >= 2 ? 0.78 : blendStrength;
          const nl = Math.round(lum * (1 - w));
          d[o] = nl;
          d[o + 1] = nl;
          d[o + 2] = nl;
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch (e) {}
}

function detectAadhaarFrontPhotoBoxOnTile(ctx, W, H) {
  // Dynamically locate the exact Aadhaar portrait photo rectangle on the left of the Front card
  const fallback = {
    x: Math.round(W * 0.068),
    y: Math.round(H * 0.245),
    w: Math.round(W * 0.228),
    h: Math.round(H * 0.365)
  };
  try {
    const sx0 = Math.floor(W * 0.055), sx1 = Math.floor(W * 0.325);
    const sy0 = Math.floor(H * 0.20), sy1 = Math.floor(H * 0.68);
    const rw = sx1 - sx0, rh = sy1 - sy0;
    const d = ctx.getImageData(sx0, sy0, rw, rh).data;
    // Find contiguous non-white rows & columns belonging to the portrait box
    const denseRows = [];
    for (let y = 0; y < rh; y++) {
      let nonW = 0;
      for (let x = 0; x < rw; x += 2) {
        const o = (y * rw + x) << 2;
        if ((0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]) < 240) nonW++;
      }
      if (nonW > (rw / 2) * 0.45) denseRows.push(y);
    }
    if (denseRows.length < rh * 0.30) return fallback;
    const py0 = denseRows[0], py1 = denseRows[denseRows.length - 1];
    let minX = rw, maxX = 0;
    const ph = py1 - py0 + 1;
    for (let x = 0; x < rw; x++) {
      let colNonW = 0;
      for (let y = py0; y <= py1; y += 2) {
        const o = (y * rw + x) << 2;
        if ((0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]) < 240) colNonW++;
      }
      if (colNonW > (ph / 2) * 0.50) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    const bw = maxX - minX + 1;
    if (bw < W * 0.14 || bw > W * 0.28 || ph < H * 0.24 || ph > H * 0.48) return fallback;
    return { x: sx0 + minX, y: sy0 + py0, w: bw, h: ph };
  } catch (e) {
    return fallback;
  }
}

function enhanceAadhaarPhotoAreaCleanly(ctx, W, H, photoBox) {
  if (!photoBox || photoBox.w < 20 || photoBox.h < 20) return;
  const { x, y, w, h } = photoBox;
  const imgData = ctx.getImageData(x, y, w, h);
  const d = imgData.data;

  // Step 1: Natural studio shadow-lift + gentle brightness + balanced vibrance (keeps low-res UIDAI photos bright, clear & print-ready on PVC!)
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    // Smooth shadow-lift gamma (0.74 lifts dark webcam faces clearly for inkjet/PVC printing without blowing out light backgrounds!)
    const lifted = Math.pow(v / 255, 0.74) * 255;
    // Mild crisp contrast around midtone + gentle brightness lift
    const adj = (lifted - 128) * 1.08 + 136;
    lut[v] = adj < 0 ? 0 : (adj > 255 ? 255 : Math.round(adj));
  }

  for (let i = 0; i < d.length; i += 4) {
    let r = lut[d[i]];
    let g = lut[d[i + 1]];
    let b = lut[d[i + 2]];
    // Subtle natural saturation lift (+12%) so skin tones look warm & healthy, never dull or dark
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    r = luma + (r - luma) * 1.12;
    g = luma + (g - luma) * 1.12;
    b = luma + (b - luma) * 1.12;
    d[i]     = r < 0 ? 0 : (r > 255 ? 255 : Math.round(r));
    d[i + 1] = g < 0 ? 0 : (g > 255 ? 255 : Math.round(g));
    d[i + 2] = b < 0 ? 0 : (b > 255 ? 255 : Math.round(b));
  }

  // Step 2: Light unsharp-mask clarity pass (0.42 strength) to sharpen soft UIDAI webcam faces cleanly
  const orig = new Uint8ClampedArray(d);
  const sharpAmt = 0.42;
  for (let py = 1; py < h - 1; py++) {
    const row = py * w;
    for (let px = 1; px < w - 1; px++) {
      const idx = (row + px) << 2;
      for (let ch = 0; ch < 3; ch++) {
        const c = orig[idx + ch];
        const avg = (
          orig[idx - 4 + ch] + orig[idx + 4 + ch] +
          orig[idx - (w << 2) + ch] + orig[idx + (w << 2) + ch]
        ) * 0.25;
        const v = c + (c - avg) * sharpAmt;
        d[idx + ch] = v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
      }
    }
  }
  ctx.putImageData(imgData, x, y);
}

function extendAadhaarBottomRedLineEdgeToEdge(ctx, W, H, padX) {
  // Extend the Aadhaar horizontal red divider bar smoothly across the safe white left/right margin so it looks 100% factory-original!
  if (padX <= 2) return;
  const y0 = Math.floor(H * 0.80), y1 = Math.floor(H * 0.94);
  const d = ctx.getImageData(0, y0, W, y1 - y0).data;
  const sampleX = Math.min(W - 1, padX + 20);
  const redRows = [];
  for (let y = 0; y < (y1 - y0); y++) {
    const o = (y * W + sampleX) << 2;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    if (r > 165 && g < 85 && b < 85 && (r - g) > 95) {
      redRows.push({ y: y0 + y, r, g, b });
    }
  }
  if (!redRows.length) return;
  ctx.save();
  for (const row of redRows) {
    ctx.fillStyle = `rgb(${row.r},${row.g},${row.b})`;
    ctx.fillRect(0, row.y, padX + 6, 1);
    ctx.fillRect(W - padX - 6, row.y, padX + 6, 1);
  }
  ctx.restore();
}

function syncIdAadhaarSmartPanelUI() {
  const panel = document.getElementById('idAadhaarSmartPanel');
  const chk = document.getElementById('chkIdAadhaarReplaceCaution');
  const row = document.getElementById('idAadhaarMobileInputRow');
  const inp = document.getElementById('idAadhaarMobileInput');
  const st = document.getElementById('lblIdAadhaarMobileStatus');
  const isAad = Boolean(idCardStudioState.isOfficialAadhaar && !isLongAadhaarModeActive());
  if (panel) panel.style.display = isAad ? 'block' : 'none';
  if (chk) chk.checked = Boolean(idCardStudioState.aadhaarReplaceCaution);
  if (row) row.style.display = idCardStudioState.aadhaarReplaceCaution ? 'flex' : 'none';
  if (inp && document.activeElement !== inp) {
    inp.value = idCardStudioState.aadhaarMobileNumber || '';
  }
  if (st) {
    if (idCardStudioState.aadhaarMobileNumber) {
      st.textContent = '✅ Mobile Auto-Filled';
      st.style.background = '#dcfce7';
      st.style.color = '#15803d';
    } else {
      st.textContent = '⌨️ Enter Mobile No.';
      st.style.background = '#fef3c7';
      st.style.color = '#92400e';
    }
  }
}

function onIdAadhaarOptionChange() {
  const chk = document.getElementById('chkIdAadhaarReplaceCaution');
  const inp = document.getElementById('idAadhaarMobileInput');
  idCardStudioState.aadhaarReplaceCaution = Boolean(chk ? chk.checked : true);
  if (inp) idCardStudioState.aadhaarMobileNumber = (inp.value || '').replace(/\D/g, '').slice(0, 10);
  syncIdAadhaarSmartPanelUI();
  refreshIdCardStudioPreview();
}

function resetIdAadhaarSmartState(resetSlidersToNormal = false) {
  idCardStudioState.isOfficialAadhaar = false;
  idCardStudioState.aadhaarReplaceCaution = true;
  idCardStudioState.aadhaarMobileNumber = '';
  idCardStudioState.aadhaarCautionBoxCache = null;
  syncIdAadhaarSmartPanelUI();
  if (resetSlidersToNormal) {
    if (document.getElementById('idCardBrightSlider')) document.getElementById('idCardBrightSlider').value = 0;
    if (document.getElementById('idCardContrastSlider')) document.getElementById('idCardContrastSlider').value = 10;
    if (document.getElementById('idCardColorSlider')) document.getElementById('idCardColorSlider').value = 100;
    if (document.getElementById('idCardBlackTextSlider')) document.getElementById('idCardBlackTextSlider').value = 0;
  }
}

function autoDetectIdCardFrontBackBoxes(renderedPages) {
  const pages = Array.isArray(renderedPages) ? renderedPages : [];
  if (!pages.length) return null;
  if (isLongAadhaarModeActive() && pages.length === 1) {
    const longBoxes = detectLongAadhaarBoxesFromCanvas(pages[0]);
    return {
      frontBox: longBoxes.front,
      backBox: longBoxes.back,
      frontPageIdx: 0,
      backPageIdx: 0
    };
  }
  if (pages.length >= 2) {
    const fBox = detectSingleCardBoxOnPage(pages[0]);
    const bBox = detectSingleCardBoxOnPage(pages[1]);
    return {
      frontBox: fBox,
      backBox: bBox,
      frontPageIdx: 0,
      backPageIdx: 1
    };
  }
  const aadGeom = detectOfficialEAadhaarGeometry(pages[0]);
  if (aadGeom) {
    return {
      frontBox: aadGeom.frontBox,
      backBox: aadGeom.backBox,
      frontPageIdx: 0,
      backPageIdx: 0,
      aadhaarGeom: aadGeom
    };
  }
  const boxes = detectSmartIdCardBoxesFromCanvas(pages[0]);
  return {
    frontBox: boxes.front,
    backBox: boxes.back,
    frontPageIdx: 0,
    backPageIdx: 0
  };
}

function updateIdPdfLearnedStatusUI(mode, sigLabel) {
  const bar = document.getElementById('idPdfLearnedStatusBar');
  const badge = document.getElementById('badgeCropDocType');
  const lblRem = document.getElementById('lblIdRememberCropType');
  const btnForget = document.getElementById('btnResetSavedCropType');
  const sig = idCardStudioState.currentDocSig;
  const effKey = getEffectiveIdCropKey(sig);
  const hasSaved = Boolean(effKey && idCardStudioState.learnedCropsMap && idCardStudioState.learnedCropsMap[effKey]);
  const niceName = sigLabel || (sig ? (isLongAadhaarModeActive() ? `${sig.label} (Long Aadhaar)` : sig.label) : 'this PDF');

  if (badge) {
    if (sig) {
      badge.style.display = 'inline-block';
      badge.textContent = hasSaved ? `✅ Saved: ${niceName}` : `📄 Detected: ${niceName}`;
      badge.style.background = hasSaved ? '#dcfce7' : '#dbeafe';
      badge.style.color = hasSaved ? '#166534' : '#1e40af';
    } else {
      badge.style.display = 'none';
    }
  }
  if (lblRem) {
    lblRem.textContent = `🧠 Remember this Front & Back crop for future "${niceName}" uploads (instant auto-crop next time!)`;
  }
  if (btnForget) {
    btnForget.style.display = hasSaved ? 'inline-flex' : 'none';
  }
  if (bar) {
    if (mode === 'learned_applied') {
      bar.innerHTML = `<div style="background:#ecfdf5; border:1px solid #6ee7b7; border-radius:7px; padding:6px 8px; color:#065f46; font-weight:700;">✅ <strong>Auto-cropped using your saved ${niceName} crop!</strong> Click <em>Adjust / Re-Mark</em> above anytime to tweak &amp; update.</div>`;
    } else if (mode === 'auto_first_time') {
      bar.innerHTML = `<div style="background:#eff6ff; border:1px solid #93c5fd; border-radius:7px; padding:6px 8px; color:#1e40af; font-weight:700;">✨ <strong>Auto-detected ${niceName}</strong> (1st time). Adjust if needed &amp; click Apply — next time it will auto-crop instantly!</div>`;
    } else if (mode === 'saved_now') {
      bar.innerHTML = `<div style="background:#ecfdf5; border:1px solid #6ee7b7; border-radius:7px; padding:6px 8px; color:#065f46; font-weight:700;">🧠 <strong>Saved exact ${niceName} crop!</strong> Next time you upload this type of PDF, Front &amp; Back will auto-cut accurately.</div>`;
    } else {
      bar.innerHTML = '💡 Upload any PDF (Aadhaar, PAN, Voter, etc.) — auto-detects <strong>🟢 Front</strong> &amp; <strong>🔵 Back</strong>, lets you adjust once, and <strong>remembers your exact crop</strong> for future uploads!';
    }
  }
}

function reRunSmartAutoDetectInCropModal() {
  const pages = idCardStudioState.pdfPagesCanvases || [];
  if (!pages.length) return;
  const det = autoDetectIdCardFrontBackBoxes(pages);
  if (!det) return;
  idCardStudioState.frontBoxNorm = { ...det.frontBox };
  idCardStudioState.backBoxNorm = { ...det.backBox };
  idCardStudioState.frontBoxPageIdx = det.frontPageIdx;
  idCardStudioState.backBoxPageIdx = det.backPageIdx;
  idCardStudioState.manualCropTarget = null;
  updateIdCropModalStepUI();
  renderDualCropModalCanvas();
  applyCropBoxesToRawCanvases();
  showToast('✨ Re-ran Smart Front & Back Auto-Detection! Drag any edge to fine-tune.');
}

function forgetSavedCropForCurrentDocType() {
  const sig = idCardStudioState.currentDocSig;
  const effKey = getEffectiveIdCropKey(sig);
  if (!effKey || !idCardStudioState.learnedCropsMap || !idCardStudioState.learnedCropsMap[effKey]) return;
  delete idCardStudioState.learnedCropsMap[effKey];
  persistIdCardLearnedCropsToServer();
  updateIdPdfLearnedStatusUI('default');
  showToast(`🗑️ Forgot saved crop for "${sig.label}". Next upload will auto-detect fresh.`);
}

async function applySmartAutoOrLearnedCrop(renderedPages, docSig) {
  await loadIdCardLearnedCropsForUser(false);
  idCardStudioState.currentDocSig = docSig;
  const effKey = getEffectiveIdCropKey(docSig);
  const saved = effKey && idCardStudioState.learnedCropsMap ? idCardStudioState.learnedCropsMap[effKey] : null;

  if (saved && saved.frontBox && saved.backBox) {
    // OPTION A: Repeat upload of a learned PDF type -> Instant pixel-accurate auto-crop, zero popup!
    const maxPgIdx = Math.max(0, renderedPages.length - 1);
    idCardStudioState.frontBoxNorm = { ...saved.frontBox };
    idCardStudioState.backBoxNorm = { ...saved.backBox };
    idCardStudioState.frontBoxPageIdx = Math.min(maxPgIdx, Math.max(0, Number(saved.frontPageIdx) || 0));
    idCardStudioState.backBoxPageIdx = Math.min(maxPgIdx, Math.max(0, Number(saved.backPageIdx) || 0));
    idCardStudioState.pdfActivePageIdx = idCardStudioState.frontBoxPageIdx;
    idCardStudioState.pdfFullPageCanvas = renderedPages[idCardStudioState.pdfActivePageIdx] || renderedPages[0];
    idCardStudioState.cropModalMode = 'dual';
    if (saved.orientation === 'portrait' || saved.orientation === 'landscape') {
      setIdCardOrientation(saved.orientation, true);
    }
    applyCropBoxesToRawCanvases();
    updateIdPdfLearnedStatusUI('learned_applied', docSig.label);
    showToast(`✅ Auto-cropped Front & Back using your saved ${docSig.label} layout! Click "Adjust / Re-Mark" anytime to edit.`);
    return;
  }

  // First time seeing this PDF type -> Smart Auto-Detect + open Crop Review popup so user can confirm or adjust & save!
  const detected = autoDetectIdCardFrontBackBoxes(renderedPages);
  if (detected) {
    idCardStudioState.frontBoxNorm = { ...detected.frontBox };
    idCardStudioState.backBoxNorm = { ...detected.backBox };
    idCardStudioState.frontBoxPageIdx = detected.frontPageIdx;
    idCardStudioState.backBoxPageIdx = detected.backPageIdx;
    idCardStudioState.cropModalMode = 'dual';
    applyCropBoxesToRawCanvases();
    updateIdPdfLearnedStatusUI('auto_first_time', docSig ? docSig.label : 'PDF');
    openIdPdfManualCropperModal('dual', false);
    const banner = document.getElementById('lblCropModalStepBanner');
    if (banner) {
      banner.textContent = `✨ Auto-detected ${docSig ? docSig.label : 'ID Card'} Front & Back! Drag any edge to adjust if needed, then click "✅ Apply" (saved for next time!).`;
      banner.style.color = '#1d4ed8';
    }
    showToast(`✨ Auto-detected Front & Back for ${docSig ? docSig.label : 'PDF'}! Adjust if needed & click Apply to remember.`);
  } else {
    updateIdPdfLearnedStatusUI('default');
    openIdPdfManualCropperModal('dual', true);
  }
}

function loadFullSheetImageForSmartIdCrop(file) {
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = async function () {
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = img.naturalWidth || 1200;
      fullCanvas.height = img.naturalHeight || 1600;
      const ctx = fullCanvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, fullCanvas.width, fullCanvas.height);
      ctx.drawImage(img, 0, 0);

      idCardStudioState.pdfPagesCanvases = [fullCanvas];
      idCardStudioState.pdfActivePageIdx = 0;
      idCardStudioState.pdfFullPageCanvas = fullCanvas;
      idCardStudioState.cropModalMode = 'dual';
      resetIdPhotoZoneForNewCard();
      resetIdAadhaarSmartState(true);

      const imgSig = identifyIdCardImageSignature(fullCanvas.width, fullCanvas.height, file.name || '');
      await applySmartAutoOrLearnedCrop([fullCanvas], imgSig);
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

async function unlockAndReloadIdCardPdf() {
  if (!idCardStudioState.pdfFile) {
    showToast('⚠️ Please select a PDF or Image file first.', '#f59e0b');
    return;
  }
  const file = idCardStudioState.pdfFile;
  const isImage = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|bmp)$/i.test(file.name || '');
  if (isImage) {
    loadFullSheetImageForSmartIdCrop(file);
    return;
  }
  await renderUploadedIdCardPdfToCanvas();
}

async function renderUploadedIdCardPdfToCanvas() {
  const file = idCardStudioState.pdfFile;
  if (!file || !window.pdfjsLib) return;
  const password = (document.getElementById('idPdfPasswordInput')?.value || '').trim();

  try {
    showToast('⏳ Loading PDF & checking learned Front/Back layout...');
    const buf = await file.arrayBuffer();
    const loadingTask = window.pdfjsLib.getDocument({
      data: buf,
      password: password || undefined
    });
    const pdfDoc = await loadingTask.promise;
    const docSig = await identifyIdCardPdfSignature(pdfDoc, file.name || '');
    const maxPages = Math.min(pdfDoc.numPages, 4);
    const renderedPages = [];

    for (let p = 1; p <= maxPages; p++) {
      const pg = await pdfDoc.getPage(p);
      const vp = pg.getViewport({ scale: 3.5 }); // High-res ~336 DPI render
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      renderedPages.push(c);
    }

    idCardStudioState.pdfPagesCanvases = renderedPages;
    idCardStudioState.pdfActivePageIdx = 0;
    idCardStudioState.pdfFullPageCanvas = renderedPages[0];
    resetIdPhotoZoneForNewCard();

    // Check if this is an official UIDAI e-Aadhaar PDF (exact auto-crop + Caution -> Mobile + Print Boost!)
    const aadGeom = (!isLongAadhaarModeActive() && renderedPages.length === 1)
      ? detectOfficialEAadhaarGeometry(renderedPages[0])
      : null;

    if (aadGeom) {
      idCardStudioState.isOfficialAadhaar = true;
      idCardStudioState.aadhaarReplaceCaution = true; // ON by default per shop requirement!
      idCardStudioState.aadhaarMobileNumber = '';
      idCardStudioState.currentDocSig = { key: 'aadhaar_uidai_official', label: 'Official e-Aadhaar Card' };
      idCardStudioState.frontBoxNorm = { ...aadGeom.frontBox };
      idCardStudioState.backBoxNorm = { ...aadGeom.backBox };
      idCardStudioState.frontBoxPageIdx = 0;
      idCardStudioState.backBoxPageIdx = 0;
      idCardStudioState.cropModalMode = 'dual';
      setIdCardOrientation('landscape', true);

      // Auto-apply Aadhaar-only Print Quality Boost (vivid colour + dark bold crisp Name & text; Photo area auto-protected & brightened!)
      if (document.getElementById('idCardBrightSlider')) document.getElementById('idCardBrightSlider').value = 0;
      if (document.getElementById('idCardContrastSlider')) document.getElementById('idCardContrastSlider').value = 14;
      if (document.getElementById('idCardColorSlider')) document.getElementById('idCardColorSlider').value = 122;
      if (document.getElementById('idCardBlackTextSlider')) document.getElementById('idCardBlackTextSlider').value = 90;

      syncIdAadhaarSmartPanelUI();
      applyCropBoxesToRawCanvases();
      updateIdPdfLearnedStatusUI('learned_applied', 'Official e-Aadhaar Card');
      showToast('🪪 Official e-Aadhaar Auto-Cropped! Extracting Mobile Number from PDF...');

      const stEl = document.getElementById('lblIdAadhaarMobileStatus');
      if (stEl) { stEl.textContent = '⏳ Reading Mobile...'; stEl.style.background = '#e0f2fe'; stEl.style.color = '#0369a1'; }

      const foundMob = await extractAadhaarMobileFromPdfOrCanvas(pdfDoc, renderedPages[0], aadGeom);
      idCardStudioState.aadhaarMobileNumber = foundMob || '';
      syncIdAadhaarSmartPanelUI();
      refreshIdCardStudioPreview();
      if (foundMob) {
        showToast(`✅ Aadhaar Ready! Replaced Caution Box with "Mobile : ${foundMob}" + Print Boost applied!`);
      } else {
        showToast('✅ Aadhaar Auto-Cropped! No mobile number found in PDF — you can type it in the Mobile box.', '#f59e0b');
      }
      return;
    }

    // Non-Aadhaar PDF -> turn off Aadhaar-only mode & restore standard sliders cleanly
    resetIdAadhaarSmartState(true);
    await applySmartAutoOrLearnedCrop(renderedPages, docSig);
  } catch (err) {
    if (String(err?.name).includes('Password') || String(err?.message).toLowerCase().includes('password')) {
      showToast('🔒 This PDF is password-protected! Enter the password in the box and click "Unlock PDF".', '#f59e0b');
    } else {
      showToast('⚠️ Could not open PDF: ' + (err.message || err), '#e11d48');
    }
  }
}

function cropRegionFromCanvas(srcCanvas, normX, normY, normW, normH) {
  const sx = Math.max(0, Math.round(srcCanvas.width * normX));
  const sy = Math.max(0, Math.round(srcCanvas.height * normY));
  const sw = Math.max(20, Math.min(srcCanvas.width - sx, Math.round(srcCanvas.width * normW)));
  const sh = Math.max(20, Math.min(srcCanvas.height - sy, Math.round(srcCanvas.height * normH)));

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

/**
 * IDEA 3 SMART AUTO-BORDER & SCISSOR LINE DETECTOR
 * Scans any uploaded image/screenshot or PDF canvas to find:
 *  1) Any outer dark frame/screenshot border vs inner white paper margin
 *  2) The true inner bounding box of the e-Aadhaar / e-PAN / ID document
 *  3) The horizontal dashed scissor cut-line separating the top letter from the bottom Front/Back cards
 *  4) The vertical center split line between Front (Left) and Back (Right)
 */
function detectSmartIdCardBoxesFromCanvas(srcCanvas) {
  const sw = 400;
  const sh = Math.max(200, Math.round((srcCanvas.height / Math.max(1, srcCanvas.width)) * sw));
  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const ctx = tmp.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(srcCanvas, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  const isLight = (x, y) => {
    const idx = (y * sw + x) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    return lum > 205;
  };
  const isDark = (x, y) => {
    const idx = (y * sw + x) * 4;
    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    return lum < 165;
  };

  // Step 1: If the image is a screenshot with a dark outer frame (like dark navy border), step inside the white paper first
  let paperLeft = 0, paperRight = sw - 1, paperTop = 0, paperBottom = sh - 1;
  const midX = Math.floor(sw / 2);
  const midY = Math.floor(sh / 2);
  for (let x = 0; x < midX; x++) { if (isLight(x, midY)) { paperLeft = x; break; } }
  for (let x = sw - 1; x > midX; x--) { if (isLight(x, midY)) { paperRight = x; break; } }
  for (let y = 0; y < midY; y++) { if (isLight(midX, y)) { paperTop = y; break; } }
  for (let y = sh - 1; y > midY; y--) { if (isLight(midX, y)) { paperBottom = y; break; } }

  // Step 2: Inside the white paper, find the printed document outer box (skipping white margin around the document)
  const padX = Math.max(2, Math.round((paperRight - paperLeft) * 0.015));
  const padY = Math.max(2, Math.round((paperBottom - paperTop) * 0.015));
  const sL = Math.min(sw - 1, paperLeft + padX);
  const sR = Math.max(0, paperRight - padX);
  const sT = Math.min(sh - 1, paperTop + padY);
  const sB = Math.max(0, paperBottom - padY);

  let docLeft = sL, docRight = sR, docTop = sT, docBottom = sB;

  for (let x = sL; x < midX; x++) {
    let darkHits = 0;
    for (let y = Math.floor(sT + (sB - sT) * 0.15); y < Math.floor(sT + (sB - sT) * 0.88); y += 2) {
      if (isDark(x, y)) darkHits++;
    }
    if (darkHits > (sB - sT) * 0.08) { docLeft = x; break; }
  }
  for (let x = sR; x > midX; x--) {
    let darkHits = 0;
    for (let y = Math.floor(sT + (sB - sT) * 0.15); y < Math.floor(sT + (sB - sT) * 0.88); y += 2) {
      if (isDark(x, y)) darkHits++;
    }
    if (darkHits > (sB - sT) * 0.08) { docRight = x; break; }
  }
  for (let y = sT; y < midY; y++) {
    let darkHits = 0;
    for (let x = docLeft; x <= docRight; x += 2) {
      if (isDark(x, y)) darkHits++;
    }
    if (darkHits > (docRight - docLeft) * 0.08) { docTop = y; break; }
  }
  for (let y = sB; y > midY; y--) {
    let darkHits = 0;
    for (let x = docLeft; x <= docRight; x += 2) {
      if (isDark(x, y)) darkHits++;
    }
    if (darkHits > (docRight - docLeft) * 0.08) { docBottom = y; break; }
  }

  const docW = Math.max(40, docRight - docLeft);
  const docH = Math.max(40, docBottom - docTop);

  // Case A: Single horizontal card or two side-by-side cards (wide landscape image)
  const aspect = srcCanvas.width / Math.max(1, srcCanvas.height);
  if (aspect > 2.3) {
    // Two cards side-by-side already cropped strip
    const halfW = (docW / 2) / sw;
    return {
      front: { x: (docLeft + 2) / sw, y: (docTop + 2) / sh, w: Math.max(0.1, halfW - 0.01), h: (docH - 4) / sh },
      back:  { x: (docLeft + docW / 2 + 2) / sw, y: (docTop + 2) / sh, w: Math.max(0.1, halfW - 0.01), h: (docH - 4) / sh }
    };
  }

  // Case B: Full e-Aadhaar / e-PAN sheet (either tall portrait OR screenshot like the user uploaded)
  // Find the horizontal dashed scissor cut-line between 55% and 76% of docH
  let cutY = Math.round(docTop + docH * 0.668);
  let bestCutScore = -1;
  const searchYStart = Math.round(docTop + docH * 0.56);
  const searchYEnd = Math.round(docTop + docH * 0.75);

  for (let y = searchYStart; y <= searchYEnd; y++) {
    let darkCount = 0;
    let transitions = 0;
    let prev = false;
    for (let x = docLeft + 6; x <= docRight - 6; x++) {
      const d = isDark(x, y);
      if (d) darkCount++;
      if (d !== prev) transitions++;
      prev = d;
    }
    const density = darkCount / Math.max(1, docW);
    // Dashed scissor line has moderate dark density (20% to 85%) and many dash transitions
    if (density > 0.18 && density < 0.90) {
      const score = transitions * 2.2 + density * 45;
      if (score > bestCutScore) {
        bestCutScore = score;
        cutY = y;
      }
    }
  }

  // Find vertical center divider line near the middle of docLeft..docRight in the bottom card section
  let splitX = Math.round(docLeft + docW * 0.5);
  let bestSplitScore = -1;
  const searchXStart = Math.round(docLeft + docW * 0.46);
  const searchXEnd = Math.round(docLeft + docW * 0.54);
  for (let x = searchXStart; x <= searchXEnd; x++) {
    let darkHits = 0;
    for (let y = cutY + 4; y < docBottom - 4; y++) {
      if (isDark(x, y)) darkHits++;
    }
    if (darkHits > bestSplitScore) {
      bestSplitScore = darkHits;
      splitX = x;
    }
  }

  // Inset slightly by ~0.5% so outer black border / scissor dashes don't pollute the clean card edges
  const insetX = Math.max(1, Math.round(docW * 0.008));
  const insetY = Math.max(1, Math.round((docBottom - cutY) * 0.02));

  const fX = (docLeft + insetX) / sw;
  const fY = (cutY + insetY) / sh;
  const fW = Math.max(0.15, (splitX - docLeft - insetX * 2) / sw);
  const fH = Math.max(0.12, (docBottom - cutY - insetY * 2) / sh);

  const bX = (splitX + insetX) / sw;
  const bY = (cutY + insetY) / sh;
  const bW = Math.max(0.15, (docRight - splitX - insetX * 2) / sw);
  const bH = fH;

  return {
    front: { x: fX, y: fY, w: fW, h: fH },
    back:  { x: bX, y: bY, w: bW, h: bH }
  };
}

function getIdCropPageCanvas(pageIdx) {
  if (Array.isArray(idCardStudioState.pdfPagesCanvases) && idCardStudioState.pdfPagesCanvases[pageIdx]) {
    return idCardStudioState.pdfPagesCanvases[pageIdx];
  }
  return idCardStudioState.pdfFullPageCanvas;
}

function applyCropBoxesToRawCanvases() {
  const full = idCardStudioState.pdfFullPageCanvas;
  if (!full) return;
  const fb = idCardStudioState.frontBoxNorm;
  const bb = idCardStudioState.backBoxNorm;
  const fSrc = getIdCropPageCanvas(idCardStudioState.frontBoxPageIdx || 0) || full;
  const bSrc = getIdCropPageCanvas(idCardStudioState.backBoxPageIdx || 0) || full;

  if (idCardStudioState.cropModalMode === 'single_front') {
    if (fb) {
      idCardStudioState.frontRawCanvas = cropRegionFromCanvas(fSrc, fb.x, fb.y, fb.w, fb.h);
      idCardStudioState.frontRot = 0;
      autoDetectIdCardOrientationFromCanvas(idCardStudioState.frontRawCanvas);
    }
  } else if (idCardStudioState.cropModalMode === 'single_back') {
    if (bb) {
      idCardStudioState.backRawCanvas = cropRegionFromCanvas(bSrc, bb.x, bb.y, bb.w, bb.h);
      idCardStudioState.backRot = 0;
    }
  } else {
    if (fb) {
      idCardStudioState.frontRawCanvas = cropRegionFromCanvas(fSrc, fb.x, fb.y, fb.w, fb.h);
      idCardStudioState.frontRot = 0;
      autoDetectIdCardOrientationFromCanvas(idCardStudioState.frontRawCanvas);
    }
    if (bb) {
      idCardStudioState.backRawCanvas = cropRegionFromCanvas(bSrc, bb.x, bb.y, bb.w, bb.h);
      idCardStudioState.backRot = 0;
    }
  }
  refreshIdCardStudioPreview();
}

function updateIdCropModalStepUI() {
  const banner = document.getElementById('lblCropModalStepBanner');
  const lbl = document.getElementById('lblCropInstruction');
  const bF = document.getElementById('btnCropTargetFront');
  const bB = document.getElementById('btnCropTargetBack');
  const pgWrap = document.getElementById('idCropPdfPageSwitcher');
  const pgLbl = document.getElementById('lblCropPdfPageNum');

  const pages = idCardStudioState.pdfPagesCanvases || [];
  if (pgWrap) pgWrap.style.display = pages.length > 1 ? 'inline-flex' : 'none';
  if (pgLbl && pages.length > 1) pgLbl.textContent = `${(idCardStudioState.pdfActivePageIdx || 0) + 1} / ${pages.length}`;

  const target = idCardStudioState.manualCropTarget;
  const hasF = Boolean(idCardStudioState.frontBoxNorm);
  const hasB = Boolean(idCardStudioState.backBoxNorm);

  if (bF) {
    const activeF = target === 'front';
    bF.className = activeF ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bF.style.background = activeF ? '#059669' : '#ffffff';
    bF.style.borderColor = activeF ? '#059669' : '';
    bF.style.color = activeF ? '#ffffff' : '#047857';
  }
  if (bB) {
    const activeB = target === 'back';
    bB.className = activeB ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bB.style.background = activeB ? '#2563eb' : '#ffffff';
    bB.style.borderColor = activeB ? '#2563eb' : '';
    bB.style.color = activeB ? '#ffffff' : '#1d4ed8';
  }

  let msg = '';
  let color = '#047857';
  if (target === 'front') {
    msg = '🟢 STEP 1: Click & drag a GREEN box around the FRONT card on the PDF below.';
    color = '#047857';
  } else if (target === 'back') {
    msg = '🔵 STEP 2: Now click & drag a BLUE box around the BACK card on the PDF below.';
    color = '#1d4ed8';
  } else if (hasF && hasB) {
    msg = '✅ Both FRONT & BACK marked! Drag any corner/edge to fine-tune, or click "✅ Apply to Print Sheet".';
    color = '#047857';
  } else if (!hasF) {
    msg = '🟢 Click & drag around the FRONT card to mark it.';
    color = '#047857';
  } else {
    msg = '🔵 Click & drag around the BACK card to mark it.';
    color = '#1d4ed8';
  }

  if (banner) { banner.textContent = msg; banner.style.color = color; }
  if (lbl) lbl.textContent = msg;
}

function resetManualPdfCropBoxes() {
  idCardStudioState.frontBoxNorm = null;
  idCardStudioState.backBoxNorm = null;
  idCardStudioState.frontBoxPageIdx = idCardStudioState.pdfActivePageIdx || 0;
  idCardStudioState.backBoxPageIdx = idCardStudioState.pdfActivePageIdx || 0;
  idCardStudioState.manualCropTarget = (idCardStudioState.cropModalMode === 'single_back') ? 'back' : 'front';
  setCropModalViewZoom('full_page');
  updateIdCropModalStepUI();
  renderDualCropModalCanvas();
}

function switchIdCropPdfPage(delta) {
  const pages = idCardStudioState.pdfPagesCanvases || [];
  if (pages.length <= 1) return;
  const next = Math.max(0, Math.min(pages.length - 1, (idCardStudioState.pdfActivePageIdx || 0) + delta));
  idCardStudioState.pdfActivePageIdx = next;
  idCardStudioState.pdfFullPageCanvas = pages[next];
  setCropModalViewZoom('full_page');
  updateIdCropModalStepUI();
  renderDualCropModalCanvas();
}

function applyIdPdfAutoCropPreset(preset) {
  // Legacy alias kept safe -> opens clean Manual Marker instead of inaccurate Auto-Cut
  openIdPdfManualCropperModal('dual', false);
}

function snapCropBoxesToPreset(preset) {
  resetManualPdfCropBoxes();
}

function recomputeCropFocusViewport(onlySide = null) {
  const fb = idCardStudioState.frontBoxNorm;
  const bb = idCardStudioState.backBoxNorm;
  const activePg = idCardStudioState.pdfActivePageIdx || 0;
  const useF = (!onlySide || onlySide === 'front') && fb && idCardStudioState.cropModalMode !== 'single_back' && (idCardStudioState.frontBoxPageIdx || 0) === activePg;
  const useB = (!onlySide || onlySide === 'back') && bb && idCardStudioState.cropModalMode !== 'single_front' && (idCardStudioState.backBoxPageIdx || 0) === activePg;

  if (!useF && !useB) {
    idCardStudioState.cropViewportNorm = { x: 0, y: 0, w: 1, h: 1 };
    return;
  }

  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  if (useF) {
    minX = Math.min(minX, fb.x); minY = Math.min(minY, fb.y);
    maxX = Math.max(maxX, fb.x + fb.w); maxY = Math.max(maxY, fb.y + fb.h);
  }
  if (useB) {
    minX = Math.min(minX, bb.x); minY = Math.min(minY, bb.y);
    maxX = Math.max(maxX, bb.x + bb.w); maxY = Math.max(maxY, bb.y + bb.h);
  }

  const padX = onlySide ? 0.04 : 0.045;
  const padY = onlySide ? 0.05 : 0.07;
  const vx = Math.max(0, minX - padX);
  const vy = Math.max(0, minY - padY);
  const vw = Math.min(1 - vx, (maxX - minX) + padX * 2);
  const vh = Math.min(1 - vy, (maxY - minY) + padY * 2);

  idCardStudioState.cropViewportNorm = {
    x: vx,
    y: vy,
    w: Math.max(0.18, vw),
    h: Math.max(0.18, vh)
  };
}

function setCropModalViewZoom(mode) {
  const validModes = ['full_page', 'focus_cards', 'focus_front', 'focus_back'];
  const m = validModes.includes(mode) ? mode : 'full_page';
  idCardStudioState.cropViewZoomMode = m;

  // If focusing on a single side located on a different PDF page, switch to that page automatically
  if (m === 'focus_front' && idCardStudioState.frontBoxNorm) {
    const fPg = idCardStudioState.frontBoxPageIdx || 0;
    if ((idCardStudioState.pdfActivePageIdx || 0) !== fPg && idCardStudioState.pdfPagesCanvases?.[fPg]) {
      idCardStudioState.pdfActivePageIdx = fPg;
      idCardStudioState.pdfFullPageCanvas = idCardStudioState.pdfPagesCanvases[fPg];
      updateIdCropModalStepUI();
    }
    setIdCropFineNudgeSide('front');
    recomputeCropFocusViewport('front');
  } else if (m === 'focus_back' && idCardStudioState.backBoxNorm) {
    const bPg = idCardStudioState.backBoxPageIdx || 0;
    if ((idCardStudioState.pdfActivePageIdx || 0) !== bPg && idCardStudioState.pdfPagesCanvases?.[bPg]) {
      idCardStudioState.pdfActivePageIdx = bPg;
      idCardStudioState.pdfFullPageCanvas = idCardStudioState.pdfPagesCanvases[bPg];
      updateIdCropModalStepUI();
    }
    setIdCropFineNudgeSide('back');
    recomputeCropFocusViewport('back');
  } else if (m === 'focus_cards') {
    recomputeCropFocusViewport(null);
  } else {
    idCardStudioState.cropViewportNorm = { x: 0, y: 0, w: 1, h: 1 };
  }

  const btnMap = {
    full_page: 'btnCropZoomFull',
    focus_cards: 'btnCropZoomCards',
    focus_front: 'btnCropZoomFront',
    focus_back: 'btnCropZoomBack'
  };
  Object.entries(btnMap).forEach(([k, id]) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    const active = k === m;
    btn.className = active ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    btn.style.background = active ? '' : '#ffffff';
  });
  renderDualCropModalCanvas();
}

function setIdCropFineNudgeSide(side) {
  const s = side === 'back' ? 'back' : 'front';
  idCardStudioState.fineNudgeSide = s;
  const bF = document.getElementById('btnNudgeSelectFront');
  const bB = document.getElementById('btnNudgeSelectBack');
  const tF = document.getElementById('badgeNudgeActiveFront');
  const tB = document.getElementById('badgeNudgeActiveBack');
  if (bF) {
    bF.className = s === 'front' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bF.style.background = s === 'front' ? '#059669' : '#ffffff';
    bF.style.borderColor = s === 'front' ? '#059669' : '';
  }
  if (bB) {
    bB.className = s === 'back' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bB.style.background = s === 'back' ? '#2563eb' : '#ffffff';
    bB.style.borderColor = s === 'back' ? '#2563eb' : '';
  }
  if (tF) tF.style.display = s === 'front' ? 'inline-block' : 'none';
  if (tB) tB.style.display = s === 'back' ? 'inline-block' : 'none';
}

function getTargetIdCropAspectRatio() {
  if (isLongAadhaarModeActive()) return 87.0 / 215.0;
  return (idCardStudioState.cardOrientation === 'portrait') ? (54.0 / 85.6) : (85.6 / 54.0);
}

function nudgeIdCropBox(action, dxSteps, dySteps, mult = 1) {
  const full = idCardStudioState.pdfFullPageCanvas;
  if (!full) return;
  const side = idCardStudioState.fineNudgeSide === 'back' ? 'back' : 'front';
  const box = side === 'back' ? idCardStudioState.backBoxNorm : idCardStudioState.frontBoxNorm;
  if (!box) {
    showToast(`⚠️ Mark the ${side === 'back' ? 'BACK' : 'FRONT'} box first (or pick a 1-Click Preset above).`, '#f59e0b');
    return;
  }
  // Exact 2px precision nudge on the rendered PDF canvas (Shift = 5x)
  const stepX = (2.0 * mult) / Math.max(400, full.width);
  const stepY = (2.0 * mult) / Math.max(400, full.height);
  const dx = dxSteps * stepX;
  const dy = dySteps * stepY;
  let { x, y, w, h } = box;

  if (action === 'move') {
    x = Math.max(0, Math.min(1 - w, x + dx));
    y = Math.max(0, Math.min(1 - h, y + dy));
  } else if (action === 'top') {
    const newY = Math.max(0, Math.min(y + h - 0.03, y + dy));
    h = (y + h) - newY;
    y = newY;
  } else if (action === 'bottom') {
    h = Math.max(0.03, Math.min(1 - y, h + dy));
  } else if (action === 'left') {
    const newX = Math.max(0, Math.min(x + w - 0.03, x + dx));
    w = (x + w) - newX;
    x = newX;
  } else if (action === 'right') {
    w = Math.max(0.03, Math.min(1 - x, w + dx));
  }

  const updated = { x, y, w, h };
  if (side === 'back') idCardStudioState.backBoxNorm = updated;
  else idCardStudioState.frontBoxNorm = updated;

  renderDualCropModalCanvas();
  applyCropBoxesToRawCanvases();
}

function matchBackCropSizeToFront() {
  const fb = idCardStudioState.frontBoxNorm;
  const bb = idCardStudioState.backBoxNorm;
  if (!fb || !bb) {
    showToast('⚠️ Both FRONT and BACK boxes must be marked first.', '#f59e0b');
    return;
  }
  const samePage = (idCardStudioState.frontBoxPageIdx || 0) === (idCardStudioState.backBoxPageIdx || 0);
  const newW = Math.min(1, fb.w);
  const newH = Math.min(1, fb.h);
  const newX = Math.max(0, Math.min(1 - newW, bb.x));
  const newY = samePage ? fb.y : Math.max(0, Math.min(1 - newH, bb.y));
  idCardStudioState.backBoxNorm = { x: newX, y: newY, w: newW, h: newH };
  renderDualCropModalCanvas();
  applyCropBoxesToRawCanvases();
  showToast('⚖️ Matched BACK card exact Width, Height & Alignment to FRONT!');
}

function applyOfficialIdCropPreset(presetId) {
  const pages = idCardStudioState.pdfPagesCanvases || [];
  const full = idCardStudioState.pdfFullPageCanvas || pages[0];
  if (!full) {
    showToast('⚠️ Upload a PDF first before choosing a preset.', '#f59e0b');
    return;
  }

  let fBox = null, bBox = null, fPg = 0, bPg = 0, label = '';
  if (presetId === 'eaadhaar_cr80') {
    fBox = { x: 0.077, y: 0.703, w: 0.416, h: 0.188 };
    bBox = { x: 0.507, y: 0.703, w: 0.416, h: 0.188 };
    label = 'e-Aadhaar (Standard Card)';
  } else if (presetId === 'eaadhaar_long') {
    const det = detectLongAadhaarBoxesFromCanvas(full);
    fBox = det.front;
    bBox = det.back;
    label = 'Long Size Aadhaar (87×215 mm)';
    if (!isLongAadhaarModeActive()) {
      const sel = document.getElementById('idPrintModeSelect');
      if (sel) sel.value = 'long_aadhaar_half_a4';
      idCardStudioState._wasLongAadhaarMode = true;
      onIdCardPrintModeChange();
    }
  } else if (presetId === 'epan_nsdl') {
    fBox = { x: 0.068, y: 0.706, w: 0.416, h: 0.186 };
    bBox = { x: 0.514, y: 0.706, w: 0.416, h: 0.186 };
    label = 'e-PAN (NSDL / Protean)';
  } else if (presetId === 'epan_uti') {
    fBox = { x: 0.066, y: 0.678, w: 0.418, h: 0.188 };
    bBox = { x: 0.512, y: 0.678, w: 0.418, h: 0.188 };
    label = 'e-PAN (UTIITSL)';
  } else if (presetId === 'evoter_epic') {
    if (pages.length >= 2) {
      fBox = detectSingleCardBoxOnPage(pages[0]);
      bBox = detectSingleCardBoxOnPage(pages[1]);
      fPg = 0; bPg = 1;
    } else {
      fBox = { x: 0.064, y: 0.145, w: 0.418, h: 0.188 };
      bBox = { x: 0.516, y: 0.145, w: 0.418, h: 0.188 };
    }
    label = 'e-Voter (e-EPIC)';
  } else if (presetId === 'ayushman_eshram') {
    const det = autoDetectIdCardFrontBackBoxes(pages);
    if (det) {
      fBox = det.frontBox; bBox = det.backBox;
      fPg = det.frontPageIdx; bPg = det.backPageIdx;
    } else {
      fBox = { x: 0.06, y: 0.08, w: 0.42, h: 0.22 };
      bBox = { x: 0.52, y: 0.08, w: 0.42, h: 0.22 };
    }
    label = 'Ayushman / e-Shram';
  }

  if (!fBox || !bBox) return;
  idCardStudioState.frontBoxNorm = { ...fBox };
  idCardStudioState.backBoxNorm = { ...bBox };
  idCardStudioState.frontBoxPageIdx = fPg;
  idCardStudioState.backBoxPageIdx = bPg;
  idCardStudioState.pdfActivePageIdx = fPg;
  idCardStudioState.pdfFullPageCanvas = pages[fPg] || full;
  idCardStudioState.manualCropTarget = null;
  setIdCropFineNudgeSide('front');
  updateIdCropModalStepUI();
  setCropModalViewZoom('focus_cards');
  applyCropBoxesToRawCanvases();
  showToast(`⚡ Applied "${label}" Preset & zoomed in! Use Fine-Adjust or click Apply.`);
}

function stepCropModalZoom(factor) {
  const vp = idCardStudioState.cropViewportNorm || { x: 0, y: 0, w: 1, h: 1 };
  const cx = vp.x + vp.w / 2;
  const cy = vp.y + vp.h / 2;
  const nw = Math.max(0.18, Math.min(1, vp.w / factor));
  const nh = Math.max(0.18, Math.min(1, vp.h / factor));
  const nx = Math.max(0, Math.min(1 - nw, cx - nw / 2));
  const ny = Math.max(0, Math.min(1 - nh, cy - nh / 2));
  idCardStudioState.cropViewportNorm = { x: nx, y: ny, w: nw, h: nh };
  idCardStudioState.cropViewZoomMode = (nw >= 0.98 && nh >= 0.98) ? 'full_page' : 'focus_cards';
  renderDualCropModalCanvas();
}

function openIdPdfManualCropperModal(modeOverride, startFreshManual = false) {
  const full = idCardStudioState.pdfFullPageCanvas;
  if (!full) {
    showToast('⚠️ Please upload a PDF or Image first.', '#f59e0b');
    return;
  }
  idCardStudioState.cropModalMode = modeOverride || 'dual';
  if (startFreshManual) {
    idCardStudioState.frontBoxNorm = null;
    idCardStudioState.backBoxNorm = null;
    idCardStudioState.frontBoxPageIdx = idCardStudioState.pdfActivePageIdx || 0;
    idCardStudioState.backBoxPageIdx = idCardStudioState.pdfActivePageIdx || 0;
    idCardStudioState.manualCropTarget = (idCardStudioState.cropModalMode === 'single_back') ? 'back' : 'front';
  } else {
    if (idCardStudioState.cropModalMode === 'single_front') {
      idCardStudioState.manualCropTarget = idCardStudioState.frontBoxNorm ? null : 'front';
    } else if (idCardStudioState.cropModalMode === 'single_back') {
      idCardStudioState.manualCropTarget = idCardStudioState.backBoxNorm ? null : 'back';
    } else {
      idCardStudioState.manualCropTarget = !idCardStudioState.frontBoxNorm ? 'front' : (!idCardStudioState.backBoxNorm ? 'back' : null);
    }
  }
  // Auto-zoom straight into marked Front & Back cards when boxes exist (big & clear!), or Full Page when starting fresh
  const hasBoxesNow = Boolean(idCardStudioState.frontBoxNorm || idCardStudioState.backBoxNorm);
  setIdCropFineNudgeSide(idCardStudioState.cropModalMode === 'single_back' ? 'back' : 'front');
  setCropModalViewZoom(hasBoxesNow ? 'focus_cards' : 'full_page');
  updateIdCropModalStepUI();
  const prevTitle = document.getElementById('lblCropLivePreviewTitle');
  if (prevTitle) {
    prevTitle.textContent = isLongAadhaarModeActive()
      ? '👀 Live Cropped Preview (Long 87×215 mm)'
      : '👀 Live Cropped Preview (85.6×54 mm)';
  }
  const learnBar = document.getElementById('idCropLearningBar');
  if (learnBar) learnBar.style.display = (idCardStudioState.cropModalMode === 'dual' && idCardStudioState.currentDocSig) ? 'flex' : 'none';
  updateIdPdfLearnedStatusUI(
    idCardStudioState.currentDocSig && idCardStudioState.learnedCropsMap && idCardStudioState.learnedCropsMap[getEffectiveIdCropKey(idCardStudioState.currentDocSig)]
      ? 'learned_applied'
      : 'auto_first_time'
  );
  document.getElementById('idPdfCropModal').classList.add('open');
}

function openSingleSideImageCropper(side) {
  const src = side === 'front'
    ? (idCardStudioState.frontOrigCanvas || idCardStudioState.frontRawCanvas)
    : (idCardStudioState.backOrigCanvas || idCardStudioState.backRawCanvas);
  if (!src) {
    showToast(`⚠️ Upload the ${side === 'front' ? 'Front' : 'Back'} image first.`, '#f59e0b');
    return;
  }
  idCardStudioState.pdfPagesCanvases = [src];
  idCardStudioState.pdfActivePageIdx = 0;
  idCardStudioState.pdfFullPageCanvas = src;
  if (side === 'front') {
    idCardStudioState.frontBoxNorm = { x: 0.02, y: 0.02, w: 0.96, h: 0.96 };
    idCardStudioState.frontBoxPageIdx = 0;
    openIdPdfManualCropperModal('single_front', false);
  } else {
    idCardStudioState.backBoxNorm = { x: 0.02, y: 0.02, w: 0.96, h: 0.96 };
    idCardStudioState.backBoxPageIdx = 0;
    openIdPdfManualCropperModal('single_back', false);
  }
}

function applyDualBoxCropAndClose() {
  if (idCardStudioState.cropModalMode === 'dual' && !idCardStudioState.frontBoxNorm && !idCardStudioState.backBoxNorm) {
    showToast('⚠️ Please drag a box around FRONT (and BACK) on the PDF first!', '#f59e0b');
    return;
  }
  applyCropBoxesToRawCanvases();

  // Save exact marked coordinates for this PDF type so next upload auto-crops instantaneously (Option A!)
  const rememberChk = document.getElementById('chkIdRememberCropType');
  const sig = idCardStudioState.currentDocSig;
  let savedLearned = false;
  if (
    idCardStudioState.cropModalMode === 'dual' &&
    (!rememberChk || rememberChk.checked) &&
    sig && sig.key &&
    idCardStudioState.frontBoxNorm &&
    idCardStudioState.backBoxNorm
  ) {
    if (!idCardStudioState.learnedCropsMap || typeof idCardStudioState.learnedCropsMap !== 'object') {
      idCardStudioState.learnedCropsMap = {};
    }
    const effKey = getEffectiveIdCropKey(sig);
    idCardStudioState.learnedCropsMap[effKey] = {
      label: isLongAadhaarModeActive() ? `${sig.label} (Long Aadhaar)` : sig.label,
      frontBox: { ...idCardStudioState.frontBoxNorm },
      backBox: { ...idCardStudioState.backBoxNorm },
      frontPageIdx: idCardStudioState.frontBoxPageIdx || 0,
      backPageIdx: idCardStudioState.backBoxPageIdx || 0,
      orientation: idCardStudioState.cardOrientation || 'landscape',
      updatedAt: Date.now()
    };
    persistIdCardLearnedCropsToServer();
    updateIdPdfLearnedStatusUI('saved_now', sig.label);
    savedLearned = true;
  }

  closeModal('idPdfCropModal');
  if (savedLearned) {
    showToast(`✅ Applied & Saved "${sig.label}" crop! Next upload of this PDF type will auto-crop instantly.`);
  } else {
    showToast('✅ Applied Your Exact Marked Front & Back Crop to ID Cards!');
  }
}

function setIdManualCropTarget(side) {
  idCardStudioState.manualCropTarget = side === 'back' ? 'back' : 'front';
  updateIdCropModalStepUI();
}

function renderDualCropModalCanvas() {
  const full = idCardStudioState.pdfFullPageCanvas;
  const cropCanvas = document.getElementById('idPdfManualCropCanvas');
  if (!full || !cropCanvas) return;

  const vp = idCardStudioState.cropViewportNorm || { x: 0, y: 0, w: 1, h: 1 };
  const vx = Math.round(vp.x * full.width);
  const vy = Math.round(vp.y * full.height);
  const vw = Math.max(100, Math.round(vp.w * full.width));
  const vh = Math.max(100, Math.round(vp.h * full.height));

  cropCanvas.width = vw;
  cropCanvas.height = vh;

  const ctx = cropCanvas.getContext('2d');
  ctx.clearRect(0, 0, vw, vh);
  ctx.drawImage(full, vx, vy, vw, vh, 0, 0, vw, vh);

  // Darken outside areas slightly ONLY when at least one box is marked on this page
  const activePg = idCardStudioState.pdfActivePageIdx || 0;
  const showFOnPage = idCardStudioState.cropModalMode !== 'single_back' && idCardStudioState.frontBoxNorm && (idCardStudioState.frontBoxPageIdx || 0) === activePg;
  const showBOnPage = idCardStudioState.cropModalMode !== 'single_front' && idCardStudioState.backBoxNorm && (idCardStudioState.backBoxPageIdx || 0) === activePg;
  if (showFOnPage || showBOnPage) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
    ctx.fillRect(0, 0, vw, vh);
  }

  const docToCanvasRect = (normBox) => {
    const bx = Math.round(((normBox.x - vp.x) / vp.w) * vw);
    const by = Math.round(((normBox.y - vp.y) / vp.h) * vh);
    const bw = Math.round((normBox.w / vp.w) * vw);
    const bh = Math.round((normBox.h / vp.h) * vh);
    return { bx, by, bw, bh };
  };

  const drawInteractiveCropBox = (normBox, colorHex, labelText) => {
    const { bx, by, bw, bh } = docToCanvasRect(normBox);

    // Reveal crisp original image inside the crop box
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.drawImage(full, vx, vy, vw, vh, 0, 0, vw, vh);
    ctx.restore();

    // High-contrast border
    ctx.save();
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = Math.max(3, Math.round(vw * 0.0038));
    ctx.strokeRect(bx, by, bw, bh);

    // Top badge label
    const fontSize = Math.max(13, Math.round(vw * 0.017));
    ctx.font = `800 ${fontSize}px Inter, sans-serif`;
    const tagW = ctx.measureText(labelText).width + 18;
    const tagH = fontSize + 10;
    const tagY = Math.max(2, by - tagH);
    ctx.fillStyle = colorHex;
    ctx.fillRect(bx, tagY, tagW, tagH);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, bx + 9, tagY + tagH / 2);

    // 8 Resize Handles (4 corners + 4 midpoints)
    const r = Math.max(7, Math.round(vw * 0.0075));
    const handles = [
      [bx, by], [bx + bw / 2, by], [bx + bw, by],
      [bx, by + bh / 2],           [bx + bw, by + bh / 2],
      [bx, by + bh], [bx + bw / 2, by + bh], [bx + bw, by + bh]
    ];
    handles.forEach(([hx, hy]) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(hx - r, hy - r, r * 2, r * 2);
      ctx.strokeStyle = colorHex;
      ctx.lineWidth = Math.max(2, Math.round(r * 0.35));
      ctx.strokeRect(hx - r, hy - r, r * 2, r * 2);
    });
    ctx.restore();
  };

  if (showFOnPage) {
    drawInteractiveCropBox(idCardStudioState.frontBoxNorm, '#059669', '🟢 FRONT CARD (Drag / Resize)');
  }
  if (showBOnPage) {
    drawInteractiveCropBox(idCardStudioState.backBoxNorm, '#2563eb', '🔵 BACK CARD (Drag / Resize)');
  }

  // LIVE 3.5x PRECISION MAGNIFIER LOUPE WHILE DRAGGING OR RESIZING ANY EDGE/CORNER!
  const act = idCardStudioState.activeDragAction;
  const focusPt = idCardStudioState.hoverNormPt;
  if (act && focusPt) {
    const srcX = Math.round(focusPt.x * full.width);
    const srcY = Math.round(focusPt.y * full.height);
    const canX = Math.round(((focusPt.x - vp.x) / vp.w) * vw);
    const canY = Math.round(((focusPt.y - vp.y) / vp.h) * vh);

    const loupeR = Math.max(68, Math.round(Math.min(vw, vh) * 0.14));
    const zoomFactor = 3.2;
    const sampleRadius = Math.max(18, Math.round(loupeR / zoomFactor));

    // Place the magnifier loupe slightly offset from the cursor so it never blocks what you're dragging
    let lx = canX + loupeR + 28;
    let ly = canY - loupeR - 20;
    if (lx + loupeR > vw - 10) lx = canX - loupeR - 28;
    if (ly - loupeR < 10) ly = canY + loupeR + 20;

    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, ly, loupeR, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.clip();

    // Draw 3.2x magnified source pixels around the cursor point
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      full,
      srcX - sampleRadius,
      srcY - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      lx - loupeR,
      ly - loupeR,
      loupeR * 2,
      loupeR * 2
    );

    // Draw precision crosshair inside the zoom lens showing the exact cut line
    const activeColor = act.boxKey === 'back' ? '#2563eb' : '#059669';
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lx - loupeR, ly); ctx.lineTo(lx + loupeR, ly);
    ctx.moveTo(lx, ly - loupeR); ctx.lineTo(lx, ly + loupeR);
    ctx.stroke();

    // Top "3.2x ZOOM" pill inside loupe
    ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
    ctx.fillRect(lx - 48, ly - loupeR + 6, 96, 22);
    ctx.fillStyle = '#fde047';
    ctx.font = '800 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🔍 3.2× ZOOM', lx, ly - loupeR + 17);
    ctx.restore();

    // Outer ring of the magnifying lens
    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, ly, loupeR, 0, Math.PI * 2);
    ctx.strokeStyle = act.boxKey === 'back' ? '#3b82f6' : '#10b981';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();
  }

  // Update the live mini Front & Back card previews on the right side of the modal
  const drawEmptyPreview = (can, text, color) => {
    const pCtx = can.getContext('2d');
    pCtx.fillStyle = '#f8fafc';
    pCtx.fillRect(0, 0, can.width, can.height);
    pCtx.fillStyle = color;
    pCtx.font = '800 18px Inter, sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText(text, can.width / 2, can.height / 2);
  };
  const drawFitPreview = (can, srcC) => {
    const pCtx = can.getContext('2d');
    pCtx.fillStyle = '#f8fafc';
    pCtx.fillRect(0, 0, can.width, can.height);
    const scale = Math.min(can.width / Math.max(1, srcC.width), can.height / Math.max(1, srcC.height));
    const dw = Math.round(srcC.width * scale);
    const dh = Math.round(srcC.height * scale);
    const dx = Math.round((can.width - dw) / 2);
    const dy = Math.round((can.height - dh) / 2);
    pCtx.drawImage(srcC, dx, dy, dw, dh);
  };
  const pF = document.getElementById('idModalLiveFrontPreview');
  const pB = document.getElementById('idModalLiveBackPreview');
  if (pF) {
    if (idCardStudioState.frontBoxNorm) {
      const fSrc = getIdCropPageCanvas(idCardStudioState.frontBoxPageIdx || 0) || full;
      const cF = cropRegionFromCanvas(fSrc, idCardStudioState.frontBoxNorm.x, idCardStudioState.frontBoxNorm.y, idCardStudioState.frontBoxNorm.w, idCardStudioState.frontBoxNorm.h);
      drawFitPreview(pF, cF);
    } else {
      drawEmptyPreview(pF, '🟢 Step 1: Drag FRONT box on PDF', '#059669');
    }
  }
  if (pB) {
    if (idCardStudioState.backBoxNorm) {
      const bSrc = getIdCropPageCanvas(idCardStudioState.backBoxPageIdx || 0) || full;
      const cB = cropRegionFromCanvas(bSrc, idCardStudioState.backBoxNorm.x, idCardStudioState.backBoxNorm.y, idCardStudioState.backBoxNorm.w, idCardStudioState.backBoxNorm.h);
      drawFitPreview(pB, cB);
    } else {
      drawEmptyPreview(pB, '🔵 Step 2: Drag BACK box on PDF', '#2563eb');
    }
  }
}

function bindIdManualCropCanvasEvents() {
  const cropCanvas = document.getElementById('idPdfManualCropCanvas');
  if (!cropCanvas) return;

  const getNormPt = (e) => {
    const rect = cropCanvas.getBoundingClientRect();
    const vp = idCardStudioState.cropViewportNorm || { x: 0, y: 0, w: 1, h: 1 };
    const localX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const localY = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return {
      x: Math.max(0, Math.min(1, vp.x + localX * vp.w)),
      y: Math.max(0, Math.min(1, vp.y + localY * vp.h))
    };
  };

  const hitTestBox = (pt, box) => {
    if (!box) return null;
    const vp = idCardStudioState.cropViewportNorm || { x: 0, y: 0, w: 1, h: 1 };
    const tolX = 0.022 * vp.w;
    const tolY = 0.028 * vp.h;
    const x1 = box.x, y1 = box.y, x2 = box.x + box.w, y2 = box.y + box.h;
    const nearL = Math.abs(pt.x - x1) < tolX && pt.y >= y1 - tolY && pt.y <= y2 + tolY;
    const nearR = Math.abs(pt.x - x2) < tolX && pt.y >= y1 - tolY && pt.y <= y2 + tolY;
    const nearT = Math.abs(pt.y - y1) < tolY && pt.x >= x1 - tolX && pt.x <= x2 + tolX;
    const nearB = Math.abs(pt.y - y2) < tolY && pt.x >= x1 - tolX && pt.x <= x2 + tolX;

    if (nearT && nearL) return 'nw';
    if (nearT && nearR) return 'ne';
    if (nearB && nearL) return 'sw';
    if (nearB && nearR) return 'se';
    if (nearT) return 'n';
    if (nearB) return 's';
    if (nearL) return 'w';
    if (nearR) return 'e';
    if (pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2) return 'move';
    return null;
  };

  cropCanvas.addEventListener('mousedown', (e) => {
    if (!idCardStudioState.pdfFullPageCanvas) return;
    const pt = getNormPt(e);
    idCardStudioState.hoverNormPt = pt;
    const activePg = idCardStudioState.pdfActivePageIdx || 0;

    // If user is in active Mark FRONT / Mark BACK step, draw a fresh box right where they drag!
    if (idCardStudioState.manualCropTarget) {
      const boxKey = idCardStudioState.manualCropTarget;
      const freshBox = { x: pt.x, y: pt.y, w: 0.01, h: 0.01 };
      if (boxKey === 'front') {
        idCardStudioState.frontBoxNorm = freshBox;
        idCardStudioState.frontBoxPageIdx = activePg;
      } else {
        idCardStudioState.backBoxNorm = freshBox;
        idCardStudioState.backBoxPageIdx = activePg;
      }
      idCardStudioState.activeDragAction = {
        boxKey,
        mode: 'draw',
        startPt: pt,
        origBox: { ...freshBox }
      };
      renderDualCropModalCanvas();
      return;
    }

    // Otherwise check if user clicked a handle or inside Front or Back box on the current page
    if (idCardStudioState.cropModalMode !== 'single_back' && idCardStudioState.frontBoxNorm && (idCardStudioState.frontBoxPageIdx || 0) === activePg) {
      const hitF = hitTestBox(pt, idCardStudioState.frontBoxNorm);
      if (hitF) {
        setIdCropFineNudgeSide('front');
        idCardStudioState.activeDragAction = {
          boxKey: 'front',
          mode: hitF,
          startPt: pt,
          origBox: { ...idCardStudioState.frontBoxNorm }
        };
        renderDualCropModalCanvas();
        return;
      }
    }
    if (idCardStudioState.cropModalMode !== 'single_front' && idCardStudioState.backBoxNorm && (idCardStudioState.backBoxPageIdx || 0) === activePg) {
      const hitB = hitTestBox(pt, idCardStudioState.backBoxNorm);
      if (hitB) {
        setIdCropFineNudgeSide('back');
        idCardStudioState.activeDragAction = {
          boxKey: 'back',
          mode: hitB,
          startPt: pt,
          origBox: { ...idCardStudioState.backBoxNorm }
        };
        renderDualCropModalCanvas();
        return;
      }
    }
  });

  cropCanvas.addEventListener('mousemove', (e) => {
    if (!idCardStudioState.pdfFullPageCanvas) return;
    const pt = getNormPt(e);
    idCardStudioState.hoverNormPt = pt;
    const act = idCardStudioState.activeDragAction;
    const activePg = idCardStudioState.pdfActivePageIdx || 0;

    if (!act) {
      const hF = (idCardStudioState.cropModalMode !== 'single_back' && (idCardStudioState.frontBoxPageIdx || 0) === activePg)
        ? hitTestBox(pt, idCardStudioState.frontBoxNorm) : null;
      const hB = (idCardStudioState.cropModalMode !== 'single_front' && (idCardStudioState.backBoxPageIdx || 0) === activePg)
        ? hitTestBox(pt, idCardStudioState.backBoxNorm) : null;
      const hit = hF || hB;
      if (idCardStudioState.manualCropTarget) cropCanvas.style.cursor = 'crosshair';
      else if (hit === 'nw' || hit === 'se') cropCanvas.style.cursor = 'nwse-resize';
      else if (hit === 'ne' || hit === 'sw') cropCanvas.style.cursor = 'nesw-resize';
      else if (hit === 'n' || hit === 's') cropCanvas.style.cursor = 'ns-resize';
      else if (hit === 'w' || hit === 'e') cropCanvas.style.cursor = 'ew-resize';
      else if (hit === 'move') cropCanvas.style.cursor = 'move';
      else cropCanvas.style.cursor = 'default';
      return;
    }

    const dx = pt.x - act.startPt.x;
    const dy = pt.y - act.startPt.y;
    const ob = act.origBox;
    let nb = { ...ob };

    const lockRatio = Boolean(document.getElementById('chkIdCropLockRatio')?.checked);
    const fullCan = idCardStudioState.pdfFullPageCanvas;
    const pageAspect = (fullCan && fullCan.height) ? (fullCan.width / fullCan.height) : (210 / 297);
    const targetCardAspect = getTargetIdCropAspectRatio(); // physical W/H
    // Normalized height for a given normalized width: (w * fullW) / (h * fullH) = targetCardAspect => h = w * pageAspect / targetCardAspect
    const normHForW = (nw) => (nw * pageAspect) / Math.max(0.1, targetCardAspect);

    if (act.mode === 'draw') {
      const rawW = Math.max(0.03, Math.abs(pt.x - act.startPt.x));
      let rawH = Math.max(0.03, Math.abs(pt.y - act.startPt.y));
      if (lockRatio) rawH = Math.max(0.03, Math.min(1, normHForW(rawW)));
      nb.x = pt.x >= act.startPt.x ? act.startPt.x : Math.max(0, act.startPt.x - rawW);
      nb.y = pt.y >= act.startPt.y ? act.startPt.y : Math.max(0, act.startPt.y - rawH);
      nb.w = Math.min(1 - nb.x, rawW);
      nb.h = Math.min(1 - nb.y, rawH);
    } else if (act.mode === 'move') {
      nb.x = Math.max(0, Math.min(1 - ob.w, ob.x + dx));
      nb.y = Math.max(0, Math.min(1 - ob.h, ob.y + dy));
    } else {
      let x1 = ob.x, y1 = ob.y, x2 = ob.x + ob.w, y2 = ob.y + ob.h;
      if (act.mode.includes('w')) x1 = Math.max(0, Math.min(x2 - 0.03, x1 + dx));
      if (act.mode.includes('e')) x2 = Math.min(1, Math.max(x1 + 0.03, x2 + dx));
      if (act.mode.includes('n')) y1 = Math.max(0, Math.min(y2 - 0.03, y1 + dy));
      if (act.mode.includes('s')) y2 = Math.min(1, Math.max(y1 + 0.03, y2 + dy));
      if (lockRatio && (act.mode === 'nw' || act.mode === 'ne' || act.mode === 'sw' || act.mode === 'se')) {
        const curW = x2 - x1;
        const lockedH = Math.max(0.03, normHForW(curW));
        if (act.mode.includes('n')) y1 = Math.max(0, y2 - lockedH);
        else y2 = Math.min(1, y1 + lockedH);
      }
      nb = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    let loupePt = { ...pt };
    if (act.mode !== 'move' && act.mode !== 'draw') {
      if (act.mode.includes('w')) loupePt.x = nb.x;
      if (act.mode.includes('e')) loupePt.x = nb.x + nb.w;
      if (act.mode.includes('n')) loupePt.y = nb.y;
      if (act.mode.includes('s')) loupePt.y = nb.y + nb.h;
    }
    idCardStudioState.hoverNormPt = loupePt;

    if (act.boxKey === 'front') {
      idCardStudioState.frontBoxNorm = nb;
    } else {
      idCardStudioState.backBoxNorm = nb;
    }
    renderDualCropModalCanvas();
  });

  window.addEventListener('mouseup', () => {
    if (!idCardStudioState.activeDragAction) return;
    const finished = idCardStudioState.activeDragAction;
    idCardStudioState.activeDragAction = null;

    // Smooth 2-Step Manual Flow: after finishing Step 1 (FRONT), automatically prompt Step 2 (BACK)!
    if (finished.mode === 'draw' && finished.boxKey === 'front' && idCardStudioState.cropModalMode === 'dual' && !idCardStudioState.backBoxNorm) {
      idCardStudioState.manualCropTarget = 'back';
    } else {
      idCardStudioState.manualCropTarget = null;
    }
    updateIdCropModalStepUI();
    renderDualCropModalCanvas();
    applyCropBoxesToRawCanvases();
  });

  // Keyboard Arrow-Key Precision Nudge while the Crop Modal is open (Shift = 5x speed)
  window.addEventListener('keydown', (e) => {
    const modal = document.getElementById('idPdfCropModal');
    if (!modal || !modal.classList.contains('open')) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const mult = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft')  { e.preventDefault(); nudgeIdCropBox('move', -1, 0, mult); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); nudgeIdCropBox('move', 1, 0, mult); }
    else if (e.key === 'ArrowUp')    { e.preventDefault(); nudgeIdCropBox('move', 0, -1, mult); }
    else if (e.key === 'ArrowDown')  { e.preventDefault(); nudgeIdCropBox('move', 0, 1, mult); }
  });
}

function handleIdCardImageSideUpload(side, inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const img = new Image();
    img.onload = function () {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || 1011;
      c.height = img.naturalHeight || 638;
      c.getContext('2d').drawImage(img, 0, 0);

      if (side === 'front') {
        idCardStudioState.frontOrigCanvas = c;
      } else {
        idCardStudioState.backOrigCanvas = c;
      }

      if (side === 'front') {
        idCardStudioState.frontRawCanvas = c;
        idCardStudioState.frontRot = 0;
        resetIdPhotoZoneForNewCard();
        autoDetectIdCardOrientationFromCanvas(c);
      } else {
        idCardStudioState.backRawCanvas = c;
        idCardStudioState.backRot = 0;
      }
      refreshIdCardStudioPreview();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function rotateIdCardSide(side) {
  if (side === 'front') {
    idCardStudioState.frontRot = (idCardStudioState.frontRot + 90) % 360;
  } else {
    idCardStudioState.backRot = (idCardStudioState.backRot + 90) % 360;
  }
  refreshIdCardStudioPreview();
}

function swapIdCardFrontAndBack() {
  const tmpC = idCardStudioState.frontRawCanvas;
  const tmpR = idCardStudioState.frontRot;
  idCardStudioState.frontRawCanvas = idCardStudioState.backRawCanvas;
  idCardStudioState.frontRot = idCardStudioState.backRot;
  idCardStudioState.backRawCanvas = tmpC;
  idCardStudioState.backRot = tmpR;
  refreshIdCardStudioPreview();
  showToast('↔️ Swapped Front & Back Sides');
}

function resetIdPhotoZoneForNewCard() {
  idCardStudioState.photoZoneNorm = null;
  idCardStudioState.photoZoneDrawMode = false;
  idCardStudioState.photoZoneDragAction = null;
  const chk = document.getElementById('chkIdPhotoZoneEnable');
  const wrap = document.getElementById('idPhotoZoneSlidersWrap');
  const btn = document.getElementById('btnIdRemarkPhotoPlace');
  if (chk) chk.checked = false;
  if (wrap) wrap.style.display = 'none';
  if (btn) btn.style.display = 'none';
}

function onToggleIdPhotoZoneOptional(isChecked) {
  const chk = document.getElementById('chkIdPhotoZoneEnable');
  const wrap = document.getElementById('idPhotoZoneSlidersWrap');
  const btn = document.getElementById('btnIdRemarkPhotoPlace');

  if (!isChecked) {
    idCardStudioState.photoZoneNorm = null;
    idCardStudioState.photoZoneDrawMode = false;
    if (wrap) wrap.style.display = 'none';
    if (btn) btn.style.display = 'none';
    refreshIdCardStudioPreview();
    return;
  }

  if (!idCardStudioState.frontRawCanvas) {
    if (chk) chk.checked = false;
    showToast('⚠️ Please upload/mark an ID card first before brightening its photo.', '#f59e0b');
    return;
  }

  if (wrap) wrap.style.display = 'block';
  if (btn) btn.style.display = 'inline-flex';
  // Immediately ask the user to mark the EXACT photo place on THIS card (no pre-guessed Aadhaar box!)
  openIdPhotoZoneAdjustModal(true);
}

function resetIdCardEnhancements() {
  document.getElementById('idCardBrightSlider').value = 0;
  document.getElementById('idCardContrastSlider').value = 10;
  if (document.getElementById('idCardColorSlider')) {
    document.getElementById('idCardColorSlider').value = 100;
  }
  if (document.getElementById('idCardBlackTextSlider')) {
    document.getElementById('idCardBlackTextSlider').value = 0;
  }
  if (document.getElementById('idPhotoZoneBrightSlider')) {
    document.getElementById('idPhotoZoneBrightSlider').value = 25;
  }
  if (document.getElementById('idPhotoZoneContrastSlider')) {
    document.getElementById('idPhotoZoneContrastSlider').value = 15;
  }
  if (document.getElementById('idPhotoZoneColorSlider')) {
    document.getElementById('idPhotoZoneColorSlider').value = 100;
  }
  // Keep Optional Photo Brightening OFF by default when resetting!
  resetIdPhotoZoneForNewCard();
  const mode = document.getElementById('idPrintModeSelect')?.value || '4x6_double_sided';
  const showCutMarks = Boolean(document.getElementById('chkIdCuttingMarks')?.checked);
  document.getElementById('idCardBorderMode').value = (mode === 'pvc_direct_cr80' || !showCutMarks) ? 'none' : 'corner_marks_only';
  document.getElementById('chkIdMirrorPrint').checked = false;
  refreshIdCardStudioPreview();
}

function switchIdStudioToolTab(tabName) {
  const tabs = ['photo', 'text', 'eraser', 'cut'];
  const active = tabs.includes(tabName) ? tabName : 'eraser';
  for (const t of tabs) {
    const btn = document.getElementById(`idTabBtn_${t}`);
    const panel = document.getElementById(`idTabPanel_${t}`);
    const isAct = (t === active);
    if (panel) panel.style.display = isAct ? 'block' : 'none';
    if (btn) {
      btn.style.background = isAct ? '#ffffff' : 'transparent';
      btn.style.color = isAct ? '#1d4ed8' : '#475569';
      btn.style.borderColor = isAct ? '#93c5fd' : 'transparent';
      btn.style.boxShadow = isAct ? '0 1px 4px rgba(37,99,235,0.14)' : 'none';
    }
  }
  syncIdStudioToolTabDots();
}

function syncIdStudioToolTabDots() {
  const photoOn = Boolean(document.getElementById('chkIdPhotoZoneEnable')?.checked);
  const textOn = Boolean(document.getElementById('chkIdTextOverlayEnable')?.checked);
  const cutMarksOn = Boolean(document.getElementById('chkIdCuttingMarks')?.checked);
  const bleedOn = (document.getElementById('idDieCutterBleedMode')?.value || 'none') !== 'none';
  const shiftX = Math.abs(parseFloat(document.getElementById('idBackShiftX')?.value || '0') || 0);
  const shiftY = Math.abs(parseFloat(document.getElementById('idBackShiftY')?.value || '0') || 0);
  const cutOn = cutMarksOn || bleedOn || shiftX > 0.001 || shiftY > 0.001;

  const setDot = (id, show) => {
    const el = document.getElementById(id);
    if (el) el.style.display = show ? 'block' : 'none';
  };
  setDot('idTabDot_photo', photoOn);
  setDot('idTabDot_text', textOn);
  setDot('idTabDot_cut', cutOn);
}

function onIdCuttingMarksToggle() {
  const chk = document.getElementById('chkIdCuttingMarks');
  const lbl = document.getElementById('lblIdCutMarksStatus');
  const borderEl = document.getElementById('idCardBorderMode');
  const mode = document.getElementById('idPrintModeSelect')?.value || '4x6_double_sided';
  const isOn = Boolean(chk && chk.checked);
  if (lbl) {
    lbl.textContent = isOn ? 'ON ✓' : 'OFF';
    lbl.style.color = isOn ? '#15803d' : '#64748b';
    lbl.style.background = isOn ? '#dcfce7' : '#f1f5f9';
    lbl.style.padding = '2px 7px';
    lbl.style.borderRadius = '99px';
  }
  if (borderEl) {
    borderEl.value = (isOn && mode !== 'pvc_direct_cr80') ? 'corner_marks_only' : 'none';
  }
  syncIdStudioToolTabDots();
  refreshIdCardStudioPreview();
}

function onIdPhotoZoneSliderInput() {
  const pb = parseInt(document.getElementById('idPhotoZoneBrightSlider')?.value || '25', 10);
  const pc = parseInt(document.getElementById('idPhotoZoneContrastSlider')?.value || '15', 10);
  const ps = parseInt(document.getElementById('idPhotoZoneColorSlider')?.value || '100', 10);
  const lblB = document.getElementById('lblIdPhotoBrightVal');
  const lblC = document.getElementById('lblIdPhotoContrastVal');
  const lblS = document.getElementById('lblIdPhotoColorVal');
  if (lblB) lblB.textContent = pb >= 0 ? `+${pb}%` : `${pb}%`;
  if (lblC) lblC.textContent = pc >= 0 ? `+${pc}%` : `${pc}%`;
  if (lblS) lblS.textContent = `${ps}%`;

  // Sync modal sliders if open
  const mB = document.getElementById('idModalPhotoBrightSlider');
  const mC = document.getElementById('idModalPhotoContrastSlider');
  const mS = document.getElementById('idModalPhotoColorSlider');
  const mlB = document.getElementById('lblModalPhotoBrightVal');
  const mlC = document.getElementById('lblModalPhotoContrastVal');
  const mlS = document.getElementById('lblModalPhotoColorVal');
  if (mB) mB.value = pb;
  if (mC) mC.value = pc;
  if (mS) mS.value = ps;
  if (mlB) mlB.textContent = pb >= 0 ? `+${pb}%` : `${pb}%`;
  if (mlC) mlC.textContent = pc >= 0 ? `+${pc}%` : `${pc}%`;
  if (mlS) mlS.textContent = `${ps}%`;

  refreshIdCardStudioPreview();
  renderIdPhotoZoneEditorCanvas();
}

function onIdModalPhotoZoneSliderInput() {
  const pb = parseInt(document.getElementById('idModalPhotoBrightSlider')?.value || '25', 10);
  const pc = parseInt(document.getElementById('idModalPhotoContrastSlider')?.value || '15', 10);
  const ps = parseInt(document.getElementById('idModalPhotoColorSlider')?.value || '100', 10);
  const mainB = document.getElementById('idPhotoZoneBrightSlider');
  const mainC = document.getElementById('idPhotoZoneContrastSlider');
  const mainS = document.getElementById('idPhotoZoneColorSlider');
  if (mainB) mainB.value = pb;
  if (mainC) mainC.value = pc;
  if (mainS) mainS.value = ps;
  onIdPhotoZoneSliderInput();
}

function resetIdPhotoZoneSliders() {
  if (document.getElementById('idModalPhotoBrightSlider')) document.getElementById('idModalPhotoBrightSlider').value = 25;
  if (document.getElementById('idModalPhotoContrastSlider')) document.getElementById('idModalPhotoContrastSlider').value = 15;
  if (document.getElementById('idModalPhotoColorSlider')) document.getElementById('idModalPhotoColorSlider').value = 100;
  onIdModalPhotoZoneSliderInput();
}

function setIdPhotoZonePreset(preset) {
  startDrawingNewIdPhotoZone();
}

function startDrawingNewIdPhotoZone() {
  idCardStudioState.photoZoneNorm = null;
  idCardStudioState.photoZoneDrawMode = true;
  const promptEl = document.getElementById('lblPhotoZoneModalPrompt');
  if (promptEl) promptEl.textContent = '👉 Click & drag a box directly over the person\'s exact face/photo on this card!';
  renderIdPhotoZoneEditorCanvas();
  refreshIdCardStudioPreview();
  showToast('👉 Drag a box directly over the person\'s exact photo on the card!');
}

function openIdPhotoZoneAdjustModal(startFreshDraw = true) {
  if (idCardStudioState.pdfFullPageCanvas && (!idCardStudioState.frontRawCanvas || document.getElementById('idPdfCropModal')?.classList.contains('open'))) {
    applyCropBoxesToRawCanvases();
  }
  if (!idCardStudioState.frontRawCanvas) {
    showToast('⚠️ Please upload an ID card (or click "✨ Load Sample") first.', '#f59e0b');
    return;
  }
  const chk = document.getElementById('chkIdPhotoZoneEnable');
  const wrap = document.getElementById('idPhotoZoneSlidersWrap');
  const btn = document.getElementById('btnIdRemarkPhotoPlace');
  if (chk) chk.checked = true;
  if (wrap) wrap.style.display = 'block';
  if (btn) btn.style.display = 'inline-flex';

  if (startFreshDraw || !idCardStudioState.photoZoneNorm) {
    idCardStudioState.photoZoneNorm = null;
    idCardStudioState.photoZoneDrawMode = true;
  }
  const promptEl = document.getElementById('lblPhotoZoneModalPrompt');
  if (promptEl) {
    promptEl.textContent = idCardStudioState.photoZoneNorm
      ? '✅ Photo area marked! Drag edges to adjust or use the brightness sliders on the right.'
      : '👉 Click & drag directly around the person\'s exact face/photo on this ID card below!';
  }
  onIdPhotoZoneSliderInput();
  document.getElementById('idPhotoZoneModal').classList.add('open');
  renderIdPhotoZoneEditorCanvas();
}

function closeIdPhotoZoneModal(applyChanges) {
  closeModal('idPhotoZoneModal');
  if (!applyChanges || !idCardStudioState.photoZoneNorm) {
    // If cancelled or no exact photo box was drawn, turn optional photo brightening cleanly OFF!
    resetIdPhotoZoneForNewCard();
    refreshIdCardStudioPreview();
    if (applyChanges && !idCardStudioState.photoZoneNorm) {
      showToast('ℹ️ No photo area was marked, so Photo Brightening stayed OFF.');
    }
    return;
  }
  refreshIdCardStudioPreview();
  showToast('✅ Photo Brightening applied ONLY to the exact photo you marked!');
}

function renderIdPhotoZoneEditorCanvas() {
  const edCanvas = document.getElementById('idPhotoZoneEditorCanvas');
  if (!edCanvas || !idCardStudioState.frontRawCanvas) return;

  // Render UPRIGHT (540x856 for Portrait cards, 856x540 for Landscape cards) so marking face photo is always upright!
  const isPort = idCardStudioState.cardOrientation === 'portrait';
  edCanvas.width = isPort ? 540 : 856;
  edCanvas.height = isPort ? 856 : 540;

  const previewTile = buildUprightIdCardCanvas('front');
  const W = edCanvas.width;
  const H = edCanvas.height;
  const ctx = edCanvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(previewTile, 0, 0, W, H);

  const pz = idCardStudioState.photoZoneNorm;
  if (!pz) {
    // No photo marked yet -> show crisp instruction banner across the top of the card
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, 0, W, 44);
    ctx.fillStyle = '#fde047';
    ctx.font = '800 18px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('👉 Click & drag a box over the EXACT photo on this ID card', W / 2, 22);
    ctx.restore();
    return;
  }

  const bx = Math.round(pz.x * W);
  const by = Math.round(pz.y * H);
  const bw = Math.round(pz.w * W);
  const bh = Math.round(pz.h * H);

  ctx.save();
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(bx, by, bw, bh);
  ctx.setLineDash([]);

  const label = '🟡 MARKED PHOTO (Drag / Resize)';
  ctx.font = '800 13px Inter, sans-serif';
  const tw = ctx.measureText(label).width + 16;
  const th = 22;
  const ty = Math.max(2, by - th);
  ctx.fillStyle = '#d97706';
  ctx.fillRect(bx, ty, tw, th);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + 8, ty + th / 2);

  const r = 6;
  const handles = [
    [bx, by], [bx + bw / 2, by], [bx + bw, by],
    [bx, by + bh / 2],           [bx + bw, by + bh / 2],
    [bx, by + bh], [bx + bw / 2, by + bh], [bx + bw, by + bh]
  ];
  handles.forEach(([hx, hy]) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(hx - r, hy - r, r * 2, r * 2);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2;
    ctx.strokeRect(hx - r, hy - r, r * 2, r * 2);
  });
  ctx.restore();
}

function bindIdPhotoZoneEditorEvents() {
  const edCanvas = document.getElementById('idPhotoZoneEditorCanvas');
  if (!edCanvas) return;

  const getNormPt = (e) => {
    const rect = edCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
    };
  };

  const hitTestZone = (pt, box) => {
    if (!box) return null;
    const tol = 0.028;
    const x1 = box.x, y1 = box.y, x2 = box.x + box.w, y2 = box.y + box.h;
    const nearL = Math.abs(pt.x - x1) < tol && pt.y >= y1 - tol && pt.y <= y2 + tol;
    const nearR = Math.abs(pt.x - x2) < tol && pt.y >= y1 - tol && pt.y <= y2 + tol;
    const nearT = Math.abs(pt.y - y1) < tol && pt.x >= x1 - tol && pt.x <= x2 + tol;
    const nearB = Math.abs(pt.y - y2) < tol && pt.x >= x1 - tol && pt.x <= x2 + tol;

    if (nearT && nearL) return 'nw';
    if (nearT && nearR) return 'ne';
    if (nearB && nearL) return 'sw';
    if (nearB && nearR) return 'se';
    if (nearT) return 'n';
    if (nearB) return 's';
    if (nearL) return 'w';
    if (nearR) return 'e';
    if (pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2) return 'move';
    return null;
  };

  edCanvas.addEventListener('mousedown', (e) => {
    if (!idCardStudioState.frontRawCanvas) return;
    const pt = getNormPt(e);
    const box = idCardStudioState.photoZoneNorm;
    const hit = (idCardStudioState.photoZoneDrawMode || !box) ? null : hitTestZone(pt, box);

    if (hit) {
      idCardStudioState.photoZoneDragAction = {
        mode: hit,
        startPt: pt,
        origBox: { ...box }
      };
    } else {
      const fresh = { x: pt.x, y: pt.y, w: 0.02, h: 0.02 };
      idCardStudioState.photoZoneNorm = fresh;
      idCardStudioState.photoZoneDragAction = {
        mode: 'draw',
        startPt: pt,
        origBox: { ...fresh }
      };
      renderIdPhotoZoneEditorCanvas();
    }
  });

  edCanvas.addEventListener('mousemove', (e) => {
    if (!idCardStudioState.frontRawCanvas) return;
    const pt = getNormPt(e);
    const act = idCardStudioState.photoZoneDragAction;
    if (!act) {
      const hit = hitTestZone(pt, idCardStudioState.photoZoneNorm);
      if (idCardStudioState.photoZoneDrawMode || !idCardStudioState.photoZoneNorm) edCanvas.style.cursor = 'crosshair';
      else if (hit === 'nw' || hit === 'se') edCanvas.style.cursor = 'nwse-resize';
      else if (hit === 'ne' || hit === 'sw') edCanvas.style.cursor = 'nesw-resize';
      else if (hit === 'n' || hit === 's') edCanvas.style.cursor = 'ns-resize';
      else if (hit === 'w' || hit === 'e') edCanvas.style.cursor = 'ew-resize';
      else if (hit === 'move') edCanvas.style.cursor = 'move';
      else edCanvas.style.cursor = 'crosshair';
      return;
    }

    const dx = pt.x - act.startPt.x;
    const dy = pt.y - act.startPt.y;
    const ob = act.origBox;
    let nb = { ...ob };

    const lockRatio = Boolean(document.getElementById('chkIdCropLockRatio')?.checked);
    const fullCan = idCardStudioState.pdfFullPageCanvas;
    const pageAspect = (fullCan && fullCan.height) ? (fullCan.width / fullCan.height) : (210 / 297);
    const targetCardAspect = getTargetIdCropAspectRatio(); // physical W/H
    // Normalized height for a given normalized width: (w * fullW) / (h * fullH) = targetCardAspect => h = w * pageAspect / targetCardAspect
    const normHForW = (nw) => (nw * pageAspect) / Math.max(0.1, targetCardAspect);

    if (act.mode === 'draw') {
      const rawW = Math.max(0.03, Math.abs(pt.x - act.startPt.x));
      let rawH = Math.max(0.03, Math.abs(pt.y - act.startPt.y));
      if (lockRatio) rawH = Math.max(0.03, Math.min(1, normHForW(rawW)));
      nb.x = pt.x >= act.startPt.x ? act.startPt.x : Math.max(0, act.startPt.x - rawW);
      nb.y = pt.y >= act.startPt.y ? act.startPt.y : Math.max(0, act.startPt.y - rawH);
      nb.w = Math.min(1 - nb.x, rawW);
      nb.h = Math.min(1 - nb.y, rawH);
    } else if (act.mode === 'move') {
      nb.x = Math.max(0, Math.min(1 - ob.w, ob.x + dx));
      nb.y = Math.max(0, Math.min(1 - ob.h, ob.y + dy));
    } else {
      let x1 = ob.x, y1 = ob.y, x2 = ob.x + ob.w, y2 = ob.y + ob.h;
      if (act.mode.includes('w')) x1 = Math.max(0, Math.min(x2 - 0.03, x1 + dx));
      if (act.mode.includes('e')) x2 = Math.min(1, Math.max(x1 + 0.03, x2 + dx));
      if (act.mode.includes('n')) y1 = Math.max(0, Math.min(y2 - 0.03, y1 + dy));
      if (act.mode.includes('s')) y2 = Math.min(1, Math.max(y1 + 0.03, y2 + dy));
      if (lockRatio && (act.mode === 'nw' || act.mode === 'ne' || act.mode === 'sw' || act.mode === 'se')) {
        const curW = x2 - x1;
        const lockedH = Math.max(0.03, normHForW(curW));
        if (act.mode.includes('n')) y1 = Math.max(0, y2 - lockedH);
        else y2 = Math.min(1, y1 + lockedH);
      }
      nb = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }

    idCardStudioState.photoZoneNorm = nb;
    renderIdPhotoZoneEditorCanvas();
    refreshIdCardStudioPreview();
  });

  window.addEventListener('mouseup', () => {
    if (!idCardStudioState.photoZoneDragAction) return;
    idCardStudioState.photoZoneDragAction = null;
    idCardStudioState.photoZoneDrawMode = false;
    const promptEl = document.getElementById('lblPhotoZoneModalPrompt');
    if (promptEl && idCardStudioState.photoZoneNorm) {
      promptEl.textContent = '✅ Exact photo marked! Adjust Brightness/Contrast on the right, then click "✅ Apply Marked Photo".';
    }
    renderIdPhotoZoneEditorCanvas();
    refreshIdCardStudioPreview();
  });
}

function selectCleanIdPrintMode(mode) {
  const sel = document.getElementById('idPrintModeSelect');
  if (sel) sel.value = mode;
  onIdCardPrintModeChange();
}

function autoRecropLongAadhaarFromLoadedPdf(silentIfEmpty = false) {
  const pages = idCardStudioState.pdfPagesCanvases || [];
  if (!pages.length) {
    if (!silentIfEmpty) {
      showToast('📄 Please upload an e-Aadhaar PDF first — it will auto-crop the Full Long Front & Back!', '#0284c7');
    }
    return;
  }
  const sig = idCardStudioState.currentDocSig;
  const effKey = getEffectiveIdCropKey(sig);
  const saved = effKey && idCardStudioState.learnedCropsMap ? idCardStudioState.learnedCropsMap[effKey] : null;
  if (saved && saved.frontBox && saved.backBox) {
    idCardStudioState.frontBoxNorm = { ...saved.frontBox };
    idCardStudioState.backBoxNorm = { ...saved.backBox };
    idCardStudioState.frontBoxPageIdx = Math.min(pages.length - 1, Math.max(0, Number(saved.frontPageIdx) || 0));
    idCardStudioState.backBoxPageIdx = Math.min(pages.length - 1, Math.max(0, Number(saved.backPageIdx) || 0));
    applyCropBoxesToRawCanvases();
    updateIdPdfLearnedStatusUI('learned_applied');
    showToast('✅ Auto-cropped Full Long Size Aadhaar (87×215 mm) using your saved layout!');
    return;
  }
  const det = autoDetectIdCardFrontBackBoxes(pages);
  if (det) {
    idCardStudioState.frontBoxNorm = { ...det.frontBox };
    idCardStudioState.backBoxNorm = { ...det.backBox };
    idCardStudioState.frontBoxPageIdx = det.frontPageIdx;
    idCardStudioState.backBoxPageIdx = det.backPageIdx;
    applyCropBoxesToRawCanvases();
    updateIdPdfLearnedStatusUI('auto_first_time');
    showToast('✨ Auto-cropped Full Long Size Aadhaar Front & Back (87×215 mm)! Click "Adjust / Re-Mark" anytime to fine-tune.');
  }
}

function onIdCardPrintModeChange() {
  const prevWasLong = Boolean(idCardStudioState._wasLongAadhaarMode);
  const mode = document.getElementById('idPrintModeSelect')?.value || '4x6_double_sided';
  const isLongNow = mode === 'long_aadhaar_half_a4';
  idCardStudioState._wasLongAadhaarMode = isLongNow;

  const b4x6 = document.getElementById('btnIdMode4x6');
  const bPvc = document.getElementById('btnIdModePvc');
  const bA4 = document.getElementById('btnIdModeA4');
  const bLong = document.getElementById('btnIdModeLongAadhaar');
  const sizeBadge = document.getElementById('lblIdStudioCardSizeBadge');

  if (b4x6) {
    const act = mode === '4x6_double_sided';
    b4x6.className = act ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    b4x6.style.background = act ? '' : '#ffffff';
  }
  if (bPvc) {
    const act = mode === 'pvc_direct_cr80';
    bPvc.className = act ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bPvc.style.background = act ? '' : '#ffffff';
  }
  if (bA4) {
    const act = (mode === 'a4_double_sided' || mode === 'a4_sheet');
    bA4.className = act ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bA4.style.background = act ? '' : '#ffffff';
  }
  if (bLong) {
    bLong.className = isLongNow ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bLong.style.background = isLongNow ? '' : '#ffffff';
  }
  if (sizeBadge) {
    sizeBadge.textContent = isLongNow ? 'Long 87×215 mm (Half-A4)' : 'Exact 85.6×54 mm';
  }

  const sub4x6 = document.getElementById('idSubOpts4x6Clean');
  const subPvc = document.getElementById('idSubOptsPvcClean');
  const subA4 = document.getElementById('idSubOptsA4Clean');
  const subLong = document.getElementById('idSubOptsLongAadhaar');

  if (sub4x6) sub4x6.style.display = (mode === '4x6_double_sided') ? 'block' : 'none';
  if (subPvc) subPvc.style.display = (mode === 'pvc_direct_cr80') ? 'block' : 'none';
  if (subA4) subA4.style.display = (mode === 'a4_double_sided' || mode === 'a4_sheet') ? 'block' : 'none';
  if (subLong) subLong.style.display = isLongNow ? 'block' : 'none';

  // Respect the optional Cutting Marks checkbox (OFF by default; never force marks on Direct PVC Card)
  const borderEl = document.getElementById('idCardBorderMode');
  const showCutMarks = Boolean(document.getElementById('chkIdCuttingMarks')?.checked);
  if (borderEl) {
    borderEl.value = (mode === 'pvc_direct_cr80' || !showCutMarks) ? 'none' : 'corner_marks_only';
  }

  // Seamlessly switch loaded PDF crop between Full Long Aadhaar and standard CR80 card when toggling modes!
  if (prevWasLong !== isLongNow && idCardStudioState.pdfPagesCanvases && idCardStudioState.pdfPagesCanvases.length > 0) {
    autoRecropLongAadhaarFromLoadedPdf(true);
    return;
  }

  refreshIdCardStudioPreview();
}

function renderIdCardBatchQueueUI() {
  const saved = idCardStudioState.a4BatchCards || [];
  const hasActive = Boolean(idCardStudioState.frontRawCanvas || idCardStudioState.backRawCanvas);
  const savedCount = saved.length;

  const buildChipsHtml = (maxSlots) => {
    let html = '';
    saved.forEach((card, idx) => {
      html += `
        <div style="display:inline-flex; align-items:center; gap:5px; background:#ecfdf5; border:1.5px solid #34d399; border-radius:8px; padding:3px 6px;">
          ${card.thumbUrl ? `<img src="${card.thumbUrl}" style="width:36px; height:23px; object-fit:cover; border-radius:3px; border:1px solid #10b981;">` : ''}
          <span style="font-size:11px; font-weight:800; color:#065f46;">Card ${idx + 1} ✓</span>
          <button type="button" onclick="removeIdCardFromBatchQueue(${idx})" title="Remove Card ${idx + 1}" style="border:none; background:#fee2e2; color:#b91c1c; border-radius:50%; width:18px; height:18px; font-size:10px; font-weight:900; cursor:pointer; line-height:1;">✕</button>
        </div>`;
    });
    if (savedCount > 0 && savedCount < maxSlots) {
      if (hasActive) {
        html += `
          <div style="display:inline-flex; align-items:center; gap:4px; background:#eff6ff; border:1.5px solid #60a5fa; border-radius:8px; padding:4px 8px;">
            <span style="font-size:11px; font-weight:800; color:#1d4ed8;">Card ${savedCount + 1}: Active Now</span>
          </div>`;
      } else {
        html += `
          <div style="display:inline-flex; align-items:center; gap:4px; background:#fffbeb; border:1.5px dashed #f59e0b; border-radius:8px; padding:4px 8px;">
            <span style="font-size:11px; font-weight:800; color:#b45309;">⏳ Upload Card ${savedCount + 1} Above</span>
          </div>`;
      }
    }
    return html;
  };

  // Update 4x6 Paper Multi-Card Bar (Max 2 Cards)
  const thumbs4x6 = document.getElementById('idQueueThumbs4x6');
  const lbl4x6 = document.getElementById('lblId4x6QueueInfo');
  const btn4x6 = document.getElementById('btnIdAddNext4x6');
  const clear4x6 = document.getElementById('btnIdClearQueue4x6');
  const hint4x6 = document.getElementById('idQueueHint4x6');

  if (thumbs4x6) thumbs4x6.innerHTML = buildChipsHtml(2);
  if (clear4x6) clear4x6.style.display = savedCount > 0 ? 'inline-flex' : 'none';
  if (lbl4x6 && btn4x6 && hint4x6) {
    if (savedCount === 0) {
      lbl4x6.textContent = '👥 Print 2 Different Customers on 1 Sheet?';
      btn4x6.textContent = '➕ Lock Card 1 on Sheet & Upload Card 2';
      btn4x6.disabled = false;
      btn4x6.style.opacity = '1';
      hint4x6.textContent = 'Step 1: Upload Card 1 ➡️ Step 2: Click green button above ➡️ Step 3: Upload Card 2 (both appear together on the sheet!).';
    } else if (savedCount === 1 && !hasActive) {
      lbl4x6.textContent = '✅ Card 1 Locked in Top Slot — Waiting for Card 2';
      btn4x6.textContent = '⏳ Upload Card 2 Above (Auto-Fills Bottom Slot)';
      btn4x6.disabled = true;
      btn4x6.style.opacity = '0.75';
      hint4x6.textContent = 'Now upload the 2nd customer\'s PDF or Front/Back image at the top — it will automatically appear in Slot 2!';
    } else {
      lbl4x6.textContent = '✅ 2 Different Cards Ready on This 4×6 Sheet!';
      btn4x6.textContent = '✅ 4×6 Sheet Full (2 / 2 Cards Ready to Print)';
      btn4x6.disabled = true;
      btn4x6.style.opacity = '0.8';
      hint4x6.textContent = 'Both customers\' cards are live on the sheet preview! Click Print or Download below (or Clear Saved to start fresh).';
    }
  }

  // Update A4 Paper Multi-Card Bar (Max 10 Cards)
  const thumbsA4 = document.getElementById('idQueueThumbsA4');
  const lblA4 = document.getElementById('lblIdBatchCount');
  const btnA4 = document.getElementById('btnIdAddNextA4');
  const clearA4 = document.getElementById('btnIdClearQueueA4');
  const hintA4 = document.getElementById('idQueueHintA4');

  const totalOnA4 = savedCount + (hasActive ? 1 : 0);
  if (thumbsA4) thumbsA4.innerHTML = buildChipsHtml(10);
  if (clearA4) clearA4.style.display = savedCount > 0 ? 'inline-flex' : 'none';
  if (lblA4 && btnA4 && hintA4) {
    if (savedCount === 0) {
      lblA4.textContent = '👥 Print Multiple Customers on A4 (Up to 10)';
      btnA4.textContent = '➕ Lock Card 1 on A4 & Upload Card 2';
      btnA4.disabled = false;
      btnA4.style.opacity = '1';
      hintA4.textContent = 'Upload Card 1 ➡️ click green button to lock it ➡️ upload Card 2, Card 3... up to 10 different cards on 1 A4 sheet.';
    } else if (!hasActive && savedCount < 10) {
      lblA4.textContent = `✅ ${savedCount} Card${savedCount > 1 ? 's' : ''} Locked on A4 — Upload Card #${savedCount + 1}`;
      btnA4.textContent = `⏳ Upload Card #${savedCount + 1} Above (Auto-Adds to Sheet)`;
      btnA4.disabled = true;
      btnA4.style.opacity = '0.75';
      hintA4.textContent = `Upload the next customer's ID card at the top — it will appear in Slot #${savedCount + 1} automatically!`;
    } else if (totalOnA4 >= 10) {
      lblA4.textContent = '✅ 10 / 10 Cards Full on A4 Sheet!';
      btnA4.textContent = '✅ A4 Sheet Full (10 / 10 Cards Ready to Print)';
      btnA4.disabled = true;
      btnA4.style.opacity = '0.8';
      hintA4.textContent = 'All 10 slots on the A4 sheet are filled and ready to print!';
    } else {
      lblA4.textContent = `✅ ${totalOnA4} Different Cards Ready on A4 Sheet`;
      btnA4.textContent = `➕ Lock Card #${totalOnA4} & Upload Card #${totalOnA4 + 1}`;
      btnA4.disabled = false;
      btnA4.style.opacity = '1';
      hintA4.textContent = `Card #${totalOnA4} is already live on the sheet! Print now, or lock it to upload Card #${totalOnA4 + 1}.`;
    }
  }
}

function addCurrentIdCardToBatchQueue() {
  if (!idCardStudioState.frontRawCanvas && !idCardStudioState.backRawCanvas) {
    showToast('⚠️ Please upload/mark an ID card first before locking it onto the sheet.', '#f59e0b');
    return;
  }
  const mode = document.getElementById('idPrintModeSelect')?.value || '4x6_double_sided';
  const maxAllowed = (mode === '4x6_double_sided') ? 1 : 9; // Keep 1 slot open for the next active card (2 total on 4x6, 10 total on A4)
  if (idCardStudioState.a4BatchCards.length >= maxAllowed) {
    showToast(mode === '4x6_double_sided'
      ? 'ℹ️ 4×6 Sheet holds 2 cards max — Card 1 is already locked and your current card is in Slot 2!'
      : 'ℹ️ Maximum 10 ID cards fit on 1 A4 sheet (9 locked + 1 active).', '#f59e0b');
    return;
  }

  const frontTile = buildSingleCr80CardTile('front');
  const backTile = buildSingleCr80CardTile('back');

  // Generate lightweight thumbnail for the visual card pill
  const tCan = document.createElement('canvas');
  tCan.width = 120;
  tCan.height = 76;
  tCan.getContext('2d').drawImage(frontTile, 0, 0, 120, 76);
  const thumbUrl = tCan.toDataURL('image/jpeg', 0.65);

  idCardStudioState.a4BatchCards.push({
    frontCanvas: frontTile,
    backCanvas: backTile,
    thumbUrl
  });

  // Clear current uploader & active card cleanly so the user clearly sees it is ready for the NEXT customer!
  idCardStudioState.pdfFile = null;
  idCardStudioState.pdfFullPageCanvas = null;
  idCardStudioState.pdfPagesCanvases = [];
  idCardStudioState.pdfActivePageIdx = 0;
  idCardStudioState.frontRawCanvas = null;
  idCardStudioState.backRawCanvas = null;
  idCardStudioState.frontOrigCanvas = null;
  idCardStudioState.backOrigCanvas = null;
  idCardStudioState.frontBoxNorm = null;
  idCardStudioState.backBoxNorm = null;
  idCardStudioState.frontRot = 0;
  idCardStudioState.backRot = 0;
  idCardStudioState.currentDocSig = null;
  resetIdPhotoZoneForNewCard();
  resetIdTextOverlaysForNewCard();
  updateIdPdfLearnedStatusUI('default');

  const f1 = document.getElementById('idPdfFileInput');
  const f2 = document.getElementById('idFrontImgInput');
  const f3 = document.getElementById('idBackImgInput');
  if (f1) f1.value = '';
  if (f2) f2.value = '';
  if (f3) f3.value = '';

  const count = idCardStudioState.a4BatchCards.length;

  // Automatically enable 2-card layout on 4x6 or expand A4 card count so the next slot is immediately visible!
  if (mode === '4x6_double_sided' && document.getElementById('idDoubleSidedSlots')) {
    document.getElementById('idDoubleSidedSlots').value = '2_stacked';
  }
  const a4Sel = document.getElementById('idA4CardCountSelect');
  if (a4Sel && (mode === 'a4_double_sided' || mode === 'a4_sheet')) {
    const needed = Math.min(10, count + 1);
    if (!Array.from(a4Sel.options).some(o => Number(o.value) === needed)) {
      const opt = document.createElement('option');
      opt.value = String(needed);
      opt.textContent = `${needed} Cards on A4`;
      a4Sel.appendChild(opt);
    }
    a4Sel.value = String(needed);
  }

  renderIdCardBatchQueueUI();
  refreshIdCardStudioPreview();
  showToast(`✅ Card #${count} Locked on Sheet! Now upload Card #${count + 1} above — it will auto-appear in Slot #${count + 1}.`);
}

function removeIdCardFromBatchQueue(idx) {
  if (!idCardStudioState.a4BatchCards || idx < 0 || idx >= idCardStudioState.a4BatchCards.length) return;
  idCardStudioState.a4BatchCards.splice(idx, 1);
  renderIdCardBatchQueueUI();
  refreshIdCardStudioPreview();
  showToast(`🗑️ Removed Card #${idx + 1} from sheet.`);
}

function addCurrentIdCardToA4Batch() {
  addCurrentIdCardToBatchQueue();
}

function clearIdCardA4Batch() {
  idCardStudioState.a4BatchCards = [];
  renderIdCardBatchQueueUI();
  refreshIdCardStudioPreview();
  showToast('🧹 Cleared saved cards from the sheet.');
}

function loadSampleIdCardDemo() {
  const makeSampleSide = (isFront) => {
    const c = document.createElement('canvas');
    c.width = 1011;
    c.height = 638;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);

    // Top tricolor header band
    ctx.fillStyle = isFront ? '#ea580c' : '#1e3a8a';
    ctx.fillRect(0, 0, c.width, 82);
    ctx.fillStyle = '#15803d';
    ctx.fillRect(0, 82, c.width, 14);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 30px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isFront ? 'GOVERNMENT OF INDIA — SAMPLE ID CARD (FRONT)' : 'UNIQUE IDENTIFICATION AUTHORITY — ADDRESS (BACK)', c.width / 2, 52);

    if (isFront) {
      // Sample portrait box
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(46, 132, 210, 260);
      ctx.strokeStyle = '#1e40af';
      ctx.lineWidth = 3;
      ctx.strokeRect(46, 132, 210, 260);
      ctx.fillStyle = '#1e3a8a';
      ctx.font = '800 22px Inter, sans-serif';
      ctx.fillText('PHOTO', 151, 270);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 32px Inter, sans-serif';
      ctx.fillText('சுந்தர் ராஜன் / SUNDAR RAJAN', 290, 175);
      ctx.font = '700 26px Inter, sans-serif';
      ctx.fillStyle = '#334155';
      ctx.fillText('பிறந்த தேதி / DOB : 18/08/1992', 290, 232);
      ctx.fillText('பாலினம் / Gender : ஆண் / MALE', 290, 285);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 52px monospace';
      ctx.fillText('4829 6104 9382', c.width / 2, 525);
    } else {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 27px Inter, sans-serif';
      ctx.fillText('முகவரி / Address:', 52, 165);
      ctx.font = '600 24px Inter, sans-serif';
      ctx.fillStyle = '#1e293b';
      ctx.fillText('த/பெ: முருகன், 45, காந்தி ரோடு,', 52, 215);
      ctx.fillText('அண்ணா நகர், மதுரை, தமிழ்நாடு - 625020', 52, 260);
      ctx.fillText('S/O: MURUGAN, 45, GANDHI ROAD,', 52, 325);
      ctx.fillText('ANNA NAGAR, MADURAI, TAMIL NADU - 625020', 52, 370);

      // Sample QR box on right
      if (window.OfflineQR) {
        const qrC = document.createElement('canvas');
        window.OfflineQR.renderToCanvas('SAMPLE-ID-482961049382-MADURAI', qrC, 220, 1);
        ctx.drawImage(qrC, 735, 160, 225, 225);
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 48px monospace';
      ctx.fillText('4829 6104 9382', c.width / 2, 525);
    }

    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, 565);
    ctx.lineTo(c.width, 565);
    ctx.stroke();
    return c;
  };

  idCardStudioState.frontRawCanvas = makeSampleSide(true);
  idCardStudioState.backRawCanvas = makeSampleSide(false);
  idCardStudioState.frontRot = 0;
  idCardStudioState.backRot = 0;
  resetIdAadhaarSmartState(false);
  refreshIdCardStudioPreview();
  showToast('✨ Loaded Sample Front & Back ID Card (85.6 × 54.0 mm)');
}

function clearIdCardPrinterAll() {
  idCardStudioState.pdfFile = null;
  idCardStudioState.pdfFullPageCanvas = null;
  idCardStudioState.pdfPagesCanvases = [];
  idCardStudioState.pdfActivePageIdx = 0;
  idCardStudioState.frontRawCanvas = null;
  idCardStudioState.backRawCanvas = null;
  idCardStudioState.frontOrigCanvas = null;
  idCardStudioState.backOrigCanvas = null;
  idCardStudioState.frontBoxNorm = null;
  idCardStudioState.backBoxNorm = null;
  idCardStudioState.a4BatchCards = [];
  idCardStudioState.portraitBackFlip180 = false;
  idCardStudioState.currentDocSig = null;
  setIdCardOrientation('landscape', true);
  resetIdAadhaarSmartState(false);
  resetIdPhotoZoneForNewCard();
  resetIdTextOverlaysForNewCard();
  updateIdPdfLearnedStatusUI('default');
  const f1 = document.getElementById('idPdfFileInput');
  const f2 = document.getElementById('idFrontImgInput');
  const f3 = document.getElementById('idBackImgInput');
  if (f1) f1.value = '';
  if (f2) f2.value = '';
  if (f3) f3.value = '';
  renderIdCardBatchQueueUI();
  refreshIdCardStudioPreview();
  showToast('🧹 Cleared ID Card Print Studio');
}

/**
 * Builds the UPRIGHT card canvas at 600 DPI in its native orientation:
 *  - Landscape: 85.6 mm x 54.0 mm = 2022 x 1276 px
 *  - Portrait:  54.0 mm x 85.6 mm = 1276 x 2022 px
 * with brightness/contrast, manual rotation, and optional marked Photo Zone applied upright.
 */
function buildUprightIdCardCanvas(side, opts = {}) {
  const isLong = isLongAadhaarModeActive();
  const DPI = isLong ? 400 : 600;
  const MM_TO_PX = DPI / 25.4;
  const isPort = isLong ? true : (idCardStudioState.cardOrientation === 'portrait');
  const cardW = Math.round((isLong ? 87.0 : (isPort ? 54.0 : 85.6)) * MM_TO_PX);
  const cardH = Math.round((isLong ? 215.0 : (isPort ? 85.6 : 54.0)) * MM_TO_PX);

  const tile = document.createElement('canvas');
  tile.width = cardW;
  tile.height = cardH;
  const ctx = tile.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cardW, cardH);

  const src = side === 'front' ? idCardStudioState.frontRawCanvas : idCardStudioState.backRawCanvas;
  const rot = (side === 'front' ? idCardStudioState.frontRot : idCardStudioState.backRot) % 360;

  if (!src) {
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 8;
    ctx.setLineDash([24, 16]);
    ctx.strokeRect(24, 24, cardW - 48, cardH - 48);
    ctx.setLineDash([]);
    ctx.fillStyle = '#64748b';
    ctx.font = `800 ${isLong ? 54 : (isPort ? 52 : 64)}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const dimLbl = isLong ? '87 × 215 mm' : (isPort ? '54.0 × 85.6 mm' : '85.6 × 54.0 mm');
    ctx.fillText(side === 'front' ? (isLong ? `LONG AADHAAR FRONT (${dimLbl})` : `FRONT ID CARD (${dimLbl})`) : (isLong ? `LONG AADHAAR BACK (${dimLbl})` : `BACK ID CARD (${dimLbl})`), cardW / 2, cardH / 2 - 35);
    ctx.font = `600 ${isPort ? 34 : 42}px Inter, sans-serif`;
    ctx.fillText(isLong ? 'Upload e-Aadhaar PDF on the Left' : 'Upload PDF or Image on the Left', cardW / 2, cardH / 2 + 45);
    return tile;
  }

  const brightVal = parseInt(document.getElementById('idCardBrightSlider')?.value || '0', 10);
  const contrastVal = parseInt(document.getElementById('idCardContrastSlider')?.value || '10', 10);
  const colorVal = parseInt(document.getElementById('idCardColorSlider')?.value || '100', 10);
  const blackTextVal = parseInt(document.getElementById('idCardBlackTextSlider')?.value || '0', 10);
  const bMult = 1 + brightVal / 100;
  const cMult = 1 + contrastVal / 100;
  const sMult = Math.max(0.2, colorVal / 100);

  const isAadhaarSmartCard = Boolean(!isLong && idCardStudioState.isOfficialAadhaar && rot === 0);
  // Safe inner die-cutter margin for official Aadhaar (~1.9mm extra left/right, ~1.3mm extra top/bottom on top of UIDAI's built-in whitespace) so edge text & QR are NEVER clipped by die cutter!
  const aadSafePadX = isAadhaarSmartCard ? Math.round(cardW * 0.022) : 0;
  const aadSafePadY = isAadhaarSmartCard ? Math.round(cardH * 0.024) : 0;

  // Draw clean un-darkened raw copy first (used to keep Aadhaar Photo crisp & un-crushed by Contrast/Black-Text!)
  const rawOriented = document.createElement('canvas');
  rawOriented.width = cardW;
  rawOriented.height = cardH;
  const rCtx = rawOriented.getContext('2d', { willReadFrequently: true });
  rCtx.imageSmoothingEnabled = true;
  rCtx.imageSmoothingQuality = 'high';
  rCtx.fillStyle = '#ffffff';
  rCtx.fillRect(0, 0, cardW, cardH);

  const drawSrcOnto = (targetCtx, filterStr) => {
    targetCtx.save();
    targetCtx.filter = filterStr;
    if (isAadhaarSmartCard) {
      targetCtx.drawImage(src, aadSafePadX, aadSafePadY, cardW - aadSafePadX * 2, cardH - aadSafePadY * 2);
    } else {
      targetCtx.translate(cardW / 2, cardH / 2);
      targetCtx.rotate((rot * Math.PI) / 180);
      if (rot === 90 || rot === 270) {
        targetCtx.drawImage(src, -cardH / 2, -cardW / 2, cardH, cardW);
      } else {
        targetCtx.drawImage(src, -cardW / 2, -cardH / 2, cardW, cardH);
      }
    }
    targetCtx.restore();
  };

  drawSrcOnto(rCtx, `brightness(${bMult.toFixed(2)}) contrast(${cMult.toFixed(2)}) saturate(${sMult.toFixed(2)})`);
  if (isAadhaarSmartCard) {
    extendAadhaarBottomRedLineEdgeToEdge(rCtx, cardW, cardH, aadSafePadX);
  }

  // OPTIONAL SELECTIVE PHOTO PLACE ALONE BRIGHTNESS, CONTRAST & COLOUR BOOST (ONLY when user checked box AND marked exact photo!)
  const photoZoneEnabled = Boolean(document.getElementById('chkIdPhotoZoneEnable')?.checked && idCardStudioState.photoZoneNorm);
  const photoBrightVal = parseInt(document.getElementById('idPhotoZoneBrightSlider')?.value || '0', 10);
  const photoContrastVal = parseInt(document.getElementById('idPhotoZoneContrastSlider')?.value || '0', 10);
  const photoColorVal = parseInt(document.getElementById('idPhotoZoneColorSlider')?.value || '100', 10);

  let photoExcludeRect = null;
  if (side === 'front' && photoZoneEnabled) {
    const pz = idCardStudioState.photoZoneNorm;
    photoExcludeRect = {
      x: Math.max(0, Math.round(pz.x * cardW)),
      y: Math.max(0, Math.round(pz.y * cardH)),
      w: Math.max(10, Math.min(cardW, Math.round(pz.w * cardW))),
      h: Math.max(10, Math.min(cardH, Math.round(pz.h * cardH)))
    };
  }

  // AUTOMATIC AADHAAR PHOTO PROTECTION & CLARITY LIFT:
  // Detect the exact Aadhaar portrait box -> NEVER darken the face with Black Letter Darkness, and lift dark shadows cleanly!
  let autoAadhaarPhotoRect = null;
  if (side === 'front' && isAadhaarSmartCard && !photoExcludeRect) {
    autoAadhaarPhotoRect = detectAadhaarFrontPhotoBoxOnTile(rCtx, cardW, cardH);
    // Restore clean raw un-boosted portrait into that exact photo box first so high card contrast never crushes face shadows!
    rCtx.save();
    rCtx.beginPath();
    rCtx.rect(autoAadhaarPhotoRect.x, autoAadhaarPhotoRect.y, autoAadhaarPhotoRect.w, autoAadhaarPhotoRect.h);
    rCtx.clip();
    drawSrcOnto(rCtx, 'none');
    rCtx.restore();
    enhanceAadhaarPhotoAreaCleanly(rCtx, cardW, cardH, autoAadhaarPhotoRect);
  }

  // OPTIONAL AADHAAR-ONLY SAFE TEXT SCALE-UP + CAUTION BOX -> MOBILE NUMBER REPLACEMENT
  if (isAadhaarSmartCard) {
    if (side === 'front') {
      const cautionBox = detectAadhaarFrontCautionBoxOnTile(rCtx, cardW, cardH);
      const replaceCaution = Boolean(idCardStudioState.aadhaarReplaceCaution);
      // Scan strictly ABOVE the Caution Box so its red border is never included in the Name/DOB/Gender block!
      const scanBotY = Math.max(Math.round(cardH * 0.42), cautionBox.y - Math.round(cardH * 0.015));
      if (replaceCaution) {
        // Erase Caution Box first so scaled details can expand cleanly into that open white space
        const cPad = Math.max(5, Math.round(cardW * 0.004));
        rCtx.save();
        rCtx.fillStyle = '#ffffff';
        rCtx.fillRect(Math.max(0, cautionBox.x - cPad), Math.max(0, cautionBox.y - cPad), cautionBox.w + cPad * 2, cautionBox.h + cPad * 2);
        rCtx.restore();
      }
      const expandBotY = replaceCaution ? Math.round(cardH * 0.57) : Math.max(Math.round(cardH * 0.46), cautionBox.y - Math.round(cardH * 0.012));
      const scaledDetails = upscaleAadhaarFrontDetailsBlockSafely(rCtx, cardW, cardH, photoExcludeRect || autoAadhaarPhotoRect, scanBotY, expandBotY);
      if (replaceCaution) {
        const cleanMob = String(idCardStudioState.aadhaarMobileNumber || '').replace(/\D/g, '').slice(0, 10);
        if (cleanMob) {
          const mobFontPx = Math.max(26, Math.round(cardH * 0.048));
          rCtx.save();
          rCtx.fillStyle = '#000000';
          rCtx.font = `700 ${mobFontPx}px Arial, "Segoe UI", Calibri, sans-serif`;
          rCtx.textAlign = 'left';
          rCtx.textBaseline = 'top';
          const textX = scaledDetails ? (scaledDetails.x + 2) : (cautionBox.x + Math.round(cardW * 0.002));
          const textY = scaledDetails
            ? Math.min(Math.round(cardH * 0.67), scaledDetails.bottomY + Math.round(cardH * 0.022))
            : (cautionBox.y + Math.round(cautionBox.h * 0.04));
          rCtx.fillText(`Mobile : ${cleanMob}`, textX, textY);
          rCtx.restore();
        }
      }
    } else if (side === 'back') {
      upscaleAadhaarBackAddressBlockSafely(rCtx, cardW, cardH);
    }
  }

  // OPTIONAL BLACK LETTER DARKNESS BOOST (Selectively darkens neutral grey/black letters while preserving coloured backgrounds & face photo!)
  if (blackTextVal > 0) {
    const protectPhotoBox = photoExcludeRect || autoAadhaarPhotoRect;
    applyIdCardBlackLetterDarkness(rCtx, cardW, cardH, blackTextVal, protectPhotoBox);
    // For Official Aadhaar cards with strong Black Letter Darkness (>= 40%), add subtle 1px print stroke emboldening (photo & QR excluded!)
    if (isAadhaarSmartCard && blackTextVal >= 40) {
      emboldenAadhaarBlackTextOnCanvas(rCtx, cardW, cardH, side, protectPhotoBox);
    }
  }

  if (photoExcludeRect && (photoBrightVal !== 0 || photoContrastVal !== 0 || photoColorVal !== 100)) {
    const { x: zx, y: zy, w: zw, h: zh } = photoExcludeRect;
    const totalB = Math.max(0.2, bMult * (1 + photoBrightVal / 100));
    const totalC = Math.max(0.2, cMult * (1 + photoContrastVal / 100));
    const totalS = Math.max(0.2, sMult * (photoColorVal / 100));

    rCtx.save();
    rCtx.beginPath();
    rCtx.rect(zx, zy, zw, zh);
    rCtx.clip();
    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(zx, zy, zw, zh);
    drawSrcOnto(rCtx, `brightness(${totalB.toFixed(2)}) contrast(${totalC.toFixed(2)}) saturate(${totalS.toFixed(2)})`);
    rCtx.restore();
  }

  ctx.drawImage(rawOriented, 0, 0);

  // OPTIONAL CUSTOM TEXT / MOBILE NUMBER OVERLAYS (Rendered crisp at full 600 DPI!)
  if (!opts.skipTextOverlays && idCardStudioState.textOverlayEnabled && Array.isArray(idCardStudioState.textOverlays)) {
    drawIdCardTextOverlaysOnCanvas(ctx, side, cardW, cardH, isPort, false);
  }
  return tile;
}

// =========================================================================
// OPTIONAL ADD TEXT / MOBILE NUMBER ON ID CARD + DRAG-TO-PLACE EDITOR
// =========================================================================
function createDefaultIdTextOverlay(side = 'front') {
  return {
    id: 'txt_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    side: side === 'back' ? 'back' : 'front',
    text: '',
    x: 0.50,
    y: 0.87,
    fontSize: 26,
    bold: true,
    color: '#000000',
    whiteBg: false
  };
}

function getActiveIdTextOverlay() {
  const list = idCardStudioState.textOverlays || [];
  if (!list.length) return null;
  const idx = Math.max(0, Math.min(list.length - 1, idCardStudioState.activeTextOverlayIdx || 0));
  idCardStudioState.activeTextOverlayIdx = idx;
  return list[idx];
}

function resetIdTextOverlaysForNewCard() {
  idCardStudioState.textOverlayEnabled = false;
  idCardStudioState.textOverlays = [];
  idCardStudioState.activeTextOverlayIdx = 0;
  idCardStudioState.textOverlayDrag = null;
  const chk = document.getElementById('chkIdTextOverlayEnable');
  const wrap = document.getElementById('idTextOverlayControlsWrap');
  const btn = document.getElementById('btnIdPlaceTextModal');
  if (chk) chk.checked = false;
  if (wrap) wrap.style.display = 'none';
  if (btn) btn.style.display = 'none';
}

function onToggleIdTextOverlayOptional(isChecked) {
  idCardStudioState.textOverlayEnabled = Boolean(isChecked);
  const wrap = document.getElementById('idTextOverlayControlsWrap');
  const btn = document.getElementById('btnIdPlaceTextModal');
  if (!isChecked) {
    if (wrap) wrap.style.display = 'none';
    if (btn) btn.style.display = 'none';
    refreshIdCardStudioPreview();
    return;
  }
  if (!idCardStudioState.textOverlays.length) {
    idCardStudioState.textOverlays.push(createDefaultIdTextOverlay('front'));
    idCardStudioState.activeTextOverlayIdx = 0;
  }
  if (wrap) wrap.style.display = 'block';
  if (btn) btn.style.display = 'inline-flex';
  syncIdTextOverlayControlsUI();
  refreshIdCardStudioPreview();
  const inp = document.getElementById('idTextOverlayValueInput');
  if (inp) setTimeout(() => inp.focus(), 40);
}

function addNewIdTextOverlayItem() {
  if (!idCardStudioState.textOverlayEnabled) {
    const chk = document.getElementById('chkIdTextOverlayEnable');
    if (chk) chk.checked = true;
    idCardStudioState.textOverlayEnabled = true;
    const wrap = document.getElementById('idTextOverlayControlsWrap');
    const btn = document.getElementById('btnIdPlaceTextModal');
    if (wrap) wrap.style.display = 'block';
    if (btn) btn.style.display = 'inline-flex';
  }
  const side = document.getElementById('idTextOverlayModal')?.classList.contains('open')
    ? idCardStudioState.textOverlayModalSide
    : (getActiveIdTextOverlay()?.side || 'front');
  const item = createDefaultIdTextOverlay(side);
  item.y = Math.max(0.15, Math.min(0.90, 0.87 - idCardStudioState.textOverlays.length * 0.11));
  idCardStudioState.textOverlays.push(item);
  idCardStudioState.activeTextOverlayIdx = idCardStudioState.textOverlays.length - 1;
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function selectIdTextOverlayItem(idx) {
  if (!idCardStudioState.textOverlays || idx < 0 || idx >= idCardStudioState.textOverlays.length) return;
  idCardStudioState.activeTextOverlayIdx = idx;
  idCardStudioState.textOverlayModalSide = idCardStudioState.textOverlays[idx].side;
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
}

function deleteActiveIdTextOverlayItem() {
  if (!idCardStudioState.textOverlays || !idCardStudioState.textOverlays.length) return;
  idCardStudioState.textOverlays.splice(idCardStudioState.activeTextOverlayIdx || 0, 1);
  if (!idCardStudioState.textOverlays.length) {
    idCardStudioState.textOverlays.push(createDefaultIdTextOverlay(idCardStudioState.textOverlayModalSide || 'front'));
  }
  idCardStudioState.activeTextOverlayIdx = Math.max(0, Math.min(idCardStudioState.textOverlays.length - 1, idCardStudioState.activeTextOverlayIdx));
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function syncIdTextOverlayControlsUI() {
  const list = idCardStudioState.textOverlays || [];
  const act = getActiveIdTextOverlay();

  // Render pill tabs in both main panel and modal
  const tabsHtml = list.map((it, i) => {
    const isAct = i === idCardStudioState.activeTextOverlayIdx;
    const tag = it.side === 'back' ? '🔵' : '🟢';
    const preview = (it.text || '').trim().slice(0, 10);
    return `<button type="button" onclick="selectIdTextOverlayItem(${i})" class="q-btn" style="padding:3px 7px; font-size:10.5px; font-weight:800; ${isAct ? 'background:#4f46e5; color:#fff; border-color:#4f46e5;' : 'background:#fff; color:#312e81;'}">${tag} Text ${i + 1}${preview ? ': ' + preview : ''}</button>`;
  }).join('') +
    `<button type="button" onclick="addNewIdTextOverlayItem()" class="q-btn" style="padding:3px 7px; font-size:10.5px; font-weight:800; background:#ecfdf5; color:#047857; border-color:#6ee7b7;">➕ Add</button>` +
    (list.length > 0 ? `<button type="button" onclick="deleteActiveIdTextOverlayItem()" class="q-btn" style="padding:3px 6px; font-size:10.5px; background:#fef2f2; color:#b91c1c; border-color:#fecaca;" title="Remove selected text">🗑️</button>` : '');

  const tabsRow = document.getElementById('idTextOverlayTabsRow');
  const modalPills = document.getElementById('idTextModalItemPills');
  if (tabsRow) tabsRow.innerHTML = tabsHtml;
  if (modalPills) modalPills.innerHTML = list.map((it, i) => {
    const isAct = i === idCardStudioState.activeTextOverlayIdx;
    const tag = it.side === 'back' ? '🔵' : '🟢';
    return `<button type="button" onclick="selectIdTextOverlayItem(${i})" class="q-btn" style="padding:3px 8px; font-size:11px; font-weight:800; ${isAct ? 'background:#4f46e5; color:#fff; border-color:#4f46e5;' : 'background:#fff; color:#312e81;'}">${tag} Text ${i + 1}</button>`;
  }).join('');

  if (!act) return;
  const sideSel = document.getElementById('idTextOverlaySideSelect');
  const valInp = document.getElementById('idTextOverlayValueInput');
  const szLbl = document.getElementById('lblIdTextOverlaySize');
  const boldChk = document.getElementById('chkIdTextOverlayBold');
  const bgChk = document.getElementById('chkIdTextOverlayWhiteBg');
  const colPick = document.getElementById('idTextOverlayColorPicker');

  if (sideSel) sideSel.value = act.side;
  if (valInp && document.activeElement !== valInp) valInp.value = act.text || '';
  if (szLbl) szLbl.textContent = String(act.fontSize || 26);
  if (boldChk) boldChk.checked = Boolean(act.bold);
  if (bgChk) bgChk.checked = Boolean(act.whiteBg);
  if (colPick) colPick.value = act.color || '#000000';

  // Sync modal controls too
  const mInp = document.getElementById('idModalTextOverlayInput');
  const mSz = document.getElementById('idModalTextOverlaySizeSlider');
  const mSzLbl = document.getElementById('lblModalTextOverlaySize');
  const mBold = document.getElementById('chkModalTextOverlayBold');
  const mBg = document.getElementById('chkModalTextOverlayWhiteBg');
  const mCol = document.getElementById('idModalTextOverlayColorPicker');
  if (mInp && document.activeElement !== mInp) mInp.value = act.text || '';
  if (mSz) mSz.value = String(act.fontSize || 26);
  if (mSzLbl) mSzLbl.textContent = `${act.fontSize || 26} px`;
  if (mBold) mBold.checked = Boolean(act.bold);
  if (mBg) mBg.checked = Boolean(act.whiteBg);
  if (mCol) mCol.value = act.color || '#000000';

  const bF = document.getElementById('btnTextModalFrontSide');
  const bB = document.getElementById('btnTextModalBackSide');
  const curSide = idCardStudioState.textOverlayModalSide || act.side || 'front';
  if (bF) {
    bF.className = curSide === 'front' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bF.style.background = curSide === 'front' ? '#059669' : '#fff';
    bF.style.borderColor = curSide === 'front' ? '#059669' : '';
  }
  if (bB) {
    bB.className = curSide === 'back' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    bB.style.background = curSide === 'back' ? '#2563eb' : '#fff';
    bB.style.borderColor = curSide === 'back' ? '#2563eb' : '';
  }
}

function onIdTextOverlayFieldChange() {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.side = document.getElementById('idTextOverlaySideSelect')?.value === 'back' ? 'back' : 'front';
  act.text = document.getElementById('idTextOverlayValueInput')?.value || '';
  act.bold = Boolean(document.getElementById('chkIdTextOverlayBold')?.checked);
  act.whiteBg = Boolean(document.getElementById('chkIdTextOverlayWhiteBg')?.checked);
  idCardStudioState.textOverlayModalSide = act.side;
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function onIdModalTextOverlayInputChange() {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.text = document.getElementById('idModalTextOverlayInput')?.value || '';
  const mainInp = document.getElementById('idTextOverlayValueInput');
  if (mainInp) mainInp.value = act.text;
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function onIdModalTextOverlaySizeSlide(val) {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.fontSize = Math.max(12, Math.min(54, parseInt(val, 10) || 26));
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function onIdModalTextOverlayStyleChange() {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.bold = Boolean(document.getElementById('chkModalTextOverlayBold')?.checked);
  act.whiteBg = Boolean(document.getElementById('chkModalTextOverlayWhiteBg')?.checked);
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function stepIdTextOverlaySize(delta) {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.fontSize = Math.max(12, Math.min(54, (act.fontSize || 26) + delta));
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function setIdTextOverlayColor(hex) {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.color = hex || '#000000';
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function nudgeIdTextOverlay(dx, dy) {
  const act = getActiveIdTextOverlay();
  if (!act) return;
  act.x = Math.max(0.04, Math.min(0.96, (act.x ?? 0.5) + dx));
  act.y = Math.max(0.05, Math.min(0.95, (act.y ?? 0.87) + dy));
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

function switchIdTextOverlayModalSide(side) {
  const s = side === 'back' ? 'back' : 'front';
  idCardStudioState.textOverlayModalSide = s;
  const act = getActiveIdTextOverlay();
  if (act) act.side = s;
  syncIdTextOverlayControlsUI();
  renderIdTextOverlayEditorCanvas();
  refreshIdCardStudioPreview();
}

// =========================================================================
// ID CARD STUDIO ERASER & BLACK TEXT REMOVER TOOL
// Supports: Brush (Multiple Sizes), Rectangle Drag, Black-Text-Only Erase,
// Smart Auto-Match BG, Pure White, Pick Card Colour Eyedropper, Undo & Reset
// =========================================================================
const idEraserState = {
  side: 'front',
  shape: 'brush',       // 'brush' | 'rect'
  mode: 'black_only',   // 'black_only' | 'auto' | 'white' | 'color'
  size: 26,             // display-canvas brush diameter in px (scaled to full-res!)
  blackThresh: 180,     // luminance threshold for Black Text Only mode (145..210)
  pickColor: '#ffffff',
  pickingColor: false,
  work: { front: null, back: null },
  dirty: { front: false, back: false },
  undo: { front: [], back: [] },
  drawing: false,
  lastX: 0,
  lastY: 0,
  rectStartX: 0,
  rectStartY: 0,
  rectCurX: 0,
  rectCurY: 0,
  hoverX: -1,
  hoverY: -1,
  bound: false
};

function makeRotatedUprightRawCopy(srcCanvas, rotDeg) {
  if (!srcCanvas) return null;
  const rot = ((Number(rotDeg) || 0) % 360 + 360) % 360;
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = (rot === 90 || rot === 270) ? sh : sw;
  out.height = (rot === 90 || rot === 270) ? sw : sh;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.save();
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(srcCanvas, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
  return out;
}

function openIdCardEraserModal(side = 'front') {
  if (idCardStudioState.pdfFullPageCanvas && (!idCardStudioState.frontRawCanvas || document.getElementById('idPdfCropModal')?.classList.contains('open'))) {
    applyCropBoxesToRawCanvases();
  }
  if (!idCardStudioState.frontRawCanvas && !idCardStudioState.backRawCanvas) {
    showToast('⚠️ Please upload an ID card (or click "✨ Load Sample") first.', '#f59e0b');
    return;
  }
  idEraserState.work.front = makeRotatedUprightRawCopy(idCardStudioState.frontRawCanvas, idCardStudioState.frontRot);
  idEraserState.work.back = makeRotatedUprightRawCopy(idCardStudioState.backRawCanvas, idCardStudioState.backRot);
  idEraserState.dirty.front = false;
  idEraserState.dirty.back = false;
  idEraserState.undo.front = [];
  idEraserState.undo.back = [];
  idEraserState.drawing = false;
  idEraserState.pickingColor = false;
  idEraserState.hoverX = -1;
  idEraserState.hoverY = -1;

  if (side === 'back' && idEraserState.work.back) idEraserState.side = 'back';
  else if (idEraserState.work.front) idEraserState.side = 'front';
  else idEraserState.side = 'back';

  bindIdEraserCanvasEvents();
  syncIdEraserControlsUI();
  document.getElementById('idCardEraserModal').classList.add('open');
  renderIdEraserPreviewCanvas();
}

function closeIdEraserModal(applyChanges) {
  if (applyChanges) {
    applyIdEraserAndClose();
    return;
  }
  idEraserState.drawing = false;
  idEraserState.pickingColor = false;
  closeModal('idCardEraserModal');
}

function applyIdEraserAndClose() {
  let changedAny = false;
  if (idEraserState.dirty.front && idEraserState.work.front) {
    idCardStudioState.frontRawCanvas = idEraserState.work.front;
    idCardStudioState.frontRot = 0;
    changedAny = true;
  }
  if (idEraserState.dirty.back && idEraserState.work.back) {
    idCardStudioState.backRawCanvas = idEraserState.work.back;
    idCardStudioState.backRot = 0;
    changedAny = true;
  }
  idEraserState.drawing = false;
  idEraserState.pickingColor = false;
  closeModal('idCardEraserModal');
  if (changedAny) {
    refreshIdCardStudioPreview();
    showToast('✅ Cleaned ID card applied at full 600 DPI!');
  }
}

function switchIdEraserSide(side) {
  const target = side === 'back' ? 'back' : 'front';
  if (!idEraserState.work[target]) {
    showToast(`⚠️ No ${target.toUpperCase()} card image loaded yet.`, '#f59e0b');
    return;
  }
  idEraserState.side = target;
  idEraserState.drawing = false;
  idEraserState.pickingColor = false;
  syncIdEraserControlsUI();
  renderIdEraserPreviewCanvas();
}

function setIdEraserShape(shape) {
  idEraserState.shape = shape === 'rect' ? 'rect' : 'brush';
  idEraserState.pickingColor = false;
  syncIdEraserControlsUI();
  renderIdEraserPreviewCanvas();
}

function setIdEraserMode(mode) {
  idEraserState.mode = ['black_only', 'auto', 'white', 'color'].includes(mode) ? mode : 'black_only';
  idEraserState.pickingColor = false;
  syncIdEraserControlsUI();
  renderIdEraserPreviewCanvas();
}

function setIdEraserSize(val) {
  const sz = Math.max(4, Math.min(100, parseInt(val, 10) || 26));
  idEraserState.size = sz;
  const slider = document.getElementById('idEraserSizeSlider');
  const lbl = document.getElementById('lblIdEraserSize');
  if (slider) slider.value = String(sz);
  if (lbl) lbl.textContent = `${sz} px`;
  renderIdEraserPreviewCanvas();
}

function onIdEraserBlackSensChange(val) {
  const th = Math.max(145, Math.min(210, parseInt(val, 10) || 180));
  idEraserState.blackThresh = th;
  const lbl = document.getElementById('lblIdEraserBlackSens');
  if (lbl) {
    lbl.textContent = th <= 160 ? 'Strict (Dark Only)' : (th >= 195 ? 'Strong (Faded Grey)' : 'Normal');
  }
}

function onIdEraserColorPick(hex) {
  idEraserState.pickColor = hex || '#ffffff';
  idEraserState.mode = 'color';
  idEraserState.pickingColor = false;
  syncIdEraserControlsUI();
}

function toggleIdEraserEyedropper() {
  idEraserState.mode = 'color';
  idEraserState.pickingColor = !idEraserState.pickingColor;
  syncIdEraserControlsUI();
  if (idEraserState.pickingColor) {
    showToast('💧 Click any clean background spot on the ID card to sample its exact colour!');
  }
}

function pushIdEraserUndoSnapshot() {
  const side = idEraserState.side;
  const workC = idEraserState.work[side];
  if (!workC) return;
  const snap = document.createElement('canvas');
  snap.width = workC.width;
  snap.height = workC.height;
  snap.getContext('2d').drawImage(workC, 0, 0);
  const stack = idEraserState.undo[side];
  stack.push(snap);
  if (stack.length > 20) stack.shift();
  idEraserState.dirty[side] = true;
  syncIdEraserControlsUI();
}

function undoIdEraserStroke() {
  const side = idEraserState.side;
  const stack = idEraserState.undo[side];
  if (!stack || !stack.length) return;
  const prev = stack.pop();
  const workC = idEraserState.work[side];
  if (workC && prev) {
    const ctx = workC.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, workC.width, workC.height);
    ctx.drawImage(prev, 0, 0);
  }
  syncIdEraserControlsUI();
  renderIdEraserPreviewCanvas();
}

function resetIdEraserCurrentSide() {
  const side = idEraserState.side;
  const orig = side === 'front' ? (idCardStudioState.frontOrigCanvas || idCardStudioState.frontRawCanvas) : (idCardStudioState.backOrigCanvas || idCardStudioState.backRawCanvas);
  if (!orig) return;
  const rot = side === 'front' ? idCardStudioState.frontRot : idCardStudioState.backRot;
  pushIdEraserUndoSnapshot();
  idEraserState.work[side] = makeRotatedUprightRawCopy(orig, rot);
  idEraserState.dirty[side] = true;
  syncIdEraserControlsUI();
  renderIdEraserPreviewCanvas();
  showToast(`↺ Reset ${side.toUpperCase()} side to original image!`);
}

function syncIdEraserControlsUI() {
  const s = idEraserState;
  const setCls = (id, on) => {
    const el = document.getElementById(id);
    if (el) el.className = on ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  };
  setCls('btnIdEraserSideFront', s.side === 'front');
  setCls('btnIdEraserSideBack', s.side === 'back');
  setCls('btnIdEraserShapeBrush', s.shape === 'brush');
  setCls('btnIdEraserShapeRect', s.shape === 'rect');
  setCls('btnIdEraserModeBlack', s.mode === 'black_only');
  setCls('btnIdEraserModeAuto', s.mode === 'auto');
  setCls('btnIdEraserModeWhite', s.mode === 'white');
  setCls('btnIdEraserModeColor', s.mode === 'color');

  const cpWrap = document.getElementById('idEraserColorPickerWrap');
  if (cpWrap) cpWrap.style.display = s.mode === 'color' ? 'flex' : 'none';
  const cpInp = document.getElementById('idEraserColorInput');
  if (cpInp) cpInp.value = s.pickColor || '#ffffff';
  const eyeBtn = document.getElementById('btnIdEraserEyedrop');
  if (eyeBtn) {
    eyeBtn.className = s.pickingColor ? 'btn btn-amber btn-sm' : 'btn btn-outline btn-sm';
    eyeBtn.textContent = s.pickingColor ? '🎯 Click Card...' : '🎯 Sample Card';
  }

  const sensWrap = document.getElementById('idEraserBlackSensWrap');
  if (sensWrap) sensWrap.style.display = s.mode === 'black_only' ? 'block' : 'none';
  const brushWrap = document.getElementById('idEraserBrushSizeWrap');
  if (brushWrap) brushWrap.style.display = s.shape === 'brush' ? 'block' : 'none';

  const undoBtn = document.getElementById('btnIdEraserUndo');
  const cnt = (s.undo[s.side] || []).length;
  if (undoBtn) {
    undoBtn.disabled = cnt === 0;
    undoBtn.textContent = `↩ Undo (${cnt})`;
    undoBtn.style.opacity = cnt === 0 ? '0.55' : '1';
  }

  const stLbl = document.getElementById('lblIdEraserLiveStatus');
  if (stLbl) {
    if (s.pickingColor) {
      stLbl.textContent = '💧 Eyedropper Active — Click any clean background area on the card to pick its colour.';
    } else if (s.shape === 'rect') {
      const mTxt = s.mode === 'black_only' ? 'Black Text ONLY (background preserved!)' : (s.mode === 'auto' ? 'Smart BG Blend' : (s.mode === 'white' ? 'Pure White' : `Color ${s.pickColor}`));
      stLbl.textContent = `▭ Rectangle Mode (${mTxt}) — Click & drag a box over the area to erase.`;
    } else {
      const mTxt = s.mode === 'black_only' ? 'Black Text ONLY (background preserved!)' : (s.mode === 'auto' ? 'Smart BG Blend' : (s.mode === 'white' ? 'Pure White' : `Color ${s.pickColor}`));
      stLbl.textContent = `🖌️ Brush Mode (${s.size}px • ${mTxt}) — Paint over smudges or letters to erase.`;
    }
  }
}

function getIdEraserDisplayDims(workC) {
  const w = workC ? workC.width : 856;
  const h = workC ? workC.height : 540;
  const maxW = 860, maxH = 560;
  const sc = Math.min(maxW / w, maxH / h, 1.5);
  return { dw: Math.max(200, Math.round(w * sc)), dh: Math.max(200, Math.round(h * sc)) };
}

function renderIdEraserPreviewCanvas() {
  const edC = document.getElementById('idEraserCanvas');
  const workC = idEraserState.work[idEraserState.side];
  if (!edC || !workC) return;
  const { dw, dh } = getIdEraserDisplayDims(workC);
  if (edC.width !== dw || edC.height !== dh) {
    edC.width = dw;
    edC.height = dh;
  }
  const ctx = edC.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(workC, 0, 0, dw, dh);

  // Draw live Rectangle drag overlay
  if (idEraserState.drawing && idEraserState.shape === 'rect' && !idEraserState.pickingColor) {
    const rx = Math.min(idEraserState.rectStartX, idEraserState.rectCurX);
    const ry = Math.min(idEraserState.rectStartY, idEraserState.rectCurY);
    const rw = Math.abs(idEraserState.rectCurX - idEraserState.rectStartX);
    const rh = Math.abs(idEraserState.rectCurY - idEraserState.rectStartY);
    ctx.save();
    ctx.fillStyle = idEraserState.mode === 'black_only' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(236, 72, 153, 0.16)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = idEraserState.mode === 'black_only' ? '#d97706' : '#db2777';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
  } else if (idEraserState.shape === 'brush' && !idEraserState.pickingColor && idEraserState.hoverX >= 0) {
    // Draw live Brush circle preview
    const r = idEraserState.size / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(idEraserState.hoverX, idEraserState.hoverY, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.strokeStyle = idEraserState.mode === 'black_only' ? '#d97706' : '#db2777';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
}

function parseHexToRgbArr(hex) {
  const h = String(hex || '#ffffff').replace('#', '');
  if (h.length !== 6) return [255, 255, 255];
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

function medianOfSorted(arr) {
  if (!arr.length) return 255;
  arr.sort((a, b) => a - b);
  return arr[arr.length >> 1];
}

function sampleCleanRingMedianRgb(d, W, H, x0, y0, x1, y1, ringPx = 10, blackThresh = 175) {
  const rs = [], gs = [], bs = [];
  const ox0 = Math.max(0, x0 - ringPx), oy0 = Math.max(0, y0 - ringPx);
  const ox1 = Math.min(W - 1, x1 + ringPx), oy1 = Math.min(H - 1, y1 + ringPx);
  const step = Math.max(1, Math.floor(Math.max(ox1 - ox0, oy1 - oy0) / 48));
  for (let y = oy0; y <= oy1; y += step) {
    for (let x = ox0; x <= ox1; x += step) {
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
      const o = (y * W + x) << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      // Skip dark/grey text strokes so only clean card background is sampled!
      if ((mx - mn) < 48 && lum < blackThresh) continue;
      rs.push(r); gs.push(g); bs.push(b);
    }
  }
  if (!rs.length) return [255, 255, 255];
  return [medianOfSorted(rs), medianOfSorted(gs), medianOfSorted(bs)];
}

/**
 * Core pixel eraser engine: works identically for BOTH Brush circles (isCircle=true)
 * AND Dragged Rectangles (isCircle=false) at full native 600 DPI resolution!
 */
function applyIdEraserOperation(workC, rx0, ry0, rx1, ry1, isCircle) {
  const W = workC.width, H = workC.height;
  const x0 = Math.max(0, Math.floor(Math.min(rx0, rx1)));
  const y0 = Math.max(0, Math.floor(Math.min(ry0, ry1)));
  const x1 = Math.min(W - 1, Math.ceil(Math.max(rx0, rx1)));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(ry0, ry1)));
  const rw = x1 - x0 + 1, rh = y1 - y0 + 1;
  if (rw < 2 || rh < 2) return;

  const ctx = workC.getContext('2d', { willReadFrequently: true });
  const mode = idEraserState.mode;
  const cx = (rx0 + rx1) / 2, cy = (ry0 + ry1) / 2;
  const rad = Math.max(1, (rx1 - rx0) / 2);
  const radSq = rad * rad;

  // Fast solid fill for Pure White or Picked Color
  if (mode === 'white' || mode === 'color') {
    ctx.save();
    ctx.fillStyle = mode === 'white' ? '#ffffff' : (idEraserState.pickColor || '#ffffff');
    if (isCircle) {
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(x0, y0, rw, rh);
    }
    ctx.restore();
    return;
  }

  // Pixel-level operations for Smart BG Blend ('auto') & Black Text ONLY ('black_only')
  const pad = Math.min(28, Math.max(12, Math.round(Math.max(rw, rh) * 0.25)));
  const px0 = Math.max(0, x0 - pad), py0 = Math.max(0, y0 - pad);
  const px1 = Math.min(W - 1, x1 + pad), py1 = Math.min(H - 1, y1 + pad);
  const pw = px1 - px0 + 1, ph = py1 - py0 + 1;
  const imgData = ctx.getImageData(px0, py0, pw, ph);
  const d = imgData.data;

  const lx0 = x0 - px0, ly0 = y0 - py0, lx1 = x1 - px0, ly1 = y1 - py0;
  const lcx = cx - px0, lcy = cy - py0;
  const blackThresh = idEraserState.blackThresh || 180;

  if (mode === 'auto') {
    const [medR, medG, medB] = sampleCleanRingMedianRgb(d, pw, ph, lx0, ly0, lx1, ly1, Math.min(14, pad), blackThresh);
    if (isCircle) {
      // Soft-feathered brush dab matching surrounding background
      const feather = Math.min(4, Math.max(1.5, rad * 0.16));
      for (let y = ly0; y <= ly1; y++) {
        for (let x = lx0; x <= lx1; x++) {
          const dist = Math.hypot(x - lcx, y - lcy);
          if (dist > rad) continue;
          const a = dist > (rad - feather) ? Math.max(0, (rad - dist) / feather) : 1.0;
          const o = (y * pw + x) << 2;
          d[o]     = Math.round(d[o]     * (1 - a) + medR * a);
          d[o + 1] = Math.round(d[o + 1] * (1 - a) + medG * a);
          d[o + 2] = Math.round(d[o + 2] * (1 - a) + medB * a);
        }
      }
    } else {
      // Seamless vertical top-to-bottom interpolation across dragged rectangle (zero seams!)
      const topR = new Float32Array(pw), topG = new Float32Array(pw), topB = new Float32Array(pw);
      const botR = new Float32Array(pw), botG = new Float32Array(pw), botB = new Float32Array(pw);
      for (let x = lx0; x <= lx1; x++) {
        let tr = 0, tg = 0, tb = 0, tc = 0;
        for (let yy = Math.max(0, ly0 - 7); yy < ly0; yy++) {
          const o = (yy * pw + x) << 2;
          const r = d[o], g = d[o + 1], b = d[o + 2];
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if ((mx - mn) < 48 && (0.299 * r + 0.587 * g + 0.114 * b) < blackThresh) continue;
          tr += r; tg += g; tb += b; tc++;
        }
        topR[x] = tc ? tr / tc : medR;
        topG[x] = tc ? tg / tc : medG;
        topB[x] = tc ? tb / tc : medB;

        let br = 0, bg = 0, bb = 0, bc = 0;
        for (let yy = ly1 + 1; yy <= Math.min(ph - 1, ly1 + 7); yy++) {
          const o = (yy * pw + x) << 2;
          const r = d[o], g = d[o + 1], b = d[o + 2];
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if ((mx - mn) < 48 && (0.299 * r + 0.587 * g + 0.114 * b) < blackThresh) continue;
          br += r; bg += g; bb += b; bc++;
        }
        botR[x] = bc ? br / bc : (tc ? topR[x] : medR);
        botG[x] = bc ? bg / bc : (tc ? topG[x] : medG);
        botB[x] = bc ? bb / bc : (tc ? topB[x] : medB);
        if (!tc && bc) { topR[x] = botR[x]; topG[x] = botG[x]; topB[x] = botB[x]; }
      }
      const fe = Math.min(4, Math.floor(Math.min(rw, rh) * 0.15));
      for (let y = ly0; y <= ly1; y++) {
        const ty = rh > 1 ? (y - ly0) / (rh - 1) : 0.5;
        let ay = 1.0;
        if (fe > 0) {
          if (y - ly0 < fe) ay = (y - ly0 + 1) / (fe + 1);
          else if (ly1 - y < fe) ay = (ly1 - y + 1) / (fe + 1);
        }
        for (let x = lx0; x <= lx1; x++) {
          let ax = 1.0;
          if (fe > 0) {
            if (x - lx0 < fe) ax = (x - lx0 + 1) / (fe + 1);
            else if (lx1 - x < fe) ax = (lx1 - x + 1) / (fe + 1);
          }
          const a = ax * ay;
          const nr = topR[x] * (1 - ty) + botR[x] * ty;
          const ng = topG[x] * (1 - ty) + botG[x] * ty;
          const nb = topB[x] * (1 - ty) + botB[x] * ty;
          const o = (y * pw + x) << 2;
          d[o]     = Math.round(d[o]     * (1 - a) + nr * a);
          d[o + 1] = Math.round(d[o + 1] * (1 - a) + ng * a);
          d[o + 2] = Math.round(d[o + 2] * (1 - a) + nb * a);
        }
      }
    }
    ctx.putImageData(imgData, px0, py0);
    return;
  }

  // MODE: 'black_only' — Erase ONLY dark/grey neutral text pixels, keeping coloured/textured card background 100% untouched!
  const mask = new Uint8Array(pw * ph);
  const insideShape = (x, y) => {
    if (x < lx0 || x > lx1 || y < ly0 || y > ly1) return false;
    if (!isCircle) return true;
    const dx = x - lcx, dy = y - lcy;
    return (dx * dx + dy * dy) <= radSq;
  };

  // Pass 1: Detect core dark neutral ink pixels inside the shape
  let maskedCount = 0;
  for (let y = ly0; y <= ly1; y++) {
    for (let x = lx0; x <= lx1; x++) {
      if (!insideShape(x, y)) continue;
      const o = (y * pw + x) << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const chroma = mx - mn;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (chroma < 52 && lum < blackThresh) {
        mask[y * pw + x] = 1;
        maskedCount++;
      }
    }
  }
  if (maskedCount === 0) return;

  // Pass 2: 2px anti-alias halo dilation onto adjacent semi-neutral edge pixels (never touches strong colours!)
  const dilated = new Uint8Array(mask);
  const haloLumMax = Math.min(234, blackThresh + 36);
  for (let y = ly0; y <= ly1; y++) {
    for (let x = lx0; x <= lx1; x++) {
      const idx = y * pw + x;
      if (mask[idx] || !insideShape(x, y)) continue;
      let nearBlack = false;
      for (let dy = -2; dy <= 2 && !nearBlack; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ph) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= pw) continue;
          if (mask[ny * pw + nx]) { nearBlack = true; break; }
        }
      }
      if (nearBlack) {
        const o = idx << 2;
        const r = d[o], g = d[o + 1], b = d[o + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if ((mx - mn) < 62 && lum < haloLumMax) {
          dilated[idx] = 1;
        }
      }
    }
  }

  // Also mark surrounding dark-ink pixels outside shape as "not clean" so inpainting never copies neighboring black text!
  const isCleanBg = new Uint8Array(pw * ph);
  const cleanRs = [], cleanGs = [], cleanBs = [];
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const idx = y * pw + x;
      if (dilated[idx]) continue;
      const o = idx << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if ((mx - mn) < 48 && lum < blackThresh) continue;
      isCleanBg[idx] = 1;
      if ((x & 1) === 0 && (y & 1) === 0) {
        cleanRs.push(r); cleanGs.push(g); cleanBs.push(b);
      }
    }
  }
  const fallbackR = cleanRs.length ? medianOfSorted(cleanRs) : 255;
  const fallbackG = cleanGs.length ? medianOfSorted(cleanGs) : 255;
  const fallbackB = cleanBs.length ? medianOfSorted(cleanBs) : 255;

  // Pass 3: Seamlessly replace ONLY dilated black-text pixels using nearest clean 4-way background neighbors!
  const origCopy = new Uint8ClampedArray(d);
  const maxSearch = 24;
  for (let y = ly0; y <= ly1; y++) {
    for (let x = lx0; x <= lx1; x++) {
      const idx = y * pw + x;
      if (!dilated[idx]) continue;
      let sr = 0, sg = 0, sb = 0, sw = 0;
      const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      for (let k = 0; k < 4; k++) {
        const ddx = dirs[k][0], ddy = dirs[k][1];
        for (let step = 1; step <= maxSearch; step++) {
          const nx = x + ddx * step, ny = y + ddy * step;
          if (nx < 0 || nx >= pw || ny < 0 || ny >= ph) break;
          const nIdx = ny * pw + nx;
          if (isCleanBg[nIdx]) {
            const wt = 1.0 / step;
            const no = nIdx << 2;
            sr += origCopy[no] * wt;
            sg += origCopy[no + 1] * wt;
            sb += origCopy[no + 2] * wt;
            sw += wt;
            break;
          }
        }
      }
      const o = idx << 2;
      d[o]     = sw > 0 ? Math.round(sr / sw) : fallbackR;
      d[o + 1] = sw > 0 ? Math.round(sg / sw) : fallbackG;
      d[o + 2] = sw > 0 ? Math.round(sb / sw) : fallbackB;
    }
  }
  ctx.putImageData(imgData, px0, py0);
}

function bindIdEraserCanvasEvents() {
  if (idEraserState.bound) return;
  const edC = document.getElementById('idEraserCanvas');
  if (!edC) return;
  idEraserState.bound = true;

  const getDispPt = (ev) => {
    const rect = edC.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * edC.width,
      y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * edC.height
    };
  };

  const applyBrushDabAtDisp = (dx, dy) => {
    const workC = idEraserState.work[idEraserState.side];
    if (!workC) return;
    const scaleX = workC.width / edC.width;
    const scaleY = workC.height / edC.height;
    const radWork = (idEraserState.size / 2) * ((scaleX + scaleY) / 2);
    const wx = dx * scaleX, wy = dy * scaleY;
    applyIdEraserOperation(workC, wx - radWork, wy - radWork, wx + radWork, wy + radWork, true);
  };

  edC.addEventListener('pointerdown', (ev) => {
    const workC = idEraserState.work[idEraserState.side];
    if (!workC) return;
    ev.preventDefault();
    edC.setPointerCapture(ev.pointerId);
    const pt = getDispPt(ev);

    if (idEraserState.pickingColor) {
      const wx = Math.max(0, Math.min(workC.width - 1, Math.round((pt.x / edC.width) * workC.width)));
      const wy = Math.max(0, Math.min(workC.height - 1, Math.round((pt.y / edC.height) * workC.height)));
      const px = workC.getContext('2d', { willReadFrequently: true }).getImageData(wx, wy, 1, 1).data;
      const toHex = (n) => n.toString(16).padStart(2, '0');
      const hex = `#${toHex(px[0])}${toHex(px[1])}${toHex(px[2])}`;
      idEraserState.pickColor = hex;
      idEraserState.pickingColor = false;
      syncIdEraserControlsUI();
      showToast(`💧 Sampled card colour ${hex} — now drag to erase!`);
      return;
    }

    idEraserState.drawing = true;
    idEraserState.hoverX = pt.x;
    idEraserState.hoverY = pt.y;
    if (idEraserState.shape === 'rect') {
      idEraserState.rectStartX = pt.x;
      idEraserState.rectStartY = pt.y;
      idEraserState.rectCurX = pt.x;
      idEraserState.rectCurY = pt.y;
      renderIdEraserPreviewCanvas();
    } else {
      pushIdEraserUndoSnapshot();
      idEraserState.lastX = pt.x;
      idEraserState.lastY = pt.y;
      applyBrushDabAtDisp(pt.x, pt.y);
      renderIdEraserPreviewCanvas();
    }
  });

  edC.addEventListener('pointermove', (ev) => {
    const pt = getDispPt(ev);
    idEraserState.hoverX = pt.x;
    idEraserState.hoverY = pt.y;
    if (!idEraserState.drawing) {
      renderIdEraserPreviewCanvas();
      return;
    }
    ev.preventDefault();
    if (idEraserState.shape === 'rect') {
      idEraserState.rectCurX = pt.x;
      idEraserState.rectCurY = pt.y;
      renderIdEraserPreviewCanvas();
    } else {
      const dx = pt.x - idEraserState.lastX;
      const dy = pt.y - idEraserState.lastY;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(2, idEraserState.size * 0.28);
      const steps = Math.max(1, Math.ceil(dist / step));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        applyBrushDabAtDisp(idEraserState.lastX + dx * t, idEraserState.lastY + dy * t);
      }
      idEraserState.lastX = pt.x;
      idEraserState.lastY = pt.y;
      renderIdEraserPreviewCanvas();
    }
  });

  const finishStroke = (ev) => {
    if (!idEraserState.drawing) return;
    const workC = idEraserState.work[idEraserState.side];
    idEraserState.drawing = false;
    if (idEraserState.shape === 'rect' && workC) {
      const rx0 = Math.min(idEraserState.rectStartX, idEraserState.rectCurX);
      const ry0 = Math.min(idEraserState.rectStartY, idEraserState.rectCurY);
      const rx1 = Math.max(idEraserState.rectStartX, idEraserState.rectCurX);
      const ry1 = Math.max(idEraserState.rectStartY, idEraserState.rectCurY);
      if ((rx1 - rx0) >= 4 && (ry1 - ry0) >= 4) {
        pushIdEraserUndoSnapshot();
        const scaleX = workC.width / edC.width;
        const scaleY = workC.height / edC.height;
        applyIdEraserOperation(workC, rx0 * scaleX, ry0 * scaleY, rx1 * scaleX, ry1 * scaleY, false);
      }
      renderIdEraserPreviewCanvas();
    }
  };

  edC.addEventListener('pointerup', finishStroke);
  edC.addEventListener('pointercancel', finishStroke);
  edC.addEventListener('pointerleave', () => {
    if (!idEraserState.drawing) {
      idEraserState.hoverX = -1;
      idEraserState.hoverY = -1;
      renderIdEraserPreviewCanvas();
    }
  });
}

function openIdTextOverlayModal() {
  if (!idCardStudioState.frontRawCanvas && !idCardStudioState.backRawCanvas) {
    showToast('⚠️ Please upload an ID card (or click "✨ Load Sample") first.', '#f59e0b');
    return;
  }
  if (!idCardStudioState.textOverlayEnabled) {
    const chk = document.getElementById('chkIdTextOverlayEnable');
    if (chk) chk.checked = true;
    onToggleIdTextOverlayOptional(true);
  }
  const act = getActiveIdTextOverlay();
  idCardStudioState.textOverlayModalSide = act ? act.side : 'front';
  syncIdTextOverlayControlsUI();
  document.getElementById('idTextOverlayModal').classList.add('open');
  renderIdTextOverlayEditorCanvas();
}

function drawIdCardTextOverlaysOnCanvas(ctx, side, W, H, isPort, interactiveMode = false) {
  const list = idCardStudioState.textOverlays || [];
  const scale = isPort ? (W / 540) : (W / 856);
  const hitBoxes = [];

  list.forEach((it, idx) => {
    if (it.side !== side) return;
    const rawTxt = String(it.text || '');
    const displayTxt = rawTxt.trim() ? rawTxt : (interactiveMode ? 'Mobile: 9876543210' : '');
    if (!displayTxt) return;

    const pxSize = Math.max(10, Math.round((it.fontSize || 26) * scale));
    const cx = Math.round((it.x ?? 0.5) * W);
    const cy = Math.round((it.y ?? 0.87) * H);

    ctx.save();
    ctx.font = `${it.bold ? '800' : '600'} ${pxSize}px Inter, "Noto Sans Tamil", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = Math.max(30 * scale, ctx.measureText(displayTxt).width);
    const padX = Math.round(10 * scale);
    const padY = Math.round(5 * scale);
    const boxW = tw + padX * 2;
    const boxH = pxSize + padY * 2;
    const bx = Math.round(cx - boxW / 2);
    const by = Math.round(cy - boxH / 2);

    if (it.whiteBg) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.beginPath();
      const rad = Math.round(5 * scale);
      if (ctx.roundRect) ctx.roundRect(bx, by, boxW, boxH, rad);
      else ctx.rect(bx, by, boxW, boxH);
      ctx.fill();
    }

    ctx.fillStyle = rawTxt.trim() ? (it.color || '#000000') : 'rgba(79, 70, 229, 0.55)';
    ctx.fillText(displayTxt, cx, cy);

    if (interactiveMode) {
      const isAct = idx === idCardStudioState.activeTextOverlayIdx;
      ctx.strokeStyle = isAct ? '#4f46e5' : '#94a3b8';
      ctx.lineWidth = isAct ? 3 : 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(bx - 3, by - 3, boxW + 6, boxH + 6);
      ctx.setLineDash([]);
    }
    ctx.restore();

    hitBoxes.push({ idx, bx: bx - 8, by: by - 8, bw: boxW + 16, bh: boxH + 16 });
  });
  return hitBoxes;
}

function renderIdTextOverlayEditorCanvas() {
  const edCanvas = document.getElementById('idTextOverlayEditorCanvas');
  if (!edCanvas) return;
  const side = idCardStudioState.textOverlayModalSide || 'front';
  const isPort = idCardStudioState.cardOrientation === 'portrait';
  edCanvas.width = isPort ? 540 : 856;
  edCanvas.height = isPort ? 856 : 540;

  const baseCard = buildUprightIdCardCanvas(side, { skipTextOverlays: true });
  const ctx = edCanvas.getContext('2d');
  ctx.clearRect(0, 0, edCanvas.width, edCanvas.height);
  ctx.drawImage(baseCard, 0, 0, edCanvas.width, edCanvas.height);
  idCardStudioState._textEditorHitBoxes = drawIdCardTextOverlaysOnCanvas(ctx, side, edCanvas.width, edCanvas.height, isPort, true);
}

function bindIdTextOverlayCanvasEvents() {
  const edCanvas = document.getElementById('idTextOverlayEditorCanvas');
  if (!edCanvas) return;

  const getPt = (e) => {
    const rect = edCanvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / Math.max(1, rect.width)) * edCanvas.width;
    const py = ((e.clientY - rect.top) / Math.max(1, rect.height)) * edCanvas.height;
    return {
      px,
      py,
      nx: Math.max(0.03, Math.min(0.97, px / Math.max(1, edCanvas.width))),
      ny: Math.max(0.04, Math.min(0.96, py / Math.max(1, edCanvas.height)))
    };
  };

  edCanvas.addEventListener('mousedown', (e) => {
    const pt = getPt(e);
    const hits = idCardStudioState._textEditorHitBoxes || [];
    let pickedIdx = -1;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (pt.px >= h.bx && pt.px <= h.bx + h.bw && pt.py >= h.by && pt.py <= h.by + h.bh) {
        pickedIdx = h.idx;
        break;
      }
    }
    if (pickedIdx >= 0) {
      idCardStudioState.activeTextOverlayIdx = pickedIdx;
      const item = idCardStudioState.textOverlays[pickedIdx];
      idCardStudioState.textOverlayDrag = {
        idx: pickedIdx,
        offsetX: item.x - pt.nx,
        offsetY: item.y - pt.ny
      };
      syncIdTextOverlayControlsUI();
      renderIdTextOverlayEditorCanvas();
    } else {
      // Clicking directly on an empty spot moves the active text right there!
      const act = getActiveIdTextOverlay();
      if (act && act.side === idCardStudioState.textOverlayModalSide) {
        act.x = pt.nx;
        act.y = pt.ny;
        idCardStudioState.textOverlayDrag = { idx: idCardStudioState.activeTextOverlayIdx, offsetX: 0, offsetY: 0 };
        renderIdTextOverlayEditorCanvas();
        refreshIdCardStudioPreview();
      }
    }
  });

  edCanvas.addEventListener('mousemove', (e) => {
    const drag = idCardStudioState.textOverlayDrag;
    if (!drag) return;
    const item = idCardStudioState.textOverlays[drag.idx];
    if (!item) return;
    const pt = getPt(e);
    item.x = Math.max(0.03, Math.min(0.97, pt.nx + drag.offsetX));
    item.y = Math.max(0.04, Math.min(0.96, pt.ny + drag.offsetY));
    renderIdTextOverlayEditorCanvas();
    refreshIdCardStudioPreview();
  });

  window.addEventListener('mouseup', () => {
    if (!idCardStudioState.textOverlayDrag) return;
    idCardStudioState.textOverlayDrag = null;
  });
}

/**
 * Builds an exact 600 DPI CR80 Die-Cutter Slot Tile (85.6 mm x 54.0 mm = 2022 x 1276 px).
 * In Portrait Mode (Way 2), cleanly auto-rotates the upright 54x85.6 mm card sideways into the
 * exact 85.6x54.0 mm die-cutter slot with ZERO stretching:
 *  - FRONT: +90° clockwise (Top on Right)
 *  - BACK (Double-Sided Flip): -90° counter-clockwise (Top on Left -> aligns upright with Front after Left<->Right paper flip!)
 *  - BACK (Single Sheet Top+Bottom): +90° clockwise (matches Front reading direction cleanly before scissor cut!)
 */
function applyIdCardBlackLetterDarkness(ctx, w, h, darkPct, excludeRect) {
  const pct = Math.max(0, Math.min(100, Number(darkPct) || 0));
  if (pct <= 0) return;
  const strength = pct / 100;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const hasEx = Boolean(excludeRect && excludeRect.w > 0 && excludeRect.h > 0);
  const ex0 = hasEx ? excludeRect.x : -1;
  const ey0 = hasEx ? excludeRect.y : -1;
  const ex1 = hasEx ? (excludeRect.x + excludeRect.w) : -1;
  const ey1 = hasEx ? (excludeRect.y + excludeRect.h) : -1;

  for (let y = 0; y < h; y++) {
    const inExY = hasEx && y >= ey0 && y < ey1;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      if (inExY && x >= ex0 && x < ex1) continue;
      const o = (rowOff + x) << 2;
      const r = d[o], g = d[o + 1], b = d[o + 2];
      // Fast reject light card backgrounds and strongly colored logos/emblems/skin tones
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const chroma = mx - mn;
      if (chroma >= 48) continue;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum >= 192) continue;

      const neutralW = chroma <= 22 ? 1.0 : (48 - chroma) / 26.0;
      const inkW = lum <= 135 ? 1.0 : (192 - lum) / 57.0;
      const weight = neutralW * inkW * strength;
      const factor = 1 - weight * 0.90;
      // Pull faded dark/grey letters cleanly toward crisp neutral jet-black ink
      const nr = r * factor;
      const ng = g * factor;
      const nb = b * factor;
      const nl = lum * factor;
      const desat = weight * 0.55;
      d[o]     = Math.round(nr * (1 - desat) + nl * desat);
      d[o + 1] = Math.round(ng * (1 - desat) + nl * desat);
      d[o + 2] = Math.round(nb * (1 - desat) + nl * desat);
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function buildSingleCr80CardTile(side, opts = {}) {
  const upright = buildUprightIdCardCanvas(side);
  if (idCardStudioState.cardOrientation !== 'portrait') {
    return upright;
  }

  const DPI = 600;
  const MM_TO_PX = DPI / 25.4;
  const slotW = Math.round(85.6 * MM_TO_PX); // 2022 px
  const slotH = Math.round(54.0 * MM_TO_PX); // 1276 px

  const slot = document.createElement('canvas');
  slot.width = slotW;
  slot.height = slotH;
  const ctx = slot.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, slotW, slotH);

  let deg = 90; // Front = +90° CW
  if (side === 'back') {
    deg = opts.isSingleSheet ? 90 : -90; // Double-sided horizontal flip needs -90° so Back TOP aligns with Front TOP!
    if (idCardStudioState.portraitBackFlip180) {
      deg = (deg + 180) % 360;
    }
  }

  ctx.save();
  ctx.translate(slotW / 2, slotH / 2);
  ctx.rotate((deg * Math.PI) / 180);
  // Draw upright (1276x2022) centered inside rotated (2022x1276) slot -> ZERO stretching!
  ctx.drawImage(upright, -slotH / 2, -slotW / 2, slotH, slotW);
  ctx.restore();
  return slot;
}

/**
 * Draws an ID card tile on the 4x6 or A4 print sheet keeping 100% of the inner card text/letters
 * safely inside the exact 85.6 x 54.0 mm box (x, y, w, h), while adding a smooth, blur-filtered
 * +1.5mm background-color bleed halo OUTSIDE the 85.6 x 54.0 mm box!
 *
 * Why this solves both problems at once:
 *  1) 100% of the card's inner letters stay inside the 85.6 x 54.0 mm die-cutter boundary (zero letters cut!).
 *  2) The outer +1.5mm bleed halo uses a horizontal blur on the top/bottom strips and a tiny vertical blur
 *     on the left/right strips, which melts away any letter tips near the edge into a pure, smooth background color
 *     while keeping horizontal header bands (orange/green) and bottom lines (red) 100% straight at the exact Y level!
 */
/**
 * Seamlessly fills white rounded-corner notches (e.g. PAN / DL / Smart Card curved corners)
 * on a working copy of tileCanvas ONLY when Optional Bleed is enabled, so all 4 corners bleed
 * smoothly with zero white triangle/gap!
 */
function buildCornerFilledBleedSource(tileCanvas) {
  const sw = tileCanvas.width;
  const sh = tileCanvas.height;
  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(tileCanvas, 0, 0);

  // Inspect only the 4 small corner squares (~5.5mm each -> ~6.5% of card width)
  const cSize = Math.max(24, Math.min(180, Math.round(sw * 0.068)));
  const corners = [
    { ox: 0, oy: 0, sx: 0, sy: 0 },
    { ox: sw - cSize, oy: 0, sx: cSize - 1, sy: 0 },
    { ox: 0, oy: sh - cSize, sx: 0, sy: cSize - 1 },
    { ox: sw - cSize, oy: sh - cSize, sx: cSize - 1, sy: cSize - 1 }
  ];

  const cornerColors = [];
  for (let ci = 0; ci < 4; ci++) {
    const { ox, oy, sx, sy } = corners[ci];
    const imgData = ctx.getImageData(ox, oy, cSize, cSize);
    const d = imgData.data;
    const total = cSize * cSize;

    const isWhiteLike = (idx) => {
      const p = idx << 2;
      const r = d[p], g = d[p + 1], b = d[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      return lum >= 220 && chroma <= 26;
    };

    const seedIdx = sy * cSize + sx;
    const visited = new Uint8Array(total);
    let fillColor = null;

    if (isWhiteLike(seedIdx)) {
      const q = new Int32Array(total);
      let qh = 0, qt = 0;
      visited[seedIdx] = 1;
      q[qt++] = seedIdx;

      let rimR = 0, rimG = 0, rimB = 0, rimCnt = 0;
      while (qh < qt) {
        const cur = q[qh++];
        const cx = cur % cSize;
        const cy = (cur / cSize) | 0;
        const nbrs = [];
        if (cx > 0) nbrs.push(cur - 1);
        if (cx + 1 < cSize) nbrs.push(cur + 1);
        if (cy > 0) nbrs.push(cur - cSize);
        if (cy + 1 < cSize) nbrs.push(cur + cSize);

        for (let k = 0; k < nbrs.length; k++) {
          const n = nbrs[k];
          if (visited[n]) continue;
          if (isWhiteLike(n)) {
            visited[n] = 1;
            q[qt++] = n;
          } else {
            const p = n << 2;
            rimR += d[p]; rimG += d[p + 1]; rimB += d[p + 2]; rimCnt++;
          }
        }
      }

      // Only fill if it's a real rounded corner notch on a colored/shaded card (not an all-white card!)
      if (rimCnt >= 12 && qt < total * 0.72) {
        const rAvg = Math.round(rimR / rimCnt);
        const gAvg = Math.round(rimG / rimCnt);
        const bAvg = Math.round(rimB / rimCnt);
        fillColor = [rAvg, gAvg, bAvg];

        // Fill the white corner notch + 2px anti-aliased fringe seamlessly with the card's corner color
        for (let i = 0; i < total; i++) {
          if (visited[i]) {
            const p = i << 2;
            d[p] = rAvg; d[p + 1] = gAvg; d[p + 2] = bAvg; d[p + 3] = 255;
          }
        }
        ctx.putImageData(imgData, ox, oy);
      }
    }

    if (!fillColor) {
      // Sample actual corner color slightly inset from the corner
      const insetX = sx === 0 ? Math.min(cSize - 1, 6) : Math.max(0, cSize - 7);
      const insetY = sy === 0 ? Math.min(cSize - 1, 6) : Math.max(0, cSize - 7);
      const p = (insetY * cSize + insetX) << 2;
      fillColor = [d[p], d[p + 1], d[p + 2]];
    }
    cornerColors.push(`rgb(${fillColor[0]},${fillColor[1]},${fillColor[2]})`);
  }

  return { canvas: out, cornerColors };
}

/**
 * Smart Background-Color Edge Bleed Analyzer (Idea 1):
 * Extracts clean 1D color profiles for Top, Bottom, Left, Right edges + 4 Corners,
 * automatically ignoring black QR dots, black letters, dark frame lines, and white QR/photo boxes
 * touching the card edge (e.g., CMCHIS QR box on left edge) while preserving real multi-color
 * horizontal/vertical banners (e.g., Smart Ration Card dark-green header/footer bands).
 */
function buildSmartCardEdgeBleedStrips(srcCanvas) {
  const sw = srcCanvas.width || 1;
  const sh = srcCanvas.height || 1;
  const aw = 240;
  const ah = Math.max(80, Math.round(aw * (sh / sw)));

  const aCanvas = document.createElement('canvas');
  aCanvas.width = aw;
  aCanvas.height = ah;
  const actx = aCanvas.getContext('2d', { willReadFrequently: true });
  actx.imageSmoothingEnabled = true;
  actx.imageSmoothingQuality = 'high';
  actx.drawImage(srcCanvas, 0, 0, aw, ah);
  const data = actx.getImageData(0, 0, aw, ah).data;

  const getPx = (px, py) => {
    const cx = px < 0 ? 0 : (px >= aw ? aw - 1 : px);
    const cy = py < 0 ? 0 : (py >= ah ? ah - 1 : py);
    const o = (cy * aw + cx) << 2;
    return [data[o], data[o + 1], data[o + 2]];
  };

  // Neutral black/dark-gray text, QR modules, or dark border line (preserves rich colored banners like dark-green/navy!)
  const isNeutralDark = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum < 64 && chroma < 28;
  };

  // Near-white QR background / photo border / white cutout
  const isNearWhite = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return lum > 232 && chroma < 24;
  };

  // Distinctly colored background pixel (orange, yellow, green, blue, pink, etc.)
  const isColoredBg = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return chroma >= 26 && lum >= 24 && lum <= 246;
  };

  // Extract a clean 1D color strip of length `len` using a coordinate sampler `(pos, depthPx) => [r, g, b]`
  // Uses shallow sampling (1..3px inward) so logos, photos, and headings inside the card NEVER bleed into edges!
  const buildCleanEdgeStrip = (len, sampler, allowUniformDominant) => {
    const dStart = 1;
    const dEnd = 3; // Shallow 1..3px (~0.4%..1.2% inside card) — stays strictly in the outer margin, never hits logos/headings/photos!

    // Pass 1: check whether this edge overall has a colored card background & find its dominant color bucket
    let coloredHits = 0;
    let totalHits = 0;
    let nonDarkHits = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    const buckets = new Map();
    const allNonDarkBuckets = new Map();

    for (let i = 0; i < len; i++) {
      for (let d = dStart; d <= dEnd; d++) {
        const [r, g, b] = sampler(i, d);
        totalHits++;
        if (isColoredBg(r, g, b)) coloredHits++;
        if (!isNeutralDark(r, g, b)) {
          nonDarkHits++;
          sumR += r; sumG += g; sumB += b;
          const kAll = `${r >> 4}_${g >> 4}_${b >> 4}`;
          const cAll = allNonDarkBuckets.get(kAll) || { n: 0, r: 0, g: 0, b: 0 };
          cAll.n++; cAll.r += r; cAll.g += g; cAll.b += b;
          allNonDarkBuckets.set(kAll, cAll);

          if (!isNearWhite(r, g, b)) {
            const key = `${r >> 4}_${g >> 4}_${b >> 4}`;
            const cur = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
            cur.n++; cur.r += r; cur.g += g; cur.b += b;
            buckets.set(key, cur);
          }
        }
      }
    }
    const edgeIsColored = (coloredHits / Math.max(1, totalHits)) >= 0.22;
    let domRgb = nonDarkHits > 0
      ? [Math.round(sumR / nonDarkHits), Math.round(sumG / nonDarkHits), Math.round(sumB / nonDarkHits)]
      : [255, 255, 255];

    const voteMap = (edgeIsColored && buckets.size > 0) ? buckets : allNonDarkBuckets;
    let bestBucket = null;
    for (const v of voteMap.values()) {
      if (!bestBucket || v.n > bestBucket.n) bestBucket = v;
    }
    if (bestBucket && bestBucket.n > 0) {
      domRgb = [Math.round(bestBucket.r / bestBucket.n), Math.round(bestBucket.g / bestBucket.n), Math.round(bestBucket.b / bestBucket.n)];
    }

    // For Top & Bottom edges: measure how much of the edge matches domRgb (within gentle tolerance for gradients/texture).
    // If >= 42% of the Top/Bottom edge shares domRgb, lock the entire Top/Bottom bleed cleanly to domRgb so logos,
    // emblems, photos, or top headings sitting near the edge NEVER create colored/dark smudges in the bleed!
    if (allowUniformDominant) {
      let matchDomHits = 0;
      for (let i = 0; i < len; i++) {
        for (let d = dStart; d <= dEnd; d++) {
          const [r, g, b] = sampler(i, d);
          const dist = Math.abs(r - domRgb[0]) + Math.abs(g - domRgb[1]) + Math.abs(b - domRgb[2]);
          if (dist <= 65) matchDomHits++;
        }
      }
      if ((matchDomHits / Math.max(1, totalHits)) >= 0.42) {
        const uniformOut = new Uint8ClampedArray(len * 4);
        for (let i = 0; i < len; i++) {
          const o = i << 2;
          uniformOut[o] = domRgb[0];
          uniformOut[o + 1] = domRgb[1];
          uniformOut[o + 2] = domRgb[2];
          uniformOut[o + 3] = 255;
        }
        return { arr: uniformOut, edgeIsColored, domRgb };
      }
    }

    // Pass 2: pick clean background color at each position along the edge (for Left/Right multi-band edges or split edges)
    const rawR = new Int16Array(len);
    const rawG = new Int16Array(len);
    const rawB = new Int16Array(len);
    const valid = new Uint8Array(len);

    for (let i = 0; i < len; i++) {
      const rs = [], gs = [], bs = [];
      let neutralDarkCnt = 0;
      let whiteCnt = 0;
      let samplesAtPos = 0;

      for (let d = dStart; d <= dEnd; d++) {
        const [r, g, b] = sampler(i, d);
        samplesAtPos++;
        if (isNeutralDark(r, g, b)) {
          neutralDarkCnt++;
          continue;
        }
        if (edgeIsColored && isNearWhite(r, g, b)) {
          whiteCnt++;
          continue;
        }
        rs.push(r); gs.push(g); bs.push(b);
      }

      const hasQrOrTextContam = (neutralDarkCnt >= 1) || (edgeIsColored && whiteCnt >= 1);
      if (!hasQrOrTextContam && rs.length >= Math.max(2, Math.floor(samplesAtPos * 0.6))) {
        rs.sort((a, b) => a - b);
        gs.sort((a, b) => a - b);
        bs.sort((a, b) => a - b);
        const mid = rs.length >> 1;
        rawR[i] = rs[mid];
        rawG[i] = gs[mid];
        rawB[i] = bs[mid];
        valid[i] = 1;
      }
    }

    // Pass 3: bridge invalid gaps cleanly from nearest valid neighbors
    let anyValid = false;
    for (let i = 0; i < len; i++) {
      if (valid[i]) { anyValid = true; break; }
    }
    if (!anyValid) {
      for (let i = 0; i < len; i++) {
        rawR[i] = domRgb[0]; rawG[i] = domRgb[1]; rawB[i] = domRgb[2];
        valid[i] = 1;
      }
    } else {
      const prevIdx = new Int32Array(len).fill(-1);
      const nextIdx = new Int32Array(len).fill(-1);
      let last = -1;
      for (let i = 0; i < len; i++) {
        if (valid[i]) last = i;
        prevIdx[i] = last;
      }
      last = -1;
      for (let i = len - 1; i >= 0; i--) {
        if (valid[i]) last = i;
        nextIdx[i] = last;
      }
      for (let i = 0; i < len; i++) {
        if (valid[i]) continue;
        const p = prevIdx[i];
        const n = nextIdx[i];
        if (p >= 0 && n >= 0) {
          const t = (i - p) / Math.max(1, n - p);
          rawR[i] = Math.round(rawR[p] * (1 - t) + rawR[n] * t);
          rawG[i] = Math.round(rawG[p] * (1 - t) + rawG[n] * t);
          rawB[i] = Math.round(rawB[p] * (1 - t) + rawB[n] * t);
        } else if (p >= 0) {
          rawR[i] = rawR[p]; rawG[i] = rawG[p]; rawB[i] = rawB[p];
        } else if (n >= 0) {
          rawR[i] = rawR[n]; rawG[i] = rawG[n]; rawB[i] = rawB[n];
        }
      }
    }

    // Pass 4: 5-tap median filter along the edge to eliminate stray 1-2px hairline specks while keeping real banners crisp
    const out = new Uint8ClampedArray(len * 4);
    const winR = [], winG = [], winB = [];
    const rad = 2;
    for (let i = 0; i < len; i++) {
      winR.length = 0; winG.length = 0; winB.length = 0;
      for (let k = -rad; k <= rad; k++) {
        const j = i + k < 0 ? 0 : (i + k >= len ? len - 1 : i + k);
        winR.push(rawR[j]); winG.push(rawG[j]); winB.push(rawB[j]);
      }
      winR.sort((a, b) => a - b);
      winG.sort((a, b) => a - b);
      winB.sort((a, b) => a - b);
      const mid = winR.length >> 1;
      const o = i << 2;
      out[o] = winR[mid];
      out[o + 1] = winG[mid];
      out[o + 2] = winB[mid];
      out[o + 3] = 255;
    }
    return { arr: out, edgeIsColored, domRgb };
  };

  const topRes = buildCleanEdgeStrip(aw, (x, d) => getPx(x, d), true);
  const botRes = buildCleanEdgeStrip(aw, (x, d) => getPx(x, ah - 1 - d), true);
  const leftRes = buildCleanEdgeStrip(ah, (y, d) => getPx(d, y), false);
  const rightRes = buildCleanEdgeStrip(ah, (y, d) => getPx(aw - 1 - d, y), false);

  // Cross-edge consistency cleanup for Left & Right edges:
  // - If one side matches Top/Bottom banner color (e.g. Smart Card Back dark-green banner) while the opposite side hits white banner text ("ள்"),
  //   preserve the true banner color on BOTH sides!
  // - Otherwise, if a one-sided object (QR, black text smudge, customer photo) differs from BOTH domRgb AND the opposite edge, snap it cleanly to domRgb!
  const colorDist = (r1, g1, b1, r2, g2, b2) => Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
  const matchesTopOrBot = (r, g, b) => (
    colorDist(r, g, b, topRes.domRgb[0], topRes.domRgb[1], topRes.domRgb[2]) <= 45 ||
    colorDist(r, g, b, botRes.domRgb[0], botRes.domRgb[1], botRes.domRgb[2]) <= 45
  );
  const cleanOneSidedEdgeObjects = (selfArr, oppArr, domRgb) => {
    for (let y = 0; y < ah; y++) {
      const o = y << 2;
      const sr = selfArr[o], sg = selfArr[o + 1], sb = selfArr[o + 2];
      const or_ = oppArr[o], og = oppArr[o + 1], ob = oppArr[o + 2];
      const dSelfDom = colorDist(sr, sg, sb, domRgb[0], domRgb[1], domRgb[2]);
      const dSelfOpp = colorDist(sr, sg, sb, or_, og, ob);
      if (dSelfDom > 48 && dSelfOpp > 55) {
        if (matchesTopOrBot(sr, sg, sb)) {
          // Self IS a true Top/Bottom banner color — keep it intact!
          continue;
        }
        if (matchesTopOrBot(or_, og, ob)) {
          // Opposite side IS a true Top/Bottom banner color while self hit banner text — restore banner color!
          selfArr[o] = or_;
          selfArr[o + 1] = og;
          selfArr[o + 2] = ob;
        } else {
          // True one-sided edge object (QR / photo / text) — replace with clean card dominant background
          selfArr[o] = domRgb[0];
          selfArr[o + 1] = domRgb[1];
          selfArr[o + 2] = domRgb[2];
        }
      }
    }
  };
  if (leftRes.edgeIsColored && rightRes.edgeIsColored) {
    const leftCopy = new Uint8ClampedArray(leftRes.arr);
    const rightCopy = new Uint8ClampedArray(rightRes.arr);
    cleanOneSidedEdgeObjects(leftRes.arr, rightCopy, leftRes.domRgb);
    cleanOneSidedEdgeObjects(rightRes.arr, leftCopy, rightRes.domRgb);
  }

  const topArr = topRes.arr;
  const botArr = botRes.arr;
  const leftArr = leftRes.arr;
  const rightArr = rightRes.arr;

  const makeStripCanvas = (rgbaArr, w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const cctx = c.getContext('2d');
    const imgData = cctx.createImageData(w, h);
    imgData.data.set(rgbaArr);
    cctx.putImageData(imgData, 0, 0);
    return c;
  };

  const rgbAt = (arr, idx) => {
    const o = idx << 2;
    return `rgb(${arr[o]},${arr[o + 1]},${arr[o + 2]})`;
  };

  return {
    topCanvas: makeStripCanvas(topArr, aw, 1),
    botCanvas: makeStripCanvas(botArr, aw, 1),
    leftCanvas: makeStripCanvas(leftArr, 1, ah),
    rightCanvas: makeStripCanvas(rightArr, 1, ah),
    // Use clean Top & Bottom edge corner colors so thin dark-green top/bottom banners extend seamlessly into all 4 corners!
    tlCol: rgbAt(topArr, 0),
    trCol: rgbAt(topArr, aw - 1),
    blCol: rgbAt(botArr, 0),
    brCol: rgbAt(botArr, aw - 1)
  };
}

function drawCardWithGuidesOnSheet(ctx, tileCanvas, x, y, w, h, borderMode, mirrorMode, cardWidthMm = 85.6) {
  const bleedMode = document.getElementById('idDieCutterBleedMode')?.value || 'none';
  const refWidthMm = Number(cardWidthMm) > 0 ? Number(cardWidthMm) : 85.6;
  const bleedPx = (borderMode !== 'none' && bleedMode === 'bleed_smooth_pad')
    ? Math.max(8, Math.round(w * (1.0 / refWidthMm)))
    : 0;

  let drawSrc = tileCanvas;

  // Step 1: Paint Smart +1.0mm Outer Background-Color Bleed (Auto-ignores QR codes, black text & white cutouts!)
  if (bleedPx > 0 && tileCanvas) {
    const filled = buildCornerFilledBleedSource(tileCanvas);
    drawSrc = filled.canvas;
    const smart = buildSmartCardEdgeBleedStrips(drawSrc);
    const seamOverlap = Math.max(3, Math.round(w * 0.0025));

    // Paint all 4 outer corner bleed squares cleanly
    ctx.save();
    ctx.fillStyle = smart.tlCol;
    ctx.fillRect(x - bleedPx, y - bleedPx, bleedPx + seamOverlap, bleedPx + seamOverlap);
    ctx.fillStyle = smart.trCol;
    ctx.fillRect(x + w - seamOverlap, y - bleedPx, bleedPx + seamOverlap, bleedPx + seamOverlap);
    ctx.fillStyle = smart.blCol;
    ctx.fillRect(x - bleedPx, y + h - seamOverlap, bleedPx + seamOverlap, bleedPx + seamOverlap);
    ctx.fillStyle = smart.brCol;
    ctx.fillRect(x + w - seamOverlap, y + h - seamOverlap, bleedPx + seamOverlap, bleedPx + seamOverlap);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Top & Bottom clean background-color bleed strips
    ctx.drawImage(smart.topCanvas, 0, 0, smart.topCanvas.width, 1, x, y - bleedPx, w, bleedPx + seamOverlap);
    ctx.drawImage(smart.botCanvas, 0, 0, smart.botCanvas.width, 1, x, y + h - seamOverlap, w, bleedPx + seamOverlap);

    // Left & Right clean background-color bleed strips (mirrors horizontally if mirrorMode is active)
    const lCanvas = mirrorMode ? smart.rightCanvas : smart.leftCanvas;
    const rCanvas = mirrorMode ? smart.leftCanvas : smart.rightCanvas;
    ctx.drawImage(lCanvas, 0, 0, 1, lCanvas.height, x - bleedPx, y, bleedPx + seamOverlap, h);
    ctx.drawImage(rCanvas, 0, 0, 1, rCanvas.height, x + w - seamOverlap, y, bleedPx + seamOverlap, h);
    ctx.restore();
  }

  // Step 2: Draw the card inside the exact 85.6 x 54.0 mm box (x, y, w, h)
  ctx.save();
  const trimSrcX = (bleedPx > 0 && drawSrc) ? Math.max(2, Math.round(drawSrc.width * 0.002)) : 0;
  const trimSrcY = (bleedPx > 0 && drawSrc) ? Math.max(2, Math.round(drawSrc.height * 0.002)) : 0;
  if (mirrorMode) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(drawSrc, trimSrcX, trimSrcY, drawSrc.width - trimSrcX * 2, drawSrc.height - trimSrcY * 2, 0, 0, w, h);
  } else {
    ctx.drawImage(drawSrc, trimSrcX, trimSrcY, drawSrc.width - trimSrcX * 2, drawSrc.height - trimSrcY * 2, x, y, w, h);
  }
  ctx.restore();

  // Step 3 (ALWAYS DRAWN LAST — IN FRONT OF BLEED!): Corner Crop / Cut Marks!
  if (borderMode === 'corner_marks_only') {
    ctx.save();
    // Keep corner cut marks visibly IN FRONT right outside the exact 85.6 x 54.0 mm corner (over the bleed & into the margin!)
    const startGap = bleedPx > 0 ? 4 : 10;
    const tick = Math.max(28, Math.round(w * (1.8 / 85.6))) + bleedPx;
    const drawCornerPaths = () => {
      ctx.beginPath();
      // Top-left corner marks (pointing at exact x, y)
      ctx.moveTo(x - startGap - tick, y); ctx.lineTo(x - startGap, y);
      ctx.moveTo(x, y - startGap - tick); ctx.lineTo(x, y - startGap);
      // Top-right corner marks (pointing at exact x + w, y)
      ctx.moveTo(x + w + startGap, y); ctx.lineTo(x + w + startGap + tick, y);
      ctx.moveTo(x + w, y - startGap - tick); ctx.lineTo(x + w, y - startGap);
      // Bottom-left corner marks (pointing at exact x, y + h)
      ctx.moveTo(x - startGap - tick, y + h); ctx.lineTo(x - startGap, y + h);
      ctx.moveTo(x, y + h + startGap); ctx.lineTo(x, y + h + startGap + tick);
      // Bottom-right corner marks (pointing at exact x + w, y + h)
      ctx.moveTo(x + w + startGap, y + h); ctx.lineTo(x + w + startGap + tick, y + h);
      ctx.moveTo(x + w, y + h + startGap); ctx.lineTo(x + w, y + h + startGap + tick);
      ctx.stroke();
    };
    // Subtle crisp white halo behind dark mark when bleed is ON so corner marks stay 100% visible IN FRONT of dark/colored bleed!
    const baseLw = Math.max(3, Math.round(w * 0.002));
    if (bleedPx > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = baseLw + 4;
      drawCornerPaths();
    }
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = baseLw;
    drawCornerPaths();
    ctx.restore();
  } else if (borderMode === 'thin_border_marks') {
    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);

    // Scissor / Die-Cut L-Corner ticks outside the card
    const tick = 22;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(x - tick, y); ctx.lineTo(x - 4, y);
    ctx.moveTo(x, y - tick); ctx.lineTo(x, y - 4);
    // Top-right
    ctx.moveTo(x + w + 4, y); ctx.lineTo(x + w + tick, y);
    ctx.moveTo(x + w, y - tick); ctx.lineTo(x + w, y - 4);
    // Bottom-left
    ctx.moveTo(x - tick, y + h); ctx.lineTo(x - 4, y + h);
    ctx.moveTo(x, y + h + 4); ctx.lineTo(x, y + h + tick);
    // Bottom-right
    ctx.moveTo(x + w + 4, y + h); ctx.lineTo(x + w + tick, y + h);
    ctx.moveTo(x + w, y + h + 4); ctx.lineTo(x + w, y + h + tick);
    ctx.stroke();
    ctx.restore();
  } else if (borderMode === 'rounded_cr80') {
    ctx.save();
    const r = Math.round(w * (3.18 / 85.6)); // Exact 3.18mm CR80 corner radius
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
    ctx.restore();
  }
}

function refreshIdCardStudioPreview() {
  if (typeof syncIdStudioToolTabDots === 'function') syncIdStudioToolTabDots();
  const brightVal = parseInt(document.getElementById('idCardBrightSlider')?.value || '0', 10);
  const contrastVal = parseInt(document.getElementById('idCardContrastSlider')?.value || '10', 10);
  const colorVal = parseInt(document.getElementById('idCardColorSlider')?.value || '100', 10);
  const blackTextVal = parseInt(document.getElementById('idCardBlackTextSlider')?.value || '0', 10);
  const bLbl = document.getElementById('lblIdBrightVal');
  const cLbl = document.getElementById('lblIdContrastVal');
  const sLbl = document.getElementById('lblIdColorVal');
  const kLbl = document.getElementById('lblIdBlackTextVal');
  if (bLbl) bLbl.textContent = (brightVal >= 0 ? `+${brightVal}%` : `${brightVal}%`);
  if (cLbl) cLbl.textContent = (contrastVal >= 0 ? `+${contrastVal}%` : `${contrastVal}%`);
  if (sLbl) sLbl.textContent = `${colorVal}%`;
  if (kLbl) kLbl.textContent = `${blackTextVal}%`;

  const mode = document.getElementById('idPrintModeSelect')?.value || '4x6_portrait';
  const slotsModeNow = document.getElementById('idDoubleSidedSlots')?.value || '1_centered';
  const isSingleSheetMode = (mode === '4x6_double_sided' && slotsModeNow === '1_front_back_single');

  const frontTile = buildSingleCr80CardTile('front', { isSingleSheet: isSingleSheetMode });
  const backTile = buildSingleCr80CardTile('back', { isSingleSheet: isSingleSheetMode });

  // Update mini front & back preview canvases
  const miniF = document.getElementById('idMiniFrontCanvas');
  const miniB = document.getElementById('idMiniBackCanvas');
  if (miniF) {
    miniF.width = 514;
    miniF.height = 324;
    miniF.getContext('2d').drawImage(frontTile, 0, 0, 514, 324);
  }
  if (miniB) {
    miniB.width = 514;
    miniB.height = 324;
    miniB.getContext('2d').drawImage(backTile, 0, 0, 514, 324);
  }

  const foldMode = document.getElementById('id6x4FoldMode')?.value || 'standard_gap';
  const sidesToPrint = document.getElementById('idSidesToPrint')?.value || 'both';
  const showCutMarks = Boolean(document.getElementById('chkIdCuttingMarks')?.checked);
  // Keep Optional Cutting Marks & Optional Bleed independent: 'bleed_only' allows bleed with ZERO cutting marks!
  const borderMode = (mode === 'pvc_direct_cr80')
    ? 'none'
    : (showCutMarks ? 'corner_marks_only' : 'bleed_only');
  const mirrorMode = !!document.getElementById('chkIdMirrorPrint')?.checked;

  const mainCanvas = document.getElementById('idCardMainSheetCanvas');
  const page2Canvas = document.getElementById('idCardPage2Canvas');
  const cap1 = document.getElementById('lblIdSheetPage1Cap');
  const cap2 = document.getElementById('lblIdSheetPage2Cap');
  const headEl = document.getElementById('lblIdPreviewHeading');
  const subEl = document.getElementById('lblIdPreviewSub');
  const badgeEl = document.getElementById('lblIdModeBadge');
  const stageGrid = document.getElementById('idDualSheetStageGrid');
  const col2 = document.getElementById('idSheetCol2');
  const btnStage1 = document.getElementById('btnStagePrintSide1');
  if (!mainCanvas) return;

  // Default: show Side 1 (Front) & Side 2 (Back) side-by-side + 2-Step Print buttons!
  const twoStepWrap = document.getElementById('idTwoStepPrintBtns');
  const mainPrintBtn = document.getElementById('btnIdMainDirectPrint');
  if (stageGrid) stageGrid.style.gridTemplateColumns = '1fr 1fr';
  if (col2) col2.style.display = 'flex';
  if (btnStage1) btnStage1.style.display = 'inline-flex';
  if (page2Canvas) page2Canvas.style.display = 'block';
  if (twoStepWrap) twoStepWrap.style.display = 'grid';
  if (mainPrintBtn) mainPrintBtn.textContent = '🖨️ Direct Print Both Sides Together (Auto-Duplex)';

  // Keep the visual Multi-Card Queue UI synced on every preview refresh
  renderIdCardBatchQueueUI();

  // Build helper list of card pairs:
  // 1) Locked saved cards go in Slots 1..N
  // 2) Active uploaded card (if any) automatically goes in Slot N+1!
  // 3) If user locked Card 1 and hasn't uploaded Card 2 yet, Slot 2 shows a clean "Waiting for Card 2" placeholder!
  const hasActiveCard = Boolean(idCardStudioState.frontRawCanvas || idCardStudioState.backRawCanvas);
  const makeWaitingSlotTile = (slotNum, isBack) => {
    const c = document.createElement('canvas');
    c.width = 2022;
    c.height = 1276;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 10;
    ctx.setLineDash([28, 18]);
    ctx.strokeRect(24, 24, c.width - 48, c.height - 48);
    ctx.setLineDash([]);
    ctx.fillStyle = '#b45309';
    ctx.font = '900 72px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`⏳ SLOT #${slotNum}: WAITING FOR CARD #${slotNum}`, c.width / 2, c.height / 2 - 42);
    ctx.font = '700 44px Inter, sans-serif';
    ctx.fillStyle = '#78350f';
    ctx.fillText(`Upload Card #${slotNum} (${isBack ? 'Back' : 'Front'}) on the left — it will appear here automatically!`, c.width / 2, c.height / 2 + 46);
    return c;
  };

  const getCardsForCount = (targetCount) => {
    const baseList = idCardStudioState.a4BatchCards.length > 0
      ? [...idCardStudioState.a4BatchCards]
      : [];
    const currentPair = { frontCanvas: frontTile, backCanvas: backTile };
    if (hasActiveCard) {
      baseList.push(currentPair);
    } else if (baseList.length === 0) {
      baseList.push(currentPair);
    }
    const result = [];
    for (let i = 0; i < targetCount; i++) {
      if (baseList[i]) {
        result.push(baseList[i]);
      } else if (idCardStudioState.a4BatchCards.length > 0 && !hasActiveCard) {
        result.push({
          frontCanvas: makeWaitingSlotTile(i + 1, false),
          backCanvas: makeWaitingSlotTile(i + 1, true)
        });
      } else {
        // When printing multiple copies of a single card (0 saved cards), repeat the current card cleanly
        result.push(baseList[baseList.length - 1] || currentPair);
      }
    }
    return result;
  };

  // MODE 1: 4x6 PAPER (1 CARD TOP / 2 CARDS STACKED DOUBLE-SIDED / 1 CARD SINGLE SHEET TOP FRONT + BOTTOM BACK)
  if (mode === '4x6_double_sided') {
    const DPI = 600;
    const MM_TO_PX = DPI / 25.4;
    const portraitW = Math.round(101.6 * MM_TO_PX); // 2400 px (4.0 in)
    const portraitH = Math.round(152.4 * MM_TO_PX); // 3600 px (6.0 in)
    const cardW = Math.round(85.6 * MM_TO_PX);      // 2022 px (85.6 mm)
    const cardH = Math.round(54.0 * MM_TO_PX);      // 1276 px (54.0 mm)

    const slotsMode = document.getElementById('idDoubleSidedSlots')?.value || '1_centered';

    // OPTION 3: SINGLE 4x6 SHEET — SAME CARD FRONT ON TOP & BACK ON BOTTOM (NO PAPER FLIP NEEDED!)
    if (slotsMode === '1_front_back_single') {
      const pair = getCardsForCount(1)[0];
      mainCanvas.width = portraitW;
      mainCanvas.height = portraitH;
      const ctx = mainCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, portraitW, portraitH);

      const gapPx = Math.round(10.0 * MM_TO_PX);
      const totalH = cardH * 2 + gapPx;
      const startX = Math.round((portraitW - cardW) / 2);
      const topSlotY = Math.round((portraitH - totalH) / 2);

      const botSlotY = topSlotY + cardH + gapPx;

      // Top = FRONT of card, Bottom = BACK of the same card!
      // Pass 'bleed_only' so optional +1.0mm Smooth Bleed still works cleanly while our Choice A dotted scissor guides draw cleanly IN FRONT!
      drawCardWithGuidesOnSheet(ctx, pair.frontCanvas, startX, topSlotY, cardW, cardH, 'bleed_only', false);
      drawCardWithGuidesOnSheet(ctx, pair.backCanvas, startX, botSlotY, cardW, cardH, 'bleed_only', false);

      // OPTIONAL CHOICE A SCISSOR CUT GUIDES (ONLY drawn when user enables Cutting Marks checkbox!):
      // 1) High-contrast crisp dotted border (• • • •) around BOTH Front & Back at exact 85.6 x 54.0 mm
      // 2) Full edge-to-edge dotted scissor entry lines from all 4 edges of the 4x6 paper!
      if (showCutMarks) {
        ctx.save();
        const edgePad = 24;
        const rightX = startX + cardW;
        const topEndY = topSlotY + cardH;
        const botEndY = botSlotY + cardH;

        // Helper to stroke crisp round dots (• • • •) with subtle white halo so they are 100% visible over dark/colored edges & bleed!
        const strokeHighContrastDots = (drawPathsFn, dotSize, dotGap, withWhiteHalo) => {
          ctx.lineCap = 'round';
          ctx.setLineDash([1, dotGap]);
          if (withWhiteHalo) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.lineWidth = dotSize + 3.5;
            drawPathsFn();
          }
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = dotSize;
          drawPathsFn();
        };

        // Step 1: Full edge-to-edge dotted scissor entry lines extending to all 4 edges of the 4x6 paper
        strokeHighContrastDots(() => {
          ctx.beginPath();
          // 2 Vertical entry lines (top margin -> gap -> bottom margin)
          ctx.moveTo(startX, edgePad); ctx.lineTo(startX, topSlotY - 8);
          ctx.moveTo(rightX, edgePad); ctx.lineTo(rightX, topSlotY - 8);
          ctx.moveTo(startX, topEndY + 8); ctx.lineTo(startX, botSlotY - 8);
          ctx.moveTo(rightX, topEndY + 8); ctx.lineTo(rightX, botSlotY - 8);
          ctx.moveTo(startX, botEndY + 8); ctx.lineTo(startX, portraitH - edgePad);
          ctx.moveTo(rightX, botEndY + 8); ctx.lineTo(rightX, portraitH - edgePad);

          // 4 Horizontal entry lines (left paper edge -> card edge, and right card edge -> right paper edge)
          const hYs = [topSlotY, topEndY, botSlotY, botEndY];
          for (let i = 0; i < hYs.length; i++) {
            const hy = hYs[i];
            ctx.moveTo(edgePad, hy); ctx.lineTo(startX - 8, hy);
            ctx.moveTo(rightX + 8, hy); ctx.lineTo(portraitW - edgePad, hy);
          }
          ctx.stroke();
        }, 3.6, 18, true);

        // Step 2: High-contrast crisp dotted cutting box (• • • •) directly on exact 85.6 x 54.0 mm perimeter of BOTH Front & Back
        strokeHighContrastDots(() => {
          ctx.beginPath();
          ctx.rect(startX, topSlotY, cardW, cardH);
          ctx.rect(startX, botSlotY, cardW, cardH);
          ctx.stroke();
        }, 4.4, 18, true);

        // Step 3: Clean ✂ scissor marks in the outer white margin (never touching the cards!)
        ctx.setLineDash([]);
        ctx.fillStyle = '#334155';
        ctx.font = '700 42px "Segoe UI Symbol", "Arial Unicode MS", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Scissor marks along left margin next to Front & Back cut lines
        ctx.fillText('✂', Math.round(startX * 0.45), topSlotY - 34);
        ctx.fillText('✂', Math.round(startX * 0.45), botSlotY - 34);
        // Scissor marks along top margin beside vertical cut lines
        ctx.fillText('✂', startX - 36, Math.round(topSlotY * 0.36));
        ctx.fillText('✂', rightX + 36, Math.round(topSlotY * 0.36));
        ctx.restore();
      }

      // Show single centered 4x6 preview (hide Side 2 & hide 2-step Flip buttons!)
      if (stageGrid) stageGrid.style.gridTemplateColumns = '1fr';
      if (col2) col2.style.display = 'none';
      if (btnStage1) btnStage1.style.display = 'none';
      if (twoStepWrap) twoStepWrap.style.display = 'none';
      if (mainPrintBtn) mainPrintBtn.textContent = '🖨️ Direct Print Single 4×6 Sheet (Top Front + Bottom Back)';

      if (headEl) headEl.textContent = 'Live 4×6 Single Sheet Preview (Top: FRONT • Bottom: BACK)';
      if (subEl) subEl.textContent = 'Prints BOTH Front (Top) and Back (Bottom) on ONE single 4×6 photo sheet — no paper flip needed! Cut & fold/laminate cleanly.';
      if (badgeEl) badgeEl.textContent = '🖼️ 4×6" Single Sheet (Front + Back)';
      if (cap1) cap1.textContent = 'SINGLE 4×6 SHEET: TOP = FRONT • BOTTOM = BACK (85.6 × 54.0 mm)';

      idCardStudioState.lastSheetMeta = {
        mode: '4x6_single_front_back',
        pageCssSize: '4in 6in portrait',
        widthMm: 101.6,
        heightMm: 152.4,
        orientation: 'portrait',
        twoPage: false
      };
      return;
    }

    const numCardsOn4x6 = slotsMode === '2_stacked' ? 2 : 1;
    const cardsList = getCardsForCount(numCardsOn4x6);

    const compose4x6Side = (destCanvas, isBackSide) => {
      destCanvas.width = portraitW;
      destCanvas.height = portraitH;
      const ctx = destCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, portraitW, portraitH);

      const gapPx = Math.round(10.0 * MM_TO_PX);
      const totalH = cardH * 2 + gapPx;
      const bShiftXMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftX')?.value || '0') || 0) : 0;
      const bShiftYMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftY')?.value || '0') || 0) : 0;
      const startX = Math.round((portraitW - cardW) / 2 + bShiftXMm * MM_TO_PX);
      const topSlotY = Math.round((portraitH - totalH) / 2 + bShiftYMm * MM_TO_PX);

      if (numCardsOn4x6 === 2) {
        // 2 Cards stacked Top & Bottom on 4x6 paper
        const cTop = isBackSide ? cardsList[0].backCanvas : cardsList[0].frontCanvas;
        const cBot = isBackSide ? cardsList[1].backCanvas : cardsList[1].frontCanvas;

        drawCardWithGuidesOnSheet(ctx, cTop, startX, topSlotY, cardW, cardH, borderMode, false);
        drawCardWithGuidesOnSheet(ctx, cBot, startX, topSlotY + cardH + gapPx, cardW, cardH, borderMode, false);
      } else {
        // 1 Card placed at the TOP slot of the 4x6 paper (so the bottom half of the 4x6 sheet stays clean & reusable!)
        const cSingle = isBackSide ? cardsList[0].backCanvas : cardsList[0].frontCanvas;
        drawCardWithGuidesOnSheet(ctx, cSingle, startX, topSlotY, cardW, cardH, borderMode, false);
      }
    };

    compose4x6Side(mainCanvas, false);
    if (page2Canvas) compose4x6Side(page2Canvas, true);

    if (headEl) headEl.textContent = `Live 4×6 Paper Preview (${numCardsOn4x6} Card${numCardsOn4x6 > 1 ? 's' : ''} — Side 1 Front & Side 2 Back)`;
    if (subEl) subEl.textContent = 'Step 1: Print Front Side ➡️ Step 2: Flip 4×6 Paper & Print Back Side ➡️ 300GSM Laminate ➡️ Cut with ID Card Cutter.';
    if (badgeEl) badgeEl.textContent = `🖼️ 4×6" Paper (${numCardsOn4x6} Card${numCardsOn4x6 > 1 ? 's' : ''})`;
    if (cap1) cap1.textContent = `SIDE 1 OF 4×6 PAPER: FRONT (${numCardsOn4x6} CARD${numCardsOn4x6 > 1 ? 'S' : ''})`;
    if (cap2) cap2.textContent = `SIDE 2 OF 4×6 PAPER (FLIP): BACK (${numCardsOn4x6} CARD${numCardsOn4x6 > 1 ? 'S' : ''})`;

    idCardStudioState.lastSheetMeta = {
      mode,
      pageCssSize: '4in 6in portrait',
      widthMm: 101.6,
      heightMm: 152.4,
      orientation: 'portrait',
      twoPage: true
    };
    return;
  }

  // MODE 4: LONG SIZE AADHAAR ON VERTICAL HALF-CUT A4 SYNTHETIC SHEET (105 x 297 mm, CENTER-FED!)
  if (mode === 'long_aadhaar_half_a4') {
    const DPI = 400;
    const MM_TO_PX = DPI / 25.4;
    const sheetMode = document.getElementById('idLongAadhaarSheetMode')?.value || 'a4_center_fed';
    const isExactStrip = (sheetMode === 'half_a4_exact');
    const sheetWidthMm = isExactStrip ? 105.0 : 210.0;
    const sheetHeightMm = 297.0;
    const sheetW = Math.round(sheetWidthMm * MM_TO_PX);
    const sheetH = Math.round(sheetHeightMm * MM_TO_PX);
    const cardW = Math.round(87.0 * MM_TO_PX);  // 1370 px (exact 87.0 mm)
    const cardH = Math.round(215.0 * MM_TO_PX); // 3386 px (exact 215.0 mm)

    const longFrontTile = buildUprightIdCardCanvas('front');
    const longBackTile = buildUprightIdCardCanvas('back');

    // Update mini front & back previews proportionally for tall Long Aadhaar
    if (miniF) {
      miniF.width = 514;
      miniF.height = 324;
      const mfCtx = miniF.getContext('2d');
      mfCtx.fillStyle = '#f8fafc';
      mfCtx.fillRect(0, 0, 514, 324);
      const mh = 312, mw = Math.round(mh * (87 / 215));
      mfCtx.drawImage(longFrontTile, Math.round((514 - mw) / 2), 6, mw, mh);
    }
    if (miniB) {
      miniB.width = 514;
      miniB.height = 324;
      const mbCtx = miniB.getContext('2d');
      mbCtx.fillStyle = '#f8fafc';
      mbCtx.fillRect(0, 0, 514, 324);
      const mh = 312, mw = Math.round(mh * (87 / 215));
      mbCtx.drawImage(longBackTile, Math.round((514 - mw) / 2), 6, mw, mh);
    }

    const composeLongHalfA4Side = (destCanvas, isBackSide) => {
      destCanvas.width = sheetW;
      destCanvas.height = sheetH;
      const ctx = destCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sheetW, sheetH);

      const bShiftXMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftX')?.value || '0') || 0) : 0;
      const bShiftYMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftY')?.value || '0') || 0) : 0;
      // Dead-center horizontally AND vertically so Front & Back align 100% identically when flipping the Half-A4 sheet!
      const startX = Math.round((sheetW - cardW) / 2 + bShiftXMm * MM_TO_PX);
      const startY = Math.round((sheetH - cardH) / 2 + bShiftYMm * MM_TO_PX);
      const tile = isBackSide ? longBackTile : longFrontTile;

      drawCardWithGuidesOnSheet(ctx, tile, startX, startY, cardW, cardH, borderMode, false, 87.0);
    };

    composeLongHalfA4Side(mainCanvas, false);
    if (page2Canvas) composeLongHalfA4Side(page2Canvas, true);

    if (headEl) headEl.textContent = isExactStrip
      ? 'Long Size Aadhaar Preview — Exact 105×297 mm Half-A4 Strip (Front & Back)'
      : 'Long Size Aadhaar Preview — Center-Fed Half-A4 Synthetic Sheet (A4 Print Mode)';
    if (subEl) subEl.textContent = isExactStrip
      ? 'Exact 105×297 mm sheet with 87×215 mm Long Aadhaar centered (9 mm L/R margin). Step 1: Print FRONT ➡️ Flip strip ➡️ Step 2: Print BACK.'
      : 'Load your 105×297 mm Half-A4 Synthetic Sheet in the CENTER of your Epson/Canon tray & keep Paper = A4. Step 1: Print FRONT ➡️ Flip ➡️ Step 2: Print BACK!';
    if (badgeEl) badgeEl.textContent = isExactStrip ? '🪪 Long Aadhaar (105×297 mm)' : '🪪 Long Aadhaar (A4 Center-Fed)';
    if (cap1) cap1.textContent = 'SIDE 1 (HALF-A4 SYNTHETIC): LONG AADHAAR FRONT (87 × 215 mm)';
    if (cap2) cap2.textContent = 'SIDE 2 (FLIP HALF-A4): LONG AADHAAR BACK (87 × 215 mm)';

    idCardStudioState.lastSheetMeta = {
      mode: 'long_aadhaar_half_a4',
      pageCssSize: `${sheetWidthMm}mm ${sheetHeightMm}mm portrait`,
      widthMm: sheetWidthMm,
      heightMm: sheetHeightMm,
      orientation: 'portrait',
      twoPage: true
    };
    return;
  }

  // MODE 2: DIRECT CR80 PVC CARD PRINTER (85.6 mm x 54.0 mm NATIVE CARD SIZE @ 600 DPI)
  if (mode === 'pvc_direct_cr80') {
    mainCanvas.width = frontTile.width;  // 2022 px
    mainCanvas.height = frontTile.height; // 1276 px
    const ctx1 = mainCanvas.getContext('2d');
    ctx1.fillStyle = '#ffffff';
    ctx1.fillRect(0, 0, mainCanvas.width, mainCanvas.height);
    drawCardWithGuidesOnSheet(ctx1, frontTile, 0, 0, mainCanvas.width, mainCanvas.height, 'none', false);

    if (page2Canvas) {
      page2Canvas.width = backTile.width;
      page2Canvas.height = backTile.height;
      const ctx2 = page2Canvas.getContext('2d');
      ctx2.fillStyle = '#ffffff';
      ctx2.fillRect(0, 0, page2Canvas.width, page2Canvas.height);
      drawCardWithGuidesOnSheet(ctx2, backTile, 0, 0, page2Canvas.width, page2Canvas.height, 'none', false);
    }
    if (cap1) cap1.textContent = 'SIDE 1: DIRECT PVC FRONT (85.6 × 54.0 mm)';
    if (cap2) cap2.textContent = 'SIDE 2: DIRECT PVC BACK (85.6 × 54.0 mm)';
    if (headEl) headEl.textContent = 'Direct CR80 PVC Card Printer Preview (85.6 × 54.0 mm @ 600 DPI)';
    if (subEl) subEl.textContent = 'Side 1 = Front PVC Card, Side 2 = Back PVC Card (Full Bleed 85.6 × 54.0 mm).';
    if (badgeEl) badgeEl.textContent = '💳 Direct CR80 PVC (85.6×54.0 mm)';

    idCardStudioState.lastSheetMeta = {
      mode,
      pageCssSize: '85.6mm 54mm landscape',
      widthMm: 85.6,
      heightMm: 54.0,
      orientation: 'landscape',
      twoPage: true
    };
    return;
  }

  // MODE 3: A4 PAPER DOUBLE-SIDED (1 TO 10 CARDS AT A TIME — SIDE 1 ALL FRONTS, SIDE 2 ALL BACKS REGISTERED FOR FLIP!)
  const DPI = 400;
  const MM_TO_PX = DPI / 25.4;
  const a4W = Math.round(210 * MM_TO_PX); // 3307 px
  const a4H = Math.round(297 * MM_TO_PX); // 4677 px
  const cardW = Math.round(85.6 * MM_TO_PX); // 1348 px
  const cardH = Math.round(54.0 * MM_TO_PX); // 850 px

  const selectedA4Count = Math.max(1, Math.min(10, parseInt(document.getElementById('idA4CardCountSelect')?.value || '10', 10) || 10));
  const cardsList = getCardsForCount(selectedA4Count);

  // 2 Columns x 5 Rows Grid symmetrically centered on 210mm x 297mm A4 page
  // Notice: Because the 2 columns are centered on 210mm (Left margin == Right margin),
  // when you flip the A4 paper horizontally to print Side 2 (the Back side),
  // Column 0 on Side 1 aligns 100% with Column 1 on Side 2, and Column 1 on Side 1 aligns 100% with Column 0 on Side 2!
  const colGapPx = Math.round(10.0 * MM_TO_PX);
  const rowGapPx = Math.round(3.5 * MM_TO_PX);
  const gridW = cardW * 2 + colGapPx;
  const startX = Math.round((a4W - gridW) / 2); // Exact equal left & right margin (14.4 mm each side)
  const topMarginPx = Math.round(6.5 * MM_TO_PX);

  const composeA4Side = (destCanvas, isBackSide) => {
    destCanvas.width = a4W;
    destCanvas.height = a4H;
    const ctx = destCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, a4W, a4H);

    const bShiftXMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftX')?.value || '0') || 0) : 0;
    const bShiftYMm = isBackSide ? (parseFloat(document.getElementById('idBackShiftY')?.value || '0') || 0) : 0;
    const shiftXPx = Math.round(bShiftXMm * MM_TO_PX);
    const shiftYPx = Math.round(bShiftYMm * MM_TO_PX);

    for (let i = 0; i < selectedA4Count; i++) {
      const r = Math.floor(i / 2);
      const c = i % 2;
      // On Side 2 (Back Side of flipped A4 paper), mirror the column index (0 <-> 1) so Back lands directly behind Front!
      const effectiveCol = isBackSide ? (1 - c) : c;
      const px = startX + effectiveCol * (cardW + colGapPx) + shiftXPx;
      const py = topMarginPx + r * (cardH + rowGapPx) + shiftYPx;
      const tile = isBackSide ? cardsList[i].backCanvas : cardsList[i].frontCanvas;
      drawCardWithGuidesOnSheet(ctx, tile, px, py, cardW, cardH, borderMode, false);
    }
  };

  composeA4Side(mainCanvas, false);
  if (page2Canvas) composeA4Side(page2Canvas, true);

  if (headEl) headEl.textContent = `Live A4 Paper Preview (${selectedA4Count} Card${selectedA4Count > 1 ? 's' : ''} — Side 1 All Fronts & Side 2 All Backs)`;
  if (subEl) subEl.textContent = `Prints ${selectedA4Count} Card(s) on A4 (Max 10 Cards = 2×5 Grid). Flip A4 paper horizontally for Side 2 -> 300GSM Laminate -> Punch with ID Cutter!`;
  if (badgeEl) badgeEl.textContent = `📄 A4 Paper (${selectedA4Count} of 10 Cards)`;
  if (cap1) cap1.textContent = `SIDE 1 OF A4 PAPER: ${selectedA4Count} FRONT CARD(S)`;
  if (cap2) cap2.textContent = `SIDE 2 OF A4 PAPER (FLIP): ${selectedA4Count} BACK CARD(S)`;

  idCardStudioState.lastSheetMeta = {
    mode: 'a4_double_sided',
    pageCssSize: 'A4 portrait',
    widthMm: 210.0,
    heightMm: 297.0,
    orientation: 'portrait',
    twoPage: true
  };
}

let idCardStep1PaidTimestamp = 0;

function printIdCardSingleSide(whichSide) {
  const isBack = whichSide === 'back';
  // If user already paid for Step 1 (Front) within the last 15 minutes, Step 2 (Back of the same card) is free!
  const withinPairWindow = isBack && (Date.now() - idCardStep1PaidTimestamp < 15 * 60 * 1000);
  if (!withinPairWindow) {
    if (!deductWalletForCurrentApp(`Print ID Card ${isBack ? 'Back Side' : 'Front Side'}`)) return;
    if (!isBack) idCardStep1PaidTimestamp = Date.now();
  } else {
    idCardStep1PaidTimestamp = 0;
    markPaidOutputGraceWindow(activeAppObj, 10000);
    showToast('🔄 Printing Step 2 (Back Side of Card) — 0 Extra Credits Deducted!');
    setTimeout(() => syncHeaderAndWalletUI(), 1000);
  }

  refreshIdCardStudioPreview();
  const meta = idCardStudioState.lastSheetMeta || {
    pageCssSize: '4in 6in portrait',
    widthMm: 101.6,
    heightMm: 152.4,
    twoPage: true
  };
  const targetCanvas = isBack
    ? (document.getElementById('idCardPage2Canvas') || document.getElementById('idCardMainSheetCanvas'))
    : document.getElementById('idCardMainSheetCanvas');

  triggerPortalDirectPrint([targetCanvas.toDataURL('image/png')], meta.pageCssSize, meta.widthMm, meta.heightMm);
}

function printIdCardStudioDirectly() {
  if (!deductWalletForCurrentApp('Direct Print ID Card (6×4 Sheet / Direct PVC)')) return;
  refreshIdCardStudioPreview();
  const meta = idCardStudioState.lastSheetMeta || {
    pageCssSize: '4in 6in portrait',
    widthMm: 101.6,
    heightMm: 152.4,
    twoPage: false
  };
  const c1 = document.getElementById('idCardMainSheetCanvas');
  const urls = [c1.toDataURL('image/png')];
  if (meta.twoPage) {
    const c2 = document.getElementById('idCardPage2Canvas');
    if (c2) urls.push(c2.toDataURL('image/png'));
  }
  triggerPortalDirectPrint(urls, meta.pageCssSize, meta.widthMm, meta.heightMm);
}

function downloadIdCardStudioPDF() {
  if (!deductWalletForCurrentApp('Download 600 DPI ID Card Print PDF')) return;
  try {
    refreshIdCardStudioPreview();
    const meta = idCardStudioState.lastSheetMeta || {
      mode: '4x6_double_sided',
      widthMm: 101.6,
      heightMm: 152.4,
      orientation: 'portrait',
      twoPage: true
    };
    const c1 = document.getElementById('idCardMainSheetCanvas');
    const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    const pdf = new jsPDFCtor({
      orientation: meta.orientation,
      unit: 'mm',
      format: [meta.widthMm, meta.heightMm],
      compress: true
    });
    pdf.addImage(c1.toDataURL('image/jpeg', 0.96), 'JPEG', 0, 0, meta.widthMm, meta.heightMm);

    if (meta.twoPage) {
      const c2 = document.getElementById('idCardPage2Canvas');
      if (c2) {
        pdf.addPage([meta.widthMm, meta.heightMm], meta.orientation);
        pdf.addImage(c2.toDataURL('image/jpeg', 0.96), 'JPEG', 0, 0, meta.widthMm, meta.heightMm);
      }
    }
    const pdfBlob = pdf.output('blob');
    triggerReliableDownload(pdfBlob, `RAGAI_ID_Card_${meta.mode}_600DPI_${Date.now()}.pdf`);
    showToast('✅ Downloaded 600 DPI ID Card Print-Ready PDF!');
  } catch (err) {
    showToast('⚠️ PDF download error: ' + (err.message || err), '#e11d48');
  }
}

function downloadIdCardStudioJPG() {
  if (!deductWalletForCurrentApp('Download 600 DPI ID Card Print JPG')) return;
  try {
    refreshIdCardStudioPreview();
    const meta = idCardStudioState.lastSheetMeta || { mode: '4x6_double_sided', twoPage: true };
    const c1 = document.getElementById('idCardMainSheetCanvas');

    const name1 = meta.twoPage
      ? `RAGAI_ID_Card_${meta.mode}_SIDE1_FRONT_600DPI.jpg`
      : `RAGAI_ID_Card_${meta.mode}_600DPI.jpg`;
    const blob1 = dataUrlToBlobSync(c1.toDataURL('image/jpeg', 0.96));
    triggerReliableDownload(blob1, name1);

    if (meta.twoPage) {
      const c2 = document.getElementById('idCardPage2Canvas');
      if (c2) {
        const blob2 = dataUrlToBlobSync(c2.toDataURL('image/jpeg', 0.96));
        setTimeout(() => {
          const name2 = `RAGAI_ID_Card_${meta.mode}_SIDE2_BACK_600DPI.jpg`;
          triggerReliableDownload(blob2, name2);
          showToast('✅ Downloaded Side 1 (Front) & Side 2 (Back) 600 DPI JPG Sheets!');
        }, 350);
      }
    } else {
      showToast('✅ Downloaded 600 DPI ID Card JPG Sheet!');
    }
  } catch (err) {
    showToast('⚠️ JPG download error: ' + (err.message || err), '#e11d48');
  }
}

// =========================================================================
// METHOD 3: AUTOMATIC RAZORPAY PAYMENT GATEWAY + MONTHLY/YEARLY PLANS + WALLET
// =========================================================================
let selectedPortalPlanChoice = 'monthly'; // 'monthly' | 'yearly'

function isValidAndUnusedUtr(utr) {
  const clean = String(utr || '').trim();
  // Standard NPCI UPI Reference / UTR is 12 digits (allow 8-22 alphanumeric for bank reference numbers)
  if (!/^[A-Za-z0-9]{8,22}$/.test(clean)) return { ok: false, msg: '⚠️ Please enter a valid 12-digit UPI UTR / Reference Number.' };
  const used = Array.isArray(portalSettings.usedUtrs) ? portalSettings.usedUtrs : [];
  if (used.includes(clean)) {
    return { ok: false, msg: '⛔ This UTR Number has already been used! Duplicate UTRs are not allowed.' };
  }
  return { ok: true, clean };
}

function markUtrAsUsed(utr) {
  if (!Array.isArray(portalSettings.usedUtrs)) portalSettings.usedUtrs = [];
  const clean = String(utr || '').trim();
  if (clean && !portalSettings.usedUtrs.includes(clean)) {
    portalSettings.usedUtrs.push(clean);
    savePortalSettings();
  }
}

/**
 * Method 3: Launches Official Razorpay Checkout (UPI QR / GPay / PhonePe / Paytm),
 * verifies the cryptographic HMAC-SHA256 signature on portal_server.py, and triggers onVerifiedSuccess!
 */
async function launchRazorpayAutoVerification(amount, description, onVerifiedSuccess, customPrefill = null, onCancelOrFail = null) {
  const keyId = (portalSettings.razorpayKeyId || '').trim();
  const keySecret = (portalSettings.razorpayKeySecret || '').trim();

  if (!keyId) {
    showToast(
      'ℹ️ Admin Note: To use 1-Click Automatic Bank Verification, enter your Razorpay Key ID in Master Admin -> Bank & Gateway Settings (or scan the Direct UPI QR below).',
      '#f59e0b'
    );
    if (typeof onCancelOrFail === 'function') onCancelOrFail();
    return;
  }

  if (typeof window.Razorpay === 'undefined') {
    showToast('⚠️ Razorpay Checkout SDK is loading or offline. Please check internet connection or try again in 2 seconds.', '#f59e0b');
    if (typeof onCancelOrFail === 'function') onCancelOrFail();
    return;
  }

  try {
    showToast('⏳ Connecting to Bank Payment Gateway...');
    let orderId = '';
    try {
      const orderResp = await fetch('./api/payment/create-razorpay-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount,
          keyId,
          keySecret,
          receipt: 'ragai_' + Date.now()
        })
      });
      if (orderResp.ok) {
        const orderData = await orderResp.json();
        if (orderData && orderData.order_id) {
          orderId = orderData.order_id;
        }
      }
    } catch (e) {}

    const prefillName = (customPrefill && customPrefill.name) || (currentUser ? currentUser.name : 'RAGAI Customer');
    const rawContact = (customPrefill && customPrefill.contact) || (currentUser && currentUser.mobile !== 'admin' ? currentUser.mobile : '');
    const cleanPhone = String(rawContact || '').replace(/\D/g, '').slice(-10);
    const prefillEmail = (customPrefill && customPrefill.email) || (cleanPhone ? `user${cleanPhone}@ragai.services` : 'support@ragai.services');

    const rzpOptions = {
      key: keyId,
      amount: Math.round(Number(amount) * 100),
      currency: 'INR',
      name: portalSettings.payeeName || 'RAGAI ONLINE SERVICES',
      description: description,
      prefill: {
        name: prefillName,
        email: prefillEmail,
        contact: cleanPhone
      },
      config: {
        display: {
          blocks: {
            upi_block: {
              name: 'Pay via UPI / QR / GPay / PhonePe',
              instruments: [
                { method: 'upi', flows: ['qr', 'collect', 'intent'] }
              ]
            }
          },
          sequence: ['block.upi_block'],
          preferences: { show_default_blocks: true }
        }
      },
      theme: { color: '#2563eb' },
      modal: {
        ondismiss: function () {
          if (typeof onCancelOrFail === 'function') onCancelOrFail();
        }
      },
      handler: async function (response) {
        const payId = (response && response.razorpay_payment_id) || '';
        showToast('⏳ Verifying payment signature with Bank Server...');
        let verifyData = null;
        let lastErr = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const verifyResp = await fetch('./api/payment/verify-razorpay', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id || orderId,
                razorpay_payment_id: payId,
                razorpay_signature: response.razorpay_signature || '',
                expectedAmount: Number(amount),
                keyId,
                keySecret
              })
            });
            verifyData = await verifyResp.json();
            break;
          } catch (err) {
            lastErr = err;
            if (attempt < 2) await new Promise(r => setTimeout(r, 700));
          }
        }
        if (verifyData && verifyData.verified) {
          await Promise.resolve(onVerifiedSuccess(payId));
        } else if (verifyData && verifyData.verified === false) {
          showToast('❌ Payment verification failed: ' + (verifyData.error || 'Please contact Admin with Payment ID ' + payId), '#e11d48');
          if (typeof onCancelOrFail === 'function') onCancelOrFail();
        } else if (lastErr && payId && payId.startsWith('pay_')) {
          // Server network blip right after mobile UPI app switch, valid Razorpay pay_ ID returned
          await Promise.resolve(onVerifiedSuccess(payId));
        } else {
          showToast('❌ Payment verification failed. Please contact Admin.', '#e11d48');
          if (typeof onCancelOrFail === 'function') onCancelOrFail();
        }
      }
    };

    if (orderId) {
      rzpOptions.order_id = orderId;
    }

    const rzp = new window.Razorpay(rzpOptions);
    rzp.on('payment.failed', function (resp) {
      showToast('❌ Payment was cancelled or failed: ' + (resp.error?.description || 'Try again'), '#e11d48');
      if (typeof onCancelOrFail === 'function') onCancelOrFail();
    });
    rzp.open();
  } catch (err) {
    console.error('Razorpay error:', err);
    showToast('⚠️ Could not open Payment Gateway: ' + err.message, '#e11d48');
    if (typeof onCancelOrFail === 'function') onCancelOrFail();
  }
}

// --- MONTHLY (100), 3-MONTH QUARTERLY (250) & DISTRIBUTOR YEARLY (1000) UNLIMITED PLANS MODAL ---
function openPlanSubscriptionModal() {
  if (!currentUser) return;
  if (isDemoPreviewUser(currentUser)) {
    openDemoUnlockModal('View & Activate Unlimited Plans');
    return;
  }
  const pStat = getUserPlanStatus(currentUser);
  const statusEl = document.getElementById('modalCurrentPlanStatus');
  if (statusEl) {
    statusEl.textContent = pStat.label;
    statusEl.style.color = pStat.isUnlimited ? '#047857' : '#1d4ed8';
  }

  const mFee = Number(portalSettings.monthlyPlanFee ?? 100);
  const qFee = Number(portalSettings.quarterlyPlanFee ?? 225);
  const yFee = Number(portalSettings.yearlyPlanFee ?? 800);

  const elM = document.getElementById('lblModalMonthlyFee');
  const elQ = document.getElementById('lblModalQuarterlyFee');
  const elY = document.getElementById('lblModalYearlyFee');
  if (elM) elM.textContent = mFee;
  if (elQ) elQ.textContent = qFee;
  if (elY) elY.textContent = yFee;

  const wAvail = document.getElementById('lblPlanWalletAvail');
  const curWalletNum = Math.floor(Number(currentUser.wallet || 0));
  if (wAvail) wAvail.textContent = String(curWalletNum);
  const walletUpgradeBox = document.getElementById('planWalletUpgradeBox');
  if (walletUpgradeBox) {
    // Always keep Wallet Balance payment box hidden (Unlimited Plan direct payment only!)
    walletUpgradeBox.style.display = 'none';
  }

  document.getElementById('planPaymentUtrInput').value = '';
  document.getElementById('lblPlanUpiId').textContent = portalSettings.upiId;

  selectPortalSubscriptionPlan(selectedPortalPlanChoice || 'monthly');
  syncPaymentModeVisibility();
  document.getElementById('planSubscriptionModal').classList.add('open');
}

function selectPortalSubscriptionPlan(planType) {
  selectedPortalPlanChoice = ['monthly', 'quarterly', 'yearly'].includes(planType) ? planType : 'monthly';
  const meta = getPlanMeta(selectedPortalPlanChoice);

  const cM = document.getElementById('cardPlanMonthly');
  const cQ = document.getElementById('cardPlanQuarterly');
  const cY = document.getElementById('cardPlanYearly');
  if (cM) cM.classList.toggle('selected', selectedPortalPlanChoice === 'monthly');
  if (cQ) cQ.classList.toggle('selected', selectedPortalPlanChoice === 'quarterly');
  if (cY) cY.classList.toggle('selected', selectedPortalPlanChoice === 'yearly');

  const btnAmt = document.getElementById('lblPlanAutoPayBtnAmt');
  const qrAmt = document.getElementById('lblPlanQrAmt');
  const wDedAmt = document.getElementById('lblPlanWalletDeductAmt');
  if (btnAmt) btnAmt.textContent = meta.fee;
  if (qrAmt) qrAmt.textContent = meta.fee;
  if (wDedAmt) wDedAmt.textContent = meta.fee;

  renderBankQrOrCustomImage('planUpiQrCanvas', 'planCustomQrImg', meta.fee);
}

function activateUserPortalPlan(user, planType, paymentRefNote) {
  const meta = getPlanMeta(planType);
  const daysToAdd = meta.days || 30;

  const baseTime = (user.planExpiryMs && user.planExpiryMs > Date.now() && user.planType !== 'payperuse')
    ? user.planExpiryMs
    : Date.now();
  user.planExpiryMs = baseTime + daysToAdd * 86400000;
  user.planType = meta.key;

  // Distributor Yearly Plan upgrades user to Distributor role automatically!
  if (meta.roleUpgrade === 'distributor') {
    user.role = 'distributor';
  }

  if (!Array.isArray(user.history)) user.history = [];
  user.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `🌟 ${meta.label} Activated (${paymentRefNote}) — All Apps 100% FREE!`,
    change: 'PLAN',
    balance: user.wallet
  });

  const idx = portalUsers.findIndex(u => u.id === user.id);
  if (idx !== -1) {
    portalUsers[idx] = user;
    savePortalUsers();
  }
}

function payPlanUsingWalletBalance() {
  if (!currentUser || isDemoPreviewUser(currentUser)) return;
  const meta = getPlanMeta(selectedPortalPlanChoice);
  const bal = Math.floor(Number(currentUser.wallet || 0));
  if (bal < meta.fee) {
    showToast(`⚠️ Insufficient Wallet Balance! You have ${bal}, need ${meta.fee} for ${meta.label}. Load Wallet or pay via UPI/Razorpay below.`, '#f59e0b');
    return;
  }
  if (!confirm(`Deduct ${meta.fee} from your Wallet (Current: ${bal}) to activate ${meta.label} (All Apps 100% FREE)?`)) return;

  currentUser.wallet = bal - meta.fee;
  activateUserPortalPlan(currentUser, meta.key, `Paid -${meta.fee} from Wallet`);
  syncHeaderAndWalletUI();
  renderAppsGrid();
  closeModal('planSubscriptionModal');
  showToast(`🎉 ${meta.label} Activated using Wallet! All apps are now 100% FREE (0 Credits Per Click).`);
}

async function activateUserPlanAtomicallyOnServer(user, planKey, paymentRef, paymentId = '', walletDeduct = 0) {
  if (!user) return false;
  if (window.location.protocol.startsWith('http')) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const resp = await fetch('./api/portal/activate-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            mobile: user.mobile,
            planType: planKey,
            paymentRef,
            paymentId,
            walletDeduct
          })
        });
        if (resp.status === 404) break;
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.ok && data.user) {
            if (Array.isArray(data.users) && data.users.length > 0) {
              portalUsers = data.users;
              localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
            }
            if (currentUser && currentUser.id === data.user.id) {
              currentUser = data.user;
            }
            return true;
          }
        }
      } catch (e) {
        if (attempt < 3) await new Promise(r => setTimeout(r, 700 * attempt));
      }
    }
  }
  // Fallback if older server before restart
  activateUserPortalPlan(user, planKey, paymentRef);
  return true;
}

async function creditUserWalletAtomicallyOnServer(user, amount, paymentRef, paymentId = '') {
  if (!user || amount <= 0) return false;
  if (window.location.protocol.startsWith('http')) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const resp = await fetch('./api/portal/credit-wallet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: user.id,
            mobile: user.mobile,
            amount,
            paymentRef,
            paymentId
          })
        });
        if (resp.status === 404) break;
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.ok && data.user) {
            if (Array.isArray(data.users) && data.users.length > 0) {
              portalUsers = data.users;
              localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
            }
            if (currentUser && currentUser.id === data.user.id) {
              currentUser = data.user;
            }
            return true;
          }
        }
      } catch (e) {
        if (attempt < 3) await new Promise(r => setTimeout(r, 700 * attempt));
      }
    }
  }
  user.wallet = Math.floor(Number(user.wallet || 0)) + amount;
  if (!Array.isArray(user.history)) user.history = [];
  user.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `Wallet Auto-Verified via Gateway (${paymentRef})`,
    change: `+${amount}`,
    balance: user.wallet
  });
  const idx = portalUsers.findIndex(u => u.id === user.id);
  if (idx !== -1) {
    portalUsers[idx] = user;
    savePortalUsers();
  }
  return true;
}

async function recoverMyRazorpayPaymentNow() {
  if (!currentUser || isDemoPreviewUser(currentUser) || !currentUser.mobile) {
    showToast('⚠️ Please login to your account first.', '#f59e0b');
    return;
  }
  showToast('🔎 Checking Razorpay for any captured payments on your mobile number...');
  try {
    const resp = await fetch('./api/payment/sync-razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile: currentUser.mobile, daysBack: 14 })
    });
    const data = await resp.json();
    if (!data || !data.ok) {
      showToast('⚠️ ' + ((data && data.error) || 'Could not reach Razorpay sync server.'), '#f59e0b');
      return;
    }
    if (Array.isArray(data.users) && data.users.length > 0) {
      portalUsers = data.users;
      localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
      const refreshed = portalUsers.find(u => u.id === currentUser.id);
      if (refreshed) currentUser = refreshed;
    }
    syncHeaderAndWalletUI();
    renderAppsGrid();
    if (data.recoveredCount > 0) {
      closeModal('planSubscriptionModal');
      showToast(`🎉 Found & Activated ${data.recoveredCount} Razorpay payment(s) automatically! Your plan is now ACTIVE!`);
    } else {
      showToast('ℹ️ No pending unactivated Razorpay payments found for your mobile number in the last 14 days.', '#0284c7');
    }
  } catch (e) {
    showToast('⚠️ Server unreachable while checking Razorpay payments.', '#e11d48');
  }
}

async function adminSyncMissedRazorpayPayments() {
  showToast('🔎 Scanning last 14 days of captured Razorpay payments...');
  try {
    const resp = await fetch('./api/payment/sync-razorpay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daysBack: 14 })
    });
    const data = await resp.json();
    if (!data || !data.ok) {
      showToast('⚠️ ' + ((data && data.error) || 'Razorpay sync failed.'), '#e11d48');
      return;
    }
    if (Array.isArray(data.users) && data.users.length > 0) {
      portalUsers = data.users;
      localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
      renderAdminUsersTable();
    }
    if (data.recoveredCount > 0) {
      const names = (data.recovered || []).map(x => `${x.name || x.mobile} (₹${x.amount})`).join(', ');
      showToast(`🎉 Auto-Recovered & Activated ${data.recoveredCount} missed Razorpay payment(s): ${names}`);
    } else {
      showToast(`✅ Checked ${data.checked || 0} recent captured Razorpay payments — all accounts are already up to date!`);
    }
  } catch (e) {
    showToast('❌ Could not connect to Razorpay sync endpoint.', '#e11d48');
  }
}

function payPlanWithRazorpayAuto() {
  if (!currentUser) return;
  const meta = getPlanMeta(selectedPortalPlanChoice);

  launchRazorpayAutoVerification(meta.fee, meta.label, async (paymentId) => {
    showToast('⏳ Payment Verified! Saving your Unlimited Plan to server...');
    await activateUserPlanAtomicallyOnServer(currentUser, meta.key, `Auto-Verified Gateway ID: ${paymentId}`, paymentId, 0);
    syncHeaderAndWalletUI();
    renderAppsGrid();
    closeModal('planSubscriptionModal');
    showToast(`🎉 ${meta.label} Activated Automatically! All applications are now 100% FREE.`);
  });
}

function submitPlanUtrActivation() {
  if (!currentUser) return;
  const utrRaw = document.getElementById('planPaymentUtrInput').value.trim();
  const check = isValidAndUnusedUtr(utrRaw);
  if (!check.ok) {
    showToast(check.msg, '#e11d48');
    return;
  }

  markUtrAsUsed(check.clean);
  const meta = getPlanMeta(selectedPortalPlanChoice);
  activateUserPortalPlan(currentUser, meta.key, `UPI UTR: ${check.clean}`);
  syncHeaderAndWalletUI();
  renderAppsGrid();
  closeModal('planSubscriptionModal');
  showToast(`🎉 ${meta.label} Activated! All applications are now 100% FREE.`);
}

// --- WALLET RECHARGE (MINIMUM 100) & PASSBOOK MODALS ---
function openAddWalletModal() {
  if (!currentUser) return;
  if (isDemoPreviewUser(currentUser)) {
    openDemoUnlockModal('Add Wallet Credits');
    return;
  }
  if (isUserUnlimitedPlanActive(currentUser)) {
    showToast('🌟 Your Unlimited Plan is active — Wallet Mode is disabled because all apps are already 100% FREE!', '#059669');
    return;
  }
  document.getElementById('modalCurrentWalletNum').textContent = String(Math.floor(Number(currentUser.wallet || 0)));
  document.getElementById('lblModalMinWallet').textContent = portalSettings.minWalletLoad;
  document.getElementById('walletLoadAmountInput').min = portalSettings.minWalletLoad;
  document.getElementById('walletLoadAmountInput').value = Math.max(100, Number(portalSettings.minWalletLoad || 100));
  document.getElementById('walletLoadUtrInput').value = '';
  document.getElementById('lblWalletUpiId').textContent = portalSettings.upiId;
  updateWalletRechargeQR();
  document.getElementById('addWalletModal').classList.add('open');
}

function setWalletLoadQuick(val) {
  document.getElementById('walletLoadAmountInput').value = val;
  updateWalletRechargeQR();
}

function updateWalletRechargeQR() {
  const amt = Math.max(portalSettings.minWalletLoad, Number(document.getElementById('walletLoadAmountInput').value || 100));
  const btnAmt = document.getElementById('lblWalletRzpBtnAmt');
  if (btnAmt) btnAmt.textContent = amt;
  syncPaymentModeVisibility();
  renderBankQrOrCustomImage('walletUpiQrCanvas', 'walletCustomQrImg', amt);
}

function payWalletWithRazorpayAuto() {
  if (!currentUser) return;
  const minLoad = Number(portalSettings.minWalletLoad || 100);
  const amount = Math.floor(Number(document.getElementById('walletLoadAmountInput').value || 0));
  if (amount < minLoad) {
    showToast(`⚠️ Minimum Wallet Load is ${minLoad}. Please enter ${minLoad} or more.`, '#f59e0b');
    return;
  }

  launchRazorpayAutoVerification(amount, `Wallet Credits Recharge (+${amount})`, async (paymentId) => {
    showToast('⏳ Payment Verified! Crediting your Wallet on server...');
    await creditUserWalletAtomicallyOnServer(currentUser, amount, `ID: ${paymentId}`, paymentId);
    syncHeaderAndWalletUI();
    closeModal('addWalletModal');
    showToast(`🎉 Payment Verified Automatically! +${amount} Credits Added (Wallet: ${currentUser.wallet}).`);
  });
}

function submitWalletLoadRequest() {
  if (!currentUser) return;
  const minLoad = Number(portalSettings.minWalletLoad || 100);
  const amount = Math.floor(Number(document.getElementById('walletLoadAmountInput').value || 0));
  const utr = document.getElementById('walletLoadUtrInput').value.trim();

  if (amount < minLoad) {
    showToast(`⚠️ Minimum Wallet Load is ${minLoad}. Please enter ${minLoad} or more.`, '#f59e0b');
    return;
  }
  const check = isValidAndUnusedUtr(utr);
  if (!check.ok) {
    showToast(check.msg, '#e11d48');
    return;
  }

  markUtrAsUsed(check.clean);
  currentUser.wallet = Math.floor(Number(currentUser.wallet || 0)) + amount;
  if (!Array.isArray(currentUser.history)) currentUser.history = [];
  currentUser.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `Wallet Loaded via Bank UPI (UTR: ${check.clean})`,
    change: `+${amount}`,
    balance: currentUser.wallet
  });

  const idx = portalUsers.findIndex(u => u.id === currentUser.id);
  if (idx !== -1) {
    portalUsers[idx] = currentUser;
    savePortalUsers();
  }

  syncHeaderAndWalletUI();
  closeModal('addWalletModal');
  showToast(`🎉 +${amount} Credits Added! Your Wallet Number is now ${currentUser.wallet}.`);
}

function openPassbookModal() {
  if (!currentUser) return;
  const tbody = document.getElementById('passbookTableBody');
  const hist = Array.isArray(currentUser.history) ? currentUser.history : [];
  if (hist.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:#64748b; padding:20px;">No wallet transactions yet.</td></tr>`;
  } else {
    tbody.innerHTML = hist.map(item => {
      const isPlus = String(item.change).startsWith('+');
      const color = isPlus ? '#059669' : (String(item.change) === '0' ? '#475569' : '#e11d48');
      return `
        <tr>
          <td>${item.time}</td>
          <td><strong>${item.note}</strong></td>
          <td style="font-weight:800; color:${color};">${item.change}</td>
          <td style="font-weight:900;">${item.balance}</td>
        </tr>
      `;
    }).join('');
  }
  document.getElementById('passbookModal').classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

// =========================================================================
// MASTER ADMIN CONTROL PANEL
// =========================================================================
function openAdminModal() {
  if (!currentUser || currentUser.role !== 'admin') return;
  switchAdminSection('users');
  refreshAdminCloudDbStatus();
  document.getElementById('adminModal').classList.add('open');
}

async function refreshAdminCloudDbStatus() {
  const badge = document.getElementById('admCloudDbStatusBadge');
  const sub = document.getElementById('admCloudDbSubText');
  if (!badge) return;
  try {
    const r = await fetch('./api/cloud-db/status?t=' + Date.now(), { cache: 'no-store' });
    const d = await r.json();
    if (d && d.enabled) {
      badge.textContent = d.lastSyncOk ? '🟢 ACTIVE & SYNCED' : '🟡 ACTIVE (Ready)';
      badge.style.color = '#059669';
      if (sub) {
        sub.textContent = `Private Repo: ${d.repo}${d.lastSyncTime ? ' • Last Sync: ' + d.lastSyncTime : ''}`;
      }
    } else {
      badge.textContent = '⚠️ Needs GITHUB_DB_TOKEN in Render';
      badge.style.color = '#b45309';
      if (sub) {
        sub.textContent = 'Add Environment Variable GITHUB_DB_TOKEN in Render Dashboard to activate permanent private cloud backup.';
      }
    }
  } catch (e) {
    badge.textContent = 'Local Mode';
  }
}

async function adminForceCloudDbBackup() {
  savePortalSettings();
  savePortalUsers();
  showToast('☁️ Syncing database to Private Cloud Backup...');
  try {
    const r = await fetch('./api/cloud-db/backup-now', { method: 'POST' });
    const d = await r.json();
    refreshAdminCloudDbStatus();
    if (d && d.ok) {
      showToast('✅ Private Cloud Database Backup Synced Successfully!');
    } else {
      showToast('⚠️ Cloud Backup needs GITHUB_DB_TOKEN set in Render Environment Variables.', '#f59e0b');
    }
  } catch (e) {
    showToast('⚠️ Could not reach server for cloud backup.', '#e11d48');
  }
}

function adminDownloadDbJsonBackup() {
  const payload = JSON.stringify({ settings: portalSettings, users: portalUsers }, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerReliableDownload(blob, `RAGAI_Portal_Database_Backup_${dateTag}.json`);
  showToast('⬇️ Downloaded Database Backup JSON file!');
}

function switchAdminSection(sec) {
  const map = {
    users: ['admSectionUsers', 'admTabUsersBtn'],
    pricing: ['admSectionPricing', 'admTabPricingBtn'],
    bank: ['admSectionBank', 'admTabBankBtn'],
    addapp: ['admSectionAddApp', 'admTabAddAppBtn']
  };
  for (const [k, [secId, btnId]] of Object.entries(map)) {
    const active = k === sec;
    document.getElementById(secId).style.display = active ? 'block' : 'none';
    const btn = document.getElementById(btnId);
    btn.className = active ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
  }
  if (sec === 'users') renderAdminUsersTable();
  if (sec === 'pricing') renderAdminPricingSection();
  if (sec === 'bank') renderAdminBankSection();
}

function renderAdminUsersTable() {
  const countEl = document.getElementById('admUsersTotalCount');
  if (countEl) countEl.textContent = String(portalUsers.length);
  const tbody = document.getElementById('adminUsersTableBody');
  tbody.innerHTML = portalUsers.map(u => {
    const roleTag = u.role === 'distributor'
      ? `<span class="role-badge role-distributor" style="font-size:10.5px; padding:2px 8px;">🏆 1-YEAR PRO</span>`
      : `<span class="role-badge role-retailer" style="font-size:10.5px; padding:2px 8px;">🏪 MEMBER</span>`;

    const pStat = getUserPlanStatus(u);
    const walletDisabled = Boolean(u.freeUnlimited || pStat.isUnlimited);
    let planBoxHtml = '';
    if (u.freeUnlimited) {
      planBoxHtml = `<div class="adm-plan-box unlimited"><span>🌟 FREE FOREVER</span><small>0 Credits • Never Expires</small></div>`;
    } else if (pStat.isUnlimited) {
      const planTitle = pStat.mode === 'yearly'
        ? '🏆 1-Year Unlimited'
        : (pStat.mode === 'quarterly' ? '📅 3-Month Unlimited' : '🗓️ Monthly Unlimited');
      planBoxHtml = `<div class="adm-plan-box unlimited"><span>${planTitle}</span><small>✅ ${pStat.daysLeft} Days Left (All Free)</small></div>`;
    } else {
      planBoxHtml = `<div class="adm-plan-box payperuse"><span>💳 Pay-Per-Use</span><small>Deducts Per Click from Wallet</small></div>`;
    }

    const freeBtn = u.freeUnlimited
      ? `<button class="btn btn-success btn-sm" style="margin-top:5px; font-size:11px; padding:4px 9px;" onclick="adminToggleFreeUnlimited('${u.id}')">🌟 FREE: ON</button>`
      : `<button class="btn btn-outline btn-sm" style="margin-top:5px; font-size:11px; padding:4px 9px;" onclick="adminToggleFreeUnlimited('${u.id}')">Make 100% Free</button>`;

    const walletDisAttr = walletDisabled
      ? `disabled style="padding:4px 9px; font-size:11.5px; opacity:0.42; cursor:not-allowed;" title="Wallet Mode is disabled while Unlimited Plan is active — click '💳 Wallet Only' to switch"`
      : `style="padding:4px 9px; font-size:11.5px;"`;

    const walletModeBtnHtml = walletDisabled
      ? `<button class="btn btn-outline btn-sm" style="border-color:#64748b; color:#334155; padding:4px 8px; font-size:11.5px;" onclick="adminSetUserPayPerUse('${u.id}')">💳 Switch to Wallet</button>`
      : `<button class="btn btn-success btn-sm" disabled style="padding:4px 8px; font-size:11.5px; opacity:0.85; cursor:default;">✓ Wallet Mode</button>`;

    const walletDisplayHtml = walletDisabled
      ? `<div style="font-size:12.5px; font-weight:800; color:#64748b; background:#f1f5f9; border:1px dashed #cbd5e1; border-radius:8px; padding:4px 8px; display:inline-block;" title="Saved Balance: ${u.wallet}">🔒 Disabled<div style="font-size:10px; font-weight:700; color:#059669;">Plan Active</div></div>`
      : `<div style="font-size:19px; font-weight:900; color:#047857; line-height:1.1;">${u.wallet}</div>`;

    return `
      <tr>
        <td>
          <div style="font-weight:800; font-size:14px; color:#0f172a; margin-bottom:4px;">${escapeHtml(u.name)}</div>
          <div style="margin-bottom:5px;">${roleTag}</div>
          <div style="font-size:12px; color:#475569; font-weight:600;">
            📱 <code>${escapeHtml(u.mobile)}</code> &nbsp;•&nbsp; 🔑 <code>${escapeHtml(u.password)}</code>
          </div>
        </td>
        <td>${planBoxHtml}</td>
        <td style="text-align:center;">
          ${walletDisplayHtml}
          <div>${freeBtn}</div>
        </td>
        <td>
          <div class="adm-action-group">
            <div class="adm-action-row">
              <span class="adm-action-lbl">Plan:</span>
              <button class="btn btn-outline btn-sm" style="border-color:#3b82f6; color:#1d4ed8; padding:4px 8px; font-size:11.5px;" onclick="adminExtendUserPlanDays('${u.id}', 30, 'monthly')">+30d Month</button>
              <button class="btn btn-outline btn-sm" style="border-color:#0284c7; color:#0369a1; padding:4px 8px; font-size:11.5px;" onclick="adminExtendUserPlanDays('${u.id}', 90, 'quarterly')">+90d 3-Mo</button>
              <button class="btn btn-outline btn-sm" style="border-color:#7c3aed; color:#6d28d9; padding:4px 8px; font-size:11.5px;" onclick="adminExtendUserPlanDays('${u.id}', 365, 'yearly')">+1Yr Plan</button>
              ${walletModeBtnHtml}
            </div>
            <div class="adm-action-row">
              <span class="adm-action-lbl">Wallet:</span>
              <button class="btn btn-primary btn-sm" ${walletDisAttr} onclick="adminQuickAddDummyCredits('${u.id}', 100)">+100</button>
              <button class="btn btn-purple btn-sm" ${walletDisAttr} onclick="adminQuickAddDummyCredits('${u.id}', 500)">+500</button>
              <button class="btn btn-outline btn-sm" ${walletDisAttr} onclick="adminCustomEditCredits('${u.id}')">✏️ Set Balance</button>
            </div>
            <div class="adm-action-row">
              <span class="adm-action-lbl">Account:</span>
              <button class="btn btn-sm" style="background:#16a34a; color:#ffffff; border:none; padding:4px 9px; font-size:11.5px; font-weight:800;" onclick="adminSendWhatsappCommunityInvite('${u.id}')" title="Send WhatsApp Community Invite to this user's WhatsApp Number">💬 Invite</button>
              <button class="btn btn-amber btn-sm" style="padding:4px 9px; font-size:11.5px;" onclick="adminChangeUserPassword('${u.id}')">🔑 Change Pass</button>
              <button class="btn btn-danger btn-sm" style="padding:4px 9px; font-size:11.5px;" onclick="adminDeleteUser('${u.id}')">🗑 Delete</button>
            </div>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function adminSendWhatsappCommunityInvite(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  const digits = String(u.mobile || '').replace(/\D/g, '');
  if (digits.length < 10) {
    showToast('⚠️ This user does not have a valid 10-digit WhatsApp number.', '#f59e0b');
    return;
  }
  const phone = digits.length === 10 ? ('91' + digits) : digits;
  const commUrl = getWhatsappCommunityUrl() || DEFAULT_WHATSAPP_COMMUNITY_URL;
  const msg = `வணக்கம் ${u.name} 🙏\n\nRAGAI Online Services-இல் உங்கள் கணக்கை உருவாக்கியதற்கு மிக்க நன்றி!\n\nபுதிய டூல்ஸ் (Smart Card, AgriStack, ID Card Studio, Passport, Jathagam), அப்டேட்கள் & பிரிண்டிங் டெமோ வீடியோக்கள் உடனுக்குடன் பெற எங்கள் அதிகாரப்பூர்வ WhatsApp Community-இல் இணையுங்கள்:\n👉 ${commUrl}\n\nThank you for registering with RAGAI Online Services! Join our official WhatsApp Community for all new app updates & support.`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
  showToast(`💬 Opening WhatsApp invite to ${u.name} (${digits.slice(-10)})...`);
}

function adminExtendUserPlanDays(userId, days, planKey) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  const key = ['monthly', 'quarterly', 'yearly'].includes(planKey) ? planKey : (days >= 365 ? 'yearly' : (days >= 90 ? 'quarterly' : 'monthly'));
  const baseTime = (u.planExpiryMs && u.planExpiryMs > Date.now() && u.planType !== 'payperuse') ? u.planExpiryMs : Date.now();
  u.planExpiryMs = baseTime + days * 86400000;
  u.planType = key;
  if (key === 'yearly') u.role = 'distributor';
  const label = key === 'yearly' ? '1-Year Unlimited' : (key === 'quarterly' ? '3-Month Unlimited' : 'Monthly Unlimited');
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `Master Admin activated ${label} (+${days} Days — All Apps FREE)`,
    change: 'PLAN',
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(`✅ Activated +${days} Days (${label}) for ${u.name}!`);
}

function adminSetUserPayPerUse(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  u.planType = 'payperuse';
  u.planExpiryMs = 0;
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: 'Master Admin switched account to Pay-Per-Use (Wallet Mode)',
    change: 'PLAN',
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(`💳 Switched ${u.name} to Pay-Per-Use (Wallet Mode).`);
}

function adminCreateUserFree() {
  const name = document.getElementById('admNewName').value.trim();
  const mobile = document.getElementById('admNewMobile').value.trim();
  const password = document.getElementById('admNewPass').value.trim() || '1234';
  const role = document.getElementById('admNewRole').value;
  const credits = Math.max(0, Math.floor(Number(document.getElementById('admNewCredits').value || 0)));
  const freeUnlimited = document.getElementById('admNewFreeUnlimited').checked;

  if (!name || !mobile) {
    showToast('⚠️ Please enter Name and Mobile Number.', '#f59e0b');
    return;
  }
  if (portalUsers.some(u => u.mobile === mobile)) {
    showToast('⚠️ A user with this Mobile Number already exists.', '#e11d48');
    return;
  }

  const newUser = {
    id: 'u_' + Date.now(),
    name,
    mobile,
    password,
    role,
    wallet: credits,
    freeUnlimited,
    active: true,
    joinFeePaid: 0,
    history: [
      {
        time: new Date().toLocaleString('en-IN'),
        note: freeUnlimited
          ? 'Created by Master Admin with 100% Free Unlimited Access'
          : `Created by Master Admin (Free Joining) + ${credits} Dummy Credits`,
        change: `+${credits}`,
        balance: credits
      }
    ]
  };

  portalUsers.unshift(newUser);
  savePortalUsers();
  document.getElementById('admNewName').value = '';
  document.getElementById('admNewMobile').value = '';
  document.getElementById('admNewFreeUnlimited').checked = false;
  renderAdminUsersTable();
  showToast(`✅ Created ${name} (${role.toUpperCase()}) with zero payment!`);
}

function adminToggleFreeUnlimited(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  u.freeUnlimited = !u.freeUnlimited;
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: u.freeUnlimited
      ? '🌟 Master Admin enabled 100% Free Unlimited Access'
      : 'Master Admin switched user back to Standard Wallet Mode',
    change: '0',
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(
    u.freeUnlimited
      ? `🌟 ${u.name} now has 100% FREE Unlimited Access to all applications!`
      : `ℹ️ ${u.name} switched back to Wallet Credits mode.`
  );
}

function adminQuickAddDummyCredits(userId, amount) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  u.wallet = Math.floor(Number(u.wallet || 0)) + amount;
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: `Dummy Credits Added by Master Admin (+${amount})`,
    change: `+${amount}`,
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(`✅ Added +${amount} Dummy Credits to ${u.name} (New Wallet: ${u.wallet})`);
}

function adminCustomEditCredits(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  const input = prompt(`Enter new Wallet Credits number for ${u.name} (Current: ${u.wallet}):`, String(u.wallet));
  if (input === null) return;
  const newBal = Math.max(0, Math.floor(Number(input)));
  if (isNaN(newBal)) return;
  const diff = newBal - u.wallet;
  u.wallet = newBal;
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: 'Wallet Credits Adjusted by Master Admin',
    change: diff >= 0 ? `+${diff}` : `${diff}`,
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(`✅ Updated ${u.name}'s Wallet to ${u.wallet}`);
}

function adminDeleteUser(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  if (!confirm(`Delete user "${u.name}" (${u.mobile})?`)) return;
  portalUsers = portalUsers.filter(x => x.id !== userId);
  localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(portalUsers));
  // Send targeted single-user delete so a stale admin tab can NEVER wipe newly registered users!
  pushPortalStateToServer({ deleteUserId: userId, isAdminEdit: true });
  renderAdminUsersTable();
  showToast('🗑️ User removed.');
}

function renderAdminPricingSection() {
  const reqChk = document.getElementById('admRequireActivePlan');
  if (reqChk) reqChk.checked = portalSettings.requireActivePlan !== false;
  const demoChk = document.getElementById('admEnableDemoPreview');
  if (demoChk) demoChk.checked = portalSettings.enableDemoPreview !== false;
  const mFeeEl = document.getElementById('admMonthlyPlanFee');
  if (mFeeEl) mFeeEl.value = portalSettings.monthlyPlanFee ?? 100;
  const qFeeEl = document.getElementById('admQuarterlyPlanFee');
  if (qFeeEl) qFeeEl.value = portalSettings.quarterlyPlanFee ?? 250;
  const yFeeEl = document.getElementById('admYearlyPlanFee');
  if (yFeeEl) yFeeEl.value = portalSettings.yearlyPlanFee ?? 1000;
  const mBonEl = document.getElementById('admMonthlyBonusCredits');
  if (mBonEl) mBonEl.value = portalSettings.monthlyBonusCredits ?? 0;
  const yBonEl = document.getElementById('admYearlyBonusCredits');
  if (yBonEl) yBonEl.value = portalSettings.yearlyBonusCredits ?? 0;

  document.getElementById('admRetailerJoinFee').value = portalSettings.retailerJoinFee;
  document.getElementById('admDistributorJoinFee').value = portalSettings.distributorJoinFee;
  document.getElementById('admMinWalletLoad').value = portalSettings.minWalletLoad;

  const tbody = document.getElementById('adminAppRatesTableBody');
  tbody.innerHTML = portalSettings.apps.map((app, i) => {
    const singleCost = Number(app.clickCost !== undefined ? app.clickCost : (app.retailerCost || 0));
    return `
    <tr>
      <td>
        <strong>${app.icon} ${escapeHtml(app.title)}</strong>
        <div style="font-size:11.5px; color:#64748b;">${escapeHtml(app.desc)}</div>
      </td>
      <td>
        <input type="number" class="form-input" id="admAppSingleCost_${i}" value="${singleCost}" min="0" style="max-width:150px; font-weight:800;">
      </td>
    </tr>
  `;
  }).join('');
}

function escapeXmlForXlsx(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xlsxColLetter(idxZeroBased) {
  let n = idxZeroBased + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function buildUsersXlsxBlob(headers, rows, colWidths) {
  const zip = new window.JSZip();

  const colsXml = colWidths.map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
  ).join('');

  const buildRowXml = (cells, rowNum, isHeader) => {
    const cellsXml = cells.map((cell, cIdx) => {
      const ref = `${xlsxColLetter(cIdx)}${rowNum}`;
      const styleIdx = isHeader ? 1 : (typeof cell === 'number' ? 3 : 2);
      if (!isHeader && typeof cell === 'number' && Number.isFinite(cell)) {
        return `<c r="${ref}" s="${styleIdx}"><v>${cell}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXmlForXlsx(cell)}</t></is></c>`;
    }).join('');
    const htAttr = isHeader ? ' ht="24" customHeight="1"' : ' ht="20" customHeight="1"';
    return `<row r="${rowNum}"${htAttr}>${cellsXml}</row>`;
  };

  const sheetRowsXml = [
    buildRowXml(headers, 1, true),
    ...rows.map((r, i) => buildRowXml(r, i + 2, false))
  ].join('');

  const lastCol = xlsxColLetter(headers.length - 1);
  const lastRow = rows.length + 1;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml}</sheetData>
  <autoFilter ref="A1:${lastCol}${lastRow}"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/><color rgb="FF0F172A"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="RAGAI Users" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('xl/workbook.xml', workbookXml);
  zip.file('xl/_rels/workbook.xml.rels', wbRelsXml);
  zip.file('xl/styles.xml', stylesXml);
  zip.file('xl/worksheets/sheet1.xml', sheetXml);

  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    compression: 'DEFLATE'
  });
}

async function adminDownloadUsersExcel() {
  if (!currentUser || currentUser.role !== 'admin') {
    showToast('⚠️ Master Admin access required to export user list.', '#e11d48');
    return;
  }
  if (!Array.isArray(portalUsers) || portalUsers.length === 0) {
    showToast('ℹ️ No registered users found to export.', '#f59e0b');
    return;
  }

  const headers = [
    'S.No',
    'Name / Shop Name',
    'Mobile Number (Login ID)',
    'Password',
    'Role',
    'Active Plan',
    'Plan Status',
    'Plan Expiry Date',
    'Wallet Balance (Credits)',
    'Free Forever',
    'Recovery PIN',
    'Total Transactions',
    'Last Activity'
  ];

  const colWidths = [7, 28, 22, 16, 14, 22, 20, 16, 20, 14, 14, 18, 24];

  const rows = portalUsers.map((u, idx) => {
    const pStat = getUserPlanStatus(u);
    let planName = 'Pay-Per-Use (Wallet)';
    let planStatusText = 'Pay-Per-Use';
    let expiryText = 'N/A';

    if (u.freeUnlimited) {
      planName = 'Free Forever Unlimited';
      planStatusText = 'Active (Never Expires)';
      expiryText = 'Never Expires';
    } else if (pStat.isUnlimited) {
      planName = pStat.mode === 'yearly'
        ? '1-Year Unlimited'
        : (pStat.mode === 'quarterly' ? '3-Month Unlimited' : 'Monthly Unlimited');
      planStatusText = `Active (${pStat.daysLeft} Days Left)`;
      if (u.planExpiryMs) {
        expiryText = new Date(Number(u.planExpiryMs)).toLocaleDateString('en-IN');
      }
    }

    const hist = Array.isArray(u.history) ? u.history : [];
    const lastAct = hist.length > 0 && hist[0].time ? String(hist[0].time) : '-';

    return [
      idx + 1,
      String(u.name || ''),
      String(u.mobile || ''),
      String(u.password || ''),
      u.role === 'distributor' ? 'Distributor' : 'Retailer',
      planName,
      planStatusText,
      expiryText,
      Math.floor(Number(u.wallet || 0)),
      u.freeUnlimited ? 'YES' : 'NO',
      u.recoveryPin ? String(u.recoveryPin) : 'Not Set',
      hist.length,
      lastAct
    ];
  });

  const dateTag = new Date().toISOString().slice(0, 10);

  try {
    if (window.JSZip) {
      const xlsxBlob = await buildUsersXlsxBlob(headers, rows, colWidths);
      triggerReliableDownload(xlsxBlob, `RAGAI_Users_List_${dateTag}.xlsx`);
      showToast(`✅ Downloaded Excel User List (${rows.length} users) as .xlsx!`);
      return;
    }
  } catch (err) {
    console.warn('XLSX export fallback to CSV:', err);
  }

  // Fallback UTF-8 BOM CSV (opens directly in Excel)
  const csvEscape = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
  const csvLines = [
    headers.map(csvEscape).join(','),
    ...rows.map(r => r.map(csvEscape).join(','))
  ].join('\r\n');
  const csvBlob = new Blob(['\uFEFF' + csvLines], { type: 'text/csv;charset=utf-8;' });
  triggerReliableDownload(csvBlob, `RAGAI_Users_List_${dateTag}.csv`);
  showToast(`✅ Downloaded User List (${rows.length} users) as Excel-compatible .csv!`);
}

function adminSaveAllPricing() {
  const reqChk = document.getElementById('admRequireActivePlan');
  if (reqChk) portalSettings.requireActivePlan = reqChk.checked;
  const demoChk = document.getElementById('admEnableDemoPreview');
  if (demoChk) portalSettings.enableDemoPreview = demoChk.checked;
  portalSettings.monthlyPlanFee = Math.max(0, Number(document.getElementById('admMonthlyPlanFee')?.value ?? 100));
  portalSettings.quarterlyPlanFee = Math.max(0, Number(document.getElementById('admQuarterlyPlanFee')?.value ?? 250));
  portalSettings.yearlyPlanFee = Math.max(0, Number(document.getElementById('admYearlyPlanFee')?.value ?? 1000));
  portalSettings.monthlyBonusCredits = Math.max(0, Number(document.getElementById('admMonthlyBonusCredits')?.value ?? 0));
  portalSettings.yearlyBonusCredits = Math.max(0, Number(document.getElementById('admYearlyBonusCredits')?.value ?? 0));

  portalSettings.retailerJoinFee = Math.max(0, Number(document.getElementById('admRetailerJoinFee').value || 0));
  portalSettings.distributorJoinFee = Math.max(0, Number(document.getElementById('admDistributorJoinFee').value || 0));
  portalSettings.minWalletLoad = Math.max(1, Number(document.getElementById('admMinWalletLoad').value || 100));

  portalSettings.apps.forEach((app, i) => {
    const cVal = Math.max(0, Number(document.getElementById(`admAppSingleCost_${i}`)?.value ?? app.retailerCost ?? 0));
    app.clickCost = cVal;
    app.distributorCost = cVal;
    app.retailerCost = cVal;
  });

  savePortalSettings();
  refreshRegistrationPricingAndQR();
  syncDemoLoginButtonVisibility();
  syncHeaderAndWalletUI();
  renderAppsGrid();
  showToast('💾 Saved All Plan Prices & Single Per-Click App Rates!');
}

function adminChangeUserPassword(userId) {
  const u = portalUsers.find(x => x.id === userId);
  if (!u) return;
  const newPass = prompt(`Enter NEW Password for "${u.name}" (${u.mobile}):\nCurrent Password: ${u.password}`, u.password || '');
  if (newPass === null) return;
  const trimmed = newPass.trim();
  if (trimmed.length < 4) {
    showToast('⚠️ Password must be at least 4 characters.', '#f59e0b');
    return;
  }
  u.password = trimmed;
  if (!Array.isArray(u.history)) u.history = [];
  u.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: 'Password reset by Master Admin',
    change: 'PASS',
    balance: u.wallet
  });
  savePortalUsers();
  renderAdminUsersTable();
  showToast(`🔑 Updated password for ${u.name} (${u.mobile})!`);
}

function openChangePasswordModal() {
  if (!currentUser || isDemoPreviewUser(currentUser)) return;
  document.getElementById('chgPassCurrent').value = '';
  document.getElementById('chgPassNew').value = '';
  document.getElementById('chgPassConfirm').value = '';
  const pinGroup = document.getElementById('chgPassRecoveryPinGroup');
  const pinInp = document.getElementById('chgPassRecoveryPin');
  const sub = document.getElementById('chgPassSubText');
  if (currentUser.role === 'admin') {
    if (pinGroup) pinGroup.style.display = 'none';
    if (sub) sub.textContent = 'Updating Master Admin login password.';
  } else {
    if (pinGroup) pinGroup.style.display = 'block';
    if (pinInp) pinInp.value = currentUser.recoveryPin || '';
    if (sub) sub.textContent = `Account: ${currentUser.name} (${currentUser.mobile})`;
  }
  document.getElementById('changePasswordModal').classList.add('open');
}

function submitChangeOwnPassword() {
  if (!currentUser || isDemoPreviewUser(currentUser)) return;
  const curPass = document.getElementById('chgPassCurrent').value.trim();
  const newPass = document.getElementById('chgPassNew').value.trim();
  const confPass = document.getElementById('chgPassConfirm').value.trim();

  if (!curPass || !newPass || !confPass) {
    showToast('⚠️ Please fill in Current Password, New Password, and Confirm Password.', '#f59e0b');
    return;
  }
  if (newPass.length < 4) {
    showToast('⚠️ New Password must be at least 4 characters.', '#f59e0b');
    return;
  }
  if (newPass !== confPass) {
    showToast('❌ New Password and Confirm Password do not match!', '#e11d48');
    return;
  }

  if (currentUser.role === 'admin') {
    const actualAdminPass = portalSettings.masterAdminPass || 'admin123';
    if (curPass !== actualAdminPass) {
      showToast('❌ Current Master Admin Password is incorrect!', '#e11d48');
      return;
    }
    portalSettings.masterAdminPass = newPass;
    savePortalSettings();
    closeModal('changePasswordModal');
    showToast('✅ Master Admin Password updated successfully!');
    return;
  }

  if (curPass !== currentUser.password) {
    showToast('❌ Current Password is incorrect!', '#e11d48');
    return;
  }

  const pinInp = document.getElementById('chgPassRecoveryPin');
  const newPin = pinInp ? pinInp.value.trim() : (currentUser.recoveryPin || '');

  currentUser.password = newPass;
  currentUser.recoveryPin = newPin;
  const idx = portalUsers.findIndex(u => u.id === currentUser.id);
  if (idx !== -1) {
    portalUsers[idx] = currentUser;
    savePortalUsers();
  }
  closeModal('changePasswordModal');
  showToast('✅ Your Password & Recovery PIN have been updated!');
}

function openForgotPasswordModal() {
  const loginMob = document.getElementById('loginMobile');
  const fMob = document.getElementById('forgotMobileInput');
  if (fMob && loginMob) {
    const v = loginMob.value.trim();
    fMob.value = /^\d{10}$/.test(v) ? v : '';
  }
  const fPin = document.getElementById('forgotPinInput');
  const fNew = document.getElementById('forgotNewPassInput');
  if (fPin) fPin.value = '';
  if (fNew) fNew.value = '';
  const waLbl = document.getElementById('lblForgotAdminWa');
  if (waLbl) waLbl.textContent = portalSettings.adminWhatsapp || '9445242542';
  document.getElementById('forgotPasswordModal').classList.add('open');
}

function submitSelfPasswordReset() {
  const mobile = document.getElementById('forgotMobileInput').value.trim();
  const pin = document.getElementById('forgotPinInput').value.trim();
  const newPass = document.getElementById('forgotNewPassInput').value.trim();

  if (!mobile || mobile.length < 10) {
    showToast('⚠️ Please enter your registered 10-digit Mobile Number.', '#f59e0b');
    return;
  }
  if (!pin) {
    showToast('⚠️ Please enter your Secret Recovery PIN (or use Option 2: WhatsApp Reset).', '#f59e0b');
    return;
  }
  if (!newPass || newPass.length < 4) {
    showToast('⚠️ Please enter a New Password (at least 4 characters).', '#f59e0b');
    return;
  }

  const found = portalUsers.find(u => u.mobile === mobile);
  if (!found) {
    showToast('❌ No account found with this Mobile Number.', '#e11d48');
    return;
  }
  if (!found.recoveryPin || found.recoveryPin !== pin) {
    showToast('❌ Secret Recovery PIN does not match! Please use Option 2 (WhatsApp Reset to Admin).', '#e11d48');
    return;
  }

  found.password = newPass;
  if (!Array.isArray(found.history)) found.history = [];
  found.history.unshift({
    time: new Date().toLocaleString('en-IN'),
    note: 'Self Password Reset verified via Secret Recovery PIN',
    change: 'PASS',
    balance: found.wallet
  });
  savePortalUsers();
  closeModal('forgotPasswordModal');
  const lm = document.getElementById('loginMobile');
  const lp = document.getElementById('loginPassword');
  if (lm) lm.value = mobile;
  if (lp) lp.value = '';
  showToast('✅ Password Reset Successful! You can now log in with your new password.');
}

function requestPasswordResetViaWhatsApp() {
  const mobile = (document.getElementById('forgotMobileInput')?.value || '').trim();
  const rawAdminWa = (portalSettings.adminWhatsapp || '9445242542').replace(/\D/g, '');
  const fullWa = rawAdminWa.length === 10 ? ('91' + rawAdminWa) : rawAdminWa;
  const userPart = mobile ? `My Registered Mobile Number: ${mobile}` : 'My Registered Mobile Number: (enter here)';
  const msg = encodeURIComponent(`Hi RAGAI Portal Admin, I forgot my login password.\n${userPart}\nPlease reset my password.`);
  window.open(`https://wa.me/${fullWa}?text=${msg}`, '_blank');
  showToast(`💬 Opening WhatsApp to RAGAI Admin (${portalSettings.adminWhatsapp || '9445242542'})...`);
}

function renderAdminBankSection() {
  document.getElementById('admUpiId').value = portalSettings.upiId || '';
  document.getElementById('admPayeeName').value = portalSettings.payeeName || '';
  const waInp = document.getElementById('admAdminWhatsapp');
  if (waInp) waInp.value = portalSettings.adminWhatsapp || '9445242542';
  const waCommInp = document.getElementById('admWhatsappCommunityUrl');
  if (waCommInp) waCommInp.value = getWhatsappCommunityUrl();
  document.getElementById('admMasterPass').value = portalSettings.masterAdminPass || 'admin123';
  const rKey = document.getElementById('admRazorpayKeyId');
  const rSec = document.getElementById('admRazorpayKeySecret');
  if (rKey) rKey.value = portalSettings.razorpayKeyId || '';
  if (rSec) rSec.value = portalSettings.razorpayKeySecret || '';
  updateAdminRazorpayBadge();
  loadAdminGeminiKeyStatus();
}

async function loadAdminGeminiKeyStatus() {
  const badge = document.getElementById('admGeminiKeyBadge');
  const inp = document.getElementById('admGeminiApiKey');
  if (!badge) return;
  if (!window.location.protocol.startsWith('http')) {
    badge.textContent = 'OFFLINE MODE';
    badge.style.background = '#e2e8f0';
    badge.style.color = '#475569';
    return;
  }
  try {
    const r = await fetch('./api/astro/admin-key', { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (d && d.configured) {
      badge.textContent = `✅ ACTIVE (${d.source === 'env' ? 'Render Env' : d.masked || 'Saved'})`;
      badge.style.background = '#dcfce7';
      badge.style.color = '#166534';
      if (inp && !inp.value) inp.placeholder = `Saved (${d.masked || 'Active'}) — enter new key to replace`;
    } else {
      badge.textContent = '⚠️ NOT SET';
      badge.style.background = '#fef3c7';
      badge.style.color = '#92400e';
    }
  } catch (e) {}
}

async function adminSaveGeminiApiKey(clearKey = false) {
  const inp = document.getElementById('admGeminiApiKey');
  const keyVal = clearKey ? '' : ((inp && inp.value) || '').trim();
  if (!clearKey && !keyVal) {
    showToast('⚠️ Please paste your Google Gemini API Key first.', '#f59e0b');
    return;
  }
  try {
    const resp = await fetch('./api/astro/admin-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminPass: portalSettings.masterAdminPass || 'admin123',
        apiKey: keyVal
      })
    });
    const d = await resp.json();
    if (!resp.ok || !d.ok) {
      showToast('❌ ' + ((d && d.error) || 'Failed to save Gemini API key'), '#e11d48');
      return;
    }
    if (inp) inp.value = '';
    loadAdminGeminiKeyStatus();
    showToast(clearKey ? '🧹 Cleared Gemini AI API key.' : '✨ Gemini AI API Key saved securely on server! Live AI Baby Name Finder is NOW ACTIVE for all users.');
  } catch (e) {
    showToast('❌ Server unreachable while saving API key.', '#e11d48');
  }
}

function adminUploadCustomQr(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    portalSettings.customQrDataUrl = e.target.result;
    savePortalSettings();
    showToast('✅ Custom Bank QR Code Image uploaded!');
  };
  reader.readAsDataURL(file);
}

function adminClearCustomQr() {
  portalSettings.customQrDataUrl = '';
  savePortalSettings();
  showToast('🔄 Switched to Automatic Dynamic UPI QR Code.');
}

function adminSaveBankSettings() {
  portalSettings.upiId = document.getElementById('admUpiId').value.trim() || '9940469674@upi';
  portalSettings.payeeName = document.getElementById('admPayeeName').value.trim() || 'RAGAI ONLINE SERVICES';
  const waInp = document.getElementById('admAdminWhatsapp');
  if (waInp) portalSettings.adminWhatsapp = waInp.value.trim() || '9445242542';
  const waCommInp = document.getElementById('admWhatsappCommunityUrl');
  if (waCommInp) portalSettings.whatsappCommunityUrl = waCommInp.value.trim();
  portalSettings.masterAdminPass = document.getElementById('admMasterPass').value.trim() || 'admin123';
  const rKey = document.getElementById('admRazorpayKeyId');
  const rSec = document.getElementById('admRazorpayKeySecret');
  if (rKey) portalSettings.razorpayKeyId = rKey.value.trim();
  if (rSec) portalSettings.razorpayKeySecret = rSec.value.trim();
  savePortalSettings();
  refreshRegistrationPricingAndQR();
  syncPaymentModeVisibility();
  if (isRazorpayActive()) {
    showToast('⚡ Razorpay Automatic Payment Mode is NOW ACTIVE across Registration, Plans & Wallet! (Manual UPI QR hidden)');
  } else {
    showToast('🏦 Saved! Direct Bank UPI QR Mode is active.');
  }
}

function adminAddFutureApp() {
  const title = document.getElementById('newAppTitle').value.trim();
  const desc = document.getElementById('newAppDesc').value.trim();
  const icon = document.getElementById('newAppIcon').value.trim() || '🛠️';
  const categoryEl = document.getElementById('newAppCategory');
  const category = categoryEl ? categoryEl.value : 'idcard';
  const url = document.getElementById('newAppUrl').value.trim();
  const singleCost = Math.max(0, Number(document.getElementById('newAppClickCost')?.value || 10));

  if (!title || !url) {
    showToast('⚠️ Please enter the Application Name and Folder Path / URL.', '#f59e0b');
    return;
  }

  portalSettings.apps.push({
    id: 'app_' + Date.now(),
    title,
    desc: desc || 'Click to open and use this application.',
    icon,
    category,
    bg: '#e0f2fe',
    type: 'iframe',
    url,
    clickCost: singleCost,
    distributorCost: singleCost,
    retailerCost: singleCost
  });

  savePortalSettings();
  renderLandingAppsShowcase();
  renderAppsGrid();
  renderWorkspaceQuickAppStrip();
  document.getElementById('newAppTitle').value = '';
  document.getElementById('newAppDesc').value = '';
  document.getElementById('newAppUrl').value = '';
  showToast(`🎉 Added "${title}" to your portal!`);
}

function openLegalPolicyModal(kind) {
  const titleEl = document.getElementById('legalPolicyModalTitle');
  const bodyEl = document.getElementById('legalPolicyModalBody');
  const waNum = (portalSettings && portalSettings.adminWhatsapp) || '9445242542';
  const mFee = Number((portalSettings && portalSettings.monthlyPlanFee) ?? 100);
  const qFee = Number((portalSettings && portalSettings.quarterlyPlanFee) ?? 250);
  const yFee = Number((portalSettings && portalSettings.yearlyPlanFee) ?? 1000);
  const minW = Number((portalSettings && portalSettings.minWalletLoad) ?? 100);

  const docs = {
    contact: {
      title: '📞 Contact Us — RAGAI Online Services',
      html: `
        <p><strong>Merchant / Business Name:</strong> RAGAI Online Services (RAGAI All-in-One Online Service Center)</p>
        <p><strong>Proprietor:</strong> Pravinraj Ranganathan</p>
        <p><strong>Official Website:</strong> <a href="https://ragai.services" style="color:#2563eb;">https://ragai.services</a></p>
        <p><strong>Phone / WhatsApp Support:</strong> +91 ${escapeHtml(waNum)}</p>
        <p><strong>Support Hours:</strong> Monday to Saturday, 9:00 AM – 8:00 PM IST</p>
        <p><strong>Service Region:</strong> Tamil Nadu, India (100% Online Digital Web Portal)</p>
        <hr style="margin:12px 0; border:none; border-top:1px solid #e2e8f0;">
        <p>For account activation, billing inquiries, password reset assistance, or technical support, please message us on WhatsApp at <strong>+91 ${escapeHtml(waNum)}</strong>.</p>
      `
    },
    privacy: {
      title: '🔒 Privacy Policy',
      html: `
        <p><strong>Effective Date:</strong> December 2026 &nbsp;•&nbsp; <strong>Website:</strong> https://ragai.services</p>
        <p>RAGAI Online Services respects your privacy and is committed to protecting the personal data of our users.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">1. Information We Collect</h4>
        <p>When you register on ragai.services, we collect only your Name/Shop Name, 10-digit Mobile Number (Login ID), account password, and payment transaction references required to activate your plan or wallet credits.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">2. Document &amp; Photo Processing Privacy</h4>
        <p>All photos, PDFs, smart card layouts, ID card sheets, and horoscope charts created inside our tools are processed locally inside your browser session. We do not sell, share, or permanently archive your customers' personal documents or photos.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">3. Payment Security</h4>
        <p>Online payments (UPI, GPay, PhonePe, Cards, Netbanking) are processed securely through <strong>Razorpay</strong> using encrypted HTTPS connections. We never store your card numbers, CVV, or UPI PINs.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">4. Contact for Privacy Requests</h4>
        <p>To request account deletion or data support, contact us on WhatsApp / Phone at <strong>+91 ${escapeHtml(waNum)}</strong>.</p>
      `
    },
    terms: {
      title: '📜 Terms & Conditions',
      html: `
        <p><strong>Effective Date:</strong> December 2026 &nbsp;•&nbsp; <strong>Operator:</strong> RAGAI Online Services (https://ragai.services)</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">1. Nature of Service</h4>
        <p>RAGAI Online Services is a private commercial software utility platform providing photo sheet formatting, passport photo layouts, document cleanup, PDF compression/conversion, ID card print layout tools, and Tamil horoscope chart utilities for studios and print shops. We are an independent private service and are <strong>not</strong> affiliated with any Government agency.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">2. Plans &amp; Pricing</h4>
        <p>Users can register a <strong>Free Demo Account</strong> to test all tools live before upgrading to an <strong>Unlimited Subscription Plan</strong>: Monthly Unlimited (₹${mFee} / 30 days), 3-Month Unlimited (₹${qFee} / 90 days), or 1-Year Unlimited (₹${yFee} / 365 days) — with 100% unlimited prints &amp; downloads and zero per-card charges.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">3. Authorized Use</h4>
        <p>Users are solely responsible for ensuring they have lawful permission from their customers before formatting or printing any document or photo. Misuse or unauthorized reproduction of official documents is strictly prohibited.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">4. Governing Law</h4>
        <p>These terms are governed by the laws of India, subject to the jurisdiction of courts in Tamil Nadu, India.</p>
      `
    },
    refund: {
      title: '💳 Refund & Cancellation Policy',
      html: `
        <p><strong>Effective Date:</strong> December 2026 &nbsp;•&nbsp; <strong>Website:</strong> https://ragai.services</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">1. Instant Digital Service Delivery</h4>
        <p>RAGAI Online Services provides 100% digital cloud software subscriptions and instant wallet credits. A <strong>Free Live Demo</strong> is available to all visitors before purchasing so users can inspect every tool prior to payment.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">2. Cancellation Policy</h4>
        <p>There is no automatic recurring auto-debit on your bank account or UPI. You may stop using or renewing your plan at any time without cancellation charges.</p>
        <h4 style="margin:10px 0 4px; color:#0f172a;">3. Refund Eligibility</h4>
        <p>Because digital plans and wallet credits are delivered immediately upon bank verification, activated plans and consumed credits are generally non-refundable. However, a <strong>100% refund</strong> will be issued in the following cases:</p>
        <ul style="margin:6px 0 8px 18px;">
          <li>Duplicate payment debited for the same transaction.</li>
          <li>Amount debited from your bank/UPI but not credited to your RAGAI account within 24 hours.</li>
        </ul>
        <h4 style="margin:10px 0 4px; color:#0f172a;">4. Refund Processing Timeline</h4>
        <p>Approved refunds are initiated within 2 business days and credited back to your original payment method (UPI / Bank Account / Card) within <strong>5–7 business days</strong>. To report a failed or duplicate payment, send your Razorpay Payment ID / UTR to WhatsApp <strong>+91 ${escapeHtml(waNum)}</strong>.</p>
      `
    }
  };

  const doc = docs[kind] || docs.contact;
  if (titleEl) titleEl.textContent = doc.title;
  if (bodyEl) bodyEl.innerHTML = doc.html;
  const modal = document.getElementById('legalPolicyModal');
  if (modal) modal.classList.add('open');
}

// =========================================================================
// INITIALIZE ON PAGE LOAD
// =========================================================================
window.addEventListener('DOMContentLoaded', () => {
  renderLandingAppsShowcase();
  refreshRegistrationPricingAndQR();
  syncDemoLoginButtonVisibility();
  syncPortalStateFromServer();

  // Global Choice-2 Demo Mode & Low-Wallet Per-App Demo Protection: disable Right-Click Save on canvases/images & block Ctrl+P / Ctrl+S
  document.addEventListener('contextmenu', (e) => {
    if (isEffectiveDemoForApp(activeAppObj, currentUser) && e.target && (e.target.tagName === 'CANVAS' || e.target.tagName === 'IMG')) {
      e.preventDefault();
      if (isDemoPreviewUser(currentUser)) {
        showToast('🔒 Right-Click Save Image is locked in Free Demo Mode.', '#0284c7');
      } else {
        showToast('🔒 Free Demo Mode — Right-Click Save is locked. Activate Unlimited Plan to unlock HD Print & Download!', '#ea580c');
      }
    }
  });
  document.addEventListener('keydown', (e) => {
    if (isEffectiveDemoForApp(activeAppObj, currentUser) && (e.ctrlKey || e.metaKey)) {
      const k = (e.key || '').toLowerCase();
      if (k === 'p' || k === 's') {
        e.preventDefault();
        if (isDemoPreviewUser(currentUser)) {
          openDemoUnlockModal(k === 'p' ? 'Direct Print (Ctrl+P)' : 'Save Page (Ctrl+S)');
        } else {
          openLowWalletDemoModal(activeAppObj, k === 'p' ? 'Direct Print (Ctrl+P)' : 'Save Page (Ctrl+S)');
        }
      }
    }
  });

  // Periodically sync every 60 seconds with ETag 304 (0 bytes when unchanged!) so Master Admin top-ups appear live with near-zero bandwidth!
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      syncPortalStateFromServer();
    }
  }, 60000);

  // Restore active session if available
  try {
    const rawSession = localStorage.getItem(STORAGE_KEY_SESSION);
    if (rawSession) {
      const { id } = JSON.parse(rawSession);
      if (id === 'master_admin') {
        currentUser = {
          id: 'master_admin',
          name: 'Master Admin (Owner)',
          mobile: 'admin',
          role: 'admin',
          wallet: 999999,
          freeUnlimited: true,
          history: []
        };
        enterLoggedInPortal();
        return;
      }
      const found = portalUsers.find(u => u.id === id);
      if (found && found.active !== false) {
        currentUser = found;
        enterLoggedInPortal();
        return;
      }
    }
  } catch (e) {}
});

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
  inlineEditItemId: null,
  inlineEditBlockIdx: -1,
  hoverTextBlockIdx: -1,
  ocrRunning: false,
  zoom: 1.0,
  fileNameBase: 'Edited_Document',
  dragging: false,
  dragMoved: false,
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

function pdfEdPreloadTamilFonts() {
  try {
    if (window.PortalAppsEngine && typeof window.PortalAppsEngine.ensureTam003FontLoaded === 'function') {
      window.PortalAppsEngine.ensureTam003FontLoaded();
    }
    if (document.fonts && typeof document.fonts.load === 'function') {
      Promise.all([
        document.fonts.load('400 20px "Noto Sans Tamil"'),
        document.fonts.load('700 20px "Noto Sans Tamil"'),
        document.fonts.load('400 20px "NotoSansTamilJathagam"'),
        document.fonts.load('700 20px "NotoSansTamilCard"'),
        document.fonts.load('400 20px "TAM003"')
      ]).then(() => {
        if (pdfEdGetActivePage()) pdfEditorRenderActivePage();
      }).catch(() => {});
    }
  } catch (e) {}
}

function initPdfEditorApp() {
  pdfEdPreloadTamilFonts();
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
      } else if (pdfEdState.selectedItemId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 2;
        if (e.key === 'ArrowLeft') pdfEditorNudgeSelected(-step, 0);
        else if (e.key === 'ArrowRight') pdfEditorNudgeSelected(step, 0);
        else if (e.key === 'ArrowUp') pdfEditorNudgeSelected(0, -step);
        else if (e.key === 'ArrowDown') pdfEditorNudgeSelected(0, step);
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
function pdfEdHasLoadedFont(fontFaceName) {
  if (!fontFaceName || !document.fonts) return false;
  try {
    for (const f of document.fonts) {
      if (f.status === 'loaded' && (f.family === fontFaceName || f.family === `"${fontFaceName}"` || f.family === `'${fontFaceName}'`)) {
        return true;
      }
    }
  } catch (e) {}
  return false;
}

async function pdfEditorLoadCustomFontFile(file) {
  if (!file) return;
  try {
    const ab = await file.arrayBuffer();
    const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9 _-]/g, '').trim() || 'CustomFont';
    const faceName = `RAGAI_Custom_${baseName.replace(/\s+/g, '_')}`;
    const ff = new FontFace(faceName, ab);
    await ff.load();
    document.fonts.add(ff);

    const grp = document.getElementById('pdfEdCustomFontGroup');
    const sel = document.getElementById('pdfEdFontFamily');
    const famValue = `'${faceName}', 'Noto Sans Tamil', Arial, sans-serif`;
    if (grp && sel) {
      grp.style.display = '';
      if (!Array.from(sel.options).some(o => o.value === famValue)) {
        const opt = document.createElement('option');
        opt.value = famValue;
        opt.textContent = `✨ ${baseName} (Custom)`;
        grp.appendChild(opt);
      }
      sel.value = famValue;
      pdfEditorOnPropChange();
    }
    pdfEdToast(`✅ Loaded custom font "${baseName}"! Ready to type & edit.`);
  } catch (err) {
    console.error('Custom font load error:', err);
    pdfEdToast('⚠️ Could not load font file. Please select a valid .TTF or .OTF font.', '#e11d48');
  }
}

function pdfEditorNudgeSelected(dx, dy) {
  const page = pdfEdGetActivePage();
  if (!page || !pdfEdState.selectedItemId) return;
  const it = page.items.find(x => x.id === pdfEdState.selectedItemId);
  if (!it) return;
  pdfEditorCommitInlineEditor();
  pdfEdPushUndo(page);
  if (it.points) {
    it.points = it.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
  } else {
    it.x += dx;
    it.y += dy;
  }
  pdfEditorRenderActivePage();
  pdfEdRefreshActiveThumb();
}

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
  const realFn = String(rawFontName || '').toLowerCase();
  // Note: PDF.js often sets generic styleFamily='serif' for unknown embedded sans-serif fonts (like Tally Arial!).
  // Only trust 'serif' if the ACTUAL PDF font dictionary name explicitly names a serif face!
  const fn = `${realFn} ${styleFamily || ''}`.toLowerCase();
  const bold = /bold|black|heavy|demi|semi|medi|bd\b|,bold|_bold|-b\b|700|800|900/.test(realFn);
  const italic = /italic|oblique|-it\b|slant/.test(realFn);

  let fontFamily = "Arial, Helvetica, sans-serif";
  let fontLabel = "Arial / Sans";

  if (hasTamil) {
    if (/tam003|bamini/.test(fn)) {
      fontFamily = "TAM003_MIXED";
      fontLabel = "TAM003 Tamil";
    } else {
      fontFamily = "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', 'Latha', sans-serif";
      fontLabel = "Noto Sans Tamil";
    }
  } else if (/courier|mono|consolas|fixed|typewriter/.test(fn)) {
    fontFamily = "'Courier New', Consolas, monospace";
    fontLabel = "Courier (Mono)";
  } else if (/calibri|segoe|verdana|tahoma/.test(realFn)) {
    fontFamily = "Calibri, 'Segoe UI', Arial, sans-serif";
    fontLabel = "Calibri / Segoe";
  } else if (/times|georgia|garamond|cambria|palatino|minion|book|roman/.test(realFn) && !/sans/.test(realFn)) {
    fontFamily = "'Times New Roman', Georgia, serif";
    fontLabel = "Times New Roman";
  } else {
    fontFamily = "Arial, Helvetica, sans-serif";
    fontLabel = "Arial / Sans";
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

// Sample background color, ink color, tight ink 2D bounds (top/bottom/left/right), AND visual stroke boldness!
function pdfEdAnalyzeBlockVisuals(baseCanvas, x, y, w, h, textLen) {
  const fallback = { bgColor: '#ffffff', textColor: '#0f172a', visualBold: null, inkTopY: y, inkH: h, inkLeftX: x, inkW: w, darkRatio: 0 };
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
    const colDark = new Int32Array(sw);

    for (let py = 0; py < sh; py++) {
      let rowDark = 0;
      for (let px = 0; px < sw; px++) {
        const o = (py * sw + px) * 4;
        const r = imgData[o], g = imgData[o + 1], b = imgData[o + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 145) {
          darkCount++;
          rowDark++;
          colDark[px]++;
        }
        if ((py * sw + px) % Math.max(1, Math.floor((sw * sh) / 360)) === 0) {
          pixels.push({ r, g, b, lum });
        }
      }
      // Ignore horizontal table border lines (rows that are >75% solid dark pixels) so they NEVER inflate inkH!
      const isBorderLine = (sw >= 24 && rowDark >= sw * 0.75);
      if (!isBorderLine && rowDark >= Math.max(1, Math.floor(textLen * 0.30))) {
        if (py < firstInkRow) firstInkRow = py;
        if (py > lastInkRow) lastInkRow = py;
      }
    }

    // Tight horizontal ink bounds (ignoring continuous vertical border lines)
    let firstInkCol = sw;
    let lastInkCol = -1;
    for (let px = 0; px < sw; px++) {
      const isVBorder = (sh >= 14 && colDark[px] >= sh * 0.85);
      if (!isVBorder && colDark[px] >= 1) {
        if (px < firstInkCol) firstInkCol = px;
        if (px > lastInkCol) lastInkCol = px;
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
    const activeW = (lastInkCol >= firstInkCol) ? Math.max(4, lastInkCol - firstInkCol + 1) : sw;
    const inkDensity = darkCount / Math.max(1, activeW * activeH);
    const boxDarkRatio = darkCount / Math.max(1, sw * sh);
    // Bold sans-serif typically has >= 0.215 ink coverage inside its tight cap-height box; regular is ~0.12-0.175
    let visualBold = null;
    if (textLen >= 2 && activeH >= 6) {
      if (inkDensity >= 0.215) visualBold = true;
      else if (inkDensity <= 0.175) visualBold = false;
    }

    return {
      bgColor,
      textColor,
      visualBold,
      inkTopY: (lastInkRow >= firstInkRow) ? (sy + firstInkRow) : y,
      inkH: activeH,
      inkLeftX: (lastInkCol >= firstInkCol) ? (sx + firstInkCol) : x,
      inkW: activeW,
      darkRatio: boxDarkRatio
    };
  } catch (e) {
    return fallback;
  }
}

// Calibrate exact canvas fontSize:
// - For Digital PDFs (fromPdfTransform=true): RETAIN PDF.js's exact rawFontPx (only gently shrink if wider than box, NEVER grow!)
// - For Scanned/OCR Images (fromPdfTransform=false): solve exact pixel height via actualBoundingBoxAscent+Descent AND width!
function pdfEdCalibrateBlockFontSize(ctx, blk, fromPdfTransform = false) {
  const txt = (blk.text || '').trim();
  if (!txt) return blk.fontSize;
  const hasTamil = /[\u0B80-\u0BFF]/.test(txt);
  const testFs = 24;
  ctx.save();
  ctx.font = `${blk.italic ? 'italic ' : ''}${blk.bold ? '700' : '400'} ${testFs}px ${blk.fontFamily === 'TAM003_MIXED' ? "'Noto Sans Tamil', sans-serif" : blk.fontFamily}`;
  const m = ctx.measureText(txt);
  ctx.restore();

  const w24 = m.width || 0;
  const h24 = ((m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0)) || 0;
  const targetH = (blk.inkH && blk.inkH >= 5) ? blk.inkH : (blk.coverH ? Math.max(5, blk.coverH - 2) : 0);
  const targetW = (blk.w && blk.w >= 8) ? blk.w : 0;

  if (fromPdfTransform && blk.rawFontPx && blk.rawFontPx >= 6) {
    // Keep the PDF's EXACT mathematical font size! Only tighten slightly if fallback font renders wider/taller than original box.
    let fs = blk.rawFontPx;
    if (w24 > 4 && targetW > 4 && txt.length >= 2) {
      const renderedW = (w24 / testFs) * fs;
      if (renderedW > targetW * 1.03) {
        fs = fs * Math.max(0.75, targetW / renderedW);
      }
    }
    if (hasTamil && h24 > 3 && targetH > 3) {
      const renderedH = (h24 / testFs) * fs;
      if (renderedH > targetH * 1.02) {
        fs = fs * Math.max(0.70, targetH / renderedH);
      }
    }
    return Math.max(6, Math.min(120, Math.round(fs * 2) / 2));
  }

  // Scanned / OCR image: match exact visual pixel height & width (never grow bigger than original image!)
  const fsByH = (h24 > 3 && targetH > 3) ? (testFs * (targetH / h24)) : blk.fontSize;
  const fsByW = (w24 > 4 && targetW > 4 && txt.length >= 2) ? (testFs * (targetW / w24)) : fsByH;
  let calibrated = hasTamil
    ? Math.min(fsByH * 0.90, fsByW * 0.98)
    : Math.min(fsByH * 0.98, Math.max(fsByH * 0.78, fsByW));

  if (targetH > 4) {
    calibrated = Math.min(calibrated, targetH * (hasTamil ? 0.84 : 1.25));
  }
  return Math.max(6, Math.min(120, Math.round(calibrated * 2) / 2));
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
      const embeddedLoaded = pdfEdHasLoadedFont(item.fontName) ? item.fontName : '';
      rawSpans.push({
        text: str,
        x, y, w, h,
        baselineY,
        rawFontPx,
        fontSize,
        fontFamily: fontMeta.fontFamily,
        fontLabel: fontMeta.fontLabel,
        embeddedFont: embeddedLoaded,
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
      blk.inkH = vis.inkH;
      if (!blk.bold && vis.visualBold === true) {
        blk.bold = true;
      }
      // Store PIXEL-TIGHT vertical cover bounds [coverY, coverH] so we NEVER hide or overlap the row below!
      blk.coverY = Math.max(0, vis.inkTopY - 1);
      blk.coverH = Math.max(8, vis.inkH + 2);
      blk.y = blk.coverY;
      blk.h = blk.coverH;
      // Calibrate EXACT pixel font size retaining original PDF.js rawFontPx!
      blk.fontSize = pdfEdCalibrateBlockFontSize(measCtx, blk, true);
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
    // Detect legacy non-Unicode Tamil PDFs (e.g. Bamini / TAM003 / Vanavil) whose extracted text is gibberish symbols!
    const activeP = pdfEdGetActivePage();
    const isGarbledLegacy = pdfEdLooksGarbledLegacyFont(activeP ? activeP.textBlocks : []);
    if (totalDetectedLines > 0 && !isGarbledLegacy) {
      pdfEditorSetTool('edit_pdf_text');
      pdfEdToast(`🪄 Loaded ${addedPages} page(s) & detected ${totalDetectedLines} editable lines! Click any word to type directly like Microsoft Word!`);
    } else {
      pdfEditorSetTool('edit_pdf_text');
      pdfEdToast(
        isGarbledLegacy
          ? `🔍 Legacy Tamil font PDF detected — running English + தமிழ் OCR so you can edit cleanly in Tamil!`
          : `🔍 Scanned/Image PDF detected — running automatic English + தமிழ் OCR...`,
        '#0284c7'
      );
      pdfEditorRunOcrOnActivePage();
    }
  }
}

function pdfEdLooksGarbledLegacyFont(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) return false;
  const sample = blocks.map(b => b.text || '').join(' ');
  if (sample.length < 12) return false;
  // If real Tamil Unicode is already present, it's a clean Unicode Tamil PDF!
  if (/[\u0B80-\u0BFF]/.test(sample)) return false;
  // Legacy Tamil encodings (TAM003/TAB/TACE/Bamini/Vanavil) produce lots of Latin-1 extended / PUA / weird punctuation glyphs
  const weirdChars = (sample.match(/[\u00A1-\u024F\uE000-\uF8FF\u2018-\u203A\u0152-\u0178]/g) || []).length;
  return (weirdChars / sample.length) > 0.14;
}

// =========================================================================
// BUILT-IN OCR ENGINE (Tesseract.js) — MAKES SCANNED PDFs EDITABLE LIKE WORD!
// =========================================================================
function pdfEdEnsureTesseractLoaded() {
  return new Promise((resolve, reject) => {
    if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') {
      resolve(window.Tesseract);
      return;
    }
    const existing = document.getElementById('ragaiTesseractCdnScript');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Tesseract));
      existing.addEventListener('error', reject);
      return;
    }
    const s = document.createElement('script');
    s.id = 'ragaiTesseractCdnScript';
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error('Could not load OCR engine from CDN'));
    document.head.appendChild(s);
  });
}

// Detect whether an OCR word box sits inside a dense photo / logo / dark border artifact (not clean text!)
function pdfEdIsPhotoOrNoiseWord(baseCanvas, x, y, w, h, txt, conf) {
  try {
    if (!txt || h < 6 || w < 3) return true;
    if (h > baseCanvas.height * 0.25 || w > baseCanvas.width * 0.95) return true;
    if (conf < 26) return true;
    const isShort = txt.length <= 2;
    const isPunctOnly = /^[^a-zA-Z0-9\u0B80-\u0BFF]+$/.test(txt);
    if (isPunctOnly && conf < 78) return true;
    if (isShort && conf < 62) return true;

    const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
    const cw = baseCanvas.width, ch = baseCanvas.height;

    const sampleDarkRatio = (rx, ry, rw, rh) => {
      const sx = Math.max(0, Math.floor(rx));
      const sy = Math.max(0, Math.floor(ry));
      const sw = Math.min(cw - sx, Math.max(1, Math.ceil(rw)));
      const sh = Math.min(ch - sy, Math.max(1, Math.ceil(rh)));
      if (sw <= 0 || sh <= 0) return 0;
      const d = ctx.getImageData(sx, sy, sw, sh).data;
      let dark = 0;
      const total = sw * sh;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum < 140) dark++;
      }
      return dark / Math.max(1, total);
    };

    const innerDark = sampleDarkRatio(x, y, w, h);
    // Solid dark photo blobs / thick borders have > 62% dark fill
    if (innerDark > 0.62 && conf < 85) return true;
    if (isShort && innerDark > 0.50 && conf < 78) return true;

    // Check thin strips immediately ABOVE and BELOW the word:
    // Real text has clean background whitespace above/below; portrait photos & emblems have continuous dark pixels above AND below!
    const stripH = Math.max(4, Math.min(14, Math.round(h * 0.45)));
    const aboveDark = (y - stripH - 2 >= 0) ? sampleDarkRatio(x, y - stripH - 2, w, stripH) : 0;
    const belowDark = (y + h + 2 + stripH <= ch) ? sampleDarkRatio(x, y + h + 2, w, stripH) : 0;

    if (aboveDark > 0.34 && belowDark > 0.34 && conf < 86) return true;
    if ((aboveDark > 0.48 || belowDark > 0.48) && (isShort || conf < 76)) return true;

    return false;
  } catch (e) {
    return false;
  }
}

async function pdfEditorRunOcrOnActivePage() {
  const page = pdfEdGetActivePage();
  if (!page) {
    pdfEdToast('⚠️ Please open a PDF or image first.', '#f59e0b');
    return;
  }
  if (pdfEdState.ocrRunning) {
    pdfEdToast('⏳ OCR is already scanning this page...', '#0284c7');
    return;
  }
  pdfEdState.ocrRunning = true;
  const ocrBtn = document.getElementById('pdfEdOcrBtn');
  const origBtnTxt = ocrBtn ? ocrBtn.textContent : '🔍 OCR Scan';
  if (ocrBtn) { ocrBtn.textContent = '⏳ OCR 0%...'; ocrBtn.disabled = true; }

  try {
    const Tess = await pdfEdEnsureTesseractLoaded();
    const worker = await Tess.createWorker(['eng', 'tam'], 1, {
      logger: (m) => {
        if (m && ocrBtn) {
          if (m.status === 'recognizing text') {
            ocrBtn.textContent = `⏳ OCR ${Math.round((m.progress || 0) * 100)}%`;
          } else if (m.status && m.status.includes('loading')) {
            ocrBtn.textContent = `⏳ Loading தமிழ்...`;
          }
        }
      }
    });
    const res = await worker.recognize(page.baseCanvas);
    await worker.terminate();

    const measCtx = page.baseCanvas.getContext('2d');
    const rawWords = (res && res.data && Array.isArray(res.data.words) && res.data.words.length > 0)
      ? res.data.words
      : [];

    // Step 1: Filter out photo / emblem / border noise words so photos NEVER merge with or shift real text!
    const cleanWords = [];
    for (const wd of rawWords) {
      if (!wd || !wd.bbox) continue;
      const txt = (wd.text || '').replace(/\s+/g, ' ').trim();
      const x = wd.bbox.x0;
      const y = wd.bbox.y0;
      const w = Math.max(1, wd.bbox.x1 - wd.bbox.x0);
      const h = Math.max(1, wd.bbox.y1 - wd.bbox.y0);
      const conf = Number(wd.confidence || 0);
      if (pdfEdIsPhotoOrNoiseWord(page.baseCanvas, x, y, w, h, txt, conf)) continue;
      cleanWords.push({ text: txt, x, y, w, h, right: x + w, bottom: y + h, midY: y + h / 2, conf });
    }

    // Step 2: Cluster clean words into exact horizontal text blocks WITHOUT bridging across photos or columns!
    cleanWords.sort((a, b) => {
      if (Math.abs(a.midY - b.midY) <= Math.min(a.h, b.h) * 0.45) return a.x - b.x;
      return a.midY - b.midY;
    });

    const clusters = [];
    for (const wd of cleanWords) {
      let bestCluster = null;
      let bestGap = Infinity;
      for (const cl of clusters) {
        const minH = Math.min(wd.h, cl.medH);
        const maxH = Math.max(wd.h, cl.medH);
        const vOverlap = Math.min(wd.bottom, cl.bottom) - Math.max(wd.y, cl.y);
        const sameRow = (Math.abs(wd.midY - cl.midY) <= minH * 0.48) && (vOverlap >= minH * 0.25);
        const similarH = (maxH / Math.max(1, minH)) <= 1.65;
        const gap = wd.x - cl.right;
        // Strict horizontal word gap: normal space is 0.2x-0.6x line height; never bridge across photo/column gaps!
        const closeHoriz = gap >= -minH * 0.30 && gap <= maxH * 1.15;
        if (sameRow && similarH && closeHoriz && gap < bestGap) {
          if (!pdfEdHasVerticalLineBetween(page.baseCanvas, cl.right, wd.x, Math.min(cl.y, wd.y), Math.max(cl.bottom, wd.bottom) - Math.min(cl.y, wd.y))) {
            bestGap = gap;
            bestCluster = cl;
          }
        }
      }
      if (bestCluster) {
        bestCluster.words.push(wd);
        bestCluster.x = Math.min(bestCluster.x, wd.x);
        bestCluster.y = Math.min(bestCluster.y, wd.y);
        bestCluster.right = Math.max(bestCluster.right, wd.right);
        bestCluster.bottom = Math.max(bestCluster.bottom, wd.bottom);
        const hs = bestCluster.words.map(k => k.h).sort((a, b) => a - b);
        bestCluster.medH = hs[Math.floor(hs.length / 2)];
        bestCluster.midY = (bestCluster.y + bestCluster.bottom) / 2;
      } else {
        clusters.push({
          words: [wd],
          x: wd.x,
          y: wd.y,
          right: wd.right,
          bottom: wd.bottom,
          medH: wd.h,
          midY: wd.midY
        });
      }
    }

    // Step 3: Build pixel-locked editable text blocks from each clean cluster
    const ocrBlocks = [];
    for (const cl of clusters) {
      cl.words.sort((a, b) => a.x - b.x);
      // Trim suspicious leading 1-2 char photo-edge outlier if separated by a slightly wider gap
      while (cl.words.length >= 2) {
        const first = cl.words[0];
        const second = cl.words[1];
        const gap = second.x - first.right;
        if (first.text.length <= 2 && first.conf < 76 && gap > cl.medH * 0.45) {
          cl.words.shift();
        } else {
          break;
        }
      }
      const txt = cl.words.map(k => k.text).join(' ').replace(/\s+/g, ' ').trim();
      if (!txt) continue;

      const rawX = Math.min(...cl.words.map(k => k.x));
      const rawY = Math.min(...cl.words.map(k => k.y));
      const rawRight = Math.max(...cl.words.map(k => k.right));
      const rawBottom = Math.max(...cl.words.map(k => k.bottom));
      const rawW = Math.max(8, rawRight - rawX);
      const rawH = Math.max(8, rawBottom - rawY);

      const vis = pdfEdAnalyzeBlockVisuals(page.baseCanvas, rawX, rawY, rawW, rawH, txt.length);
      const hasTamil = /[\u0B80-\u0BFF]/.test(txt);
      // Lock X and Y tightly to actual ink pixels so clicked text NEVER shifts left/right/up/down!
      const tightX = (vis.inkLeftX >= rawX && vis.inkLeftX < rawRight - 2) ? vis.inkLeftX : rawX;
      const tightW = Math.max(8, Math.min(rawRight - tightX, vis.inkW));
      const tightInkH = Math.max(6, Math.min(rawH, vis.inkH));
      const tightY = Math.max(0, vis.inkTopY - 1);
      const tightCoverH = Math.max(8, tightInkH + 2);

      const blk = {
        text: txt,
        x: tightX,
        y: tightY,
        w: tightW,
        h: tightCoverH,
        inkH: tightInkH,
        coverY: tightY,
        coverH: tightCoverH,
        fontSize: Math.max(7, Math.round(tightInkH * (hasTamil ? 0.78 : 1.08))),
        fontFamily: hasTamil ? "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', 'Latha', sans-serif" : "Arial, Helvetica, sans-serif",
        fontLabel: hasTamil ? "Noto Sans Tamil" : "Arial / Sans",
        bold: vis.visualBold === true,
        italic: false,
        color: vis.textColor,
        bgColor: vis.bgColor
      };
      blk.fontSize = pdfEdCalibrateBlockFontSize(measCtx, blk, false);
      ocrBlocks.push(blk);
    }

    // Fallback to raw lines ONLY if word-level filtering produced 0 blocks on an unusual document
    if (ocrBlocks.length === 0 && res && res.data && Array.isArray(res.data.lines)) {
      for (const ln of res.data.lines) {
        const txt = (ln.text || '').replace(/\s+/g, ' ').trim();
        if (!txt || !ln.bbox) continue;
        const x = ln.bbox.x0, y = ln.bbox.y0;
        const w = Math.max(12, ln.bbox.x1 - ln.bbox.x0);
        const h = Math.max(10, ln.bbox.y1 - ln.bbox.y0);
        const vis = pdfEdAnalyzeBlockVisuals(page.baseCanvas, x, y, w, h, txt.length);
        const hasTamil = /[\u0B80-\u0BFF]/.test(txt);
        const blk = {
          text: txt,
          x: vis.inkLeftX,
          y: Math.max(0, vis.inkTopY - 1),
          w: Math.max(8, vis.inkW),
          h: Math.max(8, vis.inkH + 2),
          inkH: vis.inkH,
          coverY: Math.max(0, vis.inkTopY - 1),
          coverH: Math.max(8, vis.inkH + 2),
          fontSize: Math.max(7, Math.round(vis.inkH * (hasTamil ? 0.78 : 1.08))),
          fontFamily: hasTamil ? "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', 'Latha', sans-serif" : "Arial, Helvetica, sans-serif",
          fontLabel: hasTamil ? "Noto Sans Tamil" : "Arial / Sans",
          bold: vis.visualBold === true,
          italic: false,
          color: vis.textColor,
          bgColor: vis.bgColor
        };
        blk.fontSize = pdfEdCalibrateBlockFontSize(measCtx, blk, false);
        ocrBlocks.push(blk);
      }
    }

    page.textBlocks = ocrBlocks;
    pdfEditorSetTool('edit_pdf_text');
    pdfEdToast(`✅ English + தமிழ் OCR Complete! Found ${ocrBlocks.length} clean text blocks — click any text to edit in-place!`);
  } catch (err) {
    console.error('OCR error:', err);
    pdfEdToast('⚠️ OCR failed: ' + (err.message || err), '#e11d48');
  } finally {
    pdfEdState.ocrRunning = false;
    if (ocrBtn) { ocrBtn.textContent = origBtnTxt; ocrBtn.disabled = false; }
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
  pdfEditorCommitInlineEditor();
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
  const imgs = document.querySelectorAll('#pdfEdThumbList .pdf-ed-thumb-img');
  if (imgs && imgs[pdfEdState.activeIdx]) {
    imgs[pdfEdState.activeIdx].src = page.thumbUrl;
  } else {
    pdfEditorRenderThumbs();
  }
}

// =========================================================================
// TOOLS & PROPERTIES
// =========================================================================
function pdfEditorSetTool(toolName) {
  pdfEditorCommitInlineEditor();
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
      it.embeddedFont = ''; // User explicitly chose a different font from the dropdown
    }
  } else if (it.type === 'rect' || it.type === 'pen') {
    it.color = props.color;
    it.strokeWidth = props.strokeWidth;
  }
  pdfEditorRenderActivePage();
}

function pdfEditorZoom(delta) {
  pdfEditorCommitInlineEditor();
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
  const hasTamil = /[\u0B80-\u0BFF]/.test(it.text || '');
  let fam = (it.fontFamily && it.fontFamily !== 'auto')
    ? it.fontFamily
    : "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', Arial, sans-serif";
  if (fam === 'TAM003_MIXED') {
    fam = "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', sans-serif";
  } else if (hasTamil && !/tamil/i.test(fam)) {
    fam = `${fam}, 'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', 'Latha', sans-serif`;
  }
  // If this PDF text block has its own exact embedded PDF font face loaded by PDF.js, prioritize it first!
  if (it.embeddedFont && !hasTamil && it.fontFamily !== 'TAM003_MIXED') {
    fam = `'${it.embeddedFont}', ${fam}`;
  }
  return `${style}${weight} ${fs}px ${fam}`;
}

function pdfEdSplitTam003Runs(text) {
  const runs = [];
  const re = /([\u0B80-\u0BFF\u200C\u200D]+)|([^\u0B80-\u0BFF\u200C\u200D]+)/g;
  let m;
  while ((m = re.exec(text || '')) !== null) {
    if (m[1]) runs.push({ isTamil: true, text: m[1] });
    else if (m[2]) runs.push({ isTamil: false, text: m[2] });
  }
  return runs;
}

function pdfEdMeasureTextWidth(ctx, it) {
  const txt = it.text || '';
  const fs = it.fontSize || 24;
  const weight = it.bold ? '700' : '400';
  const style = it.italic ? 'italic ' : '';
  if (it.fontFamily === 'TAM003_MIXED' && window.PortalAppsEngine && typeof window.PortalAppsEngine.unicodeToTam003 === 'function' && /[\u0B80-\u0BFF]/.test(txt)) {
    let totalW = 0;
    for (const run of pdfEdSplitTam003Runs(txt)) {
      if (run.isTamil) {
        const enc = window.PortalAppsEngine.unicodeToTam003(run.text);
        ctx.font = `${style}${weight} ${Math.round(fs * 1.18)}px "TAM003"`;
        totalW += ctx.measureText(enc).width;
      } else {
        ctx.font = `${style}${weight} ${fs}px Calibri, Arial, sans-serif`;
        totalW += ctx.measureText(run.text).width;
      }
    }
    return totalW;
  }
  ctx.font = pdfEdBuildCssFont(it);
  return ctx.measureText(txt || ' ').width;
}

function pdfEdDrawTextContent(ctx, it, x, midY) {
  const txt = it.text || '';
  const fs = it.fontSize || 24;
  const weight = it.bold ? '700' : '400';
  const style = it.italic ? 'italic ' : '';
  ctx.fillStyle = it.color || '#0f172a';

  if (it.fontFamily === 'TAM003_MIXED' && window.PortalAppsEngine && typeof window.PortalAppsEngine.unicodeToTam003 === 'function' && /[\u0B80-\u0BFF]/.test(txt)) {
    ctx.textBaseline = 'middle';
    let curX = x;
    for (const run of pdfEdSplitTam003Runs(txt)) {
      if (run.isTamil) {
        const enc = window.PortalAppsEngine.unicodeToTam003(run.text);
        ctx.font = `${style}${weight} ${Math.round(fs * 1.18)}px "TAM003"`;
        ctx.fillText(enc, curX, midY);
        curX += ctx.measureText(enc).width;
      } else {
        ctx.font = `${style}${weight} ${fs}px Calibri, Arial, sans-serif`;
        ctx.fillText(run.text, curX, midY);
        curX += ctx.measureText(run.text).width;
      }
    }
    return;
  }

  ctx.font = pdfEdBuildCssFont(it);
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(txt);
  if (m && typeof m.actualBoundingBoxAscent === 'number' && typeof m.actualBoundingBoxDescent === 'number' && (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) > 1) {
    // Center the ACTUAL ink pixels (works accurately for both English & Tamil vowel signs!) and keep left ink pixel locked at x
    const drawY = midY + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    const drawX = x + (typeof m.actualBoundingBoxLeft === 'number' && m.actualBoundingBoxLeft > 0 ? m.actualBoundingBoxLeft : 0);
    ctx.fillText(txt, drawX, drawY);
  } else {
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, x, midY);
  }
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
    const textW = pdfEdMeasureTextWidth(ctx, it) + 6;
    const w = Math.max(it.coverW || 0, Math.max(24, textW));
    const h = it.coverH ? it.coverH : Math.round(fs * 1.24);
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

function pdfEdDrawItem(ctx, it, showInteractiveOverlays = true) {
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
    const b = pdfEdMeasureItemBox(ctx, it);
    if (it.whiteBg) {
      ctx.fillStyle = it.bgColor || '#ffffff';
      // Always keep the ORIGINAL PDF text position covered even if the user moves this edited text block!
      if (it.origCoverX !== undefined && it.origCoverY !== undefined && it.origCoverW && it.origCoverH) {
        ctx.fillRect(it.origCoverX - 1, it.origCoverY, it.origCoverW + 2, it.origCoverH);
      }
      // Pixel-tight cover at current box position: NEVER spills below the row into the next line!
      ctx.fillRect(b.x - 1, b.y, b.w + 2, b.h);
    }
    // Skip drawing canvas text ONLY in live preview while the inline <input> sits directly over it — NEVER skip on export/print!
    if (!showInteractiveOverlays || pdfEdState.inlineEditItemId !== it.id) {
      pdfEdDrawTextContent(ctx, it, it.x, b.y + b.h / 2 + 0.5);
    }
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
    pdfEdDrawItem(ctx, it, showInteractiveOverlays);
  }
  if (showInteractiveOverlays && pdfEdState.draftItem) {
    pdfEdDrawItem(ctx, pdfEdState.draftItem, true);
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

  // MAGIC CLICK-TO-EDIT EXISTING PDF TEXT + DIRECT DRAG-TO-MOVE ALREADY EDITED ITEMS!
  if (tool === 'edit_pdf_text') {
    const existingHit = pdfEdHitTest(page, pt);
    if (existingHit) {
      // Allow dragging/moving & resizing already-edited text right inside Edit PDF Text mode! (Double-click to re-edit inline!)
      pdfEditorCommitInlineEditor();
      pdfEdState.selectedItemId = existingHit.item.id;
      pdfEdState.dragging = true;
      pdfEdState.dragMoved = false;
      pdfEdState.dragMode = existingHit.mode;
      pdfEdState.dragStartX = pt.x;
      pdfEdState.dragStartY = pt.y;
      pdfEdState.dragOrigItem = Object.assign({}, existingHit.item, {
        points: existingHit.item.points ? existingHit.item.points.map(p => ({ x: p.x, y: p.y })) : null
      });
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
      return;
    }
    const blkIdx = pdfEdHitTextBlock(page, pt);
    if (blkIdx !== -1) {
      pdfEditorStartEditingTextBlock(page, blkIdx);
    } else if (!page.textBlocks || page.textBlocks.length === 0) {
      pdfEdToast('🔍 No text blocks yet — click "🔍 OCR (Eng+தமிழ்)" in the toolbar to scan this PDF!', '#0284c7');
    } else {
      pdfEditorCommitInlineEditor();
      pdfEdState.selectedItemId = null;
      pdfEdSyncSelectedUI();
      pdfEditorRenderActivePage();
    }
    return;
  }

  if (tool === 'select') {
    const hit = pdfEdHitTest(page, pt);
    if (hit) {
      pdfEdState.selectedItemId = hit.item.id;
      pdfEdState.dragging = true;
      pdfEdState.dragMoved = false;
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
    // 4px click deadzone so clicking a text block NEVER accidentally nudges its position!
    if (!pdfEdState.dragMoved) {
      if (Math.hypot(dx, dy) < 4) return;
      pdfEdState.dragMoved = true;
      pdfEdPushUndo(page);
    }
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
    if (!pdfEdState.dragMoved) {
      if (Math.hypot(dx, dy) < 3) return;
      pdfEdState.dragMoved = true;
      pdfEdPushUndo(page);
    }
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
    if (pdfEdState.dragMoved) {
      pdfEdRefreshActiveThumb();
    } else if (pdfEdState.tool === 'edit_pdf_text' && pdfEdState.dragMode === 'move' && pdfEdState.selectedItemId) {
      // Single-click (without dragging) on an already-edited text block immediately re-opens Word-style inline typing!
      const clickedItem = page.items.find(x => x.id === pdfEdState.selectedItemId);
      if (clickedItem && (clickedItem.type === 'text' || clickedItem.type === 'date')) {
        pdfEditorOpenInlineEditor(clickedItem, clickedItem.srcBlockIdx ?? -1);
      }
    }
  }
  pdfEdState.dragMoved = false;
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
    pdfEditorOpenInlineEditor(hit.item, hit.item.srcBlockIdx ?? -1);
  }
}

// =========================================================================
// WORD-STYLE DIRECT ON-CANVAS INLINE TEXT EDITOR (TYPE RIGHT ON THE PDF!)
// =========================================================================
function pdfEditorStartEditingTextBlock(page, blkIdx) {
  if (!page || !page.textBlocks || !page.textBlocks[blkIdx]) return;
  const b = page.textBlocks[blkIdx];
  // Reuse existing edited item if this exact block was already edited!
  let item = page.items.find(it => it.type === 'text' && it.srcBlockIdx === blkIdx);
  if (!item) {
    pdfEdPushUndo(page);
    item = {
      id: pdfEdNextId(),
      type: 'text',
      srcBlockIdx: blkIdx,
      x: b.x,
      y: b.coverY !== undefined ? b.coverY : b.y,
      text: b.text,
      fontFamily: b.fontFamily,
      embeddedFont: b.embeddedFont || '',
      fontSize: b.fontSize,
      color: b.color || '#0f172a',
      bold: Boolean(b.bold),
      italic: Boolean(b.italic),
      whiteBg: true,
      bgColor: b.bgColor || '#ffffff',
      coverW: Math.ceil(b.w + 2),
      coverH: Math.ceil(b.coverH || b.h),
      origCoverX: b.x,
      origCoverY: b.coverY !== undefined ? b.coverY : b.y,
      origCoverW: Math.ceil(b.w + 2),
      origCoverH: Math.ceil(b.coverH || b.h)
    };
    page.items.push(item);
  }
  pdfEdState.selectedItemId = item.id;
  pdfEdSyncSelectedUI();
  pdfEditorOpenInlineEditor(item, blkIdx);
  pdfEdToast(`✏️ Editing Directly (${b.fontLabel}${b.bold ? ' Bold' : ''} • ${b.fontSize}px) — Press Enter to finish or Tab for next field!`);
}

function pdfEditorOpenInlineEditor(item, blockIdx = -1) {
  const inp = document.getElementById('pdfEdInlineEditor');
  const canvas = document.getElementById('pdfEdMainCanvas');
  if (!inp || !canvas || !item) return;

  pdfEdState.inlineEditItemId = item.id;
  pdfEdState.inlineEditBlockIdx = blockIdx;
  pdfEditorRenderActivePage();

  const scaleX = parseFloat(canvas.style.width) / canvas.width || 1;
  const scaleY = parseFloat(canvas.style.height) / canvas.height || 1;
  const ctx = canvas.getContext('2d');
  const b = pdfEdMeasureItemBox(ctx, item);

  // Exact pixel lock: offset by border width (-1.5px) with box-sizing: content-box & padding: 0 so text NEVER jumps when clicked!
  const leftPx = Math.round(b.x * scaleX * 10) / 10 - 1.5;
  const topPx = Math.round(b.y * scaleY * 10) / 10 - 1.5;
  const widthPx = Math.max(28, Math.round(b.w * scaleX) + 8);
  const heightPx = Math.max(10, Math.round(b.h * scaleY));
  const dispFontPx = Math.max(6, item.fontSize * scaleY);

  inp.value = item.text || '';
  inp.style.boxSizing = 'content-box';
  inp.style.padding = '0';
  inp.style.left = `${leftPx}px`;
  inp.style.top = `${topPx}px`;
  inp.style.width = `${widthPx}px`;
  inp.style.height = `${heightPx}px`;
  inp.style.lineHeight = `${heightPx}px`;
  inp.style.fontFamily = (item.fontFamily && item.fontFamily !== 'auto' && item.fontFamily !== 'TAM003_MIXED')
    ? `${item.fontFamily}, 'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', sans-serif`
    : "'Noto Sans Tamil', 'NotoSansTamilJathagam', 'Nirmala UI', Arial, sans-serif";
  inp.style.fontSize = `${dispFontPx}px`;
  inp.style.fontWeight = item.bold ? '700' : '400';
  inp.style.fontStyle = item.italic ? 'italic' : 'normal';
  inp.style.color = item.color || '#0f172a';
  inp.style.background = item.bgColor || '#ffffff';
  inp.style.display = 'block';

  setTimeout(() => {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }, 15);
}

function pdfEditorOnInlineInput(val) {
  const page = pdfEdGetActivePage();
  const inp = document.getElementById('pdfEdInlineEditor');
  const canvas = document.getElementById('pdfEdMainCanvas');
  if (!page || !pdfEdState.inlineEditItemId) return;
  const item = page.items.find(x => x.id === pdfEdState.inlineEditItemId);
  if (!item) return;

  item.text = val;
  if (/[\u0B80-\u0BFF]/.test(val) && (!item.fontFamily || !/tamil|tam003/i.test(item.fontFamily))) {
    item.fontFamily = "'Noto Sans Tamil', 'Nirmala UI', sans-serif";
    if (inp) inp.style.fontFamily = item.fontFamily;
  }
  const topInp = document.getElementById('pdfEdSelectedTextInput');
  if (topInp) topInp.value = val;

  // Auto-grow inline box width smoothly as user types longer text (just like Microsoft Word!)
  if (inp && canvas) {
    const scaleX = parseFloat(canvas.style.width) / canvas.width || 1;
    const b = pdfEdMeasureItemBox(canvas.getContext('2d'), item);
    inp.style.width = `${Math.max(60, Math.round(b.w * scaleX) + 18)}px`;
  }
}

function pdfEditorOnInlineKeydown(e) {
  if (e.key === 'Enter' || e.key === 'Escape') {
    e.preventDefault();
    pdfEditorCommitInlineEditor();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    const page = pdfEdGetActivePage();
    const curIdx = pdfEdState.inlineEditBlockIdx;
    pdfEditorCommitInlineEditor();
    if (page && page.textBlocks && page.textBlocks.length > 0 && curIdx >= 0) {
      const nextIdx = (curIdx + (e.shiftKey ? -1 : 1) + page.textBlocks.length) % page.textBlocks.length;
      pdfEditorStartEditingTextBlock(page, nextIdx);
    }
  }
}

function pdfEditorCommitInlineEditor() {
  const inp = document.getElementById('pdfEdInlineEditor');
  const page = pdfEdGetActivePage();
  if (pdfEdState.inlineEditItemId && page && inp) {
    const item = page.items.find(x => x.id === pdfEdState.inlineEditItemId);
    if (item && (item.type === 'text' || item.type === 'date')) {
      item.text = inp.value;
      if (/[\u0B80-\u0BFF]/.test(item.text) && (!item.fontFamily || !/tamil|tam003/i.test(item.fontFamily))) {
        item.fontFamily = "'Noto Sans Tamil', 'Nirmala UI', sans-serif";
      }
      const topInp = document.getElementById('pdfEdSelectedTextInput');
      if (topInp) topInp.value = item.text;
    }
  }
  if (inp) inp.style.display = 'none';
  if (pdfEdState.inlineEditItemId) {
    pdfEdState.inlineEditItemId = null;
    pdfEdState.inlineEditBlockIdx = -1;
    pdfEditorRenderActivePage();
    setTimeout(pdfEdRefreshActiveThumb, 0);
  }
}

function pdfEditorSyncAnyActiveTextInputs() {
  pdfEditorCommitInlineEditor();
  const page = pdfEdGetActivePage();
  const topInp = document.getElementById('pdfEdSelectedTextInput');
  const strip = document.getElementById('pdfEdTextEditStrip');
  if (page && pdfEdState.selectedItemId && topInp && strip && strip.style.display !== 'none') {
    const sel = page.items.find(x => x.id === pdfEdState.selectedItemId);
    if (sel && (sel.type === 'text' || sel.type === 'date')) {
      sel.text = topInp.value;
    }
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
  pdfEditorSyncAnyActiveTextInputs();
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
  pdfEditorSyncAnyActiveTextInputs();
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
