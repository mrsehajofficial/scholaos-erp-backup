# Legacy Gurukul 2.0 (`cis.gurukulerp.in`) — Supervised Discovery Checklist

**Status:** **BLOCKED on authorized live credentials / supervised walkthrough** (only Admin dashboard & 4 sub-menus were pasted; no live login or official exports provided).

Use this checklist during the supervised walkthrough with the school principal / office staff to capture the remaining 11 legacy areas before production cutover.

| # | Legacy Area | Legacy Route | Questions & Fields to Capture | ScholaOS Target Module | Walkthrough Status |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | **Fee Management** | `/fee-management` | Fee heads, class-wise fee structures, installment/monthly schedule, late-fine rules, concession types, receipt print layout, refund/reversal rules | `finance` (`AdminFeesSection.tsx`) | Not Yet Investigated |
| 2 | **Salary Management** | `/salary-management` | Salary components (basic, allowances, PF/TDS deductions), attendance-linked deduction rules, payslip PDF format | `finance/payroll` (`AdminSalarySection.tsx`) | Not Yet Investigated |
| 3 | **Transportation** | `/transportation-management` | Route stops, pickup/drop timings, transport fee slab linkage, driver/conductor details | `operations/transport` (`AdminTransportSection.tsx`) | Not Yet Investigated |
| 4 | **Report Management** | `/report-management` | Exact CSV/Excel/PDF report formats (`/student-report/details`, `/staff-report`, `/fee-report`, `/view-attendance`) | `analytics` & `reports` (`PrincipalWorkspace.tsx`) | Not Yet Investigated |
| 5 | **Student Promotion** | `/promote-student` | Promotion rules (pass/detain/TC), roll number reassignment, session rollover behavior | `academics` (`AdminPromoteStudentsSection.tsx`) | Not Yet Investigated |
| 6 | **Hiring** | `/hiring` | Applicant tracking fields, interview stages, conversion from candidate to `Staff` | `operations/hiring` (`AdminHiringSection.tsx`) | Not Yet Investigated |
| 7 | **Gallery** | `/gallery` | Album structure, visibility (public vs parent/student), external URL/CDN convention | `operations` (`AdminGallerySection.tsx`) | Not Yet Investigated |
| 8 | **Teacher Management** | `/teacher-management` | Staff onboarding form fields, class-teacher vs subject-teacher mapping, leave/attendance view | `academics/staff` (`AdminStaffSection.tsx`) | Not Yet Investigated |
| 9 | **Teacher Portal** | Non-admin login | Daily teacher home screen, attendance marking UX, marks entry, homework upload | `TeacherWorkspace.tsx` | Not Yet Investigated |
| 10 | **Student Portal** | Non-admin login | Timetable view, homework view, attendance calendar, report card & old papers | `StudentWorkspace` | Not Yet Investigated |
| 11 | **Parent Portal** | Non-admin login | Multi-child switching, fee receipt download, notices, attendance & marks alerts | `ParentWorkspace.tsx` | Not Yet Investigated |
