/**
 * Security & Authorization Service for Google Apps Script:
 * - HMAC-SHA256 gateway request verification + nonce replay protection
 * - PBKDF2-HMAC-SHA256 salted + peppered password hashing (never plaintext)
 * - SHA-256 session tokens with configurable absolute TTL & idle timeout
 * - Strict RBAC, College ownership, Teacher ownership, Subject assignment, and Exam guards
 */
const Security = {
  verifyGatewaySignature: function (action, payload, token, timestampHeader, nonceHeader, signatureHeader) {
    const secret = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_GATEWAY_SECRET);
    if (!secret) {
      throw new Error('GAS_GATEWAY_ERROR: GAS_SHARED_SECRET is not configured in ScriptProperties.');
    }
    const ts = Number(timestampHeader);
    if (!ts || Math.abs(Date.now() - ts) > CONFIG.SIGNATURE_MAX_SKEW_MS) {
      throw new Error('UNAUTHORIZED: Gateway signature expired or invalid timestamp.');
    }
    const nonce = String(nonceHeader || '').trim();
    const signature = String(signatureHeader || '').trim().toLowerCase();
    if (!nonce || !signature) {
      throw new Error('UNAUTHORIZED: Missing gateway authentication headers.');
    }

    const canonical = [
      String(timestampHeader),
      nonce,
      String(action || ''),
      JSON.stringify(payload || {}),
      String(token || '')
    ].join('.');
    const expectedBytes = Utilities.computeHmacSha256Signature(canonical, secret);
    const expectedHex = Security.bytesToHex_(expectedBytes);
    if (!Security.constantTimeEqual_(expectedHex, signature)) {
      throw new Error('UNAUTHORIZED: Invalid gateway signature.');
    }

    // Reject nonce replay within the active skew window
    try {
      const cache = CacheService.getScriptCache();
      const cacheKey = 'GW_NONCE_' + Security.sha256Hex(nonce).slice(0, 32);
      if (cache.get(cacheKey)) {
        throw new Error('UNAUTHORIZED: Gateway request nonce already used.');
      }
      cache.put(cacheKey, '1', CONFIG.NONCE_CACHE_TTL_SEC);
    } catch (cacheErr) {
      if (cacheErr && String(cacheErr.message || '').indexOf('UNAUTHORIZED:') === 0) {
        throw cacheErr;
      }
    }
  },

  hashPassword: function (plainPassword) {
    const salt = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    const pepper = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_PASSWORD_PEPPER) || '';
    const derived = Security.pbkdf2Sha256_(plainPassword + pepper, salt, CONFIG.PBKDF2_ITERATIONS);
    return 'pbkdf2$' + CONFIG.PBKDF2_ITERATIONS + '$' + salt + '$' + derived;
  },

  verifyPassword: function (plainPassword, storedHash) {
    const parts = String(storedHash || '').split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
    const iterations = Number(parts[1]);
    const salt = parts[2];
    const expected = parts[3];
    if (!iterations || !salt || !expected) return false;
    const pepper = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_PASSWORD_PEPPER) || '';
    const derived = Security.pbkdf2Sha256_(plainPassword + pepper, salt, iterations);
    return Security.constantTimeEqual_(derived, expected);
  },

  generateToken: function () {
    return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  },

  sha256Hex: function (input) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
    return Security.bytesToHex_(bytes);
  },

  getSettingNumber_: function (key, fallback) {
    const settings = SheetRepository.readAll('Settings');
    const found = settings.find(function (s) { return String(s.setting_key) === key; });
    const parsed = found ? Number(found.setting_value) : NaN;
    return isFinite(parsed) && parsed > 0 ? parsed : fallback;
  },

  requireSession: function (token, allowedRoles, options) {
    const opts = options || {};
    if (!token) throw new Error('UNAUTHORIZED: Missing session token.');
    const tokenHash = Security.sha256Hex(token);
    const nowMs = Date.now();
    const authVer = SheetRepository.getAuthCacheVersion();
    const authCacheKey = 'SESS_AUTH_' + authVer + '_' + tokenHash;
    let scriptCache = null;
    try {
      scriptCache = CacheService.getScriptCache();
    } catch (_e) {
      scriptCache = null;
    }

    let session = null;
    let user = null;
    let idleLimitMs = CONFIG.SESSION_IDLE_TTL_MS;
    let expiresMs = NaN;
    let lastActivityMs = NaN;
    let fromCache = false;

    if (scriptCache) {
      try {
        const cachedAuth = scriptCache.get(authCacheKey);
        if (cachedAuth) {
          const parsedAuth = JSON.parse(cachedAuth);
          if (parsedAuth && parsedAuth.session && parsedAuth.user) {
            session = parsedAuth.session;
            user = parsedAuth.user;
            idleLimitMs = Number(parsedAuth.idleLimitMs || CONFIG.SESSION_IDLE_TTL_MS);
            expiresMs = Number(parsedAuth.expiresMs);
            lastActivityMs = Number(parsedAuth.lastActivityMs);
            fromCache = true;
          }
        }
      } catch (_e) {
        // Fallback to normal session lookup
      }
    }

    if (!fromCache) {
      const sessions = SheetRepository.readAll('Sessions');
      session = sessions.find(function (s) {
        return String(s.token_hash) === tokenHash && !SheetRepository.isTrue(s.revoked);
      });
      if (!session) throw new Error('UNAUTHORIZED: Invalid or revoked session.');

      const idleMinutes = Security.getSettingNumber_('session_idle_minutes', CONFIG.SESSION_IDLE_TTL_MS / 60000);
      idleLimitMs = Math.max(5, idleMinutes) * 60 * 1000;
      expiresMs = new Date(session.expires_at).getTime();
      lastActivityMs = new Date(session.last_activity_at).getTime();
    }

    if (!isFinite(expiresMs) || nowMs > expiresMs || (isFinite(lastActivityMs) && nowMs - lastActivityMs > idleLimitMs)) {
      if (scriptCache) {
        try { scriptCache.remove(authCacheKey); } catch (_e) { /* ignore */ }
      }
      SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, { revoked: 'TRUE' });
      throw new Error('UNAUTHORIZED: Session expired. Please sign in again.');
    }

    if (!fromCache) {
      const users = SheetRepository.readAll('Users');
      user = users.find(function (u) { return String(u.user_id) === String(session.user_id); });
      if (!user || !SheetRepository.isTrue(user.is_active)) {
        SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, { revoked: 'TRUE' });
        throw new Error('UNAUTHORIZED: Account inactive or missing.');
      }
      if (scriptCache) {
        try {
          scriptCache.put(
            authCacheKey,
            JSON.stringify({
              session: session,
              user: user,
              expiresMs: expiresMs,
              lastActivityMs: lastActivityMs,
              idleLimitMs: idleLimitMs
            }),
            90
          );
        } catch (_e) {
          // Ignore CacheService quota errors
        }
      }
    }

    if (!opts.allowPasswordChangePending && SheetRepository.isTrue(user.must_change_password)) {
      throw new Error('PASSWORD_CHANGE_REQUIRED: First-login or reset password change is mandatory.');
    }

    if (allowedRoles && allowedRoles.indexOf(String(user.role)) === -1) {
      throw new Error('FORBIDDEN: Insufficient role permissions.');
    }

    // Throttle last_activity_at sheet writes to once per 5 minutes via CacheService to minimize ScriptLock contention
    const actCacheKey = 'SESS_ACT_' + String(session.session_id);
    let recentlyTouched = false;
    if (scriptCache) {
      try {
        recentlyTouched = Boolean(scriptCache.get(actCacheKey));
      } catch (_e) {
        recentlyTouched = false;
      }
    }
    if (!recentlyTouched && (!isFinite(lastActivityMs) || nowMs - lastActivityMs > 300000)) {
      SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, {
        last_activity_at: new Date(nowMs).toISOString()
      }, { skipAuthBump: true });
      if (scriptCache) {
        try { scriptCache.put(actCacheKey, String(nowMs), 300); } catch (_e) { /* ignore */ }
      }
    }

    return { session: session, user: user };
  },

  warmSessionAuthCache_: function (rawToken, session, user, ttlMs) {
    try {
      const scriptCache = CacheService.getScriptCache();
      if (!scriptCache) return;
      const tokenHash = Security.sha256Hex(rawToken);
      const authVer = SheetRepository.getAuthCacheVersion();
      const authCacheKey = 'SESS_AUTH_' + authVer + '_' + tokenHash;
      const idleMinutes = Security.getSettingNumber_('session_idle_minutes', CONFIG.SESSION_IDLE_TTL_MS / 60000);
      const nowMs = Date.now();
      scriptCache.put(
        authCacheKey,
        JSON.stringify({
          session: session,
          user: user,
          expiresMs: nowMs + ttlMs,
          lastActivityMs: nowMs,
          idleLimitMs: Math.max(5, idleMinutes) * 60 * 1000
        }),
        90
      );
    } catch (_e) {
      // Non-fatal cache warm failure
    }
  },

  revokeAllUserSessions: function (userId) {
    SheetRepository.batchUpdateWhere('Sessions', function (s) {
      return String(s.user_id) === String(userId) && !SheetRepository.isTrue(s.revoked);
    }, { revoked: 'TRUE' });
  },

  enforceCollegeScope: function (user, requestedCollegeId) {
    if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
      return requestedCollegeId ? String(requestedCollegeId).trim() : null;
    }
    if (!user.college_id) {
      throw new Error('FORBIDDEN: Account has no college assignment.');
    }
    if (requestedCollegeId && String(requestedCollegeId).trim() !== String(user.college_id)) {
      throw new Error('FORBIDDEN: Cross-college access denied.');
    }
    return String(user.college_id);
  },

  enforceTeacherOwnership: function (user, requestedTeacherId) {
    if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') {
      return requestedTeacherId ? String(requestedTeacherId).trim() : null;
    }
    const teachers = SheetRepository.readAll('Teachers');
    if (user.role === 'COLLEGE_CONTROLLER') {
      if (!requestedTeacherId) return null;
      const target = teachers.find(function (t) { return String(t.teacher_id) === String(requestedTeacherId).trim(); });
      if (!target || String(target.college_id) !== String(user.college_id)) {
        throw new Error('FORBIDDEN: Teacher belongs to a different college.');
      }
      return String(requestedTeacherId).trim();
    }
    if (user.role === 'TEACHER') {
      const ownTeacher = teachers.find(function (t) { return String(t.user_id) === String(user.user_id); });
      if (!ownTeacher) {
        throw new Error('FORBIDDEN: Teacher profile not found.');
      }
      if (requestedTeacherId && String(requestedTeacherId).trim() !== String(ownTeacher.teacher_id)) {
        throw new Error('FORBIDDEN: Teachers can only access their own records.');
      }
      return String(ownTeacher.teacher_id);
    }
    throw new Error('FORBIDDEN: Unauthorized teacher record access.');
  },

  enforceSubjectAssignment: function (user, collegeId, classId, subjectId) {
    if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') return true;
    if (user.role === 'COLLEGE_CONTROLLER') {
      Security.enforceCollegeScope(user, collegeId);
      return true;
    }
    if (user.role === 'TEACHER') {
      const teacherId = Security.enforceTeacherOwnership(user, null);
      const assignments = SheetRepository.readAll('Teacher_Assignments');
      const match = assignments.find(function (a) {
        return (
          SheetRepository.isTrue(a.is_active) &&
          String(a.teacher_id) === teacherId &&
          String(a.college_id) === String(user.college_id) &&
          String(a.class_id) === String(classId) &&
          String(a.subject_id) === String(subjectId)
        );
      });
      if (!match) {
        throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
      }
      return true;
    }
    throw new Error('FORBIDDEN: Subject assignment check failed.');
  },

  enforceExamPermission: function (user, examId, requiredMode) {
    const exams = SheetRepository.readAll('Examinations');
    const exam = exams.find(function (e) { return String(e.exam_id) === String(examId); });
    if (!exam) {
      throw new Error('NOT_FOUND: Examination not found.');
    }
    if (requiredMode === 'WRITE' && (exam.status === 'LOCKED' || exam.status === 'ARCHIVED')) {
      throw new Error('FORBIDDEN: Examination is locked or archived.');
    }
    if (user.role === 'TEACHER' && exam.status !== 'ACTIVE') {
      throw new Error('FORBIDDEN: Teachers can only access active examinations.');
    }
    return exam;
  },

  utf8Bytes_: function (str) {
    const s = String(str || '');
    const bytes = [];
    for (let i = 0; i < s.length; i++) {
      let code = s.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          bytes.push(
            0xf0 | (code >> 18),
            0x80 | ((code >> 12) & 0x3f),
            0x80 | ((code >> 6) & 0x3f),
            0x80 | (code & 0x3f)
          );
          i++;
        } else {
          bytes.push(0xef, 0xbf, 0xbd);
        }
      } else {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return bytes;
  },

  SHA256_K_: [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ],

  sha256Bytes_: function (msgBytes) {
    const K = Security.SHA256_K_;
    const len = msgBytes.length;
    const bitLen = len * 8;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    for (let i = 0; i < len; i++) buf[i] = msgBytes[i];
    buf[len] = 0x80;
    const high = Math.floor(bitLen / 0x100000000);
    const low = bitLen >>> 0;
    buf[paddedLen - 8] = (high >>> 24) & 0xff;
    buf[paddedLen - 7] = (high >>> 16) & 0xff;
    buf[paddedLen - 6] = (high >>> 8) & 0xff;
    buf[paddedLen - 5] = high & 0xff;
    buf[paddedLen - 4] = (low >>> 24) & 0xff;
    buf[paddedLen - 3] = (low >>> 16) & 0xff;
    buf[paddedLen - 2] = (low >>> 8) & 0xff;
    buf[paddedLen - 1] = low & 0xff;

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Int32Array(64);

    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        const idx = offset + i * 4;
        w[i] = (buf[idx] << 24) | (buf[idx + 1] << 16) | (buf[idx + 2] << 8) | buf[idx + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }

    const out = new Array(32);
    const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let i = 0; i < 8; i++) {
      out[i * 4] = (hs[i] >>> 24) & 0xff;
      out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
      out[i * 4 + 2] = (hs[i] >>> 8) & 0xff;
      out[i * 4 + 3] = hs[i] & 0xff;
    }
    return out;
  },

  sha256Compress_: function (state, w, block) {
    const K = Security.SHA256_K_;
    for (let i = 0; i < 16; i++) {
      const idx = i * 4;
      w[i] = (block[idx] << 24) | (block[idx + 1] << 16) | (block[idx + 2] << 8) | block[idx + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = state[0], b = state[1], c = state[2], d = state[3];
    let e = state[4], f = state[5], g = state[6], h = state[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    state[0] = (state[0] + a) | 0;
    state[1] = (state[1] + b) | 0;
    state[2] = (state[2] + c) | 0;
    state[3] = (state[3] + d) | 0;
    state[4] = (state[4] + e) | 0;
    state[5] = (state[5] + f) | 0;
    state[6] = (state[6] + g) | 0;
    state[7] = (state[7] + h) | 0;
  },

  pbkdf2Sha256_: function (password, salt, iterations) {
    let keyBytes = Security.utf8Bytes_(password);
    const w = new Int32Array(64);
    const blk = new Uint8Array(64);
    if (keyBytes.length > 64) {
      const kSt = new Int32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
      ]);
      const kPadLen = Math.ceil((keyBytes.length + 9) / 64) * 64;
      const kBuf = new Uint8Array(kPadLen);
      for (let i = 0; i < keyBytes.length; i++) kBuf[i] = keyBytes[i];
      kBuf[keyBytes.length] = 0x80;
      const kBits = keyBytes.length * 8;
      kBuf[kPadLen - 4] = (kBits >>> 24) & 0xff;
      kBuf[kPadLen - 3] = (kBits >>> 16) & 0xff;
      kBuf[kPadLen - 2] = (kBits >>> 8) & 0xff;
      kBuf[kPadLen - 1] = kBits & 0xff;
      for (let o = 0; o < kPadLen; o += 64) {
        for (let b = 0; b < 64; b++) blk[b] = kBuf[o + b];
        Security.sha256Compress_(kSt, w, blk);
      }
      keyBytes = new Array(32);
      for (let i = 0; i < 8; i++) {
        keyBytes[i * 4] = (kSt[i] >>> 24) & 0xff;
        keyBytes[i * 4 + 1] = (kSt[i] >>> 16) & 0xff;
        keyBytes[i * 4 + 2] = (kSt[i] >>> 8) & 0xff;
        keyBytes[i * 4 + 3] = kSt[i] & 0xff;
      }
    }

    // Precompute inner (K^ipad) and outer (K^opad) SHA-256 states ONCE (eliminates 20,000 redundant block compressions)
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      const kb = i < keyBytes.length ? keyBytes[i] : 0;
      ipad[i] = kb ^ 0x36;
      opad[i] = kb ^ 0x5c;
    }
    const iBase = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const oBase = new Int32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    Security.sha256Compress_(iBase, w, ipad);
    Security.sha256Compress_(oBase, w, opad);

    const st = new Int32Array(8);
    const u = new Uint8Array(64);
    const result = new Int32Array(8);

    // Round 0: HMAC(K, salt || 0x00000001)
    const saltBytes = Security.utf8Bytes_(salt).concat([0, 0, 0, 1]);
    st.set(iBase);
    const sPadLen = Math.ceil((saltBytes.length + 9) / 64) * 64;
    const sBuf = new Uint8Array(sPadLen);
    for (let i = 0; i < saltBytes.length; i++) sBuf[i] = saltBytes[i];
    sBuf[saltBytes.length] = 0x80;
    const sBits = (64 + saltBytes.length) * 8;
    const sHigh = Math.floor(sBits / 0x100000000);
    const sLow = sBits >>> 0;
    sBuf[sPadLen - 8] = (sHigh >>> 24) & 0xff;
    sBuf[sPadLen - 7] = (sHigh >>> 16) & 0xff;
    sBuf[sPadLen - 6] = (sHigh >>> 8) & 0xff;
    sBuf[sPadLen - 5] = sHigh & 0xff;
    sBuf[sPadLen - 4] = (sLow >>> 24) & 0xff;
    sBuf[sPadLen - 3] = (sLow >>> 16) & 0xff;
    sBuf[sPadLen - 2] = (sLow >>> 8) & 0xff;
    sBuf[sPadLen - 1] = sLow & 0xff;
    for (let o = 0; o < sPadLen; o += 64) {
      for (let b = 0; b < 64; b++) blk[b] = sBuf[o + b];
      Security.sha256Compress_(st, w, blk);
    }

    // All 32-byte messages after 64-byte key block pad identically to 96 bytes = 768 bits (0x0300)
    for (let j = 0; j < 8; j++) {
      u[j * 4] = (st[j] >>> 24) & 0xff;
      u[j * 4 + 1] = (st[j] >>> 16) & 0xff;
      u[j * 4 + 2] = (st[j] >>> 8) & 0xff;
      u[j * 4 + 3] = st[j] & 0xff;
    }
    u[32] = 0x80;
    u[62] = 0x03;
    u[63] = 0x00;
    st.set(oBase);
    Security.sha256Compress_(st, w, u);
    result.set(st);

    // Zero-allocation inner loop for rounds 1..N-1
    const rounds = Math.min(Math.max(1, Number(iterations) || CONFIG.PBKDF2_ITERATIONS), 10000);
    for (let i = 1; i < rounds; i++) {
      for (let j = 0; j < 8; j++) {
        u[j * 4] = (st[j] >>> 24) & 0xff;
        u[j * 4 + 1] = (st[j] >>> 16) & 0xff;
        u[j * 4 + 2] = (st[j] >>> 8) & 0xff;
        u[j * 4 + 3] = st[j] & 0xff;
      }
      st.set(iBase);
      Security.sha256Compress_(st, w, u);
      for (let j = 0; j < 8; j++) {
        u[j * 4] = (st[j] >>> 24) & 0xff;
        u[j * 4 + 1] = (st[j] >>> 16) & 0xff;
        u[j * 4 + 2] = (st[j] >>> 8) & 0xff;
        u[j * 4 + 3] = st[j] & 0xff;
      }
      st.set(oBase);
      Security.sha256Compress_(st, w, u);
      for (let j = 0; j < 8; j++) {
        result[j] ^= st[j];
      }
    }

    let hex = '';
    for (let j = 0; j < 8; j++) {
      const part = (result[j] >>> 0).toString(16);
      hex += '00000000'.slice(part.length) + part;
    }
    return hex;
  },

  bytesToHex_: function (bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      const v = (bytes[i] & 0xff).toString(16);
      hex += v.length === 1 ? '0' + v : v;
    }
    return hex;
  },

  constantTimeEqual_: function (a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }
};
