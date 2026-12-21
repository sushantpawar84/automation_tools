# ACMS

*Advocate Client Management System*

A local practice-management app for Indian advocates and small law firms: clients, cases, hearings, documents, calendar,
fees, communications, a client portal, reports and an AI legal assistant - all stored in **one Excel workbook**.
It runs on your PC (http://127.0.0.1:8765); nothing is sent to the internet unless you approve an AI provider.

Created by **Sushant Singh Pawar** - licensed under the [Apache License 2.0](../LICENSE) (see [NOTICE](../NOTICE)).

## Modules
Choose a module from the **Module** dropdown next to the language selector (top right).

| Module | What it does |
|---|---|
| Dashboard | KPIs (active cases, today's hearings, pending tasks, outstanding fees), quick actions and the **Daily Advocate Briefing** |
| Clients | Client profiles (individual / business / organisation, GST, ID verification, conflict check, referral) and **Client 360°** |
| Cases | Case/matter details, configurable categories and lifecycle stages, restricted access, agreed fee, **case timeline** and audit trail |
| Hearings | Today / upcoming / history, **cause list** (print), post-hearing workflow: outcome -> next hearing scheduled -> suggested tasks you confirm |
| Calendar | Month view of hearings, meetings, deadlines, tasks, fee due dates, follow-ups and document expiries; `.ics` export |
| Tasks & Activities | The task tracker (today's list, week planner, task finder, reports); tasks can be linked to a client and case |
| Documents | Linked files (path stored in Excel), versions, preview/download with access log, text extraction and **OCR**, templates -> editable Word documents |
| Fees & Payments | Invoices (numbering, GST), receipts, outstanding fees, expenses; printable invoice/receipt with amount in words |
| Communications | Calls, meetings, emails, instructions, document requests; advocate approval before anything is shared or sent |
| Client Portal | Preview of exactly what a client may see, exported as a package (`ACMS_Portal\`) to send securely |
| Reports | Case, finance and operations reports with filters and CSV export |
| AI Assistant | Extract dates/parties/case numbers/CNR/tasks, summaries, hearing-note structuring, version compare, document search, drafts - with sources, confidence and mandatory advocate review |
| Administration | Staff and PINs, roles & permissions, reminders & automation, firm/billing settings, dropdown lists, AI & OCR, audit logs |

Every module has its own worksheet (`Clients`, `Cases`, `Hearings`, `Documents`, `Calendar`, `Invoices`, `Payments`,
`Expenses`, `Communications`, `Case Timeline`, `Staff`, `Templates`, `Audit Log`, `ACMS Lists`); sheets and columns
are created automatically the first time they are needed.

## Start
- Windows: double-click `Start_ACMS.bat`. A startup window checks every requirement (Windows 10+, 2 GB free disk space,
  a spreadsheet app, Python 3.8+ and its packages), starts ACMS and opens it in your browser. When Python is missing,
  **Install Python** downloads the official installer from python.org, checks its signature and installs it for your
  user account only (no admin rights); then the packages are installed. **Install packages** fixes missing packages.
- macOS: double-click `Start_ACMS.command` (or run `./start_acms.sh`). When Python is missing, choose **P** to download
  the official python.org installer (signature checked) and install it (macOS asks for an administrator password);
  **K** installs the packages. Linux: run `./start_acms.sh` (P shows the package-manager command).
- Any OS: `python today_dashboard.py`

Optional: Tesseract OCR (`brew install tesseract` on macOS) - on Windows 10/11 the built-in OCR engine is used.

Works with any desktop spreadsheet app: Microsoft Excel, LibreOffice, Apache OpenOffice, Numbers, ONLYOFFICE, Gnumeric or
WPS Office (only Excel on Windows may stay open while ACMS saves). Choose your language (15 available) at the top.

The [detailed ACMS training](docs/tutorial/README.md) includes a narrated MP4, a PowerPoint deck with speaker notes
and synchronized subtitles. It covers every module using fictional demonstration data.

## First launch and missing files
- With no selected workbook, the landing page offers **Create new Excel** and **Select Excel file**.
  Choose **Create new Excel**, then **Choose location and create** to select a folder and filename
  (default `ACMS.xlsx`). The workbook is created at that location and the empty dashboard opens automatically.
- If the configured workbook moves or disappears, the same landing-page setup shows its old path.
  Locate the existing workbook or create a separate empty one; neither action deletes old workbooks.
- In **Documents**, enter a folder/path and choose **Browse** to pick a file from that location.
  The picker uses native dialogs in compiled Windows and macOS applications without installing Python.
- Opening a document checks its path. If it is missing, choose **Locate document**, select the moved/renamed
  file, and save. Its path and displayed filename change without creating a duplicate record or changing its
  ID, case/client links or version. Filename-derived titles follow the rename; custom titles remain unchanged.
  Preview/download recheck availability. A deleted file must first be restored from your own backup.

## Shipping the application
Distribute the **native release ZIP**, not this development folder. Windows recipients extract it and start
`ACMS.exe`; Mac recipients use the matching Apple Silicon or Intel ZIP, copy `ACMS.app` to Applications,
and open it. Python and development tools are not required on recipients' computers.
Mac packages target **macOS 15 or newer** and must be built on a Mac; a Windows EXE cannot run on macOS.
The [ACMS native releases workflow](../.github/workflows/acms-release.yml) builds and smoke-tests Windows,
Apple Silicon and Intel packages on GitHub's native runners after you upload the source.
See [Release builds](docs/development/RELEASE.md) for running that workflow, downloading the artifacts,
macOS first-open approval, included resources and platform limits.
Each build reserves a new version, shown in the header, executable properties and ZIP filename. By default
the patch number increments; a higher `major.minor.patch` may be supplied explicitly. New profiles start
empty, but upgrading never wipes an existing user's workbook or local settings.

The release omits the editable source project, tests, personal data and developer configuration. Bundling is not
encryption: executable bytecode and browser-delivered assets can still be inspected or reverse-engineered.

## Security
- Sign-in with a PIN per staff member (salted PBKDF2 hash in the Staff sheet) as soon as one PIN is set; role-based,
  case-level (Restricted Access) and document-level permissions are enforced on the server.
- The server listens only on 127.0.0.1 and rejects requests from other websites (Origin/Host checks).
- Every change, document view/download, sharing and portal export is written to the `Audit Log` sheet.
- Protect the workbook folder (disk encryption, backups) - the workbook holds confidential client data.

## Test
`powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity` (quick) or `-Suite full` (full regression) - see [TESTING.md](docs/development/TESTING.md).

## Folders
| Folder | Contents |
|---|---|
| `dashboard/` | Python backend; `dashboard/acms/` holds the ACMS modules |
| `static/` | Web page (`index.html`, `css/`, `js/`, `locales/` translations) |
| `tests/e2e/` | Automated UI tests |
| `scripts/` | Startup window, prerequisite check, desktop-shortcut, E2E runner and tutorial-video scripts |
| `assets/` | App icons |
| `docs/` | [Documentation](docs/README.md): user guide, architecture, release notes |

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
