# ORQESTRA

*Orchestrate Your Work. Own Your Outcomes.*

A local dashboard for an Excel task tracker: recommends today's work, finds and filters tasks across all statuses, plans the week, tracks dependencies and shows reports.

Created by **Sushant Singh Pawar** - licensed under the [Apache License 2.0](../LICENSE) (see [NOTICE](../NOTICE)).

## Start
- Windows: double-click `Start_Today_Dashboard.bat`. A startup window checks every requirement (Windows 10+, 2 GB free
  disk space, a spreadsheet app, ORQESTRA's own Python and its packages), offers a fix for anything missing, starts
  ORQESTRA, opens it in your browser and has a **Stop server** button. Its Python is installed in the app's `Python\`
  folder (changeable with **Python folder...**).
  The release package from `scripts\build_release.ps1` ships that Python and its packages in `runtime\`, so the first
  start installs it without downloads or admin rights; without `runtime\`, **Install Python (no admin)** downloads it.
  If installation fails, the launcher explains how to install Python using Company Portal (Intune) or python.org.
- macOS: double-click `Start_Today_Dashboard.command` (or run `./start_today_dashboard.sh`); Linux: run
  `./start_today_dashboard.sh`. The same checklist appears in the terminal, with letters for the fixes (Python without
  admin rights on both, in the app's `Python` folder; on Linux everything else is only checked).
- Any OS: `python today_dashboard.py`

Works with any desktop spreadsheet app: Microsoft Excel, LibreOffice, Apache OpenOffice, Numbers, ONLYOFFICE, Gnumeric or
WPS Office (only Excel on Windows may stay open while ORQESTRA saves).

The dashboard opens at http://127.0.0.1:8765. Choose your language (15 available) from the selector at the top.

New here? Watch the [tutorial video](docs/tutorial/README.md) (narrated, with captions) or click through the
[interactive tutorial slides](docs/tutorial/ORQESTRA_Tutorial.pptx).
To re-record it after changing the app, run `python scripts/make_tutorial.py` (Windows; needs `requirements-dev.txt`).
`python scripts/make_tutorial.py --screens <folder>` captures caption-free screenshots of every highlighted step for the slides.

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
