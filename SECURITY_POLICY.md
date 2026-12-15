# Security Policy — ScholaOS

## 1. Authentication & Credential Security

- **Password Hashing**: Argon2id via `argon2-cffi` (`time_cost=3`, `memory_cost=65536` KiB, `parallelism=4`). Plaintext passwords are never stored or logged.
- **Account Lockout**: 5 consecutive failed logins lock the account for 15 minutes (`HTTP 423 Locked`), audited and reset on successful authentication.
- **JWT Access Tokens**: Short-lived (15 minutes default), signed with HS256/RS256 using an environment-injected secret (`SECRET_KEY >= 32 bytes`), carrying `sub`, `tid`, `role`, `jti`, `iat`, `exp`.
- **Refresh Token Rotation & Reuse Detection**: Opaque 48-byte CSPRNG tokens stored as SHA-256 hashes in `refresh_tokens` with a `family_id`. Presenting a rotated or revoked refresh token immediately revokes the entire `family_id` and rejects the request (`401`).
- **Immediate Session Revocation**: Logout revokes the refresh token in PostgreSQL and inserts the active access token `jti` into Redis with TTL matching remaining token lifetime.

## 2. Multi-Tenant & Authorization Controls

- Backend enforces tenant isolation, RBAC permission checks, and scope constraints (`school`, `class`, `section`, `subject`, `own`, `linked_children`) on every route.
- PostgreSQL runs application traffic as non-superuser `erp_app` with `FORCE ROW LEVEL SECURITY` enabled on tenant tables.
- Client-supplied `role`, `permissions`, or `school_id` overrides on non-platform endpoints are never trusted.

## 3. Input Validation, Transport & Storage Security

- **Input Validation**: Strict Pydantic v2 models (`extra="forbid"` where appropriate), SQLAlchemy bound parameters everywhere (zero string-interpolated SQL).
- **Rate Limiting**: Redis-backed sliding-window limits on `/auth/login`, `/auth/refresh`, `/ai/*`, and sensitive mutations.
- **Security Headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Strict-Transport-Security` when TLS is active.
- **File Uploads**: Allowlisted MIME types (PDF, PNG, JPEG, DOCX), magic-byte inspection, max size enforcement, randomized UUID S3 object keys, and short-lived pre-signed download URLs.
- **Secrets Management**: Environment variables only; production boot fails fast if `SECRET_KEY` uses a dev placeholder. Frontend bundles never receive `GEMINI_API_KEY`, DB credentials, or S3 secrets.

## 4. Child & Student Data Privacy

- Student profiles, marks, attendance, and health/emergency contacts are accessible strictly to authorized school staff within scope, the student themselves, and verified linked parents.
- **Retention & Anonymization**: Configurable `schools.retention_policy_days` supports soft-archival and PII anonymization (`students.anonymized_at`) while preserving anonymized aggregate academic statistics.
- **AI Privacy Guardrails**: No bulk PII dumps to LLMs; AI tools return scoped summaries only after RBAC verification, and prompts/responses are logged for abuse monitoring without exposing secrets.

## 5. Audit & Backup Security

- `audit_logs` is append-only (`UPDATE` and `DELETE` revoked from `erp_app`).
- Automated PostgreSQL backups (`pg_dump -Fc`) support GPG/age encryption at rest and periodic restore verification.
