---
name: fastapi-db-endpoint
description: Checklist for adding or updating FastAPI endpoints and database columns in MANIT Gym Selection (dual SQLite and PostgreSQL).
---

# FastAPI & Dual-DB Endpoint Checklist

Use this checklist whenever adding, modifying, or removing a FastAPI route or database column in `sqlite.py`.

## 1. Schema & Safe Migration
- [ ] Update table creation SQL in `initialize_database()` for both **SQLite** and **PostgreSQL**.
- [ ] Add safe non-destructive migration logic:
  - SQLite: check `PRAGMA table_info(<table>)` before running `ALTER TABLE ... ADD COLUMN`.
  - PostgreSQL: use `ALTER TABLE <table> ADD COLUMN IF NOT EXISTS ...`.
- [ ] Use lowercase unquoted column names so SQLite (case-insensitive) and PostgreSQL (lowercase-folded) behave identically.
- [ ] On `students`, store **final scores only** (`round1_final_score`, `round2_final_score`, `total_final_score`). Do not require score columns on `POST /api/students`.

## 2. Pydantic Request Validation
- [ ] Define or update a Pydantic model with explicit field types and `min_length=1` (or `Optional[...]`) where appropriate.
- [ ] Strip whitespace where needed without rejecting valid student input.
- [ ] Keep `ph_no` flexible — **never** add a strict 10-digit regex (DASA/international students use varied phone formats).

## 3. Parameterized Dual-DB SQL
- [ ] Route every query through the dual-DB helpers using `?` placeholders (auto-converted to `%s` for PostgreSQL).
- [ ] Never interpolate user values directly into SQL strings.
- [ ] Use `COALESCE` for nullable numeric score fields so API responses return numbers cleanly (`0.0` default).
- [ ] On `ON CONFLICT(scholar_number) DO UPDATE`, avoid accidentally overwriting existing `chest_number` or final score columns during public re-registration.

## 4. Auth & HTTP Status Codes
- [ ] Protect every admin route with `Depends(require_admin)`.
- [ ] Return accurate status codes:
  - `200` / `201` on success
  - `400` / `422` on invalid input
  - `401` on missing, invalid, or expired Bearer token
  - `403` on non-approved admin account (`pending` / `disabled`)
  - `404` when target record does not exist
- [ ] Never return `password_hash` or raw `token_hash` values in API responses.

## 5. Connection Cleanup & Error Handling
- [ ] Always close DB connections in a `try ... finally` block.
- [ ] Call `conn.rollback()` on exceptions before closing when writing to PostgreSQL.
- [ ] Verify CORS remains configured from `ALLOWED_ORIGINS` env var.

## 6. Verification & Diff Check
- [ ] Confirm Python syntax/import check passes (`python3 -m py_compile sqlite.py`).
- [ ] Test against local SQLite fallback (do not wipe existing rows in `student_info.db`).
- [ ] Confirm `/docs` lists the updated endpoint schema cleanly.
- [ ] Review `git diff` to ensure `.env` and `student_info.db` are not modified/staged unintentionally.
