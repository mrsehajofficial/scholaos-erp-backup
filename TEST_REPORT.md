# ScholaOS — Automated Test & Verification Report

## Latest Full Suite Summary (Phases 1–8)
- **Backend (`ruff check app tests` + `pytest -v`)**:
  - Phases 1–8 integration & security tests covering Argon2id, JWT/refresh rotation & reuse detection, account lockout, PostgreSQL `FORCE ROW LEVEL SECURITY` cross-tenant isolation, append-only `audit_logs`, teacher/student/parent scope isolation, offline attendance conflict detection, exam approval workflow & published marks immutability trigger, Pandas/NumPy normalized analytics (`missing != 0`, `insufficient_data` when `n < 3`) & ReportLab/Matplotlib PDF report cards, Decimal-exact double-entry finance & payroll, RBAC-grounded AI Assistant & notifications, and HTTP security headers / OpenAPI contract.
- **Web (`tsc --noEmit` + `vitest run` + `next build`)**:
  - Strict TypeScript check, 6 Vitest suites (9 tests) including login, API client, role workspace isolation, Phase 2/3 workspaces, and Phase 5 SVG trajectory chart, plus production Next.js 15 build.
- **Mobile (`flutter analyze` + `flutter test`)**:
  - Zero analyzer issues; 6 Flutter unit/widget tests covering role-specific navigation, RBAC permission guard, offline attendance outbox, auth state, and login UI.
- **Database Backup Drill**:
  - `pg_dump -F c` with `BYPASSRLS` superuser produced a 571K compressed custom-format dump (`706` TOC entries verified via `pg_restore --list`).
