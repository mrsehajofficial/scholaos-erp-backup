# ScholaOS — Startup Guide

This guide covers running **ScholaOS** locally in the Linux Terminal VM or via Docker Compose.

---

## Option A: Local Linux VM Startup (Recommended for Android Laptop)

### 1. Start PostgreSQL & Redis
```bash
sudo service postgresql start
sudo service redis-server start
```

### 2. Migrate & Seed the Database
```bash
cd /storage/emulated/10/Documents/Projects/ERP/backend
PROJECT_CACHE_DIR="$HOME/.cache/projects/ERP-b55067e7"
export PYTHONPYCACHEPREFIX="$PROJECT_CACHE_DIR/pycache"

# Apply all 6 Alembic migrations (0001 -> 0006)
"$PROJECT_CACHE_DIR/venv/bin/alembic" upgrade head

# Seed RBAC catalog and demo schools (greenfield-demo, riverside-demo)
PYTHONPATH=. "$PROJECT_CACHE_DIR/venv/bin/python" scripts/seed_demo.py
```

### 3. Start the FastAPI Backend (Port `8000`)
```bash
cd /storage/emulated/10/Documents/Projects/ERP/backend
PROJECT_CACHE_DIR="$HOME/.cache/projects/ERP-b55067e7"
export PYTHONPYCACHEPREFIX="$PROJECT_CACHE_DIR/pycache"

# Optional: enable live Gemini AI responses (otherwise uses MockAIProvider)
# export GEMINI_API_KEY="your-gemini-api-key"

"$PROJECT_CACHE_DIR/venv/bin/uvicorn" app.main:app --host 0.0.0.0 --port 8000 --reload
```

- **Readiness Check**: `http://127.0.0.1:8000/api/v1/health/ready`
- **API Docs (Swagger)**: `http://127.0.0.1:8000/api/docs`

### 4. Start the Next.js Web Portal (Port `3000`)
In a second terminal tab:
```bash
cd /storage/emulated/10/Documents/Projects/ERP/web

# Development server:
npm run dev

# Or Production server (after npm run build):
npm run start
```
Open **`http://localhost:3000/login`** in your browser.  
*(All `/api/v1/*` calls are proxied to `http://127.0.0.1:8000/api/v1/*` via `web/next.config.ts`.)*

### 5. Install / Run the Flutter Android App
The debug APK is already built at:
`/storage/emulated/10/Documents/Projects/ERP/mobile/build/app/outputs/flutter-apk/app-debug.apk`

To rebuild it:
```bash
cd /storage/emulated/10/Documents/Projects/ERP/mobile
export GRADLE_USER_HOME="$HOME/.cache/projects/ERP-b55067e7/gradle-home"
"$HOME/flutter/bin/flutter" build apk --debug --no-pub
```
Install `app-debug.apk` on your Android device and set **Server Connection** on the login screen to `http://127.0.0.1:8000/api/v1` (or your host LAN IP).

---

## Option B: Docker Compose (Server / Desktop with Docker Engine)

```bash
cd /storage/emulated/10/Documents/Projects/ERP/infra
docker compose up --build -d

# Run migrations and seed inside the backend container
docker compose exec backend alembic upgrade head
docker compose exec backend python scripts/seed_demo.py
```

`infra/postgres/init.sql` automatically creates the non-privileged `erp_app` (`NOBYPASSRLS`) role and sets `ALTER DEFAULT PRIVILEGES` for `erp_owner`.

---

## Demo Login Credentials

All demo accounts use password **`DemoPass#2026!`**:

| Role | Email | School Slug |
|---|---|---|
| Platform Super Admin | `superadmin@scholaos.demo` | *(Enable Platform Admin toggle)* |
| School Admin | `admin@greenfield.demo` | `greenfield-demo` |
| Principal | `principal@greenfield.demo` | `greenfield-demo` |
| Vice Principal | `viceprincipal@greenfield.demo` | `greenfield-demo` |
| Teacher | `teacher@greenfield.demo` | `greenfield-demo` |
| Class Teacher | `classteacher@greenfield.demo` | `greenfield-demo` |
| Exam Controller | `exams@greenfield.demo` | `greenfield-demo` |
| Accountant | `accounts@greenfield.demo` | `greenfield-demo` |
| Student | `student@greenfield.demo` | `greenfield-demo` |
| Parent (Multi-child) | `parent@greenfield.demo` | `greenfield-demo` |
| Second Tenant Admin | `admin@riverside.demo` | `riverside-demo` |

---

## Running Automated Tests

- **Backend**:
  ```bash
  cd /storage/emulated/10/Documents/Projects/ERP/backend
  "$HOME/.cache/projects/ERP-b55067e7/venv/bin/ruff" check app tests
  "$HOME/.cache/projects/ERP-b55067e7/venv/bin/pytest" -v
  ```
- **Web**:
  ```bash
  cd /storage/emulated/10/Documents/Projects/ERP/web
  npm run typecheck && npm test && npm run build
  ```
- **Mobile**:
  ```bash
  cd /storage/emulated/10/Documents/Projects/ERP/mobile
  "$HOME/flutter/bin/flutter" analyze --no-pub && "$HOME/flutter/bin/flutter" test --no-pub
  ```
