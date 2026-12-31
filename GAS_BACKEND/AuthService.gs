/**
 * Authentication, First-Run System Admin Claim, Password Change, Session Management,
 * and Scoped Dashboard Summary Service for GAS_BACKEND.
 */
const AuthService = {
  getBootstrapStatus: function () {
    return SheetRepository.cachedPayload('AUTH_BOOT', ['v1'], ['Users'], 120, function () {
      const users = SheetRepository.readAll('Users');
      const hasAdmin = users.some(function (u) {
        return String(u.role) === 'SYSTEM_ADMIN' && SheetRepository.isTrue(u.is_active);
      });
      return {
        needsAdminSetup: !hasAdmin,
        worksheetCount: Object.keys(SHEET_SCHEMAS).length
      };
    });
  },

  claimSystemAdmin: function (payload, ipHash) {
    return SheetRepository.withLock(function () {
      const users = SheetRepository.readAll('Users');
      const existingAdmin = users.some(function (u) {
        return String(u.role) === 'SYSTEM_ADMIN';
      });
      if (existingAdmin) {
        throw new Error('FORBIDDEN: System Administrator account already initialized.');
      }
      if (!payload || !payload.username || !payload.password || String(payload.password).length < 8 || !payload.full_name) {
        throw new Error('VALIDATION: Username, full name, and password (min 8 chars) are required.');
      }
      const now = new Date().toISOString();
      const userId = 'USR-' + Utilities.getUuid().slice(0, 12);
      const userRecord = {
        user_id: userId,
        username: String(payload.username).trim().toLowerCase(),
        password_hash: Security.hashPassword(String(payload.password)),
        full_name: String(payload.full_name).trim(),
        email: String(payload.email || '').trim(),
        phone: String(payload.phone || '').trim(),
        role: 'SYSTEM_ADMIN',
        college_id: '',
        is_active: 'TRUE',
        must_change_password: 'FALSE',
        failed_attempts: 0,
        locked_until: '',
        last_login_at: now,
        created_by: 'BOOTSTRAP',
        created_at: now,
        updated_at: now
      };
      SheetRepository.appendRow('Users', userRecord);
      const session = AuthService.issueSession_(userRecord, ipHash, payload.userAgent || '');
      AuditNotificationService.log(
        userRecord,
        'ADMIN_CLAIMED',
        'Users',
        userId,
        'Initial System Administrator account claimed',
        { username: userRecord.username },
        ipHash
      );
      return { token: session.rawToken, user: AuthService.sanitizeUser_(userRecord, null, null) };
    });
  },

  login: function (payload, ipHash) {
    const username = String((payload && payload.username) || '').trim().toLowerCase();
    const password = String((payload && payload.password) || '');
    if (!username || !password) {
      throw new Error('VALIDATION: Username and password are required.');
    }
    SheetRepository.prefetch(['Users', 'Colleges', 'Teachers', 'Settings']);
    const users = SheetRepository.readAll('Users');
    const user = users.find(function (u) { return String(u.username).toLowerCase() === username; });
    if (!user) {
      AuditNotificationService.log(null, 'LOGIN_FAILED', 'Users', username, 'Failed login for unknown username', null, ipHash);
      throw new Error('UNAUTHORIZED: Invalid username or password.');
    }
    if (!SheetRepository.isTrue(user.is_active)) {
      AuditNotificationService.log(user, 'LOGIN_FAILED', 'Users', user.user_id, 'Blocked login for deactivated account', null, ipHash);
      throw new Error('FORBIDDEN: Account is deactivated. Contact your administrator.');
    }
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      throw new Error('LOCKED: Too many failed attempts. Please try again later.');
    }

    if (!Security.verifyPassword(password, user.password_hash)) {
      const attempts = Number(user.failed_attempts || 0) + 1;
      const updates = { failed_attempts: attempts, updated_at: new Date().toISOString() };
      if (attempts >= CONFIG.MAX_FAILED_LOGINS) {
        updates.locked_until = new Date(Date.now() + CONFIG.LOCKOUT_DURATION_MS).toISOString();
      }
      SheetRepository.withLock(function () {
        SheetRepository.updateRowByKey('Users', 'user_id', user.user_id, updates, { skipAuthBump: true });
        AuditNotificationService.log(user, 'LOGIN_FAILED', 'Users', user.user_id, 'Invalid password attempt #' + attempts, null, ipHash);
      });
      throw new Error('UNAUTHORIZED: Invalid username or password.');
    }

    const now = new Date().toISOString();
    const collegeName = AuthService.resolveCollegeName_(user.college_id);
    const teacherId = AuthService.resolveTeacherId_(user.user_id);
    const updatedUser = Object.assign({}, user, { last_login_at: now, failed_attempts: 0, locked_until: '' });

    // Coalesce login writes into a single ScriptLock acquisition and avoid blowing away other users' session caches
    const session = SheetRepository.withLock(function () {
      SheetRepository.updateRowByKey('Users', 'user_id', user.user_id, {
        failed_attempts: 0,
        locked_until: '',
        last_login_at: now,
        updated_at: now
      }, { skipAuthBump: true });
      const issued = AuthService.issueSession_(updatedUser, ipHash, (payload && payload.userAgent) || '');
      AuditNotificationService.log(updatedUser, 'LOGIN_SUCCESS', 'Sessions', issued.sessionId, 'User signed in', null, ipHash);
      return issued;
    });

    Security.warmSessionAuthCache_(session.rawToken, session.record, updatedUser, session.ttlMs);
    return { token: session.rawToken, user: AuthService.sanitizeUser_(updatedUser, collegeName, teacherId) };
  },

  logout: function (token, ipHash) {
    const auth = Security.requireSession(token, null, { allowPasswordChangePending: true });
    SheetRepository.updateRowByKey('Sessions', 'session_id', auth.session.session_id, { revoked: 'TRUE' });
    AuditNotificationService.log(auth.user, 'LOGOUT', 'Sessions', auth.session.session_id, 'User signed out', null, ipHash);
    return { loggedOut: true };
  },

  me: function (token) {
    const auth = Security.requireSession(token, null, { allowPasswordChangePending: true });
    const collegeName = AuthService.resolveCollegeName_(auth.user.college_id);
    const teacherId = AuthService.resolveTeacherId_(auth.user.user_id);
    return { user: AuthService.sanitizeUser_(auth.user, collegeName, teacherId) };
  },

  changePassword: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, null, { allowPasswordChangePending: true });
    const currentPassword = String((payload && payload.currentPassword) || '');
    const newPassword = String((payload && payload.newPassword) || '');
    if (!Security.verifyPassword(currentPassword, auth.user.password_hash)) {
      throw new Error('UNAUTHORIZED: Current password is incorrect.');
    }
    if (newPassword.length < 8) {
      throw new Error('VALIDATION: New password must be at least 8 characters.');
    }
    if (currentPassword === newPassword) {
      throw new Error('VALIDATION: New password must be different from your current password.');
    }
    const now = new Date().toISOString();
    SheetRepository.updateRowByKey('Users', 'user_id', auth.user.user_id, {
      password_hash: Security.hashPassword(newPassword),
      must_change_password: 'FALSE',
      updated_at: now
    });
    AuditNotificationService.log(auth.user, 'PASSWORD_CHANGED', 'Users', auth.user.user_id, 'User updated password', null, ipHash);
    const collegeName = AuthService.resolveCollegeName_(auth.user.college_id);
    const teacherId = AuthService.resolveTeacherId_(auth.user.user_id);
    const updatedUser = Object.assign({}, auth.user, { must_change_password: 'FALSE', updated_at: now });
    return { updated: true, user: AuthService.sanitizeUser_(updatedUser, collegeName, teacherId) };
  },

  getDashboardSummary: function (token) {
    const auth = Security.requireSession(token);
    const user = auth.user;
    const depSheets = [
      'Settings', 'Colleges', 'Teachers', 'Students', 'Examinations',
      'Teacher_Submissions', 'College_Submissions', 'Form_Templates',
      'Teacher_Assignments', 'Notifications', 'Audit_Logs'
    ];
    return SheetRepository.cachedPayload(
      'DASH_SUM',
      [String(user.user_id), String(user.role), String(user.college_id || '')],
      depSheets,
      45,
      function () {
        SheetRepository.prefetch(depSheets);
        const settings = SheetRepository.readAll('Settings');
        const sessionSetting = settings.find(function (s) { return String(s.setting_key) === 'active_academic_session'; });

        const colleges = SheetRepository.readAll('Colleges');
        const teachers = SheetRepository.readAll('Teachers');
        const students = SheetRepository.readAll('Students');
        const exams = SheetRepository.readAll('Examinations');
        const teacherSubs = SheetRepository.readAll('Teacher_Submissions');
        const collegeSubs = SheetRepository.readAll('College_Submissions');
        const forms = SheetRepository.readAll('Form_Templates');
        const assignments = SheetRepository.readAll('Teacher_Assignments');

        const collegeId = user.college_id ? String(user.college_id) : null;
        const isDistrictScope = user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON';
        const notifications = AuditNotificationService.getNotificationsForUser(user);
        const teacherId = AuthService.resolveTeacherId_(user.user_id);

        return {
          role: user.role,
          backendMode: 'GAS_GOOGLE_SHEETS',
          activeAcademicSession: sessionSetting ? String(sessionSetting.setting_value) : '2026-2027',
          metrics: {
            collegesCount: isDistrictScope ? colleges.length : 1,
            activeTeachersCount: teachers.filter(function (t) {
              return SheetRepository.isTrue(t.is_active) && (isDistrictScope || String(t.college_id) === collegeId);
            }).length,
            studentsCount: students.filter(function (s) {
              return SheetRepository.isTrue(s.is_active) && (isDistrictScope || String(s.college_id) === collegeId);
            }).length,
            activeExamsCount: exams.filter(function (e) { return String(e.status) === 'ACTIVE'; }).length,
            pendingTeacherSubmissions: teacherSubs.filter(function (ts) {
              return String(ts.status) === 'SUBMITTED' && (isDistrictScope || String(ts.college_id) === collegeId);
            }).length,
            pendingCollegeSubmissions: isDistrictScope
              ? collegeSubs.filter(function (cs) { return String(cs.status) === 'SUBMITTED'; }).length
              : collegeSubs.filter(function (cs) { return String(cs.college_id) === collegeId && String(cs.status) === 'RETURNED'; }).length,
            publishedFormsCount: forms.filter(function (f) { return String(f.status) === 'PUBLISHED'; }).length,
            unreadNotificationsCount: notifications.filter(function (n) { return !n.is_read; }).length,
            assignedSubjectsCount: user.role === 'TEACHER' && teacherId
              ? assignments.filter(function (a) { return SheetRepository.isTrue(a.is_active) && String(a.teacher_id) === teacherId; }).length
              : 0,
            draftResultsCount: user.role === 'TEACHER' && teacherId
              ? teacherSubs.filter(function (ts) { return String(ts.status) === 'DRAFT' && String(ts.teacher_id) === teacherId; }).length
              : 0
          },
          recentAuditLogs: AuditNotificationService.getRecentAuditLogs(user, 10),
          notifications: notifications.slice(0, 10)
        };
      }
    );
  },

  issueSession_: function (user, ipHash, userAgent) {
    const rawToken = Security.generateToken();
    const sessionId = 'SES-' + Utilities.getUuid().slice(0, 12);
    const now = Date.now();
    const ttlMinutes = Security.getSettingNumber_('session_ttl_minutes', CONFIG.SESSION_ABSOLUTE_TTL_MS / 60000);
    const ttlMs = Math.max(15, ttlMinutes) * 60 * 1000;
    const record = {
      session_id: sessionId,
      token_hash: Security.sha256Hex(rawToken),
      user_id: user.user_id,
      role: user.role,
      college_id: user.college_id || '',
      ip_hash: ipHash || '',
      user_agent: String(userAgent || '').slice(0, 180),
      issued_at: new Date(now).toISOString(),
      last_activity_at: new Date(now).toISOString(),
      expires_at: new Date(now + ttlMs).toISOString(),
      revoked: 'FALSE'
    };
    SheetRepository.appendRow('Sessions', record, { skipAuthBump: true });
    return { sessionId: sessionId, rawToken: rawToken, record: record, ttlMs: ttlMs };
  },

  resolveCollegeName_: function (collegeId) {
    if (!collegeId) return null;
    const colleges = SheetRepository.readAll('Colleges');
    const found = colleges.find(function (c) { return String(c.college_id) === String(collegeId); });
    return found ? String(found.college_name) : null;
  },

  resolveTeacherId_: function (userId) {
    const uid = String(userId || '').trim();
    const matches = SheetRepository.readAll('Teachers').filter(function (t) {
      return String(t.user_id || '').trim() === uid;
    });
    if (matches.length === 0) return null;
    const active = matches.find(function (t) { return SheetRepository.isTrue(t.is_active); });
    return String((active || matches[matches.length - 1]).teacher_id || '').trim() || null;
  },

  listActiveSessions: function (token) {
    const auth = Security.requireSession(token);
    const nowIso = new Date().toISOString();
    const isAdmin = auth.user.role === 'SYSTEM_ADMIN';
    return SheetRepository.readAll('Sessions')
      .filter(function (s) {
        if (SheetRepository.isTrue(s.revoked)) return false;
        if (String(s.expires_at) <= nowIso) return false;
        return isAdmin || String(s.user_id) === String(auth.user.user_id);
      })
      .reverse()
      .map(function (s) {
        return {
          session_id: String(s.session_id),
          user_id: String(s.user_id),
          role: String(s.role),
          college_id: s.college_id ? String(s.college_id) : null,
          user_agent: String(s.user_agent || ''),
          issued_at: String(s.issued_at),
          last_activity_at: String(s.last_activity_at),
          expires_at: String(s.expires_at),
          is_current: String(s.session_id) === String(auth.session.session_id)
        };
      });
  },

  revokeSession: function (token, payload, ipHash) {
    const auth = Security.requireSession(token);
    const sessionId = String((payload && payload.session_id) || '').trim();
    const target = SheetRepository.readAll('Sessions').find(function (s) { return String(s.session_id) === sessionId; });
    if (!target) throw new Error('NOT_FOUND: Session not found.');
    if (auth.user.role !== 'SYSTEM_ADMIN' && String(target.user_id) !== String(auth.user.user_id)) {
      throw new Error('FORBIDDEN: Cannot revoke another user session.');
    }
    SheetRepository.updateRowByKey('Sessions', 'session_id', sessionId, { revoked: 'TRUE' });
    AuditNotificationService.log(auth.user, 'SESSION_REVOKED', 'Sessions', sessionId, 'Revoked session ' + sessionId, {}, ipHash);
    return { session_id: sessionId, revoked: true };
  },

  sanitizeUser_: function (user, collegeName, teacherId) {
    return {
      user_id: String(user.user_id),
      username: String(user.username),
      full_name: String(user.full_name),
      email: String(user.email || ''),
      phone: String(user.phone || ''),
      role: String(user.role),
      college_id: user.college_id ? String(user.college_id) : null,
      college_name: collegeName || null,
      teacher_id: teacherId || null,
      must_change_password: SheetRepository.isTrue(user.must_change_password),
      is_active: SheetRepository.isTrue(user.is_active),
      last_login_at: user.last_login_at ? String(user.last_login_at) : null
    };
  }
};
