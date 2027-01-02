/**
 * Google Apps Script Web App HTTP Entry Point (doGet / doPost) for GAS_BACKEND.
 * Verifies HMAC-SHA256 gateway signatures and dispatches every frontend/gateway action.
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'HED Sargodha Examination & Result Management GAS Backend',
    version: '2026-12-24-college-branding',
    worksheetsConfigured: Object.keys(SHEET_SCHEMAS).length,
    timestamp: new Date().toISOString()
  });
}

function doPost(e) {
  try {
    SheetRepository.clearExecCache();
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(rawBody);
    const meta = body._gateway || {};
    const action = body.action;
    const payload = body.payload || {};
    const token = body.token || null;
    const ipHash = meta.ipHash || '';

    Security.verifyGatewaySignature(action, payload, token, meta.timestamp, meta.nonce, meta.signature);

    let result;
    switch (action) {
      case 'auth.bootstrapStatus':
        result = AuthService.getBootstrapStatus();
        break;
      case 'auth.claimAdmin':
        result = AuthService.claimSystemAdmin(payload, ipHash);
        break;
      case 'auth.login':
        result = AuthService.login(payload, ipHash);
        break;
      case 'auth.logout':
        result = AuthService.logout(token, ipHash);
        break;
      case 'auth.me':
        result = AuthService.me(token);
        break;
      case 'auth.changePassword':
        result = AuthService.changePassword(token, payload, ipHash);
        break;
      case 'dashboard.summary':
        result = AuthService.getDashboardSummary(token);
        break;
      case 'colleges.list':
        result = UsersService.listColleges(token);
        break;
      case 'colleges.create':
        result = UsersService.createCollege(token, payload, ipHash);
        break;
      case 'colleges.update':
        result = MasterDataService.updateCollege(token, payload, ipHash);
        break;
      case 'colleges.setStatus':
        result = MasterDataService.setCollegeStatus(token, payload, ipHash);
        break;
      case 'colleges.privateSummary':
        result = UsersService.getCollegePrivateSummary(token, payload);
        break;
      case 'classes.list':
        result = MasterDataService.listClasses(token);
        break;
      case 'classes.create':
        result = MasterDataService.createClass(token, payload, ipHash);
        break;
      case 'classes.update':
        result = MasterDataService.updateClass(token, payload, ipHash);
        break;
      case 'classes.setStatus':
        result = MasterDataService.setClassStatus(token, payload, ipHash);
        break;
      case 'subjects.list':
        result = MasterDataService.listSubjects(token);
        break;
      case 'subjects.create':
        result = MasterDataService.createSubject(token, payload, ipHash);
        break;
      case 'subjects.update':
        result = MasterDataService.updateSubject(token, payload, ipHash);
        break;
      case 'subjects.setStatus':
        result = MasterDataService.setSubjectStatus(token, payload, ipHash);
        break;
      case 'examinations.list':
        result = ExamAdminService.listExaminations(token);
        break;
      case 'examinations.create':
        result = ExamAdminService.createExamination(token, payload, ipHash);
        break;
      case 'examinations.update':
        result = ExamAdminService.updateExamination(token, payload, ipHash);
        break;
      case 'examinations.setStatus':
        result = ExamAdminService.setExamStatus(token, payload, ipHash);
        break;
      case 'district.analytics':
        result = ExamAdminService.getDistrictAnalytics(token, payload);
        break;
      case 'district.submissionDetail':
        result = ExamAdminService.getSubmissionDetail(token, payload);
        break;
      case 'district.reviewSubmission':
        result = ExamAdminService.reviewSubmission(token, payload, ipHash);
        break;
      case 'workflow.auditTrail':
        result = AuditNotificationService.getWorkflowAuditTrail(token, payload);
        break;
      case 'settings.list':
        result = MasterDataService.listSettings(token);
        break;
      case 'settings.update':
        result = MasterDataService.updateSettings(token, payload, ipHash);
        break;
      case 'academics.scheme.get':
        result = MasterDataService.getAcademicScheme(token);
        break;
      case 'academics.scheme.save':
        result = MasterDataService.saveAcademicScheme(token, payload, ipHash);
        break;
      case 'academics.scheme.setLock':
        result = MasterDataService.setAcademicSchemeLock(token, payload, ipHash);
        break;
      case 'controller.roster.getExclusions':
        result = TeacherService.getControllerRosterExclusions(token);
        break;
      case 'controller.roster.setExclusions':
        result = TeacherService.setControllerRosterExclusions(token, payload, ipHash);
        break;
      case 'controller.datesheet.get':
        result = MasterDataService.getDatesheetConfig(token, payload);
        break;
      case 'controller.datesheet.save':
        result = MasterDataService.saveDatesheetConfig(token, payload, ipHash);
        break;
      case 'teacher.portal.setHiddenStudents':
        result = TeacherService.setTeacherHiddenStudents(token, payload, ipHash);
        break;
      case 'backups.list':
        result = DriveService.listBackups(token);
        break;
      case 'backups.run':
        result = DriveService.runBackup(token, payload, ipHash);
        break;
      case 'backups.runDaily':
        result = DriveService.runDailyBackup(token, payload, ipHash);
        break;
      case 'backups.restore':
        result = DriveService.restoreBackup(token, payload, ipHash);
        break;
      case 'governance.securityStatus':
        result = DriveService.getSecurityStatus(token);
        break;
      case 'notifications.list':
        result = AuditNotificationService.listNotifications(token, payload);
        break;
      case 'notifications.markRead':
        result = AuditNotificationService.markNotificationRead(token, payload);
        break;
      case 'notifications.markAllRead':
        result = AuditNotificationService.markAllNotificationsRead(token);
        break;
      case 'notifications.checkDeadlines':
        result = AuditNotificationService.checkApproachingDeadlines(token);
        break;
      case 'notifications.sendReminder':
        result = AuditNotificationService.sendTargetedReminder(token, payload, ipHash);
        break;
      case 'audit.list':
        result = MasterDataService.listAuditLogs(token, payload);
        break;
      case 'users.list':
        result = UsersService.listUsers(token);
        break;
      case 'users.create':
        result = UsersService.createUser(token, payload, ipHash);
        break;
      case 'users.resetPassword':
        result = UsersService.resetPassword(token, payload, ipHash);
        break;
      case 'users.setStatus':
        result = UsersService.setAccountStatus(token, payload, ipHash);
        break;
      case 'users.unlock':
        result = UsersService.unlockUser(token, payload, ipHash);
        break;
      case 'sessions.active':
        result = AuthService.listActiveSessions(token);
        break;
      case 'sessions.revoke':
        result = AuthService.revokeSession(token, payload, ipHash);
        break;
      case 'controller.profile':
        result = ControllerService.getProfile(token, payload);
        break;
      case 'controller.teachers.list':
        result = ControllerService.listTeachers(token, payload);
        break;
      case 'controller.teachers.update':
        result = ControllerService.updateTeacher(token, payload, ipHash);
        break;
      case 'controller.teachers.delete':
        result = ControllerService.deleteTeacher(token, payload, ipHash);
        break;
      case 'controller.teachers.activity':
        result = ControllerService.getTeacherActivity(token, payload);
        break;
      case 'controller.teachers.import':
        result = ControllerService.bulkImportTeachers(token, payload, ipHash);
        break;
      case 'controller.assignments.list':
        result = ControllerService.listAssignments(token, payload);
        break;
      case 'controller.assignments.create':
        result = ControllerService.createAssignment(token, payload, ipHash);
        break;
      case 'controller.assignments.setStatus':
        result = ControllerService.setAssignmentStatus(token, payload, ipHash);
        break;
      case 'controller.assignments.delete':
        result = ControllerService.deleteAssignment(token, payload, ipHash);
        break;
      case 'controller.students.list':
        result = ControllerService.listStudents(token, payload);
        break;
      case 'controller.students.create':
        result = ControllerService.createStudent(token, payload, ipHash);
        break;
      case 'controller.students.update':
        result = ControllerService.updateStudent(token, payload, ipHash);
        break;
      case 'controller.students.setStatus':
        result = ControllerService.setStudentStatus(token, payload, ipHash);
        break;
      case 'controller.students.delete':
        result = ControllerService.deleteStudent(token, payload, ipHash);
        break;
      case 'controller.students.deleteBulk':
        result = ControllerService.deleteStudentsBulk(token, payload, ipHash);
        break;
      case 'controller.students.import':
        result = ControllerService.importStudents(token, payload, ipHash);
        break;
      case 'controller.students.promote':
        result = ControllerService.promoteStudents(token, payload, ipHash);
        break;
      case 'controller.imports.list':
        result = ControllerService.listImports(token, payload);
        break;
      case 'controller.monitoring.list':
        result = ControllerService.getMonitoring(token, payload);
        break;
      case 'controller.monitoring.entries':
        result = ControllerService.getSubmissionEntries(token, payload);
        break;
      case 'controller.monitoring.review':
        result = ControllerService.reviewTeacherSubmission(token, payload, ipHash);
        break;
      case 'controller.consolidation.get':
        result = ControllerService.getConsolidation(token, payload);
        break;
      case 'controller.consolidation.submit':
        result = ControllerService.submitConsolidation(token, payload, ipHash);
        break;
      case 'controller.moderation.list':
        result = ControllerService.listGraceMarks(token, payload);
        break;
      case 'controller.moderation.apply':
        result = ControllerService.applyGraceMarks(token, payload, ipHash);
        break;
      case 'controller.moderation.revert':
        result = ControllerService.revertGraceMarks(token, payload, ipHash);
        break;
      case 'teacher.records':
        result = TeacherService.getTeacherRecords(token, payload);
        break;
      case 'teacher.portal.dashboard':
        result = TeacherService.getDashboard(token);
        break;
      case 'teacher.portal.sheet':
        result = TeacherService.getSheet(token, payload);
        break;
      case 'teacher.portal.saveDraft':
        result = TeacherService.saveDraft(token, payload, ipHash);
        break;
      case 'teacher.portal.submit':
        result = TeacherService.submitSheet(token, payload, ipHash);
        break;
      case 'forms.catalogs':
        result = FormService.catalogs(token);
        break;
      case 'forms.list':
        result = FormService.list(token);
        break;
      case 'forms.get':
        result = FormService.get(token, payload);
        break;
      case 'forms.save':
        result = FormService.save(token, payload, ipHash);
        break;
      case 'forms.setStatus':
        result = FormService.setStatus(token, payload, ipHash);
        break;
      case 'forms.uploadFile':
        result = FormService.uploadFile(token, payload);
        break;
      case 'forms.getFile':
        result = FormService.getFile(token, payload);
        break;
      case 'forms.submit':
        result = FormService.submit(token, payload, ipHash);
        break;
      case 'forms.responses':
        result = FormService.responses(token, payload);
        break;
      case 'reports.generate':
        result = ReportService.generate(token, payload);
        break;
      case 'reports.logExport':
        result = ReportService.logExport(token, payload, ipHash);
        break;
      case 'reports.studentProgress':
        result = ReportService.getStudentProgress(token, payload);
        break;
      case 'public.results.meta':
        result = ReportService.getPublicResultsMeta();
        break;
      case 'public.results.lookup':
        result = ReportService.lookupPublicResult(payload, ipHash);
        break;
      case 'public.results.branding':
        result = ControllerService.getPublicBranding(payload);
        break;
      case 'controller.branding.get':
        result = ControllerService.getBranding(token, payload);
        break;
      case 'controller.branding.save':
        result = ControllerService.saveBranding(token, payload, ipHash);
        break;
      case 'controller.resultAccessCode.get':
        result = ControllerService.getResultAccessCode(token, payload);
        break;
      case 'controller.resultAccessCode.save':
        result = ControllerService.saveResultAccessCode(token, payload, ipHash);
        break;
      case 'controller.whatsapp.get':
        result = ControllerService.getWhatsappNumber(token, payload);
        break;
      case 'controller.whatsapp.save':
        result = ControllerService.saveWhatsappNumber(token, payload, ipHash);
        break;
      case 'controller.dispatch.get':
        result = ControllerService.getDispatchState(token, payload);
        break;
      case 'controller.dispatch.savePhones':
        result = ControllerService.saveDispatchPhones(token, payload);
        break;
      case 'controller.dispatch.updateStatus':
        result = ControllerService.updateDispatchStatus(token, payload);
        break;
      case 'system.gasStatus': {
        Security.requireSession(token, ['SYSTEM_ADMIN']);
        const props = PropertiesService.getScriptProperties();
        const ssId = props.getProperty(CONFIG.PROP_SPREADSHEET_ID);
        const driveId = props.getProperty(CONFIG.PROP_DRIVE_ROOT_FOLDER_ID);
        result = {
          gasConfigured: true,
          spreadsheetConfigured: Boolean(ssId),
          driveFolderConfigured: Boolean(driveId),
          backendMode: 'GAS_GOOGLE_SHEETS',
          gasReachable: true,
          gasMessage: 'Connected to live Google Apps Script Web App.',
          worksheets: Object.keys(SHEET_SCHEMAS)
        };
        break;
      }
      case 'system.bootstrapSheets': {
        const auth = Security.requireSession(token, ['SYSTEM_ADMIN']);
        result = initializeWorkbook28Sheets();
        AuditNotificationService.log(auth.user, 'WORKBOOK_BOOTSTRAP', 'Settings', result.spreadsheetId, 'Verified 28 Google Sheets worksheets', result, ipHash);
        break;
      }
      default:
        throw new Error('UNKNOWN_ACTION: ' + action);
    }

    return jsonResponse_({ ok: true, data: result });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
