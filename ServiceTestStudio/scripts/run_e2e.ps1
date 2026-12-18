# Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
<#
.SYNOPSIS
  Runs the Service Test Studio end-to-end suite (Playwright, installed Chrome).

.DESCRIPTION
  -Suite full    Full regression: every E2E test of every page and feature (recommended after new features or refactoring).
  -Suite sanity  Sanity: only the tests tagged @sanity - a quick check that each core feature still works.

  The suite is isolated: it builds the UI, starts its own studio (port 4174, data folder .e2e-data) and mock services
  (port 4010), and never touches the studio's real data folder.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity
#>
param(
  [ValidateSet('full', 'sanity')]
  [string]$Suite = 'full',
  [switch]$SkipBuild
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
Write-Host "Running the $Suite E2E suite..." -ForegroundColor Cyan
npx @pwArgs
$code = $LASTEXITCODE
if ($code -eq 0) { Write-Host "E2E $Suite suite passed." -ForegroundColor Green }
else { Write-Host "E2E $Suite suite failed (exit code $code). Report: playwright-report\index.html" -ForegroundColor Red }
exit $code
