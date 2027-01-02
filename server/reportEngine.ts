import type { DatabaseSync } from 'node:sqlite';
import type {
  AnalyticsCollegePerformanceRow,
  AnalyticsExamHistoryRow,
  AnalyticsFilterOptions,
  AnalyticsFormReportRow,
  AnalyticsPendingItemRow,
  AnalyticsReportFilterInput,
  AnalyticsStudentResultRow,
  AnalyticsSubjectPerformanceRow,
  AnalyticsTeacherProgressRow,
  AnalyticsYearComparison,
  ComprehensiveAnalyticsReport,
  ExamStatus,
  FormScopeLevel,
  FormStatus,
  UserRole,
} from '../src/types/domain.ts';

export interface ReportAuthContext {
  sanitized: {
    user_id: string;
    username: string;
    full_name: string;
    role: UserRole;
    college_id: string | null;
    college_name: string | null;
    teacher_id: string | null;
  };
}

function mapCanonicalTeacherStatus(raw?: unknown): string {
  const s = String(raw || 'NOT_STARTED').toUpperCase();
  if (s === 'SUBMITTED' || s === 'TEACHER_SUBMITTED') return 'TEACHER_SUBMITTED';
  if (s === 'RETURNED' || s === 'CONTROLLER_RETURNED') return 'CONTROLLER_RETURNED';
  if (s === 'APPROVED' || s === 'CONTROLLER_APPROVED') return 'CONTROLLER_APPROVED';
  if (s === 'DRAFT') return 'DRAFT';
  return s;
}

function mapCanonicalDistrictStatus(raw?: unknown): string {
  const s = String(raw || 'NOT_SUBMITTED').toUpperCase();
  if (s === 'APPROVED' || s === 'DISTRICT_ACCEPTED') return 'DISTRICT_ACCEPTED';
  if (s === 'RETURNED' || s === 'DISTRICT_RETURNED') return 'DISTRICT_RETURNED';
  if (s === 'SUBMITTED' || s === 'DISTRICT_SUBMITTED') return 'DISTRICT_SUBMITTED';
  return s;
}

