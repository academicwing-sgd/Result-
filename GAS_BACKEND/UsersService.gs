/**
 * Scoped User, Role, College, Password Reset, and Account Status Service for GAS_BACKEND.
 */
const UsersService = {
  getSetting_: function (key, fallback) {
    const rows = SheetRepository.readAll('Settings');
    const found = rows.find(function (r) { return String(r.setting_key) === key; });
    return found ? String(found.setting_value) : fallback;
  },

  listColleges: function (token) {
    const auth = Security.requireSession(token);
    const colleges = SheetRepository.readAll('Colleges').map(function (c) {
      return Object.assign({}, c, {
        is_active: SheetRepository.isTrue(c.is_active)
      });
    });
    if (auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON') {
      return colleges;
    }
    return colleges.filter(function (c) { return String(c.college_id) === String(auth.user.college_id); });
  },

  createCollege: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const code = String((payload && payload.college_code) || '').trim().toUpperCase();
    const name = String((payload && payload.college_name) || '').trim();
    if (!code || !name) throw new Error('VALIDATION: College code and name are required.');
    const colleges = SheetRepository.readAll('Colleges');
    if (colleges.some(function (c) { return String(c.college_code).toUpperCase() === code; })) {
      throw new Error('VALIDATION: College code already exists.');
    }
    const now = new Date().toISOString();
    const record = {
      college_id: 'COL-' + Utilities.getUuid().slice(0, 10),
      college_code: code,
      college_name: name,
      tehsil: String((payload && payload.tehsil) || 'Sargodha').trim(),
      gender_type: String((payload && payload.gender_type) || 'BOYS').trim().toUpperCase(),
      sector: 'PUBLIC',
      principal_name: String((payload && payload.principal_name) || '').trim(),
      contact_phone: String((payload && payload.contact_phone) || '').trim(),
      email: String((payload && payload.email) || '').trim(),
      is_active: 'TRUE',
      created_at: now,
      updated_at: now
    };
    SheetRepository.appendRow('Colleges', record);
    AuditNotificationService.log(auth.user, 'COLLEGE_CREATED', 'Colleges', record.college_id, 'Created college ' + name, null, ipHash);
    return Object.assign({}, record, { is_active: true });
  },

  getCollegePrivateSummary: function (token, payload) {
    const auth = Security.requireSession(token);
    const requestedCollegeId = String((payload && payload.college_id) || '').trim();
    const scopedCollegeId = Security.enforceCollegeScope(auth.user, requestedCollegeId);
    const col = SheetRepository.readAll('Colleges').find(function (c) {
      return String(c.college_id) === String(scopedCollegeId || '');
    });
    if (!col) {
      throw new Error('NOT_FOUND: College not found.');
    }
    const teachersCount = SheetRepository.readAll('Teachers').filter(function (t) {
      return String(t.college_id) === String(col.college_id) && SheetRepository.isTrue(t.is_active);
    }).length;
    const studentsCount = SheetRepository.readAll('Students').filter(function (s) {
      return String(s.college_id) === String(col.college_id) && SheetRepository.isTrue(s.is_active);
    }).length;
    return {
      college_id: String(col.college_id),
      college_name: String(col.college_name),
      college_code: String(col.college_code),
      teachersCount: teachersCount,
      studentsCount: studentsCount
    };
  },

  listUsers: function (token) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const users = SheetRepository.readAll('Users');
    const colleges = SheetRepository.readAll('Colleges');
    const collegeMap = {};
    colleges.forEach(function (c) { collegeMap[String(c.college_id)] = String(c.college_name); });

    const filtered = users.filter(function (u) {
      if (auth.user.role === 'SYSTEM_ADMIN') return true;
      if (auth.user.role === 'DISTRICT_FOCAL_PERSON') {
        return String(u.role) === 'COLLEGE_CONTROLLER' || String(u.role) === 'DISTRICT_FOCAL_PERSON';
      }
      return String(u.role) === 'TEACHER' && String(u.college_id) === String(auth.user.college_id);
    });

    return filtered.map(function (u) {
      return {
        user_id: String(u.user_id),
        username: String(u.username),
        full_name: String(u.full_name),
        email: String(u.email || ''),
        phone: String(u.phone || ''),
        role: String(u.role),
        college_id: u.college_id ? String(u.college_id) : null,
        college_name: u.college_id ? (collegeMap[String(u.college_id)] || null) : null,
        is_active: SheetRepository.isTrue(u.is_active),
        must_change_password: SheetRepository.isTrue(u.must_change_password),
        failed_attempts: Number(u.failed_attempts || 0),
        locked_until: u.locked_until ? String(u.locked_until) : null,
        last_login_at: u.last_login_at ? String(u.last_login_at) : null,
        created_by: String(u.created_by || ''),
        created_at: String(u.created_at || '')
      };
    });
  },

  createUser: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const targetRole = String((payload && payload.role) || '').trim();
    const username = String((payload && payload.username) || '').trim().toLowerCase();
    const password = String((payload && payload.password) || '');
    const fullName = String((payload && payload.full_name) || '').trim();

    if (['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'].indexOf(targetRole) === -1) {
      throw new Error('VALIDATION: Invalid role.');
    }
    if (auth.user.role === 'DISTRICT_FOCAL_PERSON' && targetRole !== 'COLLEGE_CONTROLLER') {
      throw new Error('FORBIDDEN: District Focal Person can only create College Controller accounts.');
    }
    if (auth.user.role === 'COLLEGE_CONTROLLER') {
      if (targetRole !== 'TEACHER') {
        throw new Error('FORBIDDEN: College Controller can only create Teacher accounts.');
      }
      if (this.getSetting_('allow_controller_teacher_creation', 'true') === 'false') {
        throw new Error('FORBIDDEN: Teacher account creation by College Controllers is disabled by system policy.');
      }
    }
    if (!username || password.length < 8 || !fullName) {
      throw new Error('VALIDATION: Username, full name, and password (min 8 chars) are required.');
    }

    SheetRepository.prefetch(['Settings', 'Colleges', 'Users']);
    let collegeId = '';
    if (targetRole === 'COLLEGE_CONTROLLER' || targetRole === 'TEACHER') {
      collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
      if (!collegeId) throw new Error('VALIDATION: College selection is required for this role.');
      const colExists = SheetRepository.readAll('Colleges').some(function (c) { return String(c.college_id) === collegeId; });
      if (!colExists) throw new Error('NOT_FOUND: Selected college does not exist.');
    }

    const users = SheetRepository.readAll('Users');
    if (users.some(function (u) { return String(u.username).toLowerCase() === username; })) {
      throw new Error('VALIDATION: Username already exists.');
    }

    const now = new Date().toISOString();
    const userId = 'USR-' + Utilities.getUuid().slice(0, 12);
    const enforceTeacherReset = this.getSetting_('enforce_teacher_first_login_reset', 'true') !== 'false';
    const mustChange = (targetRole === 'TEACHER' && enforceTeacherReset) || Boolean(payload && payload.must_change_password === true);
    const passwordHash = Security.hashPassword(password);

    const record = {
      user_id: userId,
      username: username,
      password_hash: passwordHash,
      full_name: fullName,
      email: String((payload && payload.email) || '').trim(),
      phone: String((payload && payload.phone) || '').trim(),
      role: targetRole,
      college_id: collegeId,
      is_active: 'TRUE',
      must_change_password: mustChange ? 'TRUE' : 'FALSE',
      failed_attempts: 0,
      locked_until: '',
      last_login_at: '',
      created_by: auth.user.user_id,
      created_at: now,
      updated_at: now
    };

    SheetRepository.withLock(function () {
      SheetRepository.appendRow('Users', record, { skipAuthBump: true });
      if (targetRole === 'TEACHER') {
        const teacherId = 'TCH-' + Utilities.getUuid().slice(0, 10);
        SheetRepository.appendRow('Teachers', {
          teacher_id: teacherId,
          user_id: userId,
          college_id: collegeId,
          employee_code: String((payload && payload.employee_code) || '').trim(),
          cnic_last4: '',
          designation: String((payload && payload.designation) || 'Lecturer').trim(),
          department: String((payload && payload.department) || '').trim(),
          phone: String((payload && payload.phone) || '').trim(),
          qualification: String((payload && payload.qualification) || '').trim(),
          is_active: 'TRUE',
          created_at: now,
          updated_at: now
        });
        AuditNotificationService.writeNotification({
          recipient_user_id: userId,
          college_id: collegeId,
          title: 'Welcome: Teacher Account Created',
          message: 'Your Teacher account (' + username + ') has been created. Sign in' + (mustChange ? ' and change your temporary password.' : ' to access your assigned subjects.'),
          category: 'SYSTEM',
          reference_id: teacherId
        });
      }
      AuditNotificationService.log(auth.user, 'USER_CREATED', 'Users', userId, 'Created ' + targetRole + ' account ' + username, { college_id: collegeId }, ipHash);
    });
    return { user_id: userId, username: username, role: targetRole, college_id: collegeId || null };
  },

  resetPassword: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const target = UsersService.requireManageableTarget_(auth.user, payload && payload.user_id);
    const newPassword = String((payload && payload.newPassword) || '');
    if (newPassword.length < 8) {
      throw new Error('VALIDATION: New password must be at least 8 characters.');
    }
    SheetRepository.updateRowByKey('Users', 'user_id', target.user_id, {
      password_hash: Security.hashPassword(newPassword),
      must_change_password: 'TRUE',
      failed_attempts: 0,
      locked_until: '',
      updated_at: new Date().toISOString()
    });
    Security.revokeAllUserSessions(target.user_id);
    AuditNotificationService.writeNotification({
      recipient_user_id: String(target.user_id),
      college_id: target.college_id ? String(target.college_id) : '',
      title: 'Password Reset Notice',
      message: 'Your password was reset by ' + auth.user.full_name + '. Please change your password immediately after signing in.',
      category: 'SYSTEM',
      reference_id: String(target.user_id)
    });
    AuditNotificationService.log(auth.user, 'PASSWORD_RESET', 'Users', target.user_id, 'Admin reset password for ' + target.username, { college_id: target.college_id || '' }, ipHash);
    return { reset: true };
  },

  setAccountStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const target = UsersService.requireManageableTarget_(auth.user, payload && payload.user_id);
    if (String(target.user_id) === String(auth.user.user_id)) {
      throw new Error('VALIDATION: You cannot deactivate your own active session.');
    }
    const active = Boolean(payload && payload.is_active);
    SheetRepository.updateRowByKey('Users', 'user_id', target.user_id, {
      is_active: active ? 'TRUE' : 'FALSE',
      updated_at: new Date().toISOString()
    });
    if (!active) {
      Security.revokeAllUserSessions(target.user_id);
    }
    AuditNotificationService.log(
      auth.user,
      active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      'Users',
      target.user_id,
      (active ? 'Activated ' : 'Deactivated ') + target.username,
      { college_id: target.college_id || '' },
      ipHash
    );
    return { user_id: String(target.user_id), is_active: active };
  },

  unlockUser: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const targetUserId = String((payload && payload.user_id) || '').trim();
    const target = this.requireManageableTarget_(auth.user, targetUserId);
    SheetRepository.updateRowByKey('Users', 'user_id', target.user_id, {
      failed_attempts: 0,
      locked_until: '',
      updated_at: new Date().toISOString()
    });
    AuditNotificationService.log(auth.user, 'ACCOUNT_UNLOCKED', 'Users', target.user_id, 'Unlocked user account ' + target.username, { college_id: target.college_id || '' }, ipHash);
    return { user_id: String(target.user_id), unlocked: true };
  },

  requireManageableTarget_: function (actor, targetUserId) {
    const users = SheetRepository.readAll('Users');
    const target = users.find(function (u) { return String(u.user_id) === String(targetUserId); });
    if (!target) throw new Error('NOT_FOUND: Target user not found.');
    if (actor.role === 'SYSTEM_ADMIN') return target;
    if (actor.role === 'DISTRICT_FOCAL_PERSON') {
      if (String(target.role) !== 'COLLEGE_CONTROLLER') {
        throw new Error('FORBIDDEN: District Focal Person can only manage College Controllers.');
      }
      return target;
    }
    if (actor.role === 'COLLEGE_CONTROLLER') {
      if (String(target.role) !== 'TEACHER' || String(target.college_id) !== String(actor.college_id)) {
        throw new Error('FORBIDDEN: College Controller can only manage Teachers in their own college.');
      }
      return target;
    }
    throw new Error('FORBIDDEN: Insufficient permissions.');
  }
};
