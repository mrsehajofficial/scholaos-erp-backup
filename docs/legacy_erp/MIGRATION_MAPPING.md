# Legacy Gurukul 2.0 → ScholaOS Data Migration Mapping

**Migration Engine Endpoints:**
- `POST /api/v1/migrations/stage` (requires `settings.manage`)
- `GET /api/v1/migrations/jobs`
- `GET /api/v1/migrations/jobs/{job_id}/preview`
- `POST /api/v1/migrations/jobs/{job_id}/commit`
- `POST /api/v1/migrations/jobs/{job_id}/rollback`

**Supported Formats:** `csv`, `xlsx` (pure-Python XML parser), `json`, `sql` (safe regex-based `INSERT INTO ... VALUES (...)` parser; **never** executes uploaded SQL against PostgreSQL).

---

## 1. Legacy Identity Mapping (`legacy_id_mappings`)
- Gurukul 2.0 uses 24-hex MongoDB-style ObjectIds (e.g., `6aa3acca190c9b96db901e0a`).
- ScholaOS uses PostgreSQL `UUID` primary keys with composite `(school_id, id)` tenant-isolated foreign keys.
- Every committed record stores `(school_id, source_system, entity_type, legacy_id) -> target_uuid` in `legacy_id_mappings`, making repeated imports idempotent and enabling safe rollback.

## 2. Entity Field Mappings

### A. Students (`entity_type: "students"`)
| Legacy Export Field(s) | ScholaOS Target (`students`) | Validation / Transformation |
| :--- | :--- | :--- |
| `_id`, `id`, `legacy_id` | `legacy_id_mappings.legacy_id` | Preserved as string; checked for cross-job idempotency |
| `admission_no`, `adm_no` | `students.admission_no` | Required, trimmed, uppercased; duplicate check against DB & batch |
| `full_name`, `name`, `student_name` | `students.full_name` | Required |
| `gender` | `students.gender` | Normalized (`male` / `female` / `other`) |
| `admission_date` | `students.admission_date` | ISO `YYYY-MM-DD` (defaults to current date if omitted) |
| `father_name`, `phone`, `city`, `state` | `students.*` | Optional trimmed strings |

### B. Staff & Teachers (`entity_type: "staff"`)
| Legacy Export Field(s) | ScholaOS Target (`staff`) | Validation / Transformation |
| :--- | :--- | :--- |
| `_id`, `id`, `legacy_id` | `legacy_id_mappings.legacy_id` | Preserved as string |
| `employee_code`, `emp_code` | `staff.employee_code` | Required; duplicate check against DB & batch |
| `full_name`, `name` | `staff.full_name` | Required |
| `designation` | `staff.designation` | Defaults to `Teacher` |
| `department` | `staff.department` | Defaults to `Academics` |
| `joining_date` | `staff.joining_date` | ISO `YYYY-MM-DD` |

### C. Classes (`entity_type: "classes"`)
| Legacy Export Field(s) | ScholaOS Target (`classes`) | Validation / Transformation |
| :--- | :--- | :--- |
| `_id`, `id`, `legacy_id` | `legacy_id_mappings.legacy_id` | Preserved as string |
| `name`, `class_name` | `classes.name` | Required |
| `numeric_order`, `order` | `classes.numeric_order` | Integer order (defaults to `1`) |

### D. Fee Payments (`entity_type: "fee_payments"`)
| Legacy Export Field(s) | ScholaOS Target (`payments` / Reconciliation) | Validation / Transformation |
| :--- | :--- | :--- |
| `_id`, `id`, `legacy_id` | `legacy_id_mappings.legacy_id` | Preserved as string |
| `admission_no` | Student lookup key | Required positive `amount` + `admission_no` |
| `amount` | `Decimal(14, 2)` | Validated > 0; summed into `reconciliation_json.total_amount` and `valid_amount` |
| `receipt_number` | Receipt reference | Preserved in `mapped_payload` |

## 3. Security & Rollback Guarantees
1. All migration tables (`migration_jobs`, `migration_staging_rows`, `legacy_id_mappings`) are scoped by `school_id` with PostgreSQL Row-Level Security (RLS).
2. Staging (`preview_ready`) **never** writes to production entity tables until an administrator explicitly calls `POST /migrations/jobs/{id}/commit`.
3. `POST /migrations/jobs/{id}/rollback` deletes only `target_uuid` records created by that job and resets `job.status = "rolled_back"`.
4. All `stage`, `commit`, and `rollback` actions emit immutable `audit_logs` entries.
