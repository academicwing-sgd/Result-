/**
 * High-Performance, Thread-Safe Google Sheets Repository:
 * - Script LockService concurrency protection (25s waitLock)
 * - Per-request in-memory read cache (_execCache), version cache (_verCache), & sheet handle cache
 * - Cross-request chunked CacheService storage (compact columnar encoding, up to ~1 MB per entry,
 *   bypassing Apps Script's 100 KB per-key quota) with batched getAll()/putAll()
 * - O(1) version-token invalidation across both sheet caches and computed payload caches
 * - Batched multi-sheet reading via prefetch()/readMany() using Sheets API v4 batchGet
 *   when enabled, with automatic SpreadsheetApp fallback
 * - Automatic JS Date cell normalization (prevents ISO string corruption & date-shift)
 * - Batched appendRows, batchUpsertByKey, batchUpdateWhere, and replaceWhere
 */
const SheetRepository = {
  _execCache: {},
  _verCache: {},
  _sheetHandleCache: {},
  _lockDepth: 0,

  CACHE_CHUNK_BYTES: 80000,
  CACHE_MAX_CHUNKS: 12,
  VERSION_TTL_SEC: 21600,

  CACHEABLE_SHEETS: {
    Settings: 180,
    Colleges: 180,
    Classes: 180,
    Subjects: 180,
    Examinations: 120,
    Exam_Classes: 120,
    Exam_Subjects: 120,
    Users: 60,
    Sessions: 45,
    Teachers: 120,
    Teacher_Assignments: 120,
    Students: 90,
    Student_Exam_Registrations: 90,
    Teacher_Submissions: 60,
    College_Submissions: 60,
    Subject_Summary: 60,
    College_Summary: 60,
    District_Reviews: 60,
    Result_Entries: 45,
    Notifications: 45,
    Audit_Logs: 45,
    Form_Templates: 90,
    Form_Fields: 90,
    Form_Assignments: 90,
    Form_Submissions: 60,
    Form_Responses: 45,
    Import_Logs: 60,
    Backup_Logs: 60,
    Grace_Marks: 45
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

  _getScriptCache_: function () {
    try {
      return CacheService.getScriptCache();
    } catch (_e) {
      return null;
    }
  },

  _cloneRows_: function (rows) {
    const out = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      out[i] = Object.assign({}, rows[i]);
    }
    return out;
  },

  _safeKeyHash_: function (rawKey) {
    const s = String(rawKey || '');
    if (s.length <= 180 && /^[A-Za-z0-9_:\-|.]+$/.test(s)) {
      return s;
    }
    try {
      const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
      let hex = '';
      for (let i = 0; i < bytes.length; i++) {
        const v = (bytes[i] & 0xff).toString(16);
        hex += v.length === 1 ? '0' + v : v;
      }
      return hex.slice(0, 40);
    } catch (_e) {
      return s.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 120);
    }
  },

  _utf8CharBytes_: function (code) {
    if (code < 0x80) return 1;
    if (code < 0x800) return 2;
    if (code >= 0xd800 && code <= 0xdbff) return 4;
    if (code >= 0xdc00 && code <= 0xdfff) return 0;
    return 3;
  },

  _splitIntoUtf8Chunks_: function (str, maxBytes, maxChunks) {
    if (str.length <= Math.floor(maxBytes / 3)) {
      return [str];
    }
    const chunks = [];
    let start = 0;
    let byteCount = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      const b = this._utf8CharBytes_(code);
      if (b === 0) continue; // low surrogate already counted with high surrogate
      if (byteCount + b > maxBytes && i > start) {
        chunks.push(str.slice(start, i));
        if (chunks.length >= maxChunks) return null;
        start = i;
        byteCount = b;
      } else {
        byteCount += b;
      }
    }
    if (start < str.length) {
      chunks.push(str.slice(start));
    }
    return chunks.length <= maxChunks ? chunks : null;
  },

  _encodeRowsCompact_: function (rows) {
    if (!rows || rows.length === 0) {
      return JSON.stringify({ __fmt: 'tbl1', h: [], r: [] });
    }
    const headerSet = {};
    const headers = [];
    for (let i = 0; i < rows.length; i++) {
      const keys = Object.keys(rows[i]);
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (key !== '_rowIndex' && !headerSet[key]) {
          headerSet[key] = true;
          headers.push(key);
        }
      }
    }
    const packedRows = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const src = rows[i];
      const arr = new Array(headers.length + 1);
      arr[0] = src._rowIndex || (i + 2);
      for (let c = 0; c < headers.length; c++) {
        const v = src[headers[c]];
        arr[c + 1] = v === undefined ? '' : v;
      }
      packedRows[i] = arr;
    }
    return JSON.stringify({ __fmt: 'tbl1', h: headers, r: packedRows });
  },

  _decodeRowsCompact_: function (parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (!parsed || parsed.__fmt !== 'tbl1' || !Array.isArray(parsed.h) || !Array.isArray(parsed.r)) {
      return null;
    }
    const headers = parsed.h;
    const rawRows = parsed.r;
    const out = new Array(rawRows.length);
    for (let i = 0; i < rawRows.length; i++) {
      const arr = rawRows[i];
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = arr[c + 1];
      }
      obj._rowIndex = arr[0];
      out[i] = obj;
    }
    return out;
  },

  _putChunkedString_: function (cache, baseKey, serialized, ttlSec, batchBucket) {
    if (!cache || !serialized || ttlSec <= 0) return false;
    const chunks = this._splitIntoUtf8Chunks_(serialized, this.CACHE_CHUNK_BYTES, this.CACHE_MAX_CHUNKS);
    if (!chunks) return false;

    const toPut = {};
    if (chunks.length === 1) {
      toPut[baseKey] = chunks[0];
    } else {
      toPut[baseKey] = JSON.stringify({ __chunked: true, n: chunks.length });
      for (let i = 0; i < chunks.length; i++) {
        toPut[baseKey + '#c' + i] = chunks[i];
      }
    }

    if (batchBucket) {
      Object.assign(batchBucket, toPut);
      return true;
    }

    try {
      if (Object.keys(toPut).length === 1) {
        cache.put(baseKey, toPut[baseKey], ttlSec);
      } else {
        cache.putAll(toPut, ttlSec);
      }
      return true;
    } catch (_e) {
      return false;
    }
  },

  _getChunkedStringsBatch_: function (cache, baseKeys) {
    const results = {};
    if (!cache || !Array.isArray(baseKeys) || baseKeys.length === 0) return results;

    let firstPass = {};
    try {
      firstPass = cache.getAll(baseKeys) || {};
    } catch (_e) {
      return results;
    }

    const chunkKeysToFetch = [];
    const chunkedMeta = {};

    for (let i = 0; i < baseKeys.length; i++) {
      const key = baseKeys[i];
      const raw = firstPass[key];
      if (!raw) continue;
      if (raw.charAt(0) === '{' && raw.indexOf('"__chunked":true') !== -1) {
        try {
          const meta = JSON.parse(raw);
          if (meta && meta.__chunked && meta.n > 1 && meta.n <= this.CACHE_MAX_CHUNKS) {
            chunkedMeta[key] = meta.n;
            for (let c = 0; c < meta.n; c++) {
              chunkKeysToFetch.push(key + '#c' + c);
            }
          }
        } catch (_e) {
          // Ignore malformed manifest
        }
      } else {
        results[key] = raw;
      }
    }

    if (chunkKeysToFetch.length > 0) {
      let chunkValues = {};
      try {
        chunkValues = cache.getAll(chunkKeysToFetch) || {};
      } catch (_e) {
        return results;
      }
      const metaKeys = Object.keys(chunkedMeta);
      for (let i = 0; i < metaKeys.length; i++) {
        const key = metaKeys[i];
        const count = chunkedMeta[key];
        let joined = '';
        let complete = true;
        for (let c = 0; c < count; c++) {
          const part = chunkValues[key + '#c' + c];
          if (part === undefined || part === null) {
            complete = false;
            break;
          }
          joined += part;
        }
        if (complete) {
          results[key] = joined;
        }
      }
    }

    return results;
  },

  _newVersionToken_: function () {
    return Date.now().toString(36) + '_' + Math.floor(Math.random() * 46656).toString(36);
  },

  getSheetVersions: function (sheetNames) {
    const out = {};
    if (!Array.isArray(sheetNames) || sheetNames.length === 0) return out;
    const missing = [];
    for (let i = 0; i < sheetNames.length; i++) {
      const name = sheetNames[i];
      if (this._verCache[name]) {
        out[name] = this._verCache[name];
      } else if (missing.indexOf(name) === -1) {
        missing.push(name);
      }
    }
    if (missing.length > 0) {
      const cache = this._getScriptCache_();
      let fetched = {};
      if (cache) {
        try {
          const verKeys = missing.map(function (s) { return 'SV_' + s; });
          fetched = cache.getAll(verKeys) || {};
        } catch (_e) {
          fetched = {};
        }
      }
      for (let i = 0; i < missing.length; i++) {
        const name = missing[i];
        const ver = fetched['SV_' + name] || '1';
        this._verCache[name] = ver;
        out[name] = ver;
      }
    }
    return out;
  },

  getVersionFingerprint: function (sheetNames) {
    const sorted = Array.isArray(sheetNames) ? sheetNames.slice().sort() : [];
    const versions = this.getSheetVersions(sorted);
    const parts = new Array(sorted.length);
    for (let i = 0; i < sorted.length; i++) {
      parts[i] = sorted[i] + ':' + versions[sorted[i]];
    }
    return this._safeKeyHash_(parts.join('|'));
  },

  /**
   * Versioned, chunked response payload cache.
   * Automatically invalidates in O(1) whenever any sheet in depSheets is mutated.
   * Exceptions thrown by computeFn are never cached.
   */
  cachedPayload: function (namespace, keyParts, depSheets, ttlSec, computeFn) {
    const cache = this._getScriptCache_();
    const ttl = Number(ttlSec) || 60;
    if (!cache || ttl <= 0) {
      return computeFn();
    }

    const verSig = this.getVersionFingerprint(depSheets || []);
    const partSig = this._safeKeyHash_(JSON.stringify(keyParts || []));
    const baseKey = 'PL_' + String(namespace || 'GEN') + '_' + verSig + '_' + partSig;

    const hitMap = this._getChunkedStringsBatch_(cache, [baseKey]);
    if (hitMap[baseKey]) {
      try {
        return JSON.parse(hitMap[baseKey]);
      } catch (_e) {
        // Recompute on corrupt cache entry
      }
    }

    const fresh = computeFn();
    if (fresh !== undefined) {
      try {
        const serialized = JSON.stringify(fresh);
        this._putChunkedString_(cache, baseKey, serialized, ttl, null);
      } catch (_e) {
        // Ignore serialization or cache quota errors
      }
    }
    return fresh;
  },

  clearExecCache: function () {
    this._execCache = {};
    this._verCache = {};
    this._sheetHandleCache = {};
    this._lockDepth = 0;
    if (typeof clearCentralSpreadsheetCache_ === 'function') {
      clearCentralSpreadsheetCache_();
    }
  },

  getAuthCacheVersion: function () {
    const cache = this._getScriptCache_();
    if (!cache) return '1';
    try {
      return cache.get('AUTH_CACHE_VER') || '1';
    } catch (_e) {
      return '1';
    }
  },

  bumpAuthCacheVersion: function () {
    const cache = this._getScriptCache_();
    if (!cache) return;
    try {
      cache.put('AUTH_CACHE_VER', this._newVersionToken_(), this.VERSION_TTL_SEC);
    } catch (_e) {
      // Ignore CacheService unavailability
    }
  },

  invalidateCache: function (sheetName, options) {
    if (!sheetName) return;
    delete this._execCache[sheetName];
    const newVer = this._newVersionToken_();
    this._verCache[sheetName] = newVer;
    const cache = this._getScriptCache_();
    if (cache) {
      try {
        cache.put('SV_' + sheetName, newVer, this.VERSION_TTL_SEC);
      } catch (_e) {
        // Ignore CacheService unavailability
      }
    }
    if ((sheetName === 'Sessions' || sheetName === 'Users') && !(options && options.skipAuthBump)) {
      this.bumpAuthCacheVersion();
    }
  },

  invalidateAllCaches: function () {
    this._execCache = {};
    this._verCache = {};
    this._sheetHandleCache = {};
    const cache = this._getScriptCache_();
    if (cache) {
      try {
        const newVer = this._newVersionToken_();
        const batch = {};
        const names = Object.keys(this.CACHEABLE_SHEETS);
        for (let i = 0; i < names.length; i++) {
          this._verCache[names[i]] = newVer;
          batch['SV_' + names[i]] = newVer;
        }
        if (names.length > 0) {
          cache.putAll(batch, this.VERSION_TTL_SEC);
        }
      } catch (_e) {
        // Ignore CacheService unavailability
      }
    }
    this.bumpAuthCacheVersion();
  },

  _parseValuesMatrix_: function (values, ssTimeZone) {
    if (!values || values.length <= 1) return [];
    const headers = values[0];
    const colCount = headers.length;
    const headerNames = new Array(colCount);
    for (let c = 0; c < colCount; c++) {
      headerNames[c] = String(headers[c]);
    }
    const rows = [];
    for (let i = 1; i < values.length; i++) {
      const srcRow = values[i];
      if (!srcRow || srcRow.length === 0) continue;
      const rowObj = {};
      let hasData = false;
      for (let c = 0; c < colCount; c++) {
        const header = headerNames[c];
        const raw = c < srcRow.length ? srcRow[c] : '';
        const normalized = this.normalizeCellValue_(header, raw, ssTimeZone);
        rowObj[header] = normalized;
        if (normalized !== '' && normalized !== null && normalized !== undefined) {
          hasData = true;
        }
      }
      if (hasData) {
        rowObj._rowIndex = i + 1;
        rows.push(rowObj);
      }
    }
    return rows;
  },

  _getSheetHandle_: function (ss, sheetName) {
    if (this._sheetHandleCache[sheetName]) {
      return this._sheetHandleCache[sheetName];
    }
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      throw new Error('Missing worksheet: ' + sheetName + '. Run Workbook Bootstrap first.');
    }
    this._sheetHandleCache[sheetName] = sheet;
    return sheet;
  },

  _fetchSheetsViaBatchGet_: function (ss, sheetNames) {
    if (
      !sheetNames ||
      sheetNames.length < 2 ||
      typeof Sheets === 'undefined' ||
      !Sheets ||
      !Sheets.Spreadsheets ||
      !Sheets.Spreadsheets.Values ||
      typeof Sheets.Spreadsheets.Values.batchGet !== 'function'
    ) {
      return null;
    }
    try {
      const ranges = sheetNames.map(function (name) {
        return "'" + String(name).replace(/'/g, "''") + "'";
      });
      const resp = Sheets.Spreadsheets.Values.batchGet(ss.getId(), {
        ranges: ranges,
        valueRenderOption: 'FORMATTED_VALUE',
        dateTimeRenderOption: 'FORMATTED_STRING'
      });
      if (!resp || !Array.isArray(resp.valueRanges) || resp.valueRanges.length !== sheetNames.length) {
        return null;
      }
      const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
      const out = {};
      for (let i = 0; i < sheetNames.length; i++) {
        const vr = resp.valueRanges[i];
        out[sheetNames[i]] = this._parseValuesMatrix_(vr && vr.values ? vr.values : [], ssTimeZone);
      }
      return out;
    } catch (_e) {
      // Automatic fallback to SpreadsheetApp when Sheets Advanced Service is disabled or unavailable
      return null;
    }
  },

  /**
   * Batch-load multiple worksheets into _execCache in minimal round-trips:
   * 1. One batched CacheService.getAll() for version tokens + cached sheet payloads/chunks
   * 2. One Sheets API v4 batchGet() for all remaining uncached sheets (with SpreadsheetApp fallback)
   * 3. One batched CacheService.putAll() per TTL group to warm future requests
   */
  prefetch: function (sheetNames) {
    if (!Array.isArray(sheetNames) || sheetNames.length === 0) return;

    const unique = [];
    const seen = {};
    for (let i = 0; i < sheetNames.length; i++) {
      const name = sheetNames[i];
      if (!name || seen[name] || this._execCache[name]) continue;
      seen[name] = true;
      unique.push(name);
    }
    if (unique.length === 0) return;

    const cache = this._getScriptCache_();
    const cacheableNames = [];
    for (let i = 0; i < unique.length; i++) {
      if ((this.CACHEABLE_SHEETS[unique[i]] || 0) > 0) {
        cacheableNames.push(unique[i]);
      }
    }

    let versions = {};
    if (cache && cacheableNames.length > 0) {
      versions = this.getSheetVersions(cacheableNames);
      const baseKeys = cacheableNames.map(function (name) {
        return 'SH_' + name + '_' + versions[name];
      });
      const hitMap = this._getChunkedStringsBatch_(cache, baseKeys);
      for (let i = 0; i < cacheableNames.length; i++) {
        const name = cacheableNames[i];
        const raw = hitMap[baseKeys[i]];
        if (!raw) continue;
        try {
          const decoded = this._decodeRowsCompact_(JSON.parse(raw));
          if (decoded) {
            this._execCache[name] = decoded;
          }
        } catch (_e) {
          // Fallback to live sheet read
        }
      }
    }

    const stillMissing = unique.filter(function (name) {
      return !this._execCache[name];
    }, this);
    if (stillMissing.length === 0) return;

    const ss = getCentralSpreadsheet_();
    const batchedMap = this._fetchSheetsViaBatchGet_(ss, stillMissing);
    const ssTimeZone = batchedMap ? 'Asia/Karachi' : (ss.getSpreadsheetTimeZone() || 'Asia/Karachi');
    const putsByTtl = {};

    for (let i = 0; i < stillMissing.length; i++) {
      const name = stillMissing[i];
      let rows;
      if (batchedMap && batchedMap[name] !== undefined) {
        rows = batchedMap[name];
      } else {
        const sheet = this._getSheetHandle_(ss, name);
        const values = sheet.getDataRange().getValues();
        rows = this._parseValuesMatrix_(values, ssTimeZone);
      }
      this._execCache[name] = rows;

      const ttl = this.CACHEABLE_SHEETS[name] || 0;
      if (cache && ttl > 0) {
        try {
          const ver = versions[name] || this.getSheetVersions([name])[name];
          const baseKey = 'SH_' + name + '_' + ver;
          const serialized = this._encodeRowsCompact_(rows);
          if (!putsByTtl[ttl]) putsByTtl[ttl] = {};
          this._putChunkedString_(cache, baseKey, serialized, ttl, putsByTtl[ttl]);
        } catch (_e) {
          // Skip caching on serialization error
        }
      }
    }

    if (cache) {
      const ttls = Object.keys(putsByTtl);
      for (let i = 0; i < ttls.length; i++) {
        const ttlNum = Number(ttls[i]);
        const bucket = putsByTtl[ttls[i]];
        const keys = Object.keys(bucket);
        if (keys.length === 0) continue;
        try {
          if (keys.length === 1) {
            cache.put(keys[0], bucket[keys[0]], ttlNum);
          } else {
            cache.putAll(bucket, ttlNum);
          }
        } catch (_e) {
          // Ignore CacheService quota errors
        }
      }
    }
  },

  readMany: function (sheetNames) {
    this.prefetch(sheetNames);
    const result = {};
    for (let i = 0; i < sheetNames.length; i++) {
      const name = sheetNames[i];
      result[name] = this._cloneRows_(this._execCache[name] || []);
    }
    return result;
  },

  readAll: function (sheetName) {
    if (this._execCache[sheetName]) {
      return this._cloneRows_(this._execCache[sheetName]);
    }
    this.prefetch([sheetName]);
    return this._cloneRows_(this._execCache[sheetName] || []);
  },

  appendRow: function (sheetName, record, options) {
    this.appendRows(sheetName, [record], options);
    return record;
  },

  appendRows: function (sheetName, records, options) {
    if (!Array.isArray(records) || records.length === 0) return [];
    const self = this;
    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = self._getSheetHandle_(ss, sheetName);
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
      self.invalidateCache(sheetName, options);
      return records;
    });
  },

  updateRowByKey: function (sheetName, keyColumn, keyValue, updates, options) {
    const map = {};
    map[String(keyValue)] = updates;
    const res = this.batchUpsertByKey(sheetName, keyColumn, map, [], options);
    return res.updated > 0;
  },

  batchUpsertByKey: function (sheetName, keyColumn, updatesByKey, newRecords, options) {
    const self = this;
    const hasUpdates = updatesByKey && Object.keys(updatesByKey).length > 0;
    const hasInserts = Array.isArray(newRecords) && newRecords.length > 0;
    if (!hasUpdates && !hasInserts) return { updated: 0, inserted: 0 };

    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = self._getSheetHandle_(ss, sheetName);
      const ssTimeZone = ss.getSpreadsheetTimeZone() || 'Asia/Karachi';
      const headers = SHEET_SCHEMAS[sheetName];
      const keyIdx = headers.indexOf(keyColumn);
      if (keyIdx === -1) throw new Error('Invalid key column: ' + keyColumn);

      let updatedCount = 0;
      if (hasUpdates) {
        const values = sheet.getDataRange().getValues();
        const changedRowIndices = [];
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
            changedRowIndices.push(i);
          }
        }
        // Fast path: write only the modified row(s) instead of rewriting the entire sheet
        if (changedRowIndices.length === 1) {
          const idx = changedRowIndices[0];
          const singleRange = sheet.getRange(idx + 1, 1, 1, headers.length);
          singleRange.setNumberFormat('@');
          singleRange.setValues([values[idx]]);
        } else if (changedRowIndices.length > 1 && changedRowIndices.length <= 5) {
          for (let r = 0; r < changedRowIndices.length; r++) {
            const idx = changedRowIndices[r];
            const rowRange = sheet.getRange(idx + 1, 1, 1, headers.length);
            rowRange.setNumberFormat('@');
            rowRange.setValues([values[idx]]);
          }
        } else if (changedRowIndices.length > 5 && values.length > 1) {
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

      self.invalidateCache(sheetName, options);
      return { updated: updatedCount, inserted: insertedCount };
    });
  },

  batchUpdateWhere: function (sheetName, predicateFn, patchObj) {
    const self = this;
    return this.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = self._getSheetHandle_(ss, sheetName);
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
      const sheet = self._getSheetHandle_(ss, sheetName);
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
