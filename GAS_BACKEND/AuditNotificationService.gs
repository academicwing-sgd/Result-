/**
 * Immutable Audit_Logs Writer & Centralized In-App Notification Service (Stage 9)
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
      } catch (_e) {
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
    const settings = SheetRepository.readAll('Settings');
    const enabledRow = settings.find(function (s) { return String(s.setting_key) === 'enable_in_app_notifications'; });
    if (enabledRow && String(enabledRow.setting_value) === 'false') {
      return null;
    }
    const rec = {
      notification_id: 'NTF-' + Utilities.getUuid().slice(0, 12),
      recipient_user_id: params.recipient_user_id || '',
      recipient_role: params.recipient_role || '',
      college_id: params.college_id || '',
      title: String(params.title || ''),
      message: String(params.message || ''),
      category: String(params.category || 'SYSTEM').toUpperCase(),
      reference_id: params.reference_id || '',
      is_read: 'FALSE',
      created_at: new Date().toISOString()
    };
    SheetRepository.appendRow('Notifications', rec);
    return rec;
  },

  getBroadcastReadsMap_: function (userId) {
    try {
      const raw = PropertiesService.getScriptProperties().getProperty('NTF_READS_' + String(userId));
      const parsed = raw ? JSON.parse(raw) : [];
      const map = {};
      if (Array.isArray(parsed)) {
        parsed.forEach(function (id) { map[String(id)] = true; });
      }
      return map;
    } catch (_e) {
      return {};
    }
  },

  addBroadcastReads_: function (userId, notificationIds) {
    if (!notificationIds || notificationIds.length === 0) return;
    try {
      const props = PropertiesService.getScriptProperties();
      const key = 'NTF_READS_' + String(userId);
      const raw = props.getProperty(key);
      const list = raw ? JSON.parse(raw) : [];
      const set = {};
      const merged = [];
      (Array.isArray(list) ? list : []).concat(notificationIds).forEach(function (id) {
        const sid = String(id);
        if (!set[sid]) {
          set[sid] = true;
          merged.push(sid);
        }
      });
      // Cap stored broadcast read IDs per user at the most recent 250 entries
      props.setProperty(key, JSON.stringify(merged.slice(-250)));
    } catch (_e) {
      // Ignore ScriptProperties quota issues cleanly
    }
  },

  checkApproachingDeadlines: function (token) {
    if (token) {
      Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER', 'TEACHER']);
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
        if (uid) return String(n.recipient_user_id) === String(uid);
        return String(n.recipient_role) === String(role || '') && String(n.college_id || '') === String(colId || '');
      });
    };

    let created = 0;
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
      const frmAssigns = assigns.filter(function (a) {
        return String(a.form_id) === String(frm.form_id) && String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
      });
      const msgText = 'Dynamic form "' + frm.title + '" deadline is ' + raw.slice(0, 16).replace('T', ' ') + '.';

      if (String(frm.scope_level) === 'DISTRICT') {
        if (frmAssigns.some(function (a) { return a.target_type === 'ALL_COLLEGES'; })) {
          if (!hasDup(refId, 'COLLEGE_CONTROLLER', '', '')) {
            AuditNotificationService.writeNotification({
              recipient_role: 'COLLEGE_CONTROLLER',
              title: 'Form Deadline Approaching: ' + frm.title,
              message: msgText,
              category: 'FORM',
              reference_id: refId
            });
            created += 1;
          }
        } else {
          frmAssigns.forEach(function (a) {
            if (a.target_type === 'COLLEGES' && a.target_college_id && !hasDup(refId, 'COLLEGE_CONTROLLER', a.target_college_id, '')) {
              AuditNotificationService.writeNotification({
                recipient_role: 'COLLEGE_CONTROLLER',
                college_id: a.target_college_id,
                title: 'Form Deadline Approaching: ' + frm.title,
                message: msgText,
                category: 'FORM',
                reference_id: refId
              });
              created += 1;
            }
          });
        }
      } else if (frm.owner_college_id) {
        if (frmAssigns.some(function (a) { return a.target_type === 'ALL_COLLEGE_TEACHERS'; })) {
          if (!hasDup(refId, 'TEACHER', frm.owner_college_id, '')) {
            AuditNotificationService.writeNotification({
              recipient_role: 'TEACHER',
              college_id: frm.owner_college_id,
              title: 'College Form Deadline Approaching: ' + frm.title,
              message: msgText,
              category: 'FORM',
              reference_id: refId
            });
            created += 1;
          }
        } else {
          frmAssigns.forEach(function (a) {
            if (a.target_type === 'USERS' && a.target_user_id && !hasDup(refId, '', '', a.target_user_id)) {
              AuditNotificationService.writeNotification({
                recipient_user_id: a.target_user_id,
                college_id: frm.owner_college_id,
                title: 'Form Deadline Approaching: ' + frm.title,
                message: msgText,
                category: 'FORM',
                reference_id: refId
              });
              created += 1;
            }
          });
        }
      }
    });
    return { created_count: created };
  },

  listNotifications: function (token, payload) {
    const auth = Security.requireSession(token);
    // Automatic lightweight reminder sweep throttled to once per hour via CacheService
    try {
      const cache = CacheService.getScriptCache();
      if (!cache.get('DEADLINE_SWEEP_LOCK')) {
        cache.put('DEADLINE_SWEEP_LOCK', '1', 3600);
        this.checkApproachingDeadlines(null);
      }
    } catch (_e) {
      // Ignore cache failure
    }
    const items = this.getNotificationsForUser(auth.user);
    const cat = payload && payload.category ? String(payload.category).toUpperCase() : '';
    const unreadOnly = Boolean(payload && (payload.unread_only === true || String(payload.unread_only) === 'true'));
    const limit = Math.min(200, Math.max(10, Number((payload && payload.limit) || 100)));
    const unreadCount = items.filter(function (n) { return !n.is_read; }).length;
    const filtered = items.filter(function (n) {
      if (cat && ['RESULT', 'FORM', 'SYSTEM'].indexOf(cat) !== -1 && n.category !== cat) return false;
      if (unreadOnly && n.is_read) return false;
      return true;
    }).slice(0, limit);
    return { items: filtered, unread_count: unreadCount, total_count: items.length };
  },

  markNotificationRead: function (token, payload) {
    const auth = Security.requireSession(token);
    const nid = String((payload && payload.notification_id) || '').trim();
    const row = SheetRepository.readAll('Notifications').find(function (n) { return String(n.notification_id) === nid; });
    if (!row) throw new Error('NOT_FOUND: Notification not found.');
    const isPersonal = Boolean(row.recipient_user_id) && String(row.recipient_user_id) === String(auth.user.user_id);
    const isBroadcast = !row.recipient_user_id && String(row.recipient_role) === String(auth.user.role) &&
      (!row.college_id || String(row.college_id) === String(auth.user.college_id));
    if (!isPersonal && !isBroadcast) {
      throw new Error('FORBIDDEN: Not authorized to update this notification.');
    }
    if (isPersonal) {
      SheetRepository.updateRowByKey('Notifications', 'notification_id', nid, { is_read: 'TRUE' });
    } else {
      this.addBroadcastReads_(auth.user.user_id, [nid]);
    }
    return { notification_id: nid, is_read: true };
  },

  markAllNotificationsRead: function (token) {
    const auth = Security.requireSession(token);
    const items = this.getNotificationsForUser(auth.user);
    const personalUpdates = {};
    const broadcastIds = [];
    let count = 0;

    items.forEach(function (n) {
      if (!n.is_read) {
        if (n.recipient_user_id && String(n.recipient_user_id) === String(auth.user.user_id)) {
          personalUpdates[String(n.notification_id)] = { is_read: 'TRUE' };
        } else {
          broadcastIds.push(String(n.notification_id));
        }
        count += 1;
      }
    });

    if (Object.keys(personalUpdates).length > 0) {
      SheetRepository.batchUpsertByKey('Notifications', 'notification_id', personalUpdates, []);
    }
    if (broadcastIds.length > 0) {
      this.addBroadcastReads_(auth.user.user_id, broadcastIds);
    }
    return { marked_count: count };
  },

  getNotificationsForUser: function (user) {
    const all = SheetRepository.readAll('Notifications');
    const broadcastReads = this.getBroadcastReadsMap_(user.user_id);
    return all.filter(function (n) {
      if (n.recipient_user_id && String(n.recipient_user_id) === String(user.user_id)) return true;
      if (!n.recipient_user_id && n.recipient_role && String(n.recipient_role) === String(user.role)) {
        if (!n.college_id || String(n.college_id) === String(user.college_id)) return true;
      }
      return false;
    }).slice(-100).reverse().map(function (n) {
      const nid = String(n.notification_id);
      const isRead = n.recipient_user_id
        ? SheetRepository.isTrue(n.is_read)
        : (Boolean(broadcastReads[nid]) || SheetRepository.isTrue(n.is_read));
      return {
        notification_id: nid,
        recipient_user_id: n.recipient_user_id ? String(n.recipient_user_id) : null,
        recipient_role: n.recipient_role ? String(n.recipient_role) : null,
        college_id: n.college_id ? String(n.college_id) : null,
        title: String(n.title || ''),
        message: String(n.message || ''),
        category: String(n.category || 'SYSTEM'),
        reference_id: n.reference_id ? String(n.reference_id) : '',
        is_read: isRead,
        created_at: String(n.created_at || '')
      };
    });
  },

  sendTargetedReminder: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const p = payload || {};
    const scope = String(p.target_scope || '').trim().toUpperCase();
    const examId = String(p.exam_id || '').trim();
    const customMsg = String(p.custom_message || '').trim();
    const recipients = [];
    let sentCount = 0;

    let examLabel = 'Active Examination';
    let deadlineNote = '';
    if (examId) {
      const ex = SheetRepository.readAll('Examinations').find(function (e) {
        return String(e.exam_id) === examId;
      });
      if (ex) {
        examLabel = ex.exam_title + ' (' + ex.exam_code + ')';
        if (ex.submission_deadline) {
          deadlineNote = ' Deadline: ' + String(ex.submission_deadline) + '.';
        }
      }
    }

    if (scope === 'TEACHER' || scope === 'ALL_PENDING_TEACHERS') {
      const collegeId = auth.user.role === 'COLLEGE_CONTROLLER'
        ? String(auth.user.college_id || '')
        : String(p.target_college_id || auth.user.college_id || '');
      if (!collegeId) throw new Error('VALIDATION: College context is required.');

      if (scope === 'TEACHER') {
        const targetUserId = String(p.target_user_id || '').trim();
        if (!targetUserId) throw new Error('VALIDATION: target_user_id is required.');
        const targetUser = SheetRepository.readAll('Users').find(function (u) {
          return String(u.user_id) === targetUserId && SheetRepository.isTrue(u.is_active);
        });
        if (!targetUser || String(targetUser.college_id || '') !== collegeId) {
          throw new Error('FORBIDDEN: Target teacher does not belong to your college.');
        }
        const subjectLabel = String(p.subject_label || '').trim();
        AuditNotificationService.writeNotification({
          recipient_user_id: targetUser.user_id,
          recipient_role: 'TEACHER',
          college_id: collegeId,
          title: subjectLabel ? ('Result Submission Reminder: ' + subjectLabel) : ('Result Submission Reminder: ' + examLabel),
          message: customMsg || ('College Controller (' + auth.user.full_name + ') reminded you to finalize and submit pending marks' + (subjectLabel ? (' for ' + subjectLabel) : '') + ' in ' + examLabel + '.' + deadlineNote),
          category: 'RESULT',
          reference_id: 'NUDGE_TCH:' + (examId || 'GEN') + ':' + targetUser.user_id + ':' + Date.now()
        });
        sentCount = 1;
        recipients.push(String(targetUser.full_name));
      } else {
        const usersMap = {};
        SheetRepository.readAll('Users').forEach(function (u) {
          if (SheetRepository.isTrue(u.is_active)) usersMap[String(u.user_id)] = u;
        });
        const subjMap = {};
        SheetRepository.readAll('Subjects').forEach(function (s) { subjMap[String(s.subject_id)] = s; });
        const clsMap = {};
        SheetRepository.readAll('Classes').forEach(function (c) { clsMap[String(c.class_id)] = c; });
        const subMap = {};
        SheetRepository.readAll('Teacher_Submissions').forEach(function (ts) {
          if (String(ts.exam_id) === examId) subMap[String(ts.assignment_id)] = ts;
        });

        const byTeacher = {};
        SheetRepository.readAll('Teacher_Assignments').forEach(function (ta) {
          if (String(ta.college_id) !== collegeId || !SheetRepository.isTrue(ta.is_active)) return;
          const u = usersMap[String(ta.teacher_id)];
          if (!u) return;
          const ts = subMap[String(ta.assignment_id)];
          const st = String((ts && ts.status) || 'NOT_STARTED').toUpperCase();
          if (st === 'SUBMITTED' || st === 'APPROVED') return;
          if (!byTeacher[u.user_id]) byTeacher[u.user_id] = { name: u.full_name, subjects: [] };
          const sName = (subjMap[String(ta.subject_id)] && subjMap[String(ta.subject_id)].subject_name) || 'Subject';
          const cName = (clsMap[String(ta.class_id)] && clsMap[String(ta.class_id)].class_name) || '';
          byTeacher[u.user_id].subjects.push(sName + (cName ? ' (' + cName + ')' : ''));
        });

        Object.keys(byTeacher).forEach(function (tid) {
          const info = byTeacher[tid];
          const preview = info.subjects.slice(0, 3).join(', ') + (info.subjects.length > 3 ? (' +' + (info.subjects.length - 3) + ' more') : '');
          AuditNotificationService.writeNotification({
            recipient_user_id: tid,
            recipient_role: 'TEACHER',
            college_id: collegeId,
            title: 'Pending Marks Reminder: ' + examLabel,
            message: customMsg || ('College Controller (' + auth.user.full_name + ') sent a reminder for ' + info.subjects.length + ' pending sheet(s): ' + preview + '.' + deadlineNote),
            category: 'RESULT',
            reference_id: 'NUDGE_TCH_BULK:' + (examId || 'GEN') + ':' + tid + ':' + Date.now()
          });
          sentCount += 1;
          recipients.push(info.name);
        });
      }
    } else if (scope === 'COLLEGE' || scope === 'ALL_PENDING_COLLEGES') {
      if (auth.user.role !== 'SYSTEM_ADMIN' && auth.user.role !== 'DISTRICT_FOCAL_PERSON') {
        throw new Error('FORBIDDEN: Only District Focal Person or System Admin can remind colleges.');
      }
      const colleges = SheetRepository.readAll('Colleges');
      if (scope === 'COLLEGE') {
        const collegeId = String(p.target_college_id || '').trim();
        const col = colleges.find(function (c) { return String(c.college_id) === collegeId; });
        if (!col) throw new Error('NOT_FOUND: College not found.');
        AuditNotificationService.writeNotification({
          recipient_role: 'COLLEGE_CONTROLLER',
          college_id: col.college_id,
          title: 'District Submission Reminder: ' + examLabel,
          message: customMsg || ('District Focal Person (' + auth.user.full_name + ') reminded ' + col.college_name + ' (' + col.college_code + ') to finalize and submit consolidated results for ' + examLabel + '.' + deadlineNote),
          category: 'RESULT',
          reference_id: 'NUDGE_COL:' + (examId || 'GEN') + ':' + col.college_id + ':' + Date.now()
        });
        sentCount = 1;
        recipients.push(String(col.college_name));
      } else {
        const submittedMap = {};
        if (examId) {
          const allSubs = SheetRepository.readAll('College_Submissions')
            .filter(function (cs) { return String(cs.exam_id) === examId; })
            .sort(function (a, b) { return Number(b.version_no || 0) - Number(a.version_no || 0); });
          const seen = {};
          allSubs.forEach(function (cs) {
            if (seen[cs.college_id]) return;
            seen[cs.college_id] = true;
            if (cs.status === 'SUBMITTED' || cs.status === 'APPROVED') submittedMap[cs.college_id] = true;
          });
        }
        colleges.forEach(function (col) {
          if (String(col.status) !== 'ACTIVE' || submittedMap[col.college_id]) return;
          AuditNotificationService.writeNotification({
            recipient_role: 'COLLEGE_CONTROLLER',
            college_id: col.college_id,
            title: 'District Submission Reminder: ' + examLabel,
            message: customMsg || ('District Focal Person (' + auth.user.full_name + ') reminded ' + col.college_name + ' (' + col.college_code + ') to submit pending consolidated results for ' + examLabel + '.' + deadlineNote),
            category: 'RESULT',
            reference_id: 'NUDGE_COL_BULK:' + (examId || 'GEN') + ':' + col.college_id + ':' + Date.now()
          });
          sentCount += 1;
          recipients.push(String(col.college_name));
        });
      }
    } else {
      throw new Error('VALIDATION: Invalid reminder target_scope.');
    }

    AuditNotificationService.log(
      auth.user,
      'REMINDER_SENT',
      'Notification',
      examId || scope,
      'Sent ' + sentCount + ' reminder notification(s) via ' + scope + '.',
      { exam_id: examId || null },
      ipHash
    );
    return { sent_count: sentCount, recipients: recipients };
  }
};
