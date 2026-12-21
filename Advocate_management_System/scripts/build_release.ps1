# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
# Compatibility entry point; the same native builder is used by Windows and macOS.
param([string]$Version)

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Push-Location $App
try {
    $VersionArgs = @()
    if ($Version) { $VersionArgs = @('--version', $Version) }
    & python -m scripts.build_release @VersionArgs
    if ($LASTEXITCODE -ne 0) { throw "ACMS release build failed with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
}