function inDateRange(isoDate: string | null | undefined, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  if (!isoDate) return false;
  const d = String(isoDate).slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function handleReportSqliteAction(
  db: DatabaseSync,
  auth: ReportAuthContext,
  payload: Record<string, unknown>
): ComprehensiveAnalyticsReport {
  const caller = auth.sanitized;
  const isDistrict = caller.role === 'SYSTEM_ADMIN' || caller.role === 'DISTRICT_FOCAL_PERSON';
  const isController = caller.role === 'COLLEGE_CONTROLLER';
  const isTeacher = caller.role === 'TEACHER';

  const scope: 'TEACHER' | 'COLLEGE' | 'DISTRICT' = isTeacher
    ? 'TEACHER'
    : isController
    ? 'COLLEGE'
    : 'DISTRICT';

  // Resolve teacher record if teacher role
  let ownTeacherId: string | null = caller.teacher_id;
  let ownCollegeId: string | null = caller.college_id;
  if (isTeacher) {
    const tRow = db
      .prepare('SELECT teacher_id, college_id FROM Teachers WHERE user_id = ?')
      .get(caller.user_id) as { teacher_id: string; college_id: string } | undefined;
    if (!tRow) {
      throw new Error('FORBIDDEN: Teacher profile not found.');
    }
    ownTeacherId = tRow.teacher_id;
    ownCollegeId = tRow.college_id;
  }

  if (isController && !ownCollegeId) {
    throw new Error('FORBIDDEN: College Controller account is missing college linkage.');
  }

  const reqExamId = payload.exam_id ? String(payload.exam_id).trim() : '';
  const reqCollegeId = payload.college_id ? String(payload.college_id).trim() : '';
  const reqTehsil = payload.tehsil ? String(payload.tehsil).trim() : '';
  const reqClassId = payload.class_id ? String(payload.class_id).trim() : '';
  const reqSubjectId = payload.subject_id ? String(payload.subject_id).trim() : '';
  const reqTeacherId = payload.teacher_id ? String(payload.teacher_id).trim() : '';
  const reqStatus = payload.status ? String(payload.status).trim().toUpperCase() : '';
  const reqDateFrom = payload.date_from ? String(payload.date_from).trim() : '';
  const reqDateTo = payload.date_to ? String(payload.date_to).trim() : '';

  // Strict RBAC parameter guards
  if ((isController || isTeacher) && reqCollegeId && reqCollegeId !== ownCollegeId) {
    throw new Error('FORBIDDEN: Cannot access reports for another college.');
  }
  if (isTeacher && reqTeacherId && reqTeacherId !== ownTeacherId) {
    throw new Error('FORBIDDEN: Teachers can only view their own reporting records.');
  }
  if (isController && reqTeacherId) {
    const targetTeacher = db
      .prepare('SELECT college_id FROM Teachers WHERE teacher_id = ?')
      .get(reqTeacherId) as { college_id: string } | undefined;
    if (!targetTeacher || targetTeacher.college_id !== ownCollegeId) {
      throw new Error('FORBIDDEN: Selected teacher does not belong to your college.');
    }
  }

  const effectiveCollegeId = isDistrict ? reqCollegeId : ownCollegeId || '';
  const effectiveTeacherId = isTeacher ? ownTeacherId || '' : reqTeacherId;

  // Load core reference tables
  const allExams = db
    .prepare('SELECT * FROM Examinations ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  const examMap = new Map(allExams.map((e) => [String(e.exam_id), e]));

  const allColleges = db
    .prepare('SELECT * FROM Colleges ORDER BY college_name ASC')
    .all() as Array<Record<string, unknown>>;
  const collegeMap = new Map(allColleges.map((c) => [String(c.college_id), c]));

  const allClasses = db
    .prepare('SELECT * FROM Classes ORDER BY year_level ASC, class_name ASC')
    .all() as Array<Record<string, unknown>>;
  const classMap = new Map(allClasses.map((c) => [String(c.class_id), c]));

  const allSubjects = db
    .prepare('SELECT * FROM Subjects ORDER BY subject_name ASC')
    .all() as Array<Record<string, unknown>>;
  const subjectMap = new Map(allSubjects.map((s) => [String(s.subject_id), s]));

  const allUsers = db.prepare('SELECT user_id, full_name, username, role, college_id, is_active FROM Users').all() as Array<
    Record<string, unknown>
  >;
  const userMap = new Map(allUsers.map((u) => [String(u.user_id), u]));

  const allTeachers = db.prepare('SELECT * FROM Teachers').all() as Array<Record<string, unknown>>;
  const teacherList = allTeachers.map((t) => {
    const u = userMap.get(String(t.user_id));
    return {
      teacher_id: String(t.teacher_id),
      user_id: String(t.user_id),
      full_name: String(u?.full_name || t.teacher_id),
      college_id: String(t.college_id),
      designation: String(t.designation || ''),
      is_active: Number(t.is_active) === 1,
    };
  });
  const teacherMap = new Map(teacherList.map((t) => [t.teacher_id, t]));

  // Default selected exam if exam_id not specified? Wait: if exam_id is '' we can support ALL exams OR default?
  // Let's support explicit 'ALL' vs specific exam_id; when omitted on first load, pick latest ACTIVE or latest exam if any exists, or ALL if explicitly 'ALL'.
  let selectedExamRow: Record<string, unknown> | null = null;
  if (reqExamId && reqExamId !== 'ALL') {
    selectedExamRow = examMap.get(reqExamId) || null;
  } else if (!reqExamId) {
    selectedExamRow =
      allExams.find((e) => String(e.status) === 'ACTIVE') ||
      allExams[0] ||
      null;
  }
  const effectiveExamId = selectedExamRow ? String(selectedExamRow.exam_id) : '';

  // Build authorized filter options
  const authorizedColleges = isDistrict
    ? allColleges.filter((c) => Number(c.is_active) === 1)
    : allColleges.filter((c) => String(c.college_id) === ownCollegeId);

  const authorizedTeachers = teacherList
    .filter((t) => {
      if (isTeacher) return t.teacher_id === ownTeacherId;
      if (isController) return t.college_id === ownCollegeId;
      if (effectiveCollegeId) return t.college_id === effectiveCollegeId;
      return true;
    })
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const tehsilSet = new Set<string>();
  authorizedColleges.forEach((c) => {
    if (c.tehsil) tehsilSet.add(String(c.tehsil));
  });

  const filterOptions: AnalyticsFilterOptions = {
    exams: allExams.map((e) => ({
      exam_id: String(e.exam_id),
      exam_code: String(e.exam_code),
      exam_title: String(e.exam_title),
      exam_type: String(e.exam_type),
      academic_session: String(e.academic_session),
      status: String(e.status) as ExamStatus,
    })),
    colleges: authorizedColleges.map((c) => ({
      college_id: String(c.college_id),
      college_code: String(c.college_code),
      college_name: String(c.college_name),
      tehsil: String(c.tehsil || ''),
    })),
    tehsils: Array.from(tehsilSet).sort(),
    classes: allClasses.map((c) => ({
      class_id: String(c.class_id),
      class_code: String(c.class_code),
      class_name: String(c.class_name),
      year_level: Number(c.year_level) === 2 ? 2 : 1,
    })),
    subjects: allSubjects.map((s) => ({
      subject_id: String(s.subject_id),
      subject_code: String(s.subject_code),
      subject_name: String(s.subject_name),
    })),
    teachers: authorizedTeachers.map((t) => ({
      teacher_id: t.teacher_id,
      user_id: t.user_id,
      full_name: t.full_name,
      college_id: t.college_id,
      designation: t.designation,
    })),
    statuses: [
      'DRAFT',
      'TEACHER_SUBMITTED',
      'CONTROLLER_RETURNED',
      'CONTROLLER_APPROVED',
      'DISTRICT_SUBMITTED',
      'DISTRICT_RETURNED',
      'DISTRICT_ACCEPTED',
      'NOT_SUBMITTED',
    ],
  };

  // Load Students, Assignments, Teacher Submissions, Result Entries, College Submissions
  const allAssignments = db.prepare('SELECT * FROM Teacher_Assignments WHERE is_active = 1').all() as Array<
    Record<string, unknown>
  >;
  const allTeacherSubs = db.prepare('SELECT * FROM Teacher_Submissions').all() as Array<Record<string, unknown>>;
  const allResultEntries = db.prepare('SELECT * FROM Result_Entries').all() as Array<Record<string, unknown>>;
  const allCollegeSubs = db.prepare('SELECT * FROM College_Submissions ORDER BY submitted_at DESC').all() as Array<
    Record<string, unknown>
  >;
  const allStudents = db.prepare('SELECT * FROM Students WHERE is_active = 1').all() as Array<Record<string, unknown>>;
  const studentMap = new Map(allStudents.map((st) => [String(st.student_id), st]));

  let allGraceMarks: Array<Record<string, unknown>> = [];
  try {
    allGraceMarks = db.prepare('SELECT * FROM Grace_Marks').all() as Array<Record<string, unknown>>;
  } catch {
    allGraceMarks = [];
  }
  const graceByKey = new Map<string, number>();
  for (const gm of allGraceMarks) {
    const gVal = Math.max(0, Math.min(3, Number(gm.grace_marks) || 0));
    if (gVal <= 0) continue;
    graceByKey.set(`${gm.exam_id}|${gm.college_id}|${gm.student_id}|${gm.subject_id}`, gVal);
  }

  // Match college filter helper (respects college_id + tehsil)
  const matchesCollegeAndTehsil = (cid: string): boolean => {
    if (effectiveCollegeId && cid !== effectiveCollegeId) return false;
    if (reqTehsil) {
      const col = collegeMap.get(cid);
      if (!col || String(col.tehsil || '').toLowerCase() !== reqTehsil.toLowerCase()) return false;
    }
    return true;
  };

  // Filter Result_Entries according to scope & filters
  const filteredEntries = allResultEntries.filter((r) => {
    const cid = String(r.college_id);
    if (!matchesCollegeAndTehsil(cid)) return false;
    if (effectiveExamId && String(r.exam_id) !== effectiveExamId) return false;
    if (reqClassId && String(r.class_id) !== reqClassId) return false;
    if (reqSubjectId && String(r.subject_id) !== reqSubjectId) return false;
    if (effectiveTeacherId && String(r.teacher_id) !== effectiveTeacherId) return false;
    if (!inDateRange(String(r.updated_at || ''), reqDateFrom, reqDateTo)) return false;
    return true;
  });

  // Index Teacher_Submissions by submission_id and composite key
  const subById = new Map(allTeacherSubs.map((s) => [String(s.submission_id), s]));
  const subByComposite = new Map<string, Record<string, unknown>>();
  for (const s of allTeacherSubs) {
    const key = `${s.exam_id}|${s.college_id}|${s.class_id}|${s.subject_id}|${s.teacher_id}`;
    subByComposite.set(key, s);
  }

  // Filter Teacher_Submissions
  const filteredTeacherSubs = allTeacherSubs.filter((s) => {
    const cid = String(s.college_id);
    if (!matchesCollegeAndTehsil(cid)) return false;
    if (effectiveExamId && String(s.exam_id) !== effectiveExamId) return false;
    if (reqClassId && String(s.class_id) !== reqClassId) return false;
    if (reqSubjectId && String(s.subject_id) !== reqSubjectId) return false;
    if (effectiveTeacherId && String(s.teacher_id) !== effectiveTeacherId) return false;
    const canon = mapCanonicalTeacherStatus(s.workflow_status || s.status);
    if (reqStatus && canon !== reqStatus) return false;
    if (!inDateRange(String(s.submitted_at || s.updated_at || ''), reqDateFrom, reqDateTo)) return false;
    return true;
  });

  // Compute marks stats & grace lift deltas per submission/composite from filteredEntries
  const marksByComposite = new Map<string, number[]>();
  const graceLiftBySubKey = new Map<string, number>();
  for (const r of filteredEntries) {
    if (Number(r.is_absent) === 1 || r.marks_obtained === null || r.marks_obtained === undefined) continue;
    const rawMarks = Number(r.marks_obtained);
    const maxMarks = Number(r.max_marks || 100);
    const passMarks = Number(r.pass_marks || 33);
    const grace = graceByKey.get(`${r.exam_id}|${r.college_id}|${r.student_id}|${r.subject_id}`) || 0;
    const finalMarks = grace > 0 ? Math.min(maxMarks, Number((rawMarks + grace).toFixed(2))) : rawMarks;
    const key = `${r.exam_id}|${r.college_id}|${r.class_id}|${r.subject_id}|${r.teacher_id}`;
    const list = marksByComposite.get(key) || [];
    list.push(finalMarks);
    marksByComposite.set(key, list);
    if (grace > 0 && rawMarks < passMarks && finalMarks >= passMarks) {
      const liftKey = r.submission_id ? `sub:${r.submission_id}` : key;
      graceLiftBySubKey.set(liftKey, (graceLiftBySubKey.get(liftKey) || 0) + 1);
    }
  }

  // 1. Subject Performance Rows (from Teacher_Submissions)
  const subjectPerformance: AnalyticsSubjectPerformanceRow[] = filteredTeacherSubs
    .map((s) => {
      const eid = String(s.exam_id);
      const cid = String(s.college_id);
      const clsid = String(s.class_id);
      const sid = String(s.subject_id);
      const tid = String(s.teacher_id);
      const exam = examMap.get(eid);
      const col = collegeMap.get(cid);
      const cls = classMap.get(clsid);
      const sub = subjectMap.get(sid);
      const tch = teacherMap.get(tid);

      const compKey = `${eid}|${cid}|${clsid}|${sid}|${tid}`;
      const marksArr = marksByComposite.get(compKey) || [];
      const avgMarks =
        marksArr.length > 0 ? Number((marksArr.reduce((a, b) => a + b, 0) / marksArr.length).toFixed(2)) : null;

      const appearedCount = Number(s.appeared_count || 0);
      const lifted =
        (graceLiftBySubKey.get(`sub:${s.submission_id}`) || 0) + (graceLiftBySubKey.get(compKey) || 0);
      const rawPassed = Number(s.passed_count || 0);
      const rawFailed = Number(s.failed_count || 0);
      const adjPassed = Math.min(appearedCount, rawPassed + lifted);
      const adjFailed = Math.max(0, rawFailed - lifted);
      const adjPassPct = appearedCount > 0 ? Number(((adjPassed / appearedCount) * 100).toFixed(2)) : Number(s.pass_percentage || 0);

      return {
        exam_id: eid,
        exam_title: String(exam?.exam_title || eid),
        college_id: cid,
        college_name: String(col?.college_name || cid),
        class_id: clsid,
        class_name: String(cls?.class_name || clsid),
        year_level: (Number(cls?.year_level) === 2 ? 2 : 1) as 1 | 2,
        subject_id: sid,
        subject_code: String(sub?.subject_code || ''),
        subject_name: String(sub?.subject_name || sid),
        teacher_id: tid,
        teacher_name: String(tch?.full_name || tid),
        submission_id: String(s.submission_id),
        workflow_status: mapCanonicalTeacherStatus(s.workflow_status || s.status),
        total_students: Number(s.total_students || 0),
        appeared: appearedCount,
        absent: Number(s.absent_count || 0),
        passed: adjPassed,
        failed: adjFailed,
        pass_percentage: adjPassPct,
        average_marks: avgMarks,
        highest_marks: marksArr.length > 0 ? Math.max(...marksArr) : null,
        lowest_marks: marksArr.length > 0 ? Math.min(...marksArr) : null,
        submitted_at: s.submitted_at ? String(s.submitted_at) : null,
        version_no: Number(s.version_no || 1),
        remarks: String(s.controller_remarks || ''),
      };
    })
    .sort((a, b) => a.year_level - b.year_level || a.subject_name.localeCompare(b.subject_name));

  const firstYearSubjects = subjectPerformance.filter((s) => s.year_level === 1);
  const secondYearSubjects = subjectPerformance.filter((s) => s.year_level === 2);

  // 2. Teacher Progress Rows (across active Teacher_Assignments for target exam(s))
  const targetExamIdsForAssignments = effectiveExamId
    ? [effectiveExamId]
    : allExams.slice(0, 3).map((e) => String(e.exam_id));

  const teacherProgress: AnalyticsTeacherProgressRow[] = [];
  for (const eid of targetExamIdsForAssignments) {
    const exam = examMap.get(eid);
    for (const a of allAssignments) {
      const cid = String(a.college_id);
      const tid = String(a.teacher_id);
      const clsid = String(a.class_id);
      const sid = String(a.subject_id);
      if (!matchesCollegeAndTehsil(cid)) continue;
      if (effectiveTeacherId && tid !== effectiveTeacherId) continue;
      if (reqClassId && clsid !== reqClassId) continue;
      if (reqSubjectId && sid !== reqSubjectId) continue;

      const key = `${eid}|${cid}|${clsid}|${sid}|${tid}`;
      const subRow = subByComposite.get(key);
      const wfStatus = subRow
        ? mapCanonicalTeacherStatus(subRow.workflow_status || subRow.status)
        : 'NOT_SUBMITTED';

      if (reqStatus && wfStatus !== reqStatus) continue;
      if (subRow && !inDateRange(String(subRow.submitted_at || subRow.updated_at || ''), reqDateFrom, reqDateTo)) {
        continue;
      }
      if (!subRow && (reqDateFrom || reqDateTo)) continue;

      const col = collegeMap.get(cid);
      const cls = classMap.get(clsid);
      const sub = subjectMap.get(sid);
      const tch = teacherMap.get(tid);

      teacherProgress.push({
        assignment_id: String(a.assignment_id),
        teacher_id: tid,
        teacher_name: String(tch?.full_name || tid),
        designation: String(tch?.designation || 'Teacher'),
        college_id: cid,
        college_name: String(col?.college_name || cid),
        exam_id: eid,
        exam_title: String(exam?.exam_title || eid),
        class_id: clsid,
        class_name: String(cls?.class_name || clsid),
        year_level: (Number(cls?.year_level) === 2 ? 2 : 1) as 1 | 2,
        subject_id: sid,
        subject_code: String(sub?.subject_code || ''),
        subject_name: String(sub?.subject_name || sid),
        submission_id: subRow ? String(subRow.submission_id) : null,
        workflow_status: wfStatus,
        total_students: subRow ? Number(subRow.total_students || 0) : 0,
        appeared: subRow ? Number(subRow.appeared_count || 0) : 0,
        absent: subRow ? Number(subRow.absent_count || 0) : 0,
        passed: subRow ? Number(subRow.passed_count || 0) : 0,
        failed: subRow ? Number(subRow.failed_count || 0) : 0,
        pass_percentage: subRow ? Number(subRow.pass_percentage || 0) : 0,
        submitted_at: subRow?.submitted_at ? String(subRow.submitted_at) : null,
        reviewed_at: subRow?.reviewed_at ? String(subRow.reviewed_at) : null,
        remarks: subRow ? String(subRow.controller_remarks || '') : '',
        version_no: subRow ? Number(subRow.version_no || 1) : 0,
      });
    }
  }

  // 3. Individual Student Result Rows (for Teacher & Controller drill-down, also available to District filtered)
  const studentResults: AnalyticsStudentResultRow[] = [];
  for (const r of filteredEntries) {
    const compKey = `${r.exam_id}|${r.college_id}|${r.class_id}|${r.subject_id}|${r.teacher_id}`;
    const subRow = (r.submission_id ? subById.get(String(r.submission_id)) : undefined) || subByComposite.get(compKey);
    const subStatus = subRow
      ? mapCanonicalTeacherStatus(subRow.workflow_status || subRow.status)
      : 'DRAFT';
    if (reqStatus && subStatus !== reqStatus) continue;

    const st = studentMap.get(String(r.student_id));
    const exam = examMap.get(String(r.exam_id));
    const col = collegeMap.get(String(r.college_id));
    const cls = classMap.get(String(r.class_id));
    const sub = subjectMap.get(String(r.subject_id));
    const tch = teacherMap.get(String(r.teacher_id));

    const isAbsent = Number(r.is_absent) === 1;
    const rawMarks =
      isAbsent || r.marks_obtained === null || r.marks_obtained === undefined
        ? null
        : Number(r.marks_obtained);
    const maxMarks = Number(r.max_marks || 100);
    const passMarks = Number(r.pass_marks || 33);
    const grace =
      !isAbsent && rawMarks !== null
        ? graceByKey.get(`${r.exam_id}|${r.college_id}|${r.student_id}|${r.subject_id}`) || 0
        : 0;
    const finalMarks =
      rawMarks !== null && grace > 0
        ? Math.min(maxMarks, Number((rawMarks + grace).toFixed(2)))
        : rawMarks;
    const computedStatus: 'PASS' | 'FAIL' | 'ABSENT' = isAbsent
      ? 'ABSENT'
      : finalMarks !== null && grace > 0
        ? finalMarks >= passMarks
          ? 'PASS'
          : 'FAIL'
        : (String(r.computed_status || 'FAIL') as 'PASS' | 'FAIL' | 'ABSENT');

    studentResults.push({
      result_id: String(r.result_id),
      exam_id: String(r.exam_id),
      exam_title: String(exam?.exam_title || r.exam_id),
      college_id: String(r.college_id),
      college_name: String(col?.college_name || r.college_id),
      class_id: String(r.class_id),
      class_name: String(cls?.class_name || r.class_id),
      year_level: (Number(cls?.year_level) === 2 ? 2 : 1) as 1 | 2,
      subject_id: String(r.subject_id),
      subject_code: String(sub?.subject_code || ''),
      subject_name: String(sub?.subject_name || r.subject_id),
      teacher_id: String(r.teacher_id),
      teacher_name: String(tch?.full_name || r.teacher_id),
      student_id: String(r.student_id),
      roll_no: String(st?.roll_no || r.student_id),
      student_name: String(st?.student_name || 'Unknown Student'),
      father_name: String(st?.father_name || ''),
      marks_obtained: finalMarks,
      original_marks: grace > 0 ? rawMarks : undefined,
      grace_marks: grace > 0 ? grace : undefined,
      has_grace_marks: grace > 0 ? true : undefined,
      max_marks: maxMarks,
      pass_marks: passMarks,
      is_absent: isAbsent,
      computed_status: computedStatus,
      teacher_remark: String(r.teacher_remark || ''),
      submission_status: subStatus,
      updated_at: String(r.updated_at || ''),
    });
  }
  studentResults.sort((a, b) => a.roll_no.localeCompare(b.roll_no));

  // 4. Unique Students Calculation (distinct students, NEVER summed across subjects)
  const computeUniqueForColleges = (collegeIdsSet?: Set<string>) => {
    let year1 = 0;
    let year2 = 0;
    const seen = new Set<string>();
    for (const st of allStudents) {
      const cid = String(st.college_id);
      if (!matchesCollegeAndTehsil(cid)) continue;
      if (collegeIdsSet && !collegeIdsSet.has(cid)) continue;
      if (reqClassId && String(st.class_id) !== reqClassId) continue;
      const sid = String(st.student_id);
      if (seen.has(sid)) continue;
      seen.add(sid);
      const cls = classMap.get(String(st.class_id));
      if (Number(cls?.year_level) === 2) year2 += 1;
      else year1 += 1;
    }
    return { total: seen.size, year1, year2 };
  };

  // For Teacher scope, unique students comes from distinct student_ids in filteredEntries
  const teacherUniqueStudents = isTeacher
    ? new Set(filteredEntries.map((r) => String(r.student_id))).size
    : computeUniqueForColleges().total;

  // 5. College Performance & Ranking (District scope)
  const collegePerformance: AnalyticsCollegePerformanceRow[] = [];
  if (isDistrict) {
    const latestColSubByCollege = new Map<string, Record<string, unknown>>();
    for (const cs of allCollegeSubs) {
      if (effectiveExamId && String(cs.exam_id) !== effectiveExamId) continue;
      const cid = String(cs.college_id);
      if (!latestColSubByCollege.has(cid)) {
        latestColSubByCollege.set(cid, cs);
      }
    }

    for (const c of authorizedColleges) {
      const cid = String(c.college_id);
      if (!matchesCollegeAndTehsil(cid)) continue;

      const colSubRows = subjectPerformance.filter((sp) => sp.college_id === cid);
      const colAssigns = allAssignments.filter((a) => String(a.college_id) === cid);
      const cs = latestColSubByCollege.get(cid);
      const districtStatus = cs
        ? mapCanonicalDistrictStatus(cs.workflow_status || cs.status)
        : 'NOT_SUBMITTED';

      if (
        reqStatus &&
        ['DISTRICT_SUBMITTED', 'DISTRICT_RETURNED', 'DISTRICT_ACCEPTED', 'NOT_SUBMITTED'].includes(reqStatus) &&
        districtStatus !== reqStatus
      ) {
        continue;
      }

      const uniqueCounts = computeUniqueForColleges(new Set([cid]));
      const appeared = colSubRows.reduce((s, r) => s + r.appeared, 0);
      const absent = colSubRows.reduce((s, r) => s + r.absent, 0);
      const passed = colSubRows.reduce((s, r) => s + r.passed, 0);
      const failed = colSubRows.reduce((s, r) => s + r.failed, 0);
      const passPct = appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0;
      const approvedSubjects = colSubRows.filter((r) => r.workflow_status === 'CONTROLLER_APPROVED').length;

      collegePerformance.push({
        rank: 0,
        college_id: cid,
        college_code: String(c.college_code),
        college_name: String(c.college_name),
        tehsil: String(c.tehsil || ''),
        unique_registered_students: uniqueCounts.total,
        first_year_students: uniqueCounts.year1,
        second_year_students: uniqueCounts.year2,
        appeared,
        absent,
        passed,
        failed,
        pass_percentage: passPct,
        approved_subjects: approvedSubjects,
        total_assigned_subjects: colAssigns.length,
        district_status: districtStatus,
        submission_ref: cs ? String(cs.college_submission_id) : null,
        submitted_at: cs?.submitted_at ? String(cs.submitted_at) : null,
      });
    }

    collegePerformance.sort((a, b) => b.pass_percentage - a.pass_percentage || b.appeared - a.appeared);
    collegePerformance.forEach((row, idx) => {
      row.rank = idx + 1;
    });
  }

  // 6. First Year vs Second Year Comparison
  const uniqueScopeCounts = isTeacher
    ? { total: teacherUniqueStudents, year1: 0, year2: 0 }
    : computeUniqueForColleges();

  const sumSubs = (rows: AnalyticsSubjectPerformanceRow[]) => {
    const appeared = rows.reduce((acc, r) => acc + r.appeared, 0);
    const absent = rows.reduce((acc, r) => acc + r.absent, 0);
    const passed = rows.reduce((acc, r) => acc + r.passed, 0);
    const failed = rows.reduce((acc, r) => acc + r.failed, 0);
    return {
      appeared,
      absent,
      passed,
      failed,
      pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0,
    };
  };

  const y1Agg = sumSubs(firstYearSubjects);
  const y2Agg = sumSubs(secondYearSubjects);

  const subjectCompMap = new Map<
    string,
    {
      subject_id: string;
      subject_name: string;
      subject_code: string;
      y1App: number;
      y1Pass: number;
      y2App: number;
      y2Pass: number;
    }
  >();
  for (const sp of subjectPerformance) {
    const entry = subjectCompMap.get(sp.subject_id) || {
      subject_id: sp.subject_id,
      subject_name: sp.subject_name,
      subject_code: sp.subject_code,
      y1App: 0,
      y1Pass: 0,
      y2App: 0,
      y2Pass: 0,
    };
    if (sp.year_level === 1) {
      entry.y1App += sp.appeared;
      entry.y1Pass += sp.passed;
    } else {
      entry.y2App += sp.appeared;
      entry.y2Pass += sp.passed;
    }
    subjectCompMap.set(sp.subject_id, entry);
  }

  const yearComparison: AnalyticsYearComparison = {
    first_year: {
      label: 'First Year (HSSC-I)',
      unique_students: isTeacher
        ? new Set(filteredEntries.filter((e) => Number(classMap.get(String(e.class_id))?.year_level) !== 2).map((e) => String(e.student_id))).size
        : uniqueScopeCounts.year1,
      subject_entries: firstYearSubjects.length,
      ...y1Agg,
    },
    second_year: {
      label: 'Second Year (HSSC-II)',
      unique_students: isTeacher
        ? new Set(filteredEntries.filter((e) => Number(classMap.get(String(e.class_id))?.year_level) === 2).map((e) => String(e.student_id))).size
        : uniqueScopeCounts.year2,
      subject_entries: secondYearSubjects.length,
      ...y2Agg,
    },
    by_subject: Array.from(subjectCompMap.values()).map((x) => ({
      subject_id: x.subject_id,
      subject_name: x.subject_name,
      subject_code: x.subject_code,
      first_year_pass_pct: x.y1App > 0 ? Number(((x.y1Pass / x.y1App) * 100).toFixed(1)) : 0,
      second_year_pass_pct: x.y2App > 0 ? Number(((x.y2Pass / x.y2App) * 100).toFixed(1)) : 0,
      first_year_appeared: x.y1App,
      second_year_appeared: x.y2App,
    })),
  };

  // 7. Examination History (District & Controller scoped)
  const examHistory: AnalyticsExamHistoryRow[] = isTeacher
    ? []
    : allExams.map((e) => {
        const eid = String(e.exam_id);
        const colSubs = allCollegeSubs.filter((cs) => {
          if (String(cs.exam_id) !== eid) return false;
          return matchesCollegeAndTehsil(String(cs.college_id));
        });
        const seenLatest = new Map<string, Record<string, unknown>>();
        for (const cs of colSubs) {
          const cid = String(cs.college_id);
          if (!seenLatest.has(cid)) seenLatest.set(cid, cs);
        }
        const latestArr = Array.from(seenLatest.values());
        const tSubs = allTeacherSubs.filter((ts) => String(ts.exam_id) === eid && matchesCollegeAndTehsil(String(ts.college_id)));
        const appeared = tSubs.reduce((acc, r) => acc + Number(r.appeared_count || 0), 0);
        const passed = tSubs.reduce((acc, r) => acc + Number(r.passed_count || 0), 0);
        return {
          exam_id: eid,
          exam_code: String(e.exam_code),
          exam_title: String(e.exam_title),
          exam_type: String(e.exam_type),
          academic_session: String(e.academic_session),
          status: String(e.status) as ExamStatus,
          start_date: String(e.start_date || ''),
          end_date: String(e.end_date || ''),
          submission_deadline: String(e.submission_deadline || ''),
          colleges_submitted: latestArr.length,
          colleges_accepted: latestArr.filter((x) => mapCanonicalDistrictStatus(x.workflow_status || x.status) === 'DISTRICT_ACCEPTED').length,
          colleges_returned: latestArr.filter((x) => mapCanonicalDistrictStatus(x.workflow_status || x.status) === 'DISTRICT_RETURNED').length,
          total_appeared: appeared,
          total_passed: passed,
          pass_percentage: appeared > 0 ? Number(((passed / appeared) * 100).toFixed(2)) : 0,
        };
      });

  // 8. Dynamic Form Reports & Pending Data Collection
  const formReports: AnalyticsFormReportRow[] = [];
  const pendingItems: AnalyticsPendingItemRow[] = [];

  if (!isTeacher) {
    const allFormTemplates = db.prepare('SELECT * FROM Form_Templates ORDER BY updated_at DESC').all() as Array<
      Record<string, unknown>
    >;
    const allFormAssignments = db
      .prepare("SELECT * FROM Form_Assignments WHERE COALESCE(status, 'ACTIVE') = 'ACTIVE'")
      .all() as Array<Record<string, unknown>>;
    const allFormSubmissions = db.prepare('SELECT * FROM Form_Submissions').all() as Array<Record<string, unknown>>;

    const activeCollegeIds = allColleges.filter((c) => Number(c.is_active) === 1).map((c) => String(c.college_id));

    for (const ft of allFormTemplates) {
      const formId = String(ft.form_id);
      const fScope = String(ft.scope_level) as FormScopeLevel;
      const fOwnerCol = ft.owner_college_id ? String(ft.owner_college_id) : null;

      if (isController) {
        const assignsForForm = allFormAssignments.filter((a) => String(a.form_id) === formId);
        const isOwnCollegeForm = fScope === 'COLLEGE' && fOwnerCol === ownCollegeId;
        const isAssignedDistrictForm =
          fScope === 'DISTRICT' &&
          String(ft.status) !== 'DRAFT' &&
          assignsForForm.some(
            (a) =>
              String(a.target_type) === 'ALL_COLLEGES' ||
              (String(a.target_type) === 'COLLEGES' && String(a.target_college_id) === ownCollegeId)
          );
        if (!isOwnCollegeForm && !isAssignedDistrictForm) continue;
      } else {
        // District reports cover district-level forms (or specific college if filtered)
        if (fScope !== 'DISTRICT') continue;
      }

      if (!inDateRange(String(ft.created_at || ''), reqDateFrom, reqDateTo)) continue;

      const assigns = allFormAssignments.filter((a) => String(a.form_id) === formId);
      const subs = allFormSubmissions.filter((s) => String(s.form_id) === formId);

      let totalAssigned = 0;
      const submittedEntities = new Set<string>();
      const draftEntities = new Set<string>();

      if (fScope === 'DISTRICT') {
        const targetCols = assigns.some((a) => String(a.target_type) === 'ALL_COLLEGES')
          ? activeCollegeIds
          : assigns.filter((a) => String(a.target_type) === 'COLLEGES' && a.target_college_id).map((a) => String(a.target_college_id));
        const scopedTargetCols = isController
          ? targetCols.filter((cid) => cid === ownCollegeId)
          : targetCols.filter((cid) => matchesCollegeAndTehsil(cid));
        totalAssigned = new Set(scopedTargetCols).size;

        for (const s of subs) {
          const cid = String(s.college_id || s.submitted_by_user_id);
          if (!scopedTargetCols.includes(cid)) continue;
          if (String(s.status) === 'SUBMITTED') submittedEntities.add(cid);
          else draftEntities.add(cid);
        }

        // Pending district forms for assigned colleges
        if (String(ft.status) === 'PUBLISHED') {
          for (const cid of new Set(scopedTargetCols)) {
            if (!submittedEntities.has(cid)) {
              const col = collegeMap.get(cid);
              pendingItems.push({
                item_type: 'DYNAMIC_FORM',
                reference_id: formId,
                title: String(ft.title),
                context: 'District Form Response Pending',
                assigned_to: String(col?.college_name || cid),
                college_name: String(col?.college_name || cid),
                status: draftEntities.has(cid) ? 'DRAFT' : 'PENDING',
                deadline: ft.deadline_at ? String(ft.deadline_at) : null,
              });
            }
          }
        }
      } else if (fOwnerCol) {
        const collegeTeacherUsers = allUsers.filter(
          (u) => String(u.college_id) === fOwnerCol && String(u.role) === 'TEACHER' && Number(u.is_active) === 1
        );
        const targetUsers = assigns.some((a) => String(a.target_type) === 'ALL_COLLEGE_TEACHERS')
          ? collegeTeacherUsers.map((u) => String(u.user_id))
          : assigns.filter((a) => String(a.target_type) === 'USERS' && a.target_user_id).map((a) => String(a.target_user_id));
        const uniqUsers = Array.from(new Set(targetUsers));
        totalAssigned = uniqUsers.length;

        for (const s of subs) {
          const uid = String(s.submitted_by_user_id);
          if (String(s.status) === 'SUBMITTED') submittedEntities.add(uid);
          else draftEntities.add(uid);
        }

        if (String(ft.status) === 'PUBLISHED') {
          const colName = String(collegeMap.get(fOwnerCol)?.college_name || fOwnerCol);
          for (const uid of uniqUsers) {
            if (!submittedEntities.has(uid)) {
              const u = userMap.get(uid);
              pendingItems.push({
                item_type: 'DYNAMIC_FORM',
                reference_id: formId,
                title: String(ft.title),
                context: 'College Form Response Pending',
                assigned_to: String(u?.full_name || uid),
                college_name: colName,
                status: draftEntities.has(uid) ? 'DRAFT' : 'PENDING',
                deadline: ft.deadline_at ? String(ft.deadline_at) : null,
              });
            }
          }
        }
      }

      const submittedCount = submittedEntities.size;
      const draftCount = Array.from(draftEntities).filter((id) => !submittedEntities.has(id)).length;
      const pendingCount = Math.max(0, totalAssigned - submittedCount);
      const lastSubAt = subs
        .filter((s) => String(s.status) === 'SUBMITTED' && s.submitted_at)
        .map((s) => String(s.submitted_at))
        .sort()
        .pop() || null;

      formReports.push({
        form_id: formId,
        title: String(ft.title),
        scope_level: fScope,
        owner_college_id: fOwnerCol,
        owner_college_name: fOwnerCol ? String(collegeMap.get(fOwnerCol)?.college_name || fOwnerCol) : null,
        status: String(ft.status) as FormStatus,
        is_mandatory: Number(ft.is_mandatory ?? 1) === 1,
        deadline_at: ft.deadline_at ? String(ft.deadline_at) : null,
        total_assigned: totalAssigned,
        total_submitted: submittedCount,
        total_drafts: draftCount,
        total_pending: pendingCount,
        completion_percentage:
          totalAssigned > 0 ? Number(((Math.min(submittedCount, totalAssigned) / totalAssigned) * 100).toFixed(1)) : 0,
        last_submitted_at: lastSubAt,
      });
    }
  }

  // Add unsubmitted/returned teacher result sheets to pendingItems (for Controller) or unsubmitted colleges (for District)
  if (isController) {
    for (const tp of teacherProgress) {
      if (['NOT_SUBMITTED', 'DRAFT', 'CONTROLLER_RETURNED'].includes(tp.workflow_status)) {
        pendingItems.push({
          item_type: 'RESULT_SHEET',
          reference_id: tp.submission_id || tp.assignment_id,
          title: `${tp.subject_name} (${tp.class_name})`,
          context: tp.exam_title,
          assigned_to: tp.teacher_name,
          college_name: tp.college_name,
          status: tp.workflow_status,
          deadline: selectedExamRow?.submission_deadline ? String(selectedExamRow.submission_deadline) : null,
        });
      }
    }
  } else if (isDistrict) {
    for (const cp of collegePerformance) {
      if (['NOT_SUBMITTED', 'DISTRICT_RETURNED'].includes(cp.district_status)) {
        pendingItems.push({
          item_type: 'RESULT_SHEET',
          reference_id: cp.submission_ref || cp.college_id,
          title: selectedExamRow ? String(selectedExamRow.exam_title) : 'Examination Submission',
          context: `Tehsil ${cp.tehsil}`,
          assigned_to: cp.college_name,
          college_name: cp.college_name,
          status: cp.district_status,
          deadline: selectedExamRow?.submission_deadline ? String(selectedExamRow.submission_deadline) : null,
        });
      }
    }
  }

  // Overall KPIs
  const totalAppeared = subjectPerformance.reduce((s, r) => s + r.appeared, 0);
  const totalAbsent = subjectPerformance.reduce((s, r) => s + r.absent, 0);
  const totalPassed = subjectPerformance.reduce((s, r) => s + r.passed, 0);
  const totalFailed = subjectPerformance.reduce((s, r) => s + r.failed, 0);
  const overallPassPct = totalAppeared > 0 ? Number(((totalPassed / totalAppeared) * 100).toFixed(2)) : 0;

  const totalFormAssigned = formReports.reduce((s, f) => s + f.total_assigned, 0);
  const totalFormSubmitted = formReports.reduce((s, f) => s + f.total_submitted, 0);
  const formsCompletionPct =
    totalFormAssigned > 0 ? Number(((Math.min(totalFormSubmitted, totalFormAssigned) / totalFormAssigned) * 100).toFixed(1)) : 0;

  const totalSubmissions = isDistrict ? collegePerformance.filter((c) => c.district_status !== 'NOT_SUBMITTED').length : teacherProgress.filter((t) => t.workflow_status !== 'NOT_SUBMITTED').length;
  const approvedOrAccepted = isDistrict
    ? collegePerformance.filter((c) => c.district_status === 'DISTRICT_ACCEPTED').length
    : teacherProgress.filter((t) => t.workflow_status === 'CONTROLLER_APPROVED').length;

  return {
    scope,
    generated_at: new Date().toISOString(),
    viewer: {
      user_id: caller.user_id,
      full_name: caller.full_name,
      role: caller.role,
      college_id: ownCollegeId,
      college_name: ownCollegeId ? String(collegeMap.get(ownCollegeId)?.college_name || caller.college_name || '') : null,
      teacher_id: ownTeacherId,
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
      date_to: reqDateTo || undefined,
    },
    selected_exam: selectedExamRow
      ? {
          exam_id: String(selectedExamRow.exam_id),
          exam_code: String(selectedExamRow.exam_code),
          exam_title: String(selectedExamRow.exam_title),
          exam_type: String(selectedExamRow.exam_type),
          academic_session: String(selectedExamRow.academic_session),
          status: String(selectedExamRow.status) as ExamStatus,
        }
      : null,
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
      forms_completion_percentage: formsCompletionPct,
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
    pending_items: pendingItems,
  };
}
