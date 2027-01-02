/**
 * RAGAI e-Sevai & Computer Shop Service Tracker — Google Sheets Sync Backend
 * --------------------------------------------------------------------------
 * Paste this entire script into your Google Sheet:
 *   Extensions -> Apps Script -> Replace everything -> Save -> Deploy -> Web App
 *   Execute as: Me | Who has access: Anyone
 *
 * Features:
 * - Auto-creates "Service_Entries", "Service_Catalog", and "Counters" tabs
 * - Auto-assigns Counter-1, Counter-2, Counter-3... uniquely to each new PC/browser
 * - Multi-PC safe using LockService.getScriptLock() (zero overwrites between counters)
 * - Row-level upsert & delete by unique Entry_ID / Service_ID
 * - Supports batch offline-queue sync + full snapshot pull in one fast call
 */

const ENTRIES_SHEET = 'Service_Entries';
const CATALOG_SHEET = 'Service_Catalog';
const COUNTERS_SHEET = 'Counters';
const EXPENSES_SHEET = 'Shop_Expenses';

const ENTRY_HEADERS = [
  'Entry_ID',
  'Date',
  'Customer_Name',
  'Mobile',
  'Service_Name',
  'App_Ref_No',
  'Total_Amount',
  'Paid_Amount',
  'Balance',
  'Payment_Mode',
  'Cash_Amount',
  'UPI_Amount',
  'Status',
  'Reminder_Date',
  'Reminder_Time',
  'Notes',
  'Counter_PC',
  'Created_At',
  'Updated_At',
  'Completed_At'
];

const CATALOG_HEADERS = [
  'Service_ID',
  'Service_Name',
  'Category',
  'Default_Price',
  'Default_Reminder_Days',
  'Active',
  'Updated_At',
  'Status_URL'
];

const COUNTER_HEADERS = [
  'Device_ID',
  'Counter_Name',
  'First_Seen',
  'Last_Seen'
];

const EXPENSE_HEADERS = [
  'Expense_ID',
  'Date',
  'Title',
  'Amount',
  'Payment_Mode',
  'Counter_PC',
  'Notes',
  'Created_At',
  'Updated_At'
];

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
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  const lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground(headerBg);
    headerRange.setFontColor('#ffffff');
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else {
    const existingHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (!existingHeaders[0]) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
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

  // Brand-new PC/Browser: auto-assign lowest available Counter-1, Counter-2, Counter-3...
  let assignedName = '';
  if (explicitRename && requestedName) {
    assignedName = requestedName;
  } else {
    let n = 1;
    while (usedNames['counter-' + n]) {
      n++;
    }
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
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
      const existingStr = (existingUpdated instanceof Date)
        ? existingUpdated.toISOString()
        : String(existingUpdated || '');
      if (existingStr && String(obj.Updated_At) < existingStr) {
        return; // Keep newer edit made by another PC
      }
    }
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([rowValues]);
  } else {
    sheet.appendRow(rowValues);
  }
}

function deleteRow_(sheetName, idKey, idVal) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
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
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
