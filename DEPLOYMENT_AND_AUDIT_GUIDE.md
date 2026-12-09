# District Sargodha College Examination & Result Management System
## Stage 10 Deployment, Configuration & Audit Guide

---

## 1. Deployment URLs & Environments

| Component | URL / Location | Status in Current Environment |
|---|---|---|
| **Local / Cloud Run Dev Preview** | `http://localhost:3000` (`https://ais-dev-3bi24xqqiwg7rayksyoejx-601802112329.asia-northeast1.run.app`) | **Live & Verified** (Vite + Express API + SQLite Mirror) |
| **Shared AI Studio App URL** | `https://ais-pre-3bi24xqqiwg7rayksyoejx-601802112329.asia-northeast1.run.app` | Configured via AI Studio hosting |
| **Cloudflare Pages (Frontend Static)** | Build output `dist/` + `public/_redirects` | **Ready to deploy** (requires Cloudflare account) |
| **Cloudflare Worker (Edge API Gateway)** | `worker/src/index.ts` -> forwards to Google Apps Script | **Ready to deploy** (requires `wrangler` login & secrets) |
| **Google Apps Script Web App** | `apps-script/*.gs` + `apps-script/appsscript.json` | **Ready to deploy** (requires Google account & Sheet ID) |

---

## 2. Database Location & 28-Worksheet Architecture

### Current Active Runtime Store (Sandbox)
- Because `GAS_WEB_APP_URL`, `GAS_SHARED_SECRET`, `SPREADSHEET_ID`, and `DRIVE_ROOT_FOLDER_ID` are not yet set in runtime secrets, the Express backend (`server.ts`) operates in `LOCAL_SQLITE_MIRROR` mode backed by `.data/hed_sargodha.sqlite` (WAL mode + `busy_timeout = 8000` + 11 composite indexes).
- Both the SQLite mirror and Google Sheets implement the exact same **28 worksheets / tables**:
  1. `Colleges`
  2. `Users`
  3. `Teachers`
  4. `Subjects`
  5. `Classes`
  6. `Teacher_Assignments`
  7. `Students`
  8. `Examinations`
  9. `Exam_Classes`
  10. `Exam_Subjects`
  11. `Student_Exam_Registrations`
  12. `Result_Entries`
  13. `Teacher_Submissions`
  14. `Subject_Summary`
  15. `College_Summary`
  16. `College_Submissions`
  17. `District_Reviews`
  18. `Form_Templates`
  19. `Form_Fields`
  20. `Form_Assignments`
  21. `Form_Submissions`
  22. `Form_Responses`
  23. `Audit_Logs`
  24. `Notifications`
  25. `Settings`
  26. `Backup_Logs`
  27. `Import_Logs`
  28. `Sessions`

