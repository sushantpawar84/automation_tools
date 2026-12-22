# Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
<#
.SYNOPSIS
  Runs the Service Test Studio end-to-end suite (Playwright, installed Chrome).

.DESCRIPTION
  -Suite full    Full regression: every E2E test of every page and feature (recommended after new features or refactoring).
  -Suite sanity  Sanity: only the tests tagged @sanity - a quick check that each core feature still works.
  -Suite workflow  Workflow module: every test of the Workflows and Run workflow pages (editor, steps, variables,
                 test data, saved list, preview, runs and schedules), plus the import and environment tests they
                 build on. With -Headed the screenshot report is written to e2e-workflow-report\index.html.
  -Headed        UI E2E: runs in a visible Chrome window and writes a UI screenshot report (a full-page screenshot
                 of every test and of each checked screen) to e2e-screenshot-report\index.html, then opens it.

  The suite is isolated: it builds the UI, starts its own studio (port 4174, data folder .e2e-data) and mock services
  (port 4010), and never touches the studio's real data folder.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full -Headed
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite workflow -Headed
#>
param(
  [ValidateSet('full', 'sanity', 'workflow')]
  [string]$Suite = 'full',
  [switch]$SkipBuild,
  [switch]$Headed
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not $SkipBuild) {
  Write-Host 'Building the UI (typecheck + vite build)...' -ForegroundColor Cyan
  npm run build
  if ($LASTEXITCODE -ne 0) { Write-Host 'Build failed.' -ForegroundColor Red; exit $LASTEXITCODE }
}

$pwArgs = @('playwright', 'test')
if ($Suite -eq 'sanity') { $pwArgs += @('--grep', '@sanity') }
$reportDir = 'e2e-screenshot-report'
if ($Suite -eq 'workflow') {
  # Setup tests (sample project import, QA environment) first; the suite runs in file order.
  $pwArgs += @('--grep', 'AC-01:|environments: creates an environment|workflows:|run workflow:|Studio Library:|environments: one environment is the default')
  $reportDir = 'e2e-workflow-report'
  $env:STS_E2E_REPORT_TITLE = 'Workflow module UI E2E report'
}
$env:STS_E2E_SCREENSHOT_DIR = $reportDir
if ($Headed) {
  $pwArgs += '--headed'
  $env:STS_E2E_SCREENSHOTS = '1'
}
Write-Host "Running the $Suite E2E suite..." -ForegroundColor Cyan
npx @pwArgs
$code = $LASTEXITCODE
Remove-Item Env:STS_E2E_SCREENSHOTS, Env:STS_E2E_SCREENSHOT_DIR, Env:STS_E2E_REPORT_TITLE -ErrorAction SilentlyContinue
$shotReport = Join-Path (Get-Location) "$reportDir\index.html"
if ($Headed -and (Test-Path $shotReport)) {
  Start-Process $shotReport
}
if ($code -eq 0) { Write-Host "E2E $Suite suite passed." -ForegroundColor Green }
else { Write-Host "E2E $Suite suite failed (exit code $code). Report: playwright-report\index.html" -ForegroundColor Red }
exit $code
