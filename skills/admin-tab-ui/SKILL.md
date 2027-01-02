---
name: admin-tab-ui
description: Checklist for building any of the 5 MANIT Gym Selection admin tabs with vanilla HTML/CSS/JS, dark slate + amber theme, and Bearer auth.
---

# Admin Tab UI Checklist

Use this checklist whenever building or updating any of the 5 admin tabs: `Registrations`, `Round 1`, `Round 2`, `Final Results`, or `Settings`.

## 1. Architecture & Scope
- [ ] Use vanilla HTML, CSS, and JS only — no React, no build tools, no external framework dependencies.
- [ ] Keep **exactly 5 navigation tabs** in `.topbar`:
  1. `Registrations` (`registrations.html`)
  2. `Round 1` (`round1.html`)
  3. `Round 2` (`round2.html`)
  4. `Final Results` (`final_results.html`)
  5. `Settings` (`settings.html`)
- [ ] Do **not** add `Dashboard` or `R1 Leaderboard` tabs.
- [ ] Place Administrator Access management inside `Settings`.

## 2. Visual Theme
- [ ] Reuse `registrations.css` for the shared dark slate control-room palette:
  - Background `#0b1220`, surface `#111c2e`, raised surface `#172438`, borders `#26364d`
  - Amber/orange accents `#f59e0b` and `#fbbf24`
  - Danger color `#f87171`, muted text `#94a3b8`
- [ ] Mark only the current tab with `class="tab active"` and `aria-current="page"`.
- [ ] Maintain responsive behavior across desktop, tablet (`<= 900px`), and mobile (`<= 560px`).

## 3. Script Wiring & Auth
- [ ] Load `<script src="config.js"></script>` **before** page scripts.
- [ ] Load `<script src="adminSession.js"></script>` and call `window.AdminSession.requireToken()` on page load.
- [ ] Make all API calls against `${window.API_BASE_URL}` with `Authorization: Bearer ${token}`.
- [ ] Handle HTTP `401` on every authenticated fetch by calling `window.AdminSession.handleUnauthorized()` (clears `sessionStorage` and redirects to `admin_login.html`).
- [ ] Wire the topbar **Sign out** button to `POST /api/auth/logout`, clear `sessionStorage`, and redirect to `admin_login.html`.

## 4. Safety, UX & Print
- [ ] Render user-supplied data with `textContent` / DOM builders (avoid `innerHTML` with dynamic data).
- [ ] Show inline status/error messages with `role="status"` or `role="alert"` instead of silent failures.
- [ ] Disable submit/action buttons while requests are in flight.
- [ ] Include `@media print` CSS hiding `.topbar`, toolbars/controls, action columns, dialogs, and transient error banners, with readable black-on-white table styles.

## 5. Verification
- [ ] Verify every `<script src="...">`, `<link href="...">`, and nav `<a href="...">` path exists at repo root.
- [ ] Verify login redirect, sign-out flow, and `401` redirect behavior.
- [ ] Check print preview layout for tables.
