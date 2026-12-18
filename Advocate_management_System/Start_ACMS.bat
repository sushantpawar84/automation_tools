@echo off
rem ACMS launcher (Windows)
rem Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
rem Opens the ACMS startup window (scripts\start_acms.ps1). It checks Windows, free disk space, Microsoft Excel,
rem Python and its packages, starts ACMS only when every requirement is met, opens it in the default browser.
cd /d "%~dp0"
where powershell >nul 2>nul || (
  echo Windows PowerShell is required to start ACMS.
  pause
  exit /b 1
)
start "ACMS" powershell -NoProfile -ExecutionPolicy Bypass -STA -File "%~dp0scripts\start_acms.ps1"
