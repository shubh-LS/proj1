# MANIT Gym Selection — Agent Guide

## Stack & Architecture
- **Backend:** FastAPI in `sqlite.py` (single-module API server).
- **Database:** Dual-mode PostgreSQL (`DATABASE_URL`, e.g. Supabase) with automatic local SQLite fallback (`student_info.db`).
- **Frontend:** Vanilla HTML, CSS, and JavaScript. No React, no bundlers, no build step.
- **Hosting target:** Vercel (static frontend) + Render (FastAPI backend) + Supabase (PostgreSQL).

## Run Commands
- Install dependencies: `pip install -r requirements.txt`
- Local dev server: `uvicorn sqlite:app --reload`
- Interactive API docs: `http://127.0.0.1:8000/docs`
- Production start (Render): `uvicorn sqlite:app --host 0.0.0.0 --port $PORT`
- Health check: `GET /api/health`

## Key Files
- `sqlite.py` — DB initialization/migrations, auth/session helpers, REST endpoints.
- `config.js` — Single source of truth for `window.API_BASE_URL`.
- `admin_login.html`, `admin_login.css`, `adminLogin.js` — Admin login screen.
- `adminSession.js` — Shared Bearer token helper, `401` redirect, and sign-out handler.
- `registrations.html`, `registrations.css`, `registrations.js` — Registrations CRUD page + shared admin control-room styles.
- `admin_tabs.css` — Shared styles for Round 1, Round 2, Final Results, and Settings tabs.
- `round1.html`, `round1.js`, `round2.html`, `round2.js`, `final_results.html`, `final_results.js`, `settings.html`, `settings.js` — Scoring, ranked results/CSV export, settings, admin access, and batch reset pages.
- `student_register.html`, `studentRegistration.js`, `style.css` — Public student self-registration form.

## Database Schema
- `students`: `chest_number` (nullable text), `scholar_number` (PK/unique text), `name`, `branch`, `year`, `gender`, `ph_no`, `email`, `r1_rank`, `pushups`, `crunches`, `round1_final_score`, `round2_final_score`, `total_final_score`.
  - Round scores are derived from `r1_rank` and the pushup/crunch counts using current settings.
  - Chest numbers are assigned automatically from the settings range. Only admins may override one in Registrations, and only with an unused number; automatic range overflow uses `"000"`. Changing the range reassigns participants.
  - Keep `POST /api/students` working without requiring score columns or a supplied `chest_number`.
- `admins`: `id`, `email` (unique), `password_hash`, `role`, `status` (`approved` / `pending` / `disabled`), `created_at`.
  - On startup, if `admins` is empty and `INITIAL_ADMIN_EMAIL` + `INITIAL_ADMIN_PASSWORD` are set, seed one approved admin.
- `admin_sessions`: `token_hash` (PK, SHA-256 of opaque token), `admin_id`, `expires_at`.
- `settings`: `id` (PK, always `1`), `r1_tiers_json`, `r1_rest_points`, `pushup_points`, `crunch_points`, `max_selection_quota` (default `50`), `chest_start_number` (default `1`), `chest_end_number` (default `100`), `registration_open` (default `1`), `results_finalized` (default `0`), `updated_at`.

## UI & Scope Rules
- Theme: **dark slate control-room** (`#0b1220` bg, `#111c2e` surface, `#26364d` borders) with **amber/orange accents** (`#f59e0b` / `#fbbf24`).
- Navigation: **exactly 5 admin tabs** — `Registrations`, `Round 1`, `Round 2`, `Final Results`, `Settings`.
- Do **not** add `Dashboard` or `R1 Leaderboard` tabs.
- Administrator Access and New Batch / Reset live inside the `Settings` tab.
- Every admin table view must include `@media print` styles hiding navbar, controls, and action buttons.

## Guardrails
- Always use parameterized SQL through the DB helper (`?` placeholders converted to `%s` for PostgreSQL). Never interpolate user input into SQL.
- Never wipe existing data during migrations: check `PRAGMA table_info` for SQLite and use `ADD COLUMN IF NOT EXISTS` for PostgreSQL.
- Never commit `.env` or `student_info.db`. Keep `.env.example` updated with variable names only.
- Keep `ph_no` flexible — do **not** apply strict 10-digit regex validation (DASA/international students have varying formats).
- Protect all admin routes with `Depends(require_admin)`. Keep `POST /api/students` public for self-registration unless explicitly asked to lock it.
- Hash passwords with `scrypt` and verify with `hmac.compare_digest`. Store only SHA-256 hashes of session tokens.
- Frontend requests must always use `window.API_BASE_URL` from `config.js` (never hardcode `localhost` or `127.0.0.1` in page JS).
- Handle `401` responses in admin pages by clearing `sessionStorage` and redirecting to `admin_login.html`.
- Use `textContent` / DOM creation when rendering user-supplied fields to prevent XSS.

## Project Skills
- `skills/fastapi-db-endpoint/SKILL.md` — Checklist for adding or updating FastAPI routes and DB columns.
- `skills/admin-tab-ui/SKILL.md` — Checklist for building any of the 5 admin tabs.
