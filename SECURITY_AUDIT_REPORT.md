# ScholaOS — Security Audit Report

## 1. Authentication & Session Security
- **Password Hashing (`backend/app/core/security.py`)**: Uses **Argon2id** (`argon2-cffi` `PasswordHasher`). Plaintext passwords are never stored. **PASS**.
- **JWT Implementation (`backend/app/core/security.py`)**: Short-lived access tokens (`15m`), signed with `HS256`, carrying `jti` checked against Redis revocation list on `/auth/logout` and password changes. Production validator in `backend/app/core/config.py` rejects `ENVIRONMENT=production` if `SECRET_KEY` is `< 32` chars or contains `dev-only`. **PASS**.
- **Refresh-Token Rotation & Reuse Detection**: Refresh tokens are stored hashed in `refresh_tokens` with `family_id`; reuse of a rotated token revokes the entire token family. **PASS**.
- **Brute-Force Protection**: Redis sliding-window login rate limiting + 5-attempt account lockout (`15m`). **PASS**.

## 2. Multi-Tenancy & Authorization
- **PostgreSQL `FORCE ROW LEVEL SECURITY`**: Verified on `erp_audit` that every tenant-scoped table enforces `school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid` for non-privileged `erp_app` (`NOBYPASSRLS`). **PASS**.
- **Critical Finding [FIXED]**: `GET /api/v1/finance/reconciliation` previously used `fees.view`, allowing `student`/`parent` roles to view school-wide ledger totals. Fixed to `fees.structures.manage` (`403 Forbidden` for students/parents/teachers). **FIXED & VERIFIED**.
- **AI Assistant RBAC**: Verified `MockAIProvider` / `GeminiAIProvider` receives only backend-computed, RBAC-checked context; students querying other students or `include_finance=True` are rejected with `403`. **PASS**.

## 3. Audit Logging, Secrets, Headers & File Uploads
- **Append-Only Audit Logs**: `REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM erp_app` verified in PostgreSQL. **PASS**.
- **HTTP Security Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` verified via `test_phase8_production_readiness.py`. **PASS**.
- **Secrets Exposure**: `GEMINI_API_KEY` and `SECRET_KEY` are read strictly server-side; zero secrets found in `web/src/` or `mobile/lib/`. **PASS**.
- **File Uploads**: No unvalidated `UploadFile` endpoints exist in the current backend (`NO_FILE_UPLOAD_ENDPOINTS_FOUND`); when study-material binary uploads are added later, strict MIME/size/antivirus validation must be added. **PASS (N/A currently)**.