### Google Sheets Production Database Setup
1. Sign in to Google Drive as **`academicwing.sgd@gmail.com`**.
2. Create a new Google Spreadsheet (e.g., `HED_Sargodha_Exam_System_DB`) and copy its Spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`).
3. Create a root Google Drive folder (e.g., `HED_Sargodha_System_Files`) and copy its Folder ID (`DRIVE_ROOT_FOLDER_ID`). Inside it, Apps Script automatically creates and manages `Backups`, `Imports`, `Reports`, and `Form_Uploads` subfolders.

---

## 3. Google Apps Script (GAS) Deployment Instructions

1. Open the spreadsheet above and navigate to **Extensions -> Apps Script** (or use `clasp` against the `apps-script/` folder).
2. Copy all 16 files from `/apps-script/` into the Apps Script project:
   - `appsscript.json` (enable *Show "appsscript.json" manifest file in editor* in Project Settings)
   - `Config.gs`, `Security.gs`, `SheetRepository.gs`, `Bootstrap.gs`, `Router.gs`
   - `AuthService.gs`, `UsersService.gs`, `ExamAdminService.gs`, `MasterDataService.gs`
   - `ControllerService.gs`, `TeacherService.gs`, `FormService.gs`, `ReportService.gs`
   - `AuditNotificationService.gs`, `DriveService.gs`
3. In **Project Settings -> Script Properties**, add:
   - `SPREADSHEET_ID`: Your Google Sheet ID
   - `DRIVE_ROOT_FOLDER_ID`: Your root Google Drive folder ID
   - `GAS_SHARED_SECRET`: Strong random 32+ byte secret (must match Cloudflare Worker / `.env`)
   - `PASSWORD_PEPPER`: Strong random 32+ byte secret for PBKDF2-SHA256 password hashing
4. Run `initializeWorkbook28Sheets()` once from the Apps Script editor to idempotently create/verify all 28 worksheets, default system settings, and Drive folders without overwriting existing rows.
5. In **Triggers**, create a time-driven trigger running `runScheduledDailyBackup()` daily between **02:00 and 03:00 (Asia/Karachi)**.
6. Click **Deploy -> New deployment -> Web app**:
   - **Execute as**: `Me (academicwing.sgd@gmail.com)`
   - **Who has access**: `Anyone` *(requests are authenticated with HMAC-SHA256 gateway signatures via `GAS_SHARED_SECRET` + bearer session tokens)*
   - Copy the resulting `/exec` URL (`GAS_WEB_APP_URL`).

---

## 4. Cloudflare Pages Hosting (Recommended Full-Stack Setup)

The repository includes a built-in **Cloudflare Pages Function** (`functions/api/[[path]].ts`) that serves all `/api/*` endpoints directly on your `*.pages.dev` domain using HMAC-SHA256 gateway signing — eliminating cross-origin preflight requests and separate Worker hosting.

### Option A: Single Cloudflare Pages Deployment (Git or CLI)
1. **Build command**: `npm run build`
2. **Build output directory**: `dist` (`public/_redirects`, `public/_headers`, PWA manifest, and Service Worker are copied cleanly into `dist/`).
3. **Environment Variables (Production & Preview -> Encrypt)**:
   - `GAS_WEB_APP_URL` — your Google Apps Script Web App `/exec` URL
   - `GAS_SHARED_SECRET` — exact shared secret matching Apps Script `ScriptProperties`
4. Or deploy directly from CLI:
```bash
npm run build
npx wrangler pages deploy dist --project-name=hed-sargodha-exam-portal
```

### Option B: Optional Standalone Cloudflare Worker (`/worker`)
If you prefer hosting `/api/*` on a separate `*.workers.dev` domain, deploy from `/worker`:
```bash
cd worker
npx wrangler login
npx wrangler secret put GAS_WEB_APP_URL
npx wrangler secret put GAS_SHARED_SECRET
npx wrangler deploy
```
Then build Cloudflare Pages with `VITE_API_BASE_URL=https://hed-sargodha-exam-gateway.<your-subdomain>.workers.dev npm run build`.

*(Alternatively, for standalone Node/Cloud Run hosting with Google Sheets, set `GAS_WEB_APP_URL`, `GAS_SHARED_SECRET`, `SPREADSHEET_ID`, `DRIVE_ROOT_FOLDER_ID`, `PASSWORD_PEPPER`, and `ALLOWED_ORIGIN` in server environment variables and run `npm run build && npm start`.)*

---

## 5. Administrator Setup Instructions (`academicwing.sgd@gmail.com`)

1. Open the deployed application URL on first launch (when zero `SYSTEM_ADMIN` users exist).
2. Use the **First-Run System Administrator Initialization** screen to claim the administrator account:
   - **Email**: `academicwing.sgd@gmail.com`
   - **Username**: e.g., `admin.sargodha`
   - **Password**: strong passphrase (minimum 8 characters)
3. Once signed in as **System Administrator**:
   - Register the **District Focal Person** account (`Accounts & Access -> Create User -> DISTRICT_FOCAL_PERSON`).
   - Register District Sargodha colleges (`Colleges Registry`), classes, subjects, and examinations (`Examinations`).
   - Create **College Controller** accounts assigned to each college (`COLLEGE_CONTROLLER`).
   - Each College Controller then creates their own **Teacher** accounts (`TEACHER`), assigns subject+class combinations, imports students via CSV, and oversees result verification & consolidation.

---

## 6. Stage 10 Test & Verification Results

| Verification Check | Scope Covered | Outcome |
|---|---|---|
| `npm run build` (`vite build`) | Production client bundle (`dist/`) | **PASS** |
| `npm run lint` (`tsc --noEmit`) | Root TypeScript frontend & Node server | **PASS** |
| `npx tsc -p worker/tsconfig.json --noEmit` | Cloudflare Worker strict TypeScript | **PASS** |
| `vm.Script` syntax check (`apps-script/*.gs`) | All 15 `.gs` Apps Script modules | **PASS (`GAS_SYNTAX_OK`)** |
| `tests/auth_rbac.test.ts` | 4-role auth, RBAC, isolation, sessions | **PASS** |
| `tests/stage3_district_admin.test.ts` | Colleges, classes, subjects, exams, district analytics | **PASS** |
| `tests/stage4_college_controller.test.ts` | Controller isolation, teachers, CSV import, consolidation | **PASS** |
| `tests/stage5_teacher_portal.test.ts` | Multi-subject access, Marks & Pass/Fail modes, validation, locking | **PASS** |
| `tests/stage6_consolidation_workflow.test.ts` | Unique student consolidation, Year 1/2 reports, District accept/return | **PASS** |
| `tests/stage7_dynamic_forms.test.ts` | Drag-drop schema, conditional fields, file upload, versioning, RBAC | **PASS** |
| `tests/stage8_reporting_analytics.test.ts` | Role-scoped reporting, 8 filters, year comparison, export audit | **PASS** |
| `tests/stage9_governance_security.test.ts` | 12 notifications, audit logs, backups, confirmed restore, security | **PASS** |
| `tests/stage10_system_audit_performance.test.ts` | Full E2E + auth expiry/lockout + 100+ student concurrent burst + SQL integrity | **PASS** |
| Headless Chromium Desktop (`1280x800`) | Live render + interactive UI login + tab navigation, `0` console errors, `0` overflow | **PASS** |
| Headless Chromium Android (`390x844`, Pixel UA) | Live + authenticated UI layout, `0` console errors, `0` horizontal overflow | **PASS** |

---

## 7. Known Limitations

1. **External Cloud Provisioning Pending Credentials**: Google Apps Script Web App (`GAS_WEB_APP_URL`), Google Sheets (`SPREADSHEET_ID`), Google Drive (`DRIVE_ROOT_FOLDER_ID`), and Cloudflare Worker/Pages deployments could not be pushed remotely from this sandbox because user Google/Cloudflare credentials are not provisioned here; the live verified runtime uses the Express + SQLite mirror (`LOCAL_SQLITE_MIRROR`).
2. **Client Excel Export Package (`xlsx@0.18.5`)**: `bun audit` flags two known upstream advisories in `xlsx@0.18.5` (SheetJS stopped publishing newer versions to the public npm registry). In this application, `xlsx` is used solely client-side to generate `.xlsx` downloads from authenticated JSON data; untrusted spreadsheet uploads are never parsed with `xlsx`.
3. **Google Apps Script Execution Window**: Google Apps Script imposes a 6-minute execution limit and Sheets API rate quotas. `SheetRepository.gs` now uses `LockService`, per-execution + `CacheService` caching, and batched range reads/writes (`appendRows`, `batchUpsertByKey`, `batchUpdateWhere`), keeping normal district workloads well within quota, though very large multi-thousand-row CSV imports should be chunked in batches of ~500 rows per upload when running on GAS.
