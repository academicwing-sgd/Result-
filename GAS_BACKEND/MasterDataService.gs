/**
 * Master Data & Governance Service for Colleges, Classes, Subjects, Settings, and Audit Logs.
 */
const MasterDataService = {
  getSetting_: function (key, fallback) {
    const rows = SheetRepository.readAll('Settings');
    const found = rows.find(function (r) { return String(r.setting_key) === key; });
    return found ? String(found.setting_value) : fallback;
  },

  updateCollege: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    if (auth.user.role === 'DISTRICT_FOCAL_PERSON' && this.getSetting_('allow_district_college_edits', 'true') === 'false') {
      throw new Error('FORBIDDEN: College updates are restricted to System Administrator by policy.');
    }
    const collegeId = String((payload && payload.college_id) || '').trim();
    const colleges = SheetRepository.readAll('Colleges');
    const existing = colleges.find(function (c) { return String(c.college_id) === collegeId; });
    if (!existing) throw new Error('NOT_FOUND: College record not found.');
    const code = String(payload && payload.college_code !== undefined ? payload.college_code : existing.college_code).trim().toUpperCase();
    const name = String(payload && payload.college_name !== undefined ? payload.college_name : existing.college_name).trim();
    const tehsil = String(payload && payload.tehsil !== undefined ? payload.tehsil : (existing.tehsil || 'Sargodha')).trim();
    const genderType = String(payload && payload.gender_type !== undefined ? payload.gender_type : (existing.gender_type || 'BOYS')).trim().toUpperCase();
    if (!code || !name) throw new Error('VALIDATION: College code and name are required.');
    const dup = colleges.find(function (c) {
      return String(c.college_code).toUpperCase() === code && String(c.college_id) !== collegeId;
    });
    if (dup) throw new Error('VALIDATION: Another college already uses this code.');

    const now = new Date().toISOString();
    const updates = {
      college_code: code,
      college_name: name,
      tehsil: tehsil,
      gender_type: genderType,
      principal_name: String(payload && payload.principal_name !== undefined ? payload.principal_name : (existing.principal_name || '')).trim(),
      contact_phone: String(payload && payload.contact_phone !== undefined ? payload.contact_phone : (existing.contact_phone || '')).trim(),
      email: String(payload && payload.email !== undefined ? payload.email : (existing.email || '')).trim(),
      updated_at: now
    };
    SheetRepository.updateRowByKey('Colleges', 'college_id', collegeId, updates);
    AuditNotificationService.log(auth.user, 'COLLEGE_UPDATED', 'Colleges', collegeId, 'Updated college ' + name, updates, ipHash);
    return Object.assign({}, existing, updates, { is_active: SheetRepository.isTrue(existing.is_active) });
  },

  setCollegeStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    if (auth.user.role === 'DISTRICT_FOCAL_PERSON' && this.getSetting_('allow_district_college_edits', 'true') === 'false') {
      throw new Error('FORBIDDEN: College status updates are restricted to System Administrator by policy.');
    }
    const collegeId = String((payload && payload.college_id) || '').trim();
    const colleges = SheetRepository.readAll('Colleges');
    const existing = colleges.find(function (c) { return String(c.college_id) === collegeId; });
    if (!existing) throw new Error('NOT_FOUND: College record not found.');
    const isActive = Boolean(payload && payload.is_active);
    SheetRepository.updateRowByKey('Colleges', 'college_id', collegeId, {
      is_active: isActive ? 'TRUE' : 'FALSE',
      updated_at: new Date().toISOString()
    });
    AuditNotificationService.log(
      auth.user,
      isActive ? 'COLLEGE_ACTIVATED' : 'COLLEGE_DEACTIVATED',
      'Colleges',
      collegeId,
      (isActive ? 'Activated ' : 'Deactivated ') + existing.college_name,
      { is_active: isActive },
      ipHash
    );
    return { college_id: collegeId, is_active: isActive };
  },

  listClasses: function (token) {
    const auth = Security.requireSession(token);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    return SheetRepository.readAll('Classes')
      .map(function (c) {
        return Object.assign({}, c, {
          year_level: Number(c.year_level) === 2 ? 2 : 1,
          is_active: SheetRepository.isTrue(c.is_active)
        });
      })
      .filter(function (c) { return isDistrict || c.is_active; });
  },

  createClass: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const classCode = String((payload && payload.class_code) || '').trim().toUpperCase();
    const className = String((payload && payload.class_name) || '').trim();
    const yearLevel = Number(payload && payload.year_level);
    const programGroup = String((payload && payload.program_group) || 'General').trim();
    if (!classCode || !className) throw new Error('VALIDATION: Class code and name are required.');
    if (yearLevel !== 1 && yearLevel !== 2) throw new Error('VALIDATION: Year level must be 1 or 2.');
    const existing = SheetRepository.readAll('Classes').find(function (c) {
      return String(c.class_code).toUpperCase() === classCode;
    });
    if (existing) throw new Error('VALIDATION: Class code already exists.');
    const record = {
      class_id: 'CLS-' + Utilities.getUuid().slice(0, 10),
      class_code: classCode,
      class_name: className,
      year_level: yearLevel,
      program_group: programGroup,
      is_active: 'TRUE',
      created_at: new Date().toISOString()
    };
    SheetRepository.appendRow('Classes', record);
    AuditNotificationService.log(auth.user, 'CLASS_CREATED', 'Classes', record.class_id, 'Created class ' + className, record, ipHash);
    return Object.assign({}, record, { is_active: true });
  },

  updateClass: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const classId = String((payload && payload.class_id) || '').trim();
    const rows = SheetRepository.readAll('Classes');
    const existing = rows.find(function (c) { return String(c.class_id) === classId; });
    if (!existing) throw new Error('NOT_FOUND: Class record not found.');
    const classCode = String(payload && payload.class_code !== undefined ? payload.class_code : existing.class_code).trim().toUpperCase();
    const className = String(payload && payload.class_name !== undefined ? payload.class_name : existing.class_name).trim();
    const yearLevel = Number(payload && payload.year_level !== undefined ? payload.year_level : existing.year_level);
    const programGroup = String(payload && payload.program_group !== undefined ? payload.program_group : (existing.program_group || 'General')).trim();
    if (!classCode || !className) throw new Error('VALIDATION: Class code and name are required.');
    if (yearLevel !== 1 && yearLevel !== 2) throw new Error('VALIDATION: Year level must be 1 or 2.');
    const dup = rows.find(function (c) { return String(c.class_code).toUpperCase() === classCode && String(c.class_id) !== classId; });
    if (dup) throw new Error('VALIDATION: Another class already uses this code.');
    const updates = { class_code: classCode, class_name: className, year_level: yearLevel, program_group: programGroup };
    SheetRepository.updateRowByKey('Classes', 'class_id', classId, updates);
    AuditNotificationService.log(auth.user, 'CLASS_UPDATED', 'Classes', classId, 'Updated class ' + className, updates, ipHash);
    return Object.assign({}, existing, updates, { is_active: SheetRepository.isTrue(existing.is_active) });
  },

  setClassStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const classId = String((payload && payload.class_id) || '').trim();
    const existing = SheetRepository.readAll('Classes').find(function (c) { return String(c.class_id) === classId; });
    if (!existing) throw new Error('NOT_FOUND: Class record not found.');
    const isActive = Boolean(payload && payload.is_active);
    SheetRepository.updateRowByKey('Classes', 'class_id', classId, { is_active: isActive ? 'TRUE' : 'FALSE' });
    AuditNotificationService.log(
      auth.user,
      isActive ? 'CLASS_ACTIVATED' : 'CLASS_DEACTIVATED',
      'Classes',
      classId,
      (isActive ? 'Activated ' : 'Deactivated ') + existing.class_name,
      {},
      ipHash
    );
    return { class_id: classId, is_active: isActive };
  },

  listSubjects: function (token) {
    const auth = Security.requireSession(token);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    return SheetRepository.readAll('Subjects')
      .map(function (s) {
        return Object.assign({}, s, {
          default_max_marks: Number(s.default_max_marks || 100),
          default_pass_marks: Number(s.default_pass_marks || 33),
          is_active: SheetRepository.isTrue(s.is_active)
        });
      })
      .filter(function (s) { return isDistrict || s.is_active; });
  },

  createSubject: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const code = String((payload && payload.subject_code) || '').trim().toUpperCase();
    const name = String((payload && payload.subject_name) || '').trim();
    const stream = String((payload && payload.stream) || 'General').trim();
    const maxMarks = Number(payload && payload.default_max_marks !== undefined ? payload.default_max_marks : 100);
    const passMarks = Number(payload && payload.default_pass_marks !== undefined ? payload.default_pass_marks : 33);
    const mode = String((payload && payload.grading_mode) || 'MARKS').trim().toUpperCase();
    if (!code || !name) throw new Error('VALIDATION: Subject code and name are required.');
    if (mode !== 'MARKS' && mode !== 'PASS_FAIL') {
      throw new Error('VALIDATION: Grading mode must be MARKS or PASS_FAIL.');
    }
    if (!isFinite(maxMarks) || maxMarks <= 0) {
      throw new Error('VALIDATION: Default maximum marks must be greater than zero.');
    }
    if (!isFinite(passMarks) || passMarks < 0 || passMarks > maxMarks) {
      throw new Error('VALIDATION: Default pass marks must be between 0 and maximum marks.');
    }
    const dup = SheetRepository.readAll('Subjects').find(function (s) { return String(s.subject_code).toUpperCase() === code; });
    if (dup) throw new Error('VALIDATION: Subject code already exists.');
    const record = {
      subject_id: 'SUB-' + Utilities.getUuid().slice(0, 10),
      subject_code: code,
      subject_name: name,
      stream: stream,
      default_max_marks: maxMarks,
      default_pass_marks: passMarks,
      grading_mode: mode === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS',
      is_active: 'TRUE',
      created_at: new Date().toISOString()
    };
    SheetRepository.appendRow('Subjects', record);
    AuditNotificationService.log(auth.user, 'SUBJECT_CREATED', 'Subjects', record.subject_id, 'Created subject ' + name, record, ipHash);
    return Object.assign({}, record, { is_active: true });
  },

  updateSubject: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const subjectId = String((payload && payload.subject_id) || '').trim();
    const rows = SheetRepository.readAll('Subjects');
    const existing = rows.find(function (s) { return String(s.subject_id) === subjectId; });
    if (!existing) throw new Error('NOT_FOUND: Subject record not found.');
    const code = String(payload && payload.subject_code !== undefined ? payload.subject_code : existing.subject_code).trim().toUpperCase();
    const name = String(payload && payload.subject_name !== undefined ? payload.subject_name : existing.subject_name).trim();
    const stream = String(payload && payload.stream !== undefined ? payload.stream : (existing.stream || 'General')).trim();
    const maxMarks = Number(payload && payload.default_max_marks !== undefined ? payload.default_max_marks : existing.default_max_marks);
    const passMarks = Number(payload && payload.default_pass_marks !== undefined ? payload.default_pass_marks : existing.default_pass_marks);
    const mode = String(payload && payload.grading_mode !== undefined ? payload.grading_mode : (existing.grading_mode || 'MARKS')).trim().toUpperCase();
    if (!code || !name) throw new Error('VALIDATION: Subject code and name are required.');
    if (mode !== 'MARKS' && mode !== 'PASS_FAIL') {
      throw new Error('VALIDATION: Grading mode must be MARKS or PASS_FAIL.');
    }
    if (!isFinite(maxMarks) || maxMarks <= 0) {
      throw new Error('VALIDATION: Maximum marks must be positive.');
    }
    if (!isFinite(passMarks) || passMarks < 0 || passMarks > maxMarks) {
      throw new Error('VALIDATION: Pass marks must be between 0 and maximum marks.');
    }
    const dup = rows.find(function (s) { return String(s.subject_code).toUpperCase() === code && String(s.subject_id) !== subjectId; });
    if (dup) throw new Error('VALIDATION: Another subject already uses this code.');
    const updates = {
      subject_code: code,
      subject_name: name,
      stream: stream,
      default_max_marks: maxMarks,
      default_pass_marks: passMarks,
      grading_mode: mode === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS'
    };
    SheetRepository.updateRowByKey('Subjects', 'subject_id', subjectId, updates);
    AuditNotificationService.log(auth.user, 'SUBJECT_UPDATED', 'Subjects', subjectId, 'Updated subject ' + name, updates, ipHash);
    return Object.assign({}, existing, updates, { is_active: SheetRepository.isTrue(existing.is_active) });
  },

  setSubjectStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const subjectId = String((payload && payload.subject_id) || '').trim();
    const existing = SheetRepository.readAll('Subjects').find(function (s) { return String(s.subject_id) === subjectId; });
    if (!existing) throw new Error('NOT_FOUND: Subject record not found.');
    const isActive = Boolean(payload && payload.is_active);
    SheetRepository.updateRowByKey('Subjects', 'subject_id', subjectId, { is_active: isActive ? 'TRUE' : 'FALSE' });
    AuditNotificationService.log(
      auth.user,
      isActive ? 'SUBJECT_ACTIVATED' : 'SUBJECT_DEACTIVATED',
      'Subjects',
      subjectId,
      (isActive ? 'Activated ' : 'Deactivated ') + existing.subject_name,
      {},
      ipHash
    );
    return { subject_id: subjectId, is_active: isActive };
  },

  listSettings: function (token) {
    Security.requireSession(token, ['SYSTEM_ADMIN']);
    return SheetRepository.readAll('Settings');
  },

  updateSettings: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN']);
    const updates = Array.isArray(payload && payload.updates) ? payload.updates : [];
    if (updates.length === 0) throw new Error('VALIDATION: Provide at least one setting update.');
    const now = new Date().toISOString();
    updates.forEach(function (entry) {
      const key = String(entry.setting_key || '').trim();
      const val = String(entry.setting_value !== undefined ? entry.setting_value : '').trim();
      if (!key) return;
      SheetRepository.updateRowByKey('Settings', 'setting_key', key, {
        setting_value: val,
        updated_by: auth.user.user_id,
        updated_at: now
      });
    });
    AuditNotificationService.log(auth.user, 'SETTINGS_UPDATED', 'Settings', 'POLICY_CONFIG', 'Updated system settings & exam policies', { count: updates.length }, ipHash);
    return SheetRepository.readAll('Settings');
  },

  listAuditLogs: function (token, payload) {
    Security.requireSession(token, ['SYSTEM_ADMIN']);
    const p = payload || {};
    const actionFilter = String(p.action || '').trim();
    const roleFilter = String(p.actor_role || '').trim();
    const entityFilter = String(p.entity_type || '').trim();
    const dateFrom = String(p.date_from || '').trim();
    const dateTo = String(p.date_to || '').trim();
    const searchFilter = String(p.search || '').trim().toLowerCase();
    const limit = Math.min(500, Math.max(10, Number(p.limit || 150)));
    return SheetRepository.readAll('Audit_Logs')
      .filter(function (row) {
        if (actionFilter && String(row.action) !== actionFilter) return false;
        if (roleFilter && String(row.actor_role) !== roleFilter) return false;
        if (entityFilter && String(row.entity_type) !== entityFilter) return false;
        if (dateFrom && String(row.timestamp || '').slice(0, 10) < dateFrom) return false;
        if (dateTo && String(row.timestamp || '').slice(0, 10) > dateTo) return false;
        if (searchFilter) {
          const hay = (String(row.summary) + ' ' + String(row.entity_type) + ' ' + String(row.entity_id) + ' ' + String(row.actor_user_id) + ' ' + String(row.action)).toLowerCase();
          if (hay.indexOf(searchFilter) === -1) return false;
        }
        return true;
      })
      .reverse()
      .slice(0, limit);
  }
};
