# Architecture

ACMS (Advocate Client Management System) is a small local web app: a Python server (standard library + openpyxl, optional pywin32 / pypdf)
reads and writes an Excel task tracker and serves a single-page dashboard to the browser on `http://127.0.0.1:8765`.

## Folder layout

```
Advocate_management_System/
├── today_dashboard.py          Master entry point - starts dashboard.server.main()
├── Start_ACMS.bat   Windows launcher: opens the startup checklist window (scripts/start_acms.ps1)
├── start_acms.sh    Linux / macOS launcher: startup checklist in the terminal (Start_ACMS.command opens it from Finder)
├── requirements.txt          requirements-dev.txt adds the E2E test packages
├── pytest.ini
├── My_Task_Tracker_sample.xlsx Default workbook until the user selects one
├── dashboard/                  Python backend (one module per responsibility)
├── static/                     Web page served to the browser (the only folder the server exposes)
│   ├── index.html
│   ├── css/
│   ├── img/                    acms-logo.svg (header logo and browser icon)
│   ├── js/
│   └── locales/                One <language>.json catalog per language (used by page AND server)
├── assets/                     App icons used by the desktop shortcuts
├── scripts/                    start_acms.ps1 (Windows startup window), build_release.ps1 (Windows release ZIP), check_prerequisites.py, desktop-shortcut scripts, run_e2e.ps1/.sh
├── runtime/                    Windows release package only (not in git): Python embeddable + wheels installed on first start
├── dist/                       build_release.ps1 output: ACMS_<version>_windows.zip (not in git)
├── tests/e2e/                  Automated UI tests (Sanity + Full regression), see TESTING.md
├── docs/                       user-guide/, development/, release-notes/
├── dashboard_config.json       Runtime: selected workbook/sheet/columns (created automatically, not in git)
└── today_state.json            Runtime: today's list and week plan (created automatically, not in git)
```

## Backend - `dashboard/` package

| Module | Responsibility |
|---|---|
| `server.py` | HTTP server: serves `static/`, JSON API (`/api/config`, `/api/tasks`, `POST /api/action`), turns exceptions into user-facing messages (`error_reply`) |
| `config.py` | Paths (`APP_DIR`, `STATIC_DIR`, `CONFIG`, `STATE`), port, constants, test switches, settings file helpers, `config_info()` |
| `i18n.py` | Server-side translations: language per request (`X-Dashboard-Lang` header), `tr('server.key', **params)`, `field(name)` |
| `state.py` | Today list / week plan in `today_state.json`, working-day helpers |
| `utils.py` | Shared helpers: `blank`, `dt` (date parsing), `cell`, `id_str`, `fmt_day` |
| `file_dialogs.py` | Native open/save dialogs (separate process, Tk is not thread-safe) |
| `excel/access.py` | `use_book(fn, write=...)` - the single way to touch the workbook; prefers the live Excel copy, falls back to the file; refuses to save while another spreadsheet app's lock file shows the workbook is open there |
| `excel/com_backend.py` | Live Excel via COM: reads/writes the open workbook, retries while Excel is busy, records every change and rolls it back on failure |
| `excel/xlsx_backend.py` | The `.xlsx` file via openpyxl; saved only when the whole operation succeeds |
| `excel/errors.py` | `WorkbookLocked` and shared user-facing messages |
| `layout.py` | Header-row detection, column mapping (`FIELD_SYNONYMS`), dropdown lists, adding missing columns |
| `workbook_setup.py` | Inspecting a workbook and saving the selected sheet/columns |
| `workbook_template.py` | "Create new Excel" template (task table + Master Lists with dropdowns) |
| `tasks.py` | Reading tasks, recommending today's list, planning days, status updates, completed tasks |
| `task_editor.py` | Create task / Edit task - validated first, then written all-or-nothing |
| `validation.py` | Form rules (dates, Start Date <= Due Date, lengths, list values) |
| `dependencies.py` | Dependency list normalisation, existence check, circular-dependency detection |
| `task_ids.py` | New Task IDs following the sheet's pattern, never duplicated |

Dependency direction: `server` -> feature modules (`tasks`, `task_editor`, `workbook_*`) -> `layout`, `excel`, `state`
-> `config`, `utils`. Lower layers never import higher ones.

## ACMS modules - `dashboard/acms/`

