# Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
# Fallback for when the public npm registry cannot be reached: runs npm against a Nexus
# (or other private) registry using NEXUS_USERNAME / NEXUS_PASSWORD from the Process, User
# or Machine environment. The registry URL can be overridden with NEXUS_NPM_REGISTRY.
# Credentials are written to a temporary npm config that is deleted when npm exits; they
# are never stored in the project.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$NpmArgs)
function Get-EnvValue([string]$name) {
    foreach ($scope in 'Process', 'User', 'Machine') {
        $v = [Environment]::GetEnvironmentVariable($name, $scope)
        if ($v) { return $v }
    }
}
$registry = Get-EnvValue 'NEXUS_NPM_REGISTRY'
if (-not $registry) { $registry = 'https://nexus-ci.onefiserv.net/repository/npm-registry/' }
if (-not $registry.EndsWith('/')) { $registry += '/' }
$user = Get-EnvValue 'NEXUS_USERNAME'
$pass = Get-EnvValue 'NEXUS_PASSWORD'
if (-not $user -or -not $pass) { throw 'NEXUS_USERNAME and NEXUS_PASSWORD must be set.' }
$env:NODE_USE_SYSTEM_CA = '1'
$cfg = Join-Path $env:TEMP ("sts-npmrc-" + [guid]::NewGuid())
$auth = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${user}:${pass}"))
$authKey = $registry -replace '^https?:', ''
Set-Content -LiteralPath $cfg -Encoding ascii -Value "${authKey}:_auth=$auth"
try {
    & npm @NpmArgs --registry $registry --userconfig $cfg
    exit $LASTEXITCODE
} finally {
    Remove-Item -LiteralPath $cfg -Force -ErrorAction SilentlyContinue
}
