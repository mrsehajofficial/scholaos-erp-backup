# Project Architecture — ScholaOS

## 1. High-Level Architecture

ScholaOS is engineered as a **Modular Monolith** backend paired with dedicated **Next.js** web and **Flutter** mobile clients communicating strictly over a versioned REST API (`/api/v1`).

```mermaid
flowchart TD
    Web["Next.js Web Portal (TypeScript + Tailwind)"] -->|HTTPS REST / JSON| GW["Reverse Proxy / Ingress"]
    Mobile["Flutter Android App (Riverpod + GoRouter + Offline Sync)"] -->|HTTPS REST / JSON| GW
    GW --> API["FastAPI Modular Monolith (Python 3.13+)"]

    subgraph BackendModules["FastAPI Bounded Domain Modules"]
        Auth["auth — Argon2id & Rotating JWT"]
        Tenancy["tenancy — Schools, Plans & Settings"]
        RBAC["rbac — Roles, Scopes & Delegations"]
        Academics["academics — Sessions, Classes, People"]
        Attendance["attendance — Student & Staff Attendance + Sync"]
        Exams["examinations — Assessments, Workflow & Amendments"]
        Intel["analytics & reports — Pandas/NumPy & PDF Cards"]
        Finance["finance & operations — Decimal Ledger, Library, Transport"]
        AI["ai — Provider-Abstracted Gemini Assistant"]
        Notif["notifications — In-App, FCM, Email, SMS"]
        Audit["audit — Append-Only Compliance Trail"]
    end

    API --> BackendModules
    BackendModules --> PG["PostgreSQL (Multi-Tenant + RLS + Composite FKs)"]
    BackendModules --> Redis["Redis (Rate Limits, JTI Revocation, Cache, Celery Broker)"]
    Redis --> Celery["Celery Workers (PDFs, Analytics Snapshots, Notifications, Backups)"]
    Celery --> PG
    Celery --> S3["S3-Compatible Object Storage (MinIO / S3)"]
    AI -->|RBAC-Checked Read Tools Only| BackendModules
    AI --> Gemini["Gemini API (via AIProvider Abstraction)"]
    Celery --> Channels["FCM Push / SMTP Email / SMS Provider"]
```

## 2. Three-Layer Multi-Tenant Isolation

Every school is an independent tenant. Cross-tenant access is impossible for school users and strictly audited for Platform Super Admins:

1. **Identity & JWT Binding**:
   - School user access tokens carry `sub` (user UUID), `tid` (school UUID), `role` (primary role slug), `jti` (unique token ID), and `type="access"`.
   - School endpoints derive the active `school_id` exclusively from the validated JWT `tid`—client-supplied `school_id` parameters or headers are ignored/rejected for non-Super-Admins.
   - Super Admin (`is_platform_admin=true`, `tid=null`) cross-tenant inspection requires explicit `X-Tenant-Context` and `X-Audit-Reason` headers, emitting a mandatory record in `audit_logs`.
2. **Database Structural Isolation (Composite Foreign Keys)**:
   - Every tenant-owned table includes `school_id UUID NOT NULL`.
   - Foreign keys between tenant tables use composite references `(school_id, target_id)` so PostgreSQL structurally rejects any row referencing a record from another school.
3. **PostgreSQL Row-Level Security (RLS)**:
   - Application traffic runs under a restricted DB role (`erp_app`, `NOSUPERUSER`, `NOBYPASSRLS`).
   - Every request transaction sets `SET LOCAL app.current_school_id` and `SET LOCAL app.is_platform_admin` via `set_tenant_context()`, enforcing isolation inside PostgreSQL itself even if an application query omits a `WHERE school_id = ...` predicate.

## 3. Distinct Role-Specific UI Architecture (Web & Mobile)

ScholaOS rejects generic "one-dashboard-hides-tabs" designs. Each role has a dedicated workspace definition served by the backend (`role_workspaces`) and enforced by both Next.js App Router and Flutter GoRouter:

