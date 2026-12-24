# ORQESTRA - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
# Compatible Windows entry point for the shared ZIP builder. Requires Python 3.8+.
# Example: .\scripts\build_release.ps1 -Version 6.2 -Platform windows
param(
    [string]$Version = '',
    [ValidateSet('windows', 'macos')][string]$Platform = 'windows'
)
$ErrorActionPreference = 'Stop'
$builder = Join-Path $PSScriptRoot 'build_release.py'
$buildArgs = @($builder, '--platform', $Platform)
if ($Version) { $buildArgs += @('--version', $Version) }
& python @buildArgs
exit $LASTEXITCODE
