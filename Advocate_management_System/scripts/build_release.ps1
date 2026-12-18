# Builds a compiled-only, self-contained Windows ZIP: dist\ACMS_<version>_windows.zip.
# Build prerequisites: a Windows Python environment with requirements-build.txt installed.
#
#   python -m pip install -r requirements-build.txt
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1
# Each build reserves the next patch version, or a supplied newer major.minor.patch.
#   powershell -ExecutionPolicy Bypass -File .\scripts\build_release.ps1 -Version 6.3.0
param(
    [string]$Version
)

$ErrorActionPreference = 'Stop'
$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Repo = Split-Path -Parent $App
Set-Location $App

$BuildLockPath = Join-Path $App 'build-release.lock'
$BuildLock = [IO.File]::Open($BuildLockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
& python -m PyInstaller --version *> $null
if ($LASTEXITCODE -ne 0) { throw 'Install build dependencies with: python -m pip install -r requirements-build.txt' }
$VersionArgs = @()
if ($Version) { $VersionArgs = @('--version', $Version) }
$Reserved = & python (Join-Path $App 'scripts\release_version.py') @VersionArgs
if ($LASTEXITCODE -ne 0) { throw 'Could not reserve a new release version.' }
$Version = $Reserved.Trim()
$Dist = Join-Path $App 'dist'
$Name = "ACMS_${Version}_windows"
$Stage = Join-Path $Dist $Name
$Zip = Join-Path $Dist "$Name.zip"
$SmokeRoot = Join-Path $Dist "$Name-smoke"
$BuildRoot = Join-Path $App 'build\compiled-release'
$PyDist = Join-Path $BuildRoot 'dist'
$PyWork = Join-Path $BuildRoot 'work'
$Executable = Join-Path $PyDist 'ACMS.exe'
$Spec = Join-Path $App 'acms.spec'
$License = Join-Path $Repo 'LICENSE'
$Notice = Join-Path $Repo 'NOTICE'

function Remove-ExactPath([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        Remove-Item -LiteralPath $Path -Recurse -Force
    }
}

function Stop-SmokeProcessTree([int]$RootProcessId) {
    $snapshot = @(Get-CimInstance Win32_Process)
    $descendants = @()
    $frontier = @($RootProcessId)
    while ($frontier.Count -gt 0) {
        $children = @($snapshot | Where-Object { $frontier -contains [int]$_.ParentProcessId } |
            ForEach-Object { [int]$_.ProcessId })
        if ($children.Count -eq 0) { break }
        $descendants += $children
        $frontier = $children
    }
    for ($i = $descendants.Count - 1; $i -ge 0; $i--) {
        Stop-Process -Id $descendants[$i] -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 250
    Stop-Process -Id $RootProcessId -Force -ErrorAction SilentlyContinue
}

function Stop-StaleSmokeProcesses([string]$ExecutablePath) {
    $matches = @(Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'ACMS.exe' -and $_.ExecutablePath -eq $ExecutablePath
    })
    foreach ($match in $matches) {
        Stop-SmokeProcessTree ([int]$match.ProcessId)
    }
}

function New-SmokeProcessInfo([string]$File, [string]$Arguments, [string]$DataDir, [string]$Port) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.Arguments = $Arguments
    $info.WorkingDirectory = $SmokeRoot
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables['TODAY_DASHBOARD_DATA_DIR'] = $DataDir
    $info.EnvironmentVariables['TODAY_DASHBOARD_NO_BROWSER'] = '1'
    $info.EnvironmentVariables['TODAY_DASHBOARD_NO_EXCEL'] = '1'
    $info.EnvironmentVariables['TODAY_DASHBOARD_PORT'] = $Port
    $info.EnvironmentVariables['TEMP'] = $SmokeRoot
    $info.EnvironmentVariables['TMP'] = $SmokeRoot
    $info.EnvironmentVariables['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
    $info.EnvironmentVariables['PYTHONHOME'] = ''
    $info.EnvironmentVariables['PYTHONPATH'] = ''
    return $info
}

function Invoke-ReleaseSmoke([string]$File, [string]$DataDir, [string]$Arguments, [string]$Expected) {
    $info = New-SmokeProcessInfo $File $Arguments $DataDir '8765'
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $info
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(60000)) {
        Stop-SmokeProcessTree $process.Id
        throw 'The packaged executable did not finish its isolated release smoke check.'
    }
    if ($process.ExitCode -ne 0 -or $stdout.GetAwaiter().GetResult().Trim() -ne $Expected) {
        throw "The packaged executable smoke check failed (exit $($process.ExitCode)): $($stderr.GetAwaiter().GetResult())"
    }
}

