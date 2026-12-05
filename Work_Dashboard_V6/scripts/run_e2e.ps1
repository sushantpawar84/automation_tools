# Today Work Dashboard - runs the automated E2E tests.
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
#
#   powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity   # quick: every feature works
#   powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full     # full regression, every test
# Options:
#   -Headed            watch the browser while the tests run
#   -Browser msedge    use installed Edge instead of Chrome (or 'chromium' after: python -m playwright install chromium)
#   -Extra '-k planner'  extra pytest arguments, e.g. run only matching tests
# The tests use their own temporary workbook and settings; your tracker and desktop Excel are never touched.
param(
    [ValidateSet('sanity', 'full')][string]$Suite = 'sanity',
    [switch]$Headed,
    [ValidateSet('chrome', 'msedge', 'chromium')][string]$Browser = 'chrome',
    [string]$Extra = ''
)
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $app

python -c "import pytest, playwright" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Installing test packages (requirements-dev.txt)...'
    python -m pip install --user -r requirements-dev.txt
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the test packages.' }
}

New-Item -ItemType Directory -Force test-results | Out-Null
$pyArgs = @('-m', 'pytest', 'tests', "--browser-channel=$Browser", "--junitxml=test-results/e2e-$Suite.xml")
if ($Suite -eq 'sanity') { $pyArgs += @('-m', 'sanity') }
if ($Headed) { $pyArgs += '--headed' }
if ($Extra) { $pyArgs += $Extra.Split(' ') }

Write-Host "Running $Suite E2E suite ($Browser)..."
& python @pyArgs
$code = $LASTEXITCODE
Write-Host ''
if ($code -eq 0) { Write-Host "$Suite E2E suite PASSED  (report: test-results\e2e-$Suite.xml)" -ForegroundColor Green }
else { Write-Host "$Suite E2E suite FAILED  (report: test-results\e2e-$Suite.xml)" -ForegroundColor Red }
exit $code
