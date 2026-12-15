# ScholaOS — Next-Generation Multi-Tenant School ERP

Production-grade, multi-tenant, modular, API-driven **School Enterprise Resource Planning (ERP)** platform covering academic operations, student and staff attendance, configurable examination workflows, deterministic student/class/teacher academic intelligence, decimal-accurate finance, PDF report cards, and an RBAC-bound AI School Assistant.

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Backend** | Python 3.13+, FastAPI, Pydantic v2, SQLAlchemy 2 (async), Alembic, PostgreSQL, Redis, Celery, Argon2id, PyJWT, Pytest |
| **Web Portal** | Next.js (App Router), TypeScript (strict), Tailwind CSS, Vitest, Playwright |
| **Mobile App** | Flutter 3.50+, Dart 3.14+, Material 3, Riverpod, GoRouter, Dio, `flutter_secure_storage`, offline sync |
| **Analytics & AI** | Pandas, NumPy, Matplotlib/WeasyPrint (PDF report cards), Gemini API via provider abstraction |
| **Infrastructure** | Docker & Docker Compose, native PostgreSQL & Redis (Linux VM), S3-compatible storage (MinIO/S3), FCM, GitHub Actions CI |

## Core Architectural Pillars

1. **Strict Multi-Tenancy (3-Layer Defense)**: JWT `tid` binding, composite `(school_id, target_id)` foreign keys, and PostgreSQL Row-Level Security (`erp_app` non-superuser role with per-transaction `SET LOCAL`).
2. **Distinct Role-Specific UI Experiences**: Every role (`super_admin`, `school_admin`, `principal`, `vice_principal`, `teacher`, `class_teacher`, `exam_controller`, `accountant`, `student`, `parent`, `librarian`, `hr_manager`, `transport_manager`, `receptionist`, and custom school roles) receives a dedicated route, distinct visual accent, tailored navigation modules, and role-appropriate widgets on both Web and Flutter.
3. **Comprehensive Attendance (Students + Teachers/Staff)**:
   - **Student Attendance**: Daily and optional period/subject-wise tracking (`present`, `absent`, `late`, `excused`, `half_day`), conflict-safe offline mobile sync (`sync_version` + `client_updated_at`), parent absence alerts, and attendance-vs-performance correlation.
   - **Teacher & Staff Attendance**: Check-in/check-out, punctuality, and leave status feeding HR/payroll and contextual teacher analytics.
4. **Deterministic Academic Intelligence & Immutable Exams**: Missing/absent marks are never coerced to zero (`CHECK` constraint); published marks cannot be silently mutated; historical graphs normalize scores against max marks and difficulty.
5. **Decimal Finance**: All money uses Python `Decimal` and PostgreSQL `NUMERIC(14,2)` backed by a balanced double-entry ledger.
6. **RBAC-Bound AI Assistant**: Provider-abstracted Gemini service calling strictly read-only, permission-checked deterministic backend tools.

## Repository Layout

```text
ERP/
├── backend/        # FastAPI modular monolith, Alembic migrations, Celery workers, Pytest
├── web/            # Next.js TypeScript portal with distinct role workspaces
├── mobile/         # Flutter Android Material 3 app with Riverpod, GoRouter, Dio
├── infra/          # Docker Compose, Dockerfiles, VM init & backup scripts
└── *.md            # Architecture, DB, RBAC, API, Security, Testing, and PM docs
```

## Quick Start (Linux VM Native PostgreSQL & Redis)

> **Note for Android Laptop VM**: Redirect all heavy caches (`venv`, `__pycache__`, `npm`, Gradle) to VM local `ext4` under `$HOME/.cache/projects/ERP-<sha1>/`.

```bash
# 1. Initialize native PostgreSQL, Redis, databases (erp_dev, erp_test) & roles
bash infra/scripts/init_local_vm.sh

# 2. Setup Python virtual environment on VM ext4
PROJECT_CACHE_DIR="$HOME/.cache/projects/ERP-$(cd /storage/emulated/10/Documents/Projects/ERP && pwd -P | sha1sum | cut -c1-8)"
mkdir -p "$PROJECT_CACHE_DIR"/{venv,pycache,npm,gradle,gradle-home}
PYTHONPYCACHEPREFIX="$PROJECT_CACHE_DIR/pycache" python3 -m venv "$PROJECT_CACHE_DIR/venv"
"$PROJECT_CACHE_DIR/venv/bin/pip" install -e "./backend[dev]"

# 3. Migrate & run backend API
cd backend
"$PROJECT_CACHE_DIR/venv/bin/alembic" upgrade head
"$PROJECT_CACHE_DIR/venv/bin/uvicorn" app.main:app --host 0.0.0.0 --port 8000 --reload

# 4. Run Web Portal (separate terminal)
cd web
npm install --cache "$PROJECT_CACHE_DIR/npm"
npm run dev

# 5. Run Tests
"$PROJECT_CACHE_DIR/venv/bin/pytest" -v          # in backend/
npm run typecheck && npm test && npm run build   # in web/
flutter analyze && flutter test                  # in mobile/
```

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d --build
```

## Documentation Index

- [PROJECT_ARCHITECTURE.md](file:///storage/emulated/10/Documents/Projects/ERP/PROJECT_ARCHITECTURE.md)
- [DATABASE_DESIGN.md](file:///storage/emulated/10/Documents/Projects/ERP/DATABASE_DESIGN.md)
- [RBAC_PERMISSION_MATRIX.md](file:///storage/emulated/10/Documents/Projects/ERP/RBAC_PERMISSION_MATRIX.md)
- [API_DOCUMENTATION.md](file:///storage/emulated/10/Documents/Projects/ERP/API_DOCUMENTATION.md)
- [SECURITY_POLICY.md](file:///storage/emulated/10/Documents/Projects/ERP/SECURITY_POLICY.md)
- [TESTING_STRATEGY.md](file:///storage/emulated/10/Documents/Projects/ERP/TESTING_STRATEGY.md)
- [DEVELOPMENT_ROADMAP.md](file:///storage/emulated/10/Documents/Projects/ERP/DEVELOPMENT_ROADMAP.md)
- [IMPLEMENTATION_STATUS.md](file:///storage/emulated/10/Documents/Projects/ERP/IMPLEMENTATION_STATUS.md)
- [TECHNICAL_DECISIONS.md](file:///storage/emulated/10/Documents/Projects/ERP/TECHNICAL_DECISIONS.md)
- [KNOWN_ISSUES.md](file:///storage/emulated/10/Documents/Projects/ERP/KNOWN_ISSUES.md)
- [TEST_REPORT.md](file:///storage/emulated/10/Documents/Projects/ERP/TEST_REPORT.md)
- [CHANGELOG.md](file:///storage/emulated/10/Documents/Projects/ERP/CHANGELOG.md)
