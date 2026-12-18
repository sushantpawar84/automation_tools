# Windows compiled release

ACMS Windows releases are built as a single self-contained PyInstaller executable. The ZIP contains only
`ACMS.exe`, the repository `LICENSE` and `NOTICE`, and `THIRD_PARTY_LICENSES.txt`; it does not ship the
Python project, source files, workbook, settings, state, or internal mirrors. Third-party notices are collected
from the build environment for the bundled Python runtime, PyInstaller bootloader, and runtime dependencies.
Static web assets are embedded in the executable and unpacked into PyInstaller's
temporary resource directory at launch. Settings, state, and caches are written to `%LOCALAPPDATA%\ACMS`
(or the directory selected with `TODAY_DASHBOARD_DATA_DIR`), never into that temporary bundle.

## Build and verify on Windows

Use a Windows Python environment whose architecture matches the intended release. From the ACMS directory:

```powershell
python -m pip install -r requirements-build.txt
powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1
```

The script reserves the next patch version from `app_version.txt` and existing versioned archives, for example
`6.3.0` -> `6.3.1`. To deliberately advance the minor/major version, pass a **strictly newer** version:
`-Version 6.4.0`. Versions cannot be reused or downgraded. Failed attempts retain their reserved number.
A build lock prevents concurrent builds from sharing temporary output. The version is embedded in the EXE's
Windows properties and resource bundle and displayed in the application header.

The script writes `dist\ACMS_<version>_windows.zip`. Before reporting success it checks the exact ZIP contents,
extracts that ZIP to an isolated directory, starts the executable with Python removed from `PATH`, verifies
the embedded resources, version and fresh unconfigured user-data location, then creates the workbook, an ACMS client and document through the
HTTP API and confirms the Excel records persist. It also checks text/PDF extraction and native Windows OCR
availability. Temporary build and smoke-test directories are cleaned up; the ZIP is retained.

## Fresh start and data preservation

The release never contains a workbook, user settings or session state. With a new profile it shows
**Create new Excel / Select Excel file** on the landing page. Users choose the workbook's save folder;
Excel is not created inside the executable or silently selected from a sample. Missing workbooks return
to the same setup screen. Windows file pickers use native dialogs in the frozen application.

Updating an existing installation preserves `%LOCALAPPDATA%\ACMS`. To reset only local preferences,
close ACMS and remove `dashboard_config.json` and `today_state.json` from that folder; in a source checkout
the two files live at the application root instead (unless `TODAY_DASHBOARD_DATA_DIR` is set).
Clear this local site's browser storage if you also want to reset language and notification preferences.
Do not delete workbooks, linked documents, generated documents or portal exports. Staff and PIN records
remain in their workbook, not in these preference files. Selecting that workbook again restores its records.

PDF text extraction uses the bundled `pypdf` package. OCR uses the Windows 10/11 built-in OCR engine and an
installed Windows OCR language; Tesseract remains an optional external executable and is not included in the
compiled release. OCR requires source documents supplied by the user and is not needed to launch ACMS.

Build with a clean, trusted Windows environment and review bundled dependency licenses before redistributing.
The existing source-based launchers remain for development and supported non-Windows use; this build script
does not produce a macOS/Linux executable. A Windows executable is architecture-specific and is not expected
to run under macOS, Linux, or a different Windows CPU architecture.

## Packaging is not source-code protection

PyInstaller bundles Python bytecode and the Python runtime; it does not compile Python into native machine
code or provide cryptographic protection. A determined recipient can extract or decompile bytecode, inspect
embedded assets, or reverse engineer executable behavior. Do not include secrets, private settings, personal
workbooks, or internal mirrors in a release.
