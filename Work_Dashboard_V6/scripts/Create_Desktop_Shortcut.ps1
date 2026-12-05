# Today Work Dashboard - creates Windows shortcuts.
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
#   Desktop shortcut      : "Today Work Dashboard" on the desktop
#   Start menu shortcut   : searchable from Start, and pinnable to the taskbar / Start
#
# Run (from the app folder):
#   powershell -ExecutionPolicy Bypass -File .\scripts\Create_Desktop_Shortcut.ps1
# Options:
#   -NoDesktop     do not create the desktop shortcut
#   -NoStartMenu   do not create the Start menu shortcut
#   -Remove        delete the shortcuts created by this script
param([switch]$NoDesktop, [switch]$NoStartMenu, [switch]$Remove)

$ErrorActionPreference = 'Stop'
$name     = 'Today Work Dashboard'
$folder   = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)  # app folder (this script lives in scripts\)
$launcher = Join-Path $folder 'Start_Today_Dashboard.bat'
$icon     = Join-Path $folder 'assets\dashboard_icon.ico'
$targets  = @()
if (-not $NoDesktop)   { $targets += Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk" }
if (-not $NoStartMenu) { $targets += Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk" }

if ($Remove) {
    foreach ($t in $targets) { if (Test-Path $t) { Remove-Item $t; Write-Host "Removed $t" } }
    return
}
if (-not (Test-Path $launcher)) { throw "Start_Today_Dashboard.bat was not found in $folder" }
if (-not (Test-Path $icon)) { $icon = "$env:SystemRoot\System32\imageres.dll,102" }

$shell = New-Object -ComObject WScript.Shell
foreach ($t in $targets) {
    $s = $shell.CreateShortcut($t)
    # Shortcuts that point directly at a .bat cannot be pinned to the taskbar; going through cmd.exe makes them pinnable.
    $s.TargetPath       = $env:ComSpec
    $s.Arguments        = "/c `"`"$launcher`"`""
    $s.WorkingDirectory = $folder
    $s.IconLocation     = $icon
    $s.WindowStyle      = 7   # start minimised, so no console window flashes up
    $s.Description      = 'Open Today Work Dashboard'
    $s.Save()
    Write-Host "Created $t"
}

Write-Host ''
Write-Host 'Pin to the taskbar (Windows does not allow scripts to pin apps, so this is one manual click):'
Write-Host "  1. Press the Windows key and type: $name"
Write-Host '  2. Right-click the result -> "Pin to taskbar" (and/or "Pin to Start").'
Write-Host '  Alternatively right-click the desktop shortcut -> "Show more options" -> "Pin to taskbar".'
