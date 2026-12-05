# Today Work Dashboard

A local dashboard for an Excel task tracker: recommends today's work, plans the week, tracks dependencies and shows reports.

Created by **Sushant Singh Pawar** - licensed under the [Apache License 2.0](../LICENSE) (see [NOTICE](../NOTICE)).

## Start
- Windows: double-click `Start_Today_Dashboard.bat`
- Linux / macOS: `./start_today_dashboard.sh`
- Any OS: `python today_dashboard.py`

The dashboard opens at http://127.0.0.1:8765. Choose your language (15 available) from the selector at the top.

New here? Watch the [tutorial video](docs/tutorial/README.md) (narrated, about 7.5 minutes).
To re-record it after changing the app, run `python scripts/make_tutorial.py` (Windows; needs `requirements-dev.txt`).

## Test
`powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity` (quick) or `-Suite full` (full regression) - see [TESTING.md](docs/development/TESTING.md).

## Folders
| Folder | Contents |
|---|---|
| `dashboard/` | Python backend, one module per feature |
| `static/` | Web page (`index.html`, `css/`, `js/`, `locales/` translations) |
| `tests/e2e/` | Automated UI tests |
| `scripts/` | Prerequisite check, desktop-shortcut, E2E runner and tutorial-video scripts |
| `assets/` | App icons |
| `docs/` | [Documentation](docs/README.md): user guide, architecture, release notes |
