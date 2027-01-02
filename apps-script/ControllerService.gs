/**
 * Stage 4: College Controller Service for Google Apps Script Backend.
 * Strictly scoped to the controller's assigned College_ID across all reads & mutations.
 */
const ControllerService = {
  isTrue_: function (val) {
    return val === true || String(val).toUpperCase() === 'TRUE' || String(val) === '1';
  },

  getProfile: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const college = SheetRepository.readAll('Colleges').find(function (c) {
      return String(c.college_id) === String(collegeId);
    });
    if (!college) throw new Error('NOT_FOUND: Assigned college record not found.');

    const teachers = SheetRepository.readAll('Teachers').filter(function (t) {
      return String(t.college_id) === String(collegeId);
    });
    const assignments = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return String(a.college_id) === String(collegeId) && ControllerService.isTrue_(a.is_active);
    });
    const students = SheetRepository.readAll('Students').filter(function (s) {
      return String(s.college_id) === String(collegeId) && ControllerService.isTrue_(s.is_active);
    });
    const activeExams = SheetRepository.readAll('Examinations').filter(function (e) {
      return String(e.status) === 'ACTIVE';
    });
    const pendingReviews = SheetRepository.readAll('Teacher_Submissions').filter(function (s) {
      return String(s.college_id) === String(collegeId) && String(s.status) === 'SUBMITTED';
    });

    return {
      college: Object.assign({}, college, {
        is_active: this.isTrue_(college.is_active),
        district: 'Sargodha'
      }),
      controller: {
        user_id: auth.user.user_id,
        username: auth.user.username,
        full_name: auth.user.full_name,
        email: auth.user.email || '',
        phone: auth.user.phone || '',
        last_login_at: auth.user.last_login_at || null
      },
      stats: {
        active_teachers: teachers.filter(function (t) { return ControllerService.isTrue_(t.is_active); }).length,
        total_teachers: teachers.length,
        active_assignments: assignments.length,
        active_students: students.length,
        active_examinations: activeExams.length,
        pending_teacher_reviews: pendingReviews.length
      },
      active_academic_session: MasterDataService.getSetting_('active_academic_session', '2026-2027')
    };
  },

  listTeachers: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const teachers = SheetRepository.readAll('Teachers').filter(function (t) {
      return String(t.college_id) === String(collegeId);
    });
    const users = SheetRepository.readAll('Users');
    const assignments = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return String(a.college_id) === String(collegeId);
    });
    const subjects = SheetRepository.readAll('Subjects');
    const classes = SheetRepository.readAll('Classes');
    const submissions = SheetRepository.readAll('Teacher_Submissions').filter(function (s) {
      return String(s.college_id) === String(collegeId);
    });

    const userMap = {};
    users.forEach(function (u) { userMap[String(u.user_id)] = u; });
    const subjectMap = {};
    subjects.forEach(function (s) { subjectMap[String(s.subject_id)] = s; });
    const classMap = {};
    classes.forEach(function (c) { classMap[String(c.class_id)] = c; });

    return teachers.map(function (t) {
      const u = userMap[String(t.user_id)] || {};
      const tid = String(t.teacher_id);
      const tAssigns = assignments
        .filter(function (a) { return String(a.teacher_id) === tid; })
        .map(function (a) {
          const sub = subjectMap[String(a.subject_id)] || {};
          const cls = classMap[String(a.class_id)] || {};
          return {
            assignment_id: String(a.assignment_id),
            subject_id: String(a.subject_id),
            subject_code: String(sub.subject_code || ''),
            subject_name: String(sub.subject_name || a.subject_id),
            class_id: String(a.class_id),
            class_name: String(cls.class_name || a.class_id),
            year_level: Number(cls.year_level || 1) === 2 ? 2 : 1,
            academic_session: String(a.academic_session || ''),
            section_name: String(a.section_name || ''),
            is_active: ControllerService.isTrue_(a.is_active)
          };
        });
      const tSubs = submissions.filter(function (s) { return String(s.teacher_id) === tid; });
      return {
        teacher_id: tid,
        user_id: String(t.user_id),
        college_id: String(t.college_id),
        username: String(u.username || ''),
        full_name: String(u.full_name || ''),
        email: String(u.email || ''),
        phone: String(u.phone || t.phone || ''),
        employee_code: String(t.employee_code || ''),
        designation: String(t.designation || 'Lecturer'),
        department: String(t.department || ''),
        qualification: String(t.qualification || ''),
        is_active: ControllerService.isTrue_(u.is_active) && ControllerService.isTrue_(t.is_active),
        must_change_password: ControllerService.isTrue_(u.must_change_password),
        failed_attempts: Number(u.failed_attempts || 0),
        locked_until: u.locked_until || null,
        last_login_at: u.last_login_at || null,
        created_at: String(t.created_at),
        updated_at: String(t.updated_at),
        assignments: tAssigns,
        recent_submissions_count: tSubs.length,
        submitted_count: tSubs.filter(function (s) {
          return s.status === 'SUBMITTED' || s.status === 'APPROVED';
        }).length
      };
    });
  },

  updateTeacher: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const teacherId = String(payload.teacher_id || '').trim();
    const teacher = SheetRepository.readAll('Teachers').find(function (t) {
      return String(t.teacher_id) === teacherId;
    });
    if (!teacher) throw new Error('NOT_FOUND: Teacher profile not found.');
    Security.enforceCollegeScope(auth.user, teacher.college_id);

    const user = SheetRepository.readAll('Users').find(function (u) {
      return String(u.user_id) === String(teacher.user_id);
    });
    if (!user) throw new Error('NOT_FOUND: Linked teacher user account not found.');

    const fullName = String(payload.full_name !== undefined ? payload.full_name : user.full_name).trim();
    if (fullName.length < 2) throw new Error('VALIDATION: Full name is required.');
    const now = new Date().toISOString();

    SheetRepository.updateRowByKey('Users', 'user_id', user.user_id, {
      full_name: fullName,
      email: String(payload.email !== undefined ? payload.email : (user.email || '')).trim(),
      phone: String(payload.phone !== undefined ? payload.phone : (user.phone || '')).trim(),
      updated_at: now
    });
    SheetRepository.updateRowByKey('Teachers', 'teacher_id', teacherId, {
      employee_code: String(payload.employee_code !== undefined ? payload.employee_code : (teacher.employee_code || '')).trim(),
      designation: String(payload.designation !== undefined ? payload.designation : (teacher.designation || 'Lecturer')).trim(),
      department: String(payload.department !== undefined ? payload.department : (teacher.department || '')).trim(),
      phone: String(payload.phone !== undefined ? payload.phone : (teacher.phone || '')).trim(),
      qualification: String(payload.qualification !== undefined ? payload.qualification : (teacher.qualification || '')).trim(),
      updated_at: now
    });

    AuditNotificationService.log(auth.user, 'TEACHER_UPDATED', 'Teachers', teacherId, 'Updated teacher ' + fullName, null, ipHash);
    return { teacher_id: teacherId, full_name: fullName };
  },

  getTeacherActivity: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const teacherId = String(payload.teacher_id || '').trim();
    const teacher = SheetRepository.readAll('Teachers').find(function (t) {
      return String(t.teacher_id) === teacherId;
    });
    if (!teacher) throw new Error('NOT_FOUND: Teacher not found.');
    Security.enforceCollegeScope(auth.user, teacher.college_id);

    const teachersList = this.listTeachers(token, { college_id: teacher.college_id });
    const hydratedTeacher = teachersList.find(function (t) { return t.teacher_id === teacherId; });

    const auditLogs = SheetRepository.readAll('Audit_Logs').filter(function (l) {
      return String(l.actor_user_id) === String(teacher.user_id) ||
        String(l.entity_id) === teacherId || String(l.entity_id) === String(teacher.user_id);
    }).reverse().slice(0, 25);

    const exams = SheetRepository.readAll('Examinations');
    const classes = SheetRepository.readAll('Classes');
    const subjects = SheetRepository.readAll('Subjects');
    const submissions = SheetRepository.readAll('Teacher_Submissions')
      .filter(function (s) { return String(s.teacher_id) === teacherId && String(s.college_id) === String(teacher.college_id); })
      .reverse()
      .slice(0, 25)
      .map(function (s) {
        const ex = exams.find(function (e) { return String(e.exam_id) === String(s.exam_id); }) || {};
        const cls = classes.find(function (c) { return String(c.class_id) === String(s.class_id); }) || {};
        const sub = subjects.find(function (sb) { return String(sb.subject_id) === String(s.subject_id); }) || {};
        return {
          submission_id: String(s.submission_id),
          exam_id: String(s.exam_id),
          exam_title: String(ex.exam_title || s.exam_id),
          class_name: String(cls.class_name || ''),
          subject_name: String(sub.subject_name || ''),
          status: String(s.status),
          pass_percentage: Number(s.pass_percentage || 0),
          submitted_at: s.submitted_at || null,
          updated_at: String(s.updated_at)
        };
      });

    return { teacher: hydratedTeacher, audit_logs: auditLogs, submissions: submissions };
  },

  listAssignments: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const rows = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return String(a.college_id) === String(collegeId);
    });
    const teachers = SheetRepository.readAll('Teachers');
    const users = SheetRepository.readAll('Users');
    const subjects = SheetRepository.readAll('Subjects');
    const classes = SheetRepository.readAll('Classes');

    return rows.map(function (r) {
      const t = teachers.find(function (tr) { return String(tr.teacher_id) === String(r.teacher_id); }) || {};
      const u = users.find(function (ur) { return String(ur.user_id) === String(t.user_id); }) || {};
      const sub = subjects.find(function (s) { return String(s.subject_id) === String(r.subject_id); }) || {};
      const cls = classes.find(function (c) { return String(c.class_id) === String(r.class_id); }) || {};
      return {
        assignment_id: String(r.assignment_id),
        college_id: String(r.college_id),
        teacher_id: String(r.teacher_id),
        teacher_name: String(u.full_name || r.teacher_id),
        teacher_username: String(u.username || ''),
        subject_id: String(r.subject_id),
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || r.subject_id),
        class_id: String(r.class_id),
        class_code: String(cls.class_code || ''),
        class_name: String(cls.class_name || r.class_id),
        year_level: Number(cls.year_level || 1) === 2 ? 2 : 1,
        academic_session: String(r.academic_session),
        section_name: String(r.section_name || ''),
        assigned_by: String(r.assigned_by || ''),
        is_active: ControllerService.isTrue_(r.is_active),
        created_at: String(r.created_at)
      };
    });
  },

  createAssignment: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const teacherId = String(payload.teacher_id || '').trim();
    const classId = String(payload.class_id || '').trim();
    const subjectId = String(payload.subject_id || '').trim();
    const session = String(payload.academic_session || MasterDataService.getSetting_('active_academic_session', '2026-2027')).trim();
    const isActive = payload.is_active === false ? false : true;
    if (!teacherId || !classId || !subjectId || !session) {
      throw new Error('VALIDATION: Teacher, class, subject, and academic session are required.');
    }

    return SheetRepository.withLock(function () {
      const teacher = SheetRepository.readAll('Teachers').find(function (t) { return String(t.teacher_id || '').trim() === teacherId; });
      if (!teacher) throw new Error('NOT_FOUND: Selected teacher not found.');
      if (String(teacher.college_id || '').trim() !== String(collegeId).trim()) {
        throw new Error('FORBIDDEN: Teacher belongs to a different college.');
      }

      if (isActive) {
        const normSec = function (raw) {
          const cleaned = String(raw || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
          if (
            !cleaned ||
            cleaned === 'ALL' ||
            cleaned === 'ALL SECTIONS' ||
            cleaned === 'ALL / NO SECTION' ||
            cleaned === 'ALL/NO SECTION' ||
            cleaned === 'NO SECTION' ||
            cleaned === 'NONE' ||
            cleaned === 'UNASSIGNED' ||
            cleaned === 'N/A' ||
            cleaned === '-'
          ) {
            return '';
          }
          return cleaned.replace(/^(SECTION|SEC|GRP|GROUP)[\s.\-:#]+/i, '').trim();
        };
        const targetSecNorm = normSec(payload.section_name);
        const dup = SheetRepository.readAll('Teacher_Assignments').find(function (a) {
          return String(a.college_id || '').trim() === String(collegeId).trim() &&
            String(a.teacher_id || '').trim() === teacherId &&
            String(a.subject_id || '').trim() === subjectId &&
            String(a.class_id || '').trim() === classId &&
            String(a.academic_session || '').trim() === session &&
            ControllerService.isTrue_(a.is_active) &&
            normSec(a.section_name) === targetSecNorm;
        });
        if (dup) {
          const secLabel = targetSecNorm ? ' (Section ' + targetSecNorm + ')' : ' (All Sections)';
          throw new Error('VALIDATION: Duplicate active assignment for this teacher, class, subject, and session' + secLabel + '.');
        }
      }

      const assignmentId = 'ASN-' + Utilities.getUuid().slice(0, 10);
      const now = new Date().toISOString();
      const rec = {
        assignment_id: assignmentId,
        college_id: collegeId,
        teacher_id: teacherId,
        subject_id: subjectId,
        class_id: classId,
        academic_session: session,
        section_name: String(payload.section_name || '').trim(),
        assigned_by: auth.user.user_id,
        is_active: isActive ? 'TRUE' : 'FALSE',
        created_at: now
      };
      SheetRepository.appendRow('Teacher_Assignments', rec);
      AuditNotificationService.writeNotification({
        recipient_user_id: String(teacher.user_id),
        college_id: collegeId,
        title: 'Subject Assigned',
        message: 'College Controller assigned a new subject/class to your account for ' + session + '.',
        category: 'SYSTEM',
        reference_id: assignmentId
      });
      AuditNotificationService.log(auth.user, 'ASSIGNMENT_CREATED', 'Teacher_Assignments', assignmentId, 'Assigned subject to teacher ' + teacherId, rec, ipHash);
      return rec;
    });
  },

  setAssignmentStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const assignmentId = String(payload.assignment_id || '').trim();
    const existing = SheetRepository.readAll('Teacher_Assignments').find(function (a) {
      return String(a.assignment_id) === assignmentId;
    });
    if (!existing) throw new Error('NOT_FOUND: Assignment not found.');
    Security.enforceCollegeScope(auth.user, existing.college_id);
    const active = Boolean(payload.is_active);
    SheetRepository.updateRowByKey('Teacher_Assignments', 'assignment_id', assignmentId, { is_active: active ? 'TRUE' : 'FALSE' });
    const tRow = SheetRepository.readAll('Teachers').find(function (t) { return String(t.teacher_id) === String(existing.teacher_id); });
    if (tRow && tRow.user_id) {
      AuditNotificationService.writeNotification({
        recipient_user_id: String(tRow.user_id),
        college_id: String(existing.college_id),
        title: 'Assignment ' + (active ? 'Activated' : 'Deactivated'),
        message: 'Your subject assignment status was marked ' + (active ? 'Active' : 'Inactive') + '.',
        category: 'SYSTEM',
        reference_id: assignmentId
      });
    }
    AuditNotificationService.log(auth.user, active ? 'ASSIGNMENT_ACTIVATED' : 'ASSIGNMENT_DEACTIVATED', 'Teacher_Assignments', assignmentId, 'Updated assignment status', null, ipHash);
    return { assignment_id: assignmentId, is_active: active };
  },

  deleteAssignment: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const assignmentId = String((payload && payload.assignment_id) || '').trim();
    if (!assignmentId) throw new Error('VALIDATION: Assignment ID is required.');

    const allAssignments = SheetRepository.readAll('Teacher_Assignments');
    const existing = allAssignments.find(function (a) {
      return String(a.assignment_id) === assignmentId;
    });
    if (!existing) throw new Error('NOT_FOUND: Teacher assignment not found.');

    const assignCollegeId = String(existing.college_id || '');
    Security.enforceCollegeScope(auth.user, assignCollegeId);

    const teacherId = String(existing.teacher_id || '');
    const subjectId = String(existing.subject_id || '');
    const classId = String(existing.class_id || '');
    const sectionName = String(existing.section_name || '');

    const allSubs = SheetRepository.readAll('Teacher_Submissions');
    const allEntries = SheetRepository.readAll('Result_Entries');

    const hasSiblings = allAssignments.some(function (a) {
      return String(a.assignment_id) !== assignmentId &&
        String(a.college_id || '') === assignCollegeId &&
        String(a.teacher_id || '') === teacherId &&
        String(a.class_id || '') === classId &&
        String(a.subject_id || '') === subjectId;
    });

    const relevantSubs = allSubs.filter(function (s) {
      if (String(s.college_id || '') !== assignCollegeId) return false;
      const sAsnId = String(s.assignment_id || '').trim();
      if (sAsnId === assignmentId) return true;
      if (!hasSiblings && !sAsnId) {
        return String(s.teacher_id || '') === teacherId &&
          String(s.class_id || '') === classId &&
          String(s.subject_id || '') === subjectId;
      }
      return false;
    });

    const emptyDraftSubIds = {};
    for (var i = 0; i < relevantSubs.length; i++) {
      var sub = relevantSubs[i];
      var subId = String(sub.submission_id || '');
      var statusUpper = String(sub.status || '').toUpperCase();
      var entryCount = allEntries.filter(function (r) {
        return String(r.submission_id || '') === subId && String(r.college_id || '') === assignCollegeId;
      }).length;
      if (entryCount > 0) {
        throw new Error('CONFLICT: This assignment has ' + entryCount + ' saved student mark(s) on record. Deletion is blocked to protect results — use Deactivate instead.');
      }
      if (statusUpper && statusUpper !== 'DRAFT' && statusUpper !== 'NOT_STARTED') {
        throw new Error('CONFLICT: This assignment has a ' + statusUpper.toLowerCase() + ' marks submission on record and cannot be permanently deleted. Use Deactivate instead to protect results and DMCs.');
      }
      if (subId) emptyDraftSubIds[subId] = true;
    }

    const emptyIdsList = Object.keys(emptyDraftSubIds);
    if (emptyIdsList.length > 0 && SheetRepository.replaceWhere) {
      SheetRepository.replaceWhere('Teacher_Submissions', function (s) {
        return Boolean(emptyDraftSubIds[String(s.submission_id || '')]) && String(s.college_id || '') === assignCollegeId;
      }, []);
    }

    if (SheetRepository.replaceWhere) {
      SheetRepository.replaceWhere('Teacher_Assignments', function (a) {
        return String(a.assignment_id) === assignmentId && String(a.college_id || '') === assignCollegeId;
      }, []);
    } else if (SheetRepository.deleteRowByKey) {
      SheetRepository.deleteRowByKey('Teacher_Assignments', 'assignment_id', assignmentId);
    } else {
      throw new Error('UNSUPPORTED: Please deploy GAS_BACKEND/ControllerService.gs for permanent assignment deletion.');
    }

    const tRow = SheetRepository.readAll('Teachers').find(function (t) { return String(t.teacher_id) === teacherId; });
    const uRow = tRow ? SheetRepository.readAll('Users').find(function (u) { return String(u.user_id) === String(tRow.user_id); }) : null;
    const subRow = SheetRepository.readAll('Subjects').find(function (s) { return String(s.subject_id) === subjectId; });
    const clsRow = SheetRepository.readAll('Classes').find(function (c) { return String(c.class_id) === classId; });

    const teacherName = uRow ? String(uRow.full_name || uRow.username || teacherId) : teacherId;
    const subjectName = subRow ? String(subRow.subject_name || subjectId) : subjectId;
    const className = clsRow ? String(clsRow.class_name || classId) : classId;

    if (tRow && tRow.user_id) {
      AuditNotificationService.writeNotification({
        recipient_user_id: String(tRow.user_id),
        college_id: assignCollegeId,
        title: 'Assignment Removed: ' + subjectName,
        message: 'Your assignment for ' + subjectName + ' (' + className + (sectionName ? ', Sec ' + sectionName : '') + ') was removed by the College Controller.',
        category: 'SYSTEM',
        reference_id: assignmentId
      });
    }

    AuditNotificationService.log(
      auth.user,
      'ASSIGNMENT_DELETED',
      'Teacher_Assignments',
      assignmentId,
      'Permanently deleted assignment ' + subjectName + ' (' + className + (sectionName ? ' · Sec ' + sectionName : '') + ') from ' + teacherName + '.',
      { college_id: assignCollegeId },
      ipHash
    );

    return {
      assignment_id: assignmentId,
      teacher_id: teacherId,
      teacher_name: teacherName,
      subject_name: subjectName,
      class_name: className,
      section_name: sectionName,
      removed_empty_drafts: emptyIdsList.length
    };
  },

  listStudents: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const classId = payload && payload.class_id ? String(payload.class_id).trim() : '';
    const search = payload && payload.search ? String(payload.search).trim().toLowerCase() : '';
    const includeInactive = payload && payload.include_inactive === true;

    const classes = SheetRepository.readAll('Classes');
    const classMap = {};
    classes.forEach(function (c) { classMap[String(c.class_id)] = c; });

    return SheetRepository.readAll('Students')
      .filter(function (s) {
        if (String(s.college_id) !== String(collegeId)) return false;
        if (!includeInactive && !ControllerService.isTrue_(s.is_active)) return false;
        if (classId && String(s.class_id) !== classId) return false;
        if (search) {
          const blob = [s.roll_no, s.student_name, s.father_name, s.registration_no].join(' ').toLowerCase();
          if (blob.indexOf(search) === -1) return false;
        }
        return true;
      })
      .map(function (s) {
        const cls = classMap[String(s.class_id)] || {};
        var subs = [];
        try { subs = JSON.parse(String(s.enrolled_subject_ids || '[]')); } catch (_e) { subs = []; }
        return {
          student_id: String(s.student_id),
          college_id: String(s.college_id),
          roll_no: String(s.roll_no),
          registration_no: String(s.registration_no || ''),
          student_name: String(s.student_name),
          father_name: String(s.father_name || ''),
          class_id: String(s.class_id),
          class_code: String(cls.class_code || ''),
          class_name: String(cls.class_name || s.class_id),
          year_level: Number(cls.year_level || 1) === 2 ? 2 : 1,
          section_name: String(s.section_name || ''),
          enrolled_subject_ids: Array.isArray(subs) ? subs : [],
          admission_year: String(s.admission_year || ''),
          is_active: ControllerService.isTrue_(s.is_active),
          import_batch_id: s.import_batch_id || null,
          created_at: String(s.created_at),
          updated_at: String(s.updated_at)
        };
      });
  },

  createStudent: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const rollNo = String(payload.roll_no || '').trim();
    const studentName = String(payload.student_name || '').trim();
    const classId = String(payload.class_id || '').trim();
    if (!rollNo || !studentName || !classId) {
      throw new Error('VALIDATION: Roll number, student name, and class are required.');
    }
    const existing = SheetRepository.readAll('Students').find(function (s) {
      return String(s.college_id) === String(collegeId) &&
        String(s.class_id) === classId &&
        String(s.roll_no).toLowerCase() === rollNo.toLowerCase() &&
        ControllerService.isTrue_(s.is_active);
    });
    if (existing) throw new Error('VALIDATION: Roll number already exists in this class.');

    const now = new Date().toISOString();
    const studentId = 'STD-' + Utilities.getUuid().slice(0, 10);
    const rec = {
      student_id: studentId,
      college_id: collegeId,
      roll_no: rollNo,
      registration_no: String(payload.registration_no || '').trim(),
      student_name: studentName,
      father_name: String(payload.father_name || '').trim(),
      class_id: classId,
      section_name: String(payload.section_name || '').trim(),
      enrolled_subject_ids: JSON.stringify(Array.isArray(payload.enrolled_subject_ids) ? payload.enrolled_subject_ids : []),
      admission_year: String(payload.admission_year || new Date().getFullYear()).trim(),
      is_active: 'TRUE',
      import_batch_id: '',
      created_at: now,
      updated_at: now
    };
    SheetRepository.appendRow('Students', rec);
    AuditNotificationService.log(auth.user, 'STUDENT_CREATED', 'Students', studentId, 'Added student ' + studentName, rec, ipHash);
    return rec;
  },

  updateStudent: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const studentId = String(payload.student_id || '').trim();
    const existing = SheetRepository.readAll('Students').find(function (s) { return String(s.student_id) === studentId; });
    if (!existing) throw new Error('NOT_FOUND: Student record not found.');
    Security.enforceCollegeScope(auth.user, existing.college_id);
    const now = new Date().toISOString();
    const updates = {
      roll_no: String(payload.roll_no !== undefined ? payload.roll_no : existing.roll_no).trim(),
      registration_no: String(payload.registration_no !== undefined ? payload.registration_no : (existing.registration_no || '')).trim(),
      student_name: String(payload.student_name !== undefined ? payload.student_name : existing.student_name).trim(),
      father_name: String(payload.father_name !== undefined ? payload.father_name : (existing.father_name || '')).trim(),
      class_id: String(payload.class_id !== undefined ? payload.class_id : existing.class_id).trim(),
      section_name: String(payload.section_name !== undefined ? payload.section_name : (existing.section_name || '')).trim(),
      enrolled_subject_ids: Array.isArray(payload.enrolled_subject_ids)
        ? JSON.stringify(payload.enrolled_subject_ids)
        : String(existing.enrolled_subject_ids || '[]'),
      admission_year: String(payload.admission_year !== undefined ? payload.admission_year : (existing.admission_year || '')).trim(),
      updated_at: now
    };
    SheetRepository.updateRowByKey('Students', 'student_id', studentId, updates);
    AuditNotificationService.log(auth.user, 'STUDENT_UPDATED', 'Students', studentId, 'Updated student ' + updates.student_name, updates, ipHash);
    return Object.assign({}, existing, updates);
  },

  setStudentStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const studentId = String(payload.student_id || '').trim();
    const existing = SheetRepository.readAll('Students').find(function (s) { return String(s.student_id) === studentId; });
    if (!existing) throw new Error('NOT_FOUND: Student not found.');
    Security.enforceCollegeScope(auth.user, existing.college_id);
    const active = Boolean(payload.is_active);
    SheetRepository.updateRowByKey('Students', 'student_id', studentId, {
      is_active: active ? 'TRUE' : 'FALSE',
      updated_at: new Date().toISOString()
    });
    AuditNotificationService.log(auth.user, active ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED', 'Students', studentId, 'Updated student status', null, ipHash);
    return { student_id: studentId, is_active: active };
  },

  importStudents: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    const fileName = String(payload.file_name || 'student_import.xlsx').trim();
    const duplicateMode = String(payload.duplicate_mode || 'SKIP').toUpperCase();
    if (rows.length === 0) throw new Error('VALIDATION: Upload must contain at least one student row.');

    const existingStudents = SheetRepository.readAll('Students').filter(function (s) {
      return String(s.college_id) === String(collegeId);
    });
    const batchId = 'IMP-' + Utilities.getUuid().slice(0, 10);
    const now = new Date().toISOString();
    var inserted = 0;
    var updated = 0;
    var failed = 0;
    var errors = [];
    var seen = {};
    var updatesByStudentId = {};
    var newStudents = [];

    rows.forEach(function (r, idx) {
      const rollNo = String(r.roll_no || '').trim();
      const studentName = String(r.student_name || '').trim();
      const classId = String(r.class_id || '').trim();
      if (!rollNo || !studentName || !classId) {
        failed += 1;
        errors.push({ row_index: idx + 1, roll_no: rollNo, reason: 'Missing required fields' });
        return;
      }
      const key = classId + '::' + rollNo.toLowerCase();
      if (seen[key]) {
        failed += 1;
        errors.push({ row_index: idx + 1, roll_no: rollNo, reason: 'Duplicate in file' });
        return;
      }
      seen[key] = true;
      const match = existingStudents.find(function (s) {
        return String(s.class_id) === classId && String(s.roll_no).toLowerCase() === rollNo.toLowerCase();
      });
      if (match) {
        if (duplicateMode === 'UPDATE') {
          updatesByStudentId[String(match.student_id)] = {
            registration_no: String(r.registration_no || '').trim(),
            student_name: studentName,
            father_name: String(r.father_name || '').trim(),
            section_name: String(r.section_name || '').trim(),
            enrolled_subject_ids: JSON.stringify(Array.isArray(r.enrolled_subject_ids) ? r.enrolled_subject_ids : []),
            is_active: 'TRUE',
            import_batch_id: batchId,
            updated_at: now
          };
          updated += 1;
        } else {
          failed += 1;
          errors.push({ row_index: idx + 1, roll_no: rollNo, reason: 'Duplicate roll_no already exists' });
        }
        return;
      }
      newStudents.push({
        student_id: 'STD-' + Utilities.getUuid().slice(0, 10),
        college_id: collegeId,
        roll_no: rollNo,
        registration_no: String(r.registration_no || '').trim(),
        student_name: studentName,
        father_name: String(r.father_name || '').trim(),
        class_id: classId,
        section_name: String(r.section_name || '').trim(),
        enrolled_subject_ids: JSON.stringify(Array.isArray(r.enrolled_subject_ids) ? r.enrolled_subject_ids : []),
        admission_year: String(r.admission_year || new Date().getFullYear()).trim(),
        is_active: 'TRUE',
        import_batch_id: batchId,
        created_at: now,
        updated_at: now
      });
      inserted += 1;
    });

    SheetRepository.batchUpsertByKey('Students', 'student_id', updatesByStudentId, newStudents);

    const log = {
      import_batch_id: batchId,
      college_id: collegeId,
      uploaded_by: auth.user.user_id,
      file_name: fileName,
      drive_file_id: '',
      total_rows: rows.length,
      inserted_rows: inserted,
      updated_rows: updated,
      failed_rows: failed,
      error_report_json: JSON.stringify(errors.slice(0, 100)),
      created_at: now
    };
    SheetRepository.appendRow('Import_Logs', log);
    AuditNotificationService.log(auth.user, 'STUDENTS_IMPORTED', 'Import_Logs', batchId, 'Imported ' + fileName, log, ipHash);
    return log;
  },

  listImports: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    return SheetRepository.readAll('Import_Logs')
      .filter(function (l) { return String(l.college_id) === String(collegeId); })
      .reverse()
      .slice(0, 25);
  },

  getMonitoring: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const exams = SheetRepository.readAll('Examinations');
    const reqExamId = payload && payload.exam_id ? String(payload.exam_id) : '';
    const exam = reqExamId
      ? exams.find(function (e) { return String(e.exam_id) === reqExamId; })
      : exams.slice().reverse().find(function (e) { return String(e.status) === 'ACTIVE'; }) ||
        exams.slice().reverse().find(function (e) { return String(e.status) !== 'DRAFT'; });
    if (!exam) return { exam: null, rows: [] };

    const assignments = this.listAssignments(token, { college_id: collegeId }).filter(function (a) { return a.is_active; });
    const submissions = SheetRepository.readAll('Teacher_Submissions').filter(function (s) {
      return String(s.exam_id) === String(exam.exam_id) && String(s.college_id) === String(collegeId);
    });

    const rows = assignments.map(function (a) {
      const sub = submissions.find(function (s) {
        return String(s.assignment_id) === a.assignment_id;
      }) || submissions.find(function (s) {
        return !String(s.assignment_id || '').trim() &&
          String(s.teacher_id) === a.teacher_id &&
          String(s.class_id) === a.class_id &&
          String(s.subject_id) === a.subject_id;
      });
      return {
        assignment_id: a.assignment_id,
        submission_id: sub ? String(sub.submission_id) : null,
        exam_id: String(exam.exam_id),
        teacher_id: a.teacher_id,
        teacher_name: a.teacher_name,
        teacher_username: a.teacher_username,
        class_id: a.class_id,
        class_name: a.class_name,
        year_level: a.year_level,
        subject_id: a.subject_id,
        subject_code: a.subject_code,
        subject_name: a.subject_name,
        academic_session: a.academic_session,
        section_name: a.section_name,
        status: sub ? String(sub.status) : 'NOT_STARTED',
        workflow_status: AuditNotificationService.mapTeacherWorkflowStatus_(sub ? (sub.workflow_status || sub.status) : 'DRAFT'),
        total_students: sub ? Number(sub.total_students || 0) : 0,
        appeared_count: sub ? Number(sub.appeared_count || 0) : 0,
        absent_count: sub ? Number(sub.absent_count || 0) : 0,
        passed_count: sub ? Number(sub.passed_count || 0) : 0,
        failed_count: sub ? Number(sub.failed_count || 0) : 0,
        pass_percentage: sub ? Number(sub.pass_percentage || 0) : 0,
        submitted_at: sub ? (sub.submitted_at || null) : null,
        reviewed_by: sub ? (sub.reviewed_by || null) : null,
        reviewed_at: sub ? (sub.reviewed_at || null) : null,
        controller_remarks: sub ? String(sub.controller_remarks || '') : '',
        version_no: sub ? Number(sub.version_no || 1) : 0,
        updated_at: sub ? (sub.updated_at || null) : null
      };
    });

    return {
      exam: {
        exam_id: String(exam.exam_id),
        exam_code: String(exam.exam_code),
        exam_title: String(exam.exam_title),
        status: String(exam.status)
      },
      rows: rows
    };
  },

  getSubmissionEntries: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const submissionId = String(payload.submission_id || '').trim();
    const sub = SheetRepository.readAll('Teacher_Submissions').find(function (s) {
      return String(s.submission_id) === submissionId;
    });
    if (!sub) throw new Error('NOT_FOUND: Teacher submission not found.');
    Security.enforceCollegeScope(auth.user, sub.college_id);

    const students = SheetRepository.readAll('Students');
    const studentMap = {};
    students.forEach(function (st) { studentMap[String(st.student_id)] = st; });

    const allEntries = SheetRepository.readAll('Result_Entries');
    const scopedEntries = allEntries.filter(function (e) {
      return String(e.submission_id || '').trim() === submissionId;
    });
    const hasSiblings = SheetRepository.readAll('Teacher_Submissions').some(function (s) {
      return String(s.submission_id) !== submissionId &&
        String(s.exam_id) === String(sub.exam_id) &&
        String(s.college_id) === String(sub.college_id) &&
        String(s.class_id) === String(sub.class_id) &&
        String(s.subject_id) === String(sub.subject_id) &&
        String(s.teacher_id) === String(sub.teacher_id);
    });
    const entries = (scopedEntries.length > 0 || hasSiblings)
      ? scopedEntries
      : allEntries.filter(function (e) {
          return String(e.exam_id) === String(sub.exam_id) &&
            String(e.college_id) === String(sub.college_id) &&
            String(e.class_id) === String(sub.class_id) &&
            String(e.subject_id) === String(sub.subject_id) &&
            String(e.teacher_id) === String(sub.teacher_id) &&
            !String(e.submission_id || '').trim();
        });

    return entries
      .map(function (e) {
        const st = studentMap[String(e.student_id)] || {};
        return {
          result_id: String(e.result_id),
          student_id: String(e.student_id),
          roll_no: String(st.roll_no || ''),
          student_name: String(st.student_name || e.student_id),
          father_name: String(st.father_name || ''),
          marks_obtained: e.marks_obtained === '' || e.marks_obtained === null ? null : Number(e.marks_obtained),
          max_marks: Number(e.max_marks || 100),
          pass_marks: Number(e.pass_marks || 33),
          is_absent: ControllerService.isTrue_(e.is_absent),
          computed_status: String(e.computed_status || 'PASS'),
          teacher_remark: String(e.teacher_remark || ''),
          updated_at: String(e.updated_at)
        };
      });
  },

  reviewTeacherSubmission: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const submissionId = String(payload.submission_id || '').trim();
    const rawDecision = String(payload.decision || '').trim().toUpperCase();
    const remarks = String(payload.remarks || '').trim();
    let decision = '';
    if (rawDecision === 'APPROVED' || rawDecision === 'CONTROLLER_APPROVED') decision = 'APPROVED';
    else if (rawDecision === 'RETURNED' || rawDecision === 'CONTROLLER_RETURNED') decision = 'RETURNED';
    else if (rawDecision === 'REOPEN') decision = 'REOPEN';
    else throw new Error('VALIDATION: Invalid decision.');

    if (decision === 'RETURNED' && remarks.length < 3) {
      throw new Error('VALIDATION: Remarks are required when returning results.');
    }

    const sub = SheetRepository.readAll('Teacher_Submissions').find(function (s) {
      return String(s.submission_id) === submissionId;
    });
    if (!sub) throw new Error('NOT_FOUND: Teacher submission not found.');
    const collegeId = Security.enforceCollegeScope(auth.user, sub.college_id);

    if (decision === 'REOPEN') {
      const latestColSub = SheetRepository.readAll('College_Submissions')
        .filter(function (cs) { return String(cs.exam_id) === String(sub.exam_id) && String(cs.college_id) === String(collegeId); })
        .pop();
      if (latestColSub && String(latestColSub.status) === 'APPROVED' && auth.user.role === 'COLLEGE_CONTROLLER') {
        throw new Error('FORBIDDEN: Cannot reopen teacher marks after District has approved the college submission.');
      }
    }

    const nextStatus = decision === 'REOPEN' ? 'DRAFT' : decision;
    const nextWf = AuditNotificationService.mapTeacherWorkflowStatus_(nextStatus);
    const now = new Date().toISOString();

    SheetRepository.updateRowByKey('Teacher_Submissions', 'submission_id', submissionId, {
      status: nextStatus,
      workflow_status: nextWf,
      reviewed_by: auth.user.user_id,
      reviewed_at: now,
      controller_remarks: remarks,
      updated_at: now
    });

    const approvedSubsForClassSub = SheetRepository.readAll('Teacher_Submissions').filter(function (ts) {
      return String(ts.exam_id) === String(sub.exam_id) &&
        String(ts.college_id) === String(collegeId) &&
        String(ts.class_id) === String(sub.class_id) &&
        String(ts.subject_id) === String(sub.subject_id) &&
        String(ts.status) === 'APPROVED';
    });

    if (approvedSubsForClassSub.length > 0) {
      const approvedSubIdMap = {};
      approvedSubsForClassSub.forEach(function (s) { approvedSubIdMap[String(s.submission_id)] = true; });
      const aggEntries = SheetRepository.readAll('Result_Entries').filter(function (re) {
        return Boolean(approvedSubIdMap[String(re.submission_id || '').trim()]);
      });
      let totalReg = 0;
      let appeared = 0;
      let absent = 0;
      let passed = 0;
      let failed = 0;
      if (aggEntries.length > 0) {
        totalReg = aggEntries.length;
        aggEntries.forEach(function (re) {
          if (ControllerService.isTrue_(re.is_absent)) absent += 1;
          else {
            appeared += 1;
            if (String(re.computed_status) === 'PASS') passed += 1;
            else if (String(re.computed_status) === 'FAIL') failed += 1;
          }
        });
      } else {
        approvedSubsForClassSub.forEach(function (s) {
          totalReg += Number(s.total_students || 0);
          appeared += Number(s.appeared_count || 0);
          absent += Number(s.absent_count || 0);
          passed += Number(s.passed_count || 0);
          failed += Number(s.failed_count || 0);
        });
      }
      const passPct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
      const leadTeacherId = String(approvedSubsForClassSub[0].teacher_id || sub.teacher_id);
      SheetRepository.appendRow('Subject_Summary', {
        subject_summary_id: 'SBS-' + Utilities.getUuid().slice(0, 10),
        exam_id: sub.exam_id,
        college_id: collegeId,
        class_id: sub.class_id,
        subject_id: sub.subject_id,
        teacher_id: leadTeacherId,
        total_registered: totalReg,
        appeared: appeared,
        absent: absent,
        passed: passed,
        failed: failed,
        pass_percentage: passPct,
        approval_status: 'APPROVED',
        computed_at: now
      });
    } else {
      SheetRepository.readAll('Subject_Summary').forEach(function (ss) {
        if (
          String(ss.exam_id) === String(sub.exam_id) &&
          String(ss.college_id) === String(collegeId) &&
          String(ss.class_id) === String(sub.class_id) &&
          String(ss.subject_id) === String(sub.subject_id)
        ) {
          SheetRepository.updateRowByKey('Subject_Summary', 'subject_summary_id', ss.subject_summary_id, {
            approval_status: nextStatus
          });
        }
      });
    }

    const actionCode = decision === 'APPROVED'
      ? 'TEACHER_RESULT_APPROVED'
      : (decision === 'RETURNED' ? 'TEACHER_RESULT_RETURNED' : 'TEACHER_RESULT_REOPENED');

    AuditNotificationService.log(
      auth.user,
      actionCode,
      'Teacher_Submissions',
      submissionId,
      'Controller marked teacher submission ' + submissionId + ' as ' + nextWf,
      { remarks: remarks, workflow_status: nextWf, college_id: collegeId, exam_id: String(sub.exam_id) },
      ipHash
    );
    return Object.assign({}, sub, { status: nextStatus, workflow_status: nextWf, controller_remarks: remarks, reviewed_at: now });
  },

  computeUniqueStudents_: function (examId, collegeId, fallbackSubjectRows) {
    const classes = SheetRepository.readAll('Classes');
    const classYearMap = {};
    classes.forEach(function (c) { classYearMap[String(c.class_id)] = Number(c.year_level) === 2 ? 2 : 1; });

    const examClasses = SheetRepository.readAll('Exam_Classes').filter(function (ec) {
      return String(ec.exam_id) === String(examId) && ControllerService.isTrue_(ec.is_enabled);
    });
    const examSubjects = SheetRepository.readAll('Exam_Subjects').filter(function (es) {
      return String(es.exam_id) === String(examId) && ControllerService.isTrue_(es.is_enabled);
    });

    const enabledClassMap = {};
    if (examClasses.length > 0) {
      examClasses.forEach(function (ec) { enabledClassMap[String(ec.class_id)] = true; });
    } else if (examSubjects.length > 0) {
      examSubjects.forEach(function (es) { enabledClassMap[String(es.class_id)] = true; });
    } else {
      (fallbackSubjectRows || []).forEach(function (fb) { enabledClassMap[String(fb.class_id)] = true; });
    }
    const hasEnabledClasses = Object.keys(enabledClassMap).length > 0;

    const activeStudents = SheetRepository.readAll('Students').filter(function (st) {
      return String(st.college_id) === String(collegeId) && ControllerService.isTrue_(st.is_active);
    });

    const uniqueByClass = {};
    const uniqueY1 = {};
    const uniqueY2 = {};
    const uniqueOverall = {};

    activeStudents.forEach(function (st) {
      const cid = String(st.class_id);
      if (hasEnabledClasses && !enabledClassMap[cid]) return;
      const sid = String(st.student_id);
      if (!uniqueByClass[cid]) uniqueByClass[cid] = {};
      uniqueByClass[cid][sid] = true;
      uniqueOverall[sid] = true;
      if ((classYearMap[cid] || 1) === 2) uniqueY2[sid] = true;
      else uniqueY1[sid] = true;
    });

    const fallbackMaxByClass = {};
    (fallbackSubjectRows || []).forEach(function (fb) {
      const cid = String(fb.class_id);
      const val = Number(fb.total_registered || 0);
      if (!fallbackMaxByClass[cid] || val > fallbackMaxByClass[cid]) fallbackMaxByClass[cid] = val;
    });

    let y1 = Object.keys(uniqueY1).length;
    let y2 = Object.keys(uniqueY2).length;
    let extraOverall = 0;
    Object.keys(fallbackMaxByClass).forEach(function (cid) {
      if (!uniqueByClass[cid]) {
        extraOverall += fallbackMaxByClass[cid];
        if ((classYearMap[cid] || 1) === 2) y2 += fallbackMaxByClass[cid];
        else y1 += fallbackMaxByClass[cid];
      }
    });

    const overall = Object.keys(uniqueOverall).length > 0 ? Object.keys(uniqueOverall).length + extraOverall : y1 + y2;
    return { year1: y1, year2: y2, overall: overall };
  },

  buildConsolidationReport_: function (exam, college, collegeId) {
    const examId = String(exam.exam_id);
    const classes = SheetRepository.readAll('Classes');
    const subjects = SheetRepository.readAll('Subjects');
    const teachers = SheetRepository.readAll('Teachers');
    const users = SheetRepository.readAll('Users');
    const assignments = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return String(a.college_id) === String(collegeId) && ControllerService.isTrue_(a.is_active);
    });
    const teacherSubs = SheetRepository.readAll('Teacher_Submissions').filter(function (ts) {
      return String(ts.exam_id) === examId && String(ts.college_id) === String(collegeId);
    });
    const examClasses = SheetRepository.readAll('Exam_Classes').filter(function (ec) {
      return String(ec.exam_id) === examId && ControllerService.isTrue_(ec.is_enabled);
    });
    const examSubjects = SheetRepository.readAll('Exam_Subjects').filter(function (es) {
      return String(es.exam_id) === examId && ControllerService.isTrue_(es.is_enabled);
    });

    const approvedRaw = SheetRepository.readAll('Subject_Summary').filter(function (ss) {
      return String(ss.exam_id) === examId &&
        String(ss.college_id) === String(collegeId) &&
        String(ss.approval_status) === 'APPROVED';
    });

    // Deduplicate latest Subject_Summary per class+subject and filter strictly to eligible & approved
    const latestByClassSub = {};
    approvedRaw.forEach(function (r) {
      latestByClassSub[String(r.class_id) + '::' + String(r.subject_id)] = r;
    });

    const eligibleRows = Object.keys(latestByClassSub).map(function (k) { return latestByClassSub[k]; }).filter(function (r) {
      if (teacherSubs.length > 0) {
        const tsMatch = teacherSubs.find(function (ts) {
          return String(ts.class_id) === String(r.class_id) &&
            String(ts.subject_id) === String(r.subject_id) &&
            String(ts.teacher_id) === String(r.teacher_id) &&
            String(ts.status) === 'APPROVED';
        });
        if (!tsMatch) return false;
        const asnMatch = assignments.find(function (a) {
          return String(a.class_id) === String(r.class_id) && String(a.subject_id) === String(r.subject_id) && String(a.teacher_id) === String(r.teacher_id);
        });
        if (!asnMatch) return false;
      }
      if (examClasses.length > 0 && !examClasses.some(function (ec) { return String(ec.class_id) === String(r.class_id); })) return false;
      if (examSubjects.length > 0 && !examSubjects.some(function (es) { return String(es.class_id) === String(r.class_id) && String(es.subject_id) === String(r.subject_id); })) return false;
      return true;
    });

    const mapped = eligibleRows.map(function (r) {
      const cls = classes.find(function (c) { return String(c.class_id) === String(r.class_id); }) || {};
      const sub = subjects.find(function (s) { return String(s.subject_id) === String(r.subject_id); }) || {};
      const t = teachers.find(function (tr) { return String(tr.teacher_id) === String(r.teacher_id); }) || {};
      const u = users.find(function (ur) { return String(ur.user_id) === String(t.user_id); }) || {};
      const ts = teacherSubs.find(function (x) {
        return String(x.class_id) === String(r.class_id) && String(x.subject_id) === String(r.subject_id) && String(x.teacher_id) === String(r.teacher_id);
      });
      return {
        subject_summary_id: String(r.subject_summary_id),
        teacher_submission_id: ts ? String(ts.submission_id) : null,
        class_id: String(r.class_id),
        class_code: String(cls.class_code || ''),
        class_name: String(cls.class_name || r.class_id),
        year_level: Number(cls.year_level || 1) === 2 ? 2 : 1,
        subject_id: String(r.subject_id),
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || r.subject_id),
        teacher_id: String(r.teacher_id),
        teacher_name: String(u.full_name || r.teacher_id),
        total_registered: Number(r.total_registered || 0),
        appeared: Number(r.appeared || 0),
        absent: Number(r.absent || 0),
        passed: Number(r.passed || 0),
        failed: Number(r.failed || 0),
        pass_percentage: Number(r.pass_percentage || 0),
        approval_status: String(r.approval_status),
        teacher_submission_status: AuditNotificationService.mapTeacherWorkflowStatus_(ts ? (ts.workflow_status || ts.status) : 'APPROVED'),
        computed_at: String(r.computed_at)
      };
    });

    const subjectStatuses = assignments.map(function (a) {
      const cls = classes.find(function (c) { return String(c.class_id) === String(a.class_id); }) || {};
      const sub = subjects.find(function (s) { return String(s.subject_id) === String(a.subject_id); }) || {};
      const t = teachers.find(function (tr) { return String(tr.teacher_id) === String(a.teacher_id); }) || {};
      const u = users.find(function (ur) { return String(ur.user_id) === String(t.user_id); }) || {};
      const ts = teacherSubs.find(function (x) {
        return String(x.assignment_id) === String(a.assignment_id);
      }) || teacherSubs.find(function (x) {
        return !String(x.assignment_id || '').trim() &&
          String(x.teacher_id) === String(a.teacher_id) &&
          String(x.class_id) === String(a.class_id) &&
          String(x.subject_id) === String(a.subject_id);
      });
      const status = ts ? String(ts.status) : 'NOT_STARTED';
      const wfStatus = AuditNotificationService.mapTeacherWorkflowStatus_(ts ? (ts.workflow_status || ts.status) : 'DRAFT');
      const included = mapped.some(function (m) {
        return m.teacher_id === String(a.teacher_id) && m.class_id === String(a.class_id) && m.subject_id === String(a.subject_id);
      });
      return {
        assignment_id: String(a.assignment_id),
        teacher_submission_id: ts ? String(ts.submission_id) : null,
        class_id: String(a.class_id),
        class_code: String(cls.class_code || ''),
        class_name: String(cls.class_name || a.class_id),
        year_level: Number(cls.year_level || 1) === 2 ? 2 : 1,
        subject_id: String(a.subject_id),
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || a.subject_id),
        teacher_id: String(a.teacher_id),
        teacher_name: String(u.full_name || a.teacher_id),
        total_registered: ts ? Number(ts.total_students || 0) : 0,
        appeared: ts ? Number(ts.appeared_count || 0) : 0,
        absent: ts ? Number(ts.absent_count || 0) : 0,
        passed: ts ? Number(ts.passed_count || 0) : 0,
        failed: ts ? Number(ts.failed_count || 0) : 0,
        pass_percentage: ts ? Number(ts.pass_percentage || 0) : 0,
        status: status,
        workflow_status: wfStatus,
        included_in_consolidation: included,
        exclusion_reason: included ? null : ('Current status: ' + wfStatus),
        controller_remarks: ts ? String(ts.controller_remarks || '') : '',
        updated_at: ts && ts.updated_at ? String(ts.updated_at) : null
      };
    });

    const uniqueCounts = this.computeUniqueStudents_(examId, collegeId, mapped);
    const firstYear = mapped.filter(function (m) { return m.year_level === 1; });
    const secondYear = mapped.filter(function (m) { return m.year_level === 2; });
    const buildYear = function (yr, list) {
      const appeared = list.reduce(function (a, r) { return a + r.appeared; }, 0);
      const passed = list.reduce(function (a, r) { return a + r.passed; }, 0);
      const uniqueReg = yr === 1 ? uniqueCounts.year1 : uniqueCounts.year2;
      return {
        year_level: yr,
        label: yr === 1 ? 'First Year (HSSC-I)' : 'Second Year (HSSC-II)',
        approved_subjects_count: list.length,
        total_candidates: uniqueReg,
        unique_registered_students: uniqueReg,
        total_appeared: appeared,
        total_absent: list.reduce(function (a, r) { return a + r.absent; }, 0),
        total_passed: passed,
        total_failed: list.reduce(function (a, r) { return a + r.failed; }, 0),
        pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0
      };
    };

    const subsHistory = SheetRepository.readAll('College_Submissions')
      .filter(function (s) { return String(s.exam_id) === examId && String(s.college_id) === String(collegeId); })
      .reverse()
      .map(function (s) {
        return Object.assign({}, s, {
          workflow_status: AuditNotificationService.mapCollegeWorkflowStatus_(s.workflow_status || s.status),
          district_remarks: String(s.district_remarks || ''),
          reviewed_by: s.reviewed_by || null,
          reviewed_at: s.reviewed_at || null,
          version_no: Number(s.version_no || 1)
        });
      });

    const reviews = SheetRepository.readAll('District_Reviews')
      .filter(function (r) { return String(r.exam_id) === examId && String(r.college_id) === String(collegeId); })
      .reverse()
      .map(function (r) {
        return Object.assign({}, r, {
          workflow_status: AuditNotificationService.mapCollegeWorkflowStatus_(r.workflow_status || r.decision)
        });
      });

    const pendingCount = teacherSubs.filter(function (ts) {
      return ['SUBMITTED', 'DRAFT', 'RETURNED'].indexOf(String(ts.status)) !== -1;
    }).length;
    const latest = subsHistory[0] || null;
    const appearedAll = mapped.reduce(function (a, r) { return a + r.appeared; }, 0);
    const passedAll = mapped.reduce(function (a, r) { return a + r.passed; }, 0);

    let canSubmit = mapped.length > 0 && pendingCount === 0;
    let blockingReason = null;
    if (latest && String(latest.status) === 'APPROVED') {
      canSubmit = false;
      blockingReason = 'Accepted by District Focal Person (preserved as final historical record).';
    } else if (latest && String(latest.status) === 'SUBMITTED') {
      canSubmit = false;
      blockingReason = 'Submission is already awaiting District review.';
    } else if (mapped.length === 0) {
      canSubmit = false;
      blockingReason = 'Approve at least one eligible subject result first.';
    } else if (pendingCount > 0) {
      canSubmit = false;
      blockingReason = pendingCount + ' teacher sheet(s) still require Controller approval.';
    }

    return {
      exam: {
        exam_id: examId,
        exam_code: String(exam.exam_code),
        exam_title: String(exam.exam_title),
        exam_type: String(exam.exam_type),
        academic_session: String(exam.academic_session),
        status: String(exam.status),
        submission_deadline: String(exam.submission_deadline || '')
      },
      college: {
        college_id: collegeId,
        college_code: String(college.college_code),
        college_name: String(college.college_name),
        tehsil: String(college.tehsil || 'Sargodha'),
        district: 'Sargodha',
        principal_name: String(college.principal_name || '')
      },
      first_year_subjects: firstYear,
      second_year_subjects: secondYear,
      subject_statuses: subjectStatuses,
      year_summaries: [buildYear(1, firstYear), buildYear(2, secondYear)],
      overall: {
        approved_subjects_count: mapped.length,
        total_assigned_subjects: assignments.length || mapped.length,
        pending_teacher_submissions: pendingCount,
        total_candidates: uniqueCounts.overall,
        unique_registered_students: uniqueCounts.overall,
        first_year_registered_students: uniqueCounts.year1,
        second_year_registered_students: uniqueCounts.year2,
        total_appeared: appearedAll,
        total_absent: mapped.reduce(function (a, r) { return a + r.absent; }, 0),
        total_passed: passedAll,
        total_failed: mapped.reduce(function (a, r) { return a + r.failed; }, 0),
        pass_percentage: appearedAll > 0 ? Number(((passedAll / appearedAll) * 100).toFixed(2)) : 0
      },
      workflow_status: latest ? latest.workflow_status : (canSubmit ? 'CONTROLLER_APPROVED' : 'NOT_SUBMITTED'),
      can_submit: canSubmit,
      blocking_reason: blockingReason,
      latest_submission: latest,
      submission_history: subsHistory,
      district_reviews: reviews,
      audit_trail: AuditNotificationService.buildWorkflowAuditTrail_({ collegeId: collegeId, examId: examId, limit: 80 })
    };
  },

  getConsolidation: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const college = SheetRepository.readAll('Colleges').find(function (c) { return String(c.college_id) === String(collegeId); });
    if (!college) throw new Error('NOT_FOUND: College not found.');

    const exams = SheetRepository.readAll('Examinations');
    const reqExamId = payload && payload.exam_id ? String(payload.exam_id) : '';
    const exam = reqExamId
      ? exams.find(function (e) { return String(e.exam_id) === reqExamId; })
      : exams.slice().reverse().find(function (e) { return String(e.status) === 'ACTIVE'; }) ||
        exams.slice().reverse().find(function (e) { return String(e.status) !== 'DRAFT'; });

    if (!exam) {
      return {
        exam: null,
        college: {
          college_id: collegeId,
          college_code: String(college.college_code),
          college_name: String(college.college_name),
          tehsil: String(college.tehsil || 'Sargodha'),
          district: 'Sargodha',
          principal_name: String(college.principal_name || '')
        },
        first_year_subjects: [],
        second_year_subjects: [],
        subject_statuses: [],
        year_summaries: [],
        overall: {
          approved_subjects_count: 0,
          total_assigned_subjects: 0,
          pending_teacher_submissions: 0,
          total_candidates: 0,
          unique_registered_students: 0,
          first_year_registered_students: 0,
          second_year_registered_students: 0,
          total_appeared: 0,
          total_absent: 0,
          total_passed: 0,
          total_failed: 0,
          pass_percentage: 0
        },
        workflow_status: 'NOT_SUBMITTED',
        can_submit: false,
        blocking_reason: 'No examination available yet.',
        latest_submission: null,
        submission_history: [],
        district_reviews: [],
        audit_trail: []
      };
    }

    return this.buildConsolidationReport_(exam, college, collegeId);
  },

  submitConsolidation: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const examId = String(payload.exam_id || '').trim();
    const reportDate = String(payload.report_date || new Date().toISOString().slice(0, 10)).trim();
    const note = String(payload.controller_note || '').trim();
    if (!examId) throw new Error('VALIDATION: Examination ID is required.');

    const exam = SheetRepository.readAll('Examinations').find(function (e) { return String(e.exam_id) === examId; });
    if (!exam) throw new Error('NOT_FOUND: Examination not found.');
    const college = SheetRepository.readAll('Colleges').find(function (c) { return String(c.college_id) === String(collegeId); });
    if (!college) throw new Error('NOT_FOUND: College not found.');

    const existing = SheetRepository.readAll('College_Submissions').filter(function (s) {
      return String(s.exam_id) === examId && String(s.college_id) === String(collegeId);
    });
    const latest = existing[existing.length - 1];
    if (latest && String(latest.status) === 'APPROVED') {
      throw new Error('FORBIDDEN: Accepted district submissions are preserved as final historical records.');
    }
    if (latest && String(latest.status) === 'SUBMITTED') {
      throw new Error('VALIDATION: A submission is already awaiting District review.');
    }

    const reportSnapshot = this.buildConsolidationReport_(exam, college, collegeId);
    if (reportSnapshot.overall.approved_subjects_count === 0) {
      throw new Error('VALIDATION: Approve at least one eligible subject result before submitting.');
    }

    const versionNo = existing.length + 1;
    const now = new Date().toISOString();
    const submissionId = 'CSUB-' + new Date().getFullYear() + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const rec = {
      college_submission_id: submissionId,
      exam_id: examId,
      college_id: collegeId,
      college_summary_id: 'CSM-' + Utilities.getUuid().slice(0, 10),
      report_date: reportDate,
      submitted_by: auth.user.user_id,
      submitted_at: now,
      status: 'SUBMITTED',
      workflow_status: 'DISTRICT_SUBMITTED',
      controller_note: note,
      district_remarks: '',
      reviewed_by: '',
      reviewed_at: '',
      snapshot_json: JSON.stringify({
        exam: reportSnapshot.exam,
        college: reportSnapshot.college,
        first_year_subjects: reportSnapshot.first_year_subjects,
        second_year_subjects: reportSnapshot.second_year_subjects,
        subject_statuses: reportSnapshot.subject_statuses,
        year_summaries: reportSnapshot.year_summaries,
        overall: reportSnapshot.overall
      }),
      report_drive_file_id: '',
      version_no: versionNo
    };
    SheetRepository.appendRow('College_Submissions', rec);
    AuditNotificationService.log(
      auth.user,
      versionNo > 1 ? 'COLLEGE_RESULT_RESUBMITTED' : 'COLLEGE_RESULT_SUBMITTED',
      'College_Submissions',
      submissionId,
      (versionNo > 1 ? 'Resubmitted' : 'Submitted') + ' college consolidation v' + versionNo,
      { remarks: note, workflow_status: 'DISTRICT_SUBMITTED', college_id: collegeId, exam_id: examId },
      ipHash
    );
    return rec;
  },

  promoteStudents: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const mode = String(p.mode || 'PROMOTE').toUpperCase() === 'ARCHIVE' ? 'ARCHIVE' : 'PROMOTE';
    const sourceClassId = String(p.source_class_id || '').trim();
    const targetClassId = String(p.target_class_id || '').trim();
    const newAdmissionYear = String(p.admission_year || '').trim();
    const excludedSet = {};
    if (Array.isArray(p.excluded_student_ids)) {
      p.excluded_student_ids.forEach(function (id) { excludedSet[String(id)] = true; });
    }

    if (!sourceClassId) throw new Error('VALIDATION: Source class is required.');
    if (mode === 'PROMOTE') {
      if (!targetClassId) throw new Error('VALIDATION: Target class is required for promotion.');
      if (sourceClassId === targetClassId) {
        throw new Error('VALIDATION: Source and target classes must be different.');
      }
      const targetExists = SheetRepository.readAll('Classes').find(function (c) {
        return String(c.class_id) === targetClassId;
      });
      if (!targetExists) throw new Error('NOT_FOUND: Target class not found.');
    }

    const result = SheetRepository.withLock(function () {
      const allStudents = SheetRepository.readAll('Students');
      const sourceStudents = allStudents.filter(function (st) {
        return String(st.college_id) === String(collegeId) &&
          String(st.class_id) === sourceClassId &&
          ControllerService.isTrue_(st.is_active);
      });

      const targetRollNos = {};
      if (mode === 'PROMOTE') {
        allStudents.forEach(function (st) {
          if (
            String(st.college_id) === String(collegeId) &&
            String(st.class_id) === targetClassId &&
            ControllerService.isTrue_(st.is_active)
          ) {
            targetRollNos[String(st.roll_no || '').trim().toLowerCase()] = true;
          }
        });
      }

      const now = new Date().toISOString();
      const updatesByKey = {};
      let promotedCount = 0;
      let archivedCount = 0;
      let excludedCount = 0;
      const skippedConflicts = [];

      sourceStudents.forEach(function (st) {
        const sid = String(st.student_id);
        if (excludedSet[sid]) {
          excludedCount += 1;
          return;
        }
        if (mode === 'ARCHIVE') {
          updatesByKey[sid] = { is_active: 'FALSE', updated_at: now };
          archivedCount += 1;
        } else {
          const rnKey = String(st.roll_no || '').trim().toLowerCase();
          if (targetRollNos[rnKey]) {
            skippedConflicts.push({
              roll_no: String(st.roll_no || ''),
              student_name: String(st.student_name || ''),
              reason: 'Roll number already exists in target class.'
            });
            return;
          }
          const patch = { class_id: targetClassId, updated_at: now };
          if (newAdmissionYear) patch.admission_year = newAdmissionYear;
          updatesByKey[sid] = patch;
          targetRollNos[rnKey] = true;
          promotedCount += 1;
        }
      });

      if (Object.keys(updatesByKey).length > 0) {
        SheetRepository.batchUpsertByKey('Students', 'student_id', updatesByKey, []);
      }

      return {
        mode: mode,
        source_class_id: sourceClassId,
        target_class_id: mode === 'PROMOTE' ? targetClassId : null,
        promoted_count: promotedCount,
        archived_count: archivedCount,
        excluded_count: excludedCount,
        skipped_conflicts: skippedConflicts
      };
    });

    AuditNotificationService.log(
      auth.user,
      mode === 'ARCHIVE' ? 'CLASS_STUDENTS_ARCHIVED' : 'CLASS_STUDENTS_PROMOTED',
      'Students',
      sourceClassId,
      mode === 'ARCHIVE'
        ? 'Archived ' + result.archived_count + ' graduating student(s) from ' + sourceClassId
        : 'Promoted ' + result.promoted_count + ' student(s) from ' + sourceClassId + ' to ' + targetClassId,
      { college_id: String(collegeId) },
      ipHash
    );
    return result;
  },

  bulkImportTeachers: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const rows = Array.isArray(p.rows) ? p.rows : [];
    const defaultPassword = String(p.default_password || 'Sargodha@2026').trim();
    const academicSession = String(p.academic_session || '2026-2027').trim();

    if (rows.length === 0) throw new Error('VALIDATION: Provide at least one teacher row to import.');
    if (defaultPassword.length < 8) {
      throw new Error('VALIDATION: Default temporary password must be at least 8 characters.');
    }

    const enforceTeacherReset = MasterDataService.getSetting_('enforce_teacher_first_login_reset', 'true') !== 'false';
    const defaultHash = Security.hashPassword(defaultPassword);

    const summary = SheetRepository.withLock(function () {
      const existingUsers = {};
      SheetRepository.readAll('Users').forEach(function (u) {
        existingUsers[String(u.username || '').trim().toLowerCase()] = true;
      });

      const classesByKey = {};
      SheetRepository.readAll('Classes').forEach(function (c) {
        if (!ControllerService.isTrue_(c.is_active)) return;
        const cid = String(c.class_id);
        classesByKey[cid.toLowerCase()] = cid;
        classesByKey[String(c.class_code || '').toLowerCase()] = cid;
        classesByKey[String(c.class_name || '').toLowerCase()] = cid;
      });

      const subjectsByKey = {};
      SheetRepository.readAll('Subjects').forEach(function (s) {
        if (!ControllerService.isTrue_(s.is_active)) return;
        const sid = String(s.subject_id);
        subjectsByKey[sid.toLowerCase()] = sid;
        subjectsByKey[String(s.subject_code || '').toLowerCase()] = sid;
        subjectsByKey[String(s.subject_name || '').toLowerCase()] = sid;
      });

      const now = new Date().toISOString();
      const newUsers = [];
      const newTeachers = [];
      const newAssignments = [];
      const errors = [];
      let skippedCount = 0;

      rows.forEach(function (row, idx) {
        const username = String((row && row.username) || '').trim().toLowerCase();
        const fullName = String((row && row.full_name) || '').trim();
        const rowPassword = String((row && row.password) || '').trim();
        const email = String((row && row.email) || '').trim();
        const phone = String((row && row.phone) || '').trim();
        const employeeCode = String((row && row.employee_code) || '').trim();
        const designation = String((row && row.designation) || 'Lecturer').trim();
        const department = String((row && row.department) || '').trim();
        const qualification = String((row && row.qualification) || '').trim();
        const classKey = String((row && row.class_name) || '').trim().toLowerCase();
        const subjectKey = String((row && row.subject_code) || '').trim().toLowerCase();
        const sectionName = String((row && row.section_name) || '').trim();

        if (!username || username.length < 3 || !fullName) {
          skippedCount += 1;
          errors.push({
            row_index: idx + 1,
            username: username || '(blank)',
            reason: 'Username (min 3 chars) and Full Name are required.'
          });
          return;
        }
        if (existingUsers[username]) {
          skippedCount += 1;
          errors.push({
            row_index: idx + 1,
            username: username,
            reason: 'Username already exists.'
          });
          return;
        }
        if (rowPassword && rowPassword.length < 8) {
          skippedCount += 1;
          errors.push({
            row_index: idx + 1,
            username: username,
            reason: 'Password must be at least 8 characters.'
          });
          return;
        }

        const userId = 'USR-' + Utilities.getUuid().slice(0, 12);
        const teacherId = 'TCH-' + Utilities.getUuid().slice(0, 10);

        newUsers.push({
          user_id: userId,
          username: username,
          password_hash: rowPassword ? Security.hashPassword(rowPassword) : defaultHash,
          full_name: fullName,
          email: email,
          phone: phone,
          role: 'TEACHER',
          college_id: String(collegeId),
          is_active: 'TRUE',
          must_change_password: enforceTeacherReset ? 'TRUE' : 'FALSE',
          failed_attempts: 0,
          locked_until: '',
          last_login_at: '',
          created_by: String(auth.user.user_id),
          created_at: now,
          updated_at: now
        });

        newTeachers.push({
          teacher_id: teacherId,
          user_id: userId,
          college_id: String(collegeId),
          employee_code: employeeCode,
          cnic_last4: '',
          designation: designation,
          department: department,
          phone: phone,
          qualification: qualification,
          is_active: 'TRUE',
          created_at: now,
          updated_at: now
        });

        existingUsers[username] = true;

        if (classKey && subjectKey) {
          const matchedClassId = classesByKey[classKey];
          const matchedSubjectId = subjectsByKey[subjectKey];
          if (matchedClassId && matchedSubjectId) {
            newAssignments.push({
              assignment_id: 'ASN-' + Utilities.getUuid().slice(0, 10),
              college_id: String(collegeId),
              teacher_id: teacherId,
              subject_id: matchedSubjectId,
              class_id: matchedClassId,
              academic_session: academicSession,
              section_name: sectionName,
              assigned_by: String(auth.user.user_id),
              is_active: 'TRUE',
              created_at: now
            });
          }
        }
      });

      if (newUsers.length > 0) SheetRepository.appendRows('Users', newUsers);
      if (newTeachers.length > 0) SheetRepository.appendRows('Teachers', newTeachers);
      if (newAssignments.length > 0) SheetRepository.appendRows('Teacher_Assignments', newAssignments);

      return {
        total_rows: rows.length,
        created_count: newUsers.length,
        assigned_count: newAssignments.length,
        skipped_count: skippedCount,
        errors: errors
      };
    });

    AuditNotificationService.log(
      auth.user,
      'TEACHERS_BULK_IMPORTED',
      'Teachers',
      String(collegeId),
      'Bulk imported ' + summary.created_count + ' teacher(s) with ' + summary.assigned_count + ' initial assignment(s)',
      { college_id: String(collegeId) },
      ipHash
    );
    return summary;
  },

  upsertSetting_: function (key, value, description, userId, now) {
    const existing = SheetRepository.readAll('Settings').find(function (s) {
      return String(s.setting_key) === key;
    });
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
        value_type: 'STRING',
        description: description,
        updated_by: userId,
        updated_at: now
      });
    }
  },

  readResultAccessCodeForCollege_: function (collegeId) {
    const cid = String(collegeId || '').trim();
    if (!cid) {
      return {
        college_id: '',
        access_code: '',
        is_configured: false,
        updated_at: null
      };
    }
    const key = 'college_result_access_code_' + cid;
    const found = SheetRepository.readAll('Settings').find(function (r) {
      return String(r.setting_key || '') === key;
    });
    const code = found ? String(found.setting_value || '').trim().toUpperCase() : '';
    return {
      college_id: cid,
      access_code: code,
      is_configured: Boolean(code),
      updated_at: found && found.updated_at ? String(found.updated_at) : null
    };
  },

  getResultAccessCode: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    return this.readResultAccessCodeForCollege_(collegeId);
  },

  saveResultAccessCode: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const cleanCode = String(p.access_code || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,24}$/.test(cleanCode)) {
      throw new Error('VALIDATION: Result Access Code must be 4 to 24 characters using letters, numbers, or hyphens only.');
    }

    const now = new Date().toISOString();
    const self = this;
    SheetRepository.withLock(function () {
      self.upsertSetting_(
        'college_result_access_code_' + collegeId,
        cleanCode,
        'Mandatory college access code for online student result/DMC viewing (' + collegeId + ')',
        String(auth.user.user_id),
        now
      );
    });

    AuditNotificationService.log(
      auth.user,
      'COLLEGE_RESULT_ACCESS_CODE_UPDATED',
      'Colleges',
      String(collegeId),
      'Updated mandatory college access code for public result and DMC protection',
      { college_id: String(collegeId) },
      ipHash
    );
    return this.readResultAccessCodeForCollege_(collegeId);
  },

  ensureNamedSheet_: function (sheetName) {
    const ss = getCentralSpreadsheet_();
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      const headers = SHEET_SCHEMAS[sheetName];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      SheetRepository.invalidateCache(sheetName);
    }
    return sheet;
  },

  normalizeWaDigits_: function (raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (!digits) return '';
    if (digits.indexOf('923') === 0 && digits.length === 12) return digits;
    if (digits.indexOf('00923') === 0 && digits.length === 14) return digits.slice(2);
    if (digits.indexOf('03') === 0 && digits.length === 11) return '92' + digits.slice(1);
    if (digits.indexOf('3') === 0 && digits.length === 10) return '92' + digits;
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
  },

  readWhatsappNumberForCollege_: function (collegeId) {
    const cid = String(collegeId || '').trim();
    if (!cid) {
      return { college_id: '', whatsapp_number: '', normalized_wa_digits: '', is_configured: false, updated_at: null };
    }
    const key = 'college_whatsapp_number_' + cid;
    const found = SheetRepository.readAll('Settings').find(function (r) {
      return String(r.setting_key || '') === key;
    });
    const rawNum = found ? String(found.setting_value || '').trim() : '';
    const norm = this.normalizeWaDigits_(rawNum);
    return {
      college_id: cid,
      whatsapp_number: rawNum,
      normalized_wa_digits: norm,
      is_configured: Boolean(norm),
      updated_at: found && found.updated_at ? String(found.updated_at) : null
    };
  },

  getWhatsappNumber: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const collegeId = Security.enforceCollegeScope(auth.user, payload && payload.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    return this.readWhatsappNumberForCollege_(collegeId);
  },

  saveWhatsappNumber: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');

    const rawNum = String(p.whatsapp_number || '').trim().slice(0, 24);
    if (rawNum && !this.normalizeWaDigits_(rawNum)) {
      throw new Error('VALIDATION: Enter a valid mobile number (10 to 15 digits, e.g. 03001234567 or +923001234567).');
    }

    const now = new Date().toISOString();
    const self = this;
    SheetRepository.withLock(function () {
      self.upsertSetting_(
        'college_whatsapp_number_' + collegeId,
        rawNum,
        'Intended college controller personal WhatsApp sender number for manual result sharing (' + collegeId + ')',
        String(auth.user.user_id),
        now
      );
    });

    AuditNotificationService.log(
      auth.user,
      'COLLEGE_WHATSAPP_NUMBER_UPDATED',
      'Colleges',
      String(collegeId),
      rawNum ? 'Updated college personal WhatsApp number for manual result sharing' : 'Cleared college personal WhatsApp number',
      { college_id: String(collegeId) },
      ipHash
    );
    return this.readWhatsappNumberForCollege_(collegeId);
  },

  getDispatchState: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const examId = String(p.exam_id || '').trim();

    const ss = getCentralSpreadsheet_();
    const phones = {};
    if (ss.getSheetByName('Student_Contacts')) {
      SheetRepository.readAll('Student_Contacts').forEach(function (r) {
        if (String(r.college_id || '') === collegeId && r.student_id && r.mobile_number) {
          phones[String(r.student_id)] = String(r.mobile_number);
        }
      });
    }

    const statuses = {};
    if (examId && ss.getSheetByName('Result_Dispatch_Logs')) {
      SheetRepository.readAll('Result_Dispatch_Logs').forEach(function (r) {
        if (String(r.college_id || '') === collegeId && String(r.exam_id || '') === examId && r.student_id) {
          const waRaw = String(r.wa_status || 'NOT_OPENED');
          const smsRaw = String(r.sms_status || 'NOT_OPENED');
          statuses[String(r.student_id)] = {
            student_id: String(r.student_id),
            wa_status: waRaw === 'CONFIRMED_SENT' || waRaw === 'CHAT_OPENED' ? waRaw : 'NOT_OPENED',
            sms_status: smsRaw === 'CONFIRMED_SENT' || smsRaw === 'CHAT_OPENED' ? smsRaw : 'NOT_OPENED',
            wa_opened_at: r.wa_opened_at ? String(r.wa_opened_at) : null,
            wa_confirmed_at: r.wa_confirmed_at ? String(r.wa_confirmed_at) : null,
            sms_opened_at: r.sms_opened_at ? String(r.sms_opened_at) : null,
            sms_confirmed_at: r.sms_confirmed_at ? String(r.sms_confirmed_at) : null,
            updated_at: r.updated_at ? String(r.updated_at) : null
          };
        }
      });
    }

    return {
      college_id: collegeId,
      exam_id: examId,
      phones: phones,
      statuses: statuses
    };
  },

  saveDispatchPhones: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const entries = Array.isArray(p.entries) ? p.entries : [];
    if (entries.length === 0) throw new Error('VALIDATION: Provide at least one student mobile number entry.');

    const self = this;
    const now = new Date().toISOString();
    let savedCount = 0;

    SheetRepository.withLock(function () {
      const sheet = self.ensureNamedSheet_('Student_Contacts');
      const validStudents = {};
      SheetRepository.readAll('Students').forEach(function (st) {
        if (String(st.college_id || '') === collegeId) validStudents[String(st.student_id)] = true;
      });
      const existing = SheetRepository.readAll('Student_Contacts');
      const kept = existing.filter(function (r) {
        return String(r.college_id || '') !== collegeId;
      });
      const collegeMap = {};
      existing.forEach(function (r) {
        if (String(r.college_id || '') === collegeId && r.student_id) {
          collegeMap[String(r.student_id)] = r;
        }
      });

      entries.forEach(function (item) {
        const sid = String(item && item.student_id || '').trim();
        if (!sid || !validStudents[sid]) return;
        const phone = String(item && item.mobile_number || '').trim().slice(0, 24);
        if (!phone) {
          delete collegeMap[sid];
          savedCount += 1;
        } else {
          collegeMap[sid] = {
            contact_id: collegeMap[sid] ? String(collegeMap[sid].contact_id) : 'CNT-' + Utilities.getUuid().slice(0, 12),
            college_id: collegeId,
            student_id: sid,
            mobile_number: phone,
            updated_by: String(auth.user.user_id),
            updated_at: now
          };
          savedCount += 1;
        }
      });

      Object.keys(collegeMap).forEach(function (k) {
        kept.push(collegeMap[k]);
      });
      const headers = SHEET_SCHEMAS.Student_Contacts;
      sheet.clearContents();
      const matrix = [headers].concat(kept.map(function (obj) {
        return headers.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; });
      }));
      sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
      SheetRepository.invalidateCache('Student_Contacts');
    });

    return { saved_count: savedCount, updated_at: now };
  },

  updateDispatchStatus: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const p = payload || {};
    const collegeId = Security.enforceCollegeScope(auth.user, p.college_id);
    if (!collegeId) throw new Error('VALIDATION: College ID is required.');
    const examId = String(p.exam_id || '').trim();
    const studentId = String(p.student_id || '').trim();
    const channel = String(p.channel || 'WA').trim().toUpperCase() === 'SMS' ? 'SMS' : 'WA';
    const nextStatus = String(p.status || '').trim().toUpperCase();
    if (!examId || !studentId) throw new Error('VALIDATION: exam_id and student_id are required.');
    if (nextStatus !== 'NOT_OPENED' && nextStatus !== 'CHAT_OPENED' && nextStatus !== 'CONFIRMED_SENT') {
      throw new Error('VALIDATION: Dispatch status must be NOT_OPENED, CHAT_OPENED, or CONFIRMED_SENT.');
    }

    const self = this;
    const now = new Date().toISOString();
    let resultObj = null;

    SheetRepository.withLock(function () {
      const stu = SheetRepository.readAll('Students').find(function (st) {
        return String(st.college_id || '') === collegeId && String(st.student_id || '') === studentId;
      });
      if (!stu) throw new Error('FORBIDDEN: Student record does not belong to this college.');

      const sheet = self.ensureNamedSheet_('Result_Dispatch_Logs');
      const all = SheetRepository.readAll('Result_Dispatch_Logs');
      let existing = null;
      const others = all.filter(function (r) {
        const hit = String(r.college_id || '') === collegeId && String(r.exam_id || '') === examId && String(r.student_id || '') === studentId;
        if (hit) existing = r;
        return !hit;
      });

      let waStatus = existing && existing.wa_status ? String(existing.wa_status) : 'NOT_OPENED';
      let smsStatus = existing && existing.sms_status ? String(existing.sms_status) : 'NOT_OPENED';
      let waOpenedAt = existing && existing.wa_opened_at ? String(existing.wa_opened_at) : '';
      let waConfirmedAt = existing && existing.wa_confirmed_at ? String(existing.wa_confirmed_at) : '';
      let smsOpenedAt = existing && existing.sms_opened_at ? String(existing.sms_opened_at) : '';
      let smsConfirmedAt = existing && existing.sms_confirmed_at ? String(existing.sms_confirmed_at) : '';

      if (channel === 'WA') {
        waStatus = nextStatus;
        if (nextStatus === 'NOT_OPENED') { waOpenedAt = ''; waConfirmedAt = ''; }
        else if (nextStatus === 'CHAT_OPENED') { waOpenedAt = waOpenedAt || now; waConfirmedAt = ''; }
        else { waOpenedAt = waOpenedAt || now; waConfirmedAt = now; }
      } else {
        smsStatus = nextStatus;
        if (nextStatus === 'NOT_OPENED') { smsOpenedAt = ''; smsConfirmedAt = ''; }
        else if (nextStatus === 'CHAT_OPENED') { smsOpenedAt = smsOpenedAt || now; smsConfirmedAt = ''; }
        else { smsOpenedAt = smsOpenedAt || now; smsConfirmedAt = now; }
      }

      const rowObj = {
        dispatch_id: existing && existing.dispatch_id ? String(existing.dispatch_id) : 'DSP-' + Utilities.getUuid().slice(0, 12),
        college_id: collegeId,
        exam_id: examId,
        student_id: studentId,
        wa_status: waStatus,
        sms_status: smsStatus,
        wa_opened_at: waOpenedAt,
        wa_confirmed_at: waConfirmedAt,
        sms_opened_at: smsOpenedAt,
        sms_confirmed_at: smsConfirmedAt,
        updated_by: String(auth.user.user_id),
        updated_at: now
      };
      others.push(rowObj);

      const headers = SHEET_SCHEMAS.Result_Dispatch_Logs;
      sheet.clearContents();
      const matrix = [headers].concat(others.map(function (obj) {
        return headers.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; });
      }));
      sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
      SheetRepository.invalidateCache('Result_Dispatch_Logs');

      resultObj = {
        student_id: studentId,
        wa_status: waStatus,
        sms_status: smsStatus,
        wa_opened_at: waOpenedAt || null,
        wa_confirmed_at: waConfirmedAt || null,
        sms_opened_at: smsOpenedAt || null,
        sms_confirmed_at: smsConfirmedAt || null,
        updated_at: now
      };
    });

    return resultObj;
  },

  ensureGraceMarksSheet_: function () {
    const ss = getCentralSpreadsheet_();
    let sheet = ss.getSheetByName('Grace_Marks');
    if (!sheet) {
      sheet = ss.insertSheet('Grace_Marks');
      const headers = SHEET_SCHEMAS.Grace_Marks;
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      SheetRepository.invalidateCache('Grace_Marks');
    }
    return sheet;
  },

  readGraceMarksSafe_: function () {
    try {
      const ss = getCentralSpreadsheet_();
      if (!ss.getSheetByName('Grace_Marks')) return [];
      return SheetRepository.readAll('Grace_Marks');
    } catch (_e) {
      return [];
    }
  },

  listGraceMarks: function (token, payload) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    const p = payload || {};
    const examId = String(p.exam_id || '').trim();
    if (!examId) throw new Error('VALIDATION: Examination ID is required.');
    const reqCollegeId = p.college_id ? String(p.college_id).trim() : '';
    const effectiveCollegeId = isDistrict ? reqCollegeId : Security.enforceCollegeScope(auth.user, reqCollegeId || null);

    const rows = this.readGraceMarksSafe_().filter(function (gm) {
      if (String(gm.exam_id) !== examId) return false;
      if (effectiveCollegeId && String(gm.college_id) !== String(effectiveCollegeId)) return false;
      return true;
    });

    const studentMap = {};
    SheetRepository.readAll('Students').forEach(function (st) { studentMap[String(st.student_id)] = st; });
    const classMap = {};
    SheetRepository.readAll('Classes').forEach(function (c) { classMap[String(c.class_id)] = c; });
    const subjectMap = {};
    SheetRepository.readAll('Subjects').forEach(function (sb) { subjectMap[String(sb.subject_id)] = sb; });

    rows.sort(function (a, b) {
      return String(b.applied_at || '').localeCompare(String(a.applied_at || ''));
    });

    return {
      max_grace_per_subject: 3,
      awards: rows.map(function (r) {
        const st = studentMap[String(r.student_id)] || {};
        const cls = classMap[String(r.class_id)] || {};
        const sub = subjectMap[String(r.subject_id)] || {};
        return {
          award_id: String(r.grace_id),
          exam_id: String(r.exam_id),
          college_id: String(r.college_id),
          student_id: String(r.student_id),
          roll_no: String(st.roll_no || r.student_id),
          student_name: String(st.student_name || 'Unknown Student'),
          father_name: String(st.father_name || ''),
          class_id: String(r.class_id),
          class_name: String(cls.class_name || r.class_id),
          year_level: Number(cls.year_level) === 2 ? 2 : 1,
          subject_id: String(r.subject_id),
          subject_name: String(sub.subject_name || r.subject_id),
          original_marks: Number(r.original_marks || 0),
          grace_marks: Number(r.grace_marks || 0),
          final_marks: Number(r.final_marks || 0),
          max_marks: Number(r.max_marks || 100),
          pass_marks: Number(r.pass_marks || 33),
          reason: String(r.reason || ''),
          applied_by: String(r.applied_by_name || r.applied_by_user_id || 'Controller'),
          applied_at: String(r.applied_at || '')
        };
      })
    };
  },

  applyGraceMarks: function (token, payload, ipHash) {
    const MAX_GRACE_PER_SUBJECT = 3;
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    const p = payload || {};
    const examId = String(p.exam_id || '').trim();
    if (!examId) throw new Error('VALIDATION: Examination ID is required.');
    const rawAwards = Array.isArray(p.awards) ? p.awards : [];
    if (rawAwards.length === 0) {
      throw new Error('VALIDATION: Provide at least one grace mark award.');
    }
    const maxPerStudent = Math.max(1, Math.min(30, Number(p.max_grace_per_student) || 8));
    const reqCollegeId = p.college_id ? String(p.college_id).trim() : '';
    const scopedCollegeId = isDistrict ? reqCollegeId : Security.enforceCollegeScope(auth.user, reqCollegeId || null);

    const self = this;
    const saved = SheetRepository.withLock(function () {
      const sheet = self.ensureGraceMarksSheet_();
      const exam = SheetRepository.readAll('Examinations').find(function (e) {
        return String(e.exam_id) === examId;
      });
      if (!exam) throw new Error('NOT_FOUND: Examination not found.');
      const examStatus = String(exam.status || '').toUpperCase();
      if (examStatus === 'LOCKED' || examStatus === 'ARCHIVED') {
        throw new Error('VALIDATION: Cannot award grace marks on a locked or archived examination.');
      }

      const entriesByKey = {};
      SheetRepository.readAll('Result_Entries').forEach(function (re) {
        if (String(re.exam_id) !== examId) return;
        const k = String(re.student_id) + '::' + String(re.subject_id);
        const prev = entriesByKey[k];
        if (!prev || String(re.updated_at || '') >= String(prev.updated_at || '')) {
          entriesByKey[k] = re;
        }
      });

      const existingRows = SheetRepository.readAll('Grace_Marks');
      const existingByKey = {};
      const studentTotals = {};
      existingRows.forEach(function (gm) {
        if (String(gm.exam_id) !== examId) return;
        const ak = String(gm.college_id) + '::' + String(gm.student_id) + '::' + String(gm.subject_id);
        existingByKey[ak] = gm;
        const sk = String(gm.college_id) + '::' + String(gm.student_id);
        studentTotals[sk] = (studentTotals[sk] || 0) + Number(gm.grace_marks || 0);
      });

      const now = new Date().toISOString();
      const updatedMap = {};
      const savedOut = [];

      rawAwards.forEach(function (item) {
        const studentId = String((item && item.student_id) || '').trim();
        const subjectId = String((item && item.subject_id) || '').trim();
        const graceMarks = Number(item && item.grace_marks);
        if (!studentId || !subjectId) {
          throw new Error('VALIDATION: Each grace mark award requires student_id and subject_id.');
        }
        if (!isFinite(graceMarks) || graceMarks <= 0 || graceMarks > MAX_GRACE_PER_SUBJECT) {
          throw new Error('VALIDATION: Grace marks per subject must be greater than 0 and cannot exceed ' + MAX_GRACE_PER_SUBJECT + ' marks.');
        }
        const entry = entriesByKey[studentId + '::' + subjectId];
        if (!entry) {
          throw new Error('NOT_FOUND: Original result entry not found for the selected student and subject.');
        }
        const entryCollegeId = String(entry.college_id);
        if (scopedCollegeId && entryCollegeId !== String(scopedCollegeId)) {
          throw new Error('FORBIDDEN: Cannot award grace marks for a student from another college.');
        }
        const isAbsent = ControllerService.isTrue_(entry.is_absent);
        if (isAbsent || entry.marks_obtained === '' || entry.marks_obtained === null || entry.marks_obtained === undefined) {
          throw new Error('VALIDATION: Grace marks cannot be awarded to absent students.');
        }
        const origMarks = Number(entry.marks_obtained);
        const maxMarks = Number(entry.max_marks || 100);
        const passMarks = Number(entry.pass_marks || 33);
        if (origMarks >= passMarks) {
          throw new Error('VALIDATION: Grace marks can only be awarded to failing subjects below passing marks.');
        }
        const ak = entryCollegeId + '::' + studentId + '::' + subjectId;
        const sk = entryCollegeId + '::' + studentId;
        const prevGrace = existingByKey[ak] ? Number(existingByKey[ak].grace_marks || 0) : 0;
        const nextTotal = (studentTotals[sk] || 0) - prevGrace + graceMarks;
        if (nextTotal > maxPerStudent) {
          throw new Error('VALIDATION: Total grace marks for student ' + studentId + ' would exceed the policy limit of ' + maxPerStudent + ' marks.');
        }
        const finalMarks = Math.min(maxMarks, Number((origMarks + graceMarks).toFixed(2)));
        const classId = String((item && item.class_id) || entry.class_id || '');
        const reason = String((item && item.reason) || ('Borderline moderation (+' + graceMarks + ' to reach ' + passMarks + ')')).slice(0, 240);
        const graceId = existingByKey[ak] ? String(existingByKey[ak].grace_id) : ('GRC-' + Utilities.getUuid().slice(0, 10).toUpperCase());

        const rec = {
          grace_id: graceId,
          exam_id: examId,
          college_id: entryCollegeId,
          student_id: studentId,
          class_id: classId,
          subject_id: subjectId,
          original_marks: origMarks,
          grace_marks: graceMarks,
          final_marks: finalMarks,
          max_marks: maxMarks,
          pass_marks: passMarks,
          reason: reason,
          applied_by_user_id: String(auth.user.user_id),
          applied_by_name: String(auth.user.full_name || auth.user.username || 'Controller'),
          applied_at: now
        };
        updatedMap[examId + '::' + ak] = rec;
        existingByKey[ak] = rec;
        studentTotals[sk] = nextTotal;
        savedOut.push({
          award_id: graceId,
          exam_id: examId,
          college_id: entryCollegeId,
          student_id: studentId,
          class_id: classId,
          subject_id: subjectId,
          original_marks: origMarks,
          grace_marks: graceMarks,
          final_marks: finalMarks,
          max_marks: maxMarks,
          pass_marks: passMarks,
          reason: reason,
          applied_by: rec.applied_by_name,
          applied_at: now
        });
      });

      const headers = SHEET_SCHEMAS.Grace_Marks;
      const keptRows = [headers];
      existingRows.forEach(function (r) {
        const k = String(r.exam_id) + '::' + String(r.college_id) + '::' + String(r.student_id) + '::' + String(r.subject_id);
        if (!updatedMap[k]) {
          keptRows.push(headers.map(function (h) { return r[h] !== undefined && r[h] !== null ? r[h] : ''; }));
        }
      });
      Object.keys(updatedMap).forEach(function (k) {
        const rec = updatedMap[k];
        keptRows.push(headers.map(function (h) { return rec[h] !== undefined && rec[h] !== null ? rec[h] : ''; }));
      });
      sheet.clearContents();
      sheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
      SheetRepository.invalidateCache('Grace_Marks');
      return savedOut;
    });

    AuditNotificationService.log(
      auth.user,
      saved.length > 1 ? 'BULK_GRACE_MARKS_APPLIED' : 'GRACE_MARKS_APPLIED',
      'Grace_Marks',
      examId,
      'Awarded grace marks (max ' + MAX_GRACE_PER_SUBJECT + '/subject) for ' + saved.length + ' subject row(s) without altering teacher marks',
      { exam_id: examId },
      ipHash
    );
    return { applied_count: saved.length, awards: saved };
  },

  revertGraceMarks: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['COLLEGE_CONTROLLER', 'SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    const p = payload || {};
    const graceId = String(p.grace_id || '').trim();
    const examId = String(p.exam_id || '').trim();
    const studentId = String(p.student_id || '').trim();
    const subjectId = String(p.subject_id || '').trim();
    if (!graceId && (!examId || !studentId || !subjectId)) {
      throw new Error('VALIDATION: Provide grace_id or (exam_id, student_id, subject_id) to revert.');
    }

    const self = this;
    const removed = SheetRepository.withLock(function () {
      const sheet = self.ensureGraceMarksSheet_();
      const rows = SheetRepository.readAll('Grace_Marks');
      const existing = rows.find(function (gm) {
        if (graceId) return String(gm.grace_id) === graceId;
        return String(gm.exam_id) === examId && String(gm.student_id) === studentId && String(gm.subject_id) === subjectId;
      });
      if (!existing) throw new Error('NOT_FOUND: Grace mark award not found.');

      const exam = SheetRepository.readAll('Examinations').find(function (e) {
        return String(e.exam_id) === String(existing.exam_id);
      });
      if (exam) {
        const es = String(exam.status || '').toUpperCase();
        if (es === 'LOCKED' || es === 'ARCHIVED') {
          throw new Error('VALIDATION: Cannot revert grace marks on a locked or archived examination.');
        }
      }
      if (!isDistrict) {
        Security.enforceCollegeScope(auth.user, String(existing.college_id));
      }

      const headers = SHEET_SCHEMAS.Grace_Marks;
      const keptRows = [headers];
      rows.forEach(function (r) {
        if (String(r.grace_id) !== String(existing.grace_id)) {
          keptRows.push(headers.map(function (h) { return r[h] !== undefined && r[h] !== null ? r[h] : ''; }));
        }
      });
      sheet.clearContents();
      sheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
      SheetRepository.invalidateCache('Grace_Marks');
      return existing;
    });

    AuditNotificationService.log(
      auth.user,
      'GRACE_MARKS_REVERTED',
      'Grace_Marks',
      String(removed.grace_id),
      'Reverted +' + removed.grace_marks + ' grace marks for student ' + removed.student_id + ' in subject ' + removed.subject_id,
      { exam_id: String(removed.exam_id) },
      ipHash
    );
    return { reverted: true, grace_id: String(removed.grace_id) };
  }
};