| Module | Responsibility |
|---|---|
| `schema.py` | One `Entity` per worksheet (Clients, Cases, Hearings, Documents, Calendar, Invoices, Payments, Expenses, Communications, Case Timeline, Staff, Templates): columns, field types, required fields; dropdown lists (`ACMS Lists` sheet) with defaults; roles and permissions; default settings |
| `store.py` | Generic storage: `transaction(fn,user)` runs everything in ONE `use_book(write=True)` (all-or-nothing, rolled back on error); sheets/columns are created on first write; `validate` (types, lists, references), `insert` / `update` with field-level `Audit Log` rows; settings in `dashboard_config.json` key `acms` |
| `services.py` | Module rules: defaults, case timeline entries, next-hearing sync, invoice numbering + GST + status from payments, overpayment check, approval workflow; `record_outcome` (post-hearing workflow), `create_tasks`, `load_db` (all data + derived values, filtered per user) |
| `security.py` | PIN hashing (PBKDF2), in-memory sessions (HttpOnly SameSite=Strict cookie), role permissions, restricted cases, document access levels, `filter_db` |
| `insights.py` | Dashboard / Daily Advocate Briefing, calendar feed, reminders (configurable offsets), reports, iCalendar export |
| `documents.py` | Linked files, text extraction (.txt/.docx/.pdf via pypdf), OCR (Tesseract or Windows OCR, also for scanned PDFs), text cache in `acms_cache/text`, templates -> `.docx` in `ACMS_Generated\` |
| `ai.py` | Built-in AI assistant (local, rule based: extraction, summaries, search, compare, drafts - every result with source passage and confidence); optional approved OpenAI-compatible provider (API key from an environment variable) |
| `billing.py` / `portal.py` | Printable invoices and receipts; client portal preview and export (`ACMS_Portal\`) with shared information only |
| `api.py` | `/api/acms/*` GET routes (session, meta, data, alerts, file, invoice, receipt, calendar.ics, audit) and the `acms.*` POST actions |

`server.py` rejects API calls whose Host/Origin is not the local page and POSTs that are not `application/json`
(CSRF / DNS-rebinding protection). When any staff member has a PIN, every API call needs a signed-in session.

Frontend: `js/acms-core.js` (module switcher, schema-driven lists/forms/record dialogs, sign-in), `acms-views.js`
(dashboard, clients, cases, hearings, calendar), `acms-views2.js` (documents, fees, communications, portal, reports),
`acms-ai.js`, `acms-admin.js` (administration, notifications) and `css/acms.css`. The module (`#clients`, ...) is kept
in the URL hash and in `localStorage`. ACMS strings use `acms.*` / `server.acms.*` keys; field labels are `acms.f.<key>`.

### Write safety
All writes go through `use_book(..., write=True)`:
- **Workbook open in Excel** - every cell/column/table change is recorded by `ComSheet`; any exception rolls all of
  them back before the error is reported (`ComBook.rollback`). Busy Excel (cell in edit mode, dialog open, calculating)
  is retried for ~10 s.
- **Workbook closed** - openpyxl edits an in-memory copy; the file is replaced only after the operation succeeds.

`task_editor` validates everything (mandatory fields, list values, dates, dependencies, cycles) before the first write.

## Frontend - `static/`

Plain HTML/CSS/JS, no build step. Scripts are classic (non-module) scripts loaded in order at the end of
`index.html`, so top-level functions and `let`/`const` state are shared and inline `onclick` handlers keep working.

| File | Responsibility |
|---|---|
| `js/core.js` | Shared state (`data`, `cfg`), `$`, HTML escaping (`esc`, `q`), messages (`show()` writes into the top-most open dialog), API client (`post`, sends the language) |
| `js/i18n.js` | `t(key, params)`, `tf(field)`, `data-i18n*` attributes, language selector, loads `locales/<lang>.json` |
| `js/forms.js` | Form validation (required fields, invalid dates, Start Date <= Due Date) shown inside the dialog; forms are `novalidate` because browser bubbles render behind modal dialogs |
| `js/dependencies.js` | Dependency picker component |
| `js/data.js` | Loading tasks and workbook details |
| `js/today.js` | Today's cards, task actions, drag-to-reorder |
| `js/workbook.js` | Select Excel file, column settings, Create new Excel |
| `js/task-form.js` | Create task and Edit task dialogs |
| `js/add-existing.js` | Add existing task(s) dialog |
| `js/planner.js` | Week planner |
| `js/completed.js` | Completed / Closed / Cancelled tasks |
| `js/task-finder.js` | Search and combine filters across all workbook tasks or today's list |
| `js/reports.js` | Reports and owner workload (loads Chart.js) |
| `js/reminders.js` | Browser reminders |
| `js/app.js` | Start-up (must stay last) |

CSS is split the same way (`base`, `layout`, `today`, `dialogs`, `task-finder`, `add-existing`, `planner`, `dependencies`,
`reports`, `responsive`). Load order matters: `responsive.css` is last so its media queries win.
The task API keeps `allTasks` as the open-task collection used by existing workflows and also returns `tasks`, containing
all workbook tasks regardless of status, for the task finder.

## Multilingual support
15 languages: English, Hindi, Marathi, Gujarati, Bengali, Tamil, Telugu, Spanish, French, German, Italian, Dutch,
Korean, Japanese and Chinese (Simplified). `static/locales/<code>.json` holds every UI string (`header.*`, `card.*`, ...)
and every server message (`server.*`), with `{placeholders}`. The page sends its language in the `X-Dashboard-Lang`
header; the server only accepts codes that have a catalog (anything else falls back to English). Missing keys fall back
to English. Task data from Excel, the ACMS brand and tagline, and the copyright attribution are never translated.

## Adding a feature
1. Backend logic in a new or existing `dashboard/` module; expose it through an action in `server.py`.
2. UI in a new `static/js/<feature>.js` (+ `static/css/<feature>.css`), referenced from `index.html` before `app.js`.
3. Add every new text to all 15 `static/locales/*.json` files and use `t()` / `data-i18n` / `tr()`.
4. Escape every value inserted into HTML with `esc()` / `q()`; validate input on the server before writing to Excel.
5. Add E2E tests (see TESTING.md) and run the Full regression.

## Configuration
- `TODAY_DASHBOARD_DATA_DIR` (optional environment variable) - folder for `dashboard_config.json` and
  `today_state.json`; defaults to the app folder.
- Test-only switches (`_PORT`, `_NO_BROWSER`, `_NO_EXCEL`, `_TODAY`, `_PICK_FILE`, `_SAVE_PATH`, `_PICK_DOC`) are described in TESTING.md.

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
