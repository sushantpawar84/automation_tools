# Windows and macOS native releases

ACMS uses PyInstaller to package the Python runtime and application into a native executable.
Recipients do **not** need Python, pip, the source project, or a development environment.
Builds must run on the target operating system and CPU architecture: Windows cannot compile a Mac binary.

| Package | Recipient | Start |
|---|---|---|
| `ACMS_<version>_windows.zip` | Windows x64 (GitHub runner build) | Extract, double-click `ACMS.exe` |
| `ACMS_<version>_macos_arm64.zip` | Apple Silicon (M-series), macOS 15+ | Extract, copy `ACMS.app` to Applications, open it |
| `ACMS_<version>_macos_x86_64.zip` | Intel Mac, macOS 15+ | Extract, copy `ACMS.app` to Applications, open it |

These are separate native Mac packages, not a universal binary or an EXE renamed for macOS.
Earlier macOS versions are not certified. Check **Apple menu > About This Mac** for chip and OS version.
The application opens in the default browser at `http://127.0.0.1:8765`.

## Build all three on GitHub without owning a Mac

1. Upload the source using the repository layout: `Advocate_management_System/`, the root `LICENSE` and
   `NOTICE`, and [`.github/workflows/acms-release.yml`](../../../.github/workflows/acms-release.yml).
   The workflow must be under the **repository root's** `.github/workflows`, not inside the application folder.
   Do not upload personal workbooks, linked documents, settings, PINs, local Python installations or session data.
   Review tracked files: `.gitignore` does not remove files already tracked by Git.
   Use a private repository if the project source must remain private.
2. Ensure GitHub Actions is enabled and the workflow is on the default branch. Open **Actions > ACMS native
   releases > Run workflow** and select that branch. No local Mac is needed.
3. The version job reserves a new `major.minor.patch` with a lightweight `acms-v<version>` tag.
   The workflow needs permission to create that tag; repository tag rules must allow it.
   It does not publish a release or commit changes to the branch. A failed build retains its reserved version.
4. Three jobs build on **windows-2022**, **macos-15** (Apple Silicon) and **macos-15-intel**.
   Each checks the actual interpreter architecture and runs the same extracted-package smoke tests.
   Native Mac builds also compile the AppleScript picker and verify Mach-O architecture, executable permissions
   and the app's ad-hoc code signature before and after archive extraction.
5. Wait for the jobs to succeed. Download the matching **Artifacts** at the bottom of the run.
   The downloaded GitHub artifact wrapper contains the product ZIP and its SHA-256 checksum file.
   Send only those files to your friend, not the repository or GitHub's **Source code** download.
   Artifacts expire after 30 days; save verified packages separately.
6. For a new release, use **Run workflow** again (or re-run **all** jobs, including version reservation).
   To retry only a failed platform job in the same release, GitHub may reuse that release's version.

All three platform packages from one run share one release version. Version reservation scans both the source
version and `acms-v*` tags, so future runs increment even when the branch's version file has not changed.
Workflow concurrency serializes release runs. Builds use your GitHub Actions allowance; private-repository
Mac runner usage may incur charges. Source upload and workflow execution are performed by the repository owner.

## Build locally on the target OS

From `Advocate_management_System`, install build dependencies in a clean Python 3.13 environment:

```text
python -m pip install -r requirements-build.txt
python -m scripts.build_release
```

On macOS use `python3` if that is the interpreter command, and install Apple's Command Line Tools
(`xcode-select --install`) for signing/architecture utilities. Use native arm64 Python for Apple Silicon
and native x86_64 Python for Intel. A Python installation must include its runtime license.

