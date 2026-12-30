/* ============================================================================
 * RAGAI OFFLINE ASTRO, BABY NAMING, NUMEROLOGY & JATHAGA PORUTHAM STUDIO
 * 100% Offline Controller + Royal A4 PDF/Print + WhatsApp PNG Exporter
 * ============================================================================ */
(function () {
  'use strict';

  const STORAGE_BRANDING = 'ragai_offline_astro_branding_v1';
  const STORAGE_HISTORY  = 'ragai_offline_astro_history_v1';
  const STORAGE_LOCAL_GEMINI_KEY = 'ragai_offline_astro_gemini_key_v1';

  const DEFAULT_BRANDING = {
    name: 'Astro & Numerology Studio',
    tagline: 'Baby Naming • Chaldean Numerology • திருமணப் பொருத்தம்',
    address: '',
    phone: ''
  };

  function getAstroApiBase() {
    try {
      if (window.location.protocol && window.location.protocol.startsWith('http')) {
        return window.location.origin;
      }
      if (window.parent && window.parent !== window && window.parent.location.protocol.startsWith('http')) {
        return window.parent.location.origin;
      }
    } catch (e) {}
    return '';
  }

  function isPortalServerMode() {
    return Boolean(getAstroApiBase());
  }

  function isEmbeddedInPortalIframe() {
    try {
      return window.parent && window.parent !== window;
    } catch (e) {
      return false;
    }
  }

  let branding = loadBranding();
  let lastBabyReport = null;
  let lastPoruthamReport = null;
  let lastToolsReport = null;
  let babyShortlist = [];
  let poruthamMode = 'full'; // 'full' | 'quick'
  let aiFetchInFlight = false;

  const ENG = () => window.RagaiAstroNumEngine;
  const PAE = () => window.PortalAppsEngine;
  const DB  = () => window.RagaiBabyNamesDB;

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  }

  let toastTimer = null;
  function showToast(msg, borderColor = '#10b981') {
    const el = document.getElementById('toastBox');
    if (!el) return;
    el.textContent = msg;
    el.style.borderLeftColor = borderColor;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function loadBranding() {
    try {
      const raw = localStorage.getItem(STORAGE_BRANDING);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && (String(parsed.address || '').includes('Kuranguchavadi') || String(parsed.phone || '').includes('9445242542'))) {
          localStorage.removeItem(STORAGE_BRANDING);
        } else {
          return Object.assign({}, DEFAULT_BRANDING, parsed);
        }
      }
    } catch (e) {}
    // If embedded inside RAGAI Portal & user hasn't saved custom Astro branding yet, inherit logged-in shop details
    try {
      if (isEmbeddedInPortalIframe() && window.parent && window.parent.currentUser) {
        const pu = window.parent.currentUser;
        if (pu && pu.name && pu.id !== 'demo_guest') {
          return Object.assign({}, DEFAULT_BRANDING, {
            name: pu.name,
            phone: pu.mobile ? ('+91 ' + pu.mobile) : DEFAULT_BRANDING.phone
          });
        }
      }
    } catch (e) {}
    return { ...DEFAULT_BRANDING };
  }

  window.saveLocalGeminiApiKey = function () {
    const val = (document.getElementById('setLocalGeminiKey')?.value || '').trim();
    try {
      if (val) localStorage.setItem(STORAGE_LOCAL_GEMINI_KEY, val);
      else localStorage.removeItem(STORAGE_LOCAL_GEMINI_KEY);
    } catch (e) {}
    showToast(val ? '🔑 Local Gemini AI Key saved!' : '🧹 Cleared local Gemini AI Key.');
  };

  function applyBrandingToUI() {
    const h1 = document.getElementById('hdrCenterName');
    const sub = document.getElementById('hdrCenterSub');
    if (h1) h1.textContent = branding.name || DEFAULT_BRANDING.name;
    if (sub) sub.textContent = [branding.tagline, branding.address, branding.phone].filter(Boolean).join(' • ');
    const i1 = document.getElementById('setCenterName');
    const i2 = document.getElementById('setCenterTagline');
    const i3 = document.getElementById('setCenterAddr');
    const i4 = document.getElementById('setCenterPhone');
    if (i1) i1.value = branding.name;
    if (i2) i2.value = branding.tagline;
    if (i3) i3.value = branding.address;
    if (i4) i4.value = branding.phone;
  }

  window.saveCenterBranding = function () {
    branding = {
      name: (document.getElementById('setCenterName')?.value || '').trim() || DEFAULT_BRANDING.name,
      tagline: (document.getElementById('setCenterTagline')?.value || '').trim() || DEFAULT_BRANDING.tagline,
      address: (document.getElementById('setCenterAddr')?.value || '').trim(),
      phone: (document.getElementById('setCenterPhone')?.value || '').trim()
    };
    try { localStorage.setItem(STORAGE_BRANDING, JSON.stringify(branding)); } catch (e) {}
    applyBrandingToUI();
    showToast('✅ Center Branding saved! It will print on all future A4 & WhatsApp reports.');
  };

  window.switchMainTab = function (tab) {
    ['baby', 'porutham', 'tools', 'settings'].forEach(t => {
      const p = document.getElementById('tabPanel_' + t);
      const b = document.getElementById('tabBtn' + t.charAt(0).toUpperCase() + t.slice(1));
      if (p) p.classList.toggle('active', t === tab);
      if (b) b.classList.toggle('active', t === tab);
    });
    if (tab === 'porutham') runPoruthamAnalysis();
    if (tab === 'tools') runExtraNumerologyTools();
    if (tab === 'settings') renderCustomerHistoryTable();
  };

  function populateOfflinePlacesAndDropdowns() {
    const dl = document.getElementById('offlinePlacesDatalist');
    const dir = (PAE() && PAE().JATHAGAM_PLACES_DIRECTORY) || [];
    if (dl && dir.length) {
      dl.innerHTML = dir.slice(0, 600).map(p => `<option value="${esc(p.name || p)}">`).join('');
    }
    // Populate Quick Porutham Nakshatra & Rasi dropdowns
    const E = ENG();
    const nakOpts = E.NAKSHATRAS.map(n => `<option value="${n.idx}">${n.ta} (${n.en})</option>`).join('');
    const rasiOpts = E.RASIS.map(r => `<option value="${r.idx}">${r.ta} (${r.en})</option>`).join('');
    ['porBrideNakSel', 'porGroomNakSel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = nakOpts;
    });
    ['porBrideRasiSel', 'porGroomRasiSel'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = rasiOpts;
    });
    const bN = document.getElementById('porBrideNakSel');
    const gN = document.getElementById('porGroomNakSel');
    if (bN) { bN.value = '3'; onQuickPoruthamNakChange('bride', true); }
    if (gN) { gN.value = '16'; onQuickPoruthamNakChange('groom', true); }
  }

  function formatTimeTo12h(hhmm) {
    const p = String(hhmm || '09:00').split(':').map(Number);
    let h = p[0] || 0, m = p[1] || 0;
    const ampm = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function fmtDateNice(iso) {
    const p = String(iso || '').split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
  }

  // =========================================================================
  // TAB 1: BABY NAMING & CHALDEAN NUMEROLOGY
  // =========================================================================
  window.fillDemoBaby = function () {
    document.getElementById('babyDob').value = '2026-08-15';
    document.getElementById('babyTob').value = '09:30';
    document.getElementById('babyPlace').value = 'Salem';
    document.getElementById('babyGender').value = 'B';
    document.getElementById('babyFatherInit').value = 'P';
    document.getElementById('babyMotherInit').value = '';
    document.getElementById('babyParentsRef').value = 'S/O Karthik & Divya';
    document.getElementById('babyCustomNameInput').value = 'KARTHIK';
    runBabyAnalysis();
    showToast('✨ Loaded sample baby birth details!');
  };

  window.runBabyAnalysis = function () {
    const E = ENG();
    const dob = document.getElementById('babyDob')?.value || '2026-08-15';
    const tob = document.getElementById('babyTob')?.value || '09:30';
    const place = document.getElementById('babyPlace')?.value || 'Salem';
    const gender = document.getElementById('babyGender')?.value || 'B';
    const fInit = (document.getElementById('babyFatherInit')?.value || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    const mInit = (document.getElementById('babyMotherInit')?.value || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    const parentsRef = (document.getElementById('babyParentsRef')?.value || '').trim();

    const jath = PAE().calculateJathagam(dob, formatTimeTo12h(tob), place);
    const moon = jath.moon;
    const nakIdx = E.findNakIndexFromTamil(moon.nak);
    const nakObj = E.NAKSHATRAS[nakIdx] || E.NAKSHATRAS[0];
    const pada = Math.max(1, Math.min(4, Number(moon.pada) || 1));
    const rasiObj = E.RASIS[jath.rasi] || E.RASIS[0];
    const lagnaObj = E.RASIS[jath.asc_sign] || E.RASIS[0];
    const dobInfo = E.getCompatibleNumbersForDob(dob);

    lastBabyReport = {
      dob, tob, place, gender, fInit, mInit, parentsRef,
      jath, nakObj, pada, rasiObj, lagnaObj, dobInfo
    };

    const meta = document.getElementById('babySummaryMeta');
    if (meta) meta.textContent = `${fmtDateNice(dob)} • ${formatTimeTo12h(tob)} • ${place}`;

    const grid = document.getElementById('babyAstroStatsGrid');
    if (grid) {
      grid.innerHTML = `
        <div class="stat-box">
          <div class="lbl">ஜன்ம ராசி (Rasi)</div>
          <div class="val">${esc(rasiObj.ta)}</div>
          <div class="sub">${esc(rasiObj.en)}</div>
        </div>
        <div class="stat-box">
          <div class="lbl">நட்சத்திரம் &amp; பாதம்</div>
          <div class="val">${esc(nakObj.ta)} (${pada})</div>
          <div class="sub">${esc(nakObj.en)} — Pada ${pada}</div>
        </div>
        <div class="stat-box">
          <div class="lbl">ஜன்ம லக்னம் (Lagna)</div>
          <div class="val">${esc(lagnaObj.ta)}</div>
          <div class="sub">${esc(lagnaObj.en)}</div>
        </div>
        <div class="stat-box">
          <div class="lbl">பிறவி எண் (Birth No)</div>
          <div class="val">${dobInfo.birthNum} — ${esc(dobInfo.birthProfile.planetTa)}</div>
          <div class="sub">${esc(dobInfo.birthProfile.planetEn)}</div>
        </div>
        <div class="stat-box">
          <div class="lbl">விதி எண் (Destiny No)</div>
          <div class="val">${dobInfo.destinyNum} — ${esc(dobInfo.destinyProfile.planetTa)}</div>
          <div class="sub">${esc(dobInfo.destinyProfile.planetEn)}</div>
        </div>
      `;
    }

    const sylBar = document.getElementById('babySyllablesBar');
    if (sylBar) {
      let html = `<strong style="font-size:12.5px; color:#065f46;">🔤 நட்சத்திரப்படி பெயர் முதல் எழுத்துக்கள் (Starting Letters):</strong>`;
      for (let i = 0; i < 4; i++) {
        const isExact = (i + 1) === pada;
        html += `<span class="syl-pill ${isExact ? 'exact' : ''}">${isExact ? '★ ' : ''}${esc(nakObj.padasTa[i])} (${esc(nakObj.padasEn[i])})${isExact ? ' — Pada ' + pada : ''}</span>`;
      }
      sylBar.innerHTML = html;
    }

    const luckyBox = document.getElementById('babyLuckyNumbersBox');
    if (luckyBox) {
      const goodChips = dobInfo.luckyCompounds.map(n => `<span class="num-chip good">${n}</span>`).join('');
      const avoidChips = dobInfo.avoidCompounds.slice(0, 10).map(n => `<span class="num-chip avoid">${n}</span>`).join('');
      luckyBox.innerHTML = `
        <div style="margin-bottom:8px;">
          <div style="font-size:12px; font-weight:800; color:#166534; margin-bottom:4px;">⭐ அதிர்ஷ்ட பெயர் கூட்டு எண்கள் (Best Lucky Chaldean Totals — Single Digits: ${dobInfo.bestSingles.join(', ')}):</div>
          <div>${goodChips}</div>
        </div>
        <div style="margin-bottom:8px;">
          <div style="font-size:12px; font-weight:800; color:#991b1b; margin-bottom:4px;">⚠️ தவிர்க்க வேண்டிய எண்கள் (Numbers to Avoid):</div>
          <div>${avoidChips}</div>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:8px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:9px 11px; font-size:12px;">
          <div><strong>🎨 Lucky Colors:</strong> ${esc(dobInfo.birthProfile.luckyColors)}</div>
          <div><strong>📅 Lucky Days:</strong> ${esc(dobInfo.birthProfile.luckyDays)}</div>
          <div><strong>💎 Lucky Gem:</strong> ${esc(dobInfo.birthProfile.luckyGem)}</div>
        </div>
      `;
    }

    const dbCountEl = document.getElementById('lblTotalDbCount');
    if (dbCountEl) dbCountEl.textContent = String(DB().getAllBabyNames().length);

    runBabyCustomNameCheck();
    renderBabySuggestionsTable();
    renderBabyShortlistUI();
  };

  window.runBabyCustomNameCheck = function () {
    const out = document.getElementById('babyCustomCheckResult');
    if (!out || !lastBabyReport) return;
    const E = ENG();
    const raw = (document.getElementById('babyCustomNameInput')?.value || '').trim();
    if (!raw) {
      out.innerHTML = `<div style="font-size:12px; color:#64748b;">Type any English name above to check its Chaldean value, initial combos, and automatic lucky spelling tweaks!</div>`;
      return;
    }
    const { dobInfo, fInit, mInit } = lastBabyReport;
    const plainEval = E.evaluateNameForDob(raw, dobInfo);
    const combos = [{ label: 'Name Only', full: raw.toUpperCase(), ev: plainEval }];
    if (fInit) {
      const fFull = `${fInit}. ${raw.toUpperCase()}`;
      combos.push({ label: `With Father Initial (${fInit})`, full: fFull, ev: E.evaluateNameForDob(fFull, dobInfo) });
    }
    if (fInit && mInit) {
      const fmFull = `${fInit}.${mInit}. ${raw.toUpperCase()}`;
      combos.push({ label: `With Both Initials (${fInit}.${mInit})`, full: fmFull, ev: E.evaluateNameForDob(fmFull, dobInfo) });
    }

    const primaryEv = combos[combos.length > 1 ? 1 : 0].ev;
    const cellsHtml = primaryEv.breakdown.map(b => `<div class="chal-cell"><span class="ch">${esc(b.ch)}</span><span class="vl">${b.val}</span></div>`).join('');

    const combosHtml = combos.map(c => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 9px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:9px; margin-bottom:5px;">
        <div>
          <div style="font-size:11px; font-weight:800; color:#64748b;">${esc(c.label)}</div>
          <div style="font-size:13.5px; font-weight:900; color:#0f172a;">${esc(c.full)}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:13px; font-weight:900; color:#7f1d1d;">Total: ${c.ev.total} → ${c.ev.single}</div>
          <span class="badge badge-${c.ev.tier}">${esc(c.ev.verdictTa)}</span>
        </div>
      </div>
    `).join('');

    const tweaks = E.suggestLuckySpellings(raw, fInit, dobInfo, 8);
    const tweaksHtml = tweaks.length
      ? `<div style="margin-top:9px; padding-top:8px; border-top:1px dashed #cbd5e1;">
           <div style="font-size:12px; font-weight:900; color:#065f46; margin-bottom:6px;">✨ Auto Lucky Spelling Tweaks (Click to Shortlist):</div>
           <div style="display:flex; flex-wrap:wrap; gap:6px;">
             ${tweaks.map(t => `<button type="button" class="btn btn-sm ${t.tier === 'excellent' ? 'btn-green' : 'btn-outline'}" onclick="toggleShortlistName('${esc(t.plainName)}','${esc(t.plainName)}','Custom lucky spelling tweak')">⭐ ${esc(t.name)} (${t.total}→${t.single})</button>`).join('')}
           </div>
         </div>`
      : '';

    out.innerHTML = `
      <div class="chal-letters">${cellsHtml}</div>
      ${combosHtml}
      <div style="font-size:12px; color:#334155; background:#fffbeb; border:1px solid #fcd34d; border-radius:8px; padding:7px 10px; margin-top:6px;">
        <strong>பலன்:</strong> ${esc(primaryEv.noteTa)}<br>
        <span style="color:#64748b;">${esc(primaryEv.noteEn)}</span>
      </div>
      ${tweaksHtml}
    `;
  };

  window.renderBabySuggestionsTable = function () {
    const tbody = document.getElementById('babySuggestionsTbody');
    const countEl = document.getElementById('lblBabyMatchCount');
    if (!tbody || !lastBabyReport) return;
    const E = ENG();
    const { gender, nakObj, pada, dobInfo, fInit } = lastBabyReport;
    const scope = document.getElementById('babyFilterScope')?.value || 'pada';
    const style = document.getElementById('babyFilterStyle')?.value || 'all';
    const luck  = document.getElementById('babyFilterLuck')?.value || 'lucky';
    const q     = (document.getElementById('babyNameSearch')?.value || '').trim().toLowerCase();

    const padaPrefixes = nakObj.prefixes[pada - 1] || [];
    const allNakPrefixes = [...new Set(nakObj.prefixes.flat())];

    const allNames = DB().getAllBabyNames().filter(item => item.gender === gender);
    const scored = [];
    for (const item of allNames) {
      if (style !== 'all' && item.style !== style) continue;
      const lowerEn = item.en.toLowerCase();
      const matchesPada = padaPrefixes.some(p => lowerEn.startsWith(p));
      const matchesNak  = allNakPrefixes.some(p => lowerEn.startsWith(p));
      if (scope === 'pada' && !matchesPada && !matchesNak) continue;
      if (scope === 'nak' && !matchesNak) continue;
      if (q && !(lowerEn.includes(q) || item.ta.includes(q) || item.meaning.toLowerCase().includes(q))) continue;

      const withInit = fInit ? `${fInit}. ${item.en}` : item.en;
      const ev = E.evaluateNameForDob(withInit, dobInfo);
      if (luck === 'excellent' && ev.tier !== 'excellent') continue;
      if (luck === 'lucky' && !(ev.tier === 'excellent' || ev.tier === 'good')) continue;

      const rank = (item.isFreshAI ? 500 : 0) + (matchesPada ? 200 : (matchesNak ? 100 : 0)) + ev.score;
      scored.push({ ...item, withInit, ev, matchesPada, matchesNak, rank });
    }

    scored.sort((a, b) => b.rank - a.rank || a.en.localeCompare(b.en));
    lastBabyReport.topSuggestions = scored.slice(0, 40);
    if (countEl) countEl.textContent = String(scored.length);

    if (!scored.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:18px; color:#64748b;">No names matched these strict filters — click <strong>✨ Fetch 30 Fresh AI Names (Online)</strong> above, or switch Scope to <strong>All 4 Nakshatra Letters</strong> / Style to <strong>All Styles</strong>.</td></tr>`;
      return;
    }

    tbody.innerHTML = scored.slice(0, 150).map(item => {
      const isPin = babyShortlist.some(s => s.en.toLowerCase() === item.en.toLowerCase());
      const styleTag = item.style === 'tamil' ? '🌺 தமிழ்' : (item.style === 'devotional' ? '🕉️ ஆன்மீகம்' : '✨ Modern');
      const aiTag = item.isFreshAI ? ' <span class="badge" style="background:#dbeafe; color:#1d4ed8; font-size:10px;">✨ NEW AI</span>' : '';
      return `
        <tr>
          <td>
            <button type="button" class="btn btn-sm ${isPin ? 'btn-amber' : 'btn-outline'}" style="padding:3px 7px;"
              onclick="toggleShortlistName('${esc(item.en)}','${esc(item.ta)}','${esc(item.meaning)}')">${isPin ? '★' : '☆'}</button>
          </td>
          <td>
            <div style="font-weight:900; color:#0f172a;">${esc(item.en)} ${item.matchesPada ? '<span class="badge badge-excellent" style="font-size:10px;">Pada ' + pada + '</span>' : ''}${aiTag}</div>
            <div style="font-size:12.5px; color:#7f1d1d; font-weight:800;">${esc(item.ta)} <span style="font-size:10.5px; color:#64748b; font-weight:700;">• ${styleTag}</span></div>
          </td>
          <td style="font-size:12px; color:#475569;">${esc(item.meaning)}</td>
          <td style="font-weight:800; color:#1e3a8a;">${esc(item.withInit)}</td>
          <td><strong>${item.ev.total}</strong> → <strong style="color:#b45309;">${item.ev.single}</strong></td>
          <td><span class="badge badge-${item.ev.tier}">${item.ev.tier === 'excellent' ? '⭐ Excellent' : (item.ev.tier === 'good' ? '✅ Good' : (item.ev.tier === 'avoid' ? '⚠️ Avoid' : '🟡 Neutral'))}</span></td>
        </tr>
      `;
    }).join('');
  };

  window.toggleShortlistName = function (en, ta, meaning) {
    const idx = babyShortlist.findIndex(s => s.en.toLowerCase() === String(en).toLowerCase());
    if (idx >= 0) {
      babyShortlist.splice(idx, 1);
    } else {
      const fInit = lastBabyReport?.fInit || '';
      const full = fInit ? `${fInit}. ${en}` : en;
      const ev = lastBabyReport ? ENG().evaluateNameForDob(full, lastBabyReport.dobInfo) : { total: 0, single: 0 };
      babyShortlist.push({ en, ta, meaning, full, total: ev.total, single: ev.single });
    }
    renderBabyShortlistUI();
    renderBabySuggestionsTable();
  };

  window.clearBabyShortlist = function () {
    babyShortlist = [];
    renderBabyShortlistUI();
    renderBabySuggestionsTable();
  };

  function renderBabyShortlistUI() {
    const card = document.getElementById('babyShortlistCard');
    const box = document.getElementById('babyShortlistPills');
    if (!card || !box) return;
    if (!babyShortlist.length) { card.style.display = 'none'; return; }
    card.style.display = 'block';
    box.innerHTML = babyShortlist.map((s, i) => `
      <span class="shortlist-pill">
        ⭐ ${esc(s.full)} (${esc(s.ta)}) — ${s.total}→${s.single}
        <button type="button" onclick="toggleShortlistName('${esc(s.en)}','${esc(s.ta)}','${esc(s.meaning)}')">✕</button>
      </span>
    `).join('');
  }

  window.handleAddCustomBabyName = function () {
    const en = (document.getElementById('addDbNameEn')?.value || '').trim();
    const ta = (document.getElementById('addDbNameTa')?.value || '').trim();
    const style = document.getElementById('addDbNameStyle')?.value || 'tamil';
    const meaning = (document.getElementById('addDbNameMeaning')?.value || '').trim();
    const gender = document.getElementById('babyGender')?.value || 'B';
    if (!en) { showToast('⚠️ Enter an English name to add.', '#f59e0b'); return; }
    DB().addCustomBabyName({ en, ta, gender, style, meaning });
    if (isPortalServerMode()) {
      fetch(`${getAstroApiBase()}/api/astro/names`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: [{ en, ta: ta || en, g: gender, s: style, m: meaning || 'Custom added name' }] })
      }).catch(() => {});
    }
    document.getElementById('addDbNameEn').value = '';
    document.getElementById('addDbNameTa').value = '';
    document.getElementById('addDbNameMeaning').value = '';
    runBabyAnalysis();
    showToast(`✅ Added "${en}" to your permanent name library!`);
  };

  async function loadSharedOnlineBabyNames() {
    if (!isPortalServerMode()) return;
    try {
      const r = await fetch(`${getAstroApiBase()}/api/astro/names`, { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (data && data.ok && Array.isArray(data.names) && data.names.length) {
        const added = DB().mergeOnlineSharedNames(data.names, false);
        const dbCountEl = document.getElementById('lblTotalDbCount');
        if (dbCountEl) dbCountEl.textContent = String(DB().getAllBabyNames().length);
        if (added > 0 && lastBabyReport) {
          renderBabySuggestionsTable();
        }
      }
    } catch (e) {}
  }

  function setAiFetchStatus(msg, type = 'info') {
    const bar = document.getElementById('aiFetchStatusBar');
    if (!bar) return;
    if (!msg) { bar.style.display = 'none'; return; }
    bar.style.display = 'block';
    const styles = {
      info: { bg: '#eff6ff', bd: '#93c5fd', fg: '#1e3a8a' },
      ok:   { bg: '#ecfdf5', bd: '#6ee7b7', fg: '#065f46' },
      warn: { bg: '#fffbeb', bd: '#fcd34d', fg: '#92400e' },
      err:  { bg: '#fef2f2', bd: '#fca5a5', fg: '#991b1b' }
    }[type] || { bg: '#eff6ff', bd: '#93c5fd', fg: '#1e3a8a' };
    bar.style.background = styles.bg;
    bar.style.borderColor = styles.bd;
    bar.style.color = styles.fg;
    bar.innerHTML = msg;
  }

  window.fetchFreshAINamesOnline = async function () {
    if (aiFetchInFlight || !lastBabyReport) return;
    const btn = document.getElementById('btnFetchAiNames');
    const { gender, nakObj, pada } = lastBabyReport;
    const scope = document.getElementById('babyFilterScope')?.value || 'pada';
    const style = document.getElementById('babyFilterStyle')?.value || 'all';
    const padaIdx = Math.max(0, Math.min(3, (pada || 1) - 1));
    const prefixesArr = Array.isArray(nakObj.prefixes) ? nakObj.prefixes : [];
    const padasTaArr = Array.isArray(nakObj.padasTa) ? nakObj.padasTa : [];
    const syllablesEn = scope === 'nak'
      ? [...new Set(prefixesArr.flat())].map(s => s.charAt(0).toUpperCase() + s.slice(1))
      : (prefixesArr[padaIdx] || []).map(s => s.charAt(0).toUpperCase() + s.slice(1));
    const syllablesTa = scope === 'nak'
      ? padasTaArr
      : [padasTaArr[padaIdx]].filter(Boolean);
    const existingNames = (lastBabyReport.topSuggestions || []).slice(0, 60).map(x => x.en);

    aiFetchInFlight = true;
    const origLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Searching Fresh AI Names...'; }
    setAiFetchStatus(`✨ Finding fresh ${gender === 'G' ? 'Baby Girl' : 'Baby Boy'} names for <strong>${esc(nakObj.ta)} (${esc(nakObj.en)}) Pada ${pada}</strong> [${esc(syllablesEn.join(', '))}] & checking Chaldean Numerology...`, 'info');

    try {
      const localKey = (localStorage.getItem(STORAGE_LOCAL_GEMINI_KEY) || '').trim();
      let fetchedNames = [];

      if (isPortalServerMode()) {
        const resp = await fetch(`${getAstroApiBase()}/api/astro/fetch-ai-names`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nakEn: nakObj.en,
            nakTa: nakObj.ta,
            pada,
            syllablesEn,
            syllablesTa,
            gender,
            style,
            existingNames,
            clientApiKey: localKey
          })
        });
        const data = await resp.json();
        if (!data || !data.ok) {
          if (data && data.needsKey) {
            setAiFetchStatus('🔑 <strong>AI Name Finder Setup Needed:</strong> Master Admin can paste a free Google Gemini API key in <strong>Master Admin → Bank &amp; Gateway Settings</strong> (takes 10 seconds at aistudio.google.com). Until then, all <strong>' + DB().getAllBabyNames().length + '</strong> built-in names work instantly!', 'warn');
            showToast('🔑 Gemini API key not configured yet in Master Admin Settings.', '#f59e0b');
          } else {
            const errTxt = (data && data.error) || 'Could not reach AI service. Your built-in offline library is still ready!';
            setAiFetchStatus('⚠️ ' + esc(errTxt), 'err');
            showToast('⚠️ ' + errTxt.slice(0, 120), '#ef4444');
          }
          return;
        }
        fetchedNames = data.names || [];
      } else {
        // Standalone file:// mode using optional local Gemini API key
        if (!localKey) {
          setAiFetchStatus('🔑 Running in Standalone Offline Mode! To fetch fresh online names directly from your PC, paste a free Google Gemini API key in <strong>Tab 4 (Center Branding &amp; Settings)</strong>.', 'warn');
          showToast('🔑 Paste a Gemini API key in Tab 4 (Settings) for offline AI fetching.', '#f59e0b');
          return;
        }
        const prompt = `Generate 30 authentic fresh Indian/Tamil ${gender === 'G' ? 'Baby Girl' : 'Baby Boy'} names for ${nakObj.en} (${nakObj.ta}) Pada ${pada}. STRICT: Every English name MUST start with one of: ${syllablesEn.join(', ')}. Style: ${style}. Avoid: ${existingNames.join(', ')}. Return ONLY a JSON array of objects [{"en":"Name","ta":"தமிழ்","m":"Short meaning","s":"tamil|modern|devotional"}].`;
        let arr = null;
        for (const mdl of ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
          try {
            const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent?key=${encodeURIComponent(localKey)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.9, responseMimeType: 'application/json' }
              })
            });
            if (!r.ok) continue;
            const j = await r.json();
            let txt = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
            const sIdx = txt.indexOf('['), eIdx = txt.lastIndexOf(']');
            if (sIdx !== -1 && eIdx > sIdx) txt = txt.slice(sIdx, eIdx + 1);
            const parsed = JSON.parse(txt);
            if (Array.isArray(parsed) && parsed.length) { arr = parsed; break; }
          } catch (e) {}
        }
        fetchedNames = Array.isArray(arr) ? arr.map(x => ({ en: x.en, ta: x.ta, g: gender, s: x.s || 'modern', m: x.m })) : [];
        fetchedNames.forEach(item => DB().addCustomBabyName({ en: item.en, ta: item.ta, gender, style: item.s, meaning: item.m }));
      }

      if (fetchedNames.length) {
        DB().mergeOnlineSharedNames(fetchedNames, true);
        const dbCountEl = document.getElementById('lblTotalDbCount');
        if (dbCountEl) dbCountEl.textContent = String(DB().getAllBabyNames().length);
        renderBabySuggestionsTable();
        setAiFetchStatus(`✅ Found <strong>${fetchedNames.length} fresh AI names</strong> verified with Chaldean Numerology and saved permanently to the growing library (Total: <strong>${DB().getAllBabyNames().length}</strong> names)! Look for the <strong>✨ NEW AI</strong> badge below.`, 'ok');
        showToast(`✨ Added ${fetchedNames.length} fresh AI names!`);
      } else {
        setAiFetchStatus('⚠️ No new names returned this time. Please try again.', 'warn');
      }
    } catch (err) {
      setAiFetchStatus('⚠️ Internet unavailable or AI service busy — your built-in offline library is working normally.', 'err');
    } finally {
      aiFetchInFlight = false;
      if (btn) { btn.disabled = false; btn.textContent = origLabel || '✨ Fetch 30 Fresh AI Names (Online)'; }
    }
  };

  // =========================================================================
  // TAB 2: BRIDE & GROOM JATHAGA PORUTHAM (திருமணப் பொருத்தம்)
  // =========================================================================
  window.fillDemoPorutham = function () {
    document.getElementById('porBrideName').value = 'காவியா';
    document.getElementById('porBrideDob').value = '1998-05-14';
    document.getElementById('porBrideTob').value = '07:45';
    document.getElementById('porBridePlace').value = 'Salem';
    document.getElementById('porGroomName').value = 'கார்த்திக்';
    document.getElementById('porGroomDob').value = '1995-11-22';
    document.getElementById('porGroomTob').value = '10:15';
    document.getElementById('porGroomPlace').value = 'Coimbatore';
    setPoruthamInputMode('full');
    showToast('✨ Loaded sample Bride & Groom match!');
  };

  window.setPoruthamInputMode = function (mode) {
    poruthamMode = mode === 'quick' ? 'quick' : 'full';
    const isFull = poruthamMode === 'full';
    document.getElementById('btnPorModeFull').className = isFull ? 'btn btn-royal btn-sm' : 'btn btn-outline btn-sm';
    document.getElementById('btnPorModeQuick').className = !isFull ? 'btn btn-royal btn-sm' : 'btn btn-outline btn-sm';
    document.getElementById('porBrideFullWrap').style.display = isFull ? 'block' : 'none';
    document.getElementById('porGroomFullWrap').style.display = isFull ? 'block' : 'none';
    document.getElementById('porBrideQuickWrap').style.display = !isFull ? 'block' : 'none';
    document.getElementById('porGroomQuickWrap').style.display = !isFull ? 'block' : 'none';
    runPoruthamAnalysis();
  };

  window.onQuickPoruthamNakChange = function (who, silent = false) {
    const E = ENG();
    const nakSel = document.getElementById(who === 'bride' ? 'porBrideNakSel' : 'porGroomNakSel');
    const rasiSel = document.getElementById(who === 'bride' ? 'porBrideRasiSel' : 'porGroomRasiSel');
    if (!nakSel || !rasiSel) return;
    const nakObj = E.NAKSHATRAS[Number(nakSel.value) || 0];
    const validRasis = [...new Set(nakObj.rasiPadas)];
    rasiSel.innerHTML = validRasis.map(rIdx => `<option value="${rIdx}">${E.RASIS[rIdx].ta} (${E.RASIS[rIdx].en})</option>`).join('');
    if (!silent) runPoruthamAnalysis();
  };

  function drawSouthIndianRasiChart(canvas, jath, titleText) {
    if (!canvas || !jath) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(0, 0, W, H);
    const pad = 10;
    const bw = (W - pad * 2) / 4;
    const bh = (H - pad * 2) / 4;

    // South Indian Rasi positions (sign 0..11 -> [col, row])
    const SIGN_GRID = [
      [1,0], [2,0], [3,0], [3,1],
      [3,2], [3,3], [2,3], [1,3],
      [0,3], [0,2], [0,1], [0,0]
    ];
    const SHORT = {
      'சூரியன்':'சூரி', 'சந்திரன்':'சந்', 'செவ்வாய்':'செவ்', 'புதன்':'புத',
      'குரு':'குரு', 'சுக்கிரன்':'சுக்', 'சனி':'சனி', 'ராகு':'ராகு', 'கேது':'கேது'
    };

    const buckets = Array.from({ length: 12 }, () => []);
    buckets[jath.asc_sign].push({ label: 'லக்', isAsc: true });
    (jath.planets || []).forEach(p => {
      buckets[p.sign].push({ label: SHORT[p.name] || p.name.slice(0, 3), isAsc: false });
    });

    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, pad, bw * 4, bh * 4);
    for (let c = 1; c < 4; c++) {
      ctx.beginPath(); ctx.moveTo(pad + c * bw, pad); ctx.lineTo(pad + c * bw, pad + bh); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad + c * bw, pad + 3 * bh); ctx.lineTo(pad + c * bw, pad + 4 * bh); ctx.stroke();
    }
    for (let r = 1; r < 4; r++) {
      ctx.beginPath(); ctx.moveTo(pad, pad + r * bh); ctx.lineTo(pad + bw, pad + r * bh); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(pad + 3 * bw, pad + r * bh); ctx.lineTo(pad + 4 * bw, pad + r * bh); ctx.stroke();
    }
    // Inner center square
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(pad + bw, pad + bh, bw * 2, bh * 2);
    ctx.strokeRect(pad + bw, pad + bh, bw * 2, bh * 2);

    ctx.fillStyle = '#7f1d1d';
    ctx.font = '900 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ராசி', W / 2, H / 2 - 12);
    ctx.font = '700 12px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillStyle = '#92400e';
    ctx.fillText(titleText || '', W / 2, H / 2 + 14);

    // Draw planets inside each sign cell
    for (let s = 0; s < 12; s++) {
      const [col, row] = SIGN_GRID[s];
      const cx = pad + col * bw;
      const cy = pad + row * bh;
      if (s === jath.asc_sign) {
        // Diagonal Lagna marker lines at top-left corner
        ctx.strokeStyle = '#1e40af';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(cx, cy + 16); ctx.lineTo(cx + 16, cy); ctx.stroke();
      }
      const list = buckets[s];
      const cols = list.length > 3 ? 2 : 1;
      const rowsCnt = Math.ceil(list.length / cols);
      list.forEach((it, i) => {
        const rr = Math.floor(i / cols);
        const cc = i % cols;
        const tx = cols === 1 ? (cx + bw / 2) : (cx + (cc === 0 ? bw * 0.28 : bw * 0.72));
        const ty = cy + ((rr + 1) / (rowsCnt + 1)) * bh;
        ctx.fillStyle = it.isAsc ? '#1d4ed8' : '#7f1d1d';
        ctx.font = `${it.isAsc ? '900' : '700'} ${list.length > 4 ? 11 : 13}px "Nirmala UI", "NotoSansTamilLocal", sans-serif`;
        ctx.fillText(it.label, tx, ty);
      });
    }
  }

  window.runPoruthamAnalysis = function () {
    const E = ENG();
    const brideName = (document.getElementById('porBrideName')?.value || 'Bride').trim();
    const groomName = (document.getElementById('porGroomName')?.value || 'Groom').trim();

    let bNakIdx = 0, bRasiIdx = 0, gNakIdx = 0, gRasiIdx = 0;
    let bPada = 1, gPada = 1;
    let brideJath = null, groomJath = null;
    let bMeta = '', gMeta = '';

    if (poruthamMode === 'full') {
      const bDob = document.getElementById('porBrideDob')?.value || '1998-05-14';
      const bTob = document.getElementById('porBrideTob')?.value || '07:45';
      const bPlace = document.getElementById('porBridePlace')?.value || 'Salem';
      const gDob = document.getElementById('porGroomDob')?.value || '1995-11-22';
      const gTob = document.getElementById('porGroomTob')?.value || '10:15';
      const gPlace = document.getElementById('porGroomPlace')?.value || 'Coimbatore';

      brideJath = PAE().calculateJathagam(bDob, formatTimeTo12h(bTob), bPlace);
      groomJath = PAE().calculateJathagam(gDob, formatTimeTo12h(gTob), gPlace);
      bNakIdx = E.findNakIndexFromTamil(brideJath.moon.nak);
      gNakIdx = E.findNakIndexFromTamil(groomJath.moon.nak);
      bRasiIdx = brideJath.rasi;
      gRasiIdx = groomJath.rasi;
      bPada = brideJath.moon.pada;
      gPada = groomJath.moon.pada;
      bMeta = `${fmtDateNice(bDob)} ${formatTimeTo12h(bTob)}, ${bPlace}`;
      gMeta = `${fmtDateNice(gDob)} ${formatTimeTo12h(gTob)}, ${gPlace}`;
    } else {
      bNakIdx = Number(document.getElementById('porBrideNakSel')?.value || 0);
      bRasiIdx = Number(document.getElementById('porBrideRasiSel')?.value || 0);
      gNakIdx = Number(document.getElementById('porGroomNakSel')?.value || 0);
      gRasiIdx = Number(document.getElementById('porGroomRasiSel')?.value || 0);
      bMeta = 'Quick Rasi/Star Mode';
      gMeta = 'Quick Rasi/Star Mode';
    }

    const res = E.computeThirumanaPorutham(bNakIdx, bRasiIdx, gNakIdx, gRasiIdx, brideJath, groomJath);
    lastPoruthamReport = {
      mode: poruthamMode, brideName, groomName, bPada, gPada, bMeta, gMeta,
      brideJath, groomJath, res
    };

    // Verdict Banner
    const vb = document.getElementById('porVerdictBanner');
    if (vb) {
      vb.className = 'verdict-banner ' + res.verdictTier;
      vb.innerHTML = `
        <div style="flex:1; min-width:240px;">
          <div style="font-size:18px; font-weight:900;">${esc(res.verdictTa)}</div>
          <div style="font-size:13px; font-weight:700; margin-top:3px; opacity:0.9;">${esc(res.verdictEn)}</div>
          <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;">
            <span class="badge ${res.rajjuOk ? 'badge-pass' : 'badge-fail'}">${res.rajjuOk ? '✅ ரஜ்ஜு: உத்தமம்' : '❌ ரஜ்ஜு தோஷம்'}</span>
            <span class="badge ${res.vedhaiOk ? 'badge-pass' : 'badge-fail'}">${res.vedhaiOk ? '✅ வேதை: உத்தமம்' : '❌ வேதை தோஷம்'}</span>
            <span class="badge badge-good">👰 ${esc(brideName)}: ${esc(res.brideRasi.ta)} / ${esc(res.brideNak.ta)}</span>
            <span class="badge badge-good">🤵 ${esc(groomName)}: ${esc(res.groomRasi.ta)} / ${esc(res.groomNak.ta)}</span>
          </div>
        </div>
        <div class="score-circle">
          <span class="big">${res.totalScore}</span>
          <span class="outof">out of 10</span>
        </div>
      `;
    }

    // Side-by-side Rasi Charts + Dosham (Full Mode)
    const chartsPair = document.getElementById('porChartsPair');
    const doshamCard = document.getElementById('porDoshamCard');
    if (brideJath && groomJath) {
      if (chartsPair) chartsPair.style.display = 'grid';
      document.getElementById('lblPorBrideChartTitle').textContent = `👰 ${brideName} — ${res.brideRasi.ta} / ${res.brideNak.ta} (${bPada})`;
      document.getElementById('lblPorGroomChartTitle').textContent = `🤵 ${groomName} — ${res.groomRasi.ta} / ${res.groomNak.ta} (${gPada})`;
      drawSouthIndianRasiChart(document.getElementById('porBrideRasiCanvas'), brideJath, brideName);
      drawSouthIndianRasiChart(document.getElementById('porGroomRasiCanvas'), groomJath, groomName);

      if (doshamCard) {
        doshamCard.style.display = 'block';
        const bd = res.brideDosham, gd = res.groomDosham, ds = res.dasaSandhi;
        const sandhiTxt = ds && ds.hasSandhi
          ? `⚠️ தசா சந்தி உள்ளது: ${ds.conflicts.map(c => `${c.brideLord}/${c.groomLord} (${c.brideEnd.getFullYear()})`).join(', ')}`
          : '✅ அடுத்த 20 ஆண்டுகளுக்கு தசா சந்தி இல்லை (உத்தமம்)!';
        document.getElementById('porDoshamBody').innerHTML = `
          <div class="row-2" style="margin-bottom:8px;">
            <div style="background:#fdf2f8; border:1px solid #f9a8d4; border-radius:9px; padding:9px 11px; font-size:12.5px;">
              <strong>👰 ${esc(brideName)}:</strong><br>
              செவ்வாய் தோஷம்: <strong style="color:${bd.hasSevvai ? '#b91c1c' : '#166534'}">${bd.hasSevvai ? 'உள்ளது' : 'இல்லை'}</strong> (லக்னத்திலிருந்து ${bd.mFromLagna}-ம் வீடு)<br>
              ராகு-கேது தோஷம்: <strong>${bd.hasRahuKetu ? 'கவனிக்கவும்' : 'இல்லை'}</strong>
            </div>
            <div style="background:#eff6ff; border:1px solid #93c5fd; border-radius:9px; padding:9px 11px; font-size:12.5px;">
              <strong>🤵 ${esc(groomName)}:</strong><br>
              செவ்வாய் தோஷம்: <strong style="color:${gd.hasSevvai ? '#b91c1c' : '#166534'}">${gd.hasSevvai ? 'உள்ளது' : 'இல்லை'}</strong> (லக்னத்திலிருந்து ${gd.mFromLagna}-ம் வீடு)<br>
              ராகு-கேது தோஷம்: <strong>${gd.hasRahuKetu ? 'கவனிக்கவும்' : 'இல்லை'}</strong>
            </div>
          </div>
          <div style="background:#fffbeb; border:1px solid #fcd34d; border-radius:9px; padding:8px 11px; font-size:12.5px; font-weight:800;">
            <div>${esc(res.doshamMatchNoteTa)}</div>
            <div style="margin-top:4px; color:${ds?.hasSandhi ? '#b45309' : '#166534'};">${esc(sandhiTxt)}</div>
          </div>
        `;
      }
    } else {
      if (chartsPair) chartsPair.style.display = 'none';
      if (doshamCard) doshamCard.style.display = 'none';
    }

    const metaEl = document.getElementById('porPairStarsMeta');
    if (metaEl) metaEl.textContent = `Star Count: ${res.nakCount} • Rasi Count: ${res.rasiCount}`;

    const tbody = document.getElementById('poruthamTbody');
    if (tbody) {
      const badgeText = st => st === 'pass' ? '✅ உத்தமம்' : (st === 'medium' ? '🟡 மத்திமம்' : '❌ பொருந்தாது');
      tbody.innerHTML = res.rows.map(r => `
        <tr style="${r.priority ? 'background:#fffbeb;' : ''}">
          <td><strong>${r.num}</strong></td>
          <td>
            <div style="font-weight:900; color:${r.priority ? '#7f1d1d' : '#0f172a'};">${esc(r.ta)}</div>
            <div style="font-size:11.5px; color:#64748b;">${esc(r.en)}</div>
          </td>
          <td><span class="badge badge-${r.status}">${badgeText(r.status)}</span></td>
          <td>
            <div style="font-weight:700; color:#1e293b;">${esc(r.detailTa)}</div>
            <div style="font-size:11.5px; color:#64748b;">${esc(r.detailEn)}</div>
          </td>
        </tr>
      `).join('') + `
        <tr style="background:#f8fafc;">
          <td><strong>+</strong></td>
          <td><div style="font-weight:900;">${esc(res.nadiRow.ta)}</div><div style="font-size:11.5px; color:#64748b;">${esc(res.nadiRow.en)}</div></td>
          <td><span class="badge badge-${res.nadiRow.status}">${badgeText(res.nadiRow.status)}</span></td>
          <td><div style="font-weight:700;">${esc(res.nadiRow.detailTa)}</div></td>
        </tr>
      `;
    }
  };

  // =========================================================================
  // TAB 3: BUSINESS NAME, VEHICLE NO, MOBILE NO & LO SHU GRID
  // =========================================================================
  window.runExtraNumerologyTools = function () {
    const E = ENG();
    const ownerName = (document.getElementById('toolsOwnerName')?.value || 'Owner').trim();
    const dob = document.getElementById('toolsOwnerDob')?.value || '1995-06-15';
    const bizName = (document.getElementById('toolsBizName')?.value || '').trim();
    const vehNo   = (document.getElementById('toolsVehNo')?.value || '').trim();
    const mobNo   = (document.getElementById('toolsMobNo')?.value || '').trim();

    const loShu = E.computeLoShuGrid(dob);
    const dobInfo = loShu.dobInfo;

    // Owner summary
    const sumEl = document.getElementById('toolsOwnerSummary');
    if (sumEl) {
      sumEl.innerHTML = `
        <div class="stat-box"><div class="lbl">Birth No (பிறவி)</div><div class="val">${dobInfo.birthNum} (${esc(dobInfo.birthProfile.planetTa)})</div></div>
        <div class="stat-box"><div class="lbl">Destiny No (விதி)</div><div class="val">${dobInfo.destinyNum} (${esc(dobInfo.destinyProfile.planetTa)})</div></div>
      `;
    }

    // Lo Shu 3x3 grid (order: 4 9 2 / 3 5 7 / 8 1 6)
    const ORDER = [4, 9, 2, 3, 5, 7, 8, 1, 6];
    const gridEl = document.getElementById('loShuGridContainer');
    if (gridEl) {
      gridEl.innerHTML = ORDER.map(n => {
        const cnt = loShu.counts[n] || 0;
        const pName = E.NUMBER_PROFILES[n]?.planetTa || '';
        return `
          <div class="loshu-cell ${cnt === 0 ? 'missing' : ''}">
            <span class="slot-num">${n}</span>
            <span class="digits">${cnt > 0 ? String(n).repeat(Math.min(4, cnt)) : '—'}</span>
            <span class="planet-sm">${esc(pName)}</span>
          </div>
        `;
      }).join('');
    }

    const planesEl = document.getElementById('loShuPlanesBox');
    if (planesEl) {
      planesEl.innerHTML = loShu.strongPlanes.length
        ? `<div style="font-size:12px; font-weight:900; color:#166534; margin-bottom:5px;">⭐ Active Yoga / Success Planes:</div>` +
          loShu.strongPlanes.map(p => `<div style="background:#ecfdf5; border:1px solid #86efac; border-radius:8px; padding:6px 9px; margin-bottom:5px; font-size:12px;"><strong>${esc(p.nameTa)}</strong> (${p.nums.join('-')}) — ${esc(p.descTa)}</div>`).join('')
        : `<div style="font-size:12px; color:#64748b;">No complete 3-digit plane; check missing number remedies below.</div>`;
    }

    const missEl = document.getElementById('loShuMissingBox');
    if (missEl) {
      missEl.innerHTML = loShu.missing.length
        ? `<div style="font-size:12px; font-weight:900; color:#92400e; margin-bottom:5px;">🔧 Missing Numbers &amp; Simple Remedies:</div>` +
          loShu.missing.map(m => `<div style="background:#fffbeb; border:1px solid #fcd34d; border-radius:8px; padding:6px 9px; margin-bottom:4px; font-size:11.5px;"><strong>Missing ${m.num}:</strong> ${esc(m.ta)}</div>`).join('')
        : `<div class="badge badge-excellent">⭐ All 9 Lo Shu Numbers Present!</div>`;
    }

    // Business Name
    const bizRes = bizName ? E.evaluateNameForDob(bizName, dobInfo) : null;
    const bizTweaks = bizName ? E.suggestLuckySpellings(bizName, '', dobInfo, 6) : [];
    const bizEl = document.getElementById('toolsBizResult');
    if (bizEl) {
      if (!bizRes || !bizRes.total) {
        bizEl.innerHTML = `<div style="font-size:12px; color:#64748b;">Enter a shop or business name to evaluate Chaldean luck.</div>`;
      } else {
        bizEl.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
            <div style="font-size:15px; font-weight:900; color:#7f1d1d;">Total: ${bizRes.total} → Single Digit: ${bizRes.single}</div>
            <span class="badge badge-${bizRes.tier}">${esc(bizRes.verdictTa)}</span>
          </div>
          <div style="font-size:12.5px; color:#334155; margin-bottom:8px;">${esc(bizRes.noteTa)} (${esc(bizRes.noteEn)})</div>
          ${bizTweaks.length ? `<div style="font-size:11.5px; font-weight:800; color:#065f46; margin-bottom:4px;">✨ Lucky Business Spelling Ideas:</div><div style="display:flex; flex-wrap:wrap; gap:5px;">${bizTweaks.map(t => `<span class="badge badge-excellent">${esc(t.name)} (${t.total}→${t.single})</span>`).join('')}</div>` : ''}
        `;
      }
    }

    // Vehicle Number
    const vehRes = vehNo ? E.analyzeVehicleNumber(vehNo, dob) : null;
    const vehEl = document.getElementById('toolsVehResult');
    if (vehEl) {
      if (!vehRes) {
        vehEl.innerHTML = `<div style="font-size:12px; color:#64748b;">Enter a vehicle number plate (e.g. TN 01 AB 4567).</div>`;
      } else {
        vehEl.innerHTML = `
          <div class="row-2">
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:9px; padding:9px 11px;">
              <div style="font-size:11px; font-weight:800; color:#64748b;">Full Plate (${esc(vehRes.clean)})</div>
              <div style="font-size:15px; font-weight:900; color:#0f172a; margin:3px 0;">Total: ${vehRes.fullChal.total} → ${vehRes.fullChal.single}</div>
              <span class="badge badge-${vehRes.fullEval.tier}">${esc(vehRes.fullEval.verdictTa)}</span>
            </div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:9px; padding:9px 11px;">
              <div style="font-size:11px; font-weight:800; color:#64748b;">Last 4 Digits (${esc(vehRes.last4 || '-')})</div>
              <div style="font-size:15px; font-weight:900; color:#0f172a; margin:3px 0;">Total: ${vehRes.last4Sum} → ${vehRes.last4Single}</div>
              <span class="badge badge-${vehRes.last4Eval.tier}">${esc(vehRes.last4Eval.verdictTa)}</span>
            </div>
          </div>
        `;
      }
    }

    // Mobile Number
    const mobRes = mobNo ? E.analyzeMobileNumber(mobNo, dob) : null;
    const mobEl = document.getElementById('toolsMobResult');
    if (mobEl) {
      if (!mobRes) {
        mobEl.innerHTML = `<div style="font-size:12px; color:#64748b;">Enter a 10-digit mobile number to analyze luck &amp; business vibration.</div>`;
      } else {
        mobEl.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
            <div style="font-size:15px; font-weight:900; color:#7f1d1d;">Total: ${mobRes.total} → Single Digit: ${mobRes.single}</div>
            <span class="badge badge-${mobRes.eval.tier}">${esc(mobRes.eval.verdictTa)}</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:6px; font-size:11.5px;">
            <span class="badge ${mobRes.has5 ? 'badge-pass' : 'badge-medium'}">${mobRes.has5 ? '✅ Digit 5 Present (Business Flow)' : 'ℹ️ No Digit 5'}</span>
            <span class="badge ${mobRes.has6 ? 'badge-pass' : 'badge-medium'}">${mobRes.has6 ? '✅ Digit 6 Present (Luxury/Clients)' : 'ℹ️ No Digit 6'}</span>
            ${mobRes.has8Many ? '<span class="badge badge-avoid">⚠️ Too many 8s (Slows progress)</span>' : '<span class="badge badge-pass">✅ Balanced 8 count</span>'}
          </div>
        `;
      }
    }

    lastToolsReport = { ownerName, dob, loShu, bizName, bizRes, bizTweaks, vehNo, vehRes, mobNo, mobRes };
  };

  // =========================================================================
  // ROYAL A4 CANVAS -> PDF / PRINT & WHATSAPP PNG EXPORTERS (100% OFFLINE!)
  // =========================================================================
  function createRoyalCanvas(W, H, headerTitleTa, headerTitleEn) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, W, H);

    // Double royal border
    ctx.strokeStyle = '#7f1d1d'; ctx.lineWidth = 6;
    ctx.strokeRect(22, 22, W - 44, H - 44);
    ctx.strokeStyle = '#d97706'; ctx.lineWidth = 2;
    ctx.strokeRect(32, 32, W - 64, H - 64);

    // Top banner
    const grad = ctx.createLinearGradient(34, 34, W - 34, 155);
    grad.addColorStop(0, '#450a0a');
    grad.addColorStop(0.5, '#7f1d1d');
    grad.addColorStop(1, '#9a3412');
    ctx.fillStyle = grad;
    ctx.fillRect(34, 34, W - 68, 126);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde047';
    ctx.font = '900 28px "Nirmala UI", "NotoSansTamilLocal", Arial, sans-serif';
    ctx.fillText(branding.name || DEFAULT_BRANDING.name, W / 2, 70);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 24px "Nirmala UI", "NotoSansTamilLocal", Arial, sans-serif';
    ctx.fillText(headerTitleTa, W / 2, 108);

    ctx.fillStyle = '#fde68a';
    ctx.font = '700 16px "Nirmala UI", "Segoe UI", Arial, sans-serif';
    ctx.fillText(headerTitleEn, W / 2, 138);

    // Footer bar
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(34, H - 76, W - 68, 42);
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5;
    ctx.strokeRect(34, H - 76, W - 68, 42);
    ctx.fillStyle = '#7f1d1d';
    ctx.font = '800 16px "Nirmala UI", "NotoSansTamilLocal", Arial, sans-serif';
    ctx.fillText([branding.name || DEFAULT_BRANDING.name, branding.address, branding.phone].filter(Boolean).join(' • '), W / 2, H - 55);

    return { canvas: c, ctx };
  }

  function downloadCanvasAsPDF(canvas, filename, printNow = false) {
    const jsPDFCtor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
    if (printNow) {
      const url = canvas.toDataURL('image/png');
      const w = window.open('', '_blank', 'width=900,height=1100');
      if (w) {
        w.document.write(`<!DOCTYPE html><html><head><title>${esc(filename)}</title><style>@page{size:A4 portrait;margin:0;}body{margin:0;text-align:center;}img{width:210mm;height:297mm;object-fit:contain;display:block;}</style></head><body><img src="${url}" onload="window.print();"></body></html>`);
        w.document.close();
        return;
      }
    }
    const pdf = new jsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', 0, 0, 210, 297);
    pdf.save(filename);
  }

  function downloadCanvasAsPNG(canvas, filename) {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function buildBabyReportCanvas(isWhatsApp = false) {
    const r = lastBabyReport;
    if (!r) return null;
    const W = isWhatsApp ? 1080 : 1240;
    const H = isWhatsApp ? 1620 : 1754;
    const { canvas, ctx } = createRoyalCanvas(W, H, 'குழந்தை பெயர் & எண் கணித அறிக்கை', 'BABY NAMING & CHALDEAN NUMEROLOGY REPORT');

    let y = 185;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    // Birth details box
    ctx.fillStyle = '#fffbeb'; ctx.fillRect(52, y, W - 104, 150);
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.strokeRect(52, y, W - 104, 150);

    ctx.fillStyle = '#7f1d1d'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    const gTxt = r.gender === 'B' ? 'ஆண் குழந்தை (Baby Boy)' : 'பெண் குழந்தை (Baby Girl)';
    ctx.fillText(`👶 ${gTxt}${r.parentsRef ? '  •  ' + r.parentsRef : ''}`, 72, y + 16);

    ctx.fillStyle = '#0f172a'; ctx.font = '700 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`பிறந்த தேதி / DOB : ${fmtDateNice(r.dob)}     நேரம் / Time : ${formatTimeTo12h(r.tob)}     ஊர் : ${r.place}`, 72, y + 52);
    ctx.fillText(`ராசி (Rasi) : ${r.rasiObj.ta} (${r.rasiObj.en})     நட்சத்திரம் : ${r.nakObj.ta} - பாதம் ${r.pada}`, 72, y + 84);
    ctx.fillText(`பிறவி எண் : ${r.dobInfo.birthNum} (${r.dobInfo.birthProfile.planetTa})     விதி எண் : ${r.dobInfo.destinyNum} (${r.dobInfo.destinyProfile.planetTa})     Initial : ${r.fInit || '-'}`, 72, y + 116);
    y += 170;

    // Starting Letters Highlight Box
    ctx.fillStyle = '#ecfdf5'; ctx.fillRect(52, y, W - 104, 108);
    ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2; ctx.strokeRect(52, y, W - 104, 108);
    ctx.fillStyle = '#065f46'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`★ நட்சத்திரப்படி பெயர் முதல் எழுத்துக்கள் (Lucky Starting Syllables — Pada ${r.pada}):`, 72, y + 14);
    ctx.fillStyle = '#047857'; ctx.font = '900 24px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    const exactSyl = `${r.nakObj.padasTa[r.pada - 1]} (${r.nakObj.padasEn[r.pada - 1]})`;
    const allSyl = r.nakObj.padasTa.map((t, i) => `${t} (${r.nakObj.padasEn[i]})`).join('  •  ');
    ctx.fillText(`முக்கிய எழுத்து (Pada ${r.pada}): ${exactSyl}`, 72, y + 46);
    ctx.fillStyle = '#1e293b'; ctx.font = '700 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`அனைத்து 4 பாத எழுத்துக்கள்: ${allSyl}`, 72, y + 79);
    y += 126;

    // Lucky Numbers & Traits
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(52, y, W - 104, 128);
    ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1.5; ctx.strokeRect(52, y, W - 104, 128);
    ctx.fillStyle = '#166534'; ctx.font = '900 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`⭐ அதிர்ஷ்ட பெயர் எண்கள் (Lucky Chaldean Totals):  ${r.dobInfo.luckyCompounds.slice(0, 14).join(', ')}`, 72, y + 14);
    ctx.fillStyle = '#991b1b'; ctx.font = '800 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`⚠️ தவிர்க்க வேண்டிய எண்கள் (Avoid):  ${r.dobInfo.avoidCompounds.slice(0, 11).join(', ')}`, 72, y + 44);
    ctx.fillStyle = '#334155'; ctx.font = '700 16px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`🎨 Lucky Colors: ${r.dobInfo.birthProfile.luckyColors}   •   📅 Days: ${r.dobInfo.birthProfile.luckyDays}`, 72, y + 74);
    ctx.fillText(`💎 Lucky Gem: ${r.dobInfo.birthProfile.luckyGem}`, 72, y + 100);
    y += 148;

    // Suggested / Shortlisted Names Table
    const listToPrint = babyShortlist.length
      ? [...babyShortlist.map(s => ({ en: s.en, ta: s.ta, withInit: s.full, meaning: s.meaning, total: s.total, single: s.single, star: true })), ...(r.topSuggestions || []).filter(x => !babyShortlist.some(s => s.en.toLowerCase() === x.en.toLowerCase())).map(x => ({ en: x.en, ta: x.ta, withInit: x.withInit, meaning: x.meaning, total: x.ev.total, single: x.ev.single, star: false }))]
      : (r.topSuggestions || []).map(x => ({ en: x.en, ta: x.ta, withInit: x.withInit, meaning: x.meaning, total: x.ev.total, single: x.ev.single, star: false }));

    const maxRows = isWhatsApp ? 16 : 20;
    const rows = listToPrint.slice(0, maxRows);

    ctx.fillStyle = '#7f1d1d'; ctx.font = '900 21px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`📋 பரிந்துரைக்கப்பட்ட அதிர்ஷ்ட பெயர்கள் (Top Suggested Lucky Baby Names)`, 52, y);
    y += 32;

    const colX = [52, 100, 395, 650, 910, W - 52];
    const rowH = 44;
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(52, y, W - 104, rowH);
    ctx.strokeStyle = '#d97706'; ctx.lineWidth = 1.5; ctx.strokeRect(52, y, W - 104, rowH);
    ctx.fillStyle = '#7f1d1d'; ctx.font = '900 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    const heads = ['#', 'Name (With Initial)', 'தமிழ் பெயர்', 'Meaning', 'Chaldean'];
    heads.forEach((h, i) => ctx.fillText(h, colX[i] + 8, y + 12));
    y += rowH;

    rows.forEach((item, idx) => {
      ctx.fillStyle = item.star ? '#fef9c3' : (idx % 2 === 1 ? '#f8fafc' : '#ffffff');
      ctx.fillRect(52, y, W - 104, rowH);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1; ctx.strokeRect(52, y, W - 104, rowH);
      ctx.fillStyle = '#0f172a'; ctx.font = '800 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(item.star ? '★' : String(idx + 1), colX[0] + 10, y + 12);
      ctx.fillText(item.withInit.slice(0, 22), colX[1] + 8, y + 12);
      ctx.fillStyle = '#7f1d1d';
      ctx.fillText(item.ta.slice(0, 18), colX[2] + 8, y + 12);
      ctx.fillStyle = '#475569'; ctx.font = '700 15px "Nirmala UI", "Segoe UI", sans-serif';
      ctx.fillText(item.meaning.slice(0, 26), colX[3] + 8, y + 14);
      ctx.fillStyle = '#047857'; ctx.font = '900 17px "Segoe UI", Arial, sans-serif';
      ctx.fillText(`${item.total} → ${item.single}`, colX[4] + 10, y + 12);
      y += rowH;
    });

    return canvas;
  }

  window.exportBabyReportPDF = function (printNow) {
    const c = buildBabyReportCanvas(false);
    if (!c) return;
    downloadCanvasAsPDF(c, `Baby_Naming_Numerology_${lastBabyReport.dob}.pdf`, printNow);
    showToast(printNow ? '🖨️ Opening A4 Baby Naming Report for Print...' : '✅ Downloaded A4 Baby Naming PDF!');
  };

  window.exportBabyWhatsAppPNG = function () {
    const c = buildBabyReportCanvas(true);
    if (!c) return;
    downloadCanvasAsPNG(c, `Baby_Naming_WhatsApp_${lastBabyReport.dob}.png`);
    showToast('📱 Downloaded WhatsApp Baby Naming Image (PNG)!');
  };

  function buildPoruthamReportCanvas(isWhatsApp = false) {
    const p = lastPoruthamReport;
    if (!p) return null;
    const W = isWhatsApp ? 1080 : 1240;
    const H = isWhatsApp ? 1680 : 1754;
    const { canvas, ctx } = createRoyalCanvas(W, H, 'திருமணப் பொருத்தம் (பத்து பொருத்தம் அறிக்கை)', 'BRIDE & GROOM JATHAGA PORUTHAM REPORT');
    const res = p.res;

    let y = 180;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';

    // Bride & Groom Summary Box
    const halfW = (W - 118) / 2;
    ctx.fillStyle = '#fdf2f8'; ctx.fillRect(52, y, halfW, 114);
    ctx.strokeStyle = '#ec4899'; ctx.lineWidth = 2; ctx.strokeRect(52, y, halfW, 114);
    ctx.fillStyle = '#9d174d'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`👰 பெண் (Bride): ${p.brideName}`, 68, y + 12);
    ctx.fillStyle = '#0f172a'; ctx.font = '700 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`ராசி: ${res.brideRasi.ta}  •  நட்சத்திரம்: ${res.brideNak.ta}`, 68, y + 46);
    ctx.fillStyle = '#475569'; ctx.font = '700 15px "Segoe UI", sans-serif';
    ctx.fillText(p.bMeta, 68, y + 78);

    const gx = 52 + halfW + 14;
    ctx.fillStyle = '#eff6ff'; ctx.fillRect(gx, y, halfW, 114);
    ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2; ctx.strokeRect(gx, y, halfW, 114);
    ctx.fillStyle = '#1e40af'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`🤵 ஆண் (Groom): ${p.groomName}`, gx + 16, y + 12);
    ctx.fillStyle = '#0f172a'; ctx.font = '700 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`ராசி: ${res.groomRasi.ta}  •  நட்சத்திரம்: ${res.groomNak.ta}`, gx + 16, y + 46);
    ctx.fillStyle = '#475569'; ctx.font = '700 15px "Segoe UI", sans-serif';
    ctx.fillText(p.gMeta, gx + 16, y + 78);
    y += 130;

    // Verdict Banner
    const vBg = res.verdictTier === 'excellent' ? '#ecfdf5' : (res.verdictTier === 'good' ? '#eff6ff' : '#fef2f2');
    const vBr = res.verdictTier === 'excellent' ? '#10b981' : (res.verdictTier === 'good' ? '#3b82f6' : '#ef4444');
    const vFg = res.verdictTier === 'excellent' ? '#065f46' : (res.verdictTier === 'good' ? '#1e3a8a' : '#991b1b');
    ctx.fillStyle = vBg; ctx.fillRect(52, y, W - 104, 90);
    ctx.strokeStyle = vBr; ctx.lineWidth = 2.5; ctx.strokeRect(52, y, W - 104, 90);
    ctx.fillStyle = vFg; ctx.font = '900 22px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`${res.verdictTa}`, 70, y + 16);
    ctx.font = '700 17px "Segoe UI", sans-serif';
    ctx.fillText(`Score: ${res.totalScore} / 10   •   Rajju: ${res.rajjuOk ? 'PASS' : 'FAIL'}   •   Vedhai: ${res.vedhaiOk ? 'PASS' : 'FAIL'}`, 70, y + 52);
    y += 106;

    // Side-by-side Rasi Charts if full mode
    if (p.brideJath && p.groomJath) {
      const c1 = document.createElement('canvas'); c1.width = 400; c1.height = 280;
      const c2 = document.createElement('canvas'); c2.width = 400; c2.height = 280;
      drawSouthIndianRasiChart(c1, p.brideJath, p.brideName);
      drawSouthIndianRasiChart(c2, p.groomJath, p.groomName);
      const cw = Math.min(440, halfW - 10);
      const ch = Math.round(cw * 0.70);
      ctx.drawImage(c1, 52 + (halfW - cw) / 2, y, cw, ch);
      ctx.drawImage(c2, gx + (halfW - cw) / 2, y, cw, ch);
      y += ch + 14;
    }

    // 10 Porutham Table
    const rowH = (p.brideJath && p.groomJath) ? 52 : 66;
    ctx.fillStyle = '#fef3c7'; ctx.fillRect(52, y, W - 104, 44);
    ctx.strokeStyle = '#d97706'; ctx.lineWidth = 1.5; ctx.strokeRect(52, y, W - 104, 44);
    ctx.fillStyle = '#7f1d1d'; ctx.font = '900 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText('#', 62, y + 12);
    ctx.fillText('பொருத்தம் (Porutham)', 105, y + 12);
    ctx.fillText('நிலை (Status)', 430, y + 12);
    ctx.fillText('விளக்கம் (Details)', 600, y + 12);
    y += 44;

    const stLabel = s => s === 'pass' ? '✅ உத்தமம்' : (s === 'medium' ? '🟡 மத்திமம்' : '❌ இல்லை');
    const stCol = s => s === 'pass' ? '#047857' : (s === 'medium' ? '#b45309' : '#b91c1c');
    res.rows.forEach((r, idx) => {
      ctx.fillStyle = r.priority ? '#fffbeb' : (idx % 2 === 1 ? '#f8fafc' : '#ffffff');
      ctx.fillRect(52, y, W - 104, rowH);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1; ctx.strokeRect(52, y, W - 104, rowH);
      ctx.fillStyle = '#0f172a'; ctx.font = '800 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(String(r.num), 64, y + 14);
      ctx.fillText(r.ta, 105, y + 12);
      ctx.fillStyle = stCol(r.status); ctx.font = '900 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(stLabel(r.status), 430, y + 14);
      ctx.fillStyle = '#334155'; ctx.font = '700 15px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(r.detailTa.slice(0, 48), 600, y + 15);
      y += rowH;
    });

    if (res.doshamMatchNoteTa) {
      y += 14;
      ctx.fillStyle = '#fffbeb'; ctx.fillRect(52, y, W - 104, 54);
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.5; ctx.strokeRect(52, y, W - 104, 54);
      ctx.fillStyle = '#7f1d1d'; ctx.font = '800 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(res.doshamMatchNoteTa, 68, y + 16);
    }

    return canvas;
  }

  window.exportPoruthamReportPDF = function (printNow) {
    const c = buildPoruthamReportCanvas(false);
    if (!c) return;
    downloadCanvasAsPDF(c, `Thirumana_Porutham_${lastPoruthamReport.brideName}_${lastPoruthamReport.groomName}.pdf`, printNow);
    showToast(printNow ? '🖨️ Opening A4 Porutham Report for Print...' : '✅ Downloaded A4 Thirumana Porutham PDF!');
  };

  window.exportPoruthamWhatsAppPNG = function () {
    const c = buildPoruthamReportCanvas(true);
    if (!c) return;
    downloadCanvasAsPNG(c, `Thirumana_Porutham_WhatsApp.png`);
    showToast('📱 Downloaded WhatsApp Porutham Image (PNG)!');
  };

  function buildToolsReportCanvas(isWhatsApp = false) {
    const t = lastToolsReport;
    if (!t) return null;
    const W = isWhatsApp ? 1080 : 1240;
    const H = isWhatsApp ? 1560 : 1754;
    const { canvas, ctx } = createRoyalCanvas(W, H, 'எண் கணித & லோஷு கட்ட அறிக்கை', 'CHALDEAN NUMEROLOGY, BUSINESS, VEHICLE, MOBILE & LO SHU REPORT');
    const di = t.loShu.dobInfo;
    let y = 185;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';

    ctx.fillStyle = '#fffbeb'; ctx.fillRect(52, y, W - 104, 108);
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.strokeRect(52, y, W - 104, 108);
    ctx.fillStyle = '#7f1d1d'; ctx.font = '900 22px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`👤 ${t.ownerName}   •   DOB: ${fmtDateNice(t.dob)}`, 72, y + 16);
    ctx.fillStyle = '#0f172a'; ctx.font = '800 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText(`பிறவி எண்: ${di.birthNum} (${di.birthProfile.planetTa})   •   விதி எண்: ${di.destinyNum} (${di.destinyProfile.planetTa})   •   Lucky Totals: ${di.luckyCompounds.slice(0, 10).join(', ')}`, 72, y + 58);
    y += 130;

    // Draw 3x3 Lo Shu Grid on Left + Planes/Remedies on Right
    const ORDER = [4, 9, 2, 3, 5, 7, 8, 1, 6];
    const gSize = 104;
    ORDER.forEach((n, idx) => {
      const r = Math.floor(idx / 3), cIdx = idx % 3;
      const gx = 60 + cIdx * (gSize + 8), gy = y + r * (gSize + 8);
      const cnt = t.loShu.counts[n] || 0;
      ctx.fillStyle = cnt > 0 ? '#fffbeb' : '#f1f5f9';
      ctx.fillRect(gx, gy, gSize, gSize);
      ctx.strokeStyle = cnt > 0 ? '#d97706' : '#cbd5e1'; ctx.lineWidth = 2;
      ctx.strokeRect(gx, gy, gSize, gSize);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = cnt > 0 ? '#7f1d1d' : '#94a3b8';
      ctx.font = cnt > 0 ? '900 30px Arial, sans-serif' : '700 20px Arial, sans-serif';
      ctx.fillText(cnt > 0 ? String(n).repeat(Math.min(4, cnt)) : '—', gx + gSize / 2, gy + gSize / 2);
    });

    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const rx = 420;
    let ry = y;
    ctx.fillStyle = '#065f46'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText('⭐ Lo Shu Strong Planes:', rx, ry); ry += 32;
    ctx.fillStyle = '#1e293b'; ctx.font = '700 17px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    (t.loShu.strongPlanes.length ? t.loShu.strongPlanes.slice(0, 5) : [{ nameTa: 'Balanced chart — follow remedies below' }]).forEach(p => {
      ctx.fillText('• ' + p.nameTa, rx, ry); ry += 28;
    });
    ry += 10;
    ctx.fillStyle = '#92400e'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    ctx.fillText('🔧 Missing Numbers:', rx, ry); ry += 30;
    ctx.fillStyle = '#334155'; ctx.font = '700 16px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
    t.loShu.missing.slice(0, 5).forEach(m => {
      ctx.fillText(`• ${m.num}: ${m.ta.slice(0, 48)}`, rx, ry); ry += 26;
    });
    y += 360;

    // Business, Vehicle, Mobile cards
    const sections = [
      t.bizRes ? { title: `🏢 Business / Shop Name: ${t.bizName}`, line1: `Chaldean Total: ${t.bizRes.total} → ${t.bizRes.single}   •   ${t.bizRes.verdictTa}`, line2: t.bizRes.noteTa } : null,
      t.vehRes ? { title: `🚗 Vehicle Number: ${t.vehRes.clean}`, line1: `Full Plate: ${t.vehRes.fullChal.total} → ${t.vehRes.fullChal.single} (${t.vehRes.fullEval.verdictTa})`, line2: `Last 4 Digits (${t.vehRes.last4}): ${t.vehRes.last4Sum} → ${t.vehRes.last4Single} (${t.vehRes.last4Eval.verdictTa})` } : null,
      t.mobRes ? { title: `📱 Mobile Number: ${t.mobRes.digits}`, line1: `Total: ${t.mobRes.total} → ${t.mobRes.single}   •   ${t.mobRes.eval.verdictTa}`, line2: `Digit 5: ${t.mobRes.has5 ? 'Yes' : 'No'}   •   Digit 6: ${t.mobRes.has6 ? 'Yes' : 'No'}` } : null
    ].filter(Boolean);

    sections.forEach(sec => {
      ctx.fillStyle = '#f8fafc'; ctx.fillRect(52, y, W - 104, 118);
      ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 2; ctx.strokeRect(52, y, W - 104, 118);
      ctx.fillStyle = '#1e3a8a'; ctx.font = '900 20px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(sec.title, 72, y + 16);
      ctx.fillStyle = '#0f172a'; ctx.font = '800 18px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(sec.line1, 72, y + 50);
      ctx.fillStyle = '#475569'; ctx.font = '700 16px "Nirmala UI", "NotoSansTamilLocal", sans-serif';
      ctx.fillText(sec.line2, 72, y + 82);
      y += 136;
    });

    return canvas;
  }

  window.exportToolsReportPDF = function (printNow) {
    const c = buildToolsReportCanvas(false);
    if (!c) return;
    downloadCanvasAsPDF(c, `Numerology_LoShu_${lastToolsReport.ownerName || 'Report'}.pdf`, printNow);
    showToast(printNow ? '🖨️ Opening Numerology A4 Report for Print...' : '✅ Downloaded Numerology A4 PDF!');
  };

  window.exportToolsWhatsAppPNG = function () {
    const c = buildToolsReportCanvas(true);
    if (!c) return;
    downloadCanvasAsPNG(c, `Numerology_LoShu_WhatsApp.png`);
    showToast('📱 Downloaded WhatsApp Numerology Image (PNG)!');
  };

  // =========================================================================
  // LOCAL CUSTOMER HISTORY (SAVED 100% OFFLINE ON PC)
  // =========================================================================
  function getHistoryList() {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) {}
    return [];
  }

  function saveHistoryList(list) {
    try { localStorage.setItem(STORAGE_HISTORY, JSON.stringify(list.slice(0, 300))); } catch (e) {}
  }

  window.saveCurrentBabyToHistory = function () {
    if (!lastBabyReport) return;
    const list = getHistoryList();
    list.unshift({
      id: 'h_' + Date.now(),
      date: new Date().toLocaleDateString('en-GB'),
      type: 'baby',
      summary: `${lastBabyReport.parentsRef || 'Baby'} (${lastBabyReport.gender === 'B' ? 'Boy' : 'Girl'}, ${fmtDateNice(lastBabyReport.dob)}, ${lastBabyReport.nakObj.ta})`,
      data: {
        dob: lastBabyReport.dob, tob: lastBabyReport.tob, place: lastBabyReport.place,
        gender: lastBabyReport.gender, fInit: lastBabyReport.fInit, mInit: lastBabyReport.mInit,
        parentsRef: lastBabyReport.parentsRef
      }
    });
    saveHistoryList(list);
    showToast('💾 Saved Baby Naming customer record offline!');
  };

  window.saveCurrentPoruthamToHistory = function () {
    if (!lastPoruthamReport) return;
    const list = getHistoryList();
    list.unshift({
      id: 'h_' + Date.now(),
      date: new Date().toLocaleDateString('en-GB'),
      type: 'porutham',
      summary: `${lastPoruthamReport.brideName} ❤️ ${lastPoruthamReport.groomName} (${lastPoruthamReport.res.totalScore}/10)`,
      data: {
        mode: poruthamMode,
        brideName: lastPoruthamReport.brideName, groomName: lastPoruthamReport.groomName,
        bDob: document.getElementById('porBrideDob')?.value, bTob: document.getElementById('porBrideTob')?.value, bPlace: document.getElementById('porBridePlace')?.value,
        gDob: document.getElementById('porGroomDob')?.value, gTob: document.getElementById('porGroomTob')?.value, gPlace: document.getElementById('porGroomPlace')?.value,
        bNak: document.getElementById('porBrideNakSel')?.value, bRasi: document.getElementById('porBrideRasiSel')?.value,
        gNak: document.getElementById('porGroomNakSel')?.value, gRasi: document.getElementById('porGroomRasiSel')?.value
      }
    });
    saveHistoryList(list);
    showToast('💾 Saved Bride & Groom Porutham record offline!');
  };

  window.renderCustomerHistoryTable = function () {
    const tbody = document.getElementById('customerHistoryTbody');
    const cntEl = document.getElementById('lblHistCount');
    if (!tbody) return;
    const q = (document.getElementById('histSearchInput')?.value || '').trim().toLowerCase();
    const list = getHistoryList();
    if (cntEl) cntEl.textContent = String(list.length);
    const filtered = q ? list.filter(x => x.summary.toLowerCase().includes(q) || x.date.includes(q)) : list;
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:18px; color:#64748b;">No saved customer records yet. Click <strong>💾 Save Customer Record</strong> on any tab!</td></tr>`;
      return;
    }
    tbody.innerHTML = filtered.map(item => `
      <tr>
        <td style="white-space:nowrap; font-size:12px;">${esc(item.date)}</td>
        <td><span class="badge ${item.type === 'baby' ? 'badge-good' : 'badge-excellent'}">${item.type === 'baby' ? '👶 Baby' : '💑 Porutham'}</span></td>
        <td style="font-weight:800;">${esc(item.summary)}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn btn-blue btn-sm" onclick="reopenHistoryRecord('${item.id}')">📂 Open</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="deleteHistoryRecord('${item.id}')">🗑️</button>
        </td>
      </tr>
    `).join('');
  };

  window.reopenHistoryRecord = function (id) {
    const item = getHistoryList().find(x => x.id === id);
    if (!item) return;
    if (item.type === 'baby') {
      const d = item.data;
      document.getElementById('babyDob').value = d.dob || '2026-08-15';
      document.getElementById('babyTob').value = d.tob || '09:30';
      document.getElementById('babyPlace').value = d.place || 'Salem';
      document.getElementById('babyGender').value = d.gender || 'B';
      document.getElementById('babyFatherInit').value = d.fInit || '';
      document.getElementById('babyMotherInit').value = d.mInit || '';
      document.getElementById('babyParentsRef').value = d.parentsRef || '';
      switchMainTab('baby');
      runBabyAnalysis();
    } else if (item.type === 'porutham') {
      const d = item.data;
      document.getElementById('porBrideName').value = d.brideName || '';
      document.getElementById('porGroomName').value = d.groomName || '';
      if (d.bDob) document.getElementById('porBrideDob').value = d.bDob;
      if (d.bTob) document.getElementById('porBrideTob').value = d.bTob;
      if (d.bPlace) document.getElementById('porBridePlace').value = d.bPlace;
      if (d.gDob) document.getElementById('porGroomDob').value = d.gDob;
      if (d.gTob) document.getElementById('porGroomTob').value = d.gTob;
      if (d.gPlace) document.getElementById('porGroomPlace').value = d.gPlace;
      switchMainTab('porutham');
      setPoruthamInputMode(d.mode || 'full');
    }
    showToast('📂 Reopened customer record!');
  };

  window.deleteHistoryRecord = function (id) {
    saveHistoryList(getHistoryList().filter(x => x.id !== id));
    renderCustomerHistoryTable();
  };

  window.clearAllCustomerHistory = function () {
    if (!confirm('Clear all saved customer history from this PC?')) return;
    saveHistoryList([]);
    renderCustomerHistoryTable();
    showToast('🧹 Cleared customer history.');
  };

  // ---------------- BOOT ----------------
  window.addEventListener('DOMContentLoaded', () => {
    // When running inside the RAGAI Web Portal iframe, hide the duplicate local-only Gemini key box
    // (Portal Master Admin manages the Gemini key securely on the server) and update header badge cleanly.
    if (isEmbeddedInPortalIframe()) {
      const localKeyBox = document.getElementById('localGeminiKeyCard');
      if (localKeyBox) localKeyBox.style.display = 'none';
      const hdr = document.querySelector('.app-header');
      if (hdr) hdr.style.display = 'none';
    } else {
      const keyInp = document.getElementById('setLocalGeminiKey');
      if (keyInp) {
        try { keyInp.value = localStorage.getItem(STORAGE_LOCAL_GEMINI_KEY) || ''; } catch (e) {}
      }
    }
    applyBrandingToUI();
    populateOfflinePlacesAndDropdowns();
    runBabyAnalysis();
    runPoruthamAnalysis();
    runExtraNumerologyTools();
    loadSharedOnlineBabyNames();
  });
})();
