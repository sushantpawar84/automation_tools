# ORQESTRA - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
# Builds the Windows release package: dist\ORQESTRA_<version>_windows.zip with the application and runtime\ - Python and
# every package ORQESTRA needs (Intel/AMD and ARM Windows). Start_Today_Dashboard.bat installs that Python on first start,
# without downloads or admin rights; an externally installed Python is a fallback if installation fails.
#
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1                 # version = today's date
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1 -Version 6.2
# runtime\ is reused when complete, otherwise downloaded (start_orqestra.ps1 -SavePackages). The package contains the
# files git tracks (plus new, not ignored ones) - never personal data, settings or company-specific files.
param([string]$Version = (Get-Date -Format 'yyyy.MM.dd'))

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $App
$Runtime = Join-Path $App 'runtime'
$Dist = Join-Path $App 'dist'
$Name = "ORQESTRA_${Version}_windows"
$Stage = Join-Path $Dist $Name
$Zip = Join-Path $Dist "$Name.zip"
# Developer and macOS / Linux files are not part of the Windows package.
$Exclude = @('tests/*', 'pytest.ini', 'requirements-dev.txt', 'test-results/*', '*.sh', '*.command', '.gitattributes',
             'scripts/run_e2e.*', 'scripts/make_tutorial.py', 'scripts/build_release.ps1', '*(1).*')

function Test-Runtime {
    foreach ($arch in 'amd64', 'arm64') {
        foreach ($pattern in "python-*-embed-$arch.zip", 'pip-*.whl', 'openpyxl-*.whl', 'et_xmlfile-*.whl', "pywin32-*-win_$arch.whl") {
            if (-not (Get-ChildItem $Runtime -Filter $pattern -ErrorAction SilentlyContinue)) { return $false }
        }
    }
    $true
}

Write-Host "Building $Name"
if (-not (Test-Runtime)) {
    Write-Host '  runtime\ is missing or incomplete - downloading Python and the packages'
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $App 'scripts\start_orqestra.ps1') -SavePackages
    if ($LASTEXITCODE -ne 0 -or -not (Test-Runtime)) { throw 'runtime\ could not be prepared (see the messages above)' }
}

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
Copy-Item -Path $Runtime -Destination (Join-Path $target 'runtime') -Recurse
foreach ($required in 'Start_Today_Dashboard.bat', 'today_dashboard.py', 'scripts\start_orqestra.ps1', 'static\index.html', 'runtime\README.txt') {
    if (-not (Test-Path (Join-Path $target $required))) { throw "the package is missing $required" }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($Stage, $Zip, [IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item $Stage -Recurse -Force
Write-Host ("Done: {0} ({1:N1} MB, {2} application files + runtime)" -f $Zip, ((Get-Item $Zip).Length / 1MB), $files.Count)
Write-Host 'Unzip it anywhere (not under Program Files) and double-click ORQESTRA\Start_Today_Dashboard.bat.'