The Windows entry point is retained:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1
```

Each local invocation reserves the next patch version from `app_version.txt` and existing Windows/Mac archives.
For a deliberate major/minor advance, use `python -m scripts.build_release --version 6.4.0`; the value must be
strictly newer. The version appears in the UI, Windows executable properties, Mac app metadata and ZIP filename.
A build lock prevents concurrent local builds; if a build crashes, confirm that it has stopped before removing
`build-release.lock`. Failed attempts retain their version number. Only verified packages are copied into `dist`.

## What ships and what is verified

Windows ZIPs contain only `ACMS.exe`, `LICENSE`, `NOTICE`, and `THIRD_PARTY_LICENSES.txt`.
Mac ZIPs contain `ACMS.app` (native executable, Info.plist, icon and signature) and the same three notices.
No loose Python/JavaScript source, workbook, configuration, local state, internal mirrors or tests are shipped.
Web assets are embedded in the executable and unpacked into PyInstaller's temporary resource directory at launch.
The Mac app uses one-file packaging to avoid distributing loose web sources; this is supported by the pinned
PyInstaller 6 range, although PyInstaller discourages one-file app bundles. Reassess packaging before upgrading to 7.

The common builder checks an exact archive whitelist and archive integrity, extracts the actual shipping ZIP,
then launches its executable with development Python removed from `PATH` and an isolated user-data directory.
It verifies fresh workbook setup, version, HTML/logo resources, workbook creation, client/document CRUD,
text/PDF extraction, and Excel persistence after stopping the server. Windows additionally checks native OCR.
Temporary builds and synthetic smoke data are cleaned up. A checksum accompanies each completed ZIP.
This automated check does not replace interactive Finder/Gatekeeper/file-dialog testing on a recipient Mac.

## First open and testing on your friend's Mac

The Mac packages are **ad-hoc signed, not Apple Developer ID signed or notarized**.
Ad-hoc signing verifies bundle integrity but does not establish a trusted developer identity.
A downloaded app may initially be blocked by Gatekeeper. For a package you trust and whose checksum matches,
use **System Settings > Privacy & Security > Open Anyway**, then confirm the prompt.
Do not disable Gatekeeper globally. Managed Macs may prohibit this approval; those require a Developer ID
signed and notarized release. Seamless trusted distribution requires your Apple Developer credentials and a
separate signing/notarization setup; this workflow does not claim to provide that.

Copy the app out of Downloads into Applications before opening it. Allow access to the selected Documents/Desktop
folder when macOS asks. After starting, verify:

- The browser opens and **Create new Excel / Select Excel file** appears for a new profile.
- Both workbook dialogs open; creating an Excel file in a chosen folder returns to the dashboard.
- Add a client and case, quit/reopen, then confirm the same records remain.
- In Documents, Browse selects a real file; cancel leaves the form unchanged.
- Move/rename that file, choose Locate document, save the replacement, then preview/download it.
- Close the workbook in Excel/Numbers while ACMS writes to it. Live desktop Excel integration is Windows-only.

Closing the browser tab does not stop the local server. On Windows close its console or press Ctrl+C;
on Mac quit the ACMS process in Activity Monitor before replacing the app or resetting preferences.
If ACMS is already running, opening it again reopens the existing dashboard.

Mac PDF text extraction is bundled. Image OCR requires optional Tesseract (`brew install tesseract`).
Scanned-PDF OCR additionally requires Poppler (`brew install poppler`) and `pdftoppm` on the application's
PATH; Finder's environment may differ from Terminal. These tools are not required to start ACMS.
Windows 10/11 uses its built-in OCR engine.

## Fresh start and data preservation

The release never contains a workbook, settings or session state. New profiles show workbook setup on the landing
page; users choose the Excel save folder. Missing workbooks return to the same setup screen.
Frozen Windows uses native Windows dialogs; macOS uses the built-in `/usr/bin/osascript`, not an external Python.

Writable settings and state are separate from the application:

- Windows: `%LOCALAPPDATA%\ACMS`
- macOS: `~/Library/Application Support/ACMS`
- Override on either platform: `TODAY_DASHBOARD_DATA_DIR`

Updating an installation preserves these folders. To reset preferences only, close ACMS and remove
`dashboard_config.json` and `today_state.json` from its data folder. Source checkouts use the application root
unless overridden. Clear this local site's browser storage to reset browser-side preferences.
Do not delete workbooks, linked documents, generated documents or portal exports. Staff and PIN records
remain in their workbook. Selecting that workbook again restores its records.

## Packaging is not source-code protection

PyInstaller bundles Python bytecode and the interpreter; it does not compile Python into native machine
code or provide cryptographic protection. A determined recipient can extract or decompile bytecode, inspect
embedded browser assets, or reverse engineer behavior. Never include secrets or private data in a release.
Review bundled dependency licenses before redistributing.

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
