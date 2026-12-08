/**
 * Thread-safe Google Sheets repository with:
 * 1. LockService concurrency protection (25s waitLock)
 * 2. Per-request in-memory read cache (_execCache)
 * 3. Cross-request CacheService caching for reference/master sheets (120s TTL)
 * 4. Single-call batched appendRows & batchUpsertByKey to stay well within GAS quotas
 */
const SheetRepository = {
  _execCache: {},
  CACHEABLE_SHEETS: {
    Settings: 120,
    Colleges: 120,
    Classes: 120,
    Subjects: 120,
    Examinations: 60,
    Exam_Classes: 60,
    Exam_Subjects: 60
  },

  clearExecCache: function () {
    this._execCache = {};
  },

  invalidateCache: function (sheetName) {
    if (sheetName) {
      delete this._execCache[sheetName];
      if (this.CACHEABLE_SHEETS[sheetName]) {
        try {
          CacheService.getScriptCache().remove('SHEET_V1_' + sheetName);
        } catch (_e) {
          // Ignore CacheService unavailability in tests
        }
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
      throw new Error('Missing worksheet: ' + sheetName);
    }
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
        rowObj[headers[c]] = values[i][c];
        if (values[i][c] !== '' && values[i][c] !== null) hasData = true;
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
        // Skip script cache when payload exceeds 100KB limit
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
      const headers = SHEET_SCHEMAS[sheetName];
      const rowsToWrite = records.map(function (rec) {
        return headers.map(function (h) {
          return rec[h] !== undefined && rec[h] !== null ? rec[h] : '';
        });
      });
      const startRow = Math.max(2, sheet.getLastRow() + 1);
      sheet.getRange(startRow, 1, rowsToWrite.length, headers.length).setValues(rowsToWrite);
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
      const headers = SHEET_SCHEMAS[sheetName];
      const keyIdx = headers.indexOf(keyColumn);
      if (keyIdx === -1) throw new Error('Invalid key column: ' + keyColumn);

      var updatedCount = 0;
      if (hasUpdates) {
        const values = sheet.getDataRange().getValues();
        var dirty = false;
        for (let i = 1; i < values.length; i++) {
          const key = String(values[i][keyIdx]);
          const patch = updatesByKey[key];
          if (patch) {
            for (let c = 0; c < headers.length; c++) {
              const h = headers[c];
              if (patch[h] !== undefined) {
                values[i][c] = patch[h];
              }
            }
            updatedCount += 1;
            dirty = true;
          }
        }
        if (dirty && values.length > 1) {
          sheet.getRange(2, 1, values.length - 1, headers.length).setValues(values.slice(1));
        }
      }

      var insertedCount = 0;
      if (hasInserts) {
        const rowsToWrite = newRecords.map(function (rec) {
          return headers.map(function (h) {
            return rec[h] !== undefined && rec[h] !== null ? rec[h] : '';
          });
        });
        const startRow = Math.max(2, sheet.getLastRow() + 1);
        sheet.getRange(startRow, 1, rowsToWrite.length, headers.length).setValues(rowsToWrite);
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
      const headers = SHEET_SCHEMAS[sheetName];
      const values = sheet.getDataRange().getValues();
      if (values.length <= 1) return 0;
      var changed = 0;
      for (let i = 1; i < values.length; i++) {
        const rowObj = {};
        for (let c = 0; c < headers.length; c++) {
          rowObj[headers[c]] = values[i][c];
        }
        if (predicateFn(rowObj)) {
          for (let c = 0; c < headers.length; c++) {
            const h = headers[c];
            if (patchObj[h] !== undefined) {
              values[i][c] = patchObj[h];
            }
          }
          changed += 1;
        }
      }
      if (changed > 0) {
        sheet.getRange(2, 1, values.length - 1, headers.length).setValues(values.slice(1));
        self.invalidateCache(sheetName);
      }
      return changed;
    });
  },

  withLock: function (fn) {
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      return fn();
    } finally {
      lock.releaseLock();
    }
  }
};
