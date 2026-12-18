TODAY WORK DASHBOARD V6
=======================

A local, app-like dashboard that reads your Excel task tracker, recommends what to work on today,
lets you plan the week, and writes every change back to the same Excel workbook.
It runs entirely on your computer: a small Python server (http://127.0.0.1:8765) plus a browser page.

Contents
  1. Files in this folder
  2. Prerequisites
  3. Installation - Windows
  4. Installation - macOS
  5. Installation - Linux
  6. First run
  7. Desktop / taskbar / Dock shortcuts
  8. Troubleshooting
  9. Moving to a new computer / uninstalling
 10. How the dashboard works (features)


-------------------------------------------------------------------------------
1. FILES IN THIS FOLDER
-------------------------------------------------------------------------------
  today_dashboard.py           Start the app with this file (the master entry point).
  Start_ACMS.bat    Windows launcher: opens the startup checklist window, then starts the app.
  start_acms.sh     macOS / Linux launcher: startup checklist in the terminal, then starts the app.
  Start_ACMS.command  macOS: double-click in Finder to run start_acms.sh in Terminal.
  requirements.txt             Python packages (openpyxl; pywin32 on Windows only).
  My_Task_Tracker_sample.xlsx  Sample workbook, used until you select your own.
  dashboard/                   Application code (web server, Excel access, task logic) - one module per feature.
  static/                      The dashboard page: index.html, css/ and js/.
  assets/                      App icon (acms_icon.ico / .png) used by the shortcuts.
  scripts/                     Helper scripts:
    start_acms.ps1           Windows startup window: requirement checklist, fixes, start / stop of the server.
    check_prerequisites.py       Checks everything the app needs; "--install" adds missing Python packages.
    Create_Desktop_Shortcut.ps1  Windows: creates Desktop + Start-menu shortcuts (pinnable to the taskbar).
    create_desktop_shortcut.sh   Linux: app-menu entry + desktop icon.  macOS: an app in ~/Applications + Desktop alias (+ Dock).
  docs/                        Documentation (user guide, development notes, release notes).
    user-guide/SETUP_README.txt  This file.
  dashboard_config.json        Created automatically: selected workbook, worksheet and column settings.
  today_state.json             Created automatically: today's list, order and the week plan.

  You never need to edit the two .json files by hand. Delete them to start fresh.


-------------------------------------------------------------------------------
2. PREREQUISITES
-------------------------------------------------------------------------------
  Required
    - Python 3.8 or newer (3.11+ recommended), with pip.
    - tkinter (Python's Tk GUI module) - used for the "Select Excel file" / "Create new Excel" file dialogs.
    - Python package openpyxl - reads and writes .xlsx files.
    - A web browser (Edge, Chrome, Firefox, Safari).
    - Write access to the app folder (settings are saved there).

  Optional
    - Windows only: Python package pywin32 - lets the dashboard update a workbook while it is OPEN in desktop Excel.
      Without it, close the workbook in Excel before making changes from the dashboard.

  Spreadsheet app - any desktop spreadsheet app works: Microsoft Excel, LibreOffice, Apache OpenOffice, Numbers (macOS),
    ONLYOFFICE, Gnumeric or WPS Office. Only Excel on Windows can stay open while ACMS changes the workbook; with any
    other app (and Excel for Mac) close the workbook there first - ACMS refuses to save while it sees the app's
    lock file next to the workbook, so your changes are never overwritten.

  The launchers require, and check every time:
    - Windows 10+ (Start_ACMS.bat), macOS 10.15+ or Linux (start_acms.sh)
    - at least 2 GB free on the drive that holds ACMS
    - a spreadsheet app (see above)
    - Python 3.8+ with its packages, complete and writable app files, port 8765 free (or ACMS already running)
  They do not start ACMS until every item is ticked (see Step 5 of sections 3, 4 and 5).

  Check what is present / missing (any OS), from the app folder:
      Windows :  python scripts/check_prerequisites.py          (or: py -3 scripts/check_prerequisites.py)
      mac/Linux: python3 scripts/check_prerequisites.py
  Each item is reported as [ OK ], [ WARN ] (optional / informational) or [MISSING] with the command to fix it.
  Add --install to pip-install missing Python packages automatically:
      python scripts/check_prerequisites.py --install
  The launchers run this check automatically every time.

  Manual checks, if you prefer:
      python --version                       -> must be 3.8 or higher  (mac/Linux: python3 --version)
      python -m pip --version                -> pip is available
      python -c "import tkinter"             -> no error = tkinter present
      python -c "import openpyxl"            -> no error = openpyxl present
      python -c "import win32com.client"     -> (Windows) no error = pywin32 present


-------------------------------------------------------------------------------
3. INSTALLATION - WINDOWS 10 / 11
-------------------------------------------------------------------------------
  Step 1 - Copy the app folder anywhere you can write to, e.g.  C:\Users\<you>\Apps\ACMS
     (Avoid C:\Program Files - it is read-only for normal users.)

  Step 2 - Start: double-click Start_ACMS.bat. The startup window checks, one line each (tick = passed,
     cross = failed): Windows 10+, 2 GB free disk space, a spreadsheet app, Python 3.8+, the Python packages,
     application files and port 8765.
       - Python missing -> press "Install Python 3.12.10". The launcher downloads the official Windows installer
         from python.org (or uses runtime\python-*-amd64.exe / -arm64.exe when the package ships one), verifies that it
         is signed by the Python Software Foundation, and installs it silently for YOUR user account only
         (no admin rights, no UAC prompt; Python is added to your user PATH). Then it installs the packages.
         Another version: start_acms.ps1 -PythonVersion 3.13.11 (or set ACMS_PYTHON_VERSION).
         If the download or installation fails (no internet, blocked by policy), the python.org download page opens:
         install Python yourself (tick "Add python.exe to PATH") or use Company Portal (Intune), then press Continue.
       - Packages missing -> press "Install packages" (pip install -r requirements.txt; offline from runtime\ wheels
         when present, then PyPI, then the mirror in acms_package_index.txt if it lists one).
       - No spreadsheet app -> install Microsoft Excel or LibreOffice (free), then press Continue.
       - Low disk space -> free at least 2 GB, then press Continue.
     While anything is still crossed ACMS does NOT start. When everything is ticked the server starts in the background,
     "Application started" is shown and http://127.0.0.1:8765 opens in your default browser. "Stop server" stops it.
     Closing the window while ACMS runs asks whether to stop it or keep it running in the background.

  Manual alternative: install Python 3.8+ (python.org, Company Portal or  winget install -e --id Python.Python.3.12),
     then in the app folder run   python -m pip install --user -r requirements.txt   and   python scripts/check_prerequisites.py
     Note: if typing "python" opens the Microsoft Store, turn off Settings -> Apps -> Advanced app settings ->
     App execution aliases -> python.exe / python3.exe.

  Optional - OCR: Windows 10/11 has a built-in OCR engine that ACMS uses for scanned PDFs and images (an OCR language
     is installed with your Windows display language). Tesseract OCR may be installed instead.

  Step 6 - Create shortcuts (recommended) - see section 7.


-------------------------------------------------------------------------------
4. INSTALLATION - macOS
-------------------------------------------------------------------------------
  Step 1 - Python: nothing to do beforehand - the launcher offers "[P] Install Python" (see Step 5).
     Manual alternatives: https://www.python.org/downloads/macos/ (run "Install Certificates.command" afterwards)
     or Homebrew:  brew install python python-tk
     Note: the Apple-supplied /usr/bin/python3 (Xcode command-line tools) may lack a working tkinter.

  Step 2 - Copy the app folder, e.g. to ~/Apps/ACMS

  Step 3 - Make the scripts executable (Terminal, in the app folder; not needed for a git clone):
         cd ~/Apps/ACMS
         chmod +x start_acms.sh Start_ACMS.command scripts/create_desktop_shortcut.sh

  Step 4 - Verify (optional):   ./start_acms.sh --check

  Step 5 - Start: double-click Start_ACMS.command in Finder (or run ./start_acms.sh in Terminal).
     Terminal shows the startup checklist, one line each (tick = passed, cross = failed): macOS 10.15+, 2 GB free disk
     space, a spreadsheet app (Excel, LibreOffice, OpenOffice, Numbers or ONLYOFFICE), Python 3.8+, Python packages,
     application files and port 8765. For anything crossed, type the letter shown:
       - [P] Install Python 3.12.10 from python.org: downloads the official universal installer (Apple Silicon and
             Intel), verifies it is signed by the Python Software Foundation and installs it - macOS asks for an
             administrator password. If that is not possible the Installer window opens so you (or IT) can finish it.
             Afterwards the packages are installed. Another version: ACMS_PYTHON_VERSION=3.13.11 ./start_acms.sh
       - [K] Install the Python packages (pip install -r requirements.txt).
       - [S] opens the LibreOffice download page (or install Excel / Numbers yourself).
       - [D] opens Storage settings; free at least 2 GB.
       - [C] checks again. While anything is still crossed ACMS does NOT start: "Startup failed" is shown;
             [Q] closes the launcher.
     When everything is ticked the server starts, "Application started" is shown and ACMS opens in your default
     browser. Type S to stop the server, O to open the browser again, Q to close (asks whether to stop the server).
     The first time, macOS may ask whether Terminal may run the file: right-click it -> Open -> Open.

  Step 6 - Shortcuts (recommended) - see section 7. The app shortcut opens the same checklist in Terminal.

  macOS notes
    - Excel for Mac, LibreOffice and Numbers keep their own copy of an open workbook: close it there before changing
      tasks from the dashboard, then reopen it to see the changes. ACMS refuses to save while Excel or LibreOffice
      has it open.
    - The first time the file dialog opens, macOS may ask for permission to access Documents/Desktop - allow it.


-------------------------------------------------------------------------------
5. INSTALLATION - LINUX (Ubuntu/Debian, Fedora, Arch and similar)
-------------------------------------------------------------------------------
  Step 1 - Install Python, pip and tkinter
     Ubuntu / Debian / Mint:  sudo apt update && sudo apt install python3 python3-pip python3-tk python3-venv
     Fedora / RHEL:           sudo dnf install python3 python3-pip python3-tkinter
     Arch / Manjaro:          sudo pacman -S python python-pip tk

  Step 2 - Copy the app folder, e.g. to ~/Apps/ACMS

  Step 3 - Install the Python package and make scripts executable:
         cd ~/Apps/ACMS
         chmod +x start_acms.sh scripts/create_desktop_shortcut.sh
         python3 -m pip install --user -r requirements.txt
     If pip says "externally-managed-environment" (Ubuntu 23.04+, Debian 12+), use ONE of:
         sudo apt install python3-openpyxl
       or a private virtual environment inside the app folder (the launcher uses it automatically):
         python3 -m venv .venv && .venv/bin/pip install -r requirements.txt

  Step 4 - Verify (optional):   ./start_acms.sh --check

  Step 5 - Start:    ./start_acms.sh   (in a terminal, or from the app-menu shortcut, which opens one)
     The startup checklist shows, one line each (tick = passed, cross = failed): Linux, 2 GB free disk space,
     a spreadsheet app (LibreOffice, Apache OpenOffice, ONLYOFFICE, Gnumeric or WPS Office), Python 3.8+,
     Python packages, application files and port 8765. On Linux nothing is installed for you: the launcher shows
     the commands to fix each crossed item (D shows what uses your disk space, S how to install a spreadsheet app),
     you run them, then type C to check again. One exception, only when you choose it:
       - [P] shows the package-manager command to install Python; [K] installs the Python packages with pip.
     While anything is still crossed ACMS does NOT start ("Startup failed"; Q closes the launcher). When
     everything is ticked the server starts, "Application started" is shown and ACMS opens in your default
     browser. Type S to stop the server, O to open the browser again, Q to close (asks whether to stop the server).
     Server log: $TMPDIR/acms/server_*.log (usually /tmp/acms).

  Step 6 - Shortcuts (recommended) - see section 7.

  Linux notes
    - Close the workbook in LibreOffice/Excel before changing tasks from the dashboard (LibreOffice keeps
      its own copy in memory and would overwrite the dashboard's changes when you save there). ACMS refuses to
      save while it finds LibreOffice's lock file (.~lock.<workbook>#) next to the workbook.


-------------------------------------------------------------------------------
6. FIRST RUN
-------------------------------------------------------------------------------
  1. Start the dashboard (launcher or shortcut). The page opens without a loader.
  2. Choose your workbook:
       - Have an Excel tracker?  "Select Excel file" -> pick the .xlsx -> choose the worksheet, confirm the
         header row and the Task / Status columns -> "Use this worksheet".
       - No tracker yet?          "Create new Excel" -> arrange the columns -> "Choose location and create".
  3. Five open tasks are recommended for today. Use Add existing task, Create new task and Plan my week from there.
  The workbook and worksheet are remembered for next time; change them any time with "Select Excel file".


-------------------------------------------------------------------------------
7. DESKTOP / TASKBAR / DOCK SHORTCUTS
-------------------------------------------------------------------------------
  Windows - scripts\Create_Desktop_Shortcut.ps1
     Run once from the app folder (PowerShell):
         powershell -ExecutionPolicy Bypass -File .\scripts\Create_Desktop_Shortcut.ps1
     Creates:
       - "ACMS" on the Desktop
       - "ACMS" in the Start menu (search for it from Start)
     Both use the dashboard icon and start the app minimised.
     Pin to the taskbar (Windows does not let scripts do this - one manual click):
       Start -> type "ACMS" -> right-click -> "Pin to taskbar" (or "Pin to Start").
     Options:  -NoDesktop  |  -NoStartMenu  |  -Remove (deletes the shortcuts)
     Re-run the script if you move the app folder.

  Linux - scripts/create_desktop_shortcut.sh
         ./scripts/create_desktop_shortcut.sh
     Creates an app-menu entry (~/.local/share/applications/acms.desktop) and a desktop icon.
       - GNOME: if the desktop icon shows a warning, right-click it -> "Allow Launching".
       - Pin to the dock/taskbar: open the app menu, search "ACMS", right-click ->
         "Add to Favorites" (GNOME) / "Pin to Task Manager" (KDE) / "Add to Panel" (XFCE, Cinnamon).
     Remove:  ./scripts/create_desktop_shortcut.sh --remove

  macOS - scripts/create_desktop_shortcut.sh
         ./scripts/create_desktop_shortcut.sh            # app in ~/Applications + alias on the Desktop
         ./scripts/create_desktop_shortcut.sh --dock     # ...and add it to the Dock
     The app also appears in Launchpad / Spotlight as "ACMS".
     Remove:  ./scripts/create_desktop_shortcut.sh --remove  (then drag the icon off the Dock)

  Clicking a shortcut while the dashboard is already running simply opens it in the browser again.


-------------------------------------------------------------------------------
8. TROUBLESHOOTING
-------------------------------------------------------------------------------
  "Python is required..." when starting
      Python is missing or not on PATH -> section 3/4/5, step 1. Reopen the terminal after installing.
  Launcher stops with a list of [MISSING] items
      Run the command shown next to each item, or "python scripts/check_prerequisites.py --install".
  "Install Python (no admin)" fails with "No matching distribution found for pip" or "no package source could be reached"
      The PC cannot download Python packages: company networks often block pypi.org (error 403) and offer their own
      package mirror instead. ACMS downloads the packages through the Windows proxy settings and tries, in order:
      PIP_INDEX_URL, the index-url in %APPDATA%\pip\pip.ini or %ProgramData%\pip\pip.ini, the mirror saved in
      acms_package_index.txt in the ACMS folder, then pypi.org. Backup plans - on the same network, what works
      on one PC works on the others:
        0. Best: use the ACMS release package (section 3, "Recommended") - Python and the packages are inside it.
        1. Press "Set package mirror" in the startup window and enter the company's mirror. On a PC where ACMS
           works it is the index-url in %ProgramData%\pip\pip.ini (or the address in its acms_package_index.txt).
           It is saved in acms_package_index.txt, so copies of the ACMS folder use it too.
        2. No internet needed at all: on a PC where ACMS works, run
               powershell -ExecutionPolicy Bypass -File .\scripts\start_acms.ps1 -SavePackages
           It fills runtime\ (about 36 MB: Python and every package, for Intel/AMD and ARM Windows) and saves the
           working mirror to acms_package_index.txt. Copy the ACMS folder - or just those two - to the other
           PC and start it; Python is then installed from runtime\ without downloading.
      Both are company specific and are not published to GitHub (.gitignore). The full pip output is saved in
      %TEMP%\ACMS\python_install_<date>.log. Without the window:
          powershell -ExecutionPolicy Bypass -File .\scripts\start_acms.ps1 -InstallPython
  Nothing happens / browser does not open
      Open http://127.0.0.1:8765 manually. Linux/macOS: check /tmp/today_dashboard.log.
  "port 8765 is in use"
      The dashboard is already running - just open http://127.0.0.1:8765.
      To stop it: Windows - close the minimised "Today Dashboard" window;
                  mac/Linux - pkill -f today_dashboard.py
  "Select Excel file" does nothing / error about tkinter
      tkinter is missing - see section 2 (Linux: sudo apt install python3-tk).
  "The workbook is locked..." / Permission denied
      Windows: make sure the workbook is open in DESKTOP Excel on this PC (not Excel in a browser) and not read-only,
               and that pywin32 is installed; or close the workbook and retry.
      mac/Linux: close the workbook in Excel/LibreOffice and retry.
  "Excel is busy"
      A cell is being edited or a dialog is open in Excel - press Enter or Esc in Excel and retry.
  Linux/macOS: "bad interpreter" or "$'\r': command not found"
      The .sh files got Windows line endings while copying. Fix:  sed -i.bak 's/\r$//' *.sh
  Windows: "running scripts is disabled on this system"
      Use the full command shown in section 7 (it includes -ExecutionPolicy Bypass).


-------------------------------------------------------------------------------
9. MOVING TO A NEW COMPUTER / UNINSTALLING
-------------------------------------------------------------------------------
  Moving: copy the whole folder. Your Excel workbook is separate - copy it too (or use OneDrive).
          On first start select the workbook again if its path is different, then recreate the shortcuts.
          Copy today_state.json as well if you want to keep today's list and the week plan.
  Uninstall: remove the shortcuts (scripts with -Remove / --remove), stop the app, delete the folder.
             Optional: python -m pip uninstall openpyxl pywin32


-------------------------------------------------------------------------------
10. HOW THE DASHBOARD WORKS (FEATURES)
-------------------------------------------------------------------------------

Loader behavior:
- No loader appears when the app initially opens.
- No loader appears merely while choosing the Excel file.
- After the Excel file is chosen and the task worksheet is selected, the loader appears while that worksheet is analyzed and tasks are loaded.
- The loader is always removed after loading succeeds or fails.
- Add Existing Task opens only after a silent refresh, using all open tasks already loaded from the configured worksheet.

After workbook + worksheet selection, five open tasks are recommended by default, excluding Status Closed, Completed, and Cancelled. Add Existing Task lists the remaining open tasks.

Creating a new workbook (when you do not have one yet):
- Click "Create new Excel" in the left panel, arrange the 15 columns in the order you want (drag or use the arrow buttons),
  then "Choose location and create" and pick a file name/folder in the Save dialog.
- The workbook gets a "Task Tracker" sheet (header row 1, Excel table, dropdowns for Category, Sub Category, Priority,
  Source and Status, date/percentage formats) and a "Master Lists" sheet with the standard values.
- The dashboard switches to the new workbook immediately; use Create new task to start adding tasks.

Using any Excel workbook:
- Select Excel file -> pick the worksheet -> confirm the header row and which columns hold the Task and the Status.
  Task ID, Last Updated and Notes / Comments columns are optional. Common header names (Task, Title, Status, State,
  Assignee, Comments, ...) are detected automatically. Use "Column settings" in the left panel to change this later.
- The left panel shows the selected workbook name, folder, worksheet, Status column, header row and whether the
  dashboard is working on the live copy open in Excel or on the file.
- Dropdown values come from a "Master Lists" sheet when the workbook has one; otherwise from the values already used in the task sheet.
- Create new task only shows fields the worksheet has.

Task status:
- Completed: Status = Completed, Progress % = 100% (if the column exists), Last Updated = now, "[MM/DD - Completed]" appended to the notes.
- Change Status: choose any status from the sheet's list, with an optional comment. Updates Status and Last Updated and appends "[MM/DD - <Status>] <comment>" to the notes.
- If the worksheet has no Last Updated or Notes column, they are added as new header columns in the first blank columns after the existing ones (an Excel table on that header row is extended to include them).

Planning and daily carry-over:
- Plan my week: pick a day from today up to 6 days ahead, use Add task to put open tasks on that day, then Save.
  A planned task is hidden from every other list (Today's Focus, Add existing task, other days) until its day arrives.
- Placing a task on a day (planner, Spill to tomorrow, Add existing task, automatic carry-over) sets its Start Date in Excel
  to that day. If the sheet has no Start Date column, one is added after the last column.
- Spill to tomorrow moves a task to the next working day (Mon-Fri).
- Tasks left on today's list at the end of the day (not completed, removed or spilled) move automatically to the next working day.
- Weekends get no automatic recommendations; only tasks planned for that day are shown.
- Drag task cards on Today's Focus to reorder them by priority; the order is kept.

Working while the workbook is open in Excel:
- Desktop Excel locks an open .xlsx, so the dashboard cannot read or save the file directly.
- When the selected workbook is open in desktop Excel on this PC, the dashboard reads and writes the open copy through Excel itself and then saves it. Your Excel window shows the changes immediately.
- Saving also saves any unsaved edits you have made in that workbook.
- This needs the pywin32 package; Start_ACMS.bat installs it automatically.
- If Excel is busy (a cell is being edited or a dialog is open), press Enter or Esc in Excel and retry.
- If the workbook is open read-only, in a browser, or by someone else, the dashboard shows a lock error instead.
