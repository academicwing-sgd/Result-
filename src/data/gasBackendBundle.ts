import appsscriptJson from '../../GAS_BACKEND/appsscript.json?raw';
import configGs from '../../GAS_BACKEND/Config.gs?raw';
import sheetRepositoryGs from '../../GAS_BACKEND/SheetRepository.gs?raw';
import securityGs from '../../GAS_BACKEND/Security.gs?raw';
import bootstrapGs from '../../GAS_BACKEND/Bootstrap.gs?raw';
import auditNotificationServiceGs from '../../GAS_BACKEND/AuditNotificationService.gs?raw';
import authServiceGs from '../../GAS_BACKEND/AuthService.gs?raw';
import usersServiceGs from '../../GAS_BACKEND/UsersService.gs?raw';
import masterDataServiceGs from '../../GAS_BACKEND/MasterDataService.gs?raw';
import examAdminServiceGs from '../../GAS_BACKEND/ExamAdminService.gs?raw';
import controllerServiceGs from '../../GAS_BACKEND/ControllerService.gs?raw';
import teacherServiceGs from '../../GAS_BACKEND/TeacherService.gs?raw';
import formServiceGs from '../../GAS_BACKEND/FormService.gs?raw';
import reportServiceGs from '../../GAS_BACKEND/ReportService.gs?raw';
import driveServiceGs from '../../GAS_BACKEND/DriveService.gs?raw';
import routerGs from '../../GAS_BACKEND/Router.gs?raw';
import seedControllersGs from '../../GAS_BACKEND/SeedControllers.gs?raw';
import readmeMd from '../../GAS_BACKEND/README.md?raw';

export interface GasBackendFileEntry {
  order: number;
  fileName: string;
  appsScriptName: string;
  isManifest?: boolean;
  summary: string;
  content: string;
}

export const GAS_BACKEND_FILES: GasBackendFileEntry[] = [
  {
    order: 1,
    fileName: 'appsscript.json',
    appsScriptName: 'appsscript.json',
    isManifest: true,
    summary: 'Enable "Show appsscript.json manifest file in editor" in Project Settings, then replace its content.',
    content: appsscriptJson,
  },
  {
    order: 2,
    fileName: 'Config.gs',
    appsScriptName: 'Config',
    summary: '28-worksheet schemas and security/session/PBKDF2 constants.',
    content: configGs,
  },
  {
    order: 3,
    fileName: 'SheetRepository.gs',
    appsScriptName: 'SheetRepository',
    summary: 'LockService concurrency guard, caching, Asia/Karachi dates, and atomic batch writes.',
    content: sheetRepositoryGs,
  },
  {
    order: 4,
    fileName: 'Security.gs',
    appsScriptName: 'Security',
    summary: 'HMAC gateway verification, PBKDF2 hashing, sessions, and RBAC/college scope guards.',
    content: securityGs,
  },
  {
    order: 5,
    fileName: 'Bootstrap.gs',
    appsScriptName: 'Bootstrap',
    summary: 'Creates all 28 worksheets, 18 default Settings, Drive folders, and daily trigger.',
    content: bootstrapGs,
  },
  {
    order: 6,
    fileName: 'AuditNotificationService.gs',
    appsScriptName: 'AuditNotificationService',
    summary: 'Immutable audit logs, workflow trails, in-app notifications, and deadline reminders.',
    content: auditNotificationServiceGs,
  },
  {
    order: 7,
    fileName: 'AuthService.gs',
    appsScriptName: 'AuthService',
    summary: 'Bootstrap status, initial System Admin claim, login/logout, password change, sessions.',
    content: authServiceGs,
  },
  {
    order: 8,
    fileName: 'UsersService.gs',
    appsScriptName: 'UsersService',
    summary: 'Colleges registry, user accounts, password resets, activation, and lockouts.',
    content: usersServiceGs,
  },
  {
    order: 9,
    fileName: 'MasterDataService.gs',
    appsScriptName: 'MasterDataService',
    summary: 'College updates, Classes CRUD, Subjects CRUD, Settings, and Audit Logs.',
    content: masterDataServiceGs,
  },
  {
    order: 10,
    fileName: 'ExamAdminService.gs',
    appsScriptName: 'ExamAdminService',
    summary: 'Examinations management, District analytics/rankings, and college submission reviews.',
    content: examAdminServiceGs,
  },
  {
    order: 11,
    fileName: 'ControllerService.gs',
    appsScriptName: 'ControllerService',
    summary: 'Teachers, assignments, student CRUD/CSV import, monitoring, consolidation, district submit.',
    content: controllerServiceGs,
  },
  {
    order: 12,
    fileName: 'TeacherService.gs',
    appsScriptName: 'TeacherService',
    summary: 'Teacher dashboard, subject result sheet loading, draft save, and final submission.',
    content: teacherServiceGs,
  },
  {
    order: 13,
    fileName: 'FormService.gs',
    appsScriptName: 'FormService',
    summary: 'Dynamic forms (21 field types), Drive uploads, submission validation, and analytics.',
    content: formServiceGs,
  },
  {
    order: 14,
    fileName: 'ReportService.gs',
    appsScriptName: 'ReportService',
    summary: 'Role-scoped Teacher, Controller, and District reporting with all 9 filters.',
    content: reportServiceGs,
  },
  {
    order: 15,
    fileName: 'DriveService.gs',
    appsScriptName: 'DriveService',
    summary: 'Daily/manual Drive backups, retention pruning, confirmed restoration, security posture.',
    content: driveServiceGs,
  },
  {
    order: 16,
    fileName: 'Router.gs',
    appsScriptName: 'Router',
    summary: 'Web App doGet health check and signed doPost API dispatcher.',
    content: routerGs,
  },
  {
    order: 17,
    fileName: 'SeedControllers.gs',
    appsScriptName: 'SeedControllers',
    summary: 'One-time seed script for all 36 District Sargodha colleges & Controller accounts (PIN = last 4 phone digits).',
    content: seedControllersGs,
  },
];

export const GAS_BACKEND_README = readmeMd;