| Role | Route Slug | Accent Palette | Primary Workspace Focus |
| --- | --- | --- | --- |
| `super_admin` | `/workspace/super-admin` | Slate / Violet | Platform tenant lifecycle, subscriptions, health telemetry, global audit logs, AI & backup controls |
| `school_admin` | `/workspace/school-admin` | Indigo | Admissions, directory, classes/sections, timetables, staff & student attendance admin, RBAC, settings |
| `principal` | `/workspace/principal` | Emerald / Deep Navy | School-wide intelligence, class/teacher/subject trends, attendance overview, result approvals, interventions |
| `vice_principal` | `/workspace/vice-principal` | Teal | Academic supervision, syllabus completion, class comparisons, exam monitoring, attendance analysis |
| `teacher` | `/workspace/teacher` | Cobalt Blue | Assigned classes & subjects, quick daily/period attendance marking, homework, marks entry, student analytics |
| `class_teacher` | `/workspace/class-teacher` | Sky Blue | Assigned homeroom attendance monitoring, class academic trends, parent comms, report preparation |
| `exam_controller` | `/workspace/exam-controller` | Amber | Exam schedules, grading scales, marks review/validation, missing marks audit, result publication, report cards |
| `accountant` | `/workspace/accountant` | Forest Green | Fee structures, collection, receipts, overdue balances, concessions, refunds, expenses, payroll, reconciliation |
| `student` | `/workspace/student` | Cyan | Personal academic journey graph, subject mastery, own attendance calendar, timetable, homework, learning resources |
| `parent` | `/workspace/parent` | Rose / Warm Indigo | **Linked-child switcher**, child attendance & absence alerts, results, progress graphs, fee receipts, teacher messages |
| `librarian` | `/workspace/librarian` | Warm Amber | Catalog, ISBN/inventory, issue/return loans, overdue fines |
| `hr_manager` | `/workspace/hr-manager` | Plum | Staff records, teacher/staff attendance & leave tracking, payroll preparation |
| `transport_manager` | `/workspace/transport-manager` | Orange | Routes, vehicles, driver assignments, student transport roster |
| `receptionist` | `/workspace/receptionist` | Stone | Inquiries, visitor/admissions intake, school announcements |

## 4. Comprehensive Attendance Architecture (Students & Staff)

- **Student Attendance (`attendance_records`)**:
  - Supports both **daily homeroom attendance** (`class_subject_id IS NULL`) and **period/subject-wise attendance** (`class_subject_id IS NOT NULL`).
  - Statuses: `present`, `absent`, `late`, `excused`, `half_day`.
  - **Offline Mobile Sync**: Flutter caches the assigned roster in local SQLite, queues attendance changes in an outbox with `client_updated_at`, `source_device_id`, and `sync_version`. Server reconciliation detects stale versions (`409 Conflict`) and never silently overwrites newer server edits.
  - Triggers automatic parent absence notifications and feeds the Student Performance Intelligence Engine (`attendance_correlation`).
- **Teacher & Staff Attendance (`staff_attendance_records`)**:
  - Tracks daily check-in, check-out, punctuality (`present`, `late`, `half_day`, `on_leave`, `absent`), and leave type.
  - Feeds HR/payroll slip calculations and provides legitimate, transparent punctuality context in Teacher Analytics.

## 5. Academic Intelligence & Examination Integrity

- **Workflow**: `draft` -> `submitted` -> `reviewed` -> `approved` -> `published` (configurable per school).
- **Missing vs. Zero Invariant**: `marks.status` (`present`, `absent`, `exempted`, `missing`) enforces via DB `CHECK` constraint that `marks_obtained IS NULL` unless `status = 'present'`. Missing marks are excluded from earned averages and flagged explicitly in completion metrics.
- **Immutable Amendments**: Direct updates to published marks are rejected at both API and PostgreSQL trigger layers; corrections require a `mark_amendments` workflow with reason, old/new marks, and approver identity.
- **Deterministic Normalization**: Analytics compute `normalized_pct = (marks_obtained / max_marks) * 100`, apply difficulty weight metadata, surface sample size (`n`), and set `insufficient_data = true` when `n < 3` (avoiding fabricated trends or predictive claims).

## 6. AI Service Abstraction

```text
User Prompt -> FastAPI /api/v1/ai -> RBAC & Scope Check -> Deterministic Backend Read Tools
                                                                      |
                                                               Verified JSON Context
                                                                      v
                                                         AIProvider (GeminiProvider / MockProvider)
                                                                      |
                                                         Structured Explanation + Citations
```

- `AIProvider` protocol decouples Gemini (`google-genai`) from business logic, allowing provider swaps or deterministic mocking in automated tests.
- All requests record token usage, latency, user ID, school ID, and invoked tool names in `ai_usage_logs`.

## 7. Single Source of Truth

All business calculations (grading bands, percentages, trend slopes, teacher indicators, fee invoices, taxes/concessions, refund limits, RBAC evaluation) live exclusively in Python backend services. Web and Flutter clients render validated backend responses and enforce UI affordances without duplicating domain rules.
