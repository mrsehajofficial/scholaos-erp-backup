# ScholaOS — Missing Features & UI Gaps

No fake buttons or silent stub endpoints were found in the codebase. All implemented UI controls call real FastAPI endpoints. The following items are **Backend-Complete but Missing Dedicated Frontend UIs**:

## 1. Web Portal (`web/`)
- **Examination Engine UI** (Medium): Backend `/api/v1/examinations/*` (assessment creation, marks entry, submit → review → approve → publish, amendments) is implemented and tested, but has no dedicated Web UI yet.
- **Dedicated Role Workspaces** (Medium): `vice_principal`, `exam_controller`, `librarian`, `hr_manager`, `transport_manager`, and `receptionist` currently render the generic RBAC summary card in `web/src/app/(portal)/workspace/[role]/page.tsx`.
- **Operations UI** (Medium): Library, Transport, and Inventory endpoints (`/api/v1/operations/*`) have no Web UI screens yet.
- **Parent/Student Fee Invoices & Payment History UI** (Medium): `/api/v1/finance/students/{id}/invoices` exists on the backend but is not yet rendered inside `StudentWorkspace` or `ParentWorkspace`.

## 2. Flutter Mobile App (`mobile/`)
- **Secondary Navigation Panels** (Medium): `RoleWorkspaceScreen` renders live panels for Super Admin, School Admin, Teacher Attendance (with offline outbox), and Student/Parent Attendance + Academic Intelligence, while secondary tabs (Accountant Fees, Exams, AI Assistant, Notifications Inbox) currently show descriptive destination cards.
- **PDF Report Card Download on Mobile** (Low): Backend `GET /api/v1/report-cards/students/{id}/download` works and is wired on Web; Mobile download/share viewer is pending.

## 3. Infrastructure & Database
- **Standalone Indexes on Query-Path FKs** (Medium): Add explicit indexes on `assessments(academic_session_id)`, `assessments(assigned_teacher_id)`, `attendance_records(class_subject_id)`, and `syllabus_topics(subject_id)` in a future migration.
- **Docker Compose Live Boot** (Medium): Docker Engine is not installed inside the Android Terminal VM; `infra/docker-compose.yml` + `infra/postgres/init.sql` should be smoke-tested on a Docker host.
