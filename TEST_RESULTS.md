# ScholaOS — Audit Test Results

All tests below were executed directly during this integration audit against real PostgreSQL 17, Redis 8, Next.js 15, and Flutter 3.50 toolchains.

## 1. Fresh Database Migration & Seed Verification (`erp_audit`)
- `alembic upgrade head` on empty `erp_audit`: **PASSED** (0001 → 0006, **62 tables** created).
- `scripts/seed_demo.py`: **PASSED** after granting `erp_app` table/sequence privileges (led to adding `infra/postgres/init.sql`). Seeded **11 demo accounts** across `greenfield-demo`, `riverside-demo`, and `superadmin@scholaos.demo`.
- PostgreSQL RLS audit on `erp_audit`: **PASSED** (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` verified on all tenant tables).

## 2. All 10 Seeded Roles Live API & Logout Audit (`erp_audit`)
- Tested login + `/api/v1/auth/me` for: `super_admin`, `school_admin`, `principal`, `vice_principal`, `teacher`, `class_teacher`, `exam_controller`, `accountant`, `student`, `parent`: **10/10 PASSED**.
- Cross-role RBAC rejection:
  - `school_admin` → `/api/v1/platform/schools`: **403 Forbidden (PASSED)**.
  - `student`, `parent`, `teacher` → `/api/v1/finance/reconciliation`: **403 Forbidden (PASSED)** *(after fixing reconciliation guard)*.
  - `accountant` → `/api/v1/finance/reconciliation`: **200 OK (PASSED)**.
  - `student` → `POST /api/v1/academics/students`: **403 Forbidden (PASSED)**.
- Logout & token revocation: `POST /api/v1/auth/logout` followed by `GET /api/v1/auth/me` returned **401 Unauthorized (PASSED)**.

## 3. Backend Automated Suite (`ruff` + `pytest`)
- `ruff check app tests`: **All checks passed (0 errors)**.
- Full `pytest -v` (Phases 1–8): **19 passed in 101.86s** (pre-fix), followed by targeted re-run of `tests/test_phase6_finance_operations.py` after the reconciliation RBAC fix: **1 passed in 10.71s**.

## 4. Web Portal (`web/`)
- `npm run typecheck` (`tsc --noEmit`): **0 errors**.
- `npm test` (`vitest run`): **6 test files passed (9 tests)**.
- `npm run build` (`next build`): **PASSED** (compiled and generated 5/5 static pages).

## 5. Flutter Android App (`mobile/`)
- `flutter analyze --no-pub`: **No issues found (20.6s)**.
- `flutter test --no-pub`: **6/6 tests passed**.
- `flutter build apk --debug --no-pub`: **PASSED in 77.5s** → `mobile/build/app/outputs/flutter-apk/app-debug.apk` (**189M**).

## 6. Docker Compose
- `docker` / `docker compose` CLI not installed in the Android Terminal VM (**Not Executed**); `infra/docker-compose.yml` audited statically and updated with `infra/postgres/init.sql` and a `backend` healthcheck.
