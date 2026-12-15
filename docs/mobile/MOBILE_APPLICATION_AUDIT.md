# ScholaOS — Phase 8 Mobile Application Audit

**Date:** 2026-12-11  
**Target:** `mobile/lib/` (Flutter + Riverpod + GoRouter + Dio + `flutter_secure_storage`)  
**Comparison Baseline:** ScholaOS FastAPI Backend (`/api/v1`) & Next.js Web Application (`web/src/`)

---

## 1. Module-by-Module Parity Audit (Before Rebuild)

| Feature | Web Implementation | Flutter Implementation (Pre-Rebuild) | API Connected | Status |
| :--- | :--- | :--- | :---: | :--- |
| **Login & Auth** | HttpOnly cookies + CSRF + MFA + Session Revocation | Bearer token + `flutter_secure_storage` + single-flight refresh + MFA; **however**, `login_screen.dart` hardcodes `greenfield-demo` default, outdated layout, and expired/revoked refresh doesn't notify `AuthNotifier` to log out | Partial | **Needs Rebuild** |
| **Dashboard** | `AdminDashboard.tsx` (`GET /school/dashboard`, KPIs, Date/Session filters, Line/Area/Bar/GroupedBar/Donut charts, Today's Thought) | **Missing.** Admin `dashboard` routes to `SchoolAdminPanel` (`/users` & `/rbac/roles` only!). No charts anywhere | No | **Missing** |
| **Students** | `StudentDirectory.tsx` (`/academics/students` search, filter, add, 360° profile) + Gatepasses + Certificates | **Missing.** `students` tab routes to `SchoolAdminPanel` (`/users` only) | No | **Missing** |
| **Staff** | `AdminStaffSection.tsx` (`/academics/staff`, designations) | **Missing.** `staff` tab routes to `SchoolAdminPanel` (`/users` only) | No | **Missing** |
| **Attendance** | `TeacherWorkspace.tsx` (daily/period, homework/book/uniform checks) + `AdminPortal.tsx` | `TeacherAttendancePanel` & `ParentStudentAttendancePanel` connected to `/attendance/...` & offline outbox | Yes | **Complete (UI Polish Needed)** |
| **Fees** | `AdminFeesSection.tsx` (Fee structures, invoices, payments, ledger, outstanding) | `AccountantPanel` only displays 3 summary chips from `/finance/reconciliation` | Partial | **Incomplete** |
| **Examinations** | `ExamControllerWorkspace.tsx`, `MarksEntryPanel.tsx`, `AdminToppersAndOldPapersPanel` | `PerformanceExplorerPanel` only queries `/analytics/...`; no assessments, marks entry, or toppers | Partial | **Incomplete** |
| **Timetable** | `AcademicStructurePanel.tsx` (`/academics/timetables`) | `WeeklySchedulePanel` connected to `/academics/timetables` | Yes | **Complete** |
| **Homework & Materials** | `academics` homework & study materials | **Missing.** Not wired in Flutter | No | **Missing** |
| **Notifications & Events** | `NotificationsView.tsx` + `AdminEventsThoughtsAchievementsPanel` | `AssistantNotificationsPanel` connected to `/notifications` & `/ai/ask`; missing Events, Today's Thought, Achievements | Partial | **Incomplete** |
| **Reports & Analytics** | `PrincipalWorkspace.tsx` + downloadable PDF report cards + `Charts.tsx` | `PerformanceExplorerPanel` text-only cards; no native charts or report card summary | Partial | **Incomplete** |
| **Migrations & Settings** | `AdminSettingsAndProfileFields.tsx` + `AdminMigrationPanel.tsx` | Only `attendance_mode` string shown; no migration job status | Partial | **Incomplete** |
| **Profile & Active Sessions** | `ProfileHub.tsx` + active sessions + revoke/revoke-all | `ProfileHubPanel` connected to `/auth/sessions`, `/auth/password/change`, `/auth/mfa/...` | Yes | **Complete** |

---

## 2. Key Architectural Findings
1. **Security Foundation is Strong:** `TokenStorage` uses `flutter_secure_storage` (never `SharedPreferences`), `AuthDioClient` implements single-flight refresh with `Completer<String?>`, and `ProfileHubPanel` supports MFA & session revocation.
2. **UI & Data Gap:** `RoleWorkspaceScreen` routes `dashboard`, `students`, `staff`, and `attendance` (for admin) to a single `SchoolAdminPanel` showing only `/users` and `/rbac/roles`, making the app look like an incomplete demo instead of a full school ERP.
3. **Charts & Analytics:** No native chart widgets exist in `mobile/lib/`.
4. **Parent Role Distinction:** `role_workspace_config.dart` maps `parent` to `experience: 'student'`, which works for attendance/fees but should have a dedicated `ParentWorkspace` dashboard showing linked children clearly.
