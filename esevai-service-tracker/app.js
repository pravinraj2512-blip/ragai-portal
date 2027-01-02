/* ==========================================================================
   RAGAI e-Sevai & Computer Shop Service Tracker — Local Prototype
   - User-owned Google Sheet sync via Google Apps Script (LockService safe)
   - Multi-PC safe (unique Entry_ID + row-level upsert + auto polling + offline queue)
   - Priority sorting: Overdue -> Due Today -> Upcoming -> Pending -> Completed (bottom)
   ========================================================================== */

(function () {
  'use strict';

  // Detect RAGAI Portal launch parameters (?portal=1&uid=...&name=... or injected __RAGAI_PORTAL_CTX__)
  const _urlParams = new URLSearchParams(window.location.search || '');
  const _injCtx = (typeof window !== 'undefined' && window.__RAGAI_PORTAL_CTX__) || {};
  const PORTAL_CTX = {
    isPortal: Boolean(_injCtx.isPortal) || _urlParams.get('portal') === '1',
    userId: String(_injCtx.userId || _urlParams.get('uid') || '').trim(),
    userName: String(_injCtx.userName || _urlParams.get('name') || '').trim(),
    apiOrigin: String(_injCtx.apiOrigin || '').trim()
  };
  const _uidSuffix = PORTAL_CTX.userId ? `_${PORTAL_CTX.userId.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';

  const STORAGE_KEYS = {
    entries: `ragai_tracker_entries_v1${_uidSuffix}`,
    services: `ragai_tracker_services_v1${_uidSuffix}`,
    expenses: `ragai_tracker_expenses_v1${_uidSuffix}`,
    categories: `ragai_tracker_categories_v1${_uidSuffix}`,
    queue: `ragai_tracker_sync_queue_v1${_uidSuffix}`,
    settings: `ragai_tracker_settings_v1${_uidSuffix}`
  };

  const DEFAULT_CATEGORIES = [
    'e-Sevai Certificates',
    'Revenue & Land',
    'ID Cards & PAN',
    'Photo & Print',
    'Bills & Banking',
    'Other'
  ];

  // Starter Tamil Nadu e-Sevai & Computer Shop services (fully editable)
  const STARTER_SERVICES = [
    { Service_ID: 'SVC-INCOME', Service_Name: 'Income Certificate (வருமானச் சான்றிதழ்)', Category: 'e-Sevai Certificates', Default_Price: 60, Default_Reminder_Days: 5, Active: 'Yes' },
    { Service_ID: 'SVC-COMM', Service_Name: 'Community Certificate (சாதிச் சான்றிதழ்)', Category: 'e-Sevai Certificates', Default_Price: 60, Default_Reminder_Days: 7, Active: 'Yes' },
    { Service_ID: 'SVC-NATIVITY', Service_Name: 'Nativity Certificate (இருப்பிடச் சான்றிதழ்)', Category: 'e-Sevai Certificates', Default_Price: 60, Default_Reminder_Days: 7, Active: 'Yes' },
    { Service_ID: 'SVC-FIRSTGRAD', Service_Name: 'First Graduate Certificate (முதல் பட்டதாரி)', Category: 'e-Sevai Certificates', Default_Price: 60, Default_Reminder_Days: 7, Active: 'Yes' },
    { Service_ID: 'SVC-LEGALHEIR', Service_Name: 'Legal Heir Certificate (வாரிசு சான்றிதழ்)', Category: 'e-Sevai Certificates', Default_Price: 100, Default_Reminder_Days: 15, Active: 'Yes' },
    { Service_ID: 'SVC-PATTA', Service_Name: 'Patta / Chitta Transfer (பட்டா / சிட்டா)', Category: 'Revenue & Land', Default_Price: 100, Default_Reminder_Days: 15, Active: 'Yes' },
    { Service_ID: 'SVC-RATION-APP', Service_Name: 'Smart Ration Card Apply / Correction', Category: 'ID Cards & PAN', Default_Price: 100, Default_Reminder_Days: 7, Active: 'Yes' },
    { Service_ID: 'SVC-PAN', Service_Name: 'New PAN Card / Correction (UTI / NSDL)', Category: 'ID Cards & PAN', Default_Price: 150, Default_Reminder_Days: 7, Active: 'Yes' },
    { Service_ID: 'SVC-VOTER', Service_Name: 'Voter ID Apply / Correction', Category: 'ID Cards & PAN', Default_Price: 60, Default_Reminder_Days: 10, Active: 'Yes' },
    { Service_ID: 'SVC-AADHAAR-PVC', Service_Name: 'Aadhaar PVC / Card Print', Category: 'ID Cards & PAN', Default_Price: 50, Default_Reminder_Days: 0, Active: 'Yes' },
    { Service_ID: 'SVC-SMART-PVC', Service_Name: 'Smart Ration Card PVC Print', Category: 'ID Cards & PAN', Default_Price: 50, Default_Reminder_Days: 0, Active: 'Yes' },
    { Service_ID: 'SVC-AGRISTACK', Service_Name: 'AgriStack Farmer ID Card', Category: 'ID Cards & PAN', Default_Price: 50, Default_Reminder_Days: 0, Active: 'Yes' },
    { Service_ID: 'SVC-PASSPORT', Service_Name: 'Passport Size Photo Sheet', Category: 'Photo & Print', Default_Price: 50, Default_Reminder_Days: 0, Active: 'Yes' },
    { Service_ID: 'SVC-JATHAGAM', Service_Name: 'Tamil Jathagam / Baby Naming Print', Category: 'Photo & Print', Default_Price: 100, Default_Reminder_Days: 0, Active: 'Yes' },
    { Service_ID: 'SVC-EBBILL', Service_Name: 'EB / Utility Bill / Online Payment', Category: 'Bills & Banking', Default_Price: 20, Default_Reminder_Days: 0, Active: 'Yes' }
  ];

  // Embedded Google Apps Script for 1-click Copy inside the Setup Wizard
  const GOOGLE_APPS_SCRIPT_CODE = `/**
 * RAGAI e-Sevai & Computer Shop Service Tracker — Google Sheets Sync Backend
 * Paste into Google Sheet -> Extensions -> Apps Script -> Deploy -> Web App
 * Execute as: Me | Who has access: Anyone
 * Auto-creates Service_Entries, Service_Catalog & Counters tabs
 * Auto-assigns Counter-1, Counter-2, Counter-3... uniquely for each PC
 */

const ENTRIES_SHEET = 'Service_Entries';
const CATALOG_SHEET = 'Service_Catalog';
const COUNTERS_SHEET = 'Counters';
const EXPENSES_SHEET = 'Shop_Expenses';

const ENTRY_HEADERS = [
  'Entry_ID', 'Date', 'Customer_Name', 'Mobile', 'Service_Name', 'App_Ref_No',
  'Total_Amount', 'Paid_Amount', 'Balance', 'Payment_Mode', 'Cash_Amount',
  'UPI_Amount', 'Status', 'Reminder_Date', 'Reminder_Time', 'Notes', 'Counter_PC',
  'Created_At', 'Updated_At', 'Completed_At'
];

const CATALOG_HEADERS = [
  'Service_ID', 'Service_Name', 'Category', 'Default_Price',
  'Default_Reminder_Days', 'Active', 'Updated_At', 'Status_URL'
];

const COUNTER_HEADERS = ['Device_ID', 'Counter_Name', 'First_Seen', 'Last_Seen'];
const EXPENSE_HEADERS = ['Expense_ID', 'Date', 'Title', 'Amount', 'Payment_Mode', 'Counter_PC', 'Notes', 'Created_At', 'Updated_At'];

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'ping';
  const deviceId = (e && e.parameter && e.parameter.deviceId) ? String(e.parameter.deviceId).trim() : '';
  try {
    ensureSheets_();
    if (action === 'pull') {
      let assignedCounter = '';
      if (deviceId) {
        const lock = LockService.getScriptLock();
        try {
          lock.waitLock(10000);
          assignedCounter = registerOrUpdateCounter_(deviceId, '', false);
        } finally {
          try { lock.releaseLock(); } catch (_) {}
        }
      }
      return jsonOut_({
        ok: true,
        sheetName: SpreadsheetApp.getActiveSpreadsheet().getName(),
        serverTime: new Date().toISOString(),
        assignedCounterName: assignedCounter,
        counters: readObjects_(COUNTERS_SHEET, COUNTER_HEADERS),
        entries: readObjects_(ENTRIES_SHEET, ENTRY_HEADERS),
        services: readObjects_(CATALOG_SHEET, CATALOG_HEADERS),
        expenses: readObjects_(EXPENSES_SHEET, EXPENSE_HEADERS)
      });
    }
    return jsonOut_({
      ok: true,
      app: 'RAGAI e-Sevai Service Tracker Sync',
      version: '1.1',
      sheetName: SpreadsheetApp.getActiveSpreadsheet().getName(),
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    ensureSheets_();
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);
    const action = payload.action || 'syncBatch';
    const deviceId = String(payload.deviceId || '').trim();
    const requestedCounterName = String(payload.counterName || '').trim();
    const explicitRename = Boolean(payload.explicitRename);

    let assignedCounter = '';
    if (deviceId) {
      assignedCounter = registerOrUpdateCounter_(deviceId, requestedCounterName, explicitRename);
    }

    let appliedCount = 0;
    if (action === 'registerCounter') {
      appliedCount = 1;
      if (payload.updateOldEntries && payload.oldCounterName && assignedCounter && payload.oldCounterName !== assignedCounter) {
        appliedCount += renameCounterInEntries_(String(payload.oldCounterName).trim(), assignedCounter);
      }
    } else if (action === 'upsertEntry' && payload.entry) {
      upsertRow_(ENTRIES_SHEET, ENTRY_HEADERS, 'Entry_ID', payload.entry);
      appliedCount = 1;
    } else if (action === 'deleteEntry' && payload.entryId) {
      deleteRow_(ENTRIES_SHEET, 'Entry_ID', payload.entryId);
      appliedCount = 1;
    } else if (action === 'upsertService' && payload.service) {
      upsertRow_(CATALOG_SHEET, CATALOG_HEADERS, 'Service_ID', payload.service);
      appliedCount = 1;
    } else if (action === 'deleteService' && payload.serviceId) {
      deleteRow_(CATALOG_SHEET, 'Service_ID', payload.serviceId);
      appliedCount = 1;
    } else if (action === 'syncBatch' && Array.isArray(payload.ops)) {
      payload.ops.forEach(function (op) {
        if (!op || !op.type) return;
        if (op.type === 'upsertEntry' && op.data) {
          upsertRow_(ENTRIES_SHEET, ENTRY_HEADERS, 'Entry_ID', op.data);
          appliedCount++;
        } else if (op.type === 'deleteEntry' && op.id) {
          deleteRow_(ENTRIES_SHEET, 'Entry_ID', op.id);
          appliedCount++;
        } else if (op.type === 'upsertService' && op.data) {
          upsertRow_(CATALOG_SHEET, CATALOG_HEADERS, 'Service_ID', op.data);
          appliedCount++;
        } else if (op.type === 'deleteService' && op.id) {
          deleteRow_(CATALOG_SHEET, 'Service_ID', op.id);
          appliedCount++;
        } else if (op.type === 'upsertExpense' && op.data) {
          upsertRow_(EXPENSES_SHEET, EXPENSE_HEADERS, 'Expense_ID', op.data);
          appliedCount++;
        } else if (op.type === 'deleteExpense' && op.id) {
          deleteRow_(EXPENSES_SHEET, 'Expense_ID', op.id);
          appliedCount++;
        }
      });
    }

    return jsonOut_({
      ok: true,
      appliedCount: appliedCount,
      assignedCounterName: assignedCounter,
      sheetName: SpreadsheetApp.getActiveSpreadsheet().getName(),
      serverTime: new Date().toISOString(),
      counters: readObjects_(COUNTERS_SHEET, COUNTER_HEADERS),
      entries: readObjects_(ENTRIES_SHEET, ENTRY_HEADERS),
      services: readObjects_(CATALOG_SHEET, CATALOG_HEADERS),
      expenses: readObjects_(EXPENSES_SHEET, EXPENSE_HEADERS)
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function ensureSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSingleSheet_(ss, ENTRIES_SHEET, ENTRY_HEADERS, '#1e3a8a');
  ensureSingleSheet_(ss, CATALOG_SHEET, CATALOG_HEADERS, '#065f46');
  ensureSingleSheet_(ss, COUNTERS_SHEET, COUNTER_HEADERS, '#4c1d95');
  ensureSingleSheet_(ss, EXPENSES_SHEET, EXPENSE_HEADERS, '#9a3412');
}

function ensureSingleSheet_(ss, name, headers, headerBg) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    const hr = sheet.getRange(1, 1, 1, headers.length);
    hr.setBackground(headerBg);
    hr.setFontColor('#ffffff');
    hr.setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
}

function registerOrUpdateCounter_(deviceId, requestedName, explicitRename) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(COUNTERS_SHEET);
  const nowIso = new Date().toISOString();
  const lastRow = sheet.getLastRow();
  const usedNames = {};
  let existingRow = -1;
  let existingName = '';

  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, COUNTER_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const rDev = String(rows[i][0] || '').trim();
      const rName = String(rows[i][1] || '').trim();
      if (rName) usedNames[rName.toLowerCase()] = true;
      if (rDev === deviceId) {
        existingRow = i + 2;
        existingName = rName;
      }
    }
  }

  if (existingRow > 0) {
    const finalName = (explicitRename && requestedName) ? requestedName : (existingName || 'Counter-1');
    sheet.getRange(existingRow, 2).setValue(finalName);
    sheet.getRange(existingRow, 4).setValue(nowIso);
    return finalName;
  }

  let assignedName = '';
  if (explicitRename && requestedName) {
    assignedName = requestedName;
  } else {
    let n = 1;
    while (usedNames['counter-' + n]) n++;
    assignedName = 'Counter-' + n;
  }
  sheet.appendRow([deviceId, assignedName, nowIso, nowIso]);
  return assignedName;
}

function renameCounterInEntries_(oldName, newName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ENTRIES_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const colIdx = ENTRY_HEADERS.indexOf('Counter_PC') + 1;
  const updIdx = ENTRY_HEADERS.indexOf('Updated_At') + 1;
  if (colIdx <= 0) return 0;
  const numRows = sheet.getLastRow() - 1;
  const counterRange = sheet.getRange(2, colIdx, numRows, 1);
  const counterVals = counterRange.getValues();
  const updRange = updIdx > 0 ? sheet.getRange(2, updIdx, numRows, 1) : null;
  const updVals = updRange ? updRange.getValues() : null;
  const nowIso = new Date().toISOString();
  let changed = 0;
  for (let i = 0; i < counterVals.length; i++) {
    if (String(counterVals[i][0] || '').trim() === oldName) {
      counterVals[i][0] = newName;
      if (updVals) updVals[i][0] = nowIso;
      changed++;
    }
  }
  if (changed > 0) {
    counterRange.setValues(counterVals);
    if (updRange && updVals) updRange.setValues(updVals);
  }
  return changed;
}

function readObjects_(sheetName, headers) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (!row[0]) continue;
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      let val = row[j];
      if (val instanceof Date) {
        if (headers[j] === 'Date' || headers[j] === 'Reminder_Date') {
          val = Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        } else if (headers[j] === 'Reminder_Time') {
          val = Utilities.formatDate(val, Session.getScriptTimeZone(), 'HH:mm');
        } else {
          val = val.toISOString();
        }
      }
      obj[headers[j]] = val;
    }
    out.push(obj);
  }
  return out;
}

function upsertRow_(sheetName, headers, idKey, obj) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const idVal = String(obj[idKey] || '').trim();
  if (!idVal) return;
  const rowValues = headers.map(function (h) {
    const v = obj[h];
    return (v === undefined || v === null) ? '' : v;
  });
  const lastRow = sheet.getLastRow();
  let targetRow = -1;
  if (lastRow >= 2) {
    const idCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < idCol.length; i++) {
      if (String(idCol[i][0]).trim() === idVal) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow > 0) {
    const updatedIdx = headers.indexOf('Updated_At');
    if (updatedIdx >= 0 && obj.Updated_At) {
      const existingUpdated = sheet.getRange(targetRow, updatedIdx + 1).getValue();
      const existingStr = (existingUpdated instanceof Date) ? existingUpdated.toISOString() : String(existingUpdated || '');
      if (existingStr && String(obj.Updated_At) < existingStr) return;
    }
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([rowValues]);
  } else {
    sheet.appendRow(rowValues);
  }
}

function deleteRow_(sheetName, idKey, idVal) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  const targetId = String(idVal || '').trim();
  const idCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = idCol.length - 1; i >= 0; i--) {
    if (String(idCol[i][0]).trim() === targetId) {
      sheet.deleteRow(i + 2);
      break;
    }
  }
}

