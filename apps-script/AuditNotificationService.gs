/**
 * Immutable Audit_Logs writer and Notifications feed helpers.
 */
const AuditNotificationService = {
  WORKFLOW_ACTIONS_: [
    'TEACHER_DRAFT_SAVED',
    'TEACHER_RESULT_SUBMITTED',
    'TEACHER_RESULT_RESUBMITTED',
    'TEACHER_RESULT_APPROVED',
    'TEACHER_RESULT_RETURNED',
    'TEACHER_RESULT_REOPENED',
    'COLLEGE_RESULT_SUBMITTED',
    'COLLEGE_RESULT_RESUBMITTED',
    'COLLEGE_SUBMISSION_REVIEWED',
    'COLLEGE_SUBMISSION_ACCEPTED',
    'COLLEGE_SUBMISSION_RETURNED'
  ],

  mapTeacherWorkflowStatus_: function (status) {
    const s = String(status || 'DRAFT').toUpperCase();
    if (s === 'SUBMITTED' || s === 'TEACHER_SUBMITTED') return 'TEACHER_SUBMITTED';
    if (s === 'RETURNED' || s === 'CONTROLLER_RETURNED') return 'CONTROLLER_RETURNED';
    if (s === 'APPROVED' || s === 'CONTROLLER_APPROVED') return 'CONTROLLER_APPROVED';
    return 'DRAFT';
  },

  mapCollegeWorkflowStatus_: function (status) {
    const s = String(status || 'SUBMITTED').toUpperCase();
    if (s === 'APPROVED' || s === 'DISTRICT_ACCEPTED') return 'DISTRICT_ACCEPTED';
    if (s === 'RETURNED' || s === 'DISTRICT_RETURNED') return 'DISTRICT_RETURNED';
    return 'DISTRICT_SUBMITTED';
  },

  log: function (actor, action, entityType, entityId, summary, metadata, ipHash) {
    const now = new Date().toISOString();
    const targetCollegeId =
      metadata && metadata.college_id !== undefined
        ? (metadata.college_id || '')
        : (actor && actor.college_id ? actor.college_id : '');
    const enrichedMeta = Object.assign({}, metadata || {}, {
      date: (metadata && metadata.date) || now.slice(0, 10),
      time: (metadata && metadata.time) || (now.slice(11, 19) + ' UTC'),
      college_id: targetCollegeId
    });
    SheetRepository.appendRow('Audit_Logs', {
      audit_id: 'AUD-' + Utilities.getUuid().slice(0, 12),
      timestamp: now,
      actor_user_id: actor ? actor.user_id : 'SYSTEM',
      actor_role: actor ? actor.role : 'SYSTEM',
      actor_college_id: targetCollegeId,
      action: action,
      entity_type: entityType,
      entity_id: entityId || '',
      summary: summary,
      metadata_json: JSON.stringify(enrichedMeta),
      ip_hash: ipHash || ''
    });
  },

  buildWorkflowAuditTrail_: function (options) {
    const opts = options || {};
    const allLogs = SheetRepository.readAll('Audit_Logs');
    const users = SheetRepository.readAll('Users');
    const colleges = SheetRepository.readAll('Colleges');
    const userMap = {};
    users.forEach(function (u) { userMap[String(u.user_id)] = u.full_name; });
    const colMap = {};
    colleges.forEach(function (c) { colMap[String(c.college_id)] = c.college_name; });

    let validExamEntityIds = null;
    if (opts.examId) {
      validExamEntityIds = {};
      SheetRepository.readAll('Teacher_Submissions').forEach(function (ts) {
        if (String(ts.exam_id) === String(opts.examId)) validExamEntityIds[String(ts.submission_id)] = true;
      });
      SheetRepository.readAll('College_Submissions').forEach(function (cs) {
        if (String(cs.exam_id) === String(opts.examId)) validExamEntityIds[String(cs.college_submission_id)] = true;
      });
    }

    const teacherEntitySet = opts.teacherEntityIds || null;
    const filtered = [];
    for (let i = allLogs.length - 1; i >= 0; i--) {
      const r = allLogs[i];
      if (this.WORKFLOW_ACTIONS_.indexOf(String(r.action)) === -1) continue;
      if (opts.collegeId && String(r.actor_college_id) !== String(opts.collegeId)) continue;

      let meta = {};
      try {
        meta = JSON.parse(String(r.metadata_json || '{}'));
      } catch (e) {
        meta = {};
      }
      const entityId = String(r.entity_id || '');
      if (opts.examId) {
        const metaExam = meta.exam_id ? String(meta.exam_id) : '';
        const matchExam = metaExam ? metaExam === String(opts.examId) : Boolean(validExamEntityIds && validExamEntityIds[entityId]);
        if (!matchExam) continue;
      }
      if (teacherEntitySet && !teacherEntitySet[entityId]) continue;

      const ts = String(r.timestamp);
      filtered.push({
        audit_id: String(r.audit_id),
        user_id: String(r.actor_user_id),
        actor_name: String(userMap[String(r.actor_user_id)] || r.actor_user_id),
        user_role: String(r.actor_role),
        college_id: r.actor_college_id ? String(r.actor_college_id) : null,
        college_name: r.actor_college_id ? String(colMap[String(r.actor_college_id)] || r.actor_college_id) : null,
        date: meta.date ? String(meta.date) : ts.slice(0, 10),
        time: meta.time ? String(meta.time) : (ts.slice(11, 19) + ' UTC'),
        timestamp: ts,
        action: String(r.action),
        workflow_status: meta.workflow_status ? String(meta.workflow_status) : null,
        entity_type: String(r.entity_type),
        entity_id: entityId,
        remarks: meta.remarks ? String(meta.remarks) : '',
        summary: String(r.summary)
      });
      if (filtered.length >= (opts.limit || 100)) break;
    }
    return filtered;
  },

  getWorkflowAuditTrail: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
    const reqCollegeId = payload && payload.college_id ? String(payload.college_id).trim() : null;
    const reqExamId = payload && payload.exam_id ? String(payload.exam_id).trim() : null;
    const limit = Number((payload && payload.limit) || 100);

    if (auth.user.role === 'TEACHER') {
      const teacher = SheetRepository.readAll('Teachers').find(function (t) {
        return String(t.user_id) === String(auth.user.user_id);
      });
      if (!teacher) throw new Error('FORBIDDEN: Teacher profile not found.');
      const ownSet = {};
      SheetRepository.readAll('Teacher_Submissions').forEach(function (ts) {
        if (String(ts.teacher_id) === String(teacher.teacher_id) && String(ts.college_id) === String(teacher.college_id)) {
          ownSet[String(ts.submission_id)] = true;
        }
      });
      return this.buildWorkflowAuditTrail_({
        collegeId: teacher.college_id,
        examId: reqExamId,
        teacherEntityIds: ownSet,
        limit: limit
      });
    }

    if (auth.user.role === 'COLLEGE_CONTROLLER') {
      const scopedCollegeId = Security.enforceCollegeScope(auth.user, reqCollegeId);
      return this.buildWorkflowAuditTrail_({ collegeId: scopedCollegeId, examId: reqExamId, limit: limit });
    }

    return this.buildWorkflowAuditTrail_({ collegeId: reqCollegeId, examId: reqExamId, limit: limit });
  },

  getRecentAuditLogs: function (user, limit) {
    const all = SheetRepository.readAll('Audit_Logs');
    const filtered = all.filter(function (row) {
      if (user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON') return true;
      return String(row.actor_college_id) === String(user.college_id);
    });
    return filtered.slice(-1 * (limit || 25)).reverse();
  },

  writeNotification: function (params) {
    SheetRepository.appendRow('Notifications', {
      notification_id: 'NTF-' + Utilities.getUuid().slice(0, 12),
      recipient_user_id: params.recipient_user_id || '',
      recipient_role: params.recipient_role || '',
      college_id: params.college_id || '',
      title: params.title,
      message: params.message,
      category: params.category || 'SYSTEM',
      reference_id: params.reference_id || '',
      is_read: false,
      created_at: new Date().toISOString()
    });
  },

  checkApproachingDeadlines: function (token) {
    if (token) {
      Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    }
    const settings = SheetRepository.readAll('Settings');
    const getSet = function (k, fb) {
      const f = settings.find(function (s) { return String(s.setting_key) === k; });
      return f ? String(f.setting_value) : fb;
    };
    if (getSet('enable_in_app_notifications', 'true') === 'false') {
      return { created_count: 0 };
    }
    const days = Math.min(14, Math.max(1, Number(getSet('deadline_reminder_days', '3')) || 3));
    const nowMs = Date.now();
    const endMs = nowMs + days * 86400000;
    const existing = SheetRepository.readAll('Notifications');
    const hasDup = function (refId, role, colId, uid) {
      return existing.some(function (n) {
        if (String(n.reference_id) !== refId) return false;
        if (uid) return String(n.recipient_user_id) === uid;
        return String(n.recipient_role) === String(role || '') && String(n.college_id || '') === String(colId || '');
      });
    };

    var created = 0;
    SheetRepository.readAll('Examinations').forEach(function (ex) {
      if (String(ex.status) !== 'ACTIVE' || !ex.submission_deadline) return;
      const raw = String(ex.submission_deadline).trim();
      const dMs = Date.parse(raw.length === 10 ? raw + 'T23:59:59Z' : raw);
      if (!isFinite(dMs) || dMs < nowMs - 3600000 || dMs > endMs) return;
      const refId = 'DEADLINE_EXM:' + ex.exam_id + ':' + raw.slice(0, 10);
      ['COLLEGE_CONTROLLER', 'TEACHER'].forEach(function (role) {
        if (!hasDup(refId, role, '', '')) {
          AuditNotificationService.writeNotification({
            recipient_role: role,
            title: 'Submission Deadline Approaching: ' + ex.exam_title,
            message: 'Examination ' + ex.exam_code + ' deadline is ' + raw.slice(0, 16).replace('T', ' ') + '.',
            category: 'RESULT',
            reference_id: refId
          });
          created += 1;
        }
      });
    });

    const assigns = SheetRepository.readAll('Form_Assignments');
    SheetRepository.readAll('Form_Templates').forEach(function (frm) {
      if (String(frm.status) !== 'PUBLISHED' || !frm.deadline_at) return;
      const raw = String(frm.deadline_at).trim();
      const dMs = Date.parse(raw.length === 10 ? raw + 'T23:59:59Z' : raw);
      if (!isFinite(dMs) || dMs < nowMs - 3600000 || dMs > endMs) return;
      const refId = 'DEADLINE_FRM:' + frm.form_id + ':' + raw.slice(0, 10);
      const frmAssigns = assigns.filter(function (a) { return String(a.form_id) === String(frm.form_id) && String(a.status || 'ACTIVE') === 'ACTIVE'; });
      if (String(frm.scope_level) === 'DISTRICT') {
        if (frmAssigns.some(function (a) { return a.target_type === 'ALL_COLLEGES'; })) {
          if (!hasDup(refId, 'COLLEGE_CONTROLLER', '', '')) {
            AuditNotificationService.writeNotification({
              recipient_role: 'COLLEGE_CONTROLLER',
              title: 'Form Deadline Approaching: ' + frm.title,
              message: 'Dynamic form deadline is ' + raw.slice(0, 16).replace('T', ' ') + '.',
              category: 'FORM',
              reference_id: refId
            });
            created += 1;
          }
        }
      }
    });
    return { created_count: created };
  },

  listNotifications: function (token, payload) {
    const auth = Security.requireSession(token);
    const items = this.getNotificationsForUser(auth.user);
    const cat = payload && payload.category ? String(payload.category).toUpperCase() : '';
    const unreadOnly = Boolean(payload && (payload.unread_only === true || String(payload.unread_only) === 'true'));
    const unreadCount = items.filter(function (n) { return !n.is_read; }).length;
    const filtered = items.filter(function (n) {
      if (cat && ['RESULT', 'FORM', 'SYSTEM'].indexOf(cat) !== -1 && n.category !== cat) return false;
      if (unreadOnly && n.is_read) return false;
      return true;
    });
    return { items: filtered, unread_count: unreadCount, total_count: items.length };
  },

  markNotificationRead: function (token, payload) {
    const auth = Security.requireSession(token);
    const nid = String((payload && payload.notification_id) || '').trim();
    const row = SheetRepository.readAll('Notifications').find(function (n) { return String(n.notification_id) === nid; });
    if (!row) throw new Error('NOT_FOUND: Notification not found.');
    const visible = (row.recipient_user_id && String(row.recipient_user_id) === String(auth.user.user_id)) ||
      (!row.recipient_user_id && String(row.recipient_role) === String(auth.user.role) && (!row.college_id || String(row.college_id) === String(auth.user.college_id)));
    if (!visible) throw new Error('FORBIDDEN: Not authorized to update this notification.');
    SheetRepository.updateRowByKey('Notifications', 'notification_id', nid, { is_read: true });
    return { notification_id: nid, is_read: true };
  },

  markAllNotificationsRead: function (token) {
    const auth = Security.requireSession(token);
    const items = this.getNotificationsForUser(auth.user);
    var count = 0;
    items.forEach(function (n) {
      if (!n.is_read) {
        SheetRepository.updateRowByKey('Notifications', 'notification_id', n.notification_id, { is_read: true });
        count += 1;
      }
    });
    return { marked_count: count };
  },

  getNotificationsForUser: function (user) {
    const all = SheetRepository.readAll('Notifications');
    return all.filter(function (n) {
      if (n.recipient_user_id && String(n.recipient_user_id) === String(user.user_id)) return true;
      if (!n.recipient_user_id && n.recipient_role && String(n.recipient_role) === String(user.role)) {
        if (!n.college_id || String(n.college_id) === String(user.college_id)) return true;
      }
      return false;
    }).slice(-100).reverse().map(function (n) {
      return Object.assign({}, n, { is_read: n.is_read === true || String(n.is_read).toUpperCase() === 'TRUE' });
    });
  }
};
