# Changelog — ScholaOS

## [0.8.0] - 2026-12-10 (Phases 3–8 — Complete Production-Ready Platform)
### Added
- **Phase 3 (Academics & Attendance)**: 18 academic/attendance tables with `FORCE ROW LEVEL SECURITY`, daily/period student attendance, offline sync with `sync_version` conflict detection, `staff_attendance_records`, and dedicated Teacher, Student, and Parent multi-child workspaces.
- **Phase 4 (Examinations Engine)**: 9 examination tables with `missing_vs_zero_guard` CHECK constraint and PostgreSQL `trg_marks_immutable_when_published` trigger + auditable `mark_amendments`.
- **Phase 5 (Academic Intelligence & PDF Report Cards)**: Pandas/NumPy normalized student/class/teacher analytics (`insufficient_data` when `n < 3`, missing != zero), ReportLab PDF report cards with embedded Matplotlib historical trajectory PNG, Web SVG trajectory chart, and Mobile performance summary.
- **Phase 6 (Finance & Operations)**: `0005_phase6_finance_operations` (15 RLS-enforced tables), Decimal-exact `NUMERIC(14,2)` invoicing, idempotent payments, approval-gated refunds, double-entry `financial_ledger_entries`, attendance-linked payroll, Library/Transport/Inventory APIs, and Web Accountant Workspace.
- **Phase 7 (Notifications & AI Assistant)**: `0006_phase7_notifications_ai` (7 RLS-enforced tables), in-app notifications, channel preferences, FCM token registration, announcements, direct messaging, and provider-abstracted (`GeminiAIProvider` / `MockAIProvider`) RBAC-grounded AI Assistant.
- **Phase 8 (Production Readiness)**: HTTP security headers middleware, OpenAPI contract verification, PostgreSQL `BYPASSRLS` backup/restore-list drill, and full automated test verification.

## [0.2.0] - 2026-12-10 (Phase 2 — Multi-Tenancy, Advanced RBAC & Audit Logging)
### Added
- **Database & RLS (`0002_phase2_tenancy_rbac_audit`)**: Added `school_settings`, `permissions`, `roles`, `role_permissions`, `user_roles`, `user_role_scopes`, `user_permission_overrides`, `delegated_permissions`, and append-only `audit_logs`; enabled `FORCE ROW LEVEL SECURITY` on `users` and all tenant tables; revoked `UPDATE`/`DELETE`/`TRUNCATE` on `audit_logs` from `erp_app`.
- **Backend RBAC & APIs**: Implemented 76-permission catalog + 14 system role templates, precedence evaluator (`DENY > ALLOW > Active Delegation > Role`), `require_permission` / `require_platform_admin` dependencies, `/api/v1/platform/schools*`, `/api/v1/school/settings`, `/api/v1/users*`, `/api/v1/rbac/*`, `/api/v1/audit`, RLS auth pre-binding, and `seed_demo.py` multi-school seeding.
- **Web & Mobile**: Added live Super Admin tenant console, School Admin users/custom-role/attendance-settings workspace, Principal governance view, Flutter permission guard (`hasPermission`), and live Flutter admin/platform panels.
- **Tests**: Added backend cross-tenant API & direct PostgreSQL RLS isolation tests, override/delegation tests, append-only audit tests, Next.js workspace tests, and Flutter permission tests.

## [0.1.0] - 2026-12-10 (Stage 0 + Phase 1 Foundation)
### Added
- Initial architecture, database design, RBAC permission matrix, API documentation, security policy, testing strategy, and project-management documentation suite.
- Infrastructure (`docker-compose.yml`, Dockerfiles, CI workflow, native PostgreSQL 17 & Redis 8 setup).
- FastAPI foundation with Argon2id + rotating refresh token reuse detection, Next.js portal shell, and Flutter Android app with distinct role workspaces.
