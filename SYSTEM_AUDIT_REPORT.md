# ScholaOS — System Integration Audit Report

## Scope & Methodology
End-to-end verification of the ScholaOS monorepo (`backend/`, `web/`, `mobile/`, `infra/`), including a fresh PostgreSQL database (`erp_audit`) migrated from empty through all 6 Alembic revisions (`0001`–`0006`), `seed_demo.py` execution, live testing of all 10 seeded roles, Web/Mobile UI inspection, and Docker Compose configuration review.

---

## Categorized Findings

### Critical
1. **[FIXED] School-Wide Financial Reconciliation Exposed to Student/Parent Roles**
   - **Location**: `backend/app/modules/finance/router.py` (`GET /api/v1/finance/reconciliation`)
   - **Finding**: Endpoint required `fees.view`, which is granted to `student` and `parent` roles for viewing their own invoices. Live audit testing against `erp_audit` confirmed `student@greenfield.demo` received `200 OK` with school-wide totals (`total_billed`, `total_collected`, `total_outstanding`, `total_debits`, `total_credits`).
   - **Remediation**: Changed endpoint guard to `require_permission("fees.structures.manage")` (held by `school_admin` and `accountant`). Re-tested: `student` and `parent` now receive `403 Forbidden`; `accountant` receives `200 OK`. Regression test added in `backend/tests/test_phase6_finance_operations.py`.

### High
2. **[FIXED] Fresh PostgreSQL Provisioning Lacked `erp_app` Table Grants / Docker Init Script**
   - **Location**: `infra/docker-compose.yml` & fresh database provisioning
   - **Finding**: Running `alembic upgrade head` on a brand-new database (`erp_audit`) created all 62 tables cleanly as `erp_owner`, but `seed_demo.py` (connecting as `erp_app`) failed with `InsufficientPrivilegeError: permission denied for table permissions` because `erp_app` had no `DEFAULT PRIVILEGES` or table grants. `infra/docker-compose.yml` also lacked an init SQL script and a `backend` healthcheck.
   - **Remediation**: Created `infra/postgres/init.sql` (provisioning `erp_app` with `NOBYPASSRLS` and `ALTER DEFAULT PRIVILEGES` for `erp_owner`), mounted it in `infra/docker-compose.yml`, and added a `backend` healthcheck.

### Medium
3. **Unindexed Foreign Key Columns on High-Join Tables**
   - **Finding**: Querying `pg_indexes` on `erp_audit` identified 57 foreign key columns without standalone leading indexes (many are low-cardinality audit columns like `created_by`/`approved_by`, but query-path FKs such as `assessments.academic_session_id`, `assessments.assigned_teacher_id`, `attendance_records.class_subject_id`, and `syllabus_topics.subject_id` should be indexed before large-scale production load).
4. **Incomplete Role-Specific UIs on Web & Mobile for Secondary Roles**
   - **Finding**: While Backend APIs exist and are tested for all modules, Web currently renders generic RBAC summary cards for `vice_principal`, `exam_controller`, `librarian`, `hr_manager`, `transport_manager`, and `receptionist`, and lacks a dedicated Examination Marks Entry/Approval UI. Mobile secondary navigation tabs render descriptive cards for Finance/Exams/AI rather than live interactive panels.
5. **Docker Daemon Unavailable in Android Terminal VM**
   - **Finding**: `docker` and `docker compose` CLI binaries are not installed in the Linux VM environment, so `docker compose up` could not be executed live; `infra/docker-compose.yml` was audited statically.

### Low
6. **Global API Rate Limiting Scope**
   - **Finding**: Rate limiting is enforced on `/auth/login` and `/ai/conversations/{id}/ask` via Redis, but general CRUD endpoints rely on upstream reverse-proxy rate limiting rather than application-level per-IP throttling.

### Passed
- **Database Schema & Migrations**: All 6 Alembic migrations (`0001`–`0006`) ran cleanly on empty `erp_audit` creating 62 tables.
- **Demo Seeding (`seed_demo.py`)**: Idempotently seeded `greenfield-demo` (9 school roles), `riverside-demo` (second tenant), and `superadmin@scholaos.demo` with zero duplicates.
- **PostgreSQL RLS**: All tenant-scoped tables have both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` active.
- **All 10 Seeded Roles**: Verified login, `/auth/me`, role-specific token claims, and logout token revocation (`401` post-logout) across all 10 roles.
- **Analytics Engine**: Verified normalized marks, `missing != 0` exclusion, `insufficient_data` when `n < 3`, published-only student/parent visibility, and embedded-chart ReportLab PDF generation.
