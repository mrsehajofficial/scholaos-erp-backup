# Development Roadmap — ScholaOS

## Phase Overview

| Phase | Name | Primary Deliverable | Status |
| --- | --- | --- | --- |
| **Stage 0** | Architecture & Documentation | 13 foundational architecture, DB, RBAC, API, security, testing, and PM docs | **Done** |
| **Phase 1** | Foundation | Monorepo, PG+Redis, Docker, FastAPI + Alembic + Argon2id/JWT auth, Next.js & Flutter distinct role shells | **Done** |
| **Phase 2** | Multi-Tenancy & RBAC | School lifecycle, PostgreSQL RLS, 75+ permissions, scopes, overrides, delegations, role nav, audit logs | **Done** |
| **Phase 3** | Core School Management | Sessions, classes, sections, subjects, allocations, admissions, students, parents, teachers, staff, student + staff attendance + offline sync, timetable, homework | **Next** |
| **Phase 4** | Examination Engine | Grading systems, 11 assessment types, schedules, topic coverage, marks entry (missing != 0), approval workflow, immutable amendments | Pending |
| **Phase 5** | Academic Intelligence | Student/class/subject/teacher analytics (Pandas/NumPy), historical charts, downloadable PDF report cards with embedded graphs | Pending |
| **Phase 6** | Finance & Administration | Decimal fee structures, installments, idempotent payments, receipts, concessions, refunds, double-entry ledger, expenses, payroll, library, transport, inventory | Pending |
| **Phase 7** | AI & Notifications | Provider-abstracted Gemini AI assistant with RBAC tools, in-app + FCM + Email + SMS notifications, preferences, teacher-parent messaging | Pending |
| **Phase 8** | Production Readiness | Security hardening, query/index tuning, backup/restore drills, Playwright E2E, CI/CD release builds | Pending |

---

## Detailed Phase Milestones & Exit Gates

### Phase 1 — Foundation
- **Deliverables**:
  - Native PostgreSQL (`erp_dev`, `erp_test`, `erp_owner`, `erp_app`) + Redis + `infra/docker-compose.yml` + Dockerfiles + CI workflow.
  - FastAPI modular monolith skeleton, SQLAlchemy 2 async + RLS session helper, Redis client, Argon2id + rotating JWT refresh token auth with reuse-detection revocation, Alembic `0001_phase1_foundation`, demo seeder.
  - Next.js TypeScript + Tailwind design system, Login page, and distinct role workspace shells.
  - Flutter Material 3 + Riverpod + GoRouter + Dio + `flutter_secure_storage` Login & distinct role workspace shells.
- **Exit Gate**: Pytest (real PG+Redis), Ruff, Next.js typecheck/Vitest/build, Flutter analyze/test, and Android debug APK build all pass.

### Phase 2 — Multi-Tenancy & RBAC
- **Deliverables**: School CRUD & suspension, PostgreSQL RLS policies across tenant tables, 75+ seeded permissions, role/scope/override/delegation APIs & evaluator, Super Admin & School Admin RBAC UI, append-only `audit_logs`.
- **Exit Gate**: Automated cross-tenant isolation tests (School A vs School B blocked at API and DB RLS), scope boundary tests, audit trail assertions.

### Phase 3 — Core School Management & Comprehensive Attendance
- **Deliverables**: Sessions, classes, sections, subjects, teacher allocations, student admissions & profiles, multi-child parent linking, staff & teacher directory, timetables, syllabus topics, homework/assignments/materials, **student daily & period attendance** (with Flutter SQLite offline outbox & conflict resolution), **teacher/staff attendance**.
- **Exit Gate**: Unassigned teacher rejected from other classes; student/parent data isolation verified; offline attendance conflict detection (`409 Conflict`) tested.

### Phase 4 — Examination Engine
- **Deliverables**: Configurable grading systems & bands, 11 assessment types, exam schedules, topic mapping, marks entry (`present|absent|exempted|missing`), approval state machine, result publication, immutable `mark_amendments` + DB trigger.
- **Exit Gate**: Unapproved publish rejected; direct edit of published marks blocked at API & DB; missing != 0 mathematical verification.

### Phase 5 — Academic Intelligence & PDF Report Cards
- **Deliverables**: Pandas/NumPy normalization engine, difficulty & syllabus context, student/class/subject/teacher dashboards & charts (Web + Flutter), Celery PDF report card generator embedding actual historical performance charts.
- **Exit Gate**: Deterministic analytics tests, insufficient-data guard tests, PDF verification containing embedded historical chart image.

### Phase 6 — Administration & Finance
- **Deliverables**: Decimal fee structures, installments, invoices, idempotent payment capture, receipts, concessions, approval-gated refunds, balanced double-entry ledger, expenses, payroll (incorporating staff attendance), library, transport, inventory.
- **Exit Gate**: Zero-float-drift decimal tests, double-entry balance invariants, refund authorization tests.

### Phase 7 — AI Assistant & Notification System
- **Deliverables**: `AIProvider` + `GeminiProvider`, RBAC-checked read-only ERP tools, rate & token usage logging, in-app inbox, FCM push, SMTP email, SMS provider abstraction, user preferences, parent-teacher messaging.
- **Exit Gate**: AI cross-role/cross-tenant data extraction attempts fail; `MockProvider` deterministic tests pass; notification preference tests pass.

### Phase 8 — Production Readiness
- **Deliverables**: Security audit (OWASP checks, upload MIME/size validation, rate limits, CSP/HSTS), SQL query plan optimization, automated pg_dump/restore script verification, Playwright E2E suite across critical journeys, release builds.
- **Exit Gate**: Full green CI matrix across Backend, Web, Playwright E2E, and Flutter Android release check.
