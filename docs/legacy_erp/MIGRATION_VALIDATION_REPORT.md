# Legacy Gurukul 2.0 → ScholaOS Migration Validation Report

**Date:** 2026-12-11  
**Data Source Status:** No official CSV/XLSX/JSON/SQL exports from `cis.gurukulerp.in` were present in the workspace. Therefore, validation was executed against **clearly labelled synthetic test fixtures** in `backend/tests/test_migration_and_gurukul_features.py` (not real school data).

---

## 1. Synthetic Fixture Validation Results

### Fixture A — Student CSV Import with Duplicates & Invalid Rows (Synthetic)
- **Format:** `csv` (`4` rows total, 24-hex ObjectId `legacy_id`s: `6aa3acca190c9b96db901e01`..`04`)
- **Stage & Preview Summary (`GET /api/v1/migrations/jobs/{id}/preview`):**
  - `total`: `4`
  - `ready`: `2` (`ADM-901` Aarav Mehta, `ADM-902` Diya Verma)
  - `duplicate`: `1` (duplicate `ADM-901` caught before commit)
  - `invalid`: `1` (missing `admission_no` caught before commit)
- **Commit (`POST /api/v1/migrations/jobs/{id}/commit`):**
  - `status`: `completed`
  - `imported`: `2`
  - `LegacyIdMapping` rows created for both imported students.
- **Idempotency Retry (`POST /api/v1/migrations/jobs/{id}/commit` again):**
  - Safely rejected / skipped without creating duplicate student records.
- **Rollback (`POST /api/v1/migrations/jobs/{id}/rollback`):**
  - `status`: `rolled_back`
  - Imported student rows and mappings cleanly removed.

### Fixture B — Fee Payments JSON Reconciliation (Synthetic)
- **Format:** `json` (`2` payment records: `12500.50` UPI + `7500.00` Cash)
- **Reconciliation Summary (`reconciliation_json`):**
  - `total_amount`: `20000.50`
  - Exact `Decimal` precision preserved without floating-point drift.

## 2. Next Step for Real School Data
Once the school exports official `CSV`, `XLSX`, `JSON`, or `SQL INSERT` files from `cis.gurukulerp.in`:
1. Stage each entity in dependency order: `classes` → `staff` → `students` → `fee_payments`.
2. Inspect the preview counts (`ready`, `duplicate`, `invalid`, `missing_rel`) and `reconciliation` totals in **Settings → Legacy Data Migration Engine**.
3. Approve and commit only after verifying the reconciliation total matches the legacy Gurukul report.