function jsonOut_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}`;

  // Application State
  const state = {
    entries: [],
    services: [],
    expenses: [],
    counters: [],
    customCategories: [],
    queue: [],
    settings: {
      deviceId: '',
      sheetUrl: '',
      sheetName: '',
      shopName: '',
      ownerWhatsapp: '',
      waLang: 'ta',
      counterName: 'Counter-1',
      counterCustomRenamed: false,
      syncIntervalSec: 25,
      lastSyncAt: ''
    },
    ui: {
      paymentMode: 'Cash',
      statusMode: 'Pending',
      settleMode: 'Cash',
      waTemplate: 'receipt',
      statusFilter: 'all',
      periodFilter: 'all',
      serviceFilter: 'all',
      counterFilter: 'all',
      searchQuery: '',
      isSyncing: false,
      batchQueueIds: [],
      batchQueueIdx: 0
    },
    pollTimer: null
  };

  // ---------- DATE & FORMAT HELPERS ----------
  function getTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function addDaysStr(baseDateStr, days) {
    const parts = (baseDateStr || getTodayStr()).split('-').map(Number);
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + Number(days || 0));
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function diffDays(dateStrA, dateStrB) {
    if (!dateStrA || !dateStrB) return 0;
    const a = new Date(dateStrA + 'T00:00:00');
    const b = new Date(dateStrB + 'T00:00:00');
    return Math.round((a - b) / 86400000);
  }

  function getNowTimeStr() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function addMinutesToNowStr(mins) {
    const d = new Date(Date.now() + Number(mins || 0) * 60000);
    // Round up cleanly to nearest 5 minutes so AM/PM picker stays crisp
    const rem = d.getMinutes() % 5;
    if (rem !== 0) d.setMinutes(d.getMinutes() + (5 - rem));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  // Convert 12-hour AM/PM dropdowns <-> 24-hour "HH:MM" storage string
  function getTimePickerValue(hourId, minId, ampmId) {
    const hVal = document.getElementById(hourId).value;
    if (!hVal) return '';
    let h = Number(hVal);
    const m = String(document.getElementById(minId).value || '00').padStart(2, '0');
    const ampm = document.getElementById(ampmId).value || 'PM';
    if (ampm === 'AM') {
      h = h === 12 ? 0 : h;
    } else {
      h = h === 12 ? 12 : h + 12;
    }
    return `${String(h).padStart(2, '0')}:${m}`;
  }

  function setTimePickerValue(hourId, minId, ampmId, hhmm) {
    const hEl = document.getElementById(hourId);
    const mEl = document.getElementById(minId);
    const apEl = document.getElementById(ampmId);
    if (!hhmm || !/^\d{1,2}:\d{2}/.test(String(hhmm))) {
      hEl.value = '';
      mEl.value = '00';
      apEl.value = new Date().getHours() >= 12 ? 'PM' : 'AM';
      return;
    }
    const [hRaw, mRaw] = String(hhmm).split(':');
    let h24 = Number(hRaw);
    const mStr = String(mRaw).slice(0, 2).padStart(2, '0');
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;

    // Ensure exact minute option exists if loaded from an older custom minute
    if (!Array.from(mEl.options).some((o) => o.value === mStr)) {
      const opt = document.createElement('option');
      opt.value = mStr;
      opt.textContent = mStr;
      mEl.appendChild(opt);
    }
    hEl.value = String(h12);
    mEl.value = mStr;
    apEl.value = ampm;
  }

  function formatDisplayTime(hhmm) {
    if (!hhmm || !/^\d{1,2}:\d{2}/.test(String(hhmm))) return '';
    const [hRaw, mRaw] = String(hhmm).split(':');
    let h = Number(hRaw);
    const m = String(mRaw).slice(0, 2);
    if (isNaN(h)) return '';
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate) return '-';
    const parts = String(isoDate).slice(0, 10).split('-');
    if (parts.length !== 3) return isoDate;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${parts[2]} ${months[Number(parts[1]) - 1] || parts[1]} ${parts[0]}`;
  }

  function formatINR(num) {
    const n = Number(num) || 0;
    return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }

  function makeUniqueId(prefix) {
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `${prefix}-${stamp}-${rand}`;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, durationMs, actionOpts) {
    const el = document.getElementById('toast');
    el.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = msg;
    el.appendChild(span);

    if (actionOpts && actionOpts.label && typeof actionOpts.onClick === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action-btn';
      btn.textContent = actionOpts.label;
      btn.addEventListener('click', () => {
        el.classList.add('hidden');
        actionOpts.onClick();
      });
      el.appendChild(btn);
    }

    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), durationMs || (actionOpts ? 6000 : 2800));
  }

  // ---------- STORAGE & INITIAL SEEDING ----------
  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEYS.entries, JSON.stringify(state.entries));
      localStorage.setItem(STORAGE_KEYS.services, JSON.stringify(state.services));
      localStorage.setItem(STORAGE_KEYS.expenses, JSON.stringify(state.expenses));
      localStorage.setItem(STORAGE_KEYS.categories, JSON.stringify(state.customCategories));
      localStorage.setItem(STORAGE_KEYS.queue, JSON.stringify(state.queue));
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
    } catch (e) {
      console.error('LocalStorage save error:', e);
    }
  }

  function buildDemoEntries() {
    const today = getTodayStr();
    const yesterday = addDaysStr(today, -1);
    const twoDaysAgo = addDaysStr(today, -2);
    const inFourDays = addDaysStr(today, 4);
    const nowIso = new Date().toISOString();

    return [
      {
        Entry_ID: 'SRV-DEMO-001',
        Date: twoDaysAgo,
        Customer_Name: 'Murugan S (Demo)',
        Mobile: '9840123456',
        Service_Name: 'Income Certificate (வருமானச் சான்றிதழ்)',
        App_Ref_No: 'TN-5202612294412',
        Total_Amount: 60,
        Paid_Amount: 30,
        Balance: 30,
        Payment_Mode: 'Cash',
        Cash_Amount: 30,
        UPI_Amount: 0,
        Status: 'Pending',
        Reminder_Date: yesterday,
        Notes: 'Check VAO/RI approval on TN e-Sevai portal',
        Counter_PC: 'Counter-1',
        Created_At: nowIso,
        Updated_At: nowIso,
        Completed_At: ''
      },
      {
        Entry_ID: 'SRV-DEMO-002',
        Date: twoDaysAgo,
        Customer_Name: 'Karthik R (Demo)',
        Mobile: '9790112233',
        Service_Name: 'New PAN Card / Correction (UTI / NSDL)',
        App_Ref_No: 'NSDL-8841209341',
        Total_Amount: 150,
        Paid_Amount: 150,
        Balance: 0,
        Payment_Mode: 'UPI',
        Cash_Amount: 0,
        UPI_Amount: 150,
        Status: 'Pending',
        Reminder_Date: today,
        Reminder_Time: '16:00',
        Notes: 'Check e-PAN status & download PDF',
        Counter_PC: 'Counter-2',
        Created_At: nowIso,
        Updated_At: nowIso,
        Completed_At: ''
      },
      {
        Entry_ID: 'SRV-DEMO-003',
        Date: today,
        Customer_Name: 'Lakshmi Narayanan (Demo)',
        Mobile: '9444556677',
        Service_Name: 'Patta / Chitta Transfer (பட்டா / சிட்டா)',
        App_Ref_No: 'TN-202701017821',
        Total_Amount: 100,
        Paid_Amount: 50,
        Balance: 50,
        Payment_Mode: 'Cash',
        Cash_Amount: 50,
        UPI_Amount: 0,
        Status: 'Pending',
        Reminder_Date: inFourDays,
        Notes: 'Balance ₹50 to collect on delivery',
        Counter_PC: 'Counter-1',
        Created_At: nowIso,
        Updated_At: nowIso,
        Completed_At: ''
      },
      {
        Entry_ID: 'SRV-DEMO-004',
        Date: today,
        Customer_Name: 'Senthil Kumar (Demo)',
        Mobile: '9884009911',
        Service_Name: 'Passport Size Photo Sheet',
        App_Ref_No: 'WALKIN-101',
        Total_Amount: 50,
        Paid_Amount: 50,
        Balance: 0,
        Payment_Mode: 'UPI',
        Cash_Amount: 0,
        UPI_Amount: 50,
        Status: 'Completed',
        Reminder_Date: '',
        Notes: 'Delivered 4 Passport + 4 Stamp photos',
        Counter_PC: 'Counter-1',
        Created_At: nowIso,
        Updated_At: nowIso,
        Completed_At: nowIso
      }
    ];
  }

  function normalizeEntry(raw) {
    const total = Math.max(0, Number(raw.Total_Amount) || 0);
    const paid = Math.max(0, Number(raw.Paid_Amount) || 0);
    const balance = Math.max(0, total - paid);
    let mode = String(raw.Payment_Mode || (paid > 0 ? 'Cash' : 'Unpaid'));
    let cashAmt = Number(raw.Cash_Amount);
    let upiAmt = Number(raw.UPI_Amount);

    if (isNaN(cashAmt) || isNaN(upiAmt) || (cashAmt === 0 && upiAmt === 0 && paid > 0)) {
      if (mode === 'UPI') {
        cashAmt = 0;
        upiAmt = paid;
      } else if (mode === 'Cash') {
        cashAmt = paid;
        upiAmt = 0;
      } else if (mode === 'Unpaid') {
        cashAmt = 0;
        upiAmt = 0;
      } else {
        cashAmt = paid;
        upiAmt = 0;
      }
    }

    return {
      Entry_ID: String(raw.Entry_ID || makeUniqueId('SRV')),
      Date: String(raw.Date || getTodayStr()).slice(0, 10),
      Customer_Name: String(raw.Customer_Name || '').trim(),
      Mobile: String(raw.Mobile || '').trim(),
      Service_Name: String(raw.Service_Name || '').trim(),
      App_Ref_No: String(raw.App_Ref_No || '').trim(),
      Total_Amount: total,
      Paid_Amount: paid,
      Balance: balance,
      Payment_Mode: mode,
      Cash_Amount: cashAmt,
      UPI_Amount: upiAmt,
      Status: raw.Status === 'Completed' ? 'Completed' : 'Pending',
      Reminder_Date: raw.Reminder_Date ? String(raw.Reminder_Date).slice(0, 10) : '',
      Reminder_Time: raw.Reminder_Time ? String(raw.Reminder_Time).trim().slice(0, 5) : '',
      Notes: String(raw.Notes || '').trim(),
      Counter_PC: String(raw.Counter_PC || state.settings.counterName || 'Counter-1'),
      Created_At: String(raw.Created_At || new Date().toISOString()),
      Updated_At: String(raw.Updated_At || new Date().toISOString()),
      Completed_At: String(raw.Completed_At || '')
    };
  }

  function normalizeService(raw) {
    return {
      Service_ID: String(raw.Service_ID || makeUniqueId('SVC')),
      Service_Name: String(raw.Service_Name || '').trim(),
      Category: String(raw.Category || 'e-Sevai Certificates').trim(),
      Default_Price: Math.max(0, Number(raw.Default_Price) || 0),
      Default_Reminder_Days: Math.max(0, Number(raw.Default_Reminder_Days) || 0),
      Active: raw.Active === 'No' ? 'No' : 'Yes',
      Updated_At: String(raw.Updated_At || new Date().toISOString()),
      Status_URL: String(raw.Status_URL || '').trim()
    };
  }

  function normalizeExpense(raw) {
    return {
      Expense_ID: String(raw.Expense_ID || makeUniqueId('EXP')),
      Date: String(raw.Date || getTodayStr()).slice(0, 10),
      Title: String(raw.Title || '').trim(),
      Amount: Math.max(0, Math.round(Number(raw.Amount) || 0)),
      Payment_Mode: raw.Payment_Mode === 'UPI' ? 'UPI' : 'Cash',
      Counter_PC: String(raw.Counter_PC || state.settings.counterName || 'Counter-1'),
      Notes: String(raw.Notes || '').trim(),
      Created_At: String(raw.Created_At || new Date().toISOString()),
      Updated_At: String(raw.Updated_At || new Date().toISOString())
    };
  }

  function loadLocal() {
    try {
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || 'null');
      if (savedSettings && typeof savedSettings === 'object') {
        Object.assign(state.settings, savedSettings);
      }
      if (!state.settings.deviceId) {
        state.settings.deviceId = makeUniqueId('DEV');
      }

      const savedServices = JSON.parse(localStorage.getItem(STORAGE_KEYS.services) || 'null');
      if (Array.isArray(savedServices) && savedServices.length > 0) {
        state.services = savedServices.map(normalizeService);
      } else {
        state.services = STARTER_SERVICES.map(normalizeService);
      }

      const savedEntries = JSON.parse(localStorage.getItem(STORAGE_KEYS.entries) || 'null');
      if (Array.isArray(savedEntries)) {
        state.entries = savedEntries.map(normalizeEntry);
      } else {
        // In Live RAGAI Portal mode, start 100% clean (0 demo rows); in standalone local demo mode, seed 4 samples
        state.entries = PORTAL_CTX.isPortal ? [] : buildDemoEntries().map(normalizeEntry);
      }

      const savedQueue = JSON.parse(localStorage.getItem(STORAGE_KEYS.queue) || 'null');
      if (Array.isArray(savedQueue)) {
        state.queue = savedQueue;
      }

      const savedCats = JSON.parse(localStorage.getItem(STORAGE_KEYS.categories) || 'null');
      if (Array.isArray(savedCats)) {
        state.customCategories = savedCats.map((c) => String(c || '').trim()).filter(Boolean);
      }

      const savedExpenses = JSON.parse(localStorage.getItem(STORAGE_KEYS.expenses) || 'null');
      if (Array.isArray(savedExpenses)) {
        state.expenses = savedExpenses.map(normalizeExpense);
      }

      saveLocal();
    } catch (e) {
      console.error('Local load error:', e);
      state.services = STARTER_SERVICES.map(normalizeService);
      state.entries = buildDemoEntries().map(normalizeEntry);
    }
  }

  // ---------- PRIORITY SORTING ENGINE ----------
  // Core rule:
  //   0: Pending + Overdue reminder (pinned at VERY TOP, earliest overdue first)
  //   1: Pending + Due Today reminder
  //   2: Pending + Upcoming reminder (earliest due date first)
  //   3: Pending + No reminder set (newest entry first)
  //   4: Completed (ONLY moves down after completing! Newest completed first)
  function getPriorityInfo(entry, todayStr, nowTimeStr) {
    const nowTime = nowTimeStr || getNowTimeStr();
    if (entry.Status === 'Completed') {
      return { tier: 4, kind: 'completed', diff: 9999, timePassedToday: false };
    }
    if (entry.Reminder_Date) {
      const d = diffDays(entry.Reminder_Date, todayStr);
      if (d < 0) return { tier: 0, kind: 'overdue', diff: d, timePassedToday: false };
      if (d === 0) {
        if (entry.Reminder_Time && entry.Reminder_Time <= nowTime) {
          return { tier: 0, kind: 'overdue_today_time', diff: 0, timePassedToday: true };
        }
        return { tier: 1, kind: 'duetoday', diff: 0, timePassedToday: false };
      }
      return { tier: 2, kind: 'upcoming', diff: d, timePassedToday: false };
    }
    return { tier: 3, kind: 'pending', diff: 999, timePassedToday: false };
  }

  function sortEntriesByPriority(entries) {
    const todayStr = getTodayStr();
    const nowTime = getNowTimeStr();
    return [...entries].sort((a, b) => {
      const pa = getPriorityInfo(a, todayStr, nowTime);
      const pb = getPriorityInfo(b, todayStr, nowTime);
      if (pa.tier !== pb.tier) return pa.tier - pb.tier;

      // Within overdue (tier 0), due today (tier 1), or upcoming (tier 2): earliest Date + Time first!
      if (pa.tier === 0 || pa.tier === 1 || pa.tier === 2) {
        const keyA = `${a.Reminder_Date || '9999-99-99'} ${a.Reminder_Time || '23:59'}`;
        const keyB = `${b.Reminder_Date || '9999-99-99'} ${b.Reminder_Time || '23:59'}`;
        if (keyA !== keyB) return keyA < keyB ? -1 : 1;
      }
      // Within completed, newest completed/updated first
      if (pa.tier === 4) {
        const ca = a.Completed_At || a.Updated_At || a.Date;
        const cb = b.Completed_At || b.Updated_At || b.Date;
        return cb.localeCompare(ca);
      }
      // Fallback: newest created first
      return (b.Created_At || b.Date).localeCompare(a.Created_At || a.Date);
    });
  }

  // ---------- RAGAI PORTAL CLOUD LINK (AUTO-CONNECT SAME SHEET ON NEW PC) ----------
  function getPortalApiOrigin() {
    if (PORTAL_CTX.apiOrigin) return PORTAL_CTX.apiOrigin;
    if (window.location.protocol.startsWith('http')) return window.location.origin;
    return '';
  }

  let _cloudCfgPushTimer = null;
  function pushPortalUserTrackerConfig() {
    if (!PORTAL_CTX.isPortal || !PORTAL_CTX.userId) return;
    const origin = getPortalApiOrigin();
    if (!origin) return;
    clearTimeout(_cloudCfgPushTimer);
    _cloudCfgPushTimer = setTimeout(() => {
      fetch(`${origin}/api/tracker/user-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: PORTAL_CTX.userId,
          config: {
            sheetUrl: state.settings.sheetUrl || '',
            sheetName: state.settings.sheetName || '',
            shopName: state.settings.shopName || '',
            ownerWhatsapp: state.settings.ownerWhatsapp || ''
          }
        })
      }).catch(() => {});
    }, 300);
  }

  async function pullPortalUserTrackerConfig() {
    if (!PORTAL_CTX.isPortal || !PORTAL_CTX.userId) return false;
    const origin = getPortalApiOrigin();
    if (!origin) return false;
    try {
      const resp = await fetch(`${origin}/api/tracker/user-config?userId=${encodeURIComponent(PORTAL_CTX.userId)}&t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return false;
      const data = await resp.json();
      const cfg = data && data.config;
      if (!cfg || typeof cfg !== 'object') return false;

      let changed = false;
      if (cfg.sheetUrl && cfg.sheetUrl !== state.settings.sheetUrl) {
        state.settings.sheetUrl = cfg.sheetUrl;
        if (cfg.sheetName) state.settings.sheetName = cfg.sheetName;
        changed = true;
      }
      if (cfg.shopName && !state.settings.shopName) {
        state.settings.shopName = cfg.shopName;
        changed = true;
      }
      if (cfg.ownerWhatsapp && !state.settings.ownerWhatsapp) {
        state.settings.ownerWhatsapp = cfg.ownerWhatsapp;
        changed = true;
      }
      if (changed) {
        saveLocal();
        restartPolling();
        renderAll();
        if (state.settings.sheetUrl) {
          showToast('🔗 Auto-linked your Google Sheet from your RAGAI ID!');
          await syncWithSheet(false);
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---------- GOOGLE SHEETS MULTI-PC SYNC ENGINE ----------
  function enqueueOp(op) {
    state.queue.push(op);
    saveLocal();
    updateSyncPill();
    if (state.settings.sheetUrl) {
      syncWithSheet(false);
    }
  }

  function updateSyncPill(modeOverride, labelOverride) {
    const pill = document.getElementById('syncStatusPill');
    const text = document.getElementById('syncStatusText');
    const footer = document.getElementById('lastSyncFooter');

    pill.className = 'sync-pill';

    if (modeOverride === 'busy') {
      pill.classList.add('sync-busy');
      text.textContent = labelOverride || 'Syncing...';
      return;
    }

    if (!state.settings.sheetUrl) {
      pill.classList.add('sync-local');
      text.textContent = 'Local Mode';
      footer.textContent = 'Local storage active — click "Google Sheet Setup" above to connect your own Sheet for cloud backup & multi-PC sync.';
      return;
    }

    if (modeOverride === 'error') {
      pill.classList.add('sync-error');
      text.textContent = state.queue.length > 0 ? `Offline (${state.queue.length} queued)` : 'Sync Retry Needed';
      return;
    }

    if (state.queue.length > 0) {
      pill.classList.add('sync-local');
      text.textContent = `Pending Sync (${state.queue.length})`;
      return;
    }

    pill.classList.add('sync-ok');
    const sheetLabel = state.settings.sheetName ? state.settings.sheetName.slice(0, 18) : 'Google Sheet';
    text.textContent = `Synced: ${sheetLabel}`;
    if (state.settings.lastSyncAt) {
      const t = new Date(state.settings.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      footer.textContent = `Live synced to "${state.settings.sheetName || 'Your Google Sheet'}" at ${t} (${state.settings.counterName}).`;
    }
  }

  async function syncWithSheet(isManual) {
    const url = (state.settings.sheetUrl || '').trim();
    if (!url) {
      if (isManual) {
        openModal('sheetSetupModal');
        showToast('Connect your Google Sheet Web App URL first.');
      }
      return false;
    }
    if (state.ui.isSyncing) return false;

    state.ui.isSyncing = true;
    updateSyncPill('busy', state.queue.length > 0 ? `Pushing (${state.queue.length})...` : 'Syncing...');

    try {
      let data;
      if (state.queue.length > 0) {
        const opsToSend = [...state.queue];
        // Use text/plain to bypass CORS preflight on Google Apps Script Web Apps
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'syncBatch',
            deviceId: state.settings.deviceId,
            counterName: state.settings.counterCustomRenamed ? state.settings.counterName : '',
            explicitRename: false,
            ops: opsToSend
          })
        });
        data = await resp.json();
        if (!data || !data.ok) throw new Error((data && data.error) || 'Sync failed');
        // Remove sent ops (preserving any new ops added while request was in flight)
        state.queue = state.queue.slice(opsToSend.length);
      } else {
        const sep = url.includes('?') ? '&' : '?';
        const resp = await fetch(`${url}${sep}action=pull&deviceId=${encodeURIComponent(state.settings.deviceId)}&t=${Date.now()}`);
        data = await resp.json();
        if (!data || !data.ok) throw new Error((data && data.error) || 'Pull failed');
      }

      if (data.sheetName) state.settings.sheetName = data.sheetName;
      if (data.assignedCounterName && !state.settings.counterCustomRenamed) {
        state.settings.counterName = data.assignedCounterName;
      }
      if (Array.isArray(data.counters)) {
        state.counters = data.counters;
      }
      state.settings.lastSyncAt = new Date().toISOString();

      // Merge remote snapshot cleanly while keeping any brand-new unsent queued ops
      if (Array.isArray(data.entries)) {
        const mergedEntries = data.entries.map(normalizeEntry);
        applyQueuedEntryOpsOnTop(mergedEntries, state.queue);
        state.entries = mergedEntries;
      }

      if (Array.isArray(data.services) && data.services.length > 0) {
        const mergedServices = data.services.map(normalizeService);
        applyQueuedServiceOpsOnTop(mergedServices, state.queue);
        state.services = mergedServices;
      }

      if (Array.isArray(data.expenses)) {
        const mergedExpenses = data.expenses.map(normalizeExpense);
        applyQueuedExpenseOpsOnTop(mergedExpenses, state.queue);
        state.expenses = mergedExpenses;
      }

      saveLocal();
      renderAll();
      updateSyncPill('ok');
      if (isManual) showToast('✅ Synced with Google Sheet!');
      return true;
    } catch (err) {
      console.error('Google Sheet Sync Error:', err);
      updateSyncPill('error');
      if (isManual) showToast('⚠️ Could not reach Google Sheet — saved safely offline.');
      return false;
    } finally {
      state.ui.isSyncing = false;
    }
  }

  function applyQueuedEntryOpsOnTop(entriesArr, queue) {
    queue.forEach((op) => {
      if (op.type === 'upsertEntry' && op.data) {
        const idx = entriesArr.findIndex((e) => e.Entry_ID === op.data.Entry_ID);
        if (idx >= 0) entriesArr[idx] = normalizeEntry(op.data);
        else entriesArr.push(normalizeEntry(op.data));
      } else if (op.type === 'deleteEntry' && op.id) {
        const idx = entriesArr.findIndex((e) => e.Entry_ID === op.id);
        if (idx >= 0) entriesArr.splice(idx, 1);
      }
    });
  }

  function applyQueuedServiceOpsOnTop(servicesArr, queue) {
    queue.forEach((op) => {
      if (op.type === 'upsertService' && op.data) {
        const idx = servicesArr.findIndex((s) => s.Service_ID === op.data.Service_ID);
        if (idx >= 0) servicesArr[idx] = normalizeService(op.data);
        else servicesArr.push(normalizeService(op.data));
      } else if (op.type === 'deleteService' && op.id) {
        const idx = servicesArr.findIndex((s) => s.Service_ID === op.id);
        if (idx >= 0) servicesArr.splice(idx, 1);
      }
    });
  }

  function applyQueuedExpenseOpsOnTop(expensesArr, queue) {
    queue.forEach((op) => {
      if (op.type === 'upsertExpense' && op.data) {
        const idx = expensesArr.findIndex((x) => x.Expense_ID === op.data.Expense_ID);
        if (idx >= 0) expensesArr[idx] = normalizeExpense(op.data);
        else expensesArr.push(normalizeExpense(op.data));
      } else if (op.type === 'deleteExpense' && op.id) {
        const idx = expensesArr.findIndex((x) => x.Expense_ID === op.id);
        if (idx >= 0) expensesArr.splice(idx, 1);
      }
    });
  }

  function restartPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    const sec = Number(state.settings.syncIntervalSec) || 0;
    if (state.settings.sheetUrl && sec > 0) {
      state.pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && !isAnyModalOpen()) {
          syncWithSheet(false);
        }
      }, sec * 1000);
    }
  }

  function isAnyModalOpen() {
    return !!document.querySelector('.modal-overlay:not(.hidden)');
  }

  // ---------- RENDERING ----------
  function populateServiceDropdowns() {
    const entrySelect = document.getElementById('entryService');
    const filterSelect = document.getElementById('serviceFilter');
    const prevEntryVal = entrySelect.value;
    const prevFilterVal = filterSelect.value;

    const activeServices = state.services.filter((s) => s.Active !== 'No');

    // Group by category
    const groups = {};
    activeServices.forEach((s) => {
      const cat = s.Category || 'Other';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(s);
    });

    entrySelect.innerHTML = '<option value="">-- Select Service --</option>';
    Object.keys(groups).forEach((cat) => {
      const og = document.createElement('optgroup');
      og.label = cat;
      groups[cat].forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s.Service_Name;
        opt.dataset.price = s.Default_Price;
        opt.dataset.days = s.Default_Reminder_Days;
        opt.textContent = `${s.Service_Name} — ₹${s.Default_Price}`;
        og.appendChild(opt);
      });
      entrySelect.appendChild(og);
    });

    if (prevEntryVal) {
      // Preserve custom/edited service name if not in catalog
      const exists = Array.from(entrySelect.options).some((o) => o.value === prevEntryVal);
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = prevEntryVal;
        opt.textContent = prevEntryVal;
        entrySelect.appendChild(opt);
      }
      entrySelect.value = prevEntryVal;
    }

    // Filter dropdown (include any service name present in entries or catalog)
    const namesSet = new Set(activeServices.map((s) => s.Service_Name));
    state.entries.forEach((e) => { if (e.Service_Name) namesSet.add(e.Service_Name); });

    filterSelect.innerHTML = '<option value="all">All Services</option>';
    Array.from(namesSet).sort().forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      filterSelect.appendChild(opt);
    });
    if (Array.from(filterSelect.options).some((o) => o.value === prevFilterVal)) {
      filterSelect.value = prevFilterVal;
    }
  }

  function matchesPeriod(entry, period, todayStr) {
    if (period === 'all') return true;
    if (period === 'today') {
      return entry.Date === todayStr;
    }
    if (period === 'week') {
      const d = diffDays(todayStr, entry.Date);
      return d >= 0 && d <= 6;
    }
    if (period === 'month') {
      return String(entry.Date || '').slice(0, 7) === todayStr.slice(0, 7);
    }
    return true;
  }

  function renderDashboardAndBanner() {
    const todayStr = getTodayStr();
    const period = state.ui.periodFilter;

    // Dashboard Revenue / Services stats follow selected period (defaulting to Today for "all" so counter sees today's cash!)
    const statPeriod = period === 'all' ? 'today' : period;
    const periodLabels = {
      today: ["Today's Services", "Today's Collected"],
      week: ['Last 7 Days Services', 'Last 7 Days Collected'],
      month: ["This Month's Services", "This Month's Collected"]
    };
    const [lblCount, lblMoney] = periodLabels[statPeriod] || periodLabels.today;
    document.getElementById('statPeriodLabel').textContent = lblCount;
    document.getElementById('statCollectedLabel').textContent = lblMoney;

    const statRows = state.entries.filter((e) => matchesPeriod(e, statPeriod, todayStr));
    const pendingInPeriod = statRows.filter((e) => e.Status !== 'Completed').length;
    const completedInPeriod = statRows.filter((e) => e.Status === 'Completed').length;

    let collectedSum = 0;
    let cashSum = 0;
    let upiSum = 0;
    statRows.forEach((e) => {
      collectedSum += Number(e.Paid_Amount) || 0;
      cashSum += Number(e.Cash_Amount) || 0;
      upiSum += Number(e.UPI_Amount) || 0;
    });

    // Global Balance Due & Global Reminders Due/Overdue (NEVER hide overdue reminders behind date filters!)
    let totalBalance = 0;
    let balanceCustomers = 0;
    let overdueCount = 0;
    let dueTodayCount = 0;

    state.entries.forEach((e) => {
      if ((Number(e.Balance) || 0) > 0) {
        totalBalance += Number(e.Balance) || 0;
        balanceCustomers++;
      }
      if (e.Status !== 'Completed' && e.Reminder_Date) {
        const p = getPriorityInfo(e, todayStr);
        if (p.tier === 0) overdueCount++;
        else if (p.tier === 1) dueTodayCount++;
      }
    });

    const urgentTotal = overdueCount + dueTodayCount;

    document.getElementById('statTotalCount').textContent = statRows.length;
    document.getElementById('statCountBreakdown').textContent = `${pendingInPeriod} Pending • ${completedInPeriod} Completed`;
    document.getElementById('statTotalCollected').textContent = formatINR(collectedSum);
    document.getElementById('statCashTotal').textContent = formatINR(cashSum);
    document.getElementById('statUpiTotal').textContent = formatINR(upiSum);
    document.getElementById('statTotalBalance').textContent = formatINR(totalBalance);
    document.getElementById('statBalanceCount').textContent = `${balanceCustomers} customer${balanceCustomers === 1 ? '' : 's'} with balance`;
    document.getElementById('statDueCount').textContent = urgentTotal;
    document.getElementById('statDueMeta').textContent = `${overdueCount} overdue • ${dueTodayCount} due today`;

    // Urgent top banner
    const banner = document.getElementById('urgentBanner');
    if (urgentTotal > 0) {
      banner.classList.remove('hidden');
      document.getElementById('urgentBannerTitle').textContent =
        `${urgentTotal} Application${urgentTotal === 1 ? '' : 's'} Need Status Check Now! (${overdueCount} Overdue, ${dueTodayCount} Due Today)`;
    } else {
      banner.classList.add('hidden');
    }
  }

  async function syncCounterRenameToSheet(oldName, newName, updateOldEntries) {
    const url = (state.settings.sheetUrl || '').trim();
    if (!url) return;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'registerCounter',
          deviceId: state.settings.deviceId,
          oldCounterName: oldName,
          counterName: newName,
          explicitRename: true,
          updateOldEntries: Boolean(updateOldEntries)
        })
      });
      const data = await resp.json();
      if (data && data.ok) {
        if (Array.isArray(data.counters)) state.counters = data.counters;
        if (Array.isArray(data.entries)) {
          const merged = data.entries.map(normalizeEntry);
          applyQueuedEntryOpsOnTop(merged, state.queue);
          state.entries = merged;
        }
        saveLocal();
        renderAll();
      }
    } catch (_) {}
  }

  function populateCounterDropdown() {
    const sel = document.getElementById('counterFilter');
    if (!sel) return;
    const prev = state.ui.counterFilter || 'all';
    const set = new Set();
    if (state.settings.counterName) set.add(state.settings.counterName);
    state.counters.forEach((c) => { if (c.Counter_Name) set.add(String(c.Counter_Name).trim()); });
    state.entries.forEach((e) => { if (e.Counter_PC) set.add(String(e.Counter_PC).trim()); });

    sel.innerHTML = '<option value="all">🖥️ All Counters</option>';
    Array.from(set).sort().forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = `🖥️ ${name}`;
      sel.appendChild(opt);
    });
    if (prev !== 'all' && !set.has(prev)) {
      state.ui.counterFilter = 'all';
    }
    sel.value = state.ui.counterFilter;
  }

  function renderCounterSummaryBar() {
    const bar = document.getElementById('counterSummaryBar');
    if (!bar) return;
    const todayStr = getTodayStr();
    const statPeriod = state.ui.periodFilter === 'all' ? 'today' : state.ui.periodFilter;
    const rows = state.entries.filter((e) => matchesPeriod(e, statPeriod, todayStr));

    const map = {};
    rows.forEach((e) => {
      const cName = (e.Counter_PC || 'Counter-1').trim();
      if (!map[cName]) map[cName] = { count: 0, total: 0, cash: 0, upi: 0 };
      map[cName].count++;
      map[cName].total += Number(e.Paid_Amount) || 0;
      map[cName].cash += Number(e.Cash_Amount) || 0;
      map[cName].upi += Number(e.UPI_Amount) || 0;
    });

    // Also include all counters present in entries if all-time or multiple counters exist
    const allCounterNames = new Set(Object.keys(map));
    state.entries.forEach((e) => { if (e.Counter_PC) allCounterNames.add(e.Counter_PC.trim()); });

    if (allCounterNames.size < 2 && Object.keys(map).length === 0) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    const periodTag = statPeriod === 'today' ? 'Today' : (statPeriod === 'week' ? '7 Days' : 'This Month');
    const sortedCounters = Array.from(allCounterNames).sort();

    let html = `<span class="counter-sum-title">🖥️ By Counter (${periodTag}):</span>`;
    html += `<button type="button" class="counter-sum-chip ${state.ui.counterFilter === 'all' ? 'active' : ''}" data-pickcounter="all">All (${rows.length})</button>`;

    sortedCounters.forEach((cName) => {
      const m = map[cName] || { count: 0, total: 0, cash: 0, upi: 0 };
      const isAct = state.ui.counterFilter === cName;
      html += `
        <button type="button" class="counter-sum-chip ${isAct ? 'active' : ''}" data-pickcounter="${escapeHtml(cName)}" title="Click to filter rows by ${escapeHtml(cName)}">
          <span>${escapeHtml(cName)}: <strong>${formatINR(m.total)}</strong></span>
          <span class="cs-split">(💵 ${formatINR(m.cash)} | 📱 ${formatINR(m.upi)})</span>
        </button>
      `;
    });

    bar.innerHTML = html;
    bar.classList.remove('hidden');
  }

  function renderEntriesTable() {
    const todayStr = getTodayStr();
    const tbody = document.getElementById('entriesTableBody');
    const emptyEl = document.getElementById('emptyState');
    const q = (state.ui.searchQuery || '').trim().toLowerCase();
    const period = state.ui.periodFilter;
    const svcFilter = state.ui.serviceFilter;
    const ctrFilter = state.ui.counterFilter;

    // Base filter (search + service + counter + period — keeping ALL pending entries visible even in "today" mode so reminders are never missed!)
    const baseFiltered = state.entries.filter((e) => {
      if (svcFilter !== 'all' && e.Service_Name !== svcFilter) return false;
      if (ctrFilter !== 'all' && (e.Counter_PC || 'Counter-1').trim() !== ctrFilter) return false;
      if (period === 'today') {
        if (e.Status === 'Completed' && e.Date !== todayStr) return false;
      } else if (period !== 'all') {
        if (e.Status === 'Completed' && !matchesPeriod(e, period, todayStr)) return false;
      }
      if (q) {
        const hay = `${e.Customer_Name} ${e.Mobile} ${e.Service_Name} ${e.App_Ref_No} ${e.Notes} ${e.Counter_PC}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Tab counts
    let cntDue = 0;
    let cntPending = 0;
    let cntBalance = 0;
    let cntCompleted = 0;

    baseFiltered.forEach((e) => {
      const p = getPriorityInfo(e, todayStr);
      if (p.tier === 0 || p.tier === 1) cntDue++;
      if (e.Status !== 'Completed') cntPending++;
      else cntCompleted++;
      if ((Number(e.Balance) || 0) > 0) cntBalance++;
    });

    document.getElementById('cntAll').textContent = baseFiltered.length;
    document.getElementById('cntDue').textContent = cntDue;
    document.getElementById('cntPending').textContent = cntPending;
    document.getElementById('cntBalance').textContent = cntBalance;
    document.getElementById('cntCompleted').textContent = cntCompleted;

    // Apply status filter tab
    const finalRows = sortEntriesByPriority(
      baseFiltered.filter((e) => {
        const f = state.ui.statusFilter;
        if (f === 'all') return true;
        if (f === 'due') {
          const p = getPriorityInfo(e, todayStr);
          return p.tier === 0 || p.tier === 1;
        }
        if (f === 'pending') return e.Status !== 'Completed';
        if (f === 'balance') return (Number(e.Balance) || 0) > 0;
        if (f === 'completed') return e.Status === 'Completed';
        return true;
      })
    );

    if (finalRows.length === 0) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');

    let html = '';
    let completedDividerInserted = false;
    const hasPendingAbove = finalRows.some((r) => r.Status !== 'Completed');

    finalRows.forEach((e) => {
      const p = getPriorityInfo(e, todayStr);

      if (e.Status === 'Completed' && hasPendingAbove && !completedDividerInserted) {
        completedDividerInserted = true;
        const completedCountHere = finalRows.filter((r) => r.Status === 'Completed').length;
        html += `<tr class="section-divider-row"><td colspan="6">✅ Completed Services (${completedCountHere}) — Moved Down After Completion</td></tr>`;
      }

      const rowClass =
        p.tier === 0 ? 'row-overdue'
        : p.tier === 1 ? 'row-duetoday'
        : p.tier === 4 ? 'row-completed'
        : 'row-pending';

      // Priority badge
      const timeNice = formatDisplayTime(e.Reminder_Time);
      let priBadge = '';
      if (p.tier === 0) {
        priBadge = p.timePassedToday
          ? `<span class="badge badge-overdue">🔴 DUE NOW (${escapeHtml(timeNice)})</span>`
          : `<span class="badge badge-overdue">🔴 OVERDUE ${Math.abs(p.diff)}d</span>`;
      } else if (p.tier === 1) {
        priBadge = timeNice
          ? `<span class="badge badge-today">🔔 TODAY ${escapeHtml(timeNice)}</span>`
          : `<span class="badge badge-today">🔔 CHECK TODAY</span>`;
      } else if (p.tier === 2) {
        priBadge = `<span class="badge badge-upcoming">⏰ In ${p.diff} day${p.diff === 1 ? '' : 's'}</span>`;
      } else if (p.tier === 3) {
        priBadge = `<span class="badge badge-pending">⏳ APPLIED</span>`;
      } else {
        priBadge = `<span class="badge badge-completed">✅ COMPLETED</span>`;
      }

      // Payment / Balance display
      let modeText = e.Payment_Mode || 'Cash';
      if (modeText === 'Cash') modeText = '💵 Cash';
      else if (modeText === 'UPI') modeText = '📱 UPI';
      else if (modeText === 'Cash+UPI') modeText = `🔀 ₹${e.Cash_Amount}C + ₹${e.UPI_Amount}U`;
      else modeText = '⏳ Unpaid';

      const balBadge =
        e.Balance > 0
          ? `<span class="badge badge-balance">Bal: ${formatINR(e.Balance)}</span>`
          : `<span class="badge badge-settled">Paid Full</span>`;

      const reminderLine = e.Reminder_Date
        ? `<div class="cust-sub">Check: <strong>${formatDisplayDate(e.Reminder_Date)}${timeNice ? ' • ' + escapeHtml(timeNice) : ''}</strong></div>`
        : `<div class="cust-sub">${e.Status === 'Completed' ? 'Closed' : 'No reminder date'}</div>`;

      const completeBtn =
        e.Status !== 'Completed'
          ? `<button type="button" class="act-btn act-complete" data-act="complete" data-id="${escapeHtml(e.Entry_ID)}" title="Mark Completed & move down">✓ Done</button>
             <button type="button" class="act-btn act-check" data-act="checkportal" data-id="${escapeHtml(e.Entry_ID)}" title="Copy Ref No. & open official status portal">🔎</button>
             <button type="button" class="act-btn act-snooze" data-act="snooze" data-id="${escapeHtml(e.Entry_ID)}" title="Reschedule reminder date">⏰</button>`
          : `<button type="button" class="act-btn" data-act="reopen" data-id="${escapeHtml(e.Entry_ID)}" title="Move back to Pending">↩ Reopen</button>`;

      html += `
        <tr class="${rowClass}">
          <td>
            <div>${priBadge}</div>
            <div class="cust-sub">${formatDisplayDate(e.Date)}</div>
            <span class="badge badge-pc">${escapeHtml(e.Counter_PC || 'Counter-1')}</span>
          </td>
          <td>
            <div class="cust-name">${escapeHtml(e.Customer_Name)}</div>
            <div class="cust-sub">📞 ${escapeHtml(e.Mobile)}</div>
            <div class="ref-code">${escapeHtml(e.App_Ref_No)}</div>
          </td>
          <td>
            <div class="svc-title">${escapeHtml(e.Service_Name)}</div>
            ${e.Notes ? `<div class="note-line">📝 ${escapeHtml(e.Notes)}</div>` : ''}
          </td>
          <td>
            <div class="amt-main">${formatINR(e.Paid_Amount)} <span style="font-weight:500;color:#64748b;font-size:12px;">/ ${formatINR(e.Total_Amount)}</span></div>
            <div class="amt-sub" style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">
              ${balBadge}
              <span class="badge badge-mode">${escapeHtml(modeText)}</span>
            </div>
          </td>
          <td>
            ${priBadge}
            ${reminderLine}
          </td>
          <td>
            <div class="row-actions">
              ${completeBtn}
              <button type="button" class="act-btn act-wa" data-act="whatsapp" data-id="${escapeHtml(e.Entry_ID)}" title="Send WhatsApp update to customer">💬</button>
              <button type="button" class="act-btn" data-act="edit" data-id="${escapeHtml(e.Entry_ID)}" title="Edit entry">✏️</button>
              <button type="button" class="act-btn act-del" data-act="delete" data-id="${escapeHtml(e.Entry_ID)}" title="Delete entry">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = html;
  }

  function renderServicesTable() {
    const tbody = document.getElementById('servicesTableBody');
    if (state.services.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#64748b;padding:20px;">No services yet. Add one above!</td></tr>';
      return;
    }

    tbody.innerHTML = state.services
      .map((s) => `
        <tr>
          <td><strong>${escapeHtml(s.Service_Name)}</strong></td>
          <td><span class="badge badge-mode">${escapeHtml(s.Category)}</span></td>
          <td><strong>${formatINR(s.Default_Price)}</strong></td>
          <td>${s.Default_Reminder_Days > 0 ? `⏰ +${s.Default_Reminder_Days} days` : '⚡ Instant (Completed)'}</td>
          <td class="th-actions">
            <button type="button" class="act-btn" data-svcact="edit" data-id="${escapeHtml(s.Service_ID)}">✏️ Edit</button>
            <button type="button" class="act-btn act-del" data-svcact="delete" data-id="${escapeHtml(s.Service_ID)}">🗑️</button>
          </td>
        </tr>
      `)
      .join('');
  }

  function getAllCategories() {
    const seen = new Set();
    const list = [];
    const addUnique = (c) => {
      const clean = String(c || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(clean);
      }
    };
    DEFAULT_CATEGORIES.forEach(addUnique);
    state.customCategories.forEach(addUnique);
    // Also auto-include any category synced from another PC in Service_Catalog
    state.services.forEach((s) => addUnique(s.Category));
    return list;
  }

  function populateCategoryDropdown(selectValue) {
    const sel = document.getElementById('svcCategory');
    if (!sel) return;
    const prev = selectValue !== undefined ? selectValue : sel.value;
    const allCats = getAllCategories();

    sel.innerHTML = '';
    allCats.forEach((cat) => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      sel.appendChild(opt);
    });
    const addOpt = document.createElement('option');
    addOpt.value = '__ADD_NEW__';
    addOpt.textContent = '➕ Add New Category...';
    sel.appendChild(addOpt);

    if (prev && allCats.includes(prev)) {
      sel.value = prev;
    } else if (allCats.length > 0) {
      sel.value = allCats[0];
    }

    // Render removable custom category chips if user has added any
    const wrap = document.getElementById('customCategoriesWrap');
    if (!wrap) return;
    const defaultSet = new Set(DEFAULT_CATEGORIES.map((c) => c.toLowerCase()));
    const userCats = allCats.filter((c) => !defaultSet.has(c.toLowerCase()));
    if (userCats.length === 0) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
    } else {
      wrap.classList.remove('hidden');
      wrap.innerHTML =
        '<span>Your custom categories:</span>' +
        userCats
          .map(
            (c) =>
              `<span class="custom-cat-chip">${escapeHtml(c)}<button type="button" class="custom-cat-del" data-delcat="${escapeHtml(c)}" title="Remove custom category">×</button></span>`
          )
          .join('');
    }
  }

  function addNewCategory(rawName) {
    const clean = String(rawName || '').trim();
    if (!clean) {
      showToast('⚠️ Please type a category name.');
      return false;
    }
    const existing = getAllCategories().find((c) => c.toLowerCase() === clean.toLowerCase());
    if (existing) {
      populateCategoryDropdown(existing);
      showToast(`Category "${existing}" is already in the list — selected!`);
      return true;
    }
    state.customCategories.push(clean);
    saveLocal();
    populateCategoryDropdown(clean);
    showToast(`✅ Added category "${clean}"!`);
    return true;
  }

  function renderAll() {
    document.getElementById('counterLabelText').textContent = state.settings.counterName || 'Counter-1';
    populateCategoryDropdown();
    populateServiceDropdowns();
    populateCounterDropdown();
    renderDashboardAndBanner();
    renderCounterSummaryBar();
    renderEntriesTable();
    renderServicesTable();
    updateSyncPill();
  }

  // ---------- FORM INTERACTIONS ----------
  function setPaymentMode(mode) {
    state.ui.paymentMode = mode;
    document.querySelectorAll('#paymentModeGroup .mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    const splitWrap = document.getElementById('splitInputsWrap');
    if (mode === 'Cash+UPI') {
      splitWrap.classList.remove('hidden');
      const paid = Number(document.getElementById('entryPaid').value) || 0;
      const cashEl = document.getElementById('entryCashSplit');
      const upiEl = document.getElementById('entryUpiSplit');
      if ((Number(cashEl.value) || 0) + (Number(upiEl.value) || 0) !== paid) {
        const half = Math.floor(paid / 2);
        cashEl.value = half;
        upiEl.value = paid - half;
      }
    } else {
      splitWrap.classList.add('hidden');
    }

    if (mode === 'Unpaid') {
      document.getElementById('entryPaid').value = 0;
      updateBalancePreview();
    }
  }

  function setStatusMode(status) {
    state.ui.statusMode = status;
    document.querySelectorAll('#statusModeGroup .status-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.status === status);
    });
    document.getElementById('reminderDateSection').classList.toggle('hidden', status === 'Completed');
  }

  function updateBalancePreview() {
    const total = Math.max(0, Number(document.getElementById('entryTotal').value) || 0);
    const paid = Math.max(0, Number(document.getElementById('entryPaid').value) || 0);
    const bal = Math.max(0, total - paid);
    const strip = document.getElementById('balanceStrip');
    const disp = document.getElementById('balanceDisplay');

    if (bal > 0) {
      strip.classList.add('has-due');
      disp.textContent = `${formatINR(bal)} Pending`;
    } else {
      strip.classList.remove('has-due');
      disp.textContent = '₹0 (Settled)';
    }

    // Smart auto-switch between Unpaid and Cash if needed
    if (paid === 0 && total > 0 && state.ui.paymentMode !== 'Unpaid') {
      setPaymentMode('Unpaid');
    } else if (paid > 0 && state.ui.paymentMode === 'Unpaid') {
      setPaymentMode('Cash');
    }
  }

  function syncTodayTimeQuickVisibility(dateVal, wrapId) {
    const wrap = document.getElementById(wrapId);
    if (!wrap) return;
    wrap.classList.toggle('hidden', dateVal !== getTodayStr());
  }

  function clearReturningCustomerHint() {
    const badge = document.getElementById('returningCustBadge');
    const chips = document.getElementById('familyNameChips');
    if (badge) {
      badge.classList.add('hidden');
      badge.innerHTML = '';
    }
    if (chips) {
      chips.classList.add('hidden');
      chips.innerHTML = '';
    }
  }

  function sanitizeIndianMobile(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits.slice(0, 10);
  }

  function lookupAndAutofillCustomerByMobile(mobileStr) {
    const digits = sanitizeIndianMobile(mobileStr);
    if (digits.length !== 10) {
      clearReturningCustomerHint();
      return;
    }

    // Find all previous entries for this mobile number, newest first
    const matches = state.entries
      .filter((e) => sanitizeIndianMobile(e.Mobile) === digits && e.Customer_Name)
      .sort((a, b) => (b.Updated_At || b.Created_At || b.Date || '').localeCompare(a.Updated_At || a.Created_At || a.Date || ''));

    if (matches.length === 0) {
      clearReturningCustomerHint();
      return;
    }

    // Collect unique names used with this mobile (helpful when family members share 1 phone)
    const uniqueNames = [];
    const seen = new Set();
    matches.forEach((m) => {
      const key = m.Customer_Name.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueNames.push(m.Customer_Name.trim());
      }
    });

    const latestName = uniqueNames[0];
    const custInput = document.getElementById('entryCustomer');
    const isEditing = !!document.getElementById('editingEntryId').value;

    if (!isEditing) {
      custInput.value = latestName;
      custInput.classList.add('input-autofill-flash');
      clearTimeout(lookupAndAutofillCustomerByMobile._t);
      lookupAndAutofillCustomerByMobile._t = setTimeout(() => {
        custInput.classList.remove('input-autofill-flash');
      }, 1200);
    }

    const badge = document.getElementById('returningCustBadge');
    const visitsLabel = matches.length === 1 ? '1 past visit' : `${matches.length} past visits`;
    badge.innerHTML = `✨ Saved (${visitsLabel}) <button type="button" id="btnViewCustHistory">History</button>`;
    badge.classList.remove('hidden');

    const histBtn = document.getElementById('btnViewCustHistory');
    if (histBtn) {
      histBtn.addEventListener('click', () => {
        const searchEl = document.getElementById('searchInput');
        searchEl.value = digits;
        state.ui.searchQuery = digits;
        setStatusFilterTab('all');
        showToast(`🔍 Showing ${matches.length} past record(s) for ${digits}`);
      });
    }

    // If multiple family members share the same mobile number, offer 1-click switch pills
    const chipsWrap = document.getElementById('familyNameChips');
    if (uniqueNames.length > 1) {
      chipsWrap.innerHTML =
        '<span>Names on this number:</span>' +
        uniqueNames
          .slice(0, 5)
          .map((nm) => `<button type="button" class="family-chip" data-pickname="${escapeHtml(nm)}">${escapeHtml(nm)}</button>`)
          .join('');
      chipsWrap.classList.remove('hidden');
    } else {
      chipsWrap.classList.add('hidden');
      chipsWrap.innerHTML = '';
    }
  }

  function resetEntryForm(preserveCustomer) {
    const keepDate = preserveCustomer ? document.getElementById('entryDate').value : getTodayStr();
    const keepMobile = preserveCustomer ? document.getElementById('entryMobile').value : '';
    const keepCustomer = preserveCustomer ? document.getElementById('entryCustomer').value : '';

    document.getElementById('editingEntryId').value = '';
    document.getElementById('formHeading').textContent = '➕ New Service Entry';
    document.getElementById('btnSaveEntry').textContent = '💾 Save Entry';
    document.getElementById('btnCancelEdit').classList.add('hidden');
    document.getElementById('formError').classList.add('hidden');

    document.getElementById('entryDate').value = keepDate || getTodayStr();
    document.getElementById('entryMobile').value = keepMobile;
    document.getElementById('entryCustomer').value = keepCustomer;
    if (!preserveCustomer) clearReturningCustomerHint();
    else lookupAndAutofillCustomerByMobile(keepMobile);

    document.getElementById('entryService').value = '';
    document.getElementById('entryRefNo').value = '';
    document.getElementById('entryTotal').value = '';
    document.getElementById('entryPaid').value = '';
    document.getElementById('entryCashSplit').value = 0;
    document.getElementById('entryUpiSplit').value = 0;
    document.getElementById('entryReminderDate').value = '';
    setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', '');
    syncTodayTimeQuickVisibility('', 'todayTimeQuickWrap');
    document.getElementById('entryNotes').value = '';

    setPaymentMode('Cash');
    setStatusMode('Pending');
    updateBalancePreview();

    if (preserveCustomer) {
      document.getElementById('entryService').focus();
    }
  }

  function loadEntryIntoForm(entryId) {
    const entry = state.entries.find((e) => e.Entry_ID === entryId);
    if (!entry) return;

    document.getElementById('editingEntryId').value = entry.Entry_ID;
    document.getElementById('formHeading').textContent = '✏️ Edit Service Entry';
    document.getElementById('btnSaveEntry').textContent = '💾 Update Service Entry';
    document.getElementById('btnCancelEdit').classList.remove('hidden');
    document.getElementById('formError').classList.add('hidden');

    document.getElementById('entryDate').value = entry.Date;
    document.getElementById('entryMobile').value = entry.Mobile;
    document.getElementById('entryCustomer').value = entry.Customer_Name;
    clearReturningCustomerHint();

    // Ensure service option exists
    const sel = document.getElementById('entryService');
    if (!Array.from(sel.options).some((o) => o.value === entry.Service_Name)) {
      const opt = document.createElement('option');
      opt.value = entry.Service_Name;
      opt.textContent = entry.Service_Name;
      sel.appendChild(opt);
    }
    sel.value = entry.Service_Name;

    document.getElementById('entryRefNo').value = entry.App_Ref_No;
    document.getElementById('entryTotal').value = entry.Total_Amount;
    document.getElementById('entryPaid').value = entry.Paid_Amount;
    document.getElementById('entryCashSplit').value = entry.Cash_Amount || 0;
    document.getElementById('entryUpiSplit').value = entry.UPI_Amount || 0;
    document.getElementById('entryReminderDate').value = entry.Reminder_Date || '';
    setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', entry.Reminder_Time || '');
    syncTodayTimeQuickVisibility(entry.Reminder_Date || '', 'todayTimeQuickWrap');
    document.getElementById('entryNotes').value = entry.Notes || '';

    setPaymentMode(entry.Payment_Mode || 'Cash');
    setStatusMode(entry.Status || 'Pending');
    updateBalancePreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showFormError(msg) {
    const el = document.getElementById('formError');
    el.textContent = '⚠️ ' + msg;
    el.classList.remove('hidden');
  }

  function handleEntrySubmit(ev, keepSameCustomer) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    document.getElementById('formError').classList.add('hidden');

    const date = document.getElementById('entryDate').value.trim();
    const customer = document.getElementById('entryCustomer').value.trim();
    const mobile = document.getElementById('entryMobile').value.replace(/\D/g, '');
    const service = document.getElementById('entryService').value.trim();
    const refNo = document.getElementById('entryRefNo').value.trim();
    const totalRaw = document.getElementById('entryTotal').value;
    const paidRaw = document.getElementById('entryPaid').value;
    const notes = document.getElementById('entryNotes').value.trim();
    const reminderDate = state.ui.statusMode === 'Completed' ? '' : document.getElementById('entryReminderDate').value.trim();
    const reminderTime = (state.ui.statusMode === 'Completed' || !reminderDate)
      ? ''
      : getTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm');

    if (!date) return showFormError('Please select a Date.');
    if (!customer) return showFormError('Customer Name is mandatory.');
    if (mobile.length !== 10) return showFormError('Please enter a valid 10-digit Mobile / WhatsApp number.');
    if (!service) return showFormError('Please select a Service Given.');
    if (!refNo) return showFormError('Application / Reference No. is mandatory (or click "⚡ Walk-in Ref" for counter prints).');
    if (totalRaw === '' || Number(totalRaw) < 0) return showFormError('Please enter a valid Total Price (₹).');
    if (paidRaw === '' || Number(paidRaw) < 0) return showFormError('Please enter Amount Collected (₹) (enter 0 if unpaid).');
    if (state.ui.statusMode !== 'Completed' && reminderDate === getTodayStr() && !reminderTime) {
      return showFormError('Please select a Follow-up Time for today\'s reminder (e.g. +1 Hr or 4:00 PM).');
    }

    const total = Math.round(Number(totalRaw));
    const paid = Math.round(Number(paidRaw));
    if (paid > total) return showFormError('Collected amount cannot be greater than Total Price.');

    let mode = state.ui.paymentMode;
    let cashAmt = 0;
    let upiAmt = 0;

    if (paid === 0) {
      mode = 'Unpaid';
      cashAmt = 0;
      upiAmt = 0;
    } else if (mode === 'Cash') {
      cashAmt = paid;
      upiAmt = 0;
    } else if (mode === 'UPI') {
      cashAmt = 0;
      upiAmt = paid;
    } else if (mode === 'Cash+UPI') {
      cashAmt = Math.max(0, Math.round(Number(document.getElementById('entryCashSplit').value) || 0));
      upiAmt = Math.max(0, Math.round(Number(document.getElementById('entryUpiSplit').value) || 0));
      if (cashAmt + upiAmt !== paid) {
        return showFormError(`Split amounts (Cash ₹${cashAmt} + UPI ₹${upiAmt}) must equal Collected ₹${paid}.`);
      }
    } else {
      mode = 'Cash';
      cashAmt = paid;
    }

    const editingId = document.getElementById('editingEntryId').value.trim();
    const nowIso = new Date().toISOString();
    const existing = editingId ? state.entries.find((e) => e.Entry_ID === editingId) : null;

    const entry = normalizeEntry({
      Entry_ID: existing ? existing.Entry_ID : makeUniqueId('SRV'),
      Date: date,
      Customer_Name: customer,
      Mobile: mobile,
      Service_Name: service,
      App_Ref_No: refNo,
      Total_Amount: total,
      Paid_Amount: paid,
      Balance: Math.max(0, total - paid),
      Payment_Mode: mode,
      Cash_Amount: cashAmt,
      UPI_Amount: upiAmt,
      Status: state.ui.statusMode,
      Reminder_Date: reminderDate,
      Reminder_Time: reminderTime,
      Notes: notes,
      Counter_PC: existing ? existing.Counter_PC : state.settings.counterName,
      Created_At: existing ? existing.Created_At : nowIso,
      Updated_At: nowIso,
      Completed_At: state.ui.statusMode === 'Completed' ? (existing && existing.Completed_At ? existing.Completed_At : nowIso) : ''
    });

    if (existing) {
      const idx = state.entries.findIndex((e) => e.Entry_ID === existing.Entry_ID);
      state.entries[idx] = entry;
      showToast(`✅ Updated ${entry.Customer_Name}`, 5000, {
        label: '💬 WhatsApp',
        onClick: () => openWhatsAppForEntry(entry.Entry_ID)
      });
    } else {
      state.entries.unshift(entry);
      showToast(`✅ Saved ${entry.Customer_Name} (${formatINR(entry.Paid_Amount)} ${entry.Payment_Mode})`, 6500, {
        label: '💬 Send Receipt',
        onClick: () => openWhatsAppForEntry(entry.Entry_ID, 'receipt')
      });
    }

    enqueueOp({ type: 'upsertEntry', data: entry });
    resetEntryForm(Boolean(keepSameCustomer));
    renderAll();
    if (keepSameCustomer) {
      showToast(`⚡ Saved! Ready to add next service for ${entry.Customer_Name}.`, 3500);
    }
  }

  // ---------- ROW ACTIONS (COMPLETE, SNOOZE, WHATSAPP, REOPEN, DELETE) ----------
  function openCompleteModal(entryId) {
    const entry = state.entries.find((e) => e.Entry_ID === entryId);
    if (!entry) return;

    document.getElementById('completeEntryId').value = entry.Entry_ID;
    document.getElementById('completeSummaryBox').innerHTML = `
      <div><strong>${escapeHtml(entry.Customer_Name)}</strong> • 📞 ${escapeHtml(entry.Mobile)}</div>
      <div style="margin-top:4px;">${escapeHtml(entry.Service_Name)} <span class="ref-code">${escapeHtml(entry.App_Ref_No)}</span></div>
      <div style="margin-top:6px;">Total: <strong>${formatINR(entry.Total_Amount)}</strong> | Paid: <strong>${formatINR(entry.Paid_Amount)}</strong> | Balance: <strong style="color:${entry.Balance > 0 ? '#b45309' : '#047857'}">${formatINR(entry.Balance)}</strong></div>
    `;

    const settleBlock = document.getElementById('settleBalanceBlock');
    if (entry.Balance > 0) {
      settleBlock.classList.remove('hidden');
      document.getElementById('remainingAmtLabel').textContent = formatINR(entry.Balance);
      document.getElementById('chkCollectRemaining').checked = true;
      document.getElementById('settleModeWrap').classList.remove('hidden');
    } else {
      settleBlock.classList.add('hidden');
    }

    openModal('completeModal');
  }

  function confirmCompleteEntry(openWhatsAppAfter) {
    const entryId = document.getElementById('completeEntryId').value;
    const idx = state.entries.findIndex((e) => e.Entry_ID === entryId);
    if (idx < 0) return;

    const e = { ...state.entries[idx] };
    const collectRemaining = e.Balance > 0 && document.getElementById('chkCollectRemaining').checked;

    if (collectRemaining) {
      const addAmt = e.Balance;
      e.Paid_Amount = e.Total_Amount;
      e.Balance = 0;
      if (state.ui.settleMode === 'UPI') {
        e.UPI_Amount = (Number(e.UPI_Amount) || 0) + addAmt;
      } else {
        e.Cash_Amount = (Number(e.Cash_Amount) || 0) + addAmt;
      }
      if (e.Cash_Amount > 0 && e.UPI_Amount > 0) e.Payment_Mode = 'Cash+UPI';
      else if (e.UPI_Amount > 0) e.Payment_Mode = 'UPI';
      else e.Payment_Mode = 'Cash';
    }

    const nowIso = new Date().toISOString();
    e.Status = 'Completed';
    e.Completed_At = nowIso;
    e.Updated_At = nowIso;

    state.entries[idx] = normalizeEntry(e);
    enqueueOp({ type: 'upsertEntry', data: state.entries[idx] });
    closeModal('completeModal');
    renderAll();

    if (openWhatsAppAfter) {
      openWhatsAppForEntry(e.Entry_ID, 'ready');
    } else {
      showToast(`✅ ${e.Customer_Name} marked Completed & moved down!`, 5500, {
        label: '💬 Send Ready Alert',
        onClick: () => openWhatsAppForEntry(e.Entry_ID, 'ready')
      });
    }
  }

  function openSnoozeModal(entryId) {
    const entry = state.entries.find((e) => e.Entry_ID === entryId);
    if (!entry) return;
    document.getElementById('snoozeEntryId').value = entry.Entry_ID;
    document.getElementById('snoozeSubTitle').textContent = `${entry.Customer_Name} — ${entry.Service_Name}`;
    const defaultDate = addDaysStr(getTodayStr(), 2);
    document.getElementById('snoozeDateInput').value = defaultDate;
    setTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm', entry.Reminder_Time || '');
    syncTodayTimeQuickVisibility(defaultDate, 'snoozeTimeQuickWrap');
    document.getElementById('snoozeNoteInput').value = entry.Notes || '';
    openModal('snoozeModal');
  }

  function confirmSnoozeReminder() {
    const entryId = document.getElementById('snoozeEntryId').value;
    const newDate = document.getElementById('snoozeDateInput').value;
    const newTime = getTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm');
    const newNote = document.getElementById('snoozeNoteInput').value.trim();
    if (!newDate) {
      showToast('⚠️ Please pick a next check date.');
      return;
    }
    if (newDate === getTodayStr() && !newTime) {
      showToast('⚠️ Please pick a Follow-up Time for today.');
      return;
    }
    const idx = state.entries.findIndex((e) => e.Entry_ID === entryId);
    if (idx < 0) return;

    const e = { ...state.entries[idx] };
    e.Reminder_Date = newDate;
    e.Reminder_Time = newTime;
    e.Notes = newNote;
    e.Updated_At = new Date().toISOString();
    state.entries[idx] = normalizeEntry(e);
    enqueueOp({ type: 'upsertEntry', data: state.entries[idx] });
    closeModal('snoozeModal');
    renderAll();
    const tLabel = newTime ? ` at ${formatDisplayTime(newTime)}` : '';
    showToast(`⏰ Reminder updated to ${formatDisplayDate(newDate)}${tLabel}`);
  }

  function reopenEntry(entryId) {
    const idx = state.entries.findIndex((e) => e.Entry_ID === entryId);
    if (idx < 0) return;
    const e = { ...state.entries[idx] };
    e.Status = 'Pending';
    e.Completed_At = '';
    if (!e.Reminder_Date) e.Reminder_Date = getTodayStr();
    e.Updated_At = new Date().toISOString();
    state.entries[idx] = normalizeEntry(e);
    enqueueOp({ type: 'upsertEntry', data: state.entries[idx] });
    renderAll();
    showToast(`↩ Moved ${e.Customer_Name} back to Pending (pinned on top).`);
  }

  function deleteEntry(entryId) {
    const entry = state.entries.find((e) => e.Entry_ID === entryId);
    if (!entry) return;
    if (!confirm(`Delete "${entry.Customer_Name} — ${entry.Service_Name}"?`)) return;
    state.entries = state.entries.filter((e) => e.Entry_ID !== entryId);
    enqueueOp({ type: 'deleteEntry', id: entryId });
    renderAll();
    showToast('🗑️ Entry deleted.');
  }

  function buildWhatsAppTemplateText(entry, tplKey, lang, shopName) {
    const shopSign = shopName ? `\n— ${shopName}` : '';
    const refLine = entry.App_Ref_No ? `${entry.App_Ref_No}` : '-';
    const checkDateStr = entry.Reminder_Date
      ? `${formatDisplayDate(entry.Reminder_Date)}${entry.Reminder_Time ? ' ' + formatDisplayTime(entry.Reminder_Time) : ''}`
      : '';

    if (lang === 'en') {
      if (tplKey === 'receipt') {
        const balPart = entry.Balance > 0 ? `Balance Due: ₹${entry.Balance}` : 'Paid in Full';
        const chkPart = checkDateStr ? `\nNext Status Check: ${checkDateStr}` : '';
        return `Hello ${entry.Customer_Name},\nYour service "${entry.Service_Name}" has been registered.\nRef No: ${refLine}\nTotal: ₹${entry.Total_Amount} | Paid: ₹${entry.Paid_Amount} (${balPart})${chkPart}\nThank you!${shopSign}`;
      }
      if (tplKey === 'ready') {
        const balPart = entry.Balance > 0 ? `\nBalance Payable: ₹${entry.Balance}` : '';
        return `Hello ${entry.Customer_Name},\nYour "${entry.Service_Name}" (Ref: ${refLine}) is READY for collection.${balPart}\nPlease visit our centre to collect it. Thank you!${shopSign}`;
      }
      if (tplKey === 'balance') {
        return `Hello ${entry.Customer_Name},\nFriendly reminder: Balance amount of ₹${entry.Balance} is pending for your "${entry.Service_Name}" (Ref: ${refLine}).\nKindly settle the balance at your earliest convenience. Thank you!${shopSign}`;
      }
      return `Hello ${entry.Customer_Name},\nUpdate on your "${entry.Service_Name}" (Ref: ${refLine}): We need an OTP / additional document to proceed further.\nPlease call or visit our centre soon.${shopSign}`;
    }

    // Default: Tamil + English (natural Tamil Nadu e-Sevai tone)
    if (tplKey === 'receipt') {
      const balPart = entry.Balance > 0 ? `மீதி (Balance): ₹${entry.Balance}` : 'முழு தொகை செலுத்தப்பட்டது';
      const chkPart = checkDateStr ? `\n📅 அடுத்த சரிபார்ப்பு: ${checkDateStr}` : '';
      return `வணக்கம் ${entry.Customer_Name} 🙏\nஉங்கள் "${entry.Service_Name}" சேவை பதிவு செய்யப்பட்டுள்ளது.\n📌 Ref No: ${refLine}\n💰 மொத்தம்: ₹${entry.Total_Amount} | செலுத்தியது: ₹${entry.Paid_Amount} (${balPart})${chkPart}\nநன்றி!${shopSign}`;
    }
    if (tplKey === 'ready') {
      const balPart = entry.Balance > 0 ? `\n💰 மீதி தொகை (Balance): ₹${entry.Balance}` : '';
      return `வணக்கம் ${entry.Customer_Name} 🙏\nஉங்கள் "${entry.Service_Name}" (Ref: ${refLine}) தயாராகிவிட்டது ✅${balPart}\nகடைக்கு வந்து பெற்றுக்கொள்ளலாம். நன்றி!${shopSign}`;
    }
    if (tplKey === 'balance') {
      return `வணக்கம் ${entry.Customer_Name} 🙏\nஉங்கள் "${entry.Service_Name}" (Ref: ${refLine}) சேவைக்கான மீதி தொகை (Balance) ₹${entry.Balance} நிலுவையில் உள்ளது.\nதயவுசெய்து விரைவில் செலுத்தவும். நன்றி!${shopSign}`;
    }
    return `வணக்கம் ${entry.Customer_Name} 🙏\nஉங்கள் "${entry.Service_Name}" (Ref: ${refLine}) விண்ணப்பத்தை தொடர OTP / கூடுதல் ஆவணம் தேவைப்படுகிறது.\nதயவுசெய்து உடனே கடைக்கு தொடர்பு கொள்ளவும் / நேரில் வரவும்.${shopSign}`;
  }

  function refreshWhatsAppPreview() {
    const id = document.getElementById('waEntryId').value;
    const entry = state.entries.find((x) => x.Entry_ID === id);
    if (!entry) return;
    const shopName = document.getElementById('waShopNameInput').value.trim();
    const lang = state.settings.waLang || 'ta';
    const tpl = state.ui.waTemplate || 'receipt';
    document.getElementById('waMessagePreview').value = buildWhatsAppTemplateText(entry, tpl, lang, shopName);
  }

  function openWhatsAppForEntry(entryId, defaultTemplate) {
    const e = state.entries.find((x) => x.Entry_ID === entryId);
    if (!e) return;

    document.getElementById('waEntryId').value = e.Entry_ID;
    document.getElementById('waModalSub').textContent = `To: ${e.Customer_Name} (+91 ${e.Mobile}) • ${e.Service_Name}`;
    document.getElementById('waShopNameInput').value = state.settings.shopName || '';

    // Smartly pick best default template if caller didn't force one
    let tpl = defaultTemplate;
    if (!tpl) {
      if (e.Status === 'Completed') tpl = 'ready';
      else if (e.Balance > 0) tpl = 'balance';
      else tpl = 'ready';
    }
    state.ui.waTemplate = tpl;

    document.querySelectorAll('#waTemplateGroup .wa-tpl-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tpl === tpl);
    });
    const lang = state.settings.waLang || 'ta';
    document.querySelectorAll('#waLangGroup .wa-lang-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.lang === lang);
    });

    refreshWhatsAppPreview();
    openModal('whatsappModal');
  }

  // ---------- OFFICIAL STATUS PORTAL MAPPING & BATCH CHECK QUEUE ----------
  function getStatusPortalForEntry(entry) {
    // 1. Custom Status_URL configured on the Service in Service Catalog
    const svc = state.services.find((s) => s.Service_Name === entry.Service_Name);
    if (svc && svc.Status_URL && /^https?:\/\//i.test(svc.Status_URL)) {
      return { name: 'Custom Status Portal', url: svc.Status_URL };
    }

    const hay = `${entry.Service_Name || ''} ${(svc && svc.Category) || ''} ${entry.App_Ref_No || ''}`.toLowerCase();
    if (hay.includes('patta') || hay.includes('chitta') || hay.includes('revenue & land')) {
      return { name: 'TN Land e-Services (Patta/Chitta)', url: 'https://eservices.tn.gov.in/' };
    }
    if (hay.includes('ration') || hay.includes('smart card') || hay.includes('tnpds')) {
      return { name: 'TNPDS Smart Ration Card Portal', url: 'https://www.tnpds.gov.in/' };
    }
    if (hay.includes('pan')) {
      const refLow = String(entry.App_Ref_No || '').toLowerCase();
      if (refLow.includes('nsdl') || refLow.includes('protean')) {
        return { name: 'NSDL / Protean Track PAN Portal', url: 'https://tin.tin.nsdl.com/pantan/StatusTrack.html' };
      }
      if (refLow.includes('uti') || (!hay.includes('nsdl') && hay.includes('uti'))) {
        return { name: 'UTIITSL Track PAN Portal', url: 'https://www.trackpan.utiitsl.com/PANONLINE/homestatus' };
      }
      return { name: 'NSDL / Protean Track PAN Portal', url: 'https://tin.tin.nsdl.com/pantan/StatusTrack.html' };
    }
    if (hay.includes('voter') || hay.includes('eci')) {
      return { name: 'ECI Voters Service Portal', url: 'https://voters.eci.gov.in/' };
    }
    if (hay.includes('rto') || hay.includes('license') || hay.includes('llr') || hay.includes('driving')) {
      return { name: 'Parivahan Sarathi RTO Portal', url: 'https://sarathi.parivahan.gov.in/' };
    }
    if (hay.includes('passport') && !hay.includes('photo')) {
      return { name: 'Passport Seva Status Portal', url: 'https://www.passportindia.gov.in/' };
    }
    return { name: 'TN e-District / e-Sevai Status Portal', url: 'https://tnedistrict.tn.gov.in/tneda/' };
  }

  async function copyTextQuietly(text) {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      return true;
    } catch (_) {
      return false;
    }
  }

  async function copyRefAndOpenPortal(entryId) {
    const e = state.entries.find((x) => x.Entry_ID === entryId);
    if (!e) return;
    const portal = getStatusPortalForEntry(e);
    await copyTextQuietly(e.App_Ref_No);
    window.open(portal.url, '_blank', 'noopener');
    showToast(`📋 Copied "${e.App_Ref_No}" & opened ${portal.name}! Press Ctrl+V & enter CAPTCHA.`, 5000);
  }

  function openBatchCheckQueue(dueOnly) {
    const todayStr = getTodayStr();
    const sorted = sortEntriesByPriority(state.entries);
    let list = sorted.filter((e) => {
      if (e.Status === 'Completed') return false;
      if (dueOnly) {
        const p = getPriorityInfo(e, todayStr);
        return p.tier === 0 || p.tier === 1;
      }
      return true;
    });

    if (list.length === 0 && dueOnly) {
      // Fallback to all pending if nothing is due today
      list = sorted.filter((e) => e.Status !== 'Completed');
    }

    if (list.length === 0) {
      showToast('✅ No pending applications left to check!');
      return;
    }

    state.ui.batchQueueIds = list.map((e) => e.Entry_ID);
    state.ui.batchQueueIdx = 0;
    renderBatchCheckCurrent();
    openModal('batchCheckModal');
  }

  function renderBatchCheckCurrent() {
    // Keep only still-pending entries
    state.ui.batchQueueIds = state.ui.batchQueueIds.filter((id) => {
      const e = state.entries.find((x) => x.Entry_ID === id);
      return e && e.Status !== 'Completed';
    });

    if (state.ui.batchQueueIds.length === 0) {
      closeModal('batchCheckModal');
      showToast('🎉 All queued applications checked!');
      return;
    }

    if (state.ui.batchQueueIdx >= state.ui.batchQueueIds.length) {
      state.ui.batchQueueIdx = 0;
    }
    if (state.ui.batchQueueIdx < 0) {
      state.ui.batchQueueIdx = state.ui.batchQueueIds.length - 1;
    }

    const total = state.ui.batchQueueIds.length;
    const idx = state.ui.batchQueueIdx;
    const entry = state.entries.find((x) => x.Entry_ID === state.ui.batchQueueIds[idx]);
    if (!entry) return;

    const todayStr = getTodayStr();
    const p = getPriorityInfo(entry, todayStr);
    const portal = getStatusPortalForEntry(entry);

    document.getElementById('batchCheckTitle').textContent = `🔎 Status Check Queue (${idx + 1} of ${total})`;
    document.getElementById('bcCustomerName').textContent = entry.Customer_Name;
    const balTxt = entry.Balance > 0 ? ` • Bal: ${formatINR(entry.Balance)}` : ' • Paid Full';
    document.getElementById('bcCustomerMeta').textContent = `${entry.Service_Name} • 📞 ${entry.Mobile}${balTxt}`;
    document.getElementById('bcRefNo').textContent = entry.App_Ref_No;
    document.getElementById('btnBcCopyAndOpen').textContent = `🔎 Copy Ref & Open ${portal.name}`;

    const priEl = document.getElementById('bcPriorityBadge');
    const timeNice = formatDisplayTime(entry.Reminder_Time);
    if (p.tier === 0) {
      priEl.innerHTML = p.timePassedToday
        ? `<span class="badge badge-overdue">🔴 DUE NOW (${escapeHtml(timeNice)})</span>`
        : `<span class="badge badge-overdue">🔴 OVERDUE ${Math.abs(p.diff)}d</span>`;
    } else if (p.tier === 1) {
      priEl.innerHTML = `<span class="badge badge-today">🔔 CHECK TODAY</span>`;
    } else {
      priEl.innerHTML = `<span class="badge badge-pending">⏳ PENDING</span>`;
    }

    document.getElementById('bcRemarkInput').value = entry.Notes || '';
    document.getElementById('bcNextDays').value = '2';
    document.getElementById('btnBcPrev').disabled = total <= 1;
    document.getElementById('btnBcNext').disabled = total <= 1;
  }

  // ---------- SERVICE CATALOG CRUD ----------
  function handleServiceSubmit(ev) {
    ev.preventDefault();
    const editingId = document.getElementById('editingServiceId').value.trim();
    const name = document.getElementById('svcName').value.trim();
    const category = document.getElementById('svcCategory').value;
    if (!category || category === '__ADD_NEW__') {
      showToast('⚠️ Please select or save a Category first.');
      return;
    }
    const price = Math.max(0, Math.round(Number(document.getElementById('svcPrice').value) || 0));
    const days = Math.max(0, Math.round(Number(document.getElementById('svcReminderDays').value) || 0));
    const statusUrl = (document.getElementById('svcStatusUrl')?.value || '').trim();

    if (!name) {
      showToast('⚠️ Please enter a Service Name.');
      return;
    }

    const svc = normalizeService({
      Service_ID: editingId || makeUniqueId('SVC'),
      Service_Name: name,
      Category: category,
      Default_Price: price,
      Default_Reminder_Days: days,
      Active: 'Yes',
      Status_URL: statusUrl,
      Updated_At: new Date().toISOString()
    });

    if (editingId) {
      const idx = state.services.findIndex((s) => s.Service_ID === editingId);
      if (idx >= 0) state.services[idx] = svc;
      showToast(`✅ Updated "${svc.Service_Name}" (₹${svc.Default_Price})`);
    } else {
      state.services.push(svc);
      showToast(`✅ Added "${svc.Service_Name}" (₹${svc.Default_Price})`);
    }

    enqueueOp({ type: 'upsertService', data: svc });
    resetServiceForm();
    renderAll();
  }

  function resetServiceForm() {
    document.getElementById('editingServiceId').value = '';
    document.getElementById('svcName').value = '';
    document.getElementById('svcPrice').value = '';
    document.getElementById('svcReminderDays').value = '5';
    const urlEl = document.getElementById('svcStatusUrl');
    if (urlEl) urlEl.value = '';
    document.getElementById('btnSaveService').textContent = '➕ Add';
  }

  // ---------- SHEET SETUP ACTIONS ----------
  async function connectAndTestSheet() {
    const url = document.getElementById('sheetWebAppUrl').value.trim();
    const typedCounter = document.getElementById('setupCounterName').value.trim();
    const intervalSec = Number(document.getElementById('setupSyncInterval').value) || 0;
    const resBox = document.getElementById('sheetTestResult');

    resBox.className = 'test-result hidden';

    if (!url || !url.startsWith('https://script.google.com/')) {
      resBox.className = 'test-result err';
      resBox.textContent = '⚠️ Please paste a valid Google Apps Script Web App URL starting with https://script.google.com/macros/s/.../exec';
      return;
    }

    const btn = document.getElementById('btnConnectSheet');
    btn.disabled = true;
    btn.textContent = '⏳ Testing & assigning counter...';

    try {
      const explicitRename = Boolean(typedCounter && typedCounter !== state.settings.counterName);
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'registerCounter',
          deviceId: state.settings.deviceId,
          counterName: explicitRename ? typedCounter : '',
          explicitRename: explicitRename
        })
      });
      const data = await resp.json();
      if (!data || !data.ok) throw new Error((data && data.error) || 'Invalid response from script');

      state.settings.sheetUrl = url;
      state.settings.sheetName = data.sheetName || 'My Google Sheet';
      if (data.assignedCounterName) {
        state.settings.counterName = data.assignedCounterName;
        if (explicitRename) state.settings.counterCustomRenamed = true;
      } else if (typedCounter) {
        state.settings.counterName = typedCounter;
        state.settings.counterCustomRenamed = true;
      }
      if (Array.isArray(data.counters)) {
        state.counters = data.counters;
      }
      state.settings.syncIntervalSec = intervalSec;
      state.settings.lastSyncAt = new Date().toISOString();

      // If remote sheet is completely empty, push our starter service catalog automatically
      const remoteEntries = Array.isArray(data.entries) ? data.entries : [];
      const remoteServices = Array.isArray(data.services) ? data.services : [];

      if (remoteServices.length === 0 && state.services.length > 0) {
        state.services.forEach((s) => state.queue.push({ type: 'upsertService', data: s }));
      } else if (remoteServices.length > 0) {
        state.services = remoteServices.map(normalizeService);
      }

      if (remoteEntries.length > 0) {
        state.entries = remoteEntries.map(normalizeEntry);
      }

      saveLocal();
      pushPortalUserTrackerConfig();
      if (state.queue.length > 0) {
        await syncWithSheet(false);
      }
      restartPolling();
      renderAll();

      document.getElementById('setupCounterName').value = state.settings.counterName;
      resBox.className = 'test-result ok';
      resBox.textContent = `✅ Connected to "${state.settings.sheetName}" as ${state.settings.counterName}! Loaded ${remoteEntries.length} entries, ${state.services.length} services & ${state.counters.length || 1} counter(s).`;
      showToast(`🔗 Connected as ${state.settings.counterName}!`);
    } catch (err) {
      resBox.className = 'test-result err';
      resBox.textContent = `❌ Connection failed: ${err.message}. Make sure deployment is set to "Who has access: Anyone" and URL ends with /exec.`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🔗 Test & Connect Sheet';
    }
  }

  async function pushAllLocalToSheet() {
    if (!state.settings.sheetUrl) {
      showToast('⚠️ Connect your Google Sheet URL first.');
      return;
    }
    if (!confirm(`Push all ${state.entries.length} local entries and ${state.services.length} services to "${state.settings.sheetName}"?`)) return;
    state.services.forEach((s) => state.queue.push({ type: 'upsertService', data: s }));
    state.entries.forEach((e) => state.queue.push({ type: 'upsertEntry', data: e }));
    saveLocal();
    await syncWithSheet(true);
  }

  // ---------- DAY CLOSING REPORT, SHOP EXPENSES & ARCHIVE CLEANUP ----------
  function renderClosingReport() {
    const dateVal = document.getElementById('closingDateInput').value || getTodayStr();
    const scope = document.getElementById('closingScopeSelect').value || 'day';
    const isMonth = scope === 'month';
    const monthPrefix = dateVal.slice(0, 7);

    const periodEntries = state.entries.filter((e) =>
      isMonth ? String(e.Date || '').slice(0, 7) === monthPrefix : e.Date === dateVal
    );
    const periodExpenses = state.expenses.filter((x) =>
      isMonth ? String(x.Date || '').slice(0, 7) === monthPrefix : x.Date === dateVal
    );

    let cashIn = 0;
    let upiIn = 0;
    let grossIn = 0;
    let pendingCount = 0;
    let completedCount = 0;
    const ctrMap = {};

    periodEntries.forEach((e) => {
      const c = Number(e.Cash_Amount) || 0;
      const u = Number(e.UPI_Amount) || 0;
      const p = Number(e.Paid_Amount) || 0;
      cashIn += c;
      upiIn += u;
      grossIn += p;
      if (e.Status === 'Completed') completedCount++;
      else pendingCount++;

      const cn = (e.Counter_PC || 'Counter-1').trim();
      if (!ctrMap[cn]) ctrMap[cn] = { count: 0, cash: 0, upi: 0, total: 0 };
      ctrMap[cn].count++;
      ctrMap[cn].cash += c;
      ctrMap[cn].upi += u;
      ctrMap[cn].total += p;
    });

    let cashOut = 0;
    let upiOut = 0;
    periodExpenses.forEach((x) => {
      const amt = Number(x.Amount) || 0;
      if (x.Payment_Mode === 'UPI') upiOut += amt;
      else cashOut += amt;
    });
    const totalOut = cashOut + upiOut;
    const netCash = cashIn - cashOut;
    const netUpi = upiIn - upiOut;

    let globalPendingBal = 0;
    state.entries.forEach((e) => { globalPendingBal += Number(e.Balance) || 0; });

    document.getElementById('clNetCash').textContent = formatINR(netCash);
    document.getElementById('clCashFormula').textContent = `Collected ${formatINR(cashIn)} − Expenses ${formatINR(cashOut)}`;
    document.getElementById('clNetUpi').textContent = formatINR(netUpi);
    document.getElementById('clUpiFormula').textContent = `Collected ${formatINR(upiIn)} − Expenses ${formatINR(upiOut)}`;
    document.getElementById('clGrossTotal').textContent = formatINR(grossIn);
    document.getElementById('clServicesCount').textContent = `${periodEntries.length} services (${pendingCount} Pending • ${completedCount} Done)`;
    document.getElementById('clTotalExp').textContent = formatINR(totalOut);
    document.getElementById('clPendingBal').textContent = `All Pending Bal: ${formatINR(globalPendingBal)}`;

    // Per-counter box
    const ctrNames = Object.keys(ctrMap).sort();
    const ctrBox = document.getElementById('closingCounterBreakdown');
    if (ctrNames.length === 0) {
      ctrBox.innerHTML = '<strong>🖥️ By Counter:</strong> No entries recorded in this period yet.';
    } else {
      ctrBox.innerHTML =
        '<strong>🖥️ By Counter:</strong> ' +
        ctrNames
          .map((cn) => {
            const m = ctrMap[cn];
            return `<span style="display:inline-block;margin-left:8px;"><strong>${escapeHtml(cn)}</strong> (${m.count}): ${formatINR(m.total)} [💵 ${formatINR(m.cash)} | 📱 ${formatINR(m.upi)}]</span>`;
          })
          .join(' • ');
    }

    // Build crisp WhatsApp Closing Report text
    const shopTitle = state.settings.shopName || 'e-Sevai & Computer Shop';
    const labelPeriod = isMonth ? `Month ${monthPrefix}` : formatDisplayDate(dateVal);
    const lines = [
      `📊 *${shopTitle} — Closing Report*`,
      `📅 Period: ${labelPeriod}`,
      `🧾 Services: ${periodEntries.length} (${completedCount} Completed, ${pendingCount} Pending)`,
      `💰 Total Collected: ${formatINR(grossIn)}`,
      `   • 💵 Cash In: ${formatINR(cashIn)}`,
      `   • 📱 UPI In: ${formatINR(upiIn)}`,
      `💸 Expenses: ${formatINR(totalOut)} (Cash: ${formatINR(cashOut)} | UPI: ${formatINR(upiOut)})`,
      `✅ *Net Cash in Drawer: ${formatINR(netCash)}*`,
      `✅ *Net UPI: ${formatINR(netUpi)}*`,
      `⏳ Total Customer Balance Due: ${formatINR(globalPendingBal)}`
    ];
    if (ctrNames.length > 0) {
      lines.push('🖥️ *Counter Breakdown:*');
      ctrNames.forEach((cn) => {
        const m = ctrMap[cn];
        lines.push(`   • ${cn}: ${formatINR(m.total)} (Cash ${formatINR(m.cash)} / UPI ${formatINR(m.upi)})`);
      });
    }
    document.getElementById('closingReportPreview').value = lines.join('\n');
    document.getElementById('expTabCount').textContent = state.expenses.length;
  }

  function renderExpensesTable() {
    const tbody = document.getElementById('expensesTableBody');
    document.getElementById('expTabCount').textContent = state.expenses.length;
    if (!tbody) return;
    if (state.expenses.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#64748b;padding:20px;">No expenses logged yet. Add daily paper, tea, or wallet expenses above!</td></tr>';
      return;
    }
    const sorted = [...state.expenses].sort((a, b) => (b.Date + b.Created_At).localeCompare(a.Date + a.Created_At));
    tbody.innerHTML = sorted
      .map((x) => `
        <tr>
          <td>${formatDisplayDate(x.Date)}</td>
          <td><strong>${escapeHtml(x.Title)}</strong></td>
          <td><span class="badge badge-mode">${x.Payment_Mode === 'UPI' ? '📱 UPI' : '💵 Cash'}</span></td>
          <td><strong style="color:#c2410c;">${formatINR(x.Amount)}</strong></td>
          <td><span class="badge badge-pc">${escapeHtml(x.Counter_PC)}</span></td>
          <td class="th-actions">
            <button type="button" class="act-btn act-del" data-expdel="${escapeHtml(x.Expense_ID)}" title="Delete expense">🗑️</button>
          </td>
        </tr>
      `)
      .join('');
  }

  function handleExpenseSubmit(ev) {
    ev.preventDefault();
    const date = document.getElementById('expDate').value || getTodayStr();
    const title = document.getElementById('expTitle').value.trim();
    const amount = Math.round(Number(document.getElementById('expAmount').value) || 0);
    const mode = document.getElementById('expMode').value === 'UPI' ? 'UPI' : 'Cash';
    if (!title || amount <= 0) {
      showToast('⚠️ Enter expense description and amount > ₹0.');
      return;
    }
    const nowIso = new Date().toISOString();
    const exp = normalizeExpense({
      Expense_ID: makeUniqueId('EXP'),
      Date: date,
      Title: title,
      Amount: amount,
      Payment_Mode: mode,
      Counter_PC: state.settings.counterName || 'Counter-1',
      Notes: '',
      Created_At: nowIso,
      Updated_At: nowIso
    });
    state.expenses.unshift(exp);
    enqueueOp({ type: 'upsertExpense', data: exp });
    document.getElementById('expTitle').value = '';
    document.getElementById('expAmount').value = '';
    renderExpensesTable();
    renderClosingReport();
    showToast(`💸 Logged expense: ${exp.Title} (${formatINR(exp.Amount)} ${exp.Payment_Mode})`);
  }

  function getCompletedArchiveCandidates() {
    const range = document.getElementById('archiveRangeSelect')?.value || 'all_completed';
    const keepUnpaid = document.getElementById('chkKeepUnpaidCompleted')?.checked !== false;
    const todayStr = getTodayStr();

    return state.entries.filter((e) => {
      if (e.Status !== 'Completed') return false;
      if (keepUnpaid && (Number(e.Balance) || 0) > 0) return false;
      if (range === 'older_7') return diffDays(todayStr, e.Date) > 7;
      if (range === 'older_30') return diffDays(todayStr, e.Date) > 30;
      return true;
    });
  }

  function renderCleanArchiveModal() {
    const candidates = getCompletedArchiveCandidates();
    const summaryEl = document.getElementById('archiveMatchSummary');
    const btn = document.getElementById('btnDownloadAndClearCompleted');
    summaryEl.textContent =
      candidates.length > 0
        ? `${candidates.length} Completed ${candidates.length === 1 ? 'entry' : 'entries'} will be downloaded as an Excel/CSV backup FIRST and then cleared. (All Pending / Reminder rows stay 100% untouched!)`
        : 'No matching Completed entries found to clear. (Pending / Reminder rows are never deleted here.)';
    btn.disabled = candidates.length === 0;

    // Demo sample cleanup section
    const demoRows = state.entries.filter((e) => String(e.Entry_ID || '').startsWith('SRV-DEMO-'));
    const demoBox = document.getElementById('demoCleanupSection');
    if (demoRows.length > 0) {
      demoBox.classList.remove('hidden');
      document.getElementById('demoRowCountLbl').textContent = demoRows.length;
    } else {
      demoBox.classList.add('hidden');
    }
  }

  function downloadCsvForEntries(rows, filename) {
    const headers = ['Entry_ID', 'Date', 'Customer_Name', 'Mobile', 'Service_Name', 'App_Ref_No', 'Total_Amount', 'Paid_Amount', 'Balance', 'Payment_Mode', 'Cash_Amount', 'UPI_Amount', 'Status', 'Reminder_Date', 'Reminder_Time', 'Notes', 'Counter_PC', 'Completed_At'];
    const csvLines = [headers.join(',')];
    rows.forEach((e) => {
      const vals = headers.map((h) => {
        const s = String(e[h] == null ? '' : e[h]).replace(/"/g, '""');
        return `"${s}"`;
      });
      csvLines.push(vals.join(','));
    });
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  // ---------- EXPORT CSV & JSON BACKUP ----------
  function exportCsv() {
    downloadCsvForEntries(sortEntriesByPriority(state.entries), `eSevai_Service_Tracker_${getTodayStr()}.csv`);
    showToast('⬇️ CSV downloaded!');
  }

  function exportJsonBackup() {
    const payload = {
      exportedAt: new Date().toISOString(),
      shopName: state.settings.shopName,
      ownerWhatsapp: state.settings.ownerWhatsapp,
      counterName: state.settings.counterName,
      customCategories: state.customCategories,
      services: state.services,
      expenses: state.expenses,
      entries: state.entries
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `eSevai_Tracker_Backup_${getTodayStr()}.json`;
    a.click();
    showToast('⬇️ JSON backup downloaded!');
  }

  // ---------- MODALS ----------
  function openModal(id) {
    if (id === 'sheetSetupModal') {
      document.getElementById('sheetWebAppUrl').value = state.settings.sheetUrl || '';
      document.getElementById('setupCounterName').value = state.settings.counterCustomRenamed ? (state.settings.counterName || '') : '';
      const devTag = document.getElementById('setupDeviceIdTag');
      if (devTag) devTag.textContent = `(${state.settings.deviceId})`;
      document.getElementById('setupSyncInterval').value = String(state.settings.syncIntervalSec ?? 25);
      document.getElementById('gasCodePreview').textContent = GOOGLE_APPS_SCRIPT_CODE;
      document.getElementById('sheetTestResult').classList.add('hidden');
    }
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  // ---------- WIRE ALL EVENTS ----------
  function bindEvents() {
    // Entry Form Submit (+ ⚡ Save & Same Customer for multi-service entries)
    document.getElementById('entryForm').addEventListener('submit', (ev) => handleEntrySubmit(ev, false));
    document.getElementById('btnSaveSameCustomer').addEventListener('click', () => handleEntrySubmit(null, true));
    document.getElementById('btnCancelEdit').addEventListener('click', () => resetEntryForm(false));

    // Auto-fill Customer Name as soon as a known 10-digit Mobile Number is entered or pasted
    const mobileInput = document.getElementById('entryMobile');
    mobileInput.addEventListener('input', (ev) => {
      const cleaned = sanitizeIndianMobile(ev.target.value);
      if (ev.target.value !== cleaned) ev.target.value = cleaned;
      lookupAndAutofillCustomerByMobile(cleaned);
    });
    mobileInput.addEventListener('paste', (ev) => {
      const pasted = (ev.clipboardData || window.clipboardData)?.getData('text') || '';
      const cleaned = sanitizeIndianMobile(pasted);
      if (cleaned) {
        ev.preventDefault();
        mobileInput.value = cleaned;
        lookupAndAutofillCustomerByMobile(cleaned);
      }
    });

    // Family member 1-click switch pills (when multiple names share 1 mobile number)
    document.getElementById('familyNameChips').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pickname]');
      if (!btn) return;
      document.getElementById('entryCustomer').value = btn.dataset.pickname;
    });

    // Selecting a Service auto-fills Price + smart Status & Reminder Date!
    document.getElementById('entryService').addEventListener('change', (ev) => {
      const opt = ev.target.selectedOptions[0];
      if (!opt || !opt.value) return;
      const price = Number(opt.dataset.price);
      const days = Number(opt.dataset.days);

      if (!isNaN(price)) {
        document.getElementById('entryTotal').value = price;
        if (!document.getElementById('editingEntryId').value) {
          document.getElementById('entryPaid').value = price;
        }
        updateBalancePreview();
      }
      if (!document.getElementById('editingEntryId').value && !isNaN(days)) {
        if (days === 0) {
          setStatusMode('Completed');
          document.getElementById('entryReminderDate').value = '';
          setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', '');
          syncTodayTimeQuickVisibility('', 'todayTimeQuickWrap');
        } else {
          setStatusMode('Pending');
          const nextDate = addDaysStr(document.getElementById('entryDate').value || getTodayStr(), days);
          document.getElementById('entryReminderDate').value = nextDate;
          syncTodayTimeQuickVisibility(nextDate, 'todayTimeQuickWrap');
        }
      }
    });

    // Walk-in Ref Quick Fill
    document.getElementById('btnFillWalkin').addEventListener('click', () => {
      const now = new Date();
      const code = `WALKIN-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      document.getElementById('entryRefNo').value = code;
    });

    // Price / Collected / Quick Full & Zero buttons
    document.getElementById('entryTotal').addEventListener('input', updateBalancePreview);
    document.getElementById('entryPaid').addEventListener('input', updateBalancePreview);
    document.getElementById('btnFullPaid').addEventListener('click', () => {
      document.getElementById('entryPaid').value = document.getElementById('entryTotal').value || 0;
      if (state.ui.paymentMode === 'Unpaid') setPaymentMode('Cash');
      updateBalancePreview();
    });
    document.getElementById('btnZeroPaid').addEventListener('click', () => {
      document.getElementById('entryPaid').value = 0;
      setPaymentMode('Unpaid');
      updateBalancePreview();
    });

    // Payment mode & Status toggles
    document.getElementById('paymentModeGroup').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.mode-btn');
      if (btn) setPaymentMode(btn.dataset.mode);
    });
    document.getElementById('statusModeGroup').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.status-btn');
      if (btn) setStatusMode(btn.dataset.status);
    });

    // Quick reminder day chips + Today time chips (12-hour AM/PM picker)
    document.getElementById('entryReminderDate').addEventListener('change', (ev) => {
      const val = ev.target.value;
      syncTodayTimeQuickVisibility(val, 'todayTimeQuickWrap');
      if (val === getTodayStr() && !getTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm')) {
        setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', addMinutesToNowStr(60));
      }
    });
    document.querySelectorAll('#reminderDateSection .day-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const days = Number(chip.dataset.days);
        const nextDate = addDaysStr(getTodayStr(), isNaN(days) ? 1 : days);
        document.getElementById('entryReminderDate').value = nextDate;
        syncTodayTimeQuickVisibility(nextDate, 'todayTimeQuickWrap');
        if (nextDate === getTodayStr()) {
          if (!getTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm')) {
            setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', addMinutesToNowStr(60));
          }
          document.getElementById('entryReminderHour').focus();
        }
      });
    });
    document.querySelectorAll('#todayTimeQuickWrap .time-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const addMins = chip.dataset.addmins;
        const fixedTime = chip.dataset.fixedtime;
        setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', fixedTime || addMinutesToNowStr(Number(addMins) || 60));
      });
    });
    document.getElementById('btnClearReminder').addEventListener('click', () => {
      document.getElementById('entryReminderDate').value = '';
      setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', '');
      syncTodayTimeQuickVisibility('', 'todayTimeQuickWrap');
    });
    document.getElementById('btnClearReminderTime').addEventListener('click', () => {
      setTimePickerValue('entryReminderHour', 'entryReminderMin', 'entryReminderAmPm', '');
    });

    // Search & Filters
    document.getElementById('searchInput').addEventListener('input', (ev) => {
      state.ui.searchQuery = ev.target.value;
      renderEntriesTable();
    });
    document.getElementById('periodFilter').addEventListener('change', (ev) => {
      state.ui.periodFilter = ev.target.value;
      renderDashboardAndBanner();
      renderCounterSummaryBar();
      renderEntriesTable();
    });
    document.getElementById('serviceFilter').addEventListener('change', (ev) => {
      state.ui.serviceFilter = ev.target.value;
      renderEntriesTable();
    });
    document.getElementById('counterFilter').addEventListener('change', (ev) => {
      state.ui.counterFilter = ev.target.value;
      renderCounterSummaryBar();
      renderEntriesTable();
    });
    document.getElementById('counterSummaryBar').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pickcounter]');
      if (!btn) return;
      const chosen = btn.dataset.pickcounter;
      state.ui.counterFilter = (state.ui.counterFilter === chosen && chosen !== 'all') ? 'all' : chosen;
      document.getElementById('counterFilter').value = state.ui.counterFilter;
      renderCounterSummaryBar();
      renderEntriesTable();
    });

    document.getElementById('statusFilterTabs').addEventListener('click', (ev) => {
      const tab = ev.target.closest('.ftab');
      if (!tab || tab.id === 'btnOpenCheckQueueTab') return;
      setStatusFilterTab(tab.dataset.filter);
    });

    document.getElementById('btnStartBatchCheck').addEventListener('click', () => openBatchCheckQueue(true));
    document.getElementById('btnOpenCheckQueueTab').addEventListener('click', () => openBatchCheckQueue(false));
    document.getElementById('cardRemindersDue').addEventListener('click', () => setStatusFilterTab('due'));
    document.getElementById('btnShowUrgentOnly').addEventListener('click', () => setStatusFilterTab('due'));
    document.getElementById('cardBalanceDue').addEventListener('click', () => setStatusFilterTab('balance'));

    // Table Action Buttons (Delegated)
    document.getElementById('entriesTableBody').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const id = btn.dataset.id;
      if (act === 'complete') openCompleteModal(id);
      else if (act === 'checkportal') copyRefAndOpenPortal(id);
      else if (act === 'snooze') openSnoozeModal(id);
      else if (act === 'reopen') reopenEntry(id);
      else if (act === 'edit') loadEntryIntoForm(id);
      else if (act === 'delete') deleteEntry(id);
      else if (act === 'whatsapp') openWhatsAppForEntry(id);
    });

    // Batch Status Check Queue Modal controls
    document.getElementById('btnBcCopyOnly').addEventListener('click', async () => {
      const id = state.ui.batchQueueIds[state.ui.batchQueueIdx];
      const e = state.entries.find((x) => x.Entry_ID === id);
      if (!e) return;
      await copyTextQuietly(e.App_Ref_No);
      showToast(`📋 Copied "${e.App_Ref_No}"!`);
    });
    document.getElementById('btnBcCopyAndOpen').addEventListener('click', () => {
      const id = state.ui.batchQueueIds[state.ui.batchQueueIdx];
      if (id) copyRefAndOpenPortal(id);
    });
    document.getElementById('bcStageChips').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-stage]');
      if (!btn) return;
      document.getElementById('bcRemarkInput').value = btn.dataset.stage;
    });
    document.getElementById('btnBcStillPending').addEventListener('click', () => {
      const id = state.ui.batchQueueIds[state.ui.batchQueueIdx];
      const idx = state.entries.findIndex((x) => x.Entry_ID === id);
      if (idx < 0) return;
      const days = Number(document.getElementById('bcNextDays').value) || 2;
      const remark = document.getElementById('bcRemarkInput').value.trim();
      const nextDate = addDaysStr(getTodayStr(), days);
      const e = { ...state.entries[idx] };
      e.Reminder_Date = nextDate;
      e.Reminder_Time = '';
      if (remark) e.Notes = remark;
      e.Updated_At = new Date().toISOString();
      state.entries[idx] = normalizeEntry(e);
      enqueueOp({ type: 'upsertEntry', data: state.entries[idx] });
      renderAll();
      showToast(`⏰ ${e.Customer_Name} rescheduled to ${formatDisplayDate(nextDate)}`);
      state.ui.batchQueueIds.splice(state.ui.batchQueueIdx, 1);
      renderBatchCheckCurrent();
    });
    document.getElementById('btnBcApprovedDone').addEventListener('click', () => {
      const id = state.ui.batchQueueIds[state.ui.batchQueueIdx];
      const e = state.entries.find((x) => x.Entry_ID === id);
      if (!e) return;
      closeModal('batchCheckModal');
      openCompleteModal(e.Entry_ID);
    });
    document.getElementById('btnBcPrev').addEventListener('click', () => {
      state.ui.batchQueueIdx--;
      renderBatchCheckCurrent();
    });
    document.getElementById('btnBcNext').addEventListener('click', () => {
      state.ui.batchQueueIdx++;
      renderBatchCheckCurrent();
    });

    // Complete Modal
    document.getElementById('chkCollectRemaining').addEventListener('change', (ev) => {
      document.getElementById('settleModeWrap').classList.toggle('hidden', !ev.target.checked);
    });
    document.getElementById('settleModeGroup').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.mode-btn');
      if (!btn) return;
      state.ui.settleMode = btn.dataset.smode;
      document.querySelectorAll('#settleModeGroup .mode-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.smode === state.ui.settleMode);
      });
    });
    document.getElementById('btnConfirmComplete').addEventListener('click', () => confirmCompleteEntry(false));
    document.getElementById('btnConfirmCompleteWa').addEventListener('click', () => confirmCompleteEntry(true));

    // Smart WhatsApp Templates Modal
    document.getElementById('waShopNameInput').addEventListener('input', (ev) => {
      state.settings.shopName = ev.target.value.trim().slice(0, 50);
      saveLocal();
      pushPortalUserTrackerConfig();
      refreshWhatsAppPreview();
    });
    document.getElementById('waLangGroup').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wa-lang-btn');
      if (!btn) return;
      state.settings.waLang = btn.dataset.lang;
      saveLocal();
      document.querySelectorAll('#waLangGroup .wa-lang-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.lang === state.settings.waLang);
      });
      refreshWhatsAppPreview();
    });
    document.getElementById('waTemplateGroup').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wa-tpl-btn');
      if (!btn) return;
      state.ui.waTemplate = btn.dataset.tpl;
      document.querySelectorAll('#waTemplateGroup .wa-tpl-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.tpl === state.ui.waTemplate);
      });
      refreshWhatsAppPreview();
    });
    document.getElementById('btnCopyWaMessage').addEventListener('click', async () => {
      const msg = document.getElementById('waMessagePreview').value;
      try {
        await navigator.clipboard.writeText(msg);
        showToast('📋 Message copied!');
      } catch (_) {
        showToast('Select & copy the text from the box.');
      }
    });
    document.getElementById('btnSendWaNow').addEventListener('click', () => {
      const id = document.getElementById('waEntryId').value;
      const e = state.entries.find((x) => x.Entry_ID === id);
      if (!e) return;
      const msg = document.getElementById('waMessagePreview').value.trim();
      const phone = sanitizeIndianMobile(e.Mobile);
      const waPhone = phone.length === 10 ? `91${phone}` : phone;
      window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
      closeModal('whatsappModal');
      showToast(`💬 Opening WhatsApp for ${e.Customer_Name}...`);
    });

    // Snooze Modal
    document.getElementById('snoozeDateInput').addEventListener('change', (ev) => {
      const val = ev.target.value;
      syncTodayTimeQuickVisibility(val, 'snoozeTimeQuickWrap');
      if (val === getTodayStr() && !getTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm')) {
        setTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm', addMinutesToNowStr(60));
      }
    });
    document.querySelectorAll('.snooze-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const d = Number(chip.dataset.sdays);
        const nextDate = addDaysStr(getTodayStr(), isNaN(d) ? 1 : d);
        document.getElementById('snoozeDateInput').value = nextDate;
        syncTodayTimeQuickVisibility(nextDate, 'snoozeTimeQuickWrap');
        if (nextDate === getTodayStr() && !getTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm')) {
          setTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm', addMinutesToNowStr(60));
        }
      });
    });
    document.querySelectorAll('.snooze-time-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const addMins = chip.dataset.addmins;
        const fixedTime = chip.dataset.fixedtime;
        setTimePickerValue('snoozeHour', 'snoozeMin', 'snoozeAmPm', fixedTime || addMinutesToNowStr(Number(addMins) || 60));
      });
    });
    document.getElementById('btnConfirmSnooze').addEventListener('click', confirmSnoozeReminder);

    // Topbar & Modal Openers
    document.getElementById('btnOpenServices').addEventListener('click', () => openModal('servicesModal'));
    document.getElementById('btnQuickAddService').addEventListener('click', () => openModal('servicesModal'));
    document.getElementById('btnOpenClosing').addEventListener('click', () => {
      document.getElementById('closingDateInput').value = getTodayStr();
      document.getElementById('expDate').value = getTodayStr();
      document.getElementById('ownerWhatsappInput').value = state.settings.ownerWhatsapp || '';
      renderClosingReport();
      renderExpensesTable();
      openModal('closingModal');
    });
    document.getElementById('btnOpenCleanArchive').addEventListener('click', () => {
      renderCleanArchiveModal();
      openModal('cleanArchiveModal');
    });
    document.getElementById('btnOpenSheetSetup').addEventListener('click', () => openModal('sheetSetupModal'));

    // Closing Report & Expenses Modal controls
    document.getElementById('closingTabs').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-ctab]');
      if (!btn) return;
      const tab = btn.dataset.ctab;
      document.querySelectorAll('#closingTabs .mtab').forEach((b) => b.classList.toggle('active', b.dataset.ctab === tab));
      document.getElementById('closingTabPane').classList.toggle('hidden', tab !== 'closing');
      document.getElementById('expensesTabPane').classList.toggle('hidden', tab !== 'expenses');
      if (tab === 'closing') renderClosingReport();
      else renderExpensesTable();
    });
    document.getElementById('closingDateInput').addEventListener('change', renderClosingReport);
    document.getElementById('closingScopeSelect').addEventListener('change', renderClosingReport);
    document.getElementById('ownerWhatsappInput').addEventListener('input', (ev) => {
      const cleaned = sanitizeIndianMobile(ev.target.value);
      if (ev.target.value !== cleaned) ev.target.value = cleaned;
      state.settings.ownerWhatsapp = cleaned;
      saveLocal();
      pushPortalUserTrackerConfig();
    });
    document.getElementById('btnCopyClosingReport').addEventListener('click', async () => {
      const txt = document.getElementById('closingReportPreview').value;
      await copyTextQuietly(txt);
      showToast('📋 Closing report copied!');
    });
    document.getElementById('btnSendClosingWa').addEventListener('click', () => {
      const txt = document.getElementById('closingReportPreview').value;
      const ownerNum = sanitizeIndianMobile(document.getElementById('ownerWhatsappInput').value);
      const url = ownerNum.length === 10
        ? `https://wa.me/91${ownerNum}?text=${encodeURIComponent(txt)}`
        : `https://wa.me/?text=${encodeURIComponent(txt)}`;
      window.open(url, '_blank', 'noopener');
      showToast('💬 Opening Owner WhatsApp with Closing Report...');
    });
    document.getElementById('expenseForm').addEventListener('submit', handleExpenseSubmit);
    document.getElementById('expQuickChips').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-exptitle]');
      if (!btn) return;
      document.getElementById('expTitle').value = btn.dataset.exptitle;
      document.getElementById('expAmount').focus();
    });
    document.getElementById('expensesTableBody').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-expdel]');
      if (!btn) return;
      const id = btn.dataset.expdel;
      if (!confirm('Delete this expense entry?')) return;
      state.expenses = state.expenses.filter((x) => x.Expense_ID !== id);
      enqueueOp({ type: 'deleteExpense', id });
      renderExpensesTable();
      renderClosingReport();
      showToast('🗑️ Expense removed.');
    });

    // Download & Clean Old Completed Entries Modal controls
    document.getElementById('archiveRangeSelect').addEventListener('change', renderCleanArchiveModal);
    document.getElementById('chkKeepUnpaidCompleted').addEventListener('change', renderCleanArchiveModal);
    document.getElementById('btnDownloadAndClearCompleted').addEventListener('click', () => {
      const candidates = getCompletedArchiveCandidates();
      if (candidates.length === 0) return;
      if (!confirm(`Download CSV backup of ${candidates.length} Completed entries and then clear them from the tracker & Google Sheet?`)) return;

      // Step 1: Always download CSV archive FIRST so nothing is ever lost
      downloadCsvForEntries(candidates, `eSevai_Completed_Archive_${getTodayStr()}.csv`);

      // Step 2: Remove archived Completed rows locally & queue Google Sheet deletions
      const removeIds = new Set(candidates.map((c) => c.Entry_ID));
      state.entries = state.entries.filter((e) => !removeIds.has(e.Entry_ID));
      candidates.forEach((c) => state.queue.push({ type: 'deleteEntry', id: c.Entry_ID }));
      saveLocal();
      if (state.settings.sheetUrl) syncWithSheet(false);
      renderAll();
      renderCleanArchiveModal();
      showToast(`⬇️ Downloaded CSV backup & cleared ${candidates.length} Completed entries!`, 4500);
    });
    document.getElementById('btnClearDemoRows').addEventListener('click', () => {
      const demos = state.entries.filter((e) => String(e.Entry_ID || '').startsWith('SRV-DEMO-'));
      if (demos.length === 0) return;
      if (!confirm(`Remove all ${demos.length} built-in Demo sample entries?`)) return;
      state.entries = state.entries.filter((e) => !String(e.Entry_ID || '').startsWith('SRV-DEMO-'));
      demos.forEach((d) => state.queue.push({ type: 'deleteEntry', id: d.Entry_ID }));
      saveLocal();
      if (state.settings.sheetUrl) syncWithSheet(false);
      renderAll();
      renderCleanArchiveModal();
      showToast(`🧹 Cleared ${demos.length} Demo sample entries!`);
    });
    document.getElementById('syncStatusPill').addEventListener('click', () => openModal('sheetSetupModal'));
    document.getElementById('btnSyncNow').addEventListener('click', () => syncWithSheet(true));
    document.getElementById('btnExportCsv').addEventListener('click', exportCsv);

    // Pop out into a separate browser window so user can keep Tracker open alongside other apps
    const popoutBtn = document.getElementById('btnPopoutWindow');
    if (popoutBtn) {
      popoutBtn.addEventListener('click', () => {
        const w = window.open(window.location.href, 'RAGAI_eSevai_Tracker_Window', 'width=1380,height=880,menubar=no,toolbar=no,location=yes,resizable=yes,scrollbars=yes');
        if (!w) {
          window.open(window.location.href, '_blank', 'noopener');
        }
        showToast('↗️ Opened Tracker in a separate window!');
      });
    }

    // Counter PC Name Tag — Option C clean Rename modal with optional past-entries update
    document.getElementById('btnCounterTag').addEventListener('click', () => {
      const currentName = state.settings.counterName || 'Counter-1';
      const oldCount = state.entries.filter((e) => (e.Counter_PC || 'Counter-1').trim() === currentName).length;
      document.getElementById('renameCounterSub').textContent = `Current: ${currentName} (${state.settings.deviceId})`;
      const inp = document.getElementById('renameCounterInput');
      inp.value = currentName;

      const box = document.getElementById('renameOldEntriesBox');
      const chk = document.getElementById('chkUpdateOldCounterEntries');
      const lbl = document.getElementById('lblUpdateOldCounterEntries');
      if (oldCount > 0) {
        box.classList.remove('hidden');
        chk.checked = true;
        lbl.innerHTML = `Also update <strong>${oldCount}</strong> previous "<strong>${escapeHtml(currentName)}</strong>" ${oldCount === 1 ? 'entry' : 'entries'} to the new name`;
      } else {
        box.classList.add('hidden');
        chk.checked = false;
      }

      openModal('renameCounterModal');
      setTimeout(() => { inp.focus(); inp.select(); }, 40);
    });

    const handleConfirmRenameCounter = () => {
      const oldName = state.settings.counterName || 'Counter-1';
      const newName = document.getElementById('renameCounterInput').value.trim().slice(0, 24);
      if (!newName) {
        showToast('⚠️ Please enter a counter name.');
        return;
      }
      if (newName === oldName) {
        closeModal('renameCounterModal');
        return;
      }

      const updateOld = document.getElementById('chkUpdateOldCounterEntries').checked;
      let updatedCount = 0;
      if (updateOld) {
        const nowIso = new Date().toISOString();
        state.entries.forEach((e) => {
          if ((e.Counter_PC || 'Counter-1').trim() === oldName) {
            e.Counter_PC = newName;
            e.Updated_At = nowIso;
            updatedCount++;
          }
        });
        if (state.ui.counterFilter === oldName) {
          state.ui.counterFilter = newName;
        }
      }

      state.settings.counterName = newName;
      state.settings.counterCustomRenamed = true;
      saveLocal();
      closeModal('renameCounterModal');
      renderAll();
      syncCounterRenameToSheet(oldName, newName, updateOld);

      if (updateOld && updatedCount > 0) {
        showToast(`🖥️ Renamed to "${newName}" & updated ${updatedCount} past entries!`);
      } else {
        showToast(`🖥️ Switched to "${newName}" (old "${oldName}" entries kept separate).`);
      }
    };

    document.getElementById('btnConfirmRenameCounter').addEventListener('click', handleConfirmRenameCounter);
    document.getElementById('renameCounterInput').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        handleConfirmRenameCounter();
      }
    });

    // Services Modal Form & Custom Category Controls
    const openNewCategoryBar = () => {
      const bar = document.getElementById('newCategoryBar');
      const inp = document.getElementById('newCategoryInput');
      bar.classList.remove('hidden');
      inp.value = '';
      inp.focus();
    };
    const closeNewCategoryBar = () => {
      document.getElementById('newCategoryBar').classList.add('hidden');
      const sel = document.getElementById('svcCategory');
      if (sel.value === '__ADD_NEW__') sel.value = getAllCategories()[0] || 'Other';
    };

    document.getElementById('btnAddCategory').addEventListener('click', openNewCategoryBar);
    document.getElementById('svcCategory').addEventListener('change', (ev) => {
      if (ev.target.value === '__ADD_NEW__') openNewCategoryBar();
    });
    document.getElementById('btnConfirmNewCategory').addEventListener('click', () => {
      const val = document.getElementById('newCategoryInput').value;
      if (addNewCategory(val)) {
        document.getElementById('newCategoryBar').classList.add('hidden');
      }
    });
    document.getElementById('newCategoryInput').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const val = ev.target.value;
        if (addNewCategory(val)) {
          document.getElementById('newCategoryBar').classList.add('hidden');
        }
      } else if (ev.key === 'Escape') {
        closeNewCategoryBar();
      }
    });
    document.getElementById('btnCancelNewCategory').addEventListener('click', closeNewCategoryBar);

    document.getElementById('customCategoriesWrap').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-delcat]');
      if (!btn) return;
      const catName = btn.dataset.delcat;
      const inUseCount = state.services.filter((s) => s.Category === catName).length;
      if (inUseCount > 0) {
        showToast(`⚠️ "${catName}" is used by ${inUseCount} service(s). Edit or remove those services first.`);
        return;
      }
      state.customCategories = state.customCategories.filter((c) => c.toLowerCase() !== catName.toLowerCase());
      saveLocal();
      populateCategoryDropdown();
      showToast(`🗑️ Removed category "${catName}".`);
    });

    document.getElementById('serviceForm').addEventListener('submit', handleServiceSubmit);
    document.getElementById('servicesTableBody').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-svcact]');
      if (!btn) return;
      const act = btn.dataset.svcact;
      const id = btn.dataset.id;
      if (act === 'edit') {
        const s = state.services.find((x) => x.Service_ID === id);
        if (!s) return;
        document.getElementById('editingServiceId').value = s.Service_ID;
        document.getElementById('svcName').value = s.Service_Name;
        populateCategoryDropdown(s.Category);
        document.getElementById('svcPrice').value = s.Default_Price;
        document.getElementById('svcReminderDays').value = s.Default_Reminder_Days;
        const urlEl = document.getElementById('svcStatusUrl');
        if (urlEl) urlEl.value = s.Status_URL || '';
        document.getElementById('btnSaveService').textContent = '💾 Update';
      } else if (act === 'delete') {
        const s = state.services.find((x) => x.Service_ID === id);
        if (!s || !confirm(`Delete service "${s.Service_Name}"?`)) return;
        state.services = state.services.filter((x) => x.Service_ID !== id);
        enqueueOp({ type: 'deleteService', id });
        renderAll();
        showToast('🗑️ Service removed.');
      }
    });

    document.getElementById('btnResetStarterServices').addEventListener('click', () => {
      if (!confirm('Add any missing starter TN e-Sevai services back to your list?')) return;
      STARTER_SERVICES.forEach((starter) => {
        if (!state.services.some((s) => s.Service_ID === starter.Service_ID)) {
          const svc = normalizeService(starter);
          state.services.push(svc);
          enqueueOp({ type: 'upsertService', data: svc });
        }
      });
      renderAll();
      showToast('✅ Starter services restored.');
    });

    // Sheet Setup Modal Controls
    document.getElementById('btnCopyGasCode').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
        showToast('📋 Google Apps Script copied! Paste into Extensions → Apps Script.');
      } catch (_) {
        document.getElementById('gasCodePreview').classList.remove('hidden');
        showToast('Select and copy the script shown below.');
      }
    });

    document.getElementById('btnToggleGasPreview').addEventListener('click', () => {
      document.getElementById('gasCodePreview').classList.toggle('hidden');
    });

    document.getElementById('btnConnectSheet').addEventListener('click', connectAndTestSheet);
    document.getElementById('btnPushLocalToSheet').addEventListener('click', pushAllLocalToSheet);
    document.getElementById('btnDisconnectSheet').addEventListener('click', () => {
      if (!state.settings.sheetUrl) return;
      if (!confirm('Disconnect Google Sheet and use Local Mode only?')) return;
      state.settings.sheetUrl = '';
      state.settings.sheetName = '';
      state.queue = [];
      saveLocal();
      pushPortalUserTrackerConfig();
      restartPolling();
      renderAll();
      document.getElementById('sheetWebAppUrl').value = '';
      showToast('Disconnected — running in Local Mode.');
    });

    // JSON Backup & Restore
    document.getElementById('btnExportJson').addEventListener('click', exportJsonBackup);
    document.getElementById('inputImportJson').addEventListener('change', (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (typeof parsed.shopName === 'string') state.settings.shopName = parsed.shopName;
          if (typeof parsed.ownerWhatsapp === 'string') state.settings.ownerWhatsapp = parsed.ownerWhatsapp;
          if (Array.isArray(parsed.customCategories)) state.customCategories = parsed.customCategories;
          if (Array.isArray(parsed.services)) state.services = parsed.services.map(normalizeService);
          if (Array.isArray(parsed.expenses)) state.expenses = parsed.expenses.map(normalizeExpense);
          if (Array.isArray(parsed.entries)) state.entries = parsed.entries.map(normalizeEntry);
          saveLocal();
          renderAll();
          showToast(`✅ Restored ${state.entries.length} entries & ${state.services.length} services!`);
        } catch (err) {
          showToast('❌ Invalid JSON backup file.');
        }
      };
      reader.readAsText(file);
      ev.target.value = '';
    });

    // Close modals via close buttons or backdrop click
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
      overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) overlay.classList.add('hidden');
      });
    });

    // Live sync across multiple tabs on same PC immediately
    window.addEventListener('storage', (ev) => {
      if (ev.key === STORAGE_KEYS.entries || ev.key === STORAGE_KEYS.services || ev.key === STORAGE_KEYS.settings) {
        loadLocal();
        renderAll();
      }
    });
  }

  function setStatusFilterTab(filter) {
    state.ui.statusFilter = filter;
    document.querySelectorAll('#statusFilterTabs .ftab').forEach((t) => {
      t.classList.toggle('active', t.dataset.filter === filter);
    });
    renderEntriesTable();
  }

  // Live 1-minute clock tick so Today's timed reminders auto-escalate to "DUE NOW" on time
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      renderDashboardAndBanner();
      renderEntriesTable();
    }
  }, 60000);

  // ---------- INIT ----------
  loadLocal();
  if (PORTAL_CTX.isPortal && PORTAL_CTX.userName) {
    const accBadge = document.getElementById('portalAccountBadge');
    const accName = document.getElementById('portalAccountName');
    if (accBadge && accName) {
      accName.textContent = PORTAL_CTX.userName;
      accBadge.classList.remove('hidden');
    }
  }
  bindEvents();
  resetEntryForm();
  renderAll();
  restartPolling();
  if (PORTAL_CTX.isPortal && PORTAL_CTX.userId) {
    pullPortalUserTrackerConfig().then(() => {
      if (state.settings.sheetUrl) syncWithSheet(false);
    });
  } else if (state.settings.sheetUrl) {
    syncWithSheet(false);
  }
})();
