/**
 * Scoped User, Role, College, Password Reset, and Account Status service for GAS.
 */
const UsersService = {
  listColleges: function (token) {
    const auth = Security.requireSession(token);
    const colleges = SheetRepository.readAll('Colleges');
    if (auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON') {
      return colleges;
    }
    return colleges.filter(function (c) { return String(c.college_id) === String(auth.user.college_id); });
  },

  createCollege: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const code = String(payload.college_code || '').trim().toUpperCase();
    const name = String(payload.college_name || '').trim();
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
      tehsil: String(payload.tehsil || 'Sargodha').trim(),
      gender_type: String(payload.gender_type || 'BOYS').toUpperCase(),
      sector: 'PUBLIC',
      principal_name: String(payload.principal_name || '').trim(),
      contact_phone: String(payload.contact_phone || '').trim(),
      email: String(payload.email || '').trim(),
      is_active: 'TRUE',
      created_at: now,
      updated_at: now
    };
    SheetRepository.appendRow('Colleges', record);
    AuditNotificationService.log(auth.user, 'COLLEGE_CREATED', 'Colleges', record.college_id, 'Created college ' + name, null, ipHash);
    return record;
  },

  listUsers: function (token) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const users = SheetRepository.readAll('Users');
    const colleges = SheetRepository.readAll('Colleges');
    const collegeMap = {};
    colleges.forEach(function (c) { collegeMap[c.college_id] = c.college_name; });

    const filtered = users.filter(function (u) {
      if (auth.user.role === 'SYSTEM_ADMIN') return true;
      if (auth.user.role === 'DISTRICT_FOCAL_PERSON') {
        return u.role === 'COLLEGE_CONTROLLER' || u.role === 'DISTRICT_FOCAL_PERSON';
      }
      return u.role === 'TEACHER' && String(u.college_id) === String(auth.user.college_id);
    });

    return filtered.map(function (u) {
      return {
        user_id: u.user_id,
        username: u.username,
        full_name: u.full_name,
        email: u.email || '',
        phone: u.phone || '',
        role: u.role,
        college_id: u.college_id || null,
        college_name: u.college_id ? (collegeMap[u.college_id] || null) : null,
        is_active: String(u.is_active).toUpperCase() === 'TRUE',
        must_change_password: String(u.must_change_password).toUpperCase() === 'TRUE',
        failed_attempts: Number(u.failed_attempts || 0),
        locked_until: u.locked_until || null,
        last_login_at: u.last_login_at || null,
        created_by: u.created_by,
        created_at: u.created_at
      };
    });
  },

  createUser: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const targetRole = String(payload.role || '').trim();
    const username = String(payload.username || '').trim().toLowerCase();
    const password = String(payload.password || '');
    const fullName = String(payload.full_name || '').trim();

    if (!['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER'].includes(targetRole)) {
      throw new Error('VALIDATION: Invalid role.');
    }
    if (auth.user.role === 'DISTRICT_FOCAL_PERSON' && targetRole !== 'COLLEGE_CONTROLLER') {
      throw new Error('FORBIDDEN: District Focal Person can only create College Controller accounts.');
    }
    if (auth.user.role === 'COLLEGE_CONTROLLER' && targetRole !== 'TEACHER') {
      throw new Error('FORBIDDEN: College Controller can only create Teacher accounts.');
    }
    if (!username || password.length < 8 || !fullName) {
      throw new Error('VALIDATION: Username, full name, and password (min 8 chars) are required.');
    }

    let collegeId = '';
    if (targetRole === 'COLLEGE_CONTROLLER' || targetRole === 'TEACHER') {
      collegeId = Security.enforceCollegeScope(auth.user, payload.college_id);
      if (!collegeId) throw new Error('VALIDATION: College selection is required for this role.');
    }

    const users = SheetRepository.readAll('Users');
    if (users.some(function (u) { return String(u.username).toLowerCase() === username; })) {
      throw new Error('VALIDATION: Username already exists.');
    }

    const now = new Date().toISOString();
    const userId = 'USR-' + Utilities.getUuid().slice(0, 12);
    const mustChange = targetRole === 'TEACHER' || payload.must_change_password === true;
    const record = {
      user_id: userId,
      username: username,
      password_hash: Security.hashPassword(password),
      full_name: fullName,
      email: String(payload.email || '').trim(),
      phone: String(payload.phone || '').trim(),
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
    SheetRepository.appendRow('Users', record);

    if (targetRole === 'TEACHER') {
      const teacherId = 'TCH-' + Utilities.getUuid().slice(0, 10);
      SheetRepository.appendRow('Teachers', {
        teacher_id: teacherId,
        user_id: userId,
        college_id: collegeId,
        employee_code: String(payload.employee_code || '').trim(),
        cnic_last4: '',
        designation: String(payload.designation || 'Lecturer').trim(),
        department: String(payload.department || '').trim(),
        phone: String(payload.phone || '').trim(),
        qualification: '',
        is_active: 'TRUE',
        created_at: now,
        updated_at: now
      });
      AuditNotificationService.writeNotification({
        recipient_user_id: userId,
        college_id: collegeId,
        title: 'Welcome: Teacher Account Created',
        message: 'Your Teacher account (' + username + ') has been created. Sign in and reset your password.',
        category: 'SYSTEM',
        reference_id: teacherId
      });
    }

    AuditNotificationService.log(auth.user, 'USER_CREATED', 'Users', userId, 'Created ' + targetRole + ' account ' + username, null, ipHash);
    return { user_id: userId, username: username, role: targetRole, college_id: collegeId || null };
  },

  resetPassword: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const target = UsersService.requireManageableTarget_(auth.user, payload.user_id);
    const newPassword = String(payload.newPassword || '');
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
    AuditNotificationService.log(auth.user, 'PASSWORD_RESET', 'Users', target.user_id, 'Admin reset password for ' + target.username, null, ipHash);
    return { reset: true };
  },

  setAccountStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const target = UsersService.requireManageableTarget_(auth.user, payload.user_id);
    if (String(target.user_id) === String(auth.user.user_id)) {
      throw new Error('VALIDATION: You cannot deactivate your own active session.');
    }
    const active = Boolean(payload.is_active);
    SheetRepository.updateRowByKey('Users', 'user_id', target.user_id, {
      is_active: active ? 'TRUE' : 'FALSE',
      updated_at: new Date().toISOString()
    });
    if (!active) {
      Security.revokeAllUserSessions(target.user_id);
    }
    AuditNotificationService.log(auth.user, active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'Users', target.user_id, (active ? 'Activated ' : 'Deactivated ') + target.username, null, ipHash);
    return { user_id: target.user_id, is_active: active };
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
    AuditNotificationService.log(auth.user, 'ACCOUNT_UNLOCKED', 'Users', target.user_id, 'Unlocked user account ' + target.username, {}, ipHash);
    return { user_id: target.user_id, unlocked: true };
  },

  requireManageableTarget_: function (actor, targetUserId) {
    const users = SheetRepository.readAll('Users');
    const target = users.find(function (u) { return String(u.user_id) === String(targetUserId); });
    if (!target) throw new Error('NOT_FOUND: Target user not found.');
    if (actor.role === 'SYSTEM_ADMIN') return target;
    if (actor.role === 'DISTRICT_FOCAL_PERSON') {
      if (target.role !== 'COLLEGE_CONTROLLER') throw new Error('FORBIDDEN: District Focal Person can only manage College Controllers.');
      return target;
    }
    if (actor.role === 'COLLEGE_CONTROLLER') {
      if (target.role !== 'TEACHER' || String(target.college_id) !== String(actor.college_id)) {
        throw new Error('FORBIDDEN: College Controller can only manage Teachers in their own college.');
      }
      return target;
    }
    throw new Error('FORBIDDEN: Insufficient permissions.');
  }
};
