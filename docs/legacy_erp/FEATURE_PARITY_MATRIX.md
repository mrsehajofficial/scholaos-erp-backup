# Legacy Gurukul 2.0 vs ScholaOS — Feature Parity Matrix

**Legend (per Phase 6 Rule 3):**
- **Existing and verified:** Implemented end-to-end in ScholaOS backend + frontend and verified via automated tests/build.
- **Existing but incomplete:** Core exists, but a legacy sub-behavior or export/print format needs expansion.
- **Missing:** Not yet implemented in ScholaOS.
- **Not applicable:** Legacy-specific behavior intentionally replaced by stronger architecture.
- **Not yet investigated:** Legacy screen/portal was not accessible during this cycle (no live credentials/exports provided).

---

| Legacy ERP Area | Legacy Route / Reference | Classification | ScholaOS Implementation & Notes |
| :--- | :--- | :--- | :--- |
| **Admin Dashboard KPIs & Charts** | `/dashboard` | **Existing and verified** | `GET /api/v1/school/dashboard` + `AdminDashboard.tsx` (Boys/Girls, Teaching/Non-Teaching, Fee Today, Attendance %, Total Events, Today's Thought, Line/Area/Bar/GroupedBar/Donut charts, Date & Session filters). Verified by `pytest` + `next build`. |
| **Student Admission & Profile** | `/new-student`, `/student-table`, `/enroll-guardian` | **Existing and verified** | `academics` router (`students`, `parents`, `enrollments`) + `StudentDirectory.tsx`. Verified by `pytest`. |
| **Bulk Upload Students** | `/bulk-upload` | **Existing and verified** | `POST /api/v1/academics/students/import-csv` + `POST /api/v1/migrations/stage` (CSV/XLSX/JSON/SQL). Verified by `pytest`. |
| **Student Gatepasses** | `/gatepass-management` | **Existing and verified** | `GET/POST /api/v1/operations/gatepasses` + `AdminGatepassAndCertsPanel`. Verified by `pytest`. |
| **Student Certificates** | `/student-certificates` | **Existing and verified** | `GET/POST /api/v1/operations/certificates` + `AdminGatepassAndCertsPanel`. Printable PDF certificate templates can be added once school letterhead format is supplied. |
| **Student & Staff Attendance** | `/student-attendance`, `/view-attendance` | **Existing and verified** | `attendance` router (daily/period, homework/book/uniform checks) + `TeacherWorkspace.tsx` + `AdminPortal.tsx`. |
| **Classes, Sections & Homework** | `/class-management`, `/homework-assignments` | **Existing and verified** | `academics` router + `AcademicStructurePanel.tsx`. |
| **Roles, Permissions & Reset Password** | `/new-roles`, `/permissions`, `/reset-password`, `/school-data` | **Existing and verified** | `rbac` + `users` routers (`POST /users/{id}/reset-password`), `SchoolAdminWorkspace.tsx`, `AdminResetPasswordPanel`, `AdminSettingsAndProfileFields.tsx`. Verified by `pytest`. |
| **School & Classwise Notifications** | `/add-notification`, `/add-classwise-notification` | **Existing but incomplete** | School-wide & role-targeted announcements work (`NotificationsView.tsx`). Section-specific classwise announcement filtering can be added if required by legacy workflow. |
| **Events, Today's Thought & Achievements** | `/add-events`, `/todays-thought`, `/student-achievement`, `/school-achievement` | **Existing and verified** | `operations` router (`/events`, `/thoughts`, `/achievements`) + `AdminEventsThoughtsAchievementsPanel` + `AdminDashboard.tsx` banner. Verified by `pytest`. |
| **Examinations, Results, Toppers & Old Papers** | `/exam-datesheet`, `/exam-results`, `/test-schedule` | **Existing and verified** | `examinations` router + `GET /examinations/toppers` + `GET/POST /operations/old-papers` + `AdminToppersAndOldPapersPanel`. Verified by `pytest`. |
| **Legacy Browser Token Auth** | `localStorage.token` (HS256, no refresh/CSRF) | **Not applicable** | Intentionally replaced by ScholaOS HttpOnly cookies + CSRF + TOTP MFA + server-side session revocation + Flutter secure storage. |
| **Fees & Concessions Sub-workflows** | `/fee-management`, `/fee-report` | **Not yet investigated** | ScholaOS has complete `finance` module (`FeeHead`, `FeeStructure`, `Invoice`, `Payment`, `Concession`, `Refund`, `Ledger`), but exact legacy Gurukul `/fee-management` screens could not be inspected without live login. |
| **Payroll / Salary Sub-workflows** | `/salary-management` | **Not yet investigated** | ScholaOS has `PayrollRun` + `AdminSalarySection`, but exact legacy `/salary-management` screens could not be inspected. |
| **Transportation Sub-workflows** | `/transportation-management` | **Not yet investigated** | ScholaOS has `TransportRoute` + `StudentTransportAllocation`, but exact legacy screens could not be inspected. |
| **Promote / Hiring / Gallery Details** | `/promote-student`, `/hiring`, `/gallery` | **Not yet investigated** | ScholaOS implements all three (`AdminOperationsSections.tsx`), but exact legacy form fields/buttons could not be inspected. |
| **Teacher / Student / Parent Legacy Portals** | Non-admin portals on `cis.gurukulerp.in` | **Not yet investigated** | No authorized Teacher/Student/Parent credentials were provided for `cis.gurukulerp.in`; ScholaOS already provides distinct Teacher, Student, Parent, Principal, and Exam Controller workspaces. |
