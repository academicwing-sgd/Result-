/**
 * Master Data & Governance Service for Colleges, Classes, Subjects, Settings, and Audit Logs.
 */
const MasterDataService = {
  getSetting_: function (key, fallback) {
    const rows = SheetRepository.readAll('Settings');
    const found = rows.find(function (r) { return String(r.setting_key) === key; });
    return found ? String(found.setting_value) : fallback;
  },

  upsertSetting_: function (key, value, valueType, description, userId, now) {
    const rows = SheetRepository.readAll('Settings');
    const existing = rows.find(function (r) { return String(r.setting_key) === key; });
    if (existing) {
      SheetRepository.updateRowByKey('Settings', 'setting_key', key, {
        setting_value: value,
        updated_by: userId,
        updated_at: now
      });
    } else {
      SheetRepository.appendRow('Settings', {
        setting_key: key,
        setting_value: value,
        value_type: valueType || 'STRING',
        description: description || '',
        updated_by: userId,
        updated_at: now
      });
    }
  },

  readAcademicScheme_: function () {
    const raw = this.getSetting_('ACADEMIC_SCHEME_CONFIG_JSON', '');
    const empty = {
      version: 1,
      groups: {},
      is_locked: false,
      locked_at: null,
      locked_by: null,
      locked_by_name: null,
      updated_at: null,
      updated_by: null,
      updated_by_name: null
    };
    if (!raw) return empty;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return empty;
      return {
        version: Number(parsed.version) || 1,
        groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
        is_locked: Boolean(parsed.is_locked),
        locked_at: parsed.locked_at || null,
        locked_by: parsed.locked_by || null,
        locked_by_name: parsed.locked_by_name || null,
        updated_at: parsed.updated_at || null,
        updated_by: parsed.updated_by || null,
        updated_by_name: parsed.updated_by_name || null
      };
    } catch (e) {
      return empty;
    }
  },

  assertControllerSchemeUnlocked_: function (role) {
    if (role !== 'COLLEGE_CONTROLLER') return;
    const scheme = this.readAcademicScheme_();
    if (scheme.is_locked) {
      throw new Error('LOCKED: Academic classes & subjects setup is locked by the System Administrator. Existing records remain safe and read-only.');
    }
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
    this.assertControllerSchemeUnlocked_(auth.user.role);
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
    this.assertControllerSchemeUnlocked_(auth.user.role);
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

    const syncActiveExams = !(payload && payload.sync_active_exams === false);
    let syncedExamsCount = 0;
    let syncedExamSubjectsCount = 0;
    if (syncActiveExams) {
      const editableExamIds = {};
      SheetRepository.readAll('Examinations').forEach(function (ex) {
        const st = String(ex.status || '').toUpperCase();
        if (st === 'DRAFT' || st === 'ACTIVE') {
          editableExamIds[String(ex.exam_id)] = true;
        }
      });
      const affectedExamIds = {};
      SheetRepository.readAll('Exam_Subjects').forEach(function (es) {
        const eid = String(es.exam_id);
        if (editableExamIds[eid] && String(es.subject_id) === subjectId) {
          SheetRepository.updateRowByKey('Exam_Subjects', 'exam_subject_id', String(es.exam_subject_id), {
            max_marks: maxMarks,
            pass_marks: passMarks,
            grading_mode: updates.grading_mode
          });
          syncedExamSubjectsCount++;
          affectedExamIds[eid] = true;
        }
      });
      syncedExamsCount = Object.keys(affectedExamIds).length;

      if (syncedExamSubjectsCount > 0) {
        const approvedSubIds = {};
        SheetRepository.readAll('Teacher_Submissions').forEach(function (ts) {
          if (affectedExamIds[String(ts.exam_id)] && String(ts.subject_id) === subjectId && String(ts.status) === 'APPROVED') {
            approvedSubIds[String(ts.submission_id)] = true;
          }
        });
        SheetRepository.readAll('Result_Entries').forEach(function (re) {
          const eid = String(re.exam_id);
          if (!affectedExamIds[eid] || String(re.subject_id) !== subjectId) return;
          if (re.submission_id && approvedSubIds[String(re.submission_id)]) return;
          let nextStatus = String(re.computed_status || 'PENDING');
          const isAbsent = SheetRepository.isTrue(re.is_absent);
          const rawMarks = re.marks_obtained;
          const numMarks = Number(rawMarks);
          if (
            !isAbsent &&
            updates.grading_mode === 'MARKS' &&
            rawMarks !== null &&
            rawMarks !== undefined &&
            String(rawMarks).trim() !== '' &&
            isFinite(numMarks) &&
            numMarks <= maxMarks
          ) {
            nextStatus = numMarks >= passMarks ? 'PASS' : 'FAIL';
          }
          SheetRepository.updateRowByKey('Result_Entries', 'result_id', String(re.result_id), {
            max_marks: maxMarks,
            pass_marks: passMarks,
            computed_status: nextStatus
          });
        });
      }
    }

    AuditNotificationService.log(
      auth.user,
      'SUBJECT_UPDATED',
      'Subjects',
      subjectId,
      'Updated subject ' + name + ' (Max ' + maxMarks + ' / Pass ' + passMarks + ')' + (syncedExamSubjectsCount > 0 ? ' · Synced ' + syncedExamsCount + ' active/draft exam(s)' : ''),
      Object.assign({}, updates, { synced_exams_count: syncedExamsCount, synced_exam_subjects_count: syncedExamSubjectsCount }),
      ipHash
    );
    return Object.assign({}, existing, updates, {
      is_active: SheetRepository.isTrue(existing.is_active),
      synced_exams_count: syncedExamsCount,
      synced_exam_subjects_count: syncedExamSubjectsCount
    });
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

  getAcademicScheme: function (token) {
    Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    return this.readAcademicScheme_();
  },

  saveAcademicScheme: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const current = this.readAcademicScheme_();
    if (current.is_locked) {
      throw new Error('LOCKED: Academic classes & subjects setup is locked by the System Administrator. Unlock it first to make changes.');
    }
    const rawGroups = payload && payload.groups;
    if (!rawGroups || typeof rawGroups !== 'object' || Array.isArray(rawGroups)) {
      throw new Error('VALIDATION: Scheme groups must be a valid object.');
    }
    const allowedStreams = { FSC_PRE_MED: true, FSC_PRE_ENG: true, ICS: true, FA_IT: true, FA: true, OTHER: true };
    const cleanGroups = {};
    Object.keys(rawGroups).slice(0, 30).forEach(function (rawKey) {
      const g = rawGroups[rawKey];
      if (!g || typeof g !== 'object' || Array.isArray(g)) return;
      const yearLevel = Number(g.year_level) === 2 ? 2 : 1;
      const streamKey = String(g.stream_key || 'OTHER').trim().toUpperCase();
      if (!allowedStreams[streamKey]) return;
      const key = 'Y' + yearLevel + '::' + streamKey;
      if (rawKey && rawKey !== key) return;
      const classIds = Array.isArray(g.class_ids)
        ? g.class_ids.map(function (id) { return String(id || '').trim(); }).filter(Boolean).slice(0, 300)
        : [];
      const subjectIds = Array.isArray(g.subject_ids)
        ? g.subject_ids.map(function (id) { return String(id || '').trim(); }).filter(Boolean).slice(0, 300)
        : [];
      cleanGroups[key] = {
        key: key,
        year_level: yearLevel,
        stream_key: streamKey,
        label: String(g.label || streamKey).trim().slice(0, 60),
        class_ids: classIds.filter(function (v, i, a) { return a.indexOf(v) === i; }),
        subject_ids: subjectIds.filter(function (v, i, a) { return a.indexOf(v) === i; })
      };
    });
    const now = new Date().toISOString();
    const next = Object.assign({}, current, {
      version: 1,
      groups: cleanGroups,
      updated_at: now,
      updated_by: auth.user.user_id,
      updated_by_name: auth.user.full_name || auth.user.username
    });
    this.upsertSetting_(
      'ACADEMIC_SCHEME_CONFIG_JSON',
      JSON.stringify(next),
      'JSON',
      'Part-I and Part-II classes and subjects scheme with SysAdmin lock state',
      auth.user.user_id,
      now
    );
    AuditNotificationService.log(
      auth.user,
      'ACADEMIC_SCHEME_UPDATED',
      'Settings',
      'ACADEMIC_SCHEME_CONFIG_JSON',
      'Updated Part-I/Part-II classes & subjects scheme',
      { groupsCount: Object.keys(cleanGroups).length },
      ipHash
    );
    return next;
  },

  setAcademicSchemeLock: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN']);
    const isLocked = Boolean(payload && payload.is_locked);
    const current = this.readAcademicScheme_();
    const now = new Date().toISOString();
    const next = Object.assign({}, current, {
      version: 1,
      is_locked: isLocked,
      locked_at: isLocked ? now : null,
      locked_by: isLocked ? auth.user.user_id : null,
      locked_by_name: isLocked ? (auth.user.full_name || auth.user.username) : null,
      updated_at: now,
      updated_by: auth.user.user_id,
      updated_by_name: auth.user.full_name || auth.user.username
    });
    this.upsertSetting_(
      'ACADEMIC_SCHEME_CONFIG_JSON',
      JSON.stringify(next),
      'JSON',
      'Part-I and Part-II classes and subjects scheme with SysAdmin lock state',
      auth.user.user_id,
      now
    );
    AuditNotificationService.log(
      auth.user,
      isLocked ? 'ACADEMIC_SCHEME_LOCKED' : 'ACADEMIC_SCHEME_UNLOCKED',
      'Settings',
      'ACADEMIC_SCHEME_CONFIG_JSON',
      isLocked
        ? 'Locked classes & subjects setup across Controller Portal (existing data preserved)'
        : 'Unlocked classes & subjects setup for edits',
      { is_locked: isLocked },
      ipHash
    );
    return next;
  },

  readDatesheetConfig_: function () {
    const defaultShifts = [
      { shift_id: 'SHIFT_MORNING', name: 'Morning Shift', code: 'MORN', reporting_time: '08:30', start_time: '09:00', end_time: '12:00' },
      { shift_id: 'SHIFT_EVENING', name: 'Evening Shift', code: 'EVE', reporting_time: '13:30', start_time: '14:00', end_time: '17:00' }
    ];
    const row = SheetRepository.readAll('Settings').find(function (s) {
      return String(s.setting_key) === 'EXAM_DATESHEET_CONFIG_JSON';
    });
    if (!row || !row.setting_value) {
      return { shifts: defaultShifts, halls: [], entries: [], updated_at: null, updated_by: null };
    }
    try {
      const parsed = JSON.parse(String(row.setting_value));
      return {
        shifts: Array.isArray(parsed.shifts) && parsed.shifts.length > 0 ? parsed.shifts : defaultShifts,
        halls: Array.isArray(parsed.halls) ? parsed.halls : [],
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
        updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : null,
        updated_by: typeof parsed.updated_by === 'string' ? parsed.updated_by : null
      };
    } catch (e) {
      return { shifts: defaultShifts, halls: [], entries: [], updated_at: null, updated_by: null };
    }
  },

  getDatesheetConfig: function (token, payload) {
    const auth = Security.requireSession(token, [
      'SYSTEM_ADMIN',
      'DISTRICT_FOCAL_PERSON',
      'COLLEGE_CONTROLLER',
      'PRINCIPAL',
      'TEACHER'
    ]);
    const full = this.readDatesheetConfig_();
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    if (isDistrict) {
      const filterCollegeId = String((payload && payload.college_id) || '').trim();
      if (!filterCollegeId) return full;
      return {
        shifts: full.shifts,
        halls: full.halls.filter(function (h) { return String(h.college_id) === filterCollegeId; }),
        entries: full.entries.filter(function (e) { return String(e.college_id) === filterCollegeId; }),
        updated_at: full.updated_at,
        updated_by: full.updated_by
      };
    }
    const ownCollegeId = String(auth.user.college_id || '');
    return {
      shifts: full.shifts,
      halls: full.halls.filter(function (h) { return String(h.college_id) === ownCollegeId; }),
      entries: full.entries.filter(function (e) { return String(e.college_id) === ownCollegeId; }),
      updated_at: full.updated_at,
      updated_by: full.updated_by
    };
  },

  saveDatesheetConfig: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const p = payload || {};
    const isController = auth.user.role === 'COLLEGE_CONTROLLER';
    const ownCollegeId = String(auth.user.college_id || '');
    const targetCollegeId = isController ? ownCollegeId : String(p.college_id || '').trim();
    if (isController && !ownCollegeId) {
      throw new Error('FORBIDDEN: College scope missing for controller session.');
    }
    const current = this.readDatesheetConfig_();
    const now = new Date().toISOString();
    const nextShifts = Array.isArray(p.shifts) && p.shifts.length > 0 ? p.shifts : current.shifts;
    let nextHalls = current.halls;
    let nextEntries = current.entries;

    if (targetCollegeId) {
      if (Array.isArray(p.halls)) {
        nextHalls = current.halls
          .filter(function (h) { return String(h.college_id) !== targetCollegeId; })
          .concat(p.halls.map(function (h) { return Object.assign({}, h, { college_id: targetCollegeId }); }));
      }
      if (Array.isArray(p.entries)) {
        nextEntries = current.entries
          .filter(function (e) { return String(e.college_id) !== targetCollegeId; })
          .concat(p.entries.map(function (e) { return Object.assign({}, e, { college_id: targetCollegeId }); }));
      }
    } else {
      if (Array.isArray(p.halls)) nextHalls = p.halls;
      if (Array.isArray(p.entries)) nextEntries = p.entries;
    }

    const next = {
      shifts: nextShifts,
      halls: nextHalls,
      entries: nextEntries,
      updated_at: now,
      updated_by: auth.user.user_id
    };
    this.upsertSetting_(
      'EXAM_DATESHEET_CONFIG_JSON',
      JSON.stringify(next),
      'JSON',
      'Exam datesheet schedule, shifts, paper timings, and hall allocations across Sargodha colleges',
      auth.user.user_id,
      now
    );
    AuditNotificationService.log(
      auth.user,
      'DATESHEET_UPDATED',
      'Settings',
      'EXAM_DATESHEET_CONFIG_JSON',
      targetCollegeId
        ? 'Updated exam datesheet & hall allocations for college ' + targetCollegeId
        : 'Updated district exam datesheet & shifts configuration',
      { college_id: targetCollegeId || 'ALL' },
      ipHash
    );
    if (targetCollegeId) {
      return {
        shifts: next.shifts,
        halls: next.halls.filter(function (h) { return String(h.college_id) === targetCollegeId; }),
        entries: next.entries.filter(function (e) { return String(e.college_id) === targetCollegeId; }),
        updated_at: next.updated_at,
        updated_by: next.updated_by
      };
    }
    return next;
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