function Invoke-SmokeApi([string]$Url, [hashtable]$Body) {
    $json = ConvertTo-Json -InputObject $Body -Depth 10 -Compress
    try {
        return Invoke-RestMethod -UseBasicParsing -Uri $Url -Method Post -ContentType 'application/json' -Body $json -TimeoutSec 10
    } catch {
        throw "Compiled smoke API action '$($Body.action)' failed: $($_.ErrorDetails.Message)"
    }
}

function Get-FreePort {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    return [string]$port
}

function Test-PackagedServer([string]$File, [string]$DataDir) {
    $port = Get-FreePort
    $info = New-SmokeProcessInfo $File '' $DataDir $port
    $info.RedirectStandardOutput = $false
    $info.RedirectStandardError = $false
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $info
    [void]$process.Start()
    $baseUrl = "http://127.0.0.1:$port"
    $ready = $false
    try {
        for ($i = 0; $i -lt 40; $i++) {
            if ($process.HasExited) { break }
            try {
                $page = Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/" -TimeoutSec 2
                $logo = Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/img/acms-logo.svg" -TimeoutSec 2
                $config = Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/api/config" -TimeoutSec 2
                $meta = Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/api/acms/meta" -TimeoutSec 2
                if ($page.StatusCode -eq 200 -and $logo.StatusCode -eq 200 -and
                    $config.StatusCode -eq 200 -and $meta.StatusCode -eq 200) {
                    $ready = $true
                    break
                }
            } catch {
                Start-Sleep -Milliseconds 500
            }
        }
        if (-not $ready) {
            throw 'The packaged server failed its isolated HTTP smoke check.'
        }
        $fresh = ConvertFrom-Json $config.Content
        if ($fresh.configured -or $fresh.exists -or $fresh.version -ne $Version) {
            throw 'The compiled release did not start with fresh workbook setup and the reserved version.'
        }
        $columns = Invoke-SmokeApi "$baseUrl/api/action" @{ action = 'newColumns' }
        $null = Invoke-SmokeApi "$baseUrl/api/action" @{
            action = 'createWorkbook'; path = (Join-Path $DataDir '.acms-release-smoke.xlsx'); columns = $columns.columns
        }
        $client = Invoke-SmokeApi "$baseUrl/api/action" @{
            action = 'acms.save'; entity = 'clients'
            values = @{ clientType = 'Individual'; name = 'Compiled Release Smoke Client'; conflictCheck = 'Cleared' }
        }
        if (-not $client.id) { throw 'The compiled ACMS client CRUD request returned no record ID.' }

        $textDocument = Invoke-SmokeApi "$baseUrl/api/action" @{
            action = 'acms.save'; entity = 'documents'
            values = @{ title = 'Release smoke text'; category = 'Other'; filePath = (Join-Path $DataDir '.acms-release-smoke.txt') }
        }
        $textResult = Invoke-SmokeApi "$baseUrl/api/action" @{ action = 'acms.docText'; id = $textDocument.id }
        if ($textResult.text -notlike '*document extraction check*') {
            throw 'The compiled ACMS document-text endpoint did not extract the isolated text file.'
        }

        $pdfDocument = Invoke-SmokeApi "$baseUrl/api/action" @{
            action = 'acms.save'; entity = 'documents'
            values = @{ title = 'Release smoke PDF'; category = 'Other'; filePath = (Join-Path $DataDir '.acms-release-smoke.pdf') }
        }
        $pdfResult = Invoke-SmokeApi "$baseUrl/api/action" @{ action = 'acms.docText'; id = $pdfDocument.id; ocr = $false }
        if ($null -eq $pdfResult.text) { throw 'The compiled ACMS PDF text extractor did not return a result.' }

        $data = Invoke-RestMethod -UseBasicParsing -Uri "$baseUrl/api/acms/data" -TimeoutSec 10
        $metaData = Invoke-RestMethod -UseBasicParsing -Uri "$baseUrl/api/acms/meta" -TimeoutSec 10
        $savedClient = @($data.db.clients | Where-Object { $_.clientId -eq $client.id })
        if ($savedClient.Count -ne 1) { throw 'The client CRUD record could not be read back from the Excel workbook.' }
        if (-not $metaData.ocr.windows) { throw 'The bundled application did not report native Windows OCR support.' }
        if (@($data.db.documents).Count -lt 2) { throw 'The ACMS document records could not be read back from the workbook.' }
    } finally {
        Stop-SmokeProcessTree $process.Id
        if (-not $process.WaitForExit(10000)) { throw 'The isolated packaged server could not be stopped.' }
    }
}

