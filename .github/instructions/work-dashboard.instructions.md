---
applyTo: "Work_Dashboard_V6/**"
---
# Today Work Dashboard - rules for Copilot

## E2E testing after every change (mandatory)
The app has an automated UI test suite in `Work_Dashboard_V6/tests/e2e` (pytest + Playwright, installed Chrome).

- **After making any change** to `Work_Dashboard_V6` (code, page, styles, translations, scripts), **ask the user which E2E suite to run before finishing**, using the ask-user tool with these choices:
  - **Full E2E regression** - every test of every page and feature (recommended for new features, refactoring, backend or Excel changes):
    `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full`
  - **Sanity E2E** - quick check that each feature still works (fine for small, local fixes):
    `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity`
  - Skip (only if the user explicitly chooses it).
- **When a new feature is added**, also add E2E tests for it in `tests/e2e/` (mark the core happy path with `@pytest.mark.sanity`) and recommend the **Full** regression, so nothing that already worked is broken by the addition.
- When a change alters behaviour that an existing test checks, update that test in the same change.
- Run the chosen suite from `Work_Dashboard_V6`, report the pass/fail summary, and fix failures before calling the work done.
- The suite is isolated: its own temporary workbook, settings, port and fixed date. It never touches the user's tracker or desktop Excel, so it is always safe to run.

## Conventions
- Backend code lives in the `dashboard/` package (one module per feature); all workbook reads/writes go through `dashboard.excel.use_book` (it rolls back failed writes). `today_dashboard.py` is only the entry point.
- Frontend lives in `static/` (`index.html`, `css/`, `js/`); scripts are classic scripts loaded in order, `app.js` last.
- Every user-visible text must be translatable: add the key to `static/locales/en.json` **and all 14 other locale files** (same keys, same `{placeholders}`), use `t('key')` / `tf('Field')` in JS, `data-i18n` in HTML and `tr('server.key')` in Python. `tests/e2e/test_i18n.py` fails if a key is missing.
- Errors must be shown inside the open dialog (`show()` / `formErr()`), never behind it; forms use `novalidate`.
- Escape every value inserted into HTML with `esc()` / `q()`.
- See `Work_Dashboard_V6/docs/development/ARCHITECTURE.md` and `TESTING.md`.
