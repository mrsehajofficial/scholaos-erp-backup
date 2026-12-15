# Technical Decisions (ADRs) — ScholaOS

## ADR-001: Modular Monolith Backend
- **Decision**: Build FastAPI as a modular monolith with isolated domain packages (`auth`, `tenancy`, `rbac`, `academics`, `attendance`, `examinations`, `analytics`, `reports`, `finance`, `operations`, `notifications`, `ai`, `audit`).
- **Rationale**: Preserves ACID transactions across enrollments, attendance, exams, and double-entry finance while maintaining clean boundaries for future service extraction.

## ADR-002: Three-Layer Multi-Tenant Isolation
- **Decision**: Combine JWT `tid` claim binding, composite `(school_id, target_id)` foreign keys, and PostgreSQL Row-Level Security (`erp_app` role + `SET LOCAL`).
- **Rationale**: Prevents cross-tenant leaks even in the event of an application query bug.

## ADR-003: Distinct Role-Specific Workspaces Across Web & Mobile
- **Decision**: Route every role to its own workspace path (`/workspace/<role-slug>`) with role-specific navigation, color tokens, and domain widgets driven by backend `role_workspaces` metadata.
- **Rationale**: Ensures Principals, Teachers, Accountants, Exam Controllers, Students, Parents, and Super Admins never see irrelevant modules or generic dashboards.

## ADR-004: Dual Attendance Tracking (Students + Teachers/Staff)
- **Decision**: Model student attendance (`attendance_records` supporting daily & period-wise + offline sync versioning) separately from staff/teacher attendance (`staff_attendance_records`).
- **Rationale**: Student attendance drives parent alerts and academic correlation; staff attendance drives HR/payroll and contextual teacher performance metrics.

## ADR-005: Native VM PostgreSQL & Redis + Docker Compose
- **Decision**: Run native `postgresql` and `redis-server` inside the Android Linux VM while shipping `infra/docker-compose.yml` and `Dockerfile`s for containerized deployment.
- **Rationale**: Docker daemon is unavailable in the VM; native services provide real SQL/RLS/Redis verification without mocking.

## ADR-006: VM Local `ext4` Cache Redirection
- **Decision**: Keep source files in `/storage/emulated/10/Documents/Projects/ERP` and place `venv`, `__pycache__`, `npm` cache, and Gradle caches under `$HOME/.cache/projects/ERP-<sha1>/`.
- **Rationale**: Avoids `virtiofs`/FUSE metadata overhead during builds and dependency installs.

## ADR-007: Argon2id + Opaque Rotating Refresh Tokens with Reuse Detection
- **Decision**: Pair 15-minute JWT access tokens (JTI-blocklisted on logout) with SHA-256-hashed opaque refresh tokens tracked by `family_id`.
- **Rationale**: Reusing an already-rotated token signals theft and immediately revokes the entire token family.

## ADR-008: Strict Decimal Monetary Arithmetic & Nullable Missing Marks
- **Decision**: Use `NUMERIC(14,2)` / Python `Decimal` for all currency and enforce `marks_obtained IS NULL` whenever `marks.status != 'present'`.
- **Rationale**: Eliminates floating-point drift and prevents absent/missing exams from distorting student averages as zeros.
