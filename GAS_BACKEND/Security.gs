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
    const sessions = SheetRepository.readAll('Sessions');
    const nowMs = Date.now();
    const session = sessions.find(function (s) {
      return String(s.token_hash) === tokenHash && !SheetRepository.isTrue(s.revoked);
    });
    if (!session) throw new Error('UNAUTHORIZED: Invalid or revoked session.');

    const idleMinutes = Security.getSettingNumber_('session_idle_minutes', CONFIG.SESSION_IDLE_TTL_MS / 60000);
    const idleLimitMs = Math.max(5, idleMinutes) * 60 * 1000;
    const expiresMs = new Date(session.expires_at).getTime();
    const lastActivityMs = new Date(session.last_activity_at).getTime();
    if (!isFinite(expiresMs) || nowMs > expiresMs || (isFinite(lastActivityMs) && nowMs - lastActivityMs > idleLimitMs)) {
      SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, { revoked: 'TRUE' });
      throw new Error('UNAUTHORIZED: Session expired. Please sign in again.');
    }

    const users = SheetRepository.readAll('Users');
    const user = users.find(function (u) { return String(u.user_id) === String(session.user_id); });
    if (!user || !SheetRepository.isTrue(user.is_active)) {
      SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, { revoked: 'TRUE' });
      throw new Error('UNAUTHORIZED: Account inactive or missing.');
    }

    if (!opts.allowPasswordChangePending && SheetRepository.isTrue(user.must_change_password)) {
      throw new Error('PASSWORD_CHANGE_REQUIRED: First-login or reset password change is mandatory.');
    }

    if (allowedRoles && allowedRoles.indexOf(String(user.role)) === -1) {
      throw new Error('FORBIDDEN: Insufficient role permissions.');
    }

    // Throttle last_activity_at sheet writes to once per 30s to keep concurrent read latency low
    if (!isFinite(lastActivityMs) || nowMs - lastActivityMs > 30000) {
      SheetRepository.updateRowByKey('Sessions', 'session_id', session.session_id, {
        last_activity_at: new Date(nowMs).toISOString()
      });
    }

    return { session: session, user: user };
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

  pbkdf2Sha256_: function (password, salt, iterations) {
    const saltBlock = salt + '\x00\x00\x00\x01';
    let u = Utilities.computeHmacSha256Signature(saltBlock, password);
    const result = u.slice();
    const rounds = Math.min(Number(iterations) || CONFIG.PBKDF2_ITERATIONS, 10000);
    for (let i = 1; i < rounds; i++) {
      u = Utilities.computeHmacSha256Signature(Utilities.newBlob(u).getBytes(), password);
      for (let j = 0; j < result.length; j++) {
        result[j] = result[j] ^ u[j];
      }
    }
    return Security.bytesToHex_(result);
  },

  bytesToHex_: function (bytes) {
    return bytes.map(function (b) {
      const v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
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
