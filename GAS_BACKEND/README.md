# Standalone Google Apps Script Backend (`GAS_BACKEND`)

**HED Sargodha College Examination & Result Management System**  
Higher Education Department (HED) Academic Wing — District Sargodha

This folder contains the complete, standalone Google Apps Script (V8 runtime) backend designed to power all 28 Google Sheets worksheets and Google Drive storage for the frontend application via either the Cloudflare Worker proxy (`worker/`) or the Node/Express proxy (`server.ts`).

---

## 1. Included Files (`16` Total)

| File | Responsibility |
| :--- | :--- |
| `appsscript.json` | V8 runtime manifest, `Asia/Karachi` timezone, OAuth scopes (Sheets, Drive, ScriptApp), Web App execution settings |
| `Config.gs` | `CONFIG` constants & exact 28-worksheet `SHEET_SCHEMAS` definitions |
| `SheetRepository.gs` | `LockService` concurrency guard, execution & Script caches, `Asia/Karachi` date normalization, plain-text `'@'` formatting, atomic batch/replace writes |
| `Security.gs` | HMAC-SHA256 gateway signature & nonce replay guard, salted+peppered PBKDF2-HMAC-SHA256 password hashing, SHA-256 sessions, RBAC & ownership guards |
| `Bootstrap.gs` | `initializeWorkbook28Sheets()`, 18 default `Settings` rows, Google Drive folders, `installDailyAutomationTrigger()`, `runScheduledDailyMaintenance()` |
| `AuditNotificationService.gs` | Append-only `Audit_Logs`, workflow audit trail builder, in-app notifications, deadline reminder sweep, per-user broadcast read state |
| `AuthService.gs` | `auth.bootstrapStatus`, `auth.claimAdmin`, `auth.login`, `auth.logout`, `auth.me`, `auth.changePassword`, `dashboard.summary`, active session management |
| `UsersService.gs` | Scoped College & User creation, password reset + notification, account activation/deactivation, lockout unlock, `colleges.privateSummary` |
| `MasterDataService.gs` | Colleges update/status, Classes CRUD, Subjects CRUD, Settings updates, filtered `Audit_Logs` retrieval |
| `ExamAdminService.gs` | Examinations create/update/status, classes/subjects config, District analytics & rankings, submission inspection & District accept/return |
| `ControllerService.gs` | Controller profile, Teacher profile/activity, Subject assignments, Student CRUD & bulk CSV/XLSX import, monitoring, consolidation & District submission |
| `TeacherService.gs` | Teacher portal dashboard, scoped result entry sheet, draft save/final submit, `teacher.records` lookup |
| `FormService.gs` | Dynamic Form Builder (21 field types, conditional logic, repeatable sections, versioning), Drive attachments, submission validation, analytics |
| `ReportService.gs` | Unified role-scoped analytics & reporting across 9 filter dimensions (Exams, Colleges, Tehsil, Class, Subject, Teacher, Status, Date Range) |
| `DriveService.gs` | Manual & automated daily Google Drive backups, retention pruning, confirmed pre-restore + workbook restoration, security posture telemetry |
| `Router.gs` | `doGet` health endpoint and signed `doPost` action dispatcher covering all 60+ API routes |

---

## 2. Step-by-Step Standalone Setup & Deployment Guide