Write-Host "Building $Name"
if (-not (Test-Path -LiteralPath $Spec -PathType Leaf)) { throw "Missing PyInstaller spec: $Spec" }
foreach ($required in @($License, $Notice)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Required release notice is missing: $required" }
}
& python -m PyInstaller --version *> $null
if ($LASTEXITCODE -ne 0) {
    throw 'PyInstaller is missing. Install the build dependencies with: python -m pip install -r requirements-build.txt'
}

New-Item -ItemType Directory -Force $Dist, $PyDist | Out-Null
Stop-StaleSmokeProcesses (Join-Path $SmokeRoot 'ACMS.exe')
Remove-ExactPath $Stage
Remove-ExactPath $Zip
Remove-ExactPath $SmokeRoot
Remove-ExactPath $PyWork
Remove-ExactPath $Executable

$Verified = $false
try {
    & python -m PyInstaller --noconfirm --clean --log-level WARN --distpath $PyDist --workpath $PyWork $Spec
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed with exit code $LASTEXITCODE." }
    if (-not (Test-Path -LiteralPath $Executable -PathType Leaf)) { throw 'PyInstaller did not produce ACMS.exe.' }

    New-Item -ItemType Directory -Force $Stage | Out-Null
    Copy-Item -LiteralPath $Executable -Destination (Join-Path $Stage 'ACMS.exe')
    Copy-Item -LiteralPath $License -Destination (Join-Path $Stage 'LICENSE')
    Copy-Item -LiteralPath $Notice -Destination (Join-Path $Stage 'NOTICE')
    & python (Join-Path $App 'scripts\collect_release_licenses.py') (Join-Path $Stage 'THIRD_PARTY_LICENSES.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Could not collect licenses for packaged third-party runtime components.' }

    $expected = @('ACMS.exe', 'LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES.txt')
    $staged = @(Get-ChildItem -LiteralPath $Stage -File | ForEach-Object { $_.Name } | Sort-Object)
    if (Compare-Object $expected $staged) { throw "Unexpected files found in the release staging directory: $($staged -join ', ')" }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($Stage, $Zip, [IO.Compression.CompressionLevel]::Optimal, $false)
    $archive = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        $entries = @($archive.Entries | ForEach-Object { $_.FullName } | Sort-Object)
        if (Compare-Object $expected $entries) { throw "The ZIP has unexpected entries: $($entries -join ', ')" }
        if ($entries | Where-Object { $_ -match '\.(py|pyc|js|spec|json)$' }) {
            throw 'The ZIP contains loose source or project files.'
        }
    } finally {
        $archive.Dispose()
    }

    [IO.Compression.ZipFile]::ExtractToDirectory($Zip, $SmokeRoot)
    $smokeData = Join-Path $SmokeRoot 'isolated-user-data'
    Invoke-ReleaseSmoke (Join-Path $SmokeRoot 'ACMS.exe') $smokeData '--release-smoke' 'ACMS_RELEASE_SMOKE_PREPARED'
    Test-PackagedServer (Join-Path $SmokeRoot 'ACMS.exe') $smokeData
    Invoke-ReleaseSmoke (Join-Path $SmokeRoot 'ACMS.exe') $smokeData '--release-smoke-verify' 'ACMS_RELEASE_SMOKE_VERIFY_OK'

    if (Get-ChildItem -LiteralPath $smokeData -Filter '.acms-release-smoke.json' -Recurse -ErrorAction SilentlyContinue) {
        throw 'The executable left its smoke-test probe in user data.'
    }
    $Verified = $true
} finally {
    Remove-ExactPath $Stage
    Remove-ExactPath $SmokeRoot
    Remove-ExactPath $PyWork
    Remove-ExactPath $Executable
    if ((Test-Path -LiteralPath $PyDist) -and @(Get-ChildItem -LiteralPath $PyDist -Force).Count -eq 0) {
        Remove-ExactPath $PyDist
    }
    if ((Test-Path -LiteralPath $BuildRoot) -and @(Get-ChildItem -LiteralPath $BuildRoot -Force).Count -eq 0) {
        Remove-ExactPath $BuildRoot
    }
    if (-not $Verified) { Remove-ExactPath $Zip }
}

$size = (Get-Item -LiteralPath $Zip).Length / 1MB
Write-Host ("Done: {0} ({1:N1} MB)" -f $Zip, $size)
Write-Host 'The ZIP contains ACMS.exe and required license notices; CRUD, Excel persistence, and document smoke tests ran without Python on PATH.'
} finally {
    $BuildLock.Dispose()
    Remove-Item -LiteralPath $BuildLockPath -Force
}
