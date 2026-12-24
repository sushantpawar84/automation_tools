# Testing

The dashboard has an automated end-to-end (E2E) test suite in `tests/e2e/`. It drives the real page in Chrome with
[Playwright](https://playwright.dev/python/) and checks both what is shown and what is written to the Excel file.

## Two suites

| Suite | What it runs | When |
|---|---|---|
| **Sanity E2E** | Tests marked `@pytest.mark.sanity` - the core path of every page and feature (~2 min) | Small, local fixes |
| **Full E2E regression** | Every test, including edge cases, failed-save rollback and every language (~10 min) | New features, refactoring, backend/Excel changes, before a release |

```powershell
# from Work_Dashboard_V6
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full -Headed            # watch it
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full -Extra '-k planner' # only matching tests
```
Linux/macOS: `./scripts/run_e2e.sh sanity|full [pytest args]`. Or call pytest directly:
`python -m pytest tests -m sanity` / `python -m pytest tests`.

The runner installs `requirements-dev.txt` (pytest, playwright) when missing and writes a JUnit report to
`test-results/e2e-<suite>.xml`. The browser is the installed Chrome (`-Browser msedge` for Edge; `-Browser chromium`
needs `python -m playwright install chromium` first).

**Rule:** after every change Copilot asks whether to run the Full or the Sanity suite (see
`.github/instructions/work-dashboard.instructions.md`). Every new feature gets new tests and a Full run.

## Isolation - the suite never touches your data
`tests/e2e/conftest.py` starts its own server and sets these switches (all off in normal use):

| Variable | Effect |
|---|---|
| `TODAY_DASHBOARD_DATA_DIR` | settings and Today list in a temporary folder |
| `TODAY_DASHBOARD_PORT` | a free port, so a running dashboard is not affected |
| `TODAY_DASHBOARD_NO_BROWSER=1` | the server does not open a browser tab |
| `TODAY_DASHBOARD_NO_EXCEL=1` | desktop Excel (COM) is never used - only the generated test workbook |
| `TODAY_DASHBOARD_TODAY` | fixed "today" (Wednesday 2026-12-09) so recommendations, planning and reports are predictable |
| `TODAY_DASHBOARD_PICK_FILE` / `_SAVE_PATH` | automatic answers for the Select Excel file / Create new Excel dialogs |

Before **every** test the workbook (`data_factory.TASKS`: 8 open + 3 closed tasks with known owners, priorities and
due dates), the settings and the Today list (T-001, T-002, T-003) are reset, so tests are independent.
Set `E2E_KEEP=1` to keep the temporary folder (with `server.log`) for debugging.

## Coverage

| File | Covers |
|---|---|
| `test_app_shell.py` | page load, branded header and footer, control placement, counts, Refresh, missing workbook hint, HTML escaping, server exposes only `static/`, old URL redirect |
| `test_themes.py` | all seven themes, Classic restoration, persistence, dashboard/dialog styling and text contrast, gaming materials and item controls, reduced motion, unsaved form preservation, language independence, keyboard/mobile access, removed/invalid preferences and unavailable storage |
| `test_task_finder.py` | all-status task search, combined filters and the Today-only view |
| `test_launcher.py` | Windows startup checks, isolated installation from `runtime\` into the unpacked app folder, unmanaged-folder protection, external Python fallback after failure, and Windows file dialogs without Tk; macOS / Linux launcher checks, install location, refused start, start and Stop server |
| `test_today.py` | task cards, Completed, Change Status (+comment, closing statuses), Spill to tomorrow, Remove, drag-to-reorder, failed save leaves Excel unchanged, save refused while LibreOffice / OpenOffice has the workbook open |
| `test_add_existing.py` | list contents, single add, multi-select add, search, Select all, Clear, error inside the dialog |
| `test_create_task.py` | saving a task, required fields / Start > Due / past due date shown **inside the popup**, date-picker limits, dependencies, server-side list check, ID sequence, failed create adds no row, length limit |
| `test_edit_task.py` | prefill + save, no-change save, Start > Due in popup, mandatory field, circular dependency, removing a dependency, failed edit keeps old values |
| `test_dependencies.py` | picker select/unselect, checkbox, search, Done / Esc / outside click, badges, self excluded, existing dependencies |
| `test_planner.py` | 7-day strip, planning a day, picker filter, removing, editing and creating tasks from the planner, unsaved-changes prompt, failed save in dialog |
| `test_completed.py` | closed task list and newly completed tasks |
| `test_comments.py` | viewing and completing tasks with comments; black comment-status text only in Classic, preserving other themes and task-card status colors |
| `test_reports.py` | status/priority data incl. closed tasks, due-date tiles, owner workload, owner popup (columns, order, overdue, closed), Unassigned |
| `test_workbook_setup.py` | Column settings (detection, validation in dialog, header row, save), Select Excel file, Create new Excel (column order, move, reset), reminders |
| `test_i18n.py` | all 15 catalogs consistent, every key used in code exists, language switch + persistence, translated validation and server messages, unsafe language codes, **every screen in every language** shows no untranslated key |

## Adding tests for a new feature
1. Add a `test_<feature>.py` (or extend the matching file) using the `app` fixture (`app.page`, `app.card(id)`,
   `app.excel()`, `app.lock_workbook()`, `app.api(...)`).
2. Mark the main happy path `@pytest.mark.sanity`; edge cases stay unmarked (Full only).
3. Add stable hooks (`id`, `data-*`) to new markup rather than relying on text, so tests work in every language.
4. Run the **Full** suite.

## Release packages
`python -m pytest tests/test_release_package.py -q` builds both ZIP formats in temporary folders and checks the
allowlist, checksums, version metadata, overwrite/path safety, and macOS executable permissions/line endings.
It also extracts each archive and starts its real server on an isolated port/data folder, checking the page,
theme CSS and sample-task API. The smoke path is tagged `sanity`; these tests also run in the Full suite.
GitHub Actions runs this file on both native Windows and macOS runners before uploading release files.
