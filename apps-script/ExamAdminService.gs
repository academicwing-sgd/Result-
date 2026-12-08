/**
 * District Examinations & Analytics Service for GAS Backend.
 */
const ExamAdminService = {
  hydrateExams_: function (examRows) {
    const classes = SheetRepository.readAll('Classes');
    const subjects = SheetRepository.readAll('Subjects');
    const examClasses = SheetRepository.readAll('Exam_Classes');
    const examSubjects = SheetRepository.readAll('Exam_Subjects');

    const classMap = {};
    classes.forEach(function (c) { classMap[String(c.class_id)] = c; });
    const subjectMap = {};
    subjects.forEach(function (s) { subjectMap[String(s.subject_id)] = s; });

    return examRows.map(function (e) {
      const eid = String(e.exam_id);
      const clsList = examClasses.filter(function (ec) {
        return String(ec.exam_id) === eid && (ec.is_enabled === true || String(ec.is_enabled).toUpperCase() === 'TRUE');
      }).map(function (ec) {
        const cls = classMap[String(ec.class_id)] || {};
        return {
          exam_class_id: String(ec.exam_class_id),
          exam_id: eid,
          class_id: String(ec.class_id),
          class_name: String(cls.class_name || ec.class_id),
          year_level: Number(cls.year_level || 1),
          is_enabled: true
        };
      });

      const subList = examSubjects.filter(function (es) {
        return String(es.exam_id) === eid && (es.is_enabled === true || String(es.is_enabled).toUpperCase() === 'TRUE');
      }).map(function (es) {
        const cls = classMap[String(es.class_id)] || {};
        const sub = subjectMap[String(es.subject_id)] || {};
        return {
          exam_subject_id: String(es.exam_subject_id),
          exam_id: eid,
          class_id: String(es.class_id),
          class_name: String(cls.class_name || es.class_id),
          subject_id: String(es.subject_id),
          subject_name: String(sub.subject_name || es.subject_id),
          subject_code: String(sub.subject_code || ''),
          grading_mode: String(es.grading_mode || 'MARKS') === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS',
          max_marks: Number(es.max_marks || 100),
          pass_marks: Number(es.pass_marks || 33),
          is_enabled: true
        };
      });

      return {
        exam_id: eid,
        exam_code: String(e.exam_code),
        exam_title: String(e.exam_title),
        exam_type: String(e.exam_type),
        academic_session: String(e.academic_session),
        start_date: String(e.start_date || ''),
        end_date: String(e.end_date || ''),
        submission_deadline: String(e.submission_deadline || ''),
        status: String(e.status),
        created_by: String(e.created_by || ''),
        created_at: String(e.created_at),
        updated_at: String(e.updated_at),
        classes: clsList,
        subjects: subList
      };
    });
  },

  listExaminations: function (token) {
    const auth = Security.requireSession(token);
    const isDistrict = auth.user.role === 'SYSTEM_ADMIN' || auth.user.role === 'DISTRICT_FOCAL_PERSON';
    const rows = SheetRepository.readAll('Examinations')
      .filter(function (e) { return isDistrict || String(e.status) !== 'DRAFT'; })
      .reverse();
    return this.hydrateExams_(rows);
  },

  createExamination: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const examCode = String(payload.exam_code || '').trim().toUpperCase();
    const examTitle = String(payload.exam_title || '').trim();
    const examType = String(payload.exam_type || 'SENDUP').trim().toUpperCase();
    const academicSession = String(payload.academic_session || MasterDataService.getSetting_('active_academic_session', '2026-2027')).trim();
    const status = String(payload.status || 'DRAFT').trim().toUpperCase();
    if (!examCode || !examTitle) throw new Error('VALIDATION: Examination code and title are required.');
    const dup = SheetRepository.readAll('Examinations').find(function (e) {
      return String(e.exam_code).toUpperCase() === examCode;
    });
    if (dup) throw new Error('VALIDATION: Examination code already exists.');

    const rawClasses = Array.isArray(payload.classes) ? payload.classes : [];
    const rawSubjects = Array.isArray(payload.subjects) ? payload.subjects : [];
    if (rawClasses.length === 0 || rawSubjects.length === 0) {
      throw new Error('VALIDATION: Select applicable classes and subjects.');
    }

    const now = new Date().toISOString();
    const examId = 'EXM-' + Utilities.getUuid().slice(0, 10);
    const examRecord = {
      exam_id: examId,
      exam_code: examCode,
      exam_title: examTitle,
      exam_type: examType,
      academic_session: academicSession,
      start_date: String(payload.start_date || ''),
      end_date: String(payload.end_date || ''),
      submission_deadline: String(payload.submission_deadline || ''),
      status: status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
      created_by: auth.user.user_id,
      created_at: now,
      updated_at: now
    };
    SheetRepository.appendRow('Examinations', examRecord);

    rawClasses.forEach(function (item) {
      const cid = typeof item === 'string' ? item : String(item.class_id || '');
      if (cid) {
        SheetRepository.appendRow('Exam_Classes', {
          exam_class_id: 'EXC-' + Utilities.getUuid().slice(0, 10),
          exam_id: examId,
          class_id: cid,
          is_enabled: true
        });
      }
    });

    rawSubjects.forEach(function (s) {
      const maxMarks = Number(s.max_marks || 100);
      const passMarks = s.pass_percentage !== undefined ? Math.round((maxMarks * Number(s.pass_percentage)) / 100) : Number(s.pass_marks || 33);
      SheetRepository.appendRow('Exam_Subjects', {
        exam_subject_id: 'EXS-' + Utilities.getUuid().slice(0, 10),
        exam_id: examId,
        class_id: String(s.class_id || ''),
        subject_id: String(s.subject_id || ''),
        grading_mode: String(s.grading_mode || 'MARKS').toUpperCase() === 'PASS_FAIL' ? 'PASS_FAIL' : 'MARKS',
        max_marks: maxMarks,
        pass_marks: passMarks,
        is_enabled: true
      });
    });

    AuditNotificationService.log(auth.user, 'EXAM_CREATED', 'Examinations', examId, 'Created examination ' + examTitle, examRecord, ipHash);
    if (examRecord.status === 'ACTIVE') {
      AuditNotificationService.writeNotification({
        recipient_role: 'COLLEGE_CONTROLLER',
        title: 'New Examination Activated: ' + examTitle,
        message: 'Examination ' + examCode + ' is now active.',
        category: 'RESULT',
        reference_id: examId
      });
      AuditNotificationService.writeNotification({
        recipient_role: 'TEACHER',
        title: 'New Examination Activated: ' + examTitle,
        message: 'Examination ' + examCode + ' is open for marks entry.',
        category: 'RESULT',
        reference_id: examId
      });
    }
    return this.hydrateExams_([examRecord])[0];
  },

  updateExamination: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const examId = String(payload.exam_id || '').trim();
    const exams = SheetRepository.readAll('Examinations');
    const existing = exams.find(function (e) { return String(e.exam_id) === examId; });
    if (!existing) throw new Error('NOT_FOUND: Examination not found.');
    if ((existing.status === 'LOCKED' || existing.status === 'ARCHIVED') && MasterDataService.getSetting_('lock_approved_exams', 'true') !== 'false') {
      throw new Error('FORBIDDEN: Locked or archived examinations cannot be edited.');
    }
    const updates = {
      exam_code: String(payload.exam_code !== undefined ? payload.exam_code : existing.exam_code).trim().toUpperCase(),
      exam_title: String(payload.exam_title !== undefined ? payload.exam_title : existing.exam_title).trim(),
      exam_type: String(payload.exam_type !== undefined ? payload.exam_type : existing.exam_type).trim().toUpperCase(),
      academic_session: String(payload.academic_session !== undefined ? payload.academic_session : existing.academic_session).trim(),
      start_date: String(payload.start_date !== undefined ? payload.start_date : (existing.start_date || '')),
      end_date: String(payload.end_date !== undefined ? payload.end_date : (existing.end_date || '')),
      submission_deadline: String(payload.submission_deadline !== undefined ? payload.submission_deadline : (existing.submission_deadline || '')),
      updated_at: new Date().toISOString()
    };
    SheetRepository.updateRowByKey('Examinations', 'exam_id', examId, updates);
    AuditNotificationService.log(auth.user, 'EXAM_UPDATED', 'Examinations', examId, 'Updated examination ' + updates.exam_title, updates, ipHash);
    return this.hydrateExams_([Object.assign({}, existing, updates)])[0];
  },

  setExamStatus: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const examId = String(payload.exam_id || '').trim();
    const nextStatus = String(payload.status || '').trim().toUpperCase();
    const existing = SheetRepository.readAll('Examinations').find(function (e) { return String(e.exam_id) === examId; });
    if (!existing) throw new Error('NOT_FOUND: Examination not found.');
    SheetRepository.updateRowByKey('Examinations', 'exam_id', examId, { status: nextStatus, updated_at: new Date().toISOString() });
    AuditNotificationService.log(auth.user, 'EXAM_STATUS_CHANGED', 'Examinations', examId, 'Changed exam status to ' + nextStatus, { status: nextStatus }, ipHash);
    if (nextStatus === 'ACTIVE' && String(existing.status) !== 'ACTIVE') {
      AuditNotificationService.writeNotification({
        recipient_role: 'COLLEGE_CONTROLLER',
        title: 'Examination Activated: ' + existing.exam_title,
        message: existing.exam_code + ' is now open for marks entry and submission.',
        category: 'RESULT',
        reference_id: examId
      });
      AuditNotificationService.writeNotification({
        recipient_role: 'TEACHER',
        title: 'Examination Activated: ' + existing.exam_title,
        message: existing.exam_code + ' is now open for marks entry and submission.',
        category: 'RESULT',
        reference_id: examId
      });
    }
    return this.hydrateExams_([Object.assign({}, existing, { status: nextStatus })])[0];
  },

  getDistrictAnalytics: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const exams = SheetRepository.readAll('Examinations');
    const reqExamId = payload && payload.exam_id ? String(payload.exam_id) : '';
    let selectedExam = reqExamId
      ? exams.find(function (e) { return String(e.exam_id) === reqExamId; })
      : exams.slice().reverse().find(function (e) { return String(e.status) === 'ACTIVE'; }) || exams[exams.length - 1];
    const selectedExamId = selectedExam ? String(selectedExam.exam_id) : null;

    const colleges = SheetRepository.readAll('Colleges');
    const teachers = SheetRepository.readAll('Teachers').filter(function (t) { return t.is_active === true || String(t.is_active).toUpperCase() === 'TRUE'; });
    const students = SheetRepository.readAll('Students').filter(function (s) { return s.is_active === true || String(s.is_active).toUpperCase() === 'TRUE'; });
    const submissions = selectedExamId ? SheetRepository.readAll('College_Submissions').filter(function (s) { return String(s.exam_id) === selectedExamId; }) : [];
    const summaries = selectedExamId ? SheetRepository.readAll('College_Summary').filter(function (s) { return String(s.exam_id) === selectedExamId; }) : [];
    const subjectSummaries = selectedExamId ? SheetRepository.readAll('Subject_Summary').filter(function (s) { return String(s.exam_id) === selectedExamId; }) : [];
    const subjects = SheetRepository.readAll('Subjects');
    const classes = SheetRepository.readAll('Classes');

    const rankings = colleges.map(function (c, idx) {
      const cid = String(c.college_id);
      const sub = submissions.filter(function (s) { return String(s.college_id) === cid; }).pop();
      const colSums = summaries.filter(function (s) { return String(s.college_id) === cid; });
      const uniqueCol = selectedExamId ? ControllerService.computeUniqueStudents_(selectedExamId, cid, []) : { overall: 0 };
      const candidates = uniqueCol.overall > 0 ? uniqueCol.overall : colSums.reduce(function (acc, r) { return acc + Number(r.total_candidates || 0); }, 0);
      const appeared = colSums.reduce(function (acc, r) { return acc + Number(r.total_appeared || 0); }, 0);
      const absent = colSums.reduce(function (acc, r) { return acc + Number(r.total_absent || 0); }, 0);
      const passed = colSums.reduce(function (acc, r) { return acc + Number(r.total_passed || 0); }, 0);
      const failed = colSums.reduce(function (acc, r) { return acc + Number(r.total_failed || 0); }, 0);
      const pct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
      return {
        rank: idx + 1,
        college_id: cid,
        college_code: String(c.college_code),
        college_name: String(c.college_name),
        tehsil: String(c.tehsil || 'Sargodha'),
        gender_type: String(c.gender_type || 'BOYS'),
        is_active: c.is_active === true || String(c.is_active).toUpperCase() === 'TRUE',
        teachers_count: teachers.filter(function (t) { return String(t.college_id) === cid; }).length,
        students_count: students.filter(function (s) { return String(s.college_id) === cid; }).length,
        submission_id: sub ? String(sub.college_submission_id) : null,
        submission_status: sub ? String(sub.status) : 'NOT_SUBMITTED',
        workflow_status: sub ? AuditNotificationService.mapCollegeWorkflowStatus_(sub.workflow_status || sub.status) : 'NOT_SUBMITTED',
        version_no: sub ? Number(sub.version_no || 1) : 0,
        report_date: sub ? String(sub.report_date || '') : null,
        submitted_at: sub ? String(sub.submitted_at || '') : null,
        reviewed_at: sub && sub.reviewed_at ? String(sub.reviewed_at) : null,
        controller_note: sub ? String(sub.controller_note || '') : null,
        district_remarks: sub ? String(sub.district_remarks || '') : null,
        total_candidates: candidates,
        unique_registered_students: candidates,
        total_appeared: appeared,
        total_absent: absent,
        total_passed: passed,
        total_failed: failed,
        pass_percentage: pct
      };
    });

    const yearComparison = [1, 2].map(function (yr) {
      const classIds = classes.filter(function (cl) { return Number(cl.year_level) === yr; }).map(function (cl) { return String(cl.class_id); });
      const rows = summaries.filter(function (s) { return classIds.indexOf(String(s.class_id)) !== -1; });
      const appeared = rows.reduce(function (a, r) { return a + Number(r.total_appeared || 0); }, 0);
      const passed = rows.reduce(function (a, r) { return a + Number(r.total_passed || 0); }, 0);
      const cands = rows.reduce(function (a, r) { return a + Number(r.total_candidates || 0); }, 0);
      return {
        year_level: yr,
        label: yr === 1 ? 'First Year (HSSC-I)' : 'Second Year (HSSC-II)',
        colleges_reported: rows.length,
        total_candidates: cands,
        unique_registered_students: cands,
        total_appeared: appeared,
        total_absent: rows.reduce(function (a, r) { return a + Number(r.total_absent || 0); }, 0),
        total_passed: passed,
        total_failed: rows.reduce(function (a, r) { return a + Number(r.total_failed || 0); }, 0),
        pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0
      };
    });

    const users = SheetRepository.readAll('Users');
    const submissionHistory = submissions.slice().reverse().map(function (s) {
      const col = colleges.find(function (c) { return String(c.college_id) === String(s.college_id); }) || {};
      const ex = exams.find(function (e) { return String(e.exam_id) === String(s.exam_id); }) || {};
      const usr = users.find(function (u) { return String(u.user_id) === String(s.submitted_by); }) || {};
      const rankRow = rankings.find(function (r) { return r.college_id === String(s.college_id); }) || {};
      return {
        college_submission_id: String(s.college_submission_id),
        exam_id: String(s.exam_id),
        exam_title: String(ex.exam_title || s.exam_id),
        exam_code: String(ex.exam_code || ''),
        college_id: String(s.college_id),
        college_code: String(col.college_code || ''),
        college_name: String(col.college_name || s.college_id),
        tehsil: String(col.tehsil || 'Sargodha'),
        report_date: String(s.report_date || ''),
        submitted_by: String(s.submitted_by),
        submitted_by_name: String(usr.full_name || s.submitted_by),
        submitted_at: String(s.submitted_at),
        status: String(s.status),
        workflow_status: AuditNotificationService.mapCollegeWorkflowStatus_(s.workflow_status || s.status),
        controller_note: String(s.controller_note || ''),
        district_remarks: String(s.district_remarks || ''),
        reviewed_by: s.reviewed_by ? String(s.reviewed_by) : null,
        reviewed_at: s.reviewed_at ? String(s.reviewed_at) : null,
        version_no: Number(s.version_no || 1),
        unique_registered_students: Number(rankRow.unique_registered_students || 0),
        pass_percentage: Number(rankRow.pass_percentage || 0)
      };
    });

    const activeColleges = rankings.filter(function (r) { return r.is_active; }).length;
    const submittedCount = rankings.filter(function (r) { return r.submission_status !== 'NOT_SUBMITTED' && r.submission_status !== 'DRAFT'; }).length;

    return {
      selected_exam_id: selectedExamId,
      selected_exam_title: selectedExam ? String(selectedExam.exam_title) : null,
      active_academic_session: MasterDataService.getSetting_('active_academic_session', '2026-2027'),
      summary: {
        total_colleges: rankings.length,
        active_colleges: activeColleges,
        total_teachers: teachers.length,
        total_students: students.length,
        active_examinations: exams.filter(function (e) { return String(e.status) === 'ACTIVE'; }).length,
        submitted_colleges: submittedCount,
        pending_review_submissions: rankings.filter(function (r) { return r.submission_status === 'SUBMITTED'; }).length,
        approved_submissions: rankings.filter(function (r) { return r.submission_status === 'APPROVED'; }).length,
        returned_submissions: rankings.filter(function (r) { return r.submission_status === 'RETURNED'; }).length,
        not_submitted_colleges: Math.max(0, activeColleges - submittedCount),
        district_pass_percentage: 0
      },
      college_rankings: rankings,
      subject_performance: subjectSummaries.map(function (ss) {
        const sub = subjects.find(function (s) { return String(s.subject_id) === String(ss.subject_id); }) || {};
        const cls = classes.find(function (c) { return String(c.class_id) === String(ss.class_id); }) || {};
        const appeared = Number(ss.appeared || 0);
        const passed = Number(ss.passed || 0);
        return {
          subject_id: String(ss.subject_id),
          subject_code: String(sub.subject_code || ''),
          subject_name: String(sub.subject_name || ss.subject_id),
          class_name: String(cls.class_name || ''),
          year_level: Number(cls.year_level || 1),
          total_registered: Number(ss.total_registered || 0),
          appeared: appeared,
          absent: Number(ss.absent || 0),
          passed: passed,
          failed: Number(ss.failed || 0),
          pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0,
          colleges_reported: 1
        };
      }),
      year_comparison: yearComparison,
      submission_history: submissionHistory,
      notifications: SheetRepository.readAll('Notifications').filter(function (n) {
        return String(n.recipient_user_id) === auth.user.user_id || String(n.recipient_role) === auth.user.role;
      }).reverse().slice(0, 15)
    };
  },

  getSubmissionDetail: function (token, payload) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON', 'COLLEGE_CONTROLLER']);
    const submissionId = String((payload && payload.submission_id) || '').trim();
    const sub = SheetRepository.readAll('College_Submissions').find(function (s) {
      return String(s.college_submission_id) === submissionId;
    });
    if (!sub) throw new Error('NOT_FOUND: College submission not found.');
    const collegeId = Security.enforceCollegeScope(auth.user, String(sub.college_id)) || String(sub.college_id);
    const exam = SheetRepository.readAll('Examinations').find(function (e) { return String(e.exam_id) === String(sub.exam_id); });
    const college = SheetRepository.readAll('Colleges').find(function (c) { return String(c.college_id) === collegeId; });
    if (!exam || !college) throw new Error('NOT_FOUND: Examination or college not found.');

    const liveReport = ControllerService.buildConsolidationReport_(exam, college, collegeId);
    let report = liveReport;
    let isHistorical = false;
    if (sub.snapshot_json && String(sub.snapshot_json).trim().length > 2) {
      try {
        const snap = JSON.parse(String(sub.snapshot_json));
        report = Object.assign({}, liveReport, snap, {
          latest_submission: liveReport.latest_submission,
          submission_history: liveReport.submission_history,
          district_reviews: liveReport.district_reviews,
          audit_trail: liveReport.audit_trail
        });
        isHistorical = true;
      } catch (e) {
        isHistorical = false;
      }
    }

    const submitter = SheetRepository.readAll('Users').find(function (u) {
      return String(u.user_id) === String(sub.submitted_by);
    }) || {};

    return {
      submission: Object.assign({}, sub, {
        submitted_by_name: String(submitter.full_name || sub.submitted_by),
        workflow_status: AuditNotificationService.mapCollegeWorkflowStatus_(sub.workflow_status || sub.status),
        district_remarks: String(sub.district_remarks || ''),
        is_historical_snapshot: isHistorical
      }),
      report: report,
      audit_trail: liveReport.audit_trail || []
    };
  },

  reviewSubmission: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, ['SYSTEM_ADMIN', 'DISTRICT_FOCAL_PERSON']);
    const submissionId = String(payload.submission_id || '').trim();
    const rawDecision = String(payload.decision || '').trim().toUpperCase();
    const remarks = String(payload.remarks || '').trim();
    let decision = '';
    if (rawDecision === 'APPROVED' || rawDecision === 'DISTRICT_ACCEPTED') decision = 'APPROVED';
    else if (rawDecision === 'RETURNED' || rawDecision === 'DISTRICT_RETURNED') decision = 'RETURNED';
    else throw new Error('VALIDATION: Decision must be APPROVED or RETURNED.');

    if (decision === 'RETURNED' && remarks.length < 3) {
      throw new Error('VALIDATION: Remarks are required when returning a submission.');
    }

    const sub = SheetRepository.readAll('College_Submissions').find(function (s) {
      return String(s.college_submission_id) === submissionId;
    });
    if (!sub) throw new Error('NOT_FOUND: College submission not found.');
    if (String(sub.status) === 'APPROVED') {
      throw new Error('FORBIDDEN: Accepted district submissions are preserved as final historical records.');
    }

    const wfStatus = decision === 'APPROVED' ? 'DISTRICT_ACCEPTED' : 'DISTRICT_RETURNED';
    const now = new Date().toISOString();
    SheetRepository.updateRowByKey('College_Submissions', 'college_submission_id', submissionId, {
      status: decision,
      workflow_status: wfStatus,
      district_remarks: remarks,
      reviewed_by: auth.user.user_id,
      reviewed_at: now
    });
    const review = {
      review_id: 'REV-' + Utilities.getUuid().slice(0, 10),
      college_submission_id: submissionId,
      exam_id: sub.exam_id,
      college_id: sub.college_id,
      reviewer_user_id: auth.user.user_id,
      decision: decision,
      workflow_status: wfStatus,
      remarks: remarks,
      reviewed_at: now
    };
    SheetRepository.appendRow('District_Reviews', review);
    AuditNotificationService.log(
      auth.user,
      decision === 'APPROVED' ? 'COLLEGE_SUBMISSION_ACCEPTED' : 'COLLEGE_SUBMISSION_RETURNED',
      'College_Submissions',
      submissionId,
      'District Focal Person marked submission ' + submissionId + ' as ' + wfStatus,
      { remarks: remarks, workflow_status: wfStatus, college_id: String(sub.college_id), exam_id: String(sub.exam_id) },
      ipHash
    );
    return review;
  }
};