### Step 1: Create the Central Google Spreadsheet
1. Open [Google Sheets](https://sheets.google.com) under the official HED Academic Wing Google account and create a new blank spreadsheet (e.g., `HED Sargodha Exam & Result Database`).
2. Copy the Spreadsheet ID from the URL:  
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`
3. *(Optional)* In Google Drive, create a root folder (e.g., `HED_Sargodha_Exam_Portal_Storage`) and copy its Folder ID from its Drive URL. If omitted, `Bootstrap.gs` creates the folder hierarchy automatically.

### Step 2: Create a Standalone Google Apps Script Project
1. Go to [script.google.com](https://script.google.com) and click **New project**.
2. Name the project `HED Sargodha Exam Backend`.
3. In **Project Settings** (gear icon):
   - Enable **"Show `appsscript.json` manifest file in editor"**.
   - Open `appsscript.json` in the editor and replace its contents with the exact contents of `GAS_BACKEND/appsscript.json`.
4. Copy every `.gs` file from `GAS_BACKEND/`:
   - Replace the default `Code.gs` or remove it once you add:
     - `Config.gs`
     - `SheetRepository.gs`
     - `Security.gs`
     - `Bootstrap.gs`
     - `AuditNotificationService.gs`
     - `AuthService.gs`
     - `UsersService.gs`
     - `MasterDataService.gs`
     - `ExamAdminService.gs`
     - `ControllerService.gs`
     - `TeacherService.gs`
     - `FormService.gs`
     - `ReportService.gs`
     - `DriveService.gs`
     - `Router.gs`
   - *(Note: When adding files in the Apps Script web IDE, click `+` -> `Script`, and omit the `.gs` suffix in the dialog because Apps Script appends `.gs` automatically.)*

### Step 3: Configure Script Properties (Never Hardcode Secrets)
1. In the Apps Script project, open **Project Settings -> Script Properties -> Edit script properties**.
2. Add the following required properties:
   - `SPREADSHEET_ID`: `<Your Google Spreadsheet ID>`
   - `GAS_SHARED_SECRET`: `<Generate a 64-character random hex secret — must match your Cloudflare Worker / Express gateway>`
   - `PASSWORD_PEPPER`: `<Generate a second independent 64-character random hex secret used during PBKDF2 hashing>`
   - *(Optional)* `DRIVE_ROOT_FOLDER_ID`: `<Drive Folder ID>` (auto-created and saved on bootstrap if left unset)

### Step 4: Initialize the 28 Worksheets & Daily Automation Trigger
1. In the Apps Script editor toolbar, select `Bootstrap.gs` from the file list, choose `initializeWorkbook28Sheets` from the function dropdown, and click **Run**.
2. Approve the requested Google Sheets and Google Drive OAuth permissions.
3. Verify that all 28 worksheets and the `Settings` defaults were created in your Google Spreadsheet.
4. Select `installDailyAutomationTrigger` from the function dropdown and click **Run** to schedule daily Drive backups & approaching deadline reminders at ~02:00 AM PKT (`Asia/Karachi`).

### Step 5: Deploy as a Web App
1. Click **Deploy -> New deployment**.
2. Click the gear icon next to **Select type** and choose **Web app**.
3. Configure:
   - **Description**: `Production v1`
   - **Execute as**: **Me** (the HED account that owns the spreadsheet and Drive storage)
   - **Who has access**: **Anyone** (unauthenticated HTTP callers are blocked at the top of `doPost` by `Security.verifyGatewaySignature` using HMAC-SHA256 + timestamp + nonce replay check)
4. Click **Deploy** and copy the resulting **Web app URL** (`https://script.google.com/macros/s/.../exec`).

### Step 6: Connect Your API Gateway (Express or Cloudflare Worker)
Provide the following environment variables/secrets to your gateway — never to the browser frontend:
- **Cloudflare Worker (`worker/`)**:
  ```bash
  npx wrangler secret put GAS_WEB_APP_URL
  npx wrangler secret put GAS_SHARED_SECRET
  ```
  And set `ALLOWED_ORIGIN` to your Cloudflare Pages / custom domain URL.
- **Node/Express Gateway (`server.ts`)**:
  Set `GAS_WEB_APP_URL` and `GAS_SHARED_SECRET` in `.env` (or hosting environment variables).

### Step 7: Claim Initial System Administrator
1. Open the deployed frontend URL.
2. When no active `SYSTEM_ADMIN` exists in the `Users` worksheet, `/api/auth/bootstrap-status` returns `needsAdminSetup: true` and the app presents the one-time **System Administrator Setup** screen.
3. Claim the initial `SYSTEM_ADMIN` account cleanly — plain-text passwords are never stored; only salted + peppered PBKDF2-HMAC-SHA256 hashes are written to `Users`.
