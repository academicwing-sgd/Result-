/**
 * Comprehensive Role-Scoped Reporting & Analytics Service (Stage 8) for GAS_BACKEND.
 */
const ReportService = {
  canonTeacherStatus_: function (raw) {
    const s = String(raw || 'NOT_STARTED').toUpperCase();
    if (s === 'SUBMITTED' || s === 'TEACHER_SUBMITTED') return 'TEACHER_SUBMITTED';
    if (s === 'RETURNED' || s === 'CONTROLLER_RETURNED') return 'CONTROLLER_RETURNED';
    if (s === 'APPROVED' || s === 'CONTROLLER_APPROVED') return 'CONTROLLER_APPROVED';
    if (s === 'DRAFT') return 'DRAFT';
    return s;
  },

  canonDistrictStatus_: function (raw) {
    const s = String(raw || 'NOT_SUBMITTED').toUpperCase();
    if (s === 'APPROVED' || s === 'DISTRICT_ACCEPTED') return 'DISTRICT_ACCEPTED';
    if (s === 'RETURNED' || s === 'DISTRICT_RETURNED') return 'DISTRICT_RETURNED';
    if (s === 'SUBMITTED' || s === 'DISTRICT_SUBMITTED') return 'DISTRICT_SUBMITTED';
    return s;
  },

  inDateRange_: function (isoDate, from, to) {
    if (!from && !to) return true;
    if (!isoDate) return false;
    const d = String(isoDate).slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  },

  generate: function (token, payload) {
    const auth = Security.requireSession(token, [
      'SYSTEM_ADMIN',
      'DISTRICT_FOCAL_PERSON',
      'COLLEGE_CONTROLLER',
      'TEACHER'
    ]);
    const user = auth.user;
    const role = String(user.role);
    const isDistrict = role === 'SYSTEM_ADMIN' || role === 'DISTRICT_FOCAL_PERSON';
    const isController = role === 'COLLEGE_CONTROLLER';
    const isTeacher = role === 'TEACHER';
    const scope = isTeacher ? 'TEACHER' : (isController ? 'COLLEGE' : 'DISTRICT');

    const allTeachers = SheetRepository.readAll('Teachers');
    let ownTeacherId = null;
    let ownCollegeId = user.college_id ? String(user.college_id) : null;

    if (isTeacher) {
      const ownT = allTeachers.find(function (t) { return String(t.user_id) === String(user.user_id); });
      if (!ownT) throw new Error('FORBIDDEN: Teacher profile not found.');
      ownTeacherId = String(ownT.teacher_id);
      ownCollegeId = String(ownT.college_id);
    }

    if (isController && !ownCollegeId) {
      throw new Error('FORBIDDEN: College Controller account is missing college linkage.');
    }

    const p = payload || {};
    const reqExamId = p.exam_id ? String(p.exam_id).trim() : '';
    const reqCollegeId = p.college_id ? String(p.college_id).trim() : '';
    const reqTehsil = p.tehsil ? String(p.tehsil).trim() : '';
    const reqClassId = p.class_id ? String(p.class_id).trim() : '';
    const reqSubjectId = p.subject_id ? String(p.subject_id).trim() : '';
    const reqTeacherId = p.teacher_id ? String(p.teacher_id).trim() : '';
    const reqStatus = p.status ? String(p.status).trim().toUpperCase() : '';
    const reqDateFrom = p.date_from ? String(p.date_from).trim() : '';
    const reqDateTo = p.date_to ? String(p.date_to).trim() : '';

    if ((isController || isTeacher) && reqCollegeId && reqCollegeId !== ownCollegeId) {
      throw new Error('FORBIDDEN: Cannot access reports for another college.');
    }
    if (isTeacher && reqTeacherId && reqTeacherId !== ownTeacherId) {
      throw new Error('FORBIDDEN: Teachers can only view their own reporting records.');
    }
    if (isController && reqTeacherId) {
      const targetT = allTeachers.find(function (t) { return String(t.teacher_id) === reqTeacherId; });
      if (!targetT || String(targetT.college_id) !== ownCollegeId) {
        throw new Error('FORBIDDEN: Selected teacher does not belong to your college.');
      }
    }

    const effectiveCollegeId = isDistrict ? reqCollegeId : (ownCollegeId || '');
    const effectiveTeacherId = isTeacher ? (ownTeacherId || '') : reqTeacherId;

    const depSheets = isTeacher
      ? [
          'Examinations', 'Colleges', 'Classes', 'Subjects', 'Users', 'Teachers',
          'Teacher_Assignments', 'Teacher_Submissions', 'Result_Entries',
          'College_Submissions', 'Students'
        ]
      : [
          'Examinations', 'Colleges', 'Classes', 'Subjects', 'Users', 'Teachers',
          'Teacher_Assignments', 'Teacher_Submissions', 'Result_Entries',
          'College_Submissions', 'Students', 'Form_Templates',
          'Form_Assignments', 'Form_Submissions'
        ];
    const cacheKeyParts = [
      scope,
      String(user.user_id),
      ownCollegeId || '',
      ownTeacherId || '',
      reqExamId,
      effectiveCollegeId,
      reqTehsil.toLowerCase(),
      reqClassId,
      reqSubjectId,
      effectiveTeacherId,
      reqStatus,
      reqDateFrom,
      reqDateTo
    ];

    return SheetRepository.cachedPayload('RPT_GEN', cacheKeyParts, depSheets, 60, function () {
      SheetRepository.prefetch(depSheets);

      const allExams = SheetRepository.readAll('Examinations').slice().sort(function (a, b) {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
    const examMap = {};
    allExams.forEach(function (e) { examMap[String(e.exam_id)] = e; });

    const allColleges = SheetRepository.readAll('Colleges').slice().sort(function (a, b) {
      return String(a.college_name || '').localeCompare(String(b.college_name || ''));
    });
    const collegeMap = {};
    allColleges.forEach(function (c) { collegeMap[String(c.college_id)] = c; });

    const allClasses = SheetRepository.readAll('Classes').slice().sort(function (a, b) {
      const yd = (Number(a.year_level) || 1) - (Number(b.year_level) || 1);
      return yd !== 0 ? yd : String(a.class_name || '').localeCompare(String(b.class_name || ''));
    });
    const classMap = {};
    allClasses.forEach(function (c) { classMap[String(c.class_id)] = c; });

    const allSubjects = SheetRepository.readAll('Subjects').slice().sort(function (a, b) {
      return String(a.subject_name || '').localeCompare(String(b.subject_name || ''));
    });
    const subjectMap = {};
    allSubjects.forEach(function (s) { subjectMap[String(s.subject_id)] = s; });

    const allUsers = SheetRepository.readAll('Users');
    const userMap = {};
    allUsers.forEach(function (u) { userMap[String(u.user_id)] = u; });

    const teacherList = allTeachers.map(function (t) {
      const u = userMap[String(t.user_id)] || {};
      return {
        teacher_id: String(t.teacher_id),
        user_id: String(t.user_id),
        full_name: String(u.full_name || t.teacher_id),
        college_id: String(t.college_id),
        designation: String(t.designation || ''),
        is_active: SheetRepository.isTrue(t.is_active)
      };
    });
    const teacherMap = {};
    teacherList.forEach(function (t) { teacherMap[t.teacher_id] = t; });

    let selectedExamRow = null;
    if (reqExamId && reqExamId !== 'ALL') {
      selectedExamRow = examMap[reqExamId] || null;
    } else if (!reqExamId) {
      selectedExamRow = allExams.find(function (e) { return String(e.status) === 'ACTIVE'; }) || allExams[0] || null;
    }
    const effectiveExamId = selectedExamRow ? String(selectedExamRow.exam_id) : '';

    const authorizedColleges = isDistrict
      ? allColleges.filter(function (c) { return SheetRepository.isTrue(c.is_active); })
      : allColleges.filter(function (c) { return String(c.college_id) === ownCollegeId; });

    const authorizedTeachers = teacherList.filter(function (t) {
      if (isTeacher) return t.teacher_id === ownTeacherId;
      if (isController) return t.college_id === ownCollegeId;
      if (effectiveCollegeId) return t.college_id === effectiveCollegeId;
      return true;
    }).sort(function (a, b) { return a.full_name.localeCompare(b.full_name); });

    const tehsilSet = {};
    authorizedColleges.forEach(function (c) {
      if (c.tehsil) tehsilSet[String(c.tehsil)] = true;
    });

    const filterOptions = {
      exams: allExams.map(function (e) {
        return {
          exam_id: String(e.exam_id),
          exam_code: String(e.exam_code),
          exam_title: String(e.exam_title),
          exam_type: String(e.exam_type),
          academic_session: String(e.academic_session),
          status: String(e.status)
        };
      }),
      colleges: authorizedColleges.map(function (c) {
        return {
          college_id: String(c.college_id),
          college_code: String(c.college_code),
          college_name: String(c.college_name),
          tehsil: String(c.tehsil || '')
        };
      }),
      tehsils: Object.keys(tehsilSet).sort(),
      classes: allClasses.map(function (c) {
        return {
          class_id: String(c.class_id),
          class_code: String(c.class_code),
          class_name: String(c.class_name),
          year_level: Number(c.year_level) === 2 ? 2 : 1
        };
      }),
      subjects: allSubjects.map(function (s) {
        return {
          subject_id: String(s.subject_id),
          subject_code: String(s.subject_code),
          subject_name: String(s.subject_name)
        };
      }),
      teachers: authorizedTeachers.map(function (t) {
        return {
          teacher_id: t.teacher_id,
          user_id: t.user_id,
          full_name: t.full_name,
          college_id: t.college_id,
          designation: t.designation
        };
      }),
      statuses: [
        'DRAFT',
        'TEACHER_SUBMITTED',
        'CONTROLLER_RETURNED',
        'CONTROLLER_APPROVED',
        'DISTRICT_SUBMITTED',
        'DISTRICT_RETURNED',
        'DISTRICT_ACCEPTED',
        'NOT_SUBMITTED'
      ]
    };

    const allAssignments = SheetRepository.readAll('Teacher_Assignments').filter(function (a) {
      return SheetRepository.isTrue(a.is_active);
    });
    const allTeacherSubs = SheetRepository.readAll('Teacher_Submissions');
    const allResultEntries = SheetRepository.readAll('Result_Entries');
    const allCollegeSubs = SheetRepository.readAll('College_Submissions').slice().sort(function (a, b) {
      return String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
    });
    const allStudents = SheetRepository.readAll('Students').filter(function (st) {
      return SheetRepository.isTrue(st.is_active);
    });
    const studentMap = {};
    allStudents.forEach(function (st) { studentMap[String(st.student_id)] = st; });

    const graceByKey = {};
    ControllerService.readGraceMarksSafe_().forEach(function (gm) {
      const gVal = Math.max(0, Math.min(3, Number(gm.grace_marks) || 0));
      if (gVal <= 0) return;
      graceByKey[[gm.exam_id, gm.college_id, gm.student_id, gm.subject_id].join('|')] = gVal;
    });

    const matchesCollegeAndTehsil = function (cid) {
      if (effectiveCollegeId && cid !== effectiveCollegeId) return false;
      if (reqTehsil) {
        const col = collegeMap[cid];
        if (!col || String(col.tehsil || '').toLowerCase() !== reqTehsil.toLowerCase()) return false;
      }
      return true;
    };

    const filteredEntries = allResultEntries.filter(function (r) {
      if (!matchesCollegeAndTehsil(String(r.college_id))) return false;
      if (effectiveExamId && String(r.exam_id) !== effectiveExamId) return false;
      if (reqClassId && String(r.class_id) !== reqClassId) return false;
      if (reqSubjectId && String(r.subject_id) !== reqSubjectId) return false;
      if (effectiveTeacherId && String(r.teacher_id) !== effectiveTeacherId) return false;
      if (!ReportService.inDateRange_(String(r.updated_at || ''), reqDateFrom, reqDateTo)) return false;
      return true;
    });

    const subById = {};
    const subByComposite = {};
    allTeacherSubs.forEach(function (s) {
      subById[String(s.submission_id)] = s;
      const key = [s.exam_id, s.college_id, s.class_id, s.subject_id, s.teacher_id].join('|');
      subByComposite[key] = s;
    });

    const filteredTeacherSubs = allTeacherSubs.filter(function (s) {
      if (!matchesCollegeAndTehsil(String(s.college_id))) return false;
      if (effectiveExamId && String(s.exam_id) !== effectiveExamId) return false;
      if (reqClassId && String(s.class_id) !== reqClassId) return false;
      if (reqSubjectId && String(s.subject_id) !== reqSubjectId) return false;
      if (effectiveTeacherId && String(s.teacher_id) !== effectiveTeacherId) return false;
      const canon = ReportService.canonTeacherStatus_(s.workflow_status || s.status);
      if (reqStatus && canon !== reqStatus) return false;
      if (!ReportService.inDateRange_(String(s.submitted_at || s.updated_at || ''), reqDateFrom, reqDateTo)) return false;
      return true;
    });

    const marksByComposite = {};
    const graceLiftBySubKey = {};
    filteredEntries.forEach(function (r) {
      if (SheetRepository.isTrue(r.is_absent) || r.marks_obtained === null || r.marks_obtained === undefined || r.marks_obtained === '') return;
      const rawMarks = Number(r.marks_obtained);
      const maxMarks = Number(r.max_marks || 100);
      const passMarks = Number(r.pass_marks || 33);
      const grace = graceByKey[[r.exam_id, r.college_id, r.student_id, r.subject_id].join('|')] || 0;
      const finalMarks = grace > 0 ? Math.min(maxMarks, Number((rawMarks + grace).toFixed(2))) : rawMarks;
      const key = [r.exam_id, r.college_id, r.class_id, r.subject_id, r.teacher_id].join('|');
      if (!marksByComposite[key]) marksByComposite[key] = [];
      marksByComposite[key].push(finalMarks);
      if (grace > 0 && rawMarks < passMarks && finalMarks >= passMarks) {
        const liftKey = r.submission_id ? ('sub:' + String(r.submission_id)) : key;
        graceLiftBySubKey[liftKey] = (graceLiftBySubKey[liftKey] || 0) + 1;
      }
    });

    const subjectPerformance = filteredTeacherSubs.map(function (s) {
      const eid = String(s.exam_id);
      const cid = String(s.college_id);
      const clsid = String(s.class_id);
      const sid = String(s.subject_id);
      const tid = String(s.teacher_id);
      const exam = examMap[eid] || {};
      const col = collegeMap[cid] || {};
      const cls = classMap[clsid] || {};
      const sub = subjectMap[sid] || {};
      const tch = teacherMap[tid] || {};
      const compKey = [eid, cid, clsid, sid, tid].join('|');
      const marksArr = marksByComposite[compKey] || [];
      const sumMarks = marksArr.reduce(function (a, b) { return a + b; }, 0);
      const avgMarks = marksArr.length > 0 ? Number((sumMarks / marksArr.length).toFixed(2)) : null;

      const appearedCount = Number(s.appeared_count || 0);
      const lifted = (graceLiftBySubKey['sub:' + String(s.submission_id)] || 0) + (graceLiftBySubKey[compKey] || 0);
      const adjPassed = Math.min(appearedCount, Number(s.passed_count || 0) + lifted);
      const adjFailed = Math.max(0, Number(s.failed_count || 0) - lifted);
      const adjPassPct = appearedCount > 0 ? Number(((adjPassed / appearedCount) * 100).toFixed(2)) : Number(s.pass_percentage || 0);

      return {
        exam_id: eid,
        exam_title: String(exam.exam_title || eid),
        college_id: cid,
        college_name: String(col.college_name || cid),
        class_id: clsid,
        class_name: String(cls.class_name || clsid),
        year_level: Number(cls.year_level) === 2 ? 2 : 1,
        subject_id: sid,
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || sid),
        teacher_id: tid,
        teacher_name: String(tch.full_name || tid),
        submission_id: String(s.submission_id),
        workflow_status: ReportService.canonTeacherStatus_(s.workflow_status || s.status),
        total_students: Number(s.total_students || 0),
        appeared: appearedCount,
        absent: Number(s.absent_count || 0),
        passed: adjPassed,
        failed: adjFailed,
        pass_percentage: adjPassPct,
        average_marks: avgMarks,
        highest_marks: marksArr.length > 0 ? Math.max.apply(null, marksArr) : null,
        lowest_marks: marksArr.length > 0 ? Math.min.apply(null, marksArr) : null,
        submitted_at: s.submitted_at ? String(s.submitted_at) : null,
        version_no: Number(s.version_no || 1),
        remarks: String(s.controller_remarks || '')
      };
    }).sort(function (a, b) {
      return (a.year_level - b.year_level) || a.subject_name.localeCompare(b.subject_name);
    });

    const firstYearSubjects = subjectPerformance.filter(function (s) { return s.year_level === 1; });
    const secondYearSubjects = subjectPerformance.filter(function (s) { return s.year_level === 2; });

    const targetExamIds = effectiveExamId
      ? [effectiveExamId]
      : allExams.slice(0, 3).map(function (e) { return String(e.exam_id); });

    const teacherProgress = [];
    targetExamIds.forEach(function (eid) {
      const exam = examMap[eid] || {};
      allAssignments.forEach(function (a) {
        const cid = String(a.college_id);
        const tid = String(a.teacher_id);
        const clsid = String(a.class_id);
        const sid = String(a.subject_id);
        if (!matchesCollegeAndTehsil(cid)) return;
        if (effectiveTeacherId && tid !== effectiveTeacherId) return;
        if (reqClassId && clsid !== reqClassId) return;
        if (reqSubjectId && sid !== reqSubjectId) return;

        const key = [eid, cid, clsid, sid, tid].join('|');
        const subRow = subByComposite[key];
        const wfStatus = subRow ? ReportService.canonTeacherStatus_(subRow.workflow_status || subRow.status) : 'NOT_SUBMITTED';
        if (reqStatus && wfStatus !== reqStatus) return;
        if (subRow && !ReportService.inDateRange_(String(subRow.submitted_at || subRow.updated_at || ''), reqDateFrom, reqDateTo)) return;
        if (!subRow && (reqDateFrom || reqDateTo)) return;

        const col = collegeMap[cid] || {};
        const cls = classMap[clsid] || {};
        const sub = subjectMap[sid] || {};
        const tch = teacherMap[tid] || {};

        teacherProgress.push({
          assignment_id: String(a.assignment_id),
          teacher_id: tid,
          teacher_name: String(tch.full_name || tid),
          designation: String(tch.designation || 'Teacher'),
          college_id: cid,
          college_name: String(col.college_name || cid),
          exam_id: eid,
          exam_title: String(exam.exam_title || eid),
          class_id: clsid,
          class_name: String(cls.class_name || clsid),
          year_level: Number(cls.year_level) === 2 ? 2 : 1,
          subject_id: sid,
          subject_code: String(sub.subject_code || ''),
          subject_name: String(sub.subject_name || sid),
          submission_id: subRow ? String(subRow.submission_id) : null,
          workflow_status: wfStatus,
          total_students: subRow ? Number(subRow.total_students || 0) : 0,
          appeared: subRow ? Number(subRow.appeared_count || 0) : 0,
          absent: subRow ? Number(subRow.absent_count || 0) : 0,
          passed: subRow ? Number(subRow.passed_count || 0) : 0,
          failed: subRow ? Number(subRow.failed_count || 0) : 0,
          pass_percentage: subRow ? Number(subRow.pass_percentage || 0) : 0,
          submitted_at: subRow && subRow.submitted_at ? String(subRow.submitted_at) : null,
          reviewed_at: subRow && subRow.reviewed_at ? String(subRow.reviewed_at) : null,
          remarks: subRow ? String(subRow.controller_remarks || '') : '',
          version_no: subRow ? Number(subRow.version_no || 1) : 0
        });
      });
    });

    const studentResults = [];
    filteredEntries.forEach(function (r) {
      const compKey = [r.exam_id, r.college_id, r.class_id, r.subject_id, r.teacher_id].join('|');
      const subRow = (r.submission_id ? subById[String(r.submission_id)] : null) || subByComposite[compKey];
      const subStatus = subRow ? ReportService.canonTeacherStatus_(subRow.workflow_status || subRow.status) : 'DRAFT';
      if (reqStatus && subStatus !== reqStatus) return;

      const st = studentMap[String(r.student_id)] || {};
      const exam = examMap[String(r.exam_id)] || {};
      const col = collegeMap[String(r.college_id)] || {};
      const cls = classMap[String(r.class_id)] || {};
      const sub = subjectMap[String(r.subject_id)] || {};
      const tch = teacherMap[String(r.teacher_id)] || {};
      const absent = SheetRepository.isTrue(r.is_absent);
      const rawMarks = (absent || r.marks_obtained === null || r.marks_obtained === undefined || r.marks_obtained === '') ? null : Number(r.marks_obtained);
      const maxMarks = Number(r.max_marks || 100);
      const passMarks = Number(r.pass_marks || 33);
      const grace = (!absent && rawMarks !== null)
        ? (graceByKey[[r.exam_id, r.college_id, r.student_id, r.subject_id].join('|')] || 0)
        : 0;
      const finalMarks = (rawMarks !== null && grace > 0)
        ? Math.min(maxMarks, Number((rawMarks + grace).toFixed(2)))
        : rawMarks;
      const computedStatus = absent
        ? 'ABSENT'
        : ((finalMarks !== null && grace > 0) ? (finalMarks >= passMarks ? 'PASS' : 'FAIL') : String(r.computed_status || 'FAIL'));

      const rowOut = {
        result_id: String(r.result_id),
        exam_id: String(r.exam_id),
        exam_title: String(exam.exam_title || r.exam_id),
        college_id: String(r.college_id),
        college_name: String(col.college_name || r.college_id),
        class_id: String(r.class_id),
        class_name: String(cls.class_name || r.class_id),
        year_level: Number(cls.year_level) === 2 ? 2 : 1,
        subject_id: String(r.subject_id),
        subject_code: String(sub.subject_code || ''),
        subject_name: String(sub.subject_name || r.subject_id),
        teacher_id: String(r.teacher_id),
        teacher_name: String(tch.full_name || r.teacher_id),
        student_id: String(r.student_id),
        roll_no: String(st.roll_no || r.student_id),
        student_name: String(st.student_name || 'Unknown Student'),
        father_name: String(st.father_name || ''),
        marks_obtained: finalMarks,
        max_marks: maxMarks,
        pass_marks: passMarks,
        is_absent: absent,
        computed_status: computedStatus,
        teacher_remark: String(r.teacher_remark || ''),
        submission_status: subStatus,
        updated_at: String(r.updated_at || '')
      };
      if (grace > 0) {
        rowOut.original_marks = rawMarks;
        rowOut.grace_marks = grace;
        rowOut.has_grace_marks = true;
      }
      studentResults.push(rowOut);
    });
    studentResults.sort(function (a, b) { return a.roll_no.localeCompare(b.roll_no); });

    const computeUniqueForColleges = function (collegeIdFilter) {
      let year1 = 0;
      let year2 = 0;
      const seen = {};
      allStudents.forEach(function (st) {
        const cid = String(st.college_id);
        if (!matchesCollegeAndTehsil(cid)) return;
        if (collegeIdFilter && !collegeIdFilter[cid]) return;
        if (reqClassId && String(st.class_id) !== reqClassId) return;
        const sid = String(st.student_id);
        if (seen[sid]) return;
        seen[sid] = true;
        const cls = classMap[String(st.class_id)] || {};
        if (Number(cls.year_level) === 2) year2 += 1;
        else year1 += 1;
      });
      return { total: Object.keys(seen).length, year1: year1, year2: year2 };
    };

    const teacherSeen = {};
    if (isTeacher) {
      filteredEntries.forEach(function (r) { teacherSeen[String(r.student_id)] = true; });
    }
    const uniqueScopeCounts = isTeacher
      ? { total: Object.keys(teacherSeen).length, year1: 0, year2: 0 }
      : computeUniqueForColleges(null);

    const collegePerformance = [];
    if (isDistrict) {
      const latestColSub = {};
      allCollegeSubs.forEach(function (cs) {
        if (effectiveExamId && String(cs.exam_id) !== effectiveExamId) return;
        const cid = String(cs.college_id);
        if (!latestColSub[cid]) latestColSub[cid] = cs;
      });

      authorizedColleges.forEach(function (c) {
        const cid = String(c.college_id);
        if (!matchesCollegeAndTehsil(cid)) return;

        const colSubRows = subjectPerformance.filter(function (sp) { return sp.college_id === cid; });
        const colAssigns = allAssignments.filter(function (a) { return String(a.college_id) === cid; });
        const cs = latestColSub[cid];
        const districtStatus = cs ? ReportService.canonDistrictStatus_(cs.workflow_status || cs.status) : 'NOT_SUBMITTED';

        if (reqStatus && ['DISTRICT_SUBMITTED', 'DISTRICT_RETURNED', 'DISTRICT_ACCEPTED', 'NOT_SUBMITTED'].indexOf(reqStatus) !== -1 && districtStatus !== reqStatus) {
          return;
        }

        const cFilter = {};
        cFilter[cid] = true;
        const uCounts = computeUniqueForColleges(cFilter);
        const appeared = colSubRows.reduce(function (s, r) { return s + r.appeared; }, 0);
        const absent = colSubRows.reduce(function (s, r) { return s + r.absent; }, 0);
        const passed = colSubRows.reduce(function (s, r) { return s + r.passed; }, 0);
        const failed = colSubRows.reduce(function (s, r) { return s + r.failed; }, 0);
        const passPct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
        const approvedSubjects = colSubRows.filter(function (r) { return r.workflow_status === 'CONTROLLER_APPROVED'; }).length;

        collegePerformance.push({
          rank: 0,
          college_id: cid,
          college_code: String(c.college_code),
          college_name: String(c.college_name),
          tehsil: String(c.tehsil || ''),
          unique_registered_students: uCounts.total,
          first_year_students: uCounts.year1,
          second_year_students: uCounts.year2,
          appeared: appeared,
          absent: absent,
          passed: passed,
          failed: failed,
          pass_percentage: passPct,
          approved_subjects: approvedSubjects,
          total_assigned_subjects: colAssigns.length,
          district_status: districtStatus,
          submission_ref: cs ? String(cs.college_submission_id) : null,
          submitted_at: cs && cs.submitted_at ? String(cs.submitted_at) : null
        });
      });

      collegePerformance.sort(function (a, b) {
        return (b.pass_percentage - a.pass_percentage) || (b.appeared - a.appeared) || a.college_name.localeCompare(b.college_name);
      });
      collegePerformance.forEach(function (row, idx) { row.rank = idx + 1; });
    }

    const sumSubs = function (rows) {
      const appeared = rows.reduce(function (acc, r) { return acc + r.appeared; }, 0);
      const absent = rows.reduce(function (acc, r) { return acc + r.absent; }, 0);
      const passed = rows.reduce(function (acc, r) { return acc + r.passed; }, 0);
      const failed = rows.reduce(function (acc, r) { return acc + r.failed; }, 0);
      return {
        appeared: appeared,
        absent: absent,
        passed: passed,
        failed: failed,
        pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0
      };
    };

    const y1Agg = sumSubs(firstYearSubjects);
    const y2Agg = sumSubs(secondYearSubjects);

    const subjCompMap = {};
    subjectPerformance.forEach(function (sp) {
      if (!subjCompMap[sp.subject_id]) {
        subjCompMap[sp.subject_id] = {
          subject_id: sp.subject_id,
          subject_name: sp.subject_name,
          subject_code: sp.subject_code,
          y1App: 0,
          y1Pass: 0,
          y2App: 0,
          y2Pass: 0
        };
      }
      if (sp.year_level === 1) {
        subjCompMap[sp.subject_id].y1App += sp.appeared;
        subjCompMap[sp.subject_id].y1Pass += sp.passed;
      } else {
        subjCompMap[sp.subject_id].y2App += sp.appeared;
        subjCompMap[sp.subject_id].y2Pass += sp.passed;
      }
    });

    const tY1Seen = {};
    const tY2Seen = {};
    if (isTeacher) {
      filteredEntries.forEach(function (e) {
        const cls = classMap[String(e.class_id)] || {};
        if (Number(cls.year_level) === 2) tY2Seen[String(e.student_id)] = true;
        else tY1Seen[String(e.student_id)] = true;
      });
    }

    const yearComparison = {
      first_year: {
        label: 'First Year (HSSC-I)',
        unique_students: isTeacher ? Object.keys(tY1Seen).length : uniqueScopeCounts.year1,
        subject_entries: firstYearSubjects.length,
        appeared: y1Agg.appeared,
        absent: y1Agg.absent,
        passed: y1Agg.passed,
        failed: y1Agg.failed,
        pass_percentage: y1Agg.pass_percentage
      },
      second_year: {
        label: 'Second Year (HSSC-II)',
        unique_students: isTeacher ? Object.keys(tY2Seen).length : uniqueScopeCounts.year2,
        subject_entries: secondYearSubjects.length,
        appeared: y2Agg.appeared,
        absent: y2Agg.absent,
        passed: y2Agg.passed,
        failed: y2Agg.failed,
        pass_percentage: y2Agg.pass_percentage
      },
      by_subject: Object.keys(subjCompMap).map(function (k) {
        const x = subjCompMap[k];
        return {
          subject_id: x.subject_id,
          subject_name: x.subject_name,
          subject_code: x.subject_code,
          first_year_pass_pct: x.y1App > 0 ? Number(((x.y1Pass / x.y1App) * 100).toFixed(1)) : 0,
          second_year_pass_pct: x.y2App > 0 ? Number(((x.y2Pass / x.y2App) * 100).toFixed(1)) : 0,
          first_year_appeared: x.y1App,
          second_year_appeared: x.y2App
        };
      })
    };

    const examHistory = isTeacher ? [] : allExams.map(function (e) {
      const eid = String(e.exam_id);
      const colSubs = allCollegeSubs.filter(function (cs) {
        return String(cs.exam_id) === eid && matchesCollegeAndTehsil(String(cs.college_id));
      });
      const seenLatest = {};
      colSubs.forEach(function (cs) {
        const cid = String(cs.college_id);
        if (!seenLatest[cid]) seenLatest[cid] = cs;
      });
      const latestArr = Object.keys(seenLatest).map(function (k) { return seenLatest[k]; });
      const tSubs = allTeacherSubs.filter(function (ts) {
        return String(ts.exam_id) === eid && matchesCollegeAndTehsil(String(ts.college_id));
      });
      const appeared = tSubs.reduce(function (acc, r) { return acc + Number(r.appeared_count || 0); }, 0);
      const passed = tSubs.reduce(function (acc, r) { return acc + Number(r.passed_count || 0); }, 0);
      return {
        exam_id: eid,
        exam_code: String(e.exam_code),
        exam_title: String(e.exam_title),
        exam_type: String(e.exam_type),
        academic_session: String(e.academic_session),
        status: String(e.status),
        start_date: String(e.start_date || ''),
        end_date: String(e.end_date || ''),
        submission_deadline: String(e.submission_deadline || ''),
        colleges_submitted: latestArr.length,
        colleges_accepted: latestArr.filter(function (x) { return ReportService.canonDistrictStatus_(x.workflow_status || x.status) === 'DISTRICT_ACCEPTED'; }).length,
        colleges_returned: latestArr.filter(function (x) { return ReportService.canonDistrictStatus_(x.workflow_status || x.status) === 'DISTRICT_RETURNED'; }).length,
        total_appeared: appeared,
        total_passed: passed,
        pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0
      };
    });

    const formReports = [];
    const pendingItems = [];

    if (!isTeacher) {
      const allFormTemplates = SheetRepository.readAll('Form_Templates').slice().sort(function (a, b) {
        return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
      });
      const allFormAssignments = SheetRepository.readAll('Form_Assignments').filter(function (a) {
        return String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE';
      });
      const allFormSubmissions = SheetRepository.readAll('Form_Submissions');
      const activeCollegeIds = allColleges
        .filter(function (c) { return SheetRepository.isTrue(c.is_active); })
        .map(function (c) { return String(c.college_id); });

      allFormTemplates.forEach(function (ft) {
        const formId = String(ft.form_id);
        const fScope = String(ft.scope_level);
        const fOwnerCol = ft.owner_college_id ? String(ft.owner_college_id) : null;
        const assigns = allFormAssignments.filter(function (a) { return String(a.form_id) === formId; });

        if (isController) {
          const isOwnCollegeForm = fScope === 'COLLEGE' && fOwnerCol === ownCollegeId;
          const isAssignedDistrictForm = fScope === 'DISTRICT' && String(ft.status) !== 'DRAFT' && assigns.some(function (a) {
            return String(a.target_type) === 'ALL_COLLEGES' || (String(a.target_type) === 'COLLEGES' && String(a.target_college_id) === ownCollegeId);
          });
          if (!isOwnCollegeForm && !isAssignedDistrictForm) return;
        } else if (fScope !== 'DISTRICT') {
          return;
        }

        if (!ReportService.inDateRange_(String(ft.created_at || ''), reqDateFrom, reqDateTo)) return;

        const subs = allFormSubmissions.filter(function (s) { return String(s.form_id) === formId; });
        let totalAssigned = 0;
        const submittedMap = {};
        const draftMap = {};

        if (fScope === 'DISTRICT') {
          const targetCols = assigns.some(function (a) { return String(a.target_type) === 'ALL_COLLEGES'; })
            ? activeCollegeIds
            : assigns.filter(function (a) { return String(a.target_type) === 'COLLEGES' && a.target_college_id; }).map(function (a) { return String(a.target_college_id); });
          const scopedSet = {};
          targetCols.forEach(function (cid) {
            if (isController ? cid === ownCollegeId : matchesCollegeAndTehsil(cid)) scopedSet[cid] = true;
          });
          const scopedCols = Object.keys(scopedSet);
          totalAssigned = scopedCols.length;

          subs.forEach(function (s) {
            const cid = String(s.college_id || s.submitted_by_user_id);
            if (!scopedSet[cid]) return;
            if (String(s.status) === 'SUBMITTED') submittedMap[cid] = true;
            else draftMap[cid] = true;
          });

          if (String(ft.status) === 'PUBLISHED') {
            scopedCols.forEach(function (cid) {
              if (!submittedMap[cid]) {
                const col = collegeMap[cid] || {};
                pendingItems.push({
                  item_type: 'DYNAMIC_FORM',
                  reference_id: formId,
                  title: String(ft.title),
                  context: 'District Form Response Pending',
                  assigned_to: String(col.college_name || cid),
                  college_name: String(col.college_name || cid),
                  status: draftMap[cid] ? 'DRAFT' : 'PENDING',
                  deadline: ft.deadline_at ? String(ft.deadline_at) : null
                });
              }
            });
          }
        } else if (fOwnerCol) {
          const collegeTeacherUsers = allUsers.filter(function (u) {
            return String(u.college_id) === fOwnerCol && String(u.role) === 'TEACHER' && SheetRepository.isTrue(u.is_active);
          });
          const targetUsers = assigns.some(function (a) { return String(a.target_type) === 'ALL_COLLEGE_TEACHERS'; })
            ? collegeTeacherUsers.map(function (u) { return String(u.user_id); })
            : assigns.filter(function (a) { return String(a.target_type) === 'USERS' && a.target_user_id; }).map(function (a) { return String(a.target_user_id); });
          const userSet = {};
          targetUsers.forEach(function (uid) { userSet[uid] = true; });
          const uniqUsers = Object.keys(userSet);
          totalAssigned = uniqUsers.length;

          subs.forEach(function (s) {
            const uid = String(s.submitted_by_user_id);
            if (String(s.status) === 'SUBMITTED') submittedMap[uid] = true;
            else draftMap[uid] = true;
          });

          if (String(ft.status) === 'PUBLISHED') {
            const colName = String((collegeMap[fOwnerCol] || {}).college_name || fOwnerCol);
            uniqUsers.forEach(function (uid) {
              if (!submittedMap[uid]) {
                const u = userMap[uid] || {};
                pendingItems.push({
                  item_type: 'DYNAMIC_FORM',
                  reference_id: formId,
                  title: String(ft.title),
                  context: 'College Form Response Pending',
                  assigned_to: String(u.full_name || uid),
                  college_name: colName,
                  status: draftMap[uid] ? 'DRAFT' : 'PENDING',
                  deadline: ft.deadline_at ? String(ft.deadline_at) : null
                });
              }
            });
          }
        }

        const submittedCount = Object.keys(submittedMap).length;
        const draftCount = Object.keys(draftMap).filter(function (id) { return !submittedMap[id]; }).length;
        const pendingCount = Math.max(0, totalAssigned - submittedCount);
        const subDates = subs
          .filter(function (s) { return String(s.status) === 'SUBMITTED' && s.submitted_at; })
          .map(function (s) { return String(s.submitted_at); })
          .sort();

        formReports.push({
          form_id: formId,
          title: String(ft.title),
          scope_level: fScope,
          owner_college_id: fOwnerCol,
          owner_college_name: fOwnerCol ? String((collegeMap[fOwnerCol] || {}).college_name || fOwnerCol) : null,
          status: String(ft.status),
          is_mandatory: ft.is_mandatory === '' ? true : SheetRepository.isTrue(ft.is_mandatory),
          deadline_at: ft.deadline_at ? String(ft.deadline_at) : null,
          total_assigned: totalAssigned,
          total_submitted: submittedCount,
          total_drafts: draftCount,
          total_pending: pendingCount,
          completion_percentage: totalAssigned > 0 ? Number(((Math.min(submittedCount, totalAssigned) / totalAssigned) * 100).toFixed(1)) : 0,
          last_submitted_at: subDates.length > 0 ? subDates[subDates.length - 1] : null
        });
      });
    }

    if (isController) {
      teacherProgress.forEach(function (tp) {
        if (['NOT_SUBMITTED', 'DRAFT', 'CONTROLLER_RETURNED'].indexOf(tp.workflow_status) !== -1) {
          pendingItems.push({
            item_type: 'RESULT_SHEET',
            reference_id: tp.submission_id || tp.assignment_id,
            title: tp.subject_name + ' (' + tp.class_name + ')',
            context: tp.exam_title,
            assigned_to: tp.teacher_name,
            college_name: tp.college_name,
            status: tp.workflow_status,
            deadline: selectedExamRow && selectedExamRow.submission_deadline ? String(selectedExamRow.submission_deadline) : null
          });
        }
      });
    } else if (isDistrict) {
      collegePerformance.forEach(function (cp) {
        if (['NOT_SUBMITTED', 'DISTRICT_RETURNED'].indexOf(cp.district_status) !== -1) {
          pendingItems.push({
            item_type: 'RESULT_SHEET',
            reference_id: cp.submission_ref || cp.college_id,
            title: selectedExamRow ? String(selectedExamRow.exam_title) : 'Examination Submission',
            context: 'Tehsil ' + cp.tehsil,
            assigned_to: cp.college_name,
            college_name: cp.college_name,
            status: cp.district_status,
            deadline: selectedExamRow && selectedExamRow.submission_deadline ? String(selectedExamRow.submission_deadline) : null
          });
        }
      });
    }

    const totalAppeared = subjectPerformance.reduce(function (s, r) { return s + r.appeared; }, 0);
    const totalAbsent = subjectPerformance.reduce(function (s, r) { return s + r.absent; }, 0);
    const totalPassed = subjectPerformance.reduce(function (s, r) { return s + r.passed; }, 0);
    const totalFailed = subjectPerformance.reduce(function (s, r) { return s + r.failed; }, 0);
    const overallPassPct = totalAppeared > 0 ? Number(((totalPassed / totalAppeared) * 100).toFixed(2)) : 0;

    const totalFormAssigned = formReports.reduce(function (s, f) { return s + f.total_assigned; }, 0);
    const totalFormSubmitted = formReports.reduce(function (s, f) { return s + f.total_submitted; }, 0);
    const formsCompletionPct = totalFormAssigned > 0 ? Number(((Math.min(totalFormSubmitted, totalFormAssigned) / totalFormAssigned) * 100).toFixed(1)) : 0;

    const totalSubmissions = isDistrict
      ? collegePerformance.filter(function (c) { return c.district_status !== 'NOT_SUBMITTED'; }).length
      : teacherProgress.filter(function (t) { return t.workflow_status !== 'NOT_SUBMITTED'; }).length;
    const approvedOrAccepted = isDistrict
      ? collegePerformance.filter(function (c) { return c.district_status === 'DISTRICT_ACCEPTED'; }).length
      : teacherProgress.filter(function (t) { return t.workflow_status === 'CONTROLLER_APPROVED'; }).length;

    return {
      scope: scope,
      generated_at: new Date().toISOString(),
      viewer: {
        user_id: String(user.user_id),
        full_name: String(user.full_name || ''),
        role: role,
        college_id: ownCollegeId,
        college_name: ownCollegeId ? String((collegeMap[ownCollegeId] || {}).college_name || '') : null,
        teacher_id: ownTeacherId
      },
      applied_filters: {
        exam_id: effectiveExamId || 'ALL',
        college_id: effectiveCollegeId || undefined,
        tehsil: reqTehsil || undefined,
        class_id: reqClassId || undefined,
        subject_id: reqSubjectId || undefined,
        teacher_id: effectiveTeacherId || undefined,
        status: reqStatus || undefined,
        date_from: reqDateFrom || undefined,
        date_to: reqDateTo || undefined
      },
      selected_exam: selectedExamRow ? {
        exam_id: String(selectedExamRow.exam_id),
        exam_code: String(selectedExamRow.exam_code),
        exam_title: String(selectedExamRow.exam_title),
        exam_type: String(selectedExamRow.exam_type),
        academic_session: String(selectedExamRow.academic_session),
        status: String(selectedExamRow.status)
      } : null,
      filter_options: filterOptions,
      kpis: {
        unique_students: uniqueScopeCounts.total,
        total_appeared: totalAppeared,
        total_absent: totalAbsent,
        total_passed: totalPassed,
        total_failed: totalFailed,
        pass_percentage: overallPassPct,
        total_submissions: totalSubmissions,
        approved_or_accepted: approvedOrAccepted,
        pending_count: pendingItems.length,
        forms_completion_percentage: formsCompletionPct
      },
      year_comparison: yearComparison,
      subject_performance: subjectPerformance,
      first_year_subjects: firstYearSubjects,
      second_year_subjects: secondYearSubjects,
      student_results: studentResults.slice(0, 1500),
      teacher_progress: teacherProgress,
      college_performance: collegePerformance,
      exam_history: examHistory,
      form_reports: formReports,
      pending_items: pendingItems
      };
    });
  },

  logExport: function (token, payload, ipHash) {
    const auth = Security.requireSession(token, [
      'SYSTEM_ADMIN',
      'DISTRICT_FOCAL_PERSON',
      'COLLEGE_CONTROLLER',
      'TEACHER'
    ]);
    const p = payload || {};
    const format = String(p.format || 'PDF').trim().toUpperCase();
    const reportTitle = String(p.report_title || 'Analytics Report').trim();
    const examId = String(p.exam_id || 'ALL').trim();
    AuditNotificationService.log(auth.user, 'REPORT_EXPORTED', 'Reports', examId, 'Exported ' + format + ' report: ' + reportTitle, { format: format }, ipHash);
    return { logged: true, format: format, report_title: reportTitle };
  },

  getPublicResultsMeta: function () {
    const depSheets = ['Examinations', 'Teacher_Submissions', 'Colleges', 'Classes', 'Settings'];
    return SheetRepository.cachedPayload('PUB_META', ['v3'], depSheets, 120, function () {
      SheetRepository.prefetch(depSheets);
      const allExams = SheetRepository.readAll('Examinations').filter(function (e) {
        return String(e.status || '').toUpperCase() !== 'DRAFT';
      });
      const allSubmissions = SheetRepository.readAll('Teacher_Submissions');
      const publishedCollegesByExam = {};
      allSubmissions.forEach(function (ts) {
        const st = String(ts.status || '').toUpperCase();
        const wf = String(ts.workflow_status || '').toUpperCase();
        if (st === 'APPROVED' || wf === 'CONTROLLER_APPROVED') {
          const eid = String(ts.exam_id);
          if (!publishedCollegesByExam[eid]) publishedCollegesByExam[eid] = {};
          publishedCollegesByExam[eid][String(ts.college_id)] = true;
        }
      });

      allExams.sort(function (a, b) {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });

      const colleges = SheetRepository.readAll('Colleges')
        .filter(function (c) { return SheetRepository.isTrue(c.is_active); })
        .sort(function (a, b) {
          return String(a.college_name || '').localeCompare(String(b.college_name || ''));
        });

      const classes = SheetRepository.readAll('Classes')
        .filter(function (cl) { return SheetRepository.isTrue(cl.is_active); })
        .sort(function (a, b) {
          const ay = Number(a.year_level) === 2 ? 2 : 1;
          const by = Number(b.year_level) === 2 ? 2 : 1;
          if (ay !== by) return ay - by;
          return String(a.class_name || '').localeCompare(String(b.class_name || ''));
        });

      const configuredCodeMap = {};
      SheetRepository.readAll('Settings').forEach(function (s) {
        const k = String(s.setting_key || '');
        if (k.indexOf('college_result_access_code_') === 0) {
          const val = String(s.setting_value || '').trim();
          if (val) {
            configuredCodeMap[k.slice('college_result_access_code_'.length)] = true;
          }
        }
      });

      return {
        exams: allExams.map(function (e) {
          const eid = String(e.exam_id);
          const pubMap = publishedCollegesByExam[eid] || {};
          return {
            exam_id: eid,
            exam_code: String(e.exam_code || ''),
            exam_title: String(e.exam_title || ''),
            exam_type: String(e.exam_type || ''),
            academic_session: String(e.academic_session || ''),
            status: String(e.status || 'ACTIVE'),
            published_colleges_count: Object.keys(pubMap).length
          };
        }),
        colleges: colleges.map(function (c) {
          const cid = String(c.college_id);
          return {
            college_id: cid,
            college_code: String(c.college_code || ''),
            college_name: String(c.college_name || ''),
            tehsil: String(c.tehsil || 'Sargodha'),
            result_access_code_configured: Boolean(configuredCodeMap[cid])
          };
        }),
        classes: classes.map(function (cl) {
          return {
            class_id: String(cl.class_id),
            class_code: String(cl.class_code || ''),
            class_name: String(cl.class_name || ''),
            year_level: Number(cl.year_level) === 2 ? 2 : 1
          };
        })
      };
    });
  },

  lookupPublicResult: function (payload, ipHash) {
    // Lightweight per-IP rate limiting (30 lookups / 5 minutes) via CacheService
    if (ipHash) {
      try {
        const cache = CacheService.getScriptCache();
        const rlKey = 'PUB_RES_RL_' + String(ipHash).slice(0, 24);
        const current = Number(cache.get(rlKey) || '0');
        if (current >= 30) {
          throw new Error('RATE_LIMITED: Too many result lookup requests. Please wait a few minutes and try again.');
        }
        cache.put(rlKey, String(current + 1), 300);
      } catch (rlErr) {
        if (rlErr && String(rlErr.message || '').indexOf('RATE_LIMITED:') === 0) {
          throw rlErr;
        }
      }
    }

    const p = payload || {};
    const examId = String(p.exam_id || '').trim();
    const collegeId = String(p.college_id || '').trim();
    const rollNo = String(p.roll_no || '').trim();
    const registrationNo = String(p.registration_no || '').trim();
    const yearLevelRaw = String(p.year_level || '').trim();
    const yearLevel = (yearLevelRaw === '1' || yearLevelRaw === '2') ? Number(yearLevelRaw) : null;
    const filterClassId = String(p.class_id || '').trim();
    const filterStudentId = String(p.student_id || '').trim();
    const suppliedCode = String(p.access_code || '').trim().toUpperCase();

    if (!examId || !collegeId || (!rollNo && !registrationNo && !filterStudentId)) {
      throw new Error('VALIDATION: Examination, College, and Roll Number (or Registration Number) are required.');
    }

    // Always verify mandatory College Result Access Code BEFORE returning any cached or live student data
    const failCache = CacheService.getScriptCache();
    const failKey = 'PUB_CODE_FAIL_' + String(ipHash || 'anon').slice(0, 20) + '_' + collegeId.slice(0, 20);
    if (Number(failCache.get(failKey) || '0') >= 10) {
      throw new Error('RATE_LIMITED: Too many invalid access code attempts. Please wait 10 minutes and try again.');
    }
    const settingKey = 'college_result_access_code_' + collegeId;
    const codeRow = SheetRepository.readAll('Settings').find(function (s) {
      return String(s.setting_key || '') === settingKey;
    });
    const configuredCode = codeRow ? String(codeRow.setting_value || '').trim().toUpperCase() : '';
    if (!configuredCode) {
      throw new Error('FORBIDDEN: Online result viewing is locked for this college until your College Controller sets and shares the College Result Access Code.');
    }
    if (!suppliedCode) {
      throw new Error('VALIDATION: College Result Access Code is mandatory to view your result and DMC.');
    }
    let diff = suppliedCode.length === configuredCode.length ? 0 : 1;
    const maxLen = Math.max(suppliedCode.length, configuredCode.length);
    for (let i = 0; i < maxLen; i++) {
      const ca = i < suppliedCode.length ? suppliedCode.charCodeAt(i) : 0;
      const cb = i < configuredCode.length ? configuredCode.charCodeAt(i) : 0;
      diff |= (ca ^ cb);
    }
    if (diff !== 0) {
      const prevFails = Number(failCache.get(failKey) || '0');
      failCache.put(failKey, String(prevFails + 1), 600);
      throw new Error('FORBIDDEN: Invalid College Result Access Code. Please verify the code shared by your College Controller.');
    }
    try { failCache.remove(failKey); } catch (e) { /* ignore */ }

    const depSheets = [
      'Examinations', 'Colleges', 'Students', 'Classes',
      'College_Submissions', 'Teacher_Submissions', 'Subjects', 'Result_Entries', 'Settings'
    ];
    try {
      if (getCentralSpreadsheet_().getSheetByName('Grace_Marks')) {
        depSheets.push('Grace_Marks');
      }
    } catch (_e) { /* ignore */ }
    const rollLower = rollNo.toLowerCase();
    const regLower = registrationNo.toLowerCase();

    return SheetRepository.cachedPayload(
      'PUB_LOOKUP',
      [examId, collegeId, rollLower, regLower, yearLevelRaw, filterClassId, filterStudentId],
      depSheets,
      90,
      function () {
        SheetRepository.prefetch(depSheets);

        const exam = SheetRepository.readAll('Examinations').find(function (e) {
          return String(e.exam_id) === examId && String(e.status || '').toUpperCase() !== 'DRAFT';
        });
    if (!exam) throw new Error('NOT_FOUND: Selected examination is not published or does not exist.');

    const college = SheetRepository.readAll('Colleges').find(function (c) {
      return String(c.college_id) === collegeId && SheetRepository.isTrue(c.is_active);
    });
    if (!college) throw new Error('NOT_FOUND: Selected college was not found.');

    const classMap = {};
    SheetRepository.readAll('Classes').forEach(function (c) {
      classMap[String(c.class_id)] = c;
    });

    const matchedStudents = SheetRepository.readAll('Students').filter(function (st) {
      if (String(st.college_id) !== collegeId) return false;
      if (filterStudentId) return String(st.student_id) === filterStudentId;
      if (rollNo && String(st.roll_no || '').trim().toLowerCase() !== rollLower) return false;
      if (registrationNo && String(st.registration_no || '').trim().toLowerCase() !== regLower) return false;
      const clsRec = classMap[String(st.class_id || '')] || {};
      const stYear = Number(clsRec.year_level) === 2 ? 2 : 1;
      if (yearLevel !== null && stYear !== yearLevel) return false;
      if (filterClassId && String(st.class_id || '') !== filterClassId) return false;
      return true;
    });
    matchedStudents.sort(function (a, b) {
      const aAct = SheetRepository.isTrue(a.is_active) ? 1 : 0;
      const bAct = SheetRepository.isTrue(b.is_active) ? 1 : 0;
      if (bAct !== aAct) return bAct - aAct;
      const aCls = classMap[String(a.class_id || '')] || {};
      const bCls = classMap[String(b.class_id || '')] || {};
      const ay = Number(aCls.year_level) === 2 ? 2 : 1;
      const by = Number(bCls.year_level) === 2 ? 2 : 1;
      if (ay !== by) return ay - by;
      const nameCmp = String(aCls.class_name || '').localeCompare(String(bCls.class_name || ''));
      if (nameCmp !== 0) return nameCmp;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    if (matchedStudents.length === 0) {
      throw new Error(
        (yearLevel !== null || filterClassId)
          ? 'NOT_FOUND: No student record matched that Roll Number for the selected Part/Class in this college.'
          : 'NOT_FOUND: No student record matched that Roll Number in the selected college.'
      );
    }

    const collegeSubs = SheetRepository.readAll('College_Submissions').filter(function (cs) {
      const st = String(cs.status || '').toUpperCase();
      const wf = String(cs.workflow_status || '').toUpperCase();
      return String(cs.exam_id) === examId &&
        String(cs.college_id) === collegeId &&
        (st === 'APPROVED' || st === 'DISTRICT_ACCEPTED' || wf === 'DISTRICT_ACCEPTED');
    });
    collegeSubs.sort(function (a, b) {
      return Number(b.version_no || 0) - Number(a.version_no || 0);
    });
    const collegeSub = collegeSubs[0] || null;

    // Only expose marks belonging to APPROVED teacher submissions (never drafts or unverified entries)
    const approvedSubsByKey = {};
    SheetRepository.readAll('Teacher_Submissions').forEach(function (ts) {
      const st = String(ts.status || '').toUpperCase();
      const wf = String(ts.workflow_status || '').toUpperCase();
      if (
        String(ts.exam_id) === examId &&
        String(ts.college_id) === collegeId &&
        (st === 'APPROVED' || wf === 'CONTROLLER_APPROVED')
      ) {
        const key = [
          String(ts.exam_id),
          String(ts.college_id),
          String(ts.class_id),
          String(ts.subject_id),
          String(ts.teacher_id)
        ].join('::');
        approvedSubsByKey[key] = ts;
      }
    });

    const subjectMap = {};
    SheetRepository.readAll('Subjects').forEach(function (sb) {
      subjectMap[String(sb.subject_id)] = sb;
    });

    const allResultEntries = SheetRepository.readAll('Result_Entries');
    const graceByStuSub = {};
    ControllerService.readGraceMarksSafe_().forEach(function (gm) {
      if (String(gm.exam_id) !== examId || String(gm.college_id) !== collegeId) return;
      const gVal = Math.max(0, Math.min(3, Number(gm.grace_marks) || 0));
      if (gVal <= 0) return;
      graceByStuSub[String(gm.student_id) + '::' + String(gm.subject_id)] = gVal;
    });
    function collectApprovedForStudent(targetStudentId) {
      const rows = [];
      let revMax = null;
      allResultEntries.forEach(function (re) {
        if (
          String(re.exam_id) !== examId ||
          String(re.college_id) !== collegeId ||
          String(re.student_id) !== targetStudentId
        ) {
          return;
        }
        const key = [
          String(re.exam_id),
          String(re.college_id),
          String(re.class_id),
          String(re.subject_id),
          String(re.teacher_id)
        ].join('::');
        const subRec = approvedSubsByKey[key];
        if (!subRec) return;

        const revAt = subRec.reviewed_at ? String(subRec.reviewed_at) : null;
        if (revAt && (!revMax || revAt > revMax)) revMax = revAt;
        const sb = subjectMap[String(re.subject_id)] || {};
        const isAbsent = SheetRepository.isTrue(re.is_absent) || String(re.computed_status || '').toUpperCase() === 'ABSENT';
        const rawMarks = re.marks_obtained;
        const parsedMarks = (rawMarks === '' || rawMarks === null || rawMarks === undefined) ? null : Number(rawMarks);
        const cleanRaw = isAbsent ? null : (isFinite(parsedMarks) ? parsedMarks : null);
        const maxMarks = Number(re.max_marks || 100);
        const passMarks = Number(re.pass_marks || 33);
        const grace = (!isAbsent && cleanRaw !== null)
          ? (graceByStuSub[targetStudentId + '::' + String(re.subject_id)] || 0)
          : 0;
        const finalMarks = (cleanRaw !== null && grace > 0)
          ? Math.min(maxMarks, Number((cleanRaw + grace).toFixed(2)))
          : cleanRaw;
        const computedStatus = isAbsent
          ? 'ABSENT'
          : ((finalMarks !== null && grace > 0) ? (finalMarks >= passMarks ? 'PASS' : 'FAIL') : (String(re.computed_status || 'PASS').toUpperCase() === 'FAIL' ? 'FAIL' : 'PASS'));
        const rowObj = {
          subject_id: String(re.subject_id),
          subject_code: String(sb.subject_code || re.subject_id),
          subject_name: String(sb.subject_name || re.subject_id),
          max_marks: maxMarks,
          pass_marks: passMarks,
          marks_obtained: finalMarks,
          is_absent: isAbsent,
          computed_status: computedStatus
        };
        if (grace > 0) {
          rowObj.original_marks = cleanRaw;
          rowObj.grace_marks = grace;
          rowObj.has_grace_marks = true;
        }
        rows.push(rowObj);
      });
      return { rows: rows, latestApprovedAt: revMax };
    }

    const approvedMatches = [];
    matchedStudents.forEach(function (st) {
      const found = collectApprovedForStudent(String(st.student_id));
      if (found.rows.length > 0) {
        approvedMatches.push({ student: st, rows: found.rows, latestApprovedAt: found.latestApprovedAt });
      }
    });

    if (approvedMatches.length === 0) {
      throw new Error(
        matchedStudents.length > 1
          ? 'NOT_FOUND: Multiple students share this Roll Number, and none have approved results published for the selected examination yet.'
          : 'NOT_FOUND: Verified results for this Roll Number are not yet approved or published for the selected examination.'
      );
    }

    if (approvedMatches.length > 1) {
      return {
        multiple_matches: true,
        matches: approvedMatches.map(function (item) {
          const st = item.student;
          const cl = classMap[String(st.class_id || '')] || {};
          return {
            student_id: String(st.student_id),
            roll_no: String(st.roll_no),
            registration_no: String(st.registration_no || ''),
            student_name: String(st.student_name || ''),
            father_name: String(st.father_name || ''),
            class_id: String(st.class_id || ''),
            class_name: String(cl.class_name || st.class_id || ''),
            year_level: Number(cl.year_level) === 2 ? 2 : 1,
            section_name: String(st.section_name || ''),
            subjects_count: item.rows.length
          };
        })
      };
    }

    const student = approvedMatches[0].student;
    const approvedEntries = approvedMatches[0].rows;
    const latestApprovedAt = approvedMatches[0].latestApprovedAt;
    const studentId = String(student.student_id);
    const classId = String(student.class_id || '');
    const cls = classMap[classId] || {};

    approvedEntries.sort(function (a, b) {
      return a.subject_name.localeCompare(b.subject_name);
    });

    let totalMax = 0;
    let totalObtained = 0;
    let passedCount = 0;
    let failedCount = 0;
    let absentCount = 0;
    approvedEntries.forEach(function (s) {
      totalMax += s.max_marks;
      if (s.is_absent || s.computed_status === 'ABSENT') {
        absentCount += 1;
      } else {
        totalObtained += s.marks_obtained !== null ? s.marks_obtained : 0;
        if (s.computed_status === 'PASS') passedCount += 1;
        else failedCount += 1;
      }
    });

    const percentage = totalMax > 0 ? Number(((totalObtained / totalMax) * 100).toFixed(2)) : 0;
    const grade =
      percentage >= 80 ? 'A+' :
      percentage >= 70 ? 'A' :
      percentage >= 60 ? 'B' :
      percentage >= 50 ? 'C' :
      percentage >= 40 ? 'D' :
      percentage >= 33 ? 'E' : 'F';
    const overallStatus =
      absentCount === approvedEntries.length ? 'ABSENT' :
      (failedCount > 0 || absentCount > 0) ? 'FAIL' : 'PASS';

    return {
      exam: {
        exam_id: String(exam.exam_id),
        exam_code: String(exam.exam_code || ''),
        exam_title: String(exam.exam_title || ''),
        exam_type: String(exam.exam_type || ''),
        academic_session: String(exam.academic_session || ''),
        status: String(exam.status || 'ACTIVE')
      },
      college: {
        college_id: String(college.college_id),
        college_code: String(college.college_code || ''),
        college_name: String(college.college_name || ''),
        tehsil: String(college.tehsil || 'Sargodha')
      },
      student: {
        student_id: studentId,
        roll_no: String(student.roll_no || ''),
        registration_no: String(student.registration_no || ''),
        student_name: String(student.student_name || ''),
        father_name: String(student.father_name || ''),
        class_id: classId,
        class_name: String(cls.class_name || classId),
        year_level: Number(cls.year_level) === 2 ? 2 : 1,
        section_name: String(student.section_name || '')
      },
      verification: {
        district_accepted: Boolean(collegeSub),
        controller_approved_subjects: approvedEntries.length,
        verified_label: collegeSub
          ? 'Verified & Accepted by District Office'
          : 'Verified by College Controller of Examinations',
        verified_at: (collegeSub && collegeSub.reviewed_at) ? String(collegeSub.reviewed_at) : latestApprovedAt
      },
      summary: {
        subjects_count: approvedEntries.length,
        total_max_marks: totalMax,
        total_obtained_marks: totalObtained,
        percentage: percentage,
        grade: grade,
        passed_count: passedCount,
        failed_count: failedCount,
        absent_count: absentCount,
        overall_status: overallStatus
      },
      subjects: approvedEntries
      };
    });
  },

  getStudentProgress: function (token, payload) {
    const auth = Security.requireSession(token, [
      'SYSTEM_ADMIN',
      'DISTRICT_FOCAL_PERSON',
      'COLLEGE_CONTROLLER',
      'TEACHER'
    ]);
    const p = payload || {};
    const requestedCollegeId = p.college_id ? String(p.college_id).trim() : '';
    const classIdFilter = p.class_id ? String(p.class_id).trim() : '';
    const searchFilter = p.search ? String(p.search).trim().toLowerCase() : '';

    let scopedCollegeId = requestedCollegeId || null;
    let scopedTeacherId = null;

    if (String(auth.user.role) === 'COLLEGE_CONTROLLER') {
      scopedCollegeId = Security.enforceCollegeScope(auth.user, requestedCollegeId || null);
    } else if (String(auth.user.role) === 'TEACHER') {
      const tRow = SheetRepository.readAll('Teachers').find(function (t) {
        return String(t.user_id) === String(auth.user.user_id);
      });
      if (!tRow) throw new Error('FORBIDDEN: Teacher profile not found.');
      scopedCollegeId = String(tRow.college_id);
      scopedTeacherId = String(tRow.teacher_id);
    }

    const depSheets = ['Examinations', 'Classes', 'Colleges', 'Students', 'Result_Entries'];
    return SheetRepository.cachedPayload(
      'RPT_PROG',
      [String(auth.user.role), scopedCollegeId || '', scopedTeacherId || '', classIdFilter, searchFilter],
      depSheets,
      60,
      function () {
        SheetRepository.prefetch(depSheets);

        const exams = SheetRepository.readAll('Examinations')
          .filter(function (e) { return String(e.status || '').toUpperCase() !== 'DRAFT'; })
      .sort(function (a, b) {
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
      });
    const examMetaMap = {};
    exams.forEach(function (e) { examMetaMap[String(e.exam_id)] = e; });

    const classesList = SheetRepository.readAll('Classes')
      .filter(function (c) { return SheetRepository.isTrue(c.is_active); })
      .sort(function (a, b) {
        const yd = (Number(a.year_level) || 1) - (Number(b.year_level) || 1);
        return yd !== 0 ? yd : String(a.class_name || '').localeCompare(String(b.class_name || ''));
      });
    const classMap = {};
    classesList.forEach(function (c) { classMap[String(c.class_id)] = c; });

    const collegeMap = {};
    SheetRepository.readAll('Colleges').forEach(function (c) { collegeMap[String(c.college_id)] = c; });

    const studentInfoMap = {};
    SheetRepository.readAll('Students').forEach(function (s) { studentInfoMap[String(s.student_id)] = s; });

    const aggMap = {};
    SheetRepository.readAll('Result_Entries').forEach(function (re) {
      const eid = String(re.exam_id);
      if (!examMetaMap[eid]) return;
      if (scopedCollegeId && String(re.college_id) !== scopedCollegeId) return;
      if (scopedTeacherId && String(re.teacher_id) !== scopedTeacherId) return;
      if (classIdFilter && String(re.class_id) !== classIdFilter) return;

      const sid = String(re.student_id);
      const key = sid + '::' + eid;
      if (!aggMap[key]) {
        aggMap[key] = {
          student_id: sid,
          exam_id: eid,
          college_id: String(re.college_id || ''),
          class_id: String(re.class_id || ''),
          subjects_count: 0,
          total_max: 0,
          total_obtained: 0,
          failed_count: 0,
          absent_count: 0
        };
      }
      const bucket = aggMap[key];
      bucket.subjects_count += 1;
      bucket.total_max += Number(re.max_marks || 100);
      const isAbs = SheetRepository.isTrue(re.is_absent) || String(re.computed_status || '').toUpperCase() === 'ABSENT';
      if (isAbs) {
        bucket.absent_count += 1;
      } else {
        const m = re.marks_obtained;
        bucket.total_obtained += (m === '' || m === null || m === undefined) ? 0 : Number(m);
        if (String(re.computed_status || '').toUpperCase() === 'FAIL') {
          bucket.failed_count += 1;
        }
      }
    });

    const studentMap = {};
    const examTotals = {};

    Object.keys(aggMap).forEach(function (key) {
      const r = aggMap[key];
      const examMeta = examMetaMap[r.exam_id];
      if (!examMeta) return;
      const stInfo = studentInfoMap[r.student_id] || {};
      const rollNo = String(stInfo.roll_no || r.student_id);
      const studentName = String(stInfo.student_name || r.student_id);
      const fatherName = String(stInfo.father_name || '');
      if (
        searchFilter &&
        rollNo.toLowerCase().indexOf(searchFilter) === -1 &&
        studentName.toLowerCase().indexOf(searchFilter) === -1 &&
        fatherName.toLowerCase().indexOf(searchFilter) === -1
      ) {
        return;
      }

      const pct = r.total_max > 0 ? Number(((r.total_obtained / r.total_max) * 100).toFixed(2)) : 0;
      const overallStatus =
        r.absent_count === r.subjects_count ? 'ABSENT' :
        (r.failed_count > 0 || r.absent_count > 0) ? 'FAIL' : 'PASS';

      if (!studentMap[r.student_id]) {
        const col = collegeMap[r.college_id] || {};
        const cls = classMap[r.class_id] || {};
        studentMap[r.student_id] = {
          student_id: r.student_id,
          roll_no: rollNo,
          student_name: studentName,
          father_name: fatherName,
          college_id: r.college_id,
          college_name: String(col.college_name || r.college_id),
          class_id: r.class_id,
          class_name: String(cls.class_name || r.class_id),
          year_level: Number(cls.year_level) === 2 ? 2 : 1,
          exams: {}
        };
      }
      studentMap[r.student_id].exams[r.exam_id] = {
        exam_id: r.exam_id,
        exam_code: String(examMeta.exam_code || ''),
        exam_title: String(examMeta.exam_title || ''),
        subjects_count: r.subjects_count,
        obtained_marks: r.total_obtained,
        max_marks: r.total_max,
        percentage: pct,
        overall_status: overallStatus
      };

      if (!examTotals[r.exam_id]) examTotals[r.exam_id] = { sumPct: 0, count: 0 };
      examTotals[r.exam_id].sumPct += pct;
      examTotals[r.exam_id].count += 1;
    });

    const activeExams = exams.filter(function (e) { return Boolean(examTotals[String(e.exam_id)]); });
    const students = Object.keys(studentMap)
      .map(function (sid) {
        const st = studentMap[sid];
        const orderedScores = [];
        activeExams.forEach(function (e) {
          const cell = st.exams[String(e.exam_id)];
          if (cell && typeof cell.percentage === 'number') {
            orderedScores.push(cell.percentage);
          }
        });
        const latestPct = orderedScores.length > 0 ? orderedScores[orderedScores.length - 1] : null;
        const prevPct = orderedScores.length > 1 ? orderedScores[orderedScores.length - 2] : null;
        const delta = (latestPct !== null && prevPct !== null) ? Number((latestPct - prevPct).toFixed(2)) : null;
        const trend =
          delta === null ? 'SINGLE' :
          delta > 0.25 ? 'UP' :
          delta < -0.25 ? 'DOWN' : 'FLAT';
        return Object.assign({}, st, {
          latest_percentage: latestPct,
          previous_percentage: prevPct,
          delta_percentage: delta,
          trend: trend
        });
      })
      .sort(function (a, b) {
        if (a.year_level !== b.year_level) return a.year_level - b.year_level;
        return a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true });
      });

    return {
      exams: activeExams.map(function (e) {
        const eid = String(e.exam_id);
        const et = examTotals[eid];
        return {
          exam_id: eid,
          exam_code: String(e.exam_code || ''),
          exam_title: String(e.exam_title || ''),
          academic_session: String(e.academic_session || ''),
          created_at: String(e.created_at || ''),
          average_percentage: et.count > 0 ? Number((et.sumPct / et.count).toFixed(2)) : 0,
          appeared_students: et.count
        };
      }),
      classes: classesList.map(function (c) {
        return {
          class_id: String(c.class_id),
          class_name: String(c.class_name || ''),
          year_level: Number(c.year_level) === 2 ? 2 : 1
        };
      }),
      students: students
      };
    });
  }
};
