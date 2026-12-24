# ORQESTRA

*Orchestrate Your Work. Own Your Outcomes.*

A local dashboard for an Excel task tracker: recommends today's work, finds and filters tasks across all statuses, plans the week, tracks dependencies and shows reports.

Created by **Sushant Singh Pawar** - licensed under the [Apache License 2.0](../LICENSE) (see [NOTICE](../NOTICE)).

## Start
- Install Python 3.8+ (3.11+ recommended) and the dependencies first: `python -m pip install -r requirements.txt`
  (`python3` on macOS). macOS also needs tkinter, included with the python.org installer.
- Windows: double-click `Start_Today_Dashboard.bat`. A startup window checks Windows 10+, 2 GB free disk space,
  a spreadsheet app, Python and its packages, then starts ORQESTRA and opens the browser. Use **Stop server** to stop it.
- macOS: double-click `Start_Today_Dashboard.command` (or run `./start_today_dashboard.sh`); Linux: run
  `./start_today_dashboard.sh`. The same checklist appears in the terminal with instructions for missing requirements.
- Any OS: `python today_dashboard.py`

Works with any desktop spreadsheet app: Microsoft Excel, LibreOffice, Apache OpenOffice, Numbers, ONLYOFFICE, Gnumeric or
WPS Office (only Excel on Windows may stay open while ORQESTRA saves).

The dashboard opens at http://127.0.0.1:8765. Choose your language (15 available) from the selector at the top.

## Themes
Use **Theme** beside **Language** to switch instantly between **Current (Classic)** (the unchanged default),
**Dark Theme**, **Retro Games** (Contra-inspired jungle-action colors, pixel borders and arcade controls),
**Minecraft** (beveled inventory panels and item-style buttons with original grass-block, gem, chest and tool icons),
**Beach Look** (ocean and sand), **Feel Theme** (calming pastels), and **3D Gaming** (Neon Horizon / Iron Citadel-inspired
neon accents, metallic panels and raised controls).
The selection applies to the dashboard, dialogs and reports without reloading or changing your tasks.
It is remembered in this browser for this dashboard address, independently of your language.
Choose **Current (Classic)** to restore the original appearance. If browser storage is blocked, a message explains
that the theme can still be changed but may not be remembered. Work Focus has been removed; an old saved selection
falls back to Classic with a notice to select another theme. Game-inspired themes use original CSS and inline vector
art, with no game assets, extra fonts or images to download. Button motion respects the browser's reduced-motion setting.

New here? Watch the [tutorial video](docs/tutorial/README.md) (narrated, with captions) or click through the
[interactive tutorial slides](docs/tutorial/ORQESTRA_Tutorial.pptx).
To re-record it after changing the app, run `python scripts/make_tutorial.py` (Windows; needs `requirements-dev.txt`).
`python scripts/make_tutorial.py --screens <folder>` captures caption-free screenshots of every highlighted step for the slides.

## Test
`powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity` (quick) or `-Suite full` (full regression) - see [TESTING.md](docs/development/TESTING.md).

## Windows and macOS releases
These are **source distribution ZIPs**, not standalone executables or signed macOS apps. Python and packages are
installed separately as described above. The macOS ZIP works with Intel or Apple Silicon Python; it preserves
executable permissions and Unix line endings for the Finder/Terminal launchers.

Build from a git checkout (Python standard library only):
```powershell
python scripts/build_release.py --platform windows --version 6.2
python scripts/build_release.py --platform macos --version 6.2
# Existing Windows entry point also works:
powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1 -Version 6.2
```
On macOS use `python3`. Omit `--version` for a unique UTC timestamp. Each build creates
`dist/ORQESTRA_<version>_<windows|macos>.zip` and a matching `.zip.sha256` checksum. An existing version is never
overwritten. Extract the ZIP, install requirements inside `ORQESTRA`, then launch the platform's startup file.
`VERSION.txt` and `release.json` record the version, platform, commit and whether the source had uncommitted changes.
Only application files, the sample workbook, user guides, and license notices are packaged; local settings,
personal trackers, Python installations, downloaded runtimes, tests and tutorials are excluded.

### GitHub Actions publishing
The [ORQESTRA release workflow](../.github/workflows/orqestra-release.yml) runs on changes to this application on
`main`, or manually via **Actions > ORQESTRA Windows and macOS releases > Run workflow**.
Windows and macOS runners test the extracted application before building. Both builds share version
`6.<GitHub run ID>.<run attempt>`, so every new run and full rerun has a new version.

One-time setup (or key rotation):
1. Generate a dedicated SSH key pair without a passphrase. Add the public key to
   **sushantpawar84/builds_tutorials > Settings > Deploy keys** with **Allow write access** enabled.
2. Store its private key as **`ORQESTRA_BUILDS_SSH_KEY`** in
   **sushantpawar84/automation_tools > Settings > Secrets and variables > Actions**.
   This key only grants access to the destination repository; no personal login token is stored in the workflow.
   Ensure destination branch-protection rules permit its push to `main`. Revoke the old deploy key after rotation.
3. Commit/push the workflow and application changes to the source repository's `main` branch.

After both builds pass, the workflow verifies checksums and versions and commits **only the two ZIPs and their
checksums** to [Work_Dashboard_ORQESTRA/builds](https://github.com/sushantpawar84/builds_tutorials/tree/main/Work_Dashboard_ORQESTRA/builds).
Previous versions and unrelated destination files are preserved. Files stay below GitHub's 100 MiB limit.
Missing credentials fail publishing explicitly; the built archives remain downloadable as workflow artifacts for 30 days.
For retries, choose **Re-run all jobs**: publishing rejects mixed-version artifacts from partial/failed-job-only retries.
Non-main manual runs build artifacts but do not publish. Local builds do not push anything automatically.

## Folders
| Folder | Contents |
|---|---|
| `dashboard/` | Python backend, one module per feature |
| `static/` | Web page (`index.html`, `css/`, `js/`, `locales/` translations) |
| `tests/e2e/` | Automated UI tests |
| `scripts/` | Prerequisite check, desktop-shortcut, E2E runner and tutorial-video scripts |
| `assets/` | App icons |
| `docs/` | [Documentation](docs/README.md): user guide, architecture, release notes |
