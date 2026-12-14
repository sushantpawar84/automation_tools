# ORQESTRA - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
# Builds the Windows release package: dist\ORQESTRA_<version>_windows.zip with the application.
# Users must install Python 3.8+ and required packages before running (see docs/user-guide/SETUP_README.txt).
#
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1                 # version = today's date
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1 -Version 6.2
# The package contains the files git tracks (plus new, not ignored ones) - never personal data, settings or company-specific files.
param([string]$Version = (Get-Date -Format 'yyyy.MM.dd'))

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $App
$Dist = Join-Path $App 'dist'
$Name = "ORQESTRA_${Version}_windows"
$Stage = Join-Path $Dist $Name
$Zip = Join-Path $Dist "$Name.zip"
# Developer and macOS / Linux files are not part of the Windows package.
$Exclude = @('tests/*', 'pytest.ini', 'requirements-dev.txt', 'test-results/*', '*.sh', '*.command', '.gitattributes',
             'scripts/run_e2e.*', 'scripts/make_tutorial.py', 'scripts/build_release.ps1', 'runtime/*', '*(1).*')

Write-Host "Building $Name"
Remove-Item $Stage, $Zip -Recurse -Force -ErrorAction SilentlyContinue
$target = Join-Path $Stage 'ORQESTRA'
$files = @(git ls-files --cached --others --exclude-standard) | Sort-Object -Unique | Where-Object {
    $file = $_
    (Test-Path -LiteralPath $file -PathType Leaf) -and -not ($Exclude | Where-Object { $file -like $_ })
}
if ($files.Count -lt 20) { throw "only $($files.Count) application files found - run this inside the git checkout" }
foreach ($file in $files) {
    $destination = Join-Path $target $file
    New-Item -ItemType Directory -Force (Split-Path $destination -Parent) | Out-Null
    Copy-Item -LiteralPath $file -Destination $destination
}
foreach ($required in 'Start_Today_Dashboard.bat', 'today_dashboard.py', 'scripts\start_orqestra.ps1', 'static\index.html', 'docs\user-guide\SETUP_README.txt') {
    if (-not (Test-Path (Join-Path $target $required))) { throw "the package is missing $required" }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($Stage, $Zip, [IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item $Stage -Recurse -Force
Write-Host ("Done: {0} ({1:N1} MB, {2} application files)" -f $Zip, ((Get-Item $Zip).Length / 1MB), $files.Count)
Write-Host 'Unzip it anywhere and double-click ORQESTRA\Start_Today_Dashboard.bat. Users must install Python 3.8+ beforehand.'
