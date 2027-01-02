/**
 * Stage 5: Teacher Portal Service for Google Apps Script Backend.
 * Strictly validates teacher ownership, college isolation, active assignments,
 * active examination permissions, marks boundaries, duplicate prevention,
 * and post-approval read-only locking.
 */
const TeacherService = {
  isTrue_: function (val) {
    return val === true || String(val).toUpperCase() === 'TRUE' || String(val) === '1';
  },

  resolveTeacherProfile_: function (userId) {
    const uid = String(userId || '').trim();
    const matches = SheetRepository.readAll('Teachers').filter(function (t) {
      return String(t.user_id || '').trim() === uid;
    });
    if (matches.length === 0) throw new Error('FORBIDDEN: Teacher profile not found.');
    const active = matches.find(function (t) { return TeacherService.isTrue_(t.is_active); });
    return active || matches[matches.length - 1];
  },

  normalizeSectionToken_: function (raw) {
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
  },

  parseEnrolledSubjectTokens_: function (raw) {
    if (Array.isArray(raw)) {
      return raw.map(function (v) { return String(v || '').trim(); }).filter(Boolean);
    }
    const str = String(raw || '').trim();
    if (!str || str === '[]') return [];
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed.map(function (v) { return String(v || '').trim(); }).filter(Boolean);
      }
      if (typeof parsed === 'string') {
        return parsed.split(/[,;|]+/).map(function (v) { return v.trim(); }).filter(Boolean);
      }
    } catch (_err) {
      return str.split(/[,;|]+/).map(function (v) { return v.trim(); }).filter(Boolean);
    }
    return [];
  },

  matchesEnrolledSubject_: function (tokens, subjectId, subjectCode) {
    if (!tokens || tokens.length === 0) return true;
    const targetId = String(subjectId || '').trim().toUpperCase();
    const targetCode = String(subjectCode || '').trim().toUpperCase();
    for (let i = 0; i < tokens.length; i++) {
      const tok = String(tokens[i] || '').trim().toUpperCase();
      if (!tok) continue;
      if (tok === targetId) return true;
      if (targetCode && tok === targetCode) return true;
    }
    return false;
  },

  readRosterExclusionsMap_: function () {
    const rows = SheetRepository.readAll('Settings');
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i].setting_key) === 'ASSIGNMENT_ROSTER_EXCLUSIONS_JSON') {
        try {
          const parsed = JSON.parse(String(rows[i].setting_value || '{}'));
          return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (_err) {
          return {};
        }
      }
    }
    return {};
  },

  resolveEligibleStudents_: function (collegeId, examId, classId, subjectId, assignmentId, assignmentSection, subjectCode) {
    const cid = String(collegeId || '').trim();
    const eid = String(examId || '').trim();
    const clid = String(classId || '').trim();
    const sid = String(subjectId || '').trim();
    const regRows = eid ? SheetRepository.readAll('Student_Exam_Registrations').filter(function (r) {
      return (
        String(r.exam_id || '').trim() === eid &&
        String(r.college_id || '').trim() === cid &&
        String(r.class_id || '').trim() === clid &&
        String(r.subject_id || '').trim() === sid
      );
    }) : [];
    const eligibleRegSet = {};
    let eligibleRegCount = 0;
    regRows.forEach(function (r) {
      if (TeacherService.isTrue_(r.is_eligible)) {
        const stId = String(r.student_id || '').trim();
        if (stId && !eligibleRegSet[stId]) {
          eligibleRegSet[stId] = true;
          eligibleRegCount++;
        }
      }
    });
    const useRegistrations = regRows.length > 0 && eligibleRegCount > 0;

    const exclusionsMap = this.readRosterExclusionsMap_();
    const hiddenEntry = assignmentId ? exclusionsMap[String(assignmentId).trim()] : null;
    const hiddenSet = {};
    if (hiddenEntry && Array.isArray(hiddenEntry.hidden_student_ids)) {
      hiddenEntry.hidden_student_ids.forEach(function (id) {
        if (id) hiddenSet[String(id).trim()] = true;
      });
    }

    const students = SheetRepository.readAll('Students').filter(function (s) {
      return (
        String(s.college_id || '').trim() === cid &&
        String(s.class_id || '').trim() === clid &&
        TeacherService.isTrue_(s.is_active)
      );
    });

    students.sort(function (a, b) {
      return String(a.roll_no || '').localeCompare(String(b.roll_no || ''));
    });

    const self = this;
    let pool = students.filter(function (st) {
      const stId = String(st.student_id || '').trim();
      if (hiddenSet[stId]) return false;
      if (useRegistrations) return Boolean(eligibleRegSet[stId]);
      const tokens = self.parseEnrolledSubjectTokens_(st.enrolled_subject_ids);
      return self.matchesEnrolledSubject_(tokens, sid, subjectCode);
    });

    const aSec = this.normalizeSectionToken_(assignmentSection);
    if (aSec) {
      pool = pool.filter(function (st) {
        return self.normalizeSectionToken_(st.section_name) === aSec;
      });
    }

    return pool;
  },

  getDashboard: function (token) {
    const auth = Security.requireSession(token, ['TEACHER']);
    const teacher = this.resolveTeacherProfile_(auth.user.user_id);
    const teacherId = String(teacher.teacher_id || '').trim();
    const collegeId = String(teacher.college_id || '').trim();

    const college = SheetRepository.readAll('Colleges').find(function (c) {
      return String(c.college_id || '').trim() === collegeId;
    }) || {};
    const allTeacherAssignments = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return String(a.teacher_id || '').trim() === teacherId && String(a.college_id || '').trim() === collegeId;
    });
    const assignments = allTeacherAssignments.filter(function (a) {
      return TeacherService.isTrue_(a.is_active);
    });
    const inactiveAssignmentsCount = allTeacherAssignments.length - assignments.length;
    const classes = SheetRepository.readAll('Classes');
    const subjects = SheetRepository.readAll('Subjects');
    const classMap = {};
    classes.forEach(function (c) { classMap[String(c.class_id || '').trim()] = c; });
    const subjectMap = {};
    subjects.forEach(function (s) { subjectMap[String(s.subject_id || '').trim()] = s; });

    const assignedClassesMap = {};
    const assignedSubjectsMap = {};
    assignments.forEach(function (a) {
      const cid = String(a.class_id || '').trim();
      const sid = String(a.subject_id || '').trim();
      const cls = classMap[cid] || {};
      const sub = subjectMap[sid] || {};
      if (!assignedClassesMap[cid]) {
        assignedClassesMap[cid] = {
          class_id: cid,
          class_code: String(cls.class_code || ''),
          class_name: String(cls.class_name || cid),
          year_level: Number(cls.year_level) === 2 ? 2 : 1
        };
      }
      if (!assignedSubjectsMap[sid]) {
        assignedSubjectsMap[sid] = {
          subject_id: sid,
          subject_code: String(sub.subject_code || ''),
          subject_name: String(sub.subject_name || sid)
        };
      }
    });

    const exams = SheetRepository.readAll('Examinations').filter(function (e) {
      return String(e.status || '').trim().toUpperCase() !== 'DRAFT';
    });
    const activeExams = exams.filter(function (e) { return String(e.status || '').trim().toUpperCase() === 'ACTIVE'; });
    const previousExams = exams.filter(function (e) { return String(e.status || '').trim().toUpperCase() !== 'ACTIVE'; });

    const examSubjectMap = {};
    const disabledExamSubjectKeys = {};
    SheetRepository.readAll('Exam_Subjects').forEach(function (es) {
      const key = String(es.exam_id || '').trim() + '::' + String(es.class_id || '').trim() + '::' + String(es.subject_id || '').trim();
      if (TeacherService.isTrue_(es.is_enabled)) {
        examSubjectMap[key] = es;
      } else {
        disabledExamSubjectKeys[key] = true;
      }
    });

    const submissions = SheetRepository.readAll('Teacher_Submissions').filter(function (s) {
      return String(s.teacher_id || '').trim() === teacherId && String(s.college_id || '').trim() === collegeId;
    });
    const subByAssignment = {};
    const subByKey = {};
    submissions.forEach(function (s) {
      if (s.assignment_id) {
        subByAssignment[String(s.exam_id || '').trim() + '::' + String(s.assignment_id || '').trim()] = s;
      } else {
        subByKey[String(s.exam_id || '').trim() + '::' + String(s.class_id || '').trim() + '::' + String(s.subject_id || '').trim()] = s;
      }
    });

    const allEntries = SheetRepository.readAll('Result_Entries').filter(function (e) {
      return String(e.teacher_id || '').trim() === teacherId && String(e.college_id || '').trim() === collegeId;
    });

    function buildCard(exam, a, es) {
      const examId = String(exam.exam_id || '').trim();
      const classId = String(a.class_id || '').trim();
      const subjectId = String(a.subject_id || '').trim();
      const assignmentId = String(a.assignment_id || '').trim();
      const cls = classMap[classId] || {};
      const sub = subjectMap[subjectId] || {};
      const subRec = subByAssignment[examId + '::' + assignmentId] || subByKey[examId + '::' + classId + '::' + subjectId];
      const status = subRec ? String(subRec.status) : 'NOT_STARTED';
      const eligiblePool = TeacherService.resolveEligibleStudents_(
        collegeId,
        examId,
        classId,
        subjectId,
        assignmentId,
        a.section_name,
        sub.subject_code
      );
      const eligibleCount = eligiblePool.length;
      const eligibleIdMap = {};
      eligiblePool.forEach(function (st) { eligibleIdMap[String(st.student_id || '').trim()] = true; });
      const enteredCount = allEntries.filter(function (e) {
        return String(e.exam_id || '').trim() === examId &&
          String(e.class_id || '').trim() === classId &&
          String(e.subject_id || '').trim() === subjectId &&
          eligibleIdMap[String(e.student_id || '').trim()];
      }).length;

      let isReadonly = false;
      let readonlyReason = null;
      if (String(exam.status || '').trim().toUpperCase() !== 'ACTIVE') {
        isReadonly = true;
        readonlyReason = 'Examination status is ' + String(exam.status) + '.';
      } else if (status === 'APPROVED') {
        isReadonly = true;
        readonlyReason = 'Approved by College Controller (read-only unless reopened).';
      } else if (status === 'SUBMITTED') {
        isReadonly = true;
        readonlyReason = 'Submitted and awaiting College Controller review.';
      }

      const useLiveTotal = !subRec || status === 'NOT_STARTED' || status === 'DRAFT' || status === 'RETURNED';

      return {
        assignment_id: assignmentId,
        exam_id: examId,
        exam_code: String(exam.exam_code || ''),
        exam_title: String(exam.exam_title || ''),
        exam_type: String(exam.exam_type || ''),
        exam_status: String(exam.status),
        submission_deadline: String(exam.submission_deadline || ''),
        academic_session: String(a.academic_session || exam.academic_session || ''),
        class_id: classId,
        class_code: String(cls.class_code || ''),
        class_name: String(cls.class_name || classId),
        year_level: Number(cls.year_level) === 2 ? 2 : 1,
        subject_id: subjectId,
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || subjectId),
        section_name: String(a.section_name || ''),
        grading_mode: String((es && es.grading_mode) || sub.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS',
        max_marks: (es && es.max_marks !== null && es.max_marks !== undefined && String(es.max_marks).trim() !== '' && isFinite(Number(es.max_marks)))
          ? Number(es.max_marks)
          : (sub.default_max_marks !== null && sub.default_max_marks !== undefined && String(sub.default_max_marks).trim() !== '' && isFinite(Number(sub.default_max_marks)) ? Number(sub.default_max_marks) : 100),
        pass_marks: (es && es.pass_marks !== null && es.pass_marks !== undefined && String(es.pass_marks).trim() !== '' && isFinite(Number(es.pass_marks)))
          ? Number(es.pass_marks)
          : (sub.default_pass_marks !== null && sub.default_pass_marks !== undefined && String(sub.default_pass_marks).trim() !== '' && isFinite(Number(sub.default_pass_marks)) ? Number(sub.default_pass_marks) : 33),
        student_count: eligibleCount,
        submission_id: subRec ? String(subRec.submission_id) : null,
        status: status,
        workflow_status: AuditNotificationService.mapTeacherWorkflowStatus_(subRec ? (subRec.workflow_status || subRec.status) : 'DRAFT'),
        total_students: useLiveTotal ? eligibleCount : Number(subRec.total_students || eligibleCount),
        entered_count: enteredCount,
        appeared_count: subRec ? Number(subRec.appeared_count || 0) : 0,
        absent_count: subRec ? Number(subRec.absent_count || 0) : 0,
        passed_count: subRec ? Number(subRec.passed_count || 0) : 0,
        failed_count: subRec ? Number(subRec.failed_count || 0) : 0,
        pass_percentage: subRec ? Number(subRec.pass_percentage || 0) : 0,
        submitted_at: subRec && subRec.submitted_at ? String(subRec.submitted_at) : null,
        reviewed_at: subRec && subRec.reviewed_at ? String(subRec.reviewed_at) : null,
        controller_remarks: subRec ? String(subRec.controller_remarks || '') : '',
        version_no: subRec ? Number(subRec.version_no || 1) : 0,
        updated_at: subRec && subRec.updated_at ? String(subRec.updated_at) : null,
        is_readonly: isReadonly,
        readonly_reason: readonlyReason
      };
    }

    const activeSheets = [];
    activeExams.forEach(function (exam) {
      const eid = String(exam.exam_id || '').trim();
      assignments.forEach(function (a) {
        const key = eid + '::' + String(a.class_id || '').trim() + '::' + String(a.subject_id || '').trim();
        if (disabledExamSubjectKeys[key]) return;
        const subFallback = subjectMap[String(a.subject_id || '').trim()] || {};
        const es = examSubjectMap[key] || {
          grading_mode: subFallback.grading_mode || 'MARKS',
          max_marks: subFallback.default_max_marks,
          pass_marks: subFallback.default_pass_marks
        };
        activeSheets.push(buildCard(exam, a, es));
      });
    });

    const historyMap = {};
    submissions.forEach(function (s) {
      const exam = exams.find(function (e) { return String(e.exam_id) === String(s.exam_id); });
      if (!exam) return;
      const asn = assignments.find(function (a) { return String(a.assignment_id) === String(s.assignment_id); }) || {
        assignment_id: String(s.assignment_id || ''),
        class_id: String(s.class_id),
        subject_id: String(s.subject_id),
        academic_session: String(exam.academic_session || ''),
        section_name: ''
      };
      const es = examSubjectMap[String(s.exam_id) + '::' + String(s.class_id) + '::' + String(s.subject_id)] || {
        grading_mode: 'MARKS',
        max_marks: 100,
        pass_marks: 33
      };
      const historyScope = String(asn.assignment_id || '').trim() || String(s.submission_id || '').trim();
      const historyKey = historyScope
        ? (String(s.exam_id) + '::' + historyScope)
        : (String(s.exam_id) + '::' + String(s.class_id) + '::' + String(s.subject_id));
      historyMap[historyKey] = buildCard(exam, asn, es);
    });
    previousExams.forEach(function (exam) {
      assignments.forEach(function (a) {
        const esKey = String(exam.exam_id) + '::' + String(a.class_id) + '::' + String(a.subject_id);
        const historyKey = String(exam.exam_id) + '::' + (String(a.assignment_id || '').trim() || (String(a.class_id) + '::' + String(a.subject_id)));
        const es = examSubjectMap[esKey];
        if (es && !historyMap[historyKey]) {
          historyMap[historyKey] = buildCard(exam, a, es);
        }
      });
    });

    const notifications = SheetRepository.readAll('Notifications')
      .filter(function (n) {
        return (
          String(n.recipient_user_id) === String(auth.user.user_id) ||
          (String(n.recipient_role) === 'TEACHER' && (!n.college_id || String(n.college_id) === collegeId))
        );
      })
      .slice(0, 12)
      .map(function (n) {
        return Object.assign({}, n, { is_read: TeacherService.isTrue_(n.is_read) });
      });

    return {
      profile: {
        teacher_id: teacherId,
        user_id: String(auth.user.user_id),
        college_id: collegeId,
        college_code: String(college.college_code || ''),
        college_name: String(college.college_name || ''),
        tehsil: String(college.tehsil || 'Sargodha'),
        username: String(auth.user.username),
        full_name: String(auth.user.full_name),
        email: String(auth.user.email || ''),
        phone: String(auth.user.phone || teacher.phone || ''),
        employee_code: String(teacher.employee_code || ''),
        designation: String(teacher.designation || 'Lecturer'),
        department: String(teacher.department || ''),
        qualification: String(teacher.qualification || ''),
        is_active: TeacherService.isTrue_(auth.user.is_active) && TeacherService.isTrue_(teacher.is_active),
        must_change_password: TeacherService.isTrue_(auth.user.must_change_password),
        last_login_at: auth.user.last_login_at || null,
        assigned_classes: Object.keys(assignedClassesMap).map(function (k) { return assignedClassesMap[k]; }),
        inactive_assignments_count: inactiveAssignmentsCount,
        assigned_subjects: Object.keys(assignedSubjectsMap).map(function (k) { return assignedSubjectsMap[k]; }),
        assignments: assignments.map(function (a) {
          const cid = String(a.class_id || '').trim();
          const sid = String(a.subject_id || '').trim();
          const aid = String(a.assignment_id || '').trim();
          const cls = classMap[cid] || {};
          const sub = subjectMap[sid] || {};
          return {
            assignment_id: aid,
            subject_id: sid,
            subject_code: String(sub.subject_code || ''),
            subject_name: String(sub.subject_name || sid),
            class_id: cid,
            class_name: String(cls.class_name || cid),
            year_level: Number(cls.year_level) === 2 ? 2 : 1,
            academic_session: String(a.academic_session || ''),
            section_name: String(a.section_name || ''),
            student_count: TeacherService.resolveEligibleStudents_(
              collegeId,
              '',
              cid,
              sid,
              aid,
              a.section_name,
              sub.subject_code
            ).length,
            is_active: true
          };
        })
      },
      metrics: {
        total_assigned_classes: Object.keys(assignedClassesMap).length,
        total_assigned_subjects: Object.keys(assignedSubjectsMap).length,
        active_examinations: activeExams.length,
        pending_entries: activeSheets.filter(function (s) { return s.status === 'NOT_STARTED' || s.status === 'DRAFT'; }).length,
        submitted_results: activeSheets.filter(function (s) { return s.status === 'SUBMITTED'; }).length,
        returned_results: activeSheets.filter(function (s) { return s.status === 'RETURNED'; }).length,
        approved_results: activeSheets.filter(function (s) { return s.status === 'APPROVED'; }).length
      },
      active_exams: activeExams,
      previous_exams: previousExams,
      active_sheets: activeSheets,
      history_submissions: Object.keys(historyMap).map(function (k) { return historyMap[k]; }),
      notifications: notifications
    };
  },

  getSheet: function (token, payload) {
    const auth = Security.requireSession(token, ['TEACHER']);
    const teacher = this.resolveTeacherProfile_(auth.user.user_id);
    const ownTeacherId = String(teacher.teacher_id);
    const collegeId = String(teacher.college_id);

    const submissionIdParam = String((payload && payload.submission_id) || '').trim();
    const assignmentIdParam = String((payload && payload.assignment_id) || '').trim();
    let examId = String((payload && payload.exam_id) || '').trim();
    let classId = String((payload && payload.class_id) || '').trim();
    let subjectId = String((payload && payload.subject_id) || '').trim();
    let assignmentId = assignmentIdParam;

    const allSubs = SheetRepository.readAll('Teacher_Submissions');
    const allAssignments = SheetRepository.readAll('Teacher_Assignments');
    let existingSub = null;
    let asnRow = null;

    if (submissionIdParam) {
      existingSub = allSubs.find(function (s) { return String(s.submission_id) === submissionIdParam; });
      if (!existingSub) throw new Error('NOT_FOUND: Teacher submission not found.');
      if (String(existingSub.teacher_id) !== ownTeacherId || String(existingSub.college_id) !== collegeId) {
        throw new Error('FORBIDDEN: You can only access your own result submissions.');
      }
      examId = String(existingSub.exam_id);
      classId = String(existingSub.class_id);
      subjectId = String(existingSub.subject_id);
      assignmentId = String(existingSub.assignment_id || '');
      asnRow = allAssignments.find(function (a) { return String(a.assignment_id) === assignmentId; });
    } else {
      if (!examId) throw new Error('VALIDATION: Examination ID is required.');
      if (assignmentId) {
        asnRow = allAssignments.find(function (a) { return String(a.assignment_id) === assignmentId; });
        if (!asnRow) throw new Error('FORBIDDEN: Assigned subject sheet not found.');
        if (String(asnRow.teacher_id) !== ownTeacherId || String(asnRow.college_id) !== collegeId || !this.isTrue_(asnRow.is_active)) {
          throw new Error('FORBIDDEN: You are not authorized to access this subject assignment.');
        }
        classId = String(asnRow.class_id);
        subjectId = String(asnRow.subject_id);
      } else {
        if (!classId || !subjectId) throw new Error('VALIDATION: Assignment ID or Class & Subject are required.');
        asnRow = allAssignments.find(function (a) {
          return (
            String(a.teacher_id) === ownTeacherId &&
            String(a.college_id) === collegeId &&
            String(a.class_id) === classId &&
            String(a.subject_id) === subjectId &&
            TeacherService.isTrue_(a.is_active)
          );
        });
        if (!asnRow) throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
        assignmentId = String(asnRow.assignment_id);
      }

      existingSub = (assignmentId
        ? allSubs.find(function (s) {
            return String(s.exam_id) === examId &&
              String(s.college_id) === collegeId &&
              String(s.assignment_id) === assignmentId;
          })
        : null) || allSubs.find(function (s) {
        return (
          String(s.exam_id) === examId &&
          String(s.college_id) === collegeId &&
          String(s.teacher_id) === ownTeacherId &&
          String(s.class_id) === classId &&
          String(s.subject_id) === subjectId &&
          !String(s.assignment_id || '').trim()
        );
      });
    }

    const exam = SheetRepository.readAll('Examinations').find(function (e) { return String(e.exam_id) === examId; });
    if (!exam) throw new Error('NOT_FOUND: Examination not found.');
    if (String(exam.status) === 'DRAFT') {
      throw new Error('FORBIDDEN: Teachers cannot view unpublished draft examinations.');
    }

    const examSubAny = SheetRepository.readAll('Exam_Subjects').find(function (es) {
      return (
        String(es.exam_id || '').trim() === examId &&
        String(es.class_id || '').trim() === classId &&
        String(es.subject_id || '').trim() === subjectId
      );
    });
    const examSub = examSubAny && TeacherService.isTrue_(examSubAny.is_enabled) ? examSubAny : null;
    if (examSubAny && !examSub && !existingSub) {
      throw new Error('FORBIDDEN: This subject and class are disabled for the selected examination.');
    }
    if (!examSub && !existingSub && String(exam.status || '').trim().toUpperCase() !== 'ACTIVE') {
      throw new Error('FORBIDDEN: This subject and class are not configured for the selected examination.');
    }

    const cls = SheetRepository.readAll('Classes').find(function (c) { return String(c.class_id || '').trim() === classId; }) || {};
    const sub = SheetRepository.readAll('Subjects').find(function (s) { return String(s.subject_id || '').trim() === subjectId; }) || {};

    const gradingMode = String((examSub && examSub.grading_mode) || sub.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
    const maxMarks = (examSub && examSub.max_marks !== null && examSub.max_marks !== undefined && String(examSub.max_marks).trim() !== '' && isFinite(Number(examSub.max_marks)))
      ? Number(examSub.max_marks)
      : Number(sub.default_max_marks || 100);
    const passMarks = (examSub && examSub.pass_marks !== null && examSub.pass_marks !== undefined && String(examSub.pass_marks).trim() !== '' && isFinite(Number(examSub.pass_marks)))
      ? Number(examSub.pass_marks)
      : Number(sub.default_pass_marks || 33);

    const eligibleStudents = this.resolveEligibleStudents_(collegeId, examId, classId, subjectId, assignmentId, asnRow && asnRow.section_name, sub.subject_code);
    const currentSubId = existingSub ? String(existingSub.submission_id || '').trim() : '';
    const savedEntries = SheetRepository.readAll('Result_Entries').filter(function (e) {
      const entrySubId = String(e.submission_id || '').trim();
      if (currentSubId && entrySubId === currentSubId) return true;
      return (
        !entrySubId &&
        String(e.exam_id) === examId &&
        String(e.college_id) === collegeId &&
        String(e.class_id) === classId &&
        String(e.subject_id) === subjectId &&
        String(e.teacher_id) === ownTeacherId
      );
    });
    const entryByStudent = {};
    savedEntries.forEach(function (e) {
      if (!String(e.submission_id || '').trim()) entryByStudent[String(e.student_id)] = e;
    });
    savedEntries.forEach(function (e) {
      if (currentSubId && String(e.submission_id || '').trim() === currentSubId) {
        entryByStudent[String(e.student_id)] = e;
      }
    });

    const mappedStudents = eligibleStudents.map(function (st) {
      const sid = String(st.student_id);
      const entry = entryByStudent[sid];
      const isAbsent = entry ? TeacherService.isTrue_(entry.is_absent) : false;
      const status = entry ? String(entry.computed_status) : 'PENDING';
      return {
        student_id: sid,
        roll_no: String(st.roll_no || ''),
        registration_no: String(st.registration_no || ''),
        student_name: String(st.student_name || ''),
        father_name: String(st.father_name || ''),
        section_name: String(st.section_name || ''),
        result_id: entry ? String(entry.result_id) : null,
        marks_obtained: entry && entry.marks_obtained !== '' && entry.marks_obtained !== null ? Number(entry.marks_obtained) : null,
        is_absent: isAbsent,
        computed_status: status,
        teacher_remark: entry ? String(entry.teacher_remark || '') : '',
        updated_at: entry ? String(entry.updated_at) : null
      };
    });

    const enteredRows = mappedStudents.filter(function (s) { return s.computed_status !== 'PENDING'; });
    const absentCount = enteredRows.filter(function (s) { return s.computed_status === 'ABSENT'; }).length;
    const passedCount = enteredRows.filter(function (s) { return s.computed_status === 'PASS'; }).length;
    const failedCount = enteredRows.filter(function (s) { return s.computed_status === 'FAIL'; }).length;
    const appearedCount = enteredRows.length - absentCount;
    const passPercentage = appearedCount > 0 ? Number(((passedCount / appearedCount) * 100).toFixed(2)) : 0;

    const subStatus = existingSub ? String(existingSub.status) : 'NOT_STARTED';
    let isReadonly = false;
    let readonlyReason = null;
    if (String(exam.status) !== 'ACTIVE') {
      isReadonly = true;
      readonlyReason = 'Examination status is ' + String(exam.status) + '; marks cannot be modified.';
    } else if (subStatus === 'APPROVED') {
      isReadonly = true;
      readonlyReason = 'Approved by College Controller. Read-only unless formally reopened by the Controller.';
    } else if (subStatus === 'SUBMITTED') {
      isReadonly = true;
      readonlyReason = 'Submitted to College Controller for verification.';
    }

    return {
      exam: {
        exam_id: examId,
        exam_code: String(exam.exam_code || ''),
        exam_title: String(exam.exam_title || ''),
        exam_type: String(exam.exam_type || ''),
        academic_session: String(exam.academic_session || ''),
        status: String(exam.status),
        submission_deadline: String(exam.submission_deadline || '')
      },
      assignment: {
        assignment_id: assignmentId,
        teacher_id: ownTeacherId,
        college_id: collegeId,
        class_id: classId,
        class_code: String(cls.class_code || ''),
        class_name: String(cls.class_name || classId),
        year_level: Number(cls.year_level) === 2 ? 2 : 1,
        subject_id: subjectId,
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || subjectId),
        section_name: String((asnRow && asnRow.section_name) || '')
      },
      config: {
        grading_mode: gradingMode,
        max_marks: maxMarks,
        pass_marks: passMarks
      },
      submission: {
        submission_id: existingSub ? String(existingSub.submission_id) : null,
        status: subStatus,
        workflow_status: AuditNotificationService.mapTeacherWorkflowStatus_(existingSub ? (existingSub.workflow_status || existingSub.status) : 'DRAFT'),
        submitted_at: existingSub && existingSub.submitted_at ? String(existingSub.submitted_at) : null,
        reviewed_at: existingSub && existingSub.reviewed_at ? String(existingSub.reviewed_at) : null,
        controller_remarks: existingSub ? String(existingSub.controller_remarks || '') : '',
        version_no: existingSub ? Number(existingSub.version_no || 1) : 0,
        is_readonly: isReadonly,
        readonly_reason: readonlyReason
      },
      stats: {
        total_students: mappedStudents.length,
        entered_count: enteredRows.length,
        appeared_count: appearedCount,
        absent_count: absentCount,
        passed_count: passedCount,
        failed_count: failedCount,
        pass_percentage: passPercentage
      },
      students: mappedStudents
    };
  },

  saveOrSubmit_: function (token, payload, mode, ipHash) {
    const auth = Security.requireSession(token, ['TEACHER']);
    const teacher = this.resolveTeacherProfile_(auth.user.user_id);
    const ownTeacherId = String(teacher.teacher_id);
    const collegeId = String(teacher.college_id);

    const examId = String((payload && payload.exam_id) || '').trim();
    let assignmentId = String((payload && payload.assignment_id) || '').trim();
    let classId = String((payload && payload.class_id) || '').trim();
    let subjectId = String((payload && payload.subject_id) || '').trim();
    if (!examId) throw new Error('VALIDATION: Examination ID is required.');

    const exam = SheetRepository.readAll('Examinations').find(function (e) { return String(e.exam_id) === examId; });
    if (!exam) throw new Error('NOT_FOUND: Examination not found.');
    if (String(exam.status) !== 'ACTIVE') {
      throw new Error('FORBIDDEN: Only active examinations accept draft saves or result submissions.');
    }

    const allAssignments = SheetRepository.readAll('Teacher_Assignments');
    let asn = null;
    if (assignmentId) {
      asn = allAssignments.find(function (a) { return String(a.assignment_id) === assignmentId; });
      if (!asn || String(asn.teacher_id) !== ownTeacherId || String(asn.college_id) !== collegeId || !this.isTrue_(asn.is_active)) {
        throw new Error('FORBIDDEN: You are not assigned to this subject and class.');
      }
      classId = String(asn.class_id);
      subjectId = String(asn.subject_id);
    } else {
      asn = allAssignments.find(function (a) {
        return (
          String(a.teacher_id) === ownTeacherId &&
          String(a.college_id) === collegeId &&
          String(a.class_id) === classId &&
          String(a.subject_id) === subjectId &&
          TeacherService.isTrue_(a.is_active)
        );
      });
      if (!asn) throw new Error('FORBIDDEN: You are not assigned to this class and subject.');
      assignmentId = String(asn.assignment_id);
    }

    const examSubAny = SheetRepository.readAll('Exam_Subjects').find(function (es) {
      return (
        String(es.exam_id || '').trim() === examId &&
        String(es.class_id || '').trim() === classId &&
        String(es.subject_id || '').trim() === subjectId
      );
    });
    if (examSubAny && !TeacherService.isTrue_(examSubAny.is_enabled)) {
      throw new Error('FORBIDDEN: This subject and class are disabled in the selected examination.');
    }
    const examSub = examSubAny && TeacherService.isTrue_(examSubAny.is_enabled) ? examSubAny : null;

    const allSubsForSave = SheetRepository.readAll('Teacher_Submissions');
    const existingSub = (assignmentId
      ? allSubsForSave.find(function (s) {
          return String(s.exam_id || '').trim() === examId &&
            String(s.college_id || '').trim() === collegeId &&
            String(s.assignment_id || '').trim() === assignmentId;
        })
      : null) || allSubsForSave.find(function (s) {
      return (
        String(s.exam_id || '').trim() === examId &&
        String(s.college_id || '').trim() === collegeId &&
        String(s.teacher_id || '').trim() === ownTeacherId &&
        String(s.class_id || '').trim() === classId &&
        String(s.subject_id || '').trim() === subjectId &&
        !String(s.assignment_id || '').trim()
      );
    });
    if (existingSub) {
      if (String(existingSub.status) === 'APPROVED') {
        throw new Error('FORBIDDEN: Approved results are read-only unless formally reopened by the College Controller.');
      }
      if (String(existingSub.status) === 'SUBMITTED') {
        throw new Error('FORBIDDEN: Submitted results are locked for Controller review unless returned or reopened.');
      }
    }

    const subRow = SheetRepository.readAll('Subjects').find(function (s) { return String(s.subject_id || '').trim() === subjectId; }) || {};
    const gradingMode = String((examSub && examSub.grading_mode) || subRow.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS';
    const maxMarks = (examSub && examSub.max_marks !== null && examSub.max_marks !== undefined && String(examSub.max_marks).trim() !== '' && isFinite(Number(examSub.max_marks)))
      ? Number(examSub.max_marks)
      : Number(subRow.default_max_marks || 100);
    const passMarks = (examSub && examSub.pass_marks !== null && examSub.pass_marks !== undefined && String(examSub.pass_marks).trim() !== '' && isFinite(Number(examSub.pass_marks)))
      ? Number(examSub.pass_marks)
      : Number(subRow.default_pass_marks || 33);

    const eligibleStudents = this.resolveEligibleStudents_(collegeId, examId, classId, subjectId, assignmentId, asn && asn.section_name, subRow.subject_code);
    if (eligibleStudents.length === 0) {
      throw new Error('VALIDATION: No eligible students are enrolled for this class and subject.');
    }
    const eligibleMap = {};
    eligibleStudents.forEach(function (st) { eligibleMap[String(st.student_id)] = st; });

    const rawEntries = Array.isArray(payload && payload.entries) ? payload.entries : [];
    const seen = {};
    const validRows = [];

    for (let i = 0; i < rawEntries.length; i++) {
      const raw = rawEntries[i] || {};
      const studentId = String(raw.student_id || '').trim();
      if (!studentId) throw new Error('VALIDATION: Student ID is required.');
      if (seen[studentId]) throw new Error('VALIDATION: Duplicate entry detected for student ' + studentId);
      seen[studentId] = true;

      const studentRow = eligibleMap[studentId];
      if (!studentRow) {
        throw new Error('FORBIDDEN: Student ' + studentId + ' is not mapped to this college, class, subject, and examination.');
      }
      const rollNo = String(studentRow.roll_no || studentId);
      const isAbsentFlag = Boolean(raw.is_absent) || String(raw.result_status || '').toUpperCase() === 'ABSENT';
      const remark = String(raw.teacher_remark || '').trim();

      if (gradingMode === 'MARKS') {
        if (isAbsentFlag) {
          validRows.push({ student_id: studentId, marks_obtained: '', is_absent: true, computed_status: 'ABSENT', teacher_remark: remark });
        } else if (raw.marks_obtained !== null && raw.marks_obtained !== undefined && String(raw.marks_obtained).trim() !== '') {
          const val = Number(raw.marks_obtained);
          if (!isFinite(val)) throw new Error('VALIDATION: Invalid numeric marks for Roll #' + rollNo);
          if (val < 0) throw new Error('VALIDATION: Marks cannot be negative (Roll #' + rollNo + ')');
          if (val > maxMarks) throw new Error('VALIDATION: Marks cannot exceed ' + maxMarks + ' (Roll #' + rollNo + ')');
          const rounded = Number(val.toFixed(2));
          validRows.push({
            student_id: studentId,
            marks_obtained: rounded,
            is_absent: false,
            computed_status: rounded >= passMarks ? 'PASS' : 'FAIL',
            teacher_remark: remark
          });
        }
      } else {
        const statusInput = String(raw.result_status || '').trim().toUpperCase();
        if (isAbsentFlag) {
          validRows.push({ student_id: studentId, marks_obtained: '', is_absent: true, computed_status: 'ABSENT', teacher_remark: remark });
        } else if (statusInput === 'PASS' || statusInput === 'FAIL') {
          validRows.push({ student_id: studentId, marks_obtained: '', is_absent: false, computed_status: statusInput, teacher_remark: remark });
        } else if (statusInput && statusInput !== 'PENDING') {
          throw new Error('VALIDATION: Result must be PASS, FAIL, or ABSENT (Roll #' + rollNo + ')');
        }
      }
    }

    if (mode === 'SUBMIT' && validRows.length < eligibleStudents.length) {
      throw new Error('VALIDATION: Cannot submit incomplete sheet. ' + (eligibleStudents.length - validRows.length) + ' student(s) still require entry.');
    }

    const absentCount = validRows.filter(function (r) { return r.computed_status === 'ABSENT'; }).length;
    const passedCount = validRows.filter(function (r) { return r.computed_status === 'PASS'; }).length;
    const failedCount = validRows.filter(function (r) { return r.computed_status === 'FAIL'; }).length;
    const appearedCount = validRows.length - absentCount;
    const passPercentage = appearedCount > 0 ? Number(((passedCount / appearedCount) * 100).toFixed(2)) : 0;

    const now = new Date().toISOString();
    const submissionId = existingSub ? String(existingSub.submission_id) : 'TSUB-' + Utilities.getUuid().slice(0, 10);
    const prevVersion = existingSub ? Number(existingSub.version_no || 1) : 1;
    const isResubmission = Boolean(
      existingSub && mode === 'SUBMIT' && (String(existingSub.status) === 'RETURNED' || Boolean(existingSub.submitted_at))
    );
    const nextVersion = isResubmission ? prevVersion + 1 : prevVersion;
    const nextStatus = mode === 'SUBMIT' ? 'SUBMITTED' : 'DRAFT';
    const nextWfStatus = AuditNotificationService.mapTeacherWorkflowStatus_(nextStatus);
    const submittedAt = mode === 'SUBMIT' ? now : (existingSub && existingSub.submitted_at ? String(existingSub.submitted_at) : '');
    const existingRemarks = existingSub ? String(existingSub.controller_remarks || '') : '';

    if (existingSub) {
      SheetRepository.updateRowByKey('Teacher_Submissions', 'submission_id', submissionId, {
        status: nextStatus,
        workflow_status: nextWfStatus,
        total_students: eligibleStudents.length,
        appeared_count: appearedCount,
        absent_count: absentCount,
        passed_count: passedCount,
        failed_count: failedCount,
        pass_percentage: passPercentage,
        submitted_at: submittedAt,
        controller_remarks: existingRemarks,
        version_no: nextVersion,
        updated_at: now
      });
    } else {
      SheetRepository.appendRow('Teacher_Submissions', {
        submission_id: submissionId,
        exam_id: examId,
        college_id: collegeId,
        teacher_id: ownTeacherId,
        class_id: classId,
        subject_id: subjectId,
        assignment_id: assignmentId,
        status: nextStatus,
        workflow_status: nextWfStatus,
        total_students: eligibleStudents.length,
        appeared_count: appearedCount,
        absent_count: absentCount,
        passed_count: passedCount,
        failed_count: failedCount,
        pass_percentage: passPercentage,
        submitted_at: submittedAt,
        reviewed_by: '',
        reviewed_at: '',
        controller_remarks: '',
        version_no: nextVersion,
        updated_at: now
      });
    }

    // Rewrite Result_Entries cleanly for this teacher+exam+class+subject under LockService
    SheetRepository.withLock(function () {
      const ss = getCentralSpreadsheet_();
      const sheet = ss.getSheetByName('Result_Entries');
      const headers = SHEET_SCHEMAS.Result_Entries;
      const values = sheet.getDataRange().getValues();
      const keptRows = [values[0]];
      const idxExam = headers.indexOf('exam_id');
      const idxCol = headers.indexOf('college_id');
      const idxCls = headers.indexOf('class_id');
      const idxSub = headers.indexOf('subject_id');
      const idxTch = headers.indexOf('teacher_id');
      const idxStd = headers.indexOf('student_id');
      const idxSubId = headers.indexOf('submission_id');

      for (let r = 1; r < values.length; r++) {
        const row = values[r];
        const rowSubId = idxSubId >= 0 ? String(row[idxSubId] || '').trim() : '';
        const match =
          rowSubId === submissionId ||
          (!rowSubId &&
            String(row[idxExam]) === examId &&
            String(row[idxCol]) === collegeId &&
            String(row[idxCls]) === classId &&
            String(row[idxSub]) === subjectId &&
            String(row[idxTch]) === ownTeacherId &&
            Boolean(eligibleMap[String(row[idxStd] || '').trim()]));
        if (!match) keptRows.push(row);
      }

      validRows.forEach(function (vr) {
        const rec = {
          result_id: 'RES-' + Utilities.getUuid().slice(0, 10),
          exam_id: examId,
          college_id: collegeId,
          class_id: classId,
          subject_id: subjectId,
          teacher_id: ownTeacherId,
          student_id: vr.student_id,
          marks_obtained: vr.marks_obtained,
          max_marks: maxMarks,
          pass_marks: passMarks,
          is_absent: vr.is_absent,
          computed_status: vr.computed_status,
          teacher_remark: vr.teacher_remark,
          submission_id: submissionId,
          entered_by: auth.user.user_id,
          updated_at: now
        };
        keptRows.push(headers.map(function (h) { return rec[h] !== undefined && rec[h] !== null ? rec[h] : ''; }));
      });

      sheet.clearContents();
      if (keptRows.length > 0) {
        sheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
      }
    });

    AuditNotificationService.log(
      auth.user,
      mode === 'SUBMIT' ? (isResubmission ? 'TEACHER_RESULT_RESUBMITTED' : 'TEACHER_RESULT_SUBMITTED') : 'TEACHER_DRAFT_SAVED',
      'Teacher_Submissions',
      submissionId,
      (mode === 'SUBMIT' ? (isResubmission ? 'Resubmitted' : 'Submitted') : 'Saved draft') + ' marks sheet (' + validRows.length + '/' + eligibleStudents.length + ')',
      {
        remarks: mode === 'SUBMIT' ? (isResubmission ? ('Corrected & resubmitted v' + nextVersion) : ('Submitted v' + nextVersion)) : 'Saved draft entries',
        workflow_status: nextWfStatus,
        college_id: collegeId,
        exam_id: examId
      },
      ipHash
    );

    return {
      submission_id: submissionId,
      status: nextStatus,
      workflow_status: nextWfStatus,
      version_no: nextVersion,
      submitted_at: submittedAt || null,
      stats: {
        total_students: eligibleStudents.length,
        entered_count: validRows.length,
        appeared_count: appearedCount,
        absent_count: absentCount,
        passed_count: passedCount,
        failed_count: failedCount,
        pass_percentage: passPercentage
      }
    };
  },

  saveDraft: function (token, payload, ipHash) {
    return this.saveOrSubmit_(token, payload, 'DRAFT', ipHash);
  },

  submitSheet: function (token, payload, ipHash) {
    return this.saveOrSubmit_(token, payload, 'SUBMIT', ipHash);
  }
};
