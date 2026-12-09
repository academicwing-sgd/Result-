# User Guide: College Controller & Teacher Portals
**HED Sargodha College Examination & Result Management System**  
Higher Education Department (HED) Punjab — Academic Wing, District Sargodha

---

## Table of Contents
1. [How to Open & Sign In](#1-how-to-open--sign-in)
2. [Part A: College Controller User Manual](#2-part-a-college-controller-user-manual)
3. [Part B: Teacher User Manual](#3-part-b-teacher-user-manual)
4. [Result Approval Workflow at a Glance](#4-result-approval-workflow-at-a-glance)
5. [Security Rules & Troubleshooting](#5-security-rules--troubleshooting)

---

## 1. How to Open & Sign In

1. Open the portal link in Chrome, Safari, or Edge on your **mobile phone or desktop computer**.
2. On the **Sign In to Your Account** screen, open the **`Log in as`** dropdown and choose your role:
   - **`College Controller`** *(for College Controllers of Examinations)*
   - **`Teacher`** *(for College Faculty / Subject Teachers)*
3. Once your role is selected, the **Username** and **Password** boxes appear:
   - **College Controllers:** Enter your assigned `ctrl.*` username and your **initial 4-digit PIN** *(the last 4 digits of your registered WhatsApp/phone number, including any leading zero such as `0632`)*.
   - **Teachers:** Enter the username and temporary password created for you by your College Controller.
4. **Mandatory First-Login Password Update:**
   - The first time you sign in with your initial PIN or temporary password, you will be routed to **Security Password Update Required**.
   - Enter your initial PIN / temporary password in **Temporary / Current Password**, then set a personal password of **at least 8 characters** and tap **Save Password & Continue**.
   - Use this new personal password for all future logins.
5. **Automatic College Isolation:** Your account is permanently linked to your own college. You will only see data belonging to your college.

---

## 2. Part A: College Controller User Manual

When signed in as **College Controller**, open the left sidebar (or tap the **`☰` menu** on mobile) to access your workspace:

### Step 1: Create Teacher Accounts & Assign Subjects (`Teachers & Assignments`)
> *Do this before examinations start so teachers can sign in and see their subjects.*

1. Open **`Teachers & Assignments`**.
2. **Create Teacher Accounts (`Teachers` tab):**
   - Tap **Add Teacher**.
   - Enter the teacher's **Full Name**, **Username** *(lowercase, e.g., `ali.math.ggcshp`)*, **Temporary Password** *(minimum 8 characters)*, **Email**, **Phone**, **Employee Code**, **Designation**, **Department**, and **Qualification**.
   - Save and share the username and temporary password with the teacher.
   - *(You can also edit teacher details, deactivate/reactivate accounts, reset forgotten passwords, unlock locked accounts, or inspect teacher activity from this screen.)*
3. **Assign Classes & Subjects (`Assignments` tab):**
   - Select the **Teacher**, **Class** *(e.g., 1st Year / 2nd Year)*, **Subject**, **Academic Session**, and optional **Section**.
   - Tap **Assign Subject**.
   - A teacher can be assigned **multiple classes and subjects**. Teachers only see result sheets for subjects actively assigned to them here.

### Step 2: Add or Import Students (`Students & Import`)
1. Open **`Students & Import`**.
2. **Option 1 — Bulk Excel/CSV Import (Recommended):**
   - Tap **Download Template** to get a ready Excel template, or prepare a `.xlsx` / `.csv` file with columns:
     - `Roll No` *(required, unique per class within college)*
     - `Registration No` *(optional)*
     - `Student Name` *(required)*
     - `Father Name` *(optional)*
     - `Class Code` or `Class Name` *(required — must match a District class such as 1st Year / 2nd Year)*
     - `Section` *(optional)*
     - `Enrolled Subjects` *(comma-separated subject codes/names, e.g., `ENG-101, MATH-101`)*
     - `Admission Year` *(e.g., `2026`)*
   - Tap **Upload Excel / CSV** and select your file.
   - Review the **Pre-Import Preview** table (it flags missing columns, invalid classes, and duplicate roll numbers before saving).
   - Choose Duplicate Handling: **`SKIP`** (keep existing students untouched) or **`UPDATE`** (update existing student records), then tap **Confirm Import**.
3. **Option 2 — Add Single Student:**
   - Tap **Add Student**, fill in roll number, name, father's name, class, section, and tick their **Enrolled Subjects**, then save.
   - Existing student records can be edited or deactivated/reactivated anytime before final approval.

### Step 3: Monitor & Review Teacher Results (`Result Monitoring`)
1. Open **`Result Monitoring`** and select the **Active Examination**.
2. Track every assigned subject across your college with statuses:
   - `NOT_STARTED` — Teacher has not started entry yet.
   - `DRAFT` — Teacher saved partial marks; not yet submitted.
   - `TEACHER_SUBMITTED` — Submitted by teacher; ready for your review.
   - `CONTROLLER_RETURNED` — Returned by you for correction.
   - `CONTROLLER_APPROVED` — Verified and approved by you.
3. For any **`TEACHER_SUBMITTED`** row, open the sheet to inspect every student's marks, pass/fail, and absent entries.
4. Choose one action:
   - **Approve:** Locks the subject sheet and marks it `CONTROLLER_APPROVED`.
   - **Return with Remarks:** Enter clear remarks explaining what needs correction. The teacher receives an in-app notification and can edit and resubmit.
   - *(If an approved subject needs an emergency fix before district consolidation, use **Reopen** while the examination is still active.)*

### Step 4: Consolidate & Submit College Result to District (`Consolidation & Submit`)
1. Open **`Consolidation & Submit`** and select the **Examination**.
2. Review the consolidated statistics calculated automatically from verified subject records:
   - **First Year** and **Second Year** unique-student totals, appeared, absent, passed, failed, and pass percentage.
   - Subject-wise completion and approval counts.
3. Once all assigned subjects are **`CONTROLLER_APPROVED`**, add an optional controller note and tap **Submit Consolidated Result to District**.
4. **If District Returns Your Submission (`DISTRICT_RETURNED`):**
   - Check the District Focal Person's remarks in **`Consolidation & Submit`** or **`Notifications`**, reopen/correct the affected subject result(s), re-approve them, and resubmit to District.
   - Once District marks your submission **`DISTRICT_ACCEPTED`**, records are finalized and protected against further edits.

### Step 5: Dynamic Forms (`Dynamic Forms`)
- **Respond to District Forms:** Open any form published by District for your college, save drafts, upload required PDF/Excel/CSV/image attachments, and tap **Submit Form** before the deadline.
- **Create College Forms:** Create custom surveys/proformas scoped strictly to **your own college's teachers**, publish them, track who submitted vs pending, and export responses to CSV/PDF.

### Step 6: Reports & Analytics (`Reports & Analytics`)
1. Open **`Reports & Analytics`** and select report tabs:
   - **Consolidated & Year Comparison** (1st Year & 2nd Year results)
   - **Subject-wise Performance**
   - **Teacher Submission Progress**
   - **Dynamic Form Responses & Pending Data Collection**
2. Apply filters (**Examination**, **Class**, **Subject**, **Teacher**, **Submission Status**, **Date Range**).
3. Export in **PDF** *(official HED Sargodha government format with page numbers and signature blocks)*, **Excel (`.xlsx`)**, or **CSV**.

---

## 3. Part B: Teacher User Manual

When signed in as **Teacher**, open the left sidebar (or **`☰` menu** on mobile) to access your workspace:

### Step 1: Check Your Dashboard & Assignments (`Dashboard`)
- View your **Assigned Subjects**, **Draft Result Sheets**, **Active Examinations**, **Assigned Forms**, **Unread Notifications**, and any **Controller Remarks** if a sheet was returned to you.

### Step 2: Enter Marks or Pass/Fail Results (`Marks Entry`)
1. Open **`Marks Entry`**.
2. Select an **Active Examination** and click **Open Sheet** on your assigned Class & Subject.
   - Only students enrolled in your college and class/subject appear.
3. For each student:
   - **Numeric Marks Subjects:** Type `Marks Obtained` (between `0` and `Max Marks`). Pass/Fail status calculates automatically from the subject's `Pass Marks`.
   - **Pass/Fail Subjects:** Select **`PASS`** or **`FAIL`**.
   - **Absent Students:** Toggle/check **Absent** *(clears marks and marks status `ABSENT` automatically)*.
   - Optional: Add a short remark per student if needed.
   - **Quick Tools:** Use the student search box, status filter (`ALL`, `PENDING`, `PASS`, `FAIL`, `ABSENT`), or **Bulk Paste** to paste marks cleanly.
4. Tap **Save Draft** at any time to store progress without locking the sheet.

### Step 3: Submit Results to College Controller (`Submit Results`)
1. Complete all pending student rows in the sheet.
2. Review the summary bar (**Total**, **Appeared**, **Absent**, **Passed**, **Failed**, **Pass %**).
3. Tap **Submit Results** -> verify the confirmation dialog -> tap **Confirm & Submit**.
4. Once submitted (`TEACHER_SUBMITTED`), the sheet becomes read-only until reviewed by your College Controller.
5. **If Returned by Controller (`CONTROLLER_RETURNED`):**
   - Open **`Notifications`** or **`Marks Entry`** to read the Controller's remarks.
   - Correct the marks, tap **Save Draft** or **Resubmit Results**.

### Step 4: Track Past Submissions (`Submission History`)
- Open **`Submission History`** to view all current and historical subject submissions, statuses, timestamps, and remarks across examinations.

### Step 5: Complete Assigned Forms (`Dynamic Forms`)
1. Open **`Dynamic Forms`** to see mandatory or optional forms assigned by your College Controller or District.
2. Fill in fields, upload required documents/images (if requested), tap **Save Draft** if unfinished, and tap **Submit Form** before the deadline.

### Step 6: Download Your Subject Reports (`Reports & Analytics`)
1. Open **`Reports & Analytics`** to view only your own:
   - **Subject-wise student results**
   - **Individual student marks**
   - **Pass/Fail statistics**
   - **Submission history**
2. Export as **PDF** *(with official HED Sargodha heading & Teacher/Controller/Principal verification lines)*, **Excel (`.xlsx`)**, or **CSV**.

---

## 4. Result Approval Workflow at a Glance

```text
Teacher (Save Draft)
   └──► Teacher (Submit Results) ──► [TEACHER_SUBMITTED]
                                          │
            ┌─────────────────────────────┴─────────────────────────────┐
            ▼                                                           ▼
Controller Returns (with remarks)                            Controller Approves
     [CONTROLLER_RETURNED]                                    [CONTROLLER_APPROVED]
            │                                                           │
            └──► Teacher edits & Resubmits                              ▼
                                                         Controller Consolidates
                                                       & Submits to District
                                                           [DISTRICT_SUBMITTED]
                                                                        │
                                          ┌─────────────────────────────┴─────────────────────────────┐
                                          ▼                                                           ▼
                             District Returns (with remarks)                              District Accepts
                                  [DISTRICT_RETURNED]                                    [DISTRICT_ACCEPTED]
```

---

## 5. Security Rules & Troubleshooting

- **Account Lockout (5 Failed Attempts):** Entering an incorrect password 5 times locks the account for **15 minutes** for security. Wait 15 minutes or ask your College Controller (for Teachers) / System Admin (for Controllers) to unlock your account.
- **Forgot Password:**
  - **Teachers:** Contact your **College Controller** to issue a password reset from **Teachers & Assignments**.
  - **College Controllers:** Contact the **District Focal Person** or **System Administrator** to issue a password reset.
- **Idle Session Timeout:** If left idle beyond the system policy limit (default 60 minutes), your session expires automatically and you must sign in again. Open **`Active Sessions`** to sign out other browsers if needed, or use **`Change Password`** in the top bar anytime.
- **Locked / Archived Examinations:** Once an examination is marked **Locked** or **Archived** (or District accepts a college report), marks cannot be changed in order to preserve official historical records.
- **Mobile Tips:** Keep your password saved safely, use **Save Draft** regularly when entering long marks lists on weak mobile connections, and always tap **Log Out** on shared computers.
