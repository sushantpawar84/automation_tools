@echo off
rem Today Work Dashboard launcher (Windows)
rem Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
cd /d "%~dp0"

set "PY="
where python >nul 2>nul && python -c "import sys; sys.exit(sys.version_info < (3,8))" >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && py -3 -c "import sys; sys.exit(sys.version_info < (3,8))" >nul 2>nul && set "PY=py -3"
if not defined PY (
  echo Python 3.8 or newer is required but was not found.
  echo Install it from https://www.python.org/downloads/  ^(tick "Add python.exe to PATH"^)
  echo or run:  winget install -e --id Python.Python.3.12
  echo See docs\user-guide\SETUP_README.txt for details.
  pause
  exit /b 1
)

rem Installs missing Python packages; stops here if something required is still missing.
%PY% scripts\check_prerequisites.py --install >"%TEMP%\today_dashboard_check.log" 2>&1
if errorlevel 1 (
  type "%TEMP%\today_dashboard_check.log"
  echo.
  echo Fix the items above, then start the dashboard again.
  pause
  exit /b 1
)

start "Today Dashboard" /min %PY% today_dashboard.py
