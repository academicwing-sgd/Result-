/**
 * Thread-safe Google Sheets Repository:
 * - Script LockService concurrency protection (25s waitLock)
 * - Per-request in-memory read cache (_execCache)
 * - Cross-request CacheService caching for reference/master sheets
 * - Automatic JS Date cell normalization (prevents ISO string corruption & date-shift)
 * - Batched appendRows, batchUpsertByKey, batchUpdateWhere, and replaceWhere
 */
const SheetRepository = {
  _execCache: {},
  _lockDepth: 0,
  CACHEABLE_SHEETS: {
    Settings: 120,
    Colleges: 120,
    Classes: 120,
    Subjects: 120,
    Examinations: 60,
    Exam_Classes: 60,
    Exam_Subjects: 60,
    Users: 30,
    Sessions: 25,
    Teachers: 60,
    Teacher_Assignments: 60,
    Students: 45,
    Notifications: 30,
    Form_Templates: 45,
    Form_Assignments: 45
  },

  DATE_ONLY_COLUMNS: {
    start_date: true,
    end_date: true,
    report_date: true
  },

  isTrue: function (val) {
    return val === true || String(val).toUpperCase() === 'TRUE' || String(val) === '1';
  },

  normalizeCellValue_: function (headerName, rawVal, ssTimeZone) {
    if (rawVal instanceof Date) {
      if (this.DATE_ONLY_COLUMNS[headerName]) {
        return Utilities.formatDate(rawVal, ssTimeZone || 'Asia/Karachi', 'yyyy-MM-dd');
      }
      return rawVal.toISOString();
    }
    return rawVal;
  },

  clearExecCache: function () {
    this._execCache = {};
    this._lockDepth = 0;
    if (typeof clearCentralSpreadsheetCache_ === 'function') {
      clearCentralSpreadsheetCache_();
    }
  },

  getAuthCacheVersion: function () {
    try {
      return CacheService.getScriptCache().get('AUTH_CACHE_VER') || '1';
    } catch (_e) {
      return '1';
    }
  },

  bumpAuthCacheVersion: function () {
    try {
      CacheService.getScriptCache().put(
        'AUTH_CACHE_VER',
        String(Date.now()) + '_' + String(Math.floor(Math.random() * 10000)),
        21600
      );
    } catch (_e) {
      // Ignore CacheService unavailability
    }
  },

  invalidateCache: function (sheetName) {
    if (sheetName) {
      delete this._execCache[sheetName];
      if (this.CACHEABLE_SHEETS[sheetName]) {
        try {
          CacheService.getScriptCache().remove('SHEET_V1_' + sheetName);
        } catch (_e) {
          // Ignore CacheService unavailability
        }
      }
      if (sheetName === 'Sessions' || sheetName === 'Users') {
        this.bumpAuthCacheVersion();
      }
    }
  },

  invalidateAllCaches: function () {
    this._execCache = {};
    try {
      const keys = Object.keys(this.CACHEABLE_SHEETS).map(function (s) { return 'SHEET_V1_' + s; });
      if (keys.length > 0) CacheService.getScriptCache().removeAll(keys);
    } catch (_e) {
      // Ignore CacheService unavailability
    }
    this.bumpAuthCacheVersion();
  },

  readAll: function (sheetName) {
    if (this._execCache[sheetName]) {
      return this._execCache[sheetName].map(function (r) { return Object.assign({}, r); });
    }

    const ttl = this.CACHEABLE_SHEETS[sheetName] || 0;
    if (ttl > 0) {
      try {
        const cached = CacheService.getScriptCache().get('SHEET_V1_' + sheetName);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            this._execCache[sheetName] = parsed;
            return parsed.map(function (r) { return Object.assign({}, r); });
          }
        }
      } catch (_e) {
        // Fallback to live sheet read
      }
    }

    const ss = getCentralSpreadsheet_();
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      throw new Error('Missing worksheet: ' + sheetName + '. Run Workbook Bootstrap first.');
    }
    const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
    const values = sheet.getDataRange().getValues();
    if (values.length <= 1) {
      this._execCache[sheetName] = [];
      return [];
    }
    const headers = values[0];
    const rows = [];
    for (let i = 1; i < values.length; i++) {
      const rowObj = {};
      let hasData = false;
      for (let c = 0; c < headers.length; c++) {
        const header = String(headers[c]);
        const normalized = this.normalizeCellValue_(header, values[i][c], ssTimeZone);
        rowObj[header] = normalized;
        if (normalized !== '' && normalized !== null && normalized !== undefined) hasData = true;
      }
      if (hasData) {
        rowObj._rowIndex = i + 1;
        rows.push(rowObj);
      }
    }

    this._execCache[sheetName] = rows;
    if (ttl > 0) {
      try {
        const serialized = JSON.stringify(rows);
        if (serialized.length < 95000) {
          CacheService.getScriptCache().put('SHEET_V1_' + sheetName, serialized, ttl);
        }
      } catch (_e) {
        // Skip cache if size exceeds 100KB ScriptCache quota
      }
    }
    return rows.map(function (r) { return Object.assign({}, r); });
  },

  appendRow: function (sheetName, record) {
    this.appendRows(sheetName, [record]);
    return record;
  },

  appendRows: function (sheetName, records) {
    if (!Array.isArray(records) || records.length === 0) return [];
    const self = this;
    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) throw new Error('Missing worksheet: ' + sheetName);
      const headers = SHEET_SCHEMAS[sheetName];
      const rowsToWrite = records.map(function (rec) {
        return headers.map(function (h) {
          return rec[h] !== undefined && rec[h] !== null ? rec[h] : '';
        });
      });
      const startRow = Math.max(2, sheet.getLastRow() + 1);
      const range = sheet.getRange(startRow, 1, rowsToWrite.length, headers.length);
      range.setNumberFormat('@');
      range.setValues(rowsToWrite);
      self.invalidateCache(sheetName);
      return records;
    });
  },

  updateRowByKey: function (sheetName, keyColumn, keyValue, updates) {
    const map = {};
    map[String(keyValue)] = updates;
    const res = this.batchUpsertByKey(sheetName, keyColumn, map, []);
    return res.updated > 0;
  },

  batchUpsertByKey: function (sheetName, keyColumn, updatesByKey, newRecords) {
    const self = this;
    const hasUpdates = updatesByKey && Object.keys(updatesByKey).length > 0;
    const hasInserts = Array.isArray(newRecords) && newRecords.length > 0;
    if (!hasUpdates && !hasInserts) return { updated: 0, inserted: 0 };

    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) throw new Error('Missing worksheet: ' + sheetName);
      const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
      const headers = SHEET_SCHEMAS[sheetName];
      const keyIdx = headers.indexOf(keyColumn);
      if (keyIdx === -1) throw new Error('Invalid key column: ' + keyColumn);

      let updatedCount = 0;
      if (hasUpdates) {
        const values = sheet.getDataRange().getValues();
        let dirty = false;
        for (let i = 1; i < values.length; i++) {
          const key = String(values[i][keyIdx]);
          const patch = updatesByKey[key];
          if (patch) {
            for (let c = 0; c < headers.length; c++) {
              const h = headers[c];
              if (patch[h] !== undefined) {
                values[i][c] = patch[h];
              } else if (values[i][c] instanceof Date) {
                values[i][c] = self.normalizeCellValue_(h, values[i][c], ssTimeZone);
              }
            }
            updatedCount += 1;
            dirty = true;
          }
        }
        if (dirty && values.length > 1) {
          const updateRange = sheet.getRange(2, 1, values.length - 1, headers.length);
          updateRange.setNumberFormat('@');
          updateRange.setValues(values.slice(1));
        }
      }

      let insertedCount = 0;
      if (hasInserts) {
        const rowsToWrite = newRecords.map(function (rec) {
          return headers.map(function (h) {
            return rec[h] !== undefined && rec[h] !== null ? rec[h] : '';
          });
        });
        const startRow = Math.max(2, sheet.getLastRow() + 1);
        const insRange = sheet.getRange(startRow, 1, rowsToWrite.length, headers.length);
        insRange.setNumberFormat('@');
        insRange.setValues(rowsToWrite);
        insertedCount = rowsToWrite.length;
      }

      self.invalidateCache(sheetName);
      return { updated: updatedCount, inserted: insertedCount };
    });
  },

  batchUpdateWhere: function (sheetName, predicateFn, patchObj) {
    const self = this;
    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) throw new Error('Missing worksheet: ' + sheetName);
      const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
      const headers = SHEET_SCHEMAS[sheetName];
      const values = sheet.getDataRange().getValues();
      if (values.length <= 1) return 0;

      let changed = 0;
      for (let i = 1; i < values.length; i++) {
        const rowObj = {};
        for (let c = 0; c < headers.length; c++) {
          const h = headers[c];
          rowObj[h] = self.normalizeCellValue_(h, values[i][c], ssTimeZone);
        }
        if (predicateFn(rowObj)) {
          for (let c = 0; c < headers.length; c++) {
            const h = headers[c];
            if (patchObj[h] !== undefined) {
              values[i][c] = patchObj[h];
            } else if (values[i][c] instanceof Date) {
              values[i][c] = rowObj[h];
            }
          }
          changed += 1;
        }
      }
      if (changed > 0) {
        const range = sheet.getRange(2, 1, values.length - 1, headers.length);
        range.setNumberFormat('@');
        range.setValues(values.slice(1));
        self.invalidateCache(sheetName);
      }
      return changed;
    });
  },

  replaceWhere: function (sheetName, matchFn, newRecords) {
    const self = this;
    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) throw new Error('Missing worksheet: ' + sheetName);
      const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
      const headers = SHEET_SCHEMAS[sheetName];
      const values = sheet.getDataRange().getValues();
      const keptRows = [headers];

      for (let i = 1; i < values.length; i++) {
        const rowObj = {};
        let hasData = false;
        for (let c = 0; c < headers.length; c++) {
          const h = headers[c];
          const val = self.normalizeCellValue_(h, values[i][c], ssTimeZone);
          rowObj[h] = val;
          values[i][c] = val;
          if (val !== '' && val !== null && val !== undefined) hasData = true;
        }
        if (hasData && !matchFn(rowObj)) {
          keptRows.push(headers.map(function (h, idx) {
            return idx < values[i].length ? values[i][idx] : '';
          }));
        }
      }

      (newRecords || []).forEach(function (rec) {
        keptRows.push(headers.map(function (h) {
          return rec[h] !== undefined && rec[h] !== null ? rec[h] : '';
        }));
      });

      sheet.clearContents();
      const targetRange = sheet.getRange(1, 1, keptRows.length, headers.length);
      if (keptRows.length > 1) {
        sheet.getRange(2, 1, keptRows.length - 1, headers.length).setNumberFormat('@');
      }
      targetRange.setValues(keptRows);
      self.invalidateCache(sheetName);
      return (newRecords || []).length;
    });
  },

  withLock: function (fn) {
    if (this._lockDepth > 0) {
      this._lockDepth += 1;
      try {
        return fn();
      } finally {
        this._lockDepth -= 1;
      }
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    this._lockDepth = 1;
    try {
      return fn();
    } finally {
      this._lockDepth = 0;
      lock.releaseLock();
    }
  }
};
