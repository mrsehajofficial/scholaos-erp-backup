# RBAC Permission Matrix — ScholaOS

## 1. Evaluation Precedence & Scope Model

1. **Tenant Isolation Gate**: Caller's JWT `tid` must match target resource's `school_id` (except `super_admin` operating with audited `X-Tenant-Context`).
2. **Permission Resolution Precedence**:
   1. Explicit user `DENY` override (`user_permission_overrides.effect = 'deny'`)
   2. Explicit user `ALLOW` override (`user_permission_overrides.effect = 'allow'`)
   3. Active, non-expired `delegated_permissions` (`starts_at <= now() < expires_at AND revoked_at IS NULL`)
   4. Aggregated `role_permissions` across all roles assigned to the user in `user_roles`
3. **Scope Enforcement**: Every scoped permission checks whether the target resource lies within the user's `user_role_scopes` (`school`, `class`, `section`, `subject`, `student`), or implicit identity scopes (`own` for Student/Teacher self-records, `linked_children` for Parents).

## 2. Granular Permission Matrix

Legend: **S** = School Scope | **C** = Assigned Class/Section/Subject Scope | **O** = Own Record Only | **L** = Linked Children Only | **P** = Platform Global | **A** = Audited Platform Access | **—** = Denied

| Permission Code | Super Admin | School Admin | Principal | Vice Principal | Teacher | Class Teacher | Exam Controller | Accountant | Student | Parent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `platform.schools.manage` | **P** | — | — | — | — | — | — | — | — | — |
| `platform.plans.manage` | **P** | — | — | — | — | — | — | — | — | — |
| `platform.health.view` | **P** | — | — | — | — | — | — | — | — | — |
| `platform.ai.configure` | **P** | — | — | — | — | — | — | — | — | — |
| `platform.backups.manage` | **P** | — | — | — | — | — | — | — | — | — |
| `settings.manage` | **A** | **S** | — | — | — | — | — | — | — | — |
| `roles.manage` | **A** | **S** | — | — | — | — | — | — | — | — |
| `users.manage` | **A** | **S** | — | — | — | — | — | — | — | — |
| `students.view` | **A** | **S** | **S** | **S** | **C** | **C** | **S** | **S** | **O** | **L** |
| `students.create` | — | **S** | — | — | — | — | — | — | — | — |
| `students.update` | — | **S** | — | — | — | — | — | — | — | — |
| `students.delete` | — | **S** | — | — | — | — | — | — | — | — |
| `parents.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `teachers.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `staff.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `academics.sessions.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `academics.classes.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `academics.subjects.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `academics.timetables.manage` | — | **S** | **S** | **S** | — | — | — | — | — | — |
| `academics.timetables.view` | — | **S** | **S** | **S** | **C** | **C** | **S** | — | **O** | **L** |
| `academics.syllabus.manage` | — | **S** | **S** | **S** | **C** | **C** | — | — | — | — |
| `attendance.student.mark` | — | **S** | — | — | **C** | **C** | — | — | — | — |
| `attendance.student.view` | — | **S** | **S** | **S** | **C** | **C** | — | — | **O** | **L** |
| `attendance.student.override` | — | **S** | **S** | — | — | — | — | — | — | — |
| `attendance.staff.mark` | — | **S** | **S** | — | — | — | — | — | — | — |
| `attendance.staff.view` | — | **S** | **S** | **S** | **O** | **O** | — | **S** | — | — |
| `homework.manage` | — | — | — | — | **C** | **C** | — | — | — | — |
| `homework.view` | — | **S** | **S** | **S** | **C** | **C** | — | — | **O** | **L** |
| `assignments.submit` | — | — | — | — | — | — | — | — | **O** | — |
| `materials.upload` | — | — | — | — | **C** | **C** | — | — | — | — |
| `materials.view` | — | **S** | **S** | **S** | **C** | **C** | — | — | **O** | **L** |
| `exams.create` | — | **S** | **S** | **S** | **C** (unit) | **C** (unit) | **S** | — | — | — |
| `exams.edit` | — | **S** | — | — | **C** (draft) | **C** (draft) | **S** | — | — | — |
| `exams.grading.configure` | — | **S** | **S** | — | — | — | **S** | — | — | — |
| `marks.enter` | — | — | — | — | **C** | **C** | **S** | — | — | — |
| `marks.submit` | — | — | — | — | **C** | **C** | — | — | — | — |
| `marks.review` | — | — | **S** | **S** | — | — | **S** | — | — | — |
| `marks.approve` | — | — | **S** | — | — | — | **S** | — | — | — |
| `results.publish` | — | — | **S** | — | — | — | **S** | — | — | — |
| `marks.amend.request` | — | — | — | — | **C** | **C** | **S** | — | — | — |
| `marks.amend.approve` | — | — | **S** | — | — | — | **S** | — | — | — |
| `report_cards.generate` | — | — | **S** | — | — | **C** (prep) | **S** | — | — | — |
| `report_cards.view` | — | **S** | **S** | **S** | **C** | **C** | **S** | — | **O** (pub) | **L** (pub) |
| `analytics.school.view` | **P** | **S** | **S** | **S** | — | — | **S** | — | — | — |
| `analytics.class.view` | — | **S** | **S** | **S** | **C** | **C** | **S** | — | — | — |
| `analytics.student.view` | — | **S** | **S** | **S** | **C** | **C** | **S** | — | **O** | **L** |
| `teachers.performance.view` | — | **S** | **S** | **S** | **O** | **O** | — | — | — | — |
| `fees.structures.manage` | — | **S** | — | — | — | — | — | **S** | — | — |
| `fees.view` | — | **S** | **S** | — | — | — | — | **S** | **O** | **L** |
| `fees.collect` | — | — | — | — | — | — | — | **S** | — | — |
| `fees.refund.request` | — | — | — | — | — | — | — | **S** | — | — |
| `fees.refund.approve` | — | **S** | **S** | — | — | — | — | — | — | — |
| `expenses.manage` | — | — | **S** (view) | — | — | — | — | **S** | — | — |
| `payroll.manage` | — | **S** (approve) | — | — | — | — | — | **S** | — | — |
| `library.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `transport.manage` | — | **S** | — | — | — | — | — | — | — | — |
| `inventory.manage` | — | **S** | — | — | — | — | — | **S** | — | — |
| `announcements.publish` | — | **S** | **S** | **S** | — | — | — | — | — | — |
| `messages.parent_teacher` | — | — | **S** | **S** | **C** | **C** | — | — | — | **L** |
| `ai.assistant.query` | **P** | **S** | **S** | **S** | **C** | **C** | **S** | **S** | **O** | **L** |
| `audit.view` | **P** | **S** | **S** | — | — | — | **S** (exam) | **S** (fin) | — | — |

## 3. Additional Built-In & Custom Roles

- **Librarian** (`workspace_type="librarian"`): `library.manage`, `students.view` (directory minimal), `announcements.view`.
- **HR Manager** (`workspace_type="hr_manager"`): `staff.manage`, `teachers.manage`, `attendance.staff.mark`, `attendance.staff.view`, `payroll.prepare`.
- **Transport Manager** (`workspace_type="transport_manager"`): `transport.manage`, `students.view` (route roster minimal).
- **Receptionist** (`workspace_type="receptionist"`): `students.create` (admissions inquiry), `students.view` (basic), `announcements.view`, `attendance.student.view` (front-desk check).
- **Custom School Roles**: Created via `POST /api/v1/rbac/roles` with any subset of permissions and mapped to an existing `workspace_type` UI layout without modifying code.
