# ORQESTRA - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
# Startup window opened by Start_Today_Dashboard.bat. It checks every requirement (tick = passed, cross = failed),
# offers a fix for what is missing, starts the ORQESTRA server only when everything passed, opens the default browser
# and lets the user stop the server again.
#
#   powershell -ExecutionPolicy Bypass -STA -File .\scripts\start_orqestra.ps1          # the startup window
#   powershell -ExecutionPolicy Bypass -File .\scripts\start_orqestra.ps1 -Check        # checks only, JSON on stdout
#   powershell -ExecutionPolicy Bypass -File .\scripts\start_orqestra.ps1 -InstallPython  # install ORQESTRA's Python, no window
#   powershell -ExecutionPolicy Bypass -File .\scripts\start_orqestra.ps1 -SavePackages   # fill runtime\ (shipped Python;
#                                                                                           # scripts\build_release.ps1 does this)
# The release package ships Python in runtime\; first start installs it into Python\ next to the launcher.
# If that fails, an independently installed Python can be used instead.
# Options:
#   -MinFreeGB 2      free space required on the drive that holds ORQESTRA
# Environment:
#   ORQESTRA_PYTHON_DIR   Python folder for this run (overrides the saved choice; used by the tests)
param([switch]$Check, [switch]$InstallPython, [switch]$SavePackages, [double]$MinFreeGB = 2)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Port = if ($env:TODAY_DASHBOARD_PORT) { [int]$env:TODAY_DASHBOARD_PORT } else { 8765 }  # same switch as the app
$Url = "http://127.0.0.1:$Port"
$OpenBrowser = $env:TODAY_DASHBOARD_NO_BROWSER -ne '1'
$PythonVersion = '3.12.8'
$SettingsFile = Join-Path $App 'launcher.json'
$DefaultPythonDir = Join-Path $App 'Python'
function Get-PythonDir {
    if ($env:ORQESTRA_PYTHON_DIR) { return $env:ORQESTRA_PYTHON_DIR }
    try { $saved = (Get-Content -LiteralPath $SettingsFile -Raw | ConvertFrom-Json).pythonDir; if ($saved) { return $saved } } catch {}
    $DefaultPythonDir
}
$PortableRoot = Get-PythonDir
$LogDir = Join-Path $env:TEMP 'ORQESTRA'
$OfflineDir = Join-Path $App 'runtime'             # shipped Python + packages (release package; -SavePackages fills it)
# Backup package source for checkouts without runtime\, kept in the ORQESTRA folder (git-ignored - company specific):
$MirrorFile = Join-Path $App 'orqestra_package_index.txt'   # the company's Python package mirror ("Set package mirror")
$TICK = [string][char]0x2714
$CROSS = [string][char]0x2718

$script:Python = $null           # python.exe that passed the check
$script:ServerPid = $null        # process serving ORQESTRA (started here or already running)
$script:Attempted = $false       # Continue was pressed at least once
$script:InstallPackages = -not $Check
$script:RuntimeInstallFailed = $false

function Wait-UI([int]$Milliseconds = 100) {
    [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds $Milliseconds
}

function Invoke-Hidden([string]$Exe, [string]$Arguments, [int]$TimeoutSec = 60) {
    # Runs a program without a window and returns its exit code and output, keeping the window responsive meanwhile.
    New-Item -ItemType Directory -Force $LogDir | Out-Null
    $id = [guid]::NewGuid().ToString('N')
    $out = Join-Path $LogDir "$id.out"; $err = Join-Path $LogDir "$id.err"
    $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $App -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError $err
    $null = $p.Handle  # keeps the exit code available after the process ends
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while (-not $p.HasExited) {
        if ((Get-Date) -gt $deadline) { try { $p.Kill() } catch {}; break }
        Wait-UI
    }
    $text = "$(Get-Content $out -Raw -ErrorAction SilentlyContinue)$(Get-Content $err -Raw -ErrorAction SilentlyContinue)"
    Remove-Item $out, $err -ErrorAction SilentlyContinue
    [pscustomobject]@{ Code = $(if ($p.HasExited) { $p.ExitCode } else { -1 }); Output = $text.Trim() }
}

function New-Result([string]$Id, [string]$Name, [bool]$Ok, [string]$Detail, [string]$Fix = $null) {
    [pscustomobject]@{ id = $Id; name = $Name; ok = $Ok; detail = $Detail; fix = $(if ($Ok) { $null } else { $Fix }) }
}

# ------------------------------------------------------------------------------------------------------------ checks
function Test-WindowsVersion {
    $v = [Environment]::OSVersion.Version
    $label = if ($v.Major -ge 10 -and $v.Build -ge 22000) { 'Windows 11' } elseif ($v.Major -ge 10) { 'Windows 10' } else { "Windows $($v.Major).$($v.Minor)" }
    New-Result 'windows' 'Windows 10 or later' ($v.Major -ge 10) "$label (build $($v.Build))"
}

function Test-DiskSpace {
    $name = "Free disk space ($MinFreeGB GB)"
    try {
        $drive = New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($App))
        $free = $drive.AvailableFreeSpace / 1GB
        $ok = $free -ge $MinFreeGB
        $detail = '{0:N1} GB free on drive {1}' -f $free, $drive.Name.TrimEnd('\')
        if (-not $ok) { $detail += " - at least $MinFreeGB GB needed" }
        New-Result 'disk' $name $ok $detail 'space'
    } catch {
        New-Result 'disk' $name $true 'network folder - free space not checked'
    }
}

function Test-Spreadsheet {
    # Any desktop spreadsheet app works; with Microsoft Excel ORQESTRA can also edit a workbook while it is open.
    $found = @()
    $curVer = (Get-ItemProperty 'Registry::HKEY_CLASSES_ROOT\Excel.Application\CurVer' -ErrorAction SilentlyContinue).'(default)'
    $exe = foreach ($key in 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\excel.exe',
                            'Registry::HKEY_CURRENT_USER\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\excel.exe') {
        $path = (Get-ItemProperty $key -ErrorAction SilentlyContinue).'(default)'
        if ($path) { $path.Trim('"') }
    }
    $exe = @($exe | Where-Object { Test-Path $_ }) | Select-Object -First 1
    if ($exe) { $found += "Microsoft Excel $((Get-Item $exe).VersionInfo.ProductVersion)" }
    elseif ($curVer -match '(\d+)$') { $found += "Microsoft Excel $($Matches[1]).0" }
    elseif ($curVer) { $found += 'Microsoft Excel' }
    $others = [ordered]@{
        'LibreOffice'       = @('LibreOffice\program\scalc.exe')
        'Apache OpenOffice' = @('OpenOffice 4\program\scalc.exe')
        'ONLYOFFICE'        = @('ONLYOFFICE\DesktopEditors\DesktopEditors.exe')
    }
    $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs')) | Where-Object { $_ }
    foreach ($name in $others.Keys) {
        foreach ($root in $roots) {
            if ($others[$name] | Where-Object { Test-Path (Join-Path $root $_) }) { $found += $name; break }
        }
    }
    if (Test-Path (Join-Path $env:LOCALAPPDATA 'Kingsoft\WPS Office')) { $found += 'WPS Office' }
    if (-not $found) {
        return New-Result 'spreadsheet' 'Spreadsheet app' $false 'none found - Microsoft Excel, LibreOffice or another spreadsheet app is needed' 'spreadsheet'
    }
    New-Result 'spreadsheet' 'Spreadsheet app' $true ($found -join ', ')
}

function Get-Arch {
    $machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    switch ($machine) { 'ARM64' { 'arm64' } 'x86' { 'win32' } default { 'amd64' } }
}

function Get-RuntimeId([string]$Arch) {
    # Identifies the shipped runtime (its files), so an updated ORQESTRA package re-installs its Python automatically.
    'python-' + $PythonVersion + '|' + ((Get-ChildItem $OfflineDir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "*$Arch*" -or $_.Name -like '*-none-any.whl' } | Sort-Object Name |
        ForEach-Object { "$($_.Name):$($_.Length)" }) -join '|')
}

function Test-RuntimeInstallNeeded {
    # True when runtime\ ships Python for this PC and the Python folder does not hold exactly that one yet.
    $arch = Get-Arch
    if (-not (Test-OfflineBundle $arch)) { return $false }
    $marker = Join-Path $PortableRoot 'orqestra_runtime.txt'
    -not (Test-Path (Join-Path $PortableRoot 'python.exe')) -or -not (Test-Path $marker) -or
        (Get-Content -LiteralPath $marker -Raw).Trim() -ne (Get-RuntimeId $arch)
}

function Test-Python {
    $script:Python = $null
    if ($script:RuntimeInstallFailed) {
        $paths = @($env:Path, [Environment]::GetEnvironmentVariable('Path', 'User'),
            [Environment]::GetEnvironmentVariable('Path', 'Machine')) -join ';'
        $candidates = @()
        foreach ($dir in ($paths -split ';' | Where-Object { $_ -and $_ -notlike '*\WindowsApps*' })) {
            foreach ($name in 'python.exe', 'python3.exe', 'py.exe') {
                $candidate = Join-Path ([Environment]::ExpandEnvironmentVariables($dir.Trim('"'))) $name
                if ((Test-Path -LiteralPath $candidate) -and
                    -not $candidate.StartsWith($PortableRoot.TrimEnd('\') + '\', 'OrdinalIgnoreCase')) {
                    $candidates += $candidate
                }
            }
        }
        foreach ($key in 'Registry::HKEY_CURRENT_USER\Software\Python\PythonCore\*\InstallPath',
                         'Registry::HKEY_LOCAL_MACHINE\Software\Python\PythonCore\*\InstallPath',
                         'Registry::HKEY_LOCAL_MACHINE\Software\WOW6432Node\Python\PythonCore\*\InstallPath') {
            foreach ($install in @(Get-ItemProperty $key -ErrorAction SilentlyContinue)) {
                if ($install.ExecutablePath) { $candidates += $install.ExecutablePath }
                elseif ($install.'(default)') { $candidates += Join-Path $install.'(default)' 'python.exe' }
            }
        }
        foreach ($candidate in ($candidates | Select-Object -Unique)) {
            if (-not (Test-Path -LiteralPath $candidate) -or
                $candidate.StartsWith($PortableRoot.TrimEnd('\') + '\', 'OrdinalIgnoreCase')) { continue }
            $prefix = if ([IO.Path]::GetFileName($candidate) -eq 'py.exe') { '-3 ' } else { '' }
            try {
                $r = Invoke-Hidden $candidate ($prefix + '-c "import sys;print(sys.executable);print(sys.version.split()[0]);sys.exit(sys.version_info<(3,8))"') 20
                $lines = @($r.Output -split "`r?`n" | Where-Object { $_.Trim() })
                if ($r.Code -eq 0 -and $lines.Count -ge 2 -and (Test-Path -LiteralPath $lines[0]) -and
                    -not $lines[0].StartsWith($PortableRoot.TrimEnd('\') + '\', 'OrdinalIgnoreCase')) {
                    $script:Python = $lines[0].Trim()
                    return New-Result 'python' 'Python 3.8 or newer' $true "Python $($lines[1]) - $script:Python"
                }
            } catch { Write-Host "Python check failed for ${candidate}: $($_.Exception.Message)" }
        }
        return New-Result 'python' 'Python 3.8 or newer' $false 'No working external Python found; install one and restart the launcher.' 'python'
    }
    $name = 'ORQESTRA Python'
    $exe = Join-Path $PortableRoot 'python.exe'
    if (-not (Test-Path $exe)) {
        $how = if (Test-OfflineBundle (Get-Arch)) { 'not installed yet - it is installed from the ORQESTRA package' } else { 'not installed' }
        return New-Result 'python' $name $false "$how ($PortableRoot)" 'python'
    }
    $r = Invoke-Hidden $exe '-s -c "import sys;print(sys.version.split()[0]);sys.exit(sys.version_info<(3,8))"' 20
    if ($r.Code -ne 0) { return New-Result 'python' $name $false "the Python in $PortableRoot does not work - reinstall it" 'python' }
    $script:Python = $exe
    New-Result 'python' $name $true "Python $($r.Output) - $PortableRoot"
}

function Test-Packages {
    $name = 'Python packages'
    if (-not $script:Python) { return New-Result 'packages' $name $false 'waiting for Python' }
    # -s: only the packages inside ORQESTRA's Python count (not per-user ones); a broken set is fixed by reinstalling it.
    $args = if ($script:RuntimeInstallFailed) { '"scripts\check_prerequisites.py"' } else { '-s "scripts\check_prerequisites.py"' }
    $r = Invoke-Hidden $script:Python $args 120
    $missing = @($r.Output -split "`r?`n" | Where-Object { $_.StartsWith('[MISSING]') } | ForEach-Object { $_.Substring(9).Trim() })
    if ($r.Code -eq 0) { return New-Result 'packages' $name $true 'openpyxl, pywin32 and file dialogs ready' }
    $detail = if ($missing) { ($missing -join '; ') } else { "check failed: $($r.Output)" }
    if ($detail.Length -gt 160) { $detail = $detail.Substring(0, 157) + '...' }
    $fix = if ($script:RuntimeInstallFailed) { 'external-packages' } else { 'python' }
    New-Result 'packages' $name $false $detail $fix
}

function Test-AppFiles {
    $missing = @('today_dashboard.py', 'dashboard\server.py', 'static\index.html', 'requirements.txt' |
        Where-Object { -not (Test-Path (Join-Path $App $_)) })
    if ($missing) { return New-Result 'files' 'Application files' $false "missing: $($missing -join ', ')" 'files' }
    try {
        $probe = Join-Path $App '.orqestra_write_test'
        [IO.File]::WriteAllText($probe, ''); Remove-Item $probe
    } catch {
        return New-Result 'files' 'Application files' $false 'the ORQESTRA folder is read-only' 'files'
    }
    New-Result 'files' 'Application files' $true 'complete and writable'
}

function Test-Port {
    $name = "Port $Port"
    $conn = $null
    try { $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1 } catch {}
    if (-not $conn) { return New-Result 'port' $name $true 'free' }
    try {
        $cfg = Invoke-RestMethod "$Url/api/config" -TimeoutSec 5
        if ($null -ne $cfg.PSObject.Properties['configured']) {
            $script:ServerPid = $conn.OwningProcess
            return New-Result 'port' $name $true "ORQESTRA is already running (process $($conn.OwningProcess))"
        }
    } catch {}
    $owner = (Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    New-Result 'port' $name $false "in use by $owner (process $($conn.OwningProcess))" 'port'
}

# ------------------------------------------------------------------------------------- downloads and no-admin Python
$script:Step = { param($Text) Write-Host $Text }   # a numbered install step (the window shows it in its console)
$script:Progress = { param($Text) }                 # transient progress, e.g. download size (the window's status line)

function New-WebClient {
    # Downloads the way Windows connects: system proxy and the signed-in user's proxy credentials included.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $client = New-Object Net.WebClient
    $client.Proxy = [Net.WebRequest]::GetSystemWebProxy()
    $client.Proxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials
    $client.Headers['User-Agent'] = 'ORQESTRA-launcher'
    $client
}

function Save-Download([string]$Uri, [string]$Path, [string]$Sha256) {
    $task = (New-WebClient).DownloadFileTaskAsync($Uri, $Path)
    $shown = [datetime]::MinValue
    while (-not $task.IsCompleted) {
        if ((Test-Path $Path) -and ((Get-Date) - $shown).TotalMilliseconds -ge 400) {
            & $script:Progress ('Downloading {0} ... {1:N1} MB' -f (Split-Path $Uri -Leaf), ((Get-Item $Path).Length / 1MB))
            $shown = Get-Date
        }
        Wait-UI 150
    }
    if ($task.IsFaulted) { throw "Download failed ($Uri): $($task.Exception.InnerException.Message)" }
    if ($Sha256 -and (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256.ToUpperInvariant()) {
        Remove-Item -LiteralPath $Path -ErrorAction SilentlyContinue
        throw "Download of $(Split-Path $Uri -Leaf) was corrupted (checksum mismatch)"
    }
}

function Get-ProxyUrl {
    # The proxy Windows uses for pypi.org, for programs such as pip that only read the HTTPS_PROXY variable.
    try {
        $target = [Uri]'https://pypi.org/'
        $proxy = [Net.WebRequest]::GetSystemWebProxy().GetProxy($target)
        if ($proxy -and $proxy.Host -ne $target.Host) { return $proxy.GetLeftPart('Authority') }
    } catch {}
    $null
}

function Invoke-WithProxy([scriptblock]$Action) {
    $saved = @{ HTTPS_PROXY = $env:HTTPS_PROXY; HTTP_PROXY = $env:HTTP_PROXY }
    $proxy = Get-ProxyUrl
    if ($proxy -and -not $env:HTTPS_PROXY) { $env:HTTPS_PROXY = $proxy; if (-not $env:HTTP_PROXY) { $env:HTTP_PROXY = $proxy } }
    try { & $Action } finally { $env:HTTPS_PROXY = $saved.HTTPS_PROXY; $env:HTTP_PROXY = $saved.HTTP_PROXY }
}

function Get-WheelTags([string]$Arch) {
    $cp = 'cp' + (($PythonVersion -split '\.')[0..1] -join '')
    $platform = @{ amd64 = 'win_amd64'; win32 = 'win32'; arm64 = 'win_arm64' }[$Arch]
    @('py3-none-any', 'py2.py3-none-any', "$cp-$cp-$platform", "$cp-abi3-$platform")
}

function Get-IndexCandidates {
    # Every package index to try, in order: the ones pip is configured with (companies that block pypi.org point pip
    # at their own mirror), the mirror saved for ORQESTRA in its folder ("Set package mirror"), then pypi.org.
    $list = New-Object System.Collections.Generic.List[string]
    $add = { param($Url) $u = "$Url".Trim().TrimEnd('/'); if ($u -match '^https?://' -and -not $list.Contains($u)) { $list.Add($u) } }
    & $add $env:PIP_INDEX_URL
    foreach ($file in (Join-Path $env:APPDATA 'pip\pip.ini'), (Join-Path $env:USERPROFILE 'pip\pip.ini'), (Join-Path $env:ProgramData 'pip\pip.ini')) {
        if (-not (Test-Path -LiteralPath $file)) { continue }
        foreach ($line in Get-Content -LiteralPath $file) { if ($line -match '^\s*index-url\s*=\s*(\S+)') { & $add $Matches[1] } }
    }
    if (Test-Path -LiteralPath $MirrorFile) {
        Get-Content -LiteralPath $MirrorFile | Where-Object { $_ -notmatch '^\s*#' } | ForEach-Object { & $add $_ }
    }
    & $add 'https://pypi.org/simple'
    $list.ToArray()   # one address per pipeline item, so callers can loop over them
}

function Test-OfflineBundle([string]$Arch) {
    # True when runtime\ (shipped with the release package) holds Python and every package for this PC.
    $platform = (Get-WheelTags $Arch)[2]
    (Test-Path (Join-Path $OfflineDir "python-$PythonVersion-embed-$Arch.zip")) -and
        @('pip-*.whl', 'openpyxl-*.whl', 'et_xmlfile-*.whl', "pywin32-*-$platform.whl" |
            Where-Object { -not (Get-ChildItem $OfflineDir -Filter $_ -ErrorAction SilentlyContinue) }).Count -eq 0
}

function Get-PackageWheels([string]$Folder, [string]$Arch, [string]$Index) {
    # pip and every package ORQESTRA needs (openpyxl with its only dependency et-xmlfile, pywin32), as wheel files,
    # so pip can install them without connecting to the internet itself. Reads the index's standard "simple" pages.
    $tags = Get-WheelTags $Arch
    $client = New-WebClient
    foreach ($package in 'pip', 'openpyxl', 'et-xmlfile', 'pywin32') {
        $page = [Uri]"$Index/$package/"
        try { $html = $client.DownloadString($page) }
        catch { throw "the package index $Index could not be reached ($($_.Exception.InnerException.Message))" }
        $best = $null
        foreach ($link in [regex]::Matches($html, '<a\s[^>]*?href="([^"]+)"[^>]*>\s*([^<]+?)\s*</a>')) {
            $file = $link.Groups[2].Value
            if (-not @($tags | Where-Object { $file.EndsWith("-$_.whl") }).Count) { continue }
            $text = ($file -split '-')[1]
            if ($text -notmatch '\.') { $text += '.0' }
            $version = $null
            if (-not [version]::TryParse($text, [ref]$version)) { continue }   # also skips pre-releases such as 25.0b1
            if (-not $best -or $version -gt $best.Version) {
                $best = @{ Version = $version; File = $file; Href = [Net.WebUtility]::HtmlDecode($link.Groups[1].Value) }
            }
        }
        if (-not $best) { throw "$Index has no Windows package of $package for Python $PythonVersion" }
        $url = New-Object Uri($page, $best.Href)
        $sha = if ($url.Fragment -match 'sha256=([0-9a-fA-F]{64})') { $Matches[1] } else { $null }
        Save-Download $url.GetLeftPart('Query') (Join-Path $Folder $best.File) $sha
    }
}

function Install-PythonCore {
    # Installs ORQESTRA's Python into $PortableRoot with pip and the packages: from runtime\ when the package ships it,
    # otherwise downloaded. Throws with the log path on failure.
    $arch = Get-Arch
    New-Item -ItemType Directory -Force $LogDir | Out-Null
    $log = Join-Path $LogDir ('python_install_{0:yyyyMMdd_HHmmss}.log' -f (Get-Date))
    $work = Join-Path $LogDir ('python-setup-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force $work | Out-Null
    $requirements = Join-Path $App 'requirements.txt'
    function Write-Log([string]$Title, $Result) {
        Add-Content -LiteralPath $log -Encoding UTF8 -Value "===== $Title (exit code $($Result.Code))`r`n$($Result.Output)`r`n"
    }
    function Get-LastLine($Result) { @($Result.Output -split "`r?`n" | Where-Object { $_.Trim() })[-1] }

    try {
    if (Test-Path $PortableRoot) {
        $targetPath = [IO.Path]::GetFullPath($PortableRoot).TrimEnd('\') + '\'
        $appPath = [IO.Path]::GetFullPath($App).TrimEnd('\') + '\'
        if ($appPath.StartsWith($targetPath, 'OrdinalIgnoreCase')) { throw 'Cannot replace the application folder or its parent.' }
        if (Test-Path (Join-Path $PortableRoot 'orqestra_runtime.txt')) { Remove-Item -LiteralPath $PortableRoot -Recurse -Force }
        elseif (Get-ChildItem $PortableRoot -Force) { throw "$PortableRoot is not empty and is not an ORQESTRA-managed Python folder; choose an empty folder." }
    }
    $bundle = Test-OfflineBundle $arch
    $zip = Join-Path $work "python-$PythonVersion-embed-$arch.zip"
    if (Test-Path -LiteralPath (Join-Path $OfflineDir "python-$PythonVersion-embed-$arch.zip")) {
        & $script:Step "  1/5 Using Python $PythonVersion ($arch) from $OfflineDir"
        Copy-Item (Join-Path $OfflineDir "python-$PythonVersion-embed-$arch.zip") $zip
    } else {
        & $script:Step "  1/5 Downloading Python $PythonVersion ($arch)"
        Save-Download "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-$arch.zip" $zip
    }
    & $script:Step "  2/5 Unzipping into $PortableRoot"
    & $script:Progress 'Unzipping Python...'
    New-Item -ItemType Directory -Force $PortableRoot | Out-Null
    Set-Content -LiteralPath (Join-Path $PortableRoot 'orqestra_runtime.txt') -Encoding Ascii -Value 'installation incomplete'
    Expand-Archive -LiteralPath $zip -DestinationPath $PortableRoot -Force
    $pth = Get-ChildItem $PortableRoot -Filter 'python*._pth' | Select-Object -First 1
    (Get-Content $pth.FullName) -replace '^#\s*import site', 'import site' | Set-Content $pth.FullName -Encoding Ascii
    $exe = Join-Path $PortableRoot 'python.exe'

    # pip cannot use a proxy that needs the Windows sign-in, so the packages are downloaded here and installed offline:
    # from runtime\ when the package ships it, otherwise from the first package index that answers.
    $offline = $false; $tried = @()
    if ($bundle) {
        & $script:Step "  3/5 Using pip, openpyxl and pywin32 from $OfflineDir"
        Copy-Item (Join-Path $OfflineDir '*.whl') $work
        $offline = $true
    } else {
        & $script:Step '  3/5 Downloading pip, openpyxl and pywin32'
        foreach ($index in Get-IndexCandidates) {
            try {
                Get-ChildItem $work -Filter '*.whl' | Remove-Item
                Get-PackageWheels $work $arch $index
                Add-Content -LiteralPath $log -Value "Packages downloaded from $index`r`n"
                $offline = $true; break
            } catch {
                $tried += "$index $($_.Exception.Message -replace '^the package index \S+ could not be reached ', '')"
                Add-Content -LiteralPath $log -Value "Package download from $index failed: $($_.Exception.Message)`r`n"
                & $script:Step "      $index - not reachable, trying the next package source"
            }
        }
    }
    & $script:Step '  4/5 Installing pip and the packages'
    & $script:Progress 'Installing pip and the Python packages...'
    $savedUser = $env:PIP_USER
    $env:PIP_USER = '0'   # into ORQESTRA's own Python (python -s below also ignores per-user packages), even with "user = true" in pip.ini
    try {
        if ($offline) {
            # pip only updates itself on Windows when started as "python -m pip", so unpack it into site-packages first.
            $pipWheel = Get-ChildItem $work -Filter 'pip-*.whl' | Sort-Object Name | Select-Object -Last 1
            $sitePackages = Join-Path $PortableRoot 'Lib\site-packages'
            New-Item -ItemType Directory -Force $sitePackages | Out-Null
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [IO.Compression.ZipFile]::ExtractToDirectory($pipWheel.FullName, $sitePackages)
            $r = Invoke-Hidden $exe "-s -m pip install --no-index --find-links `"$work`" --no-warn-script-location pip -r `"$requirements`"" 600
            Write-Log 'pip install from the downloaded packages' $r
            if ($r.Code -ne 0) {
                if ($bundle) { throw "Installing the shipped Python packages failed. Full log: $log" }
                $offline = $false; & $script:Step '      offline install failed - pip will try to download the packages itself'
            }
        }
        if (-not $offline) {
            $r = Invoke-WithProxy {
                $getPip = Join-Path $work 'get-pip.py'
                Save-Download 'https://bootstrap.pypa.io/get-pip.py' $getPip
                $first = Invoke-Hidden $exe "-s `"$getPip`" --no-warn-script-location --retries 2 --timeout 20" 600
                Write-Log 'get-pip.py' $first
                if ($first.Code -ne 0) { return $first }
                $second = Invoke-Hidden $exe "-s -m pip install --no-warn-script-location --retries 2 --timeout 20 -r `"$requirements`"" 900
                Write-Log 'pip install' $second
                $second
            }
            if ($r.Code -ne 0) {
                $why = if ($tried) { 'no package source could be reached: ' + ($tried -join '; ') } else { Get-LastLine $r }
                throw ("pip and the packages could not be installed - $why.`n" +
                    "Backup plans: (1) press 'Set package mirror' and enter your company's Python package mirror (on a PC where " +
                    "ORQESTRA works it is the index-url in %ProgramData%\pip\pip.ini or orqestra_package_index.txt in the ORQESTRA folder); " +
                    "(2) on such a PC run 'scripts\start_orqestra.ps1 -SavePackages' and copy the runtime folder into this " +
                    "ORQESTRA folder - then no internet is needed at all. Full log: $log")
            }
        }
    } finally { $env:PIP_USER = $savedUser }
    $runtimeId = if ($bundle) { Get-RuntimeId $arch } else { "download-$PythonVersion" }
    Set-Content -LiteralPath (Join-Path $PortableRoot 'orqestra_runtime.txt') -Encoding Ascii -Value $runtimeId
    & $script:Step "  5/5 Python is ready in $PortableRoot"
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Save-OfflinePackages {
    # Fills runtime\ with Python and every package (64-bit Intel/AMD and ARM Windows), so other PCs can install
    # ORQESTRA's Python without any download. Also saves the working package mirror to orqestra_package_index.txt.
    New-Item -ItemType Directory -Force $OfflineDir | Out-Null
    $candidates = @(Get-IndexCandidates)
    foreach ($arch in 'amd64', 'arm64') {
        Write-Host "Windows $arch"
        $zip = Join-Path $OfflineDir "python-$PythonVersion-embed-$arch.zip"
        if (-not (Test-Path $zip)) {
            Write-Host "  Downloading Python $PythonVersion"
            Save-Download "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-$arch.zip" $zip
        }
        $saved = $false
        foreach ($index in $candidates) {
            try {
                Write-Host "  Downloading pip, openpyxl and pywin32 from $index"
                Get-PackageWheels $OfflineDir $arch $index
                $saved = $true
                if ($index -notlike 'https://pypi.org/*') {
                    Set-Content -LiteralPath $MirrorFile -Encoding Ascii -Value @('# Python package mirror used by ORQESTRA (see docs\user-guide\SETUP_README.txt)', $index)
                }
                break
            } catch { Write-Host "    not reachable: $($_.Exception.Message)" }
        }
        if (-not $saved) { throw "no package source could be reached: $($candidates -join ', ')" }
        if (-not (Test-OfflineBundle $arch)) { throw "runtime is incomplete for Windows $arch" }
    }
    Set-Content -LiteralPath (Join-Path $OfflineDir 'README.txt') -Encoding Ascii -Value @(
        'Python and the packages ORQESTRA needs, shipped with the ORQESTRA package (made with scripts\build_release.ps1).',
        'Start_Today_Dashboard.bat installs ORQESTRA''s own Python from here - no download, no admin rights.')
}

$Tests = @(
    { Test-WindowsVersion }, { Test-DiskSpace }, { Test-Spreadsheet }, { Test-Python }, { Test-Packages }, { Test-AppFiles }, { Test-Port }
)

if ($Check) {
    $results = @(foreach ($t in $Tests) { & $t })
    ConvertTo-Json -InputObject $results -Compress -Depth 3
    exit $(if (@($results | Where-Object { -not $_.ok }).Count) { 1 } else { 0 })
}

if ($InstallPython) {
    Write-Host "Installing Python $PythonVersion into $PortableRoot - no administrator rights needed"
    try { Install-PythonCore; Write-Host "Python $PythonVersion is ready."; exit 0 }
    catch { Write-Host "FAILED: $($_.Exception.Message)"; exit 1 }
}

if ($SavePackages) {
    Write-Host "Saving Python $PythonVersion and ORQESTRA's packages into $OfflineDir"
    try {
        Save-OfflinePackages
        Write-Host "Done. Copy the ORQESTRA folder (with runtime and orqestra_package_index.txt) to the other PC."
        exit 0
    } catch { Write-Host "FAILED: $($_.Exception.Message)"; exit 1 }
}

# ------------------------------------------------------------------------------------------------------------ window
function Color([string]$Hex) { [System.Drawing.ColorTranslator]::FromHtml($Hex) }
$Hints = @{
    windows  = 'ORQESTRA needs Windows 10 or later.'
    disk     = "Press 'Free up disk space' and clear at least $MinFreeGB GB on the drive, then press Continue."
    spreadsheet = "Press 'Install MS Office' (or 'Get LibreOffice' - free), install a spreadsheet app, then press Continue."
    python   = "Press 'Install Python (no admin)' to install ORQESTRA's own Python $PythonVersion into $PortableRoot ('Python folder...' changes the folder)."
    packages = "Install the missing packages for your Python, or press 'Install Python (no admin)' to retry the bundled Python."
    files    = 'Copy the complete ORQESTRA folder to a folder you own, then start it again.'
    port     = "Close the program that uses port $Port, then press Continue."
}

[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = 'ORQESTRA - Startup'
$form.ClientSize = New-Object System.Drawing.Size 820, 590
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false
$form.BackColor = Color '#0c2242'
$form.Font = New-Object System.Drawing.Font 'Segoe UI', 10

$header = New-Object System.Windows.Forms.Panel
$header.SetBounds(0, 0, 820, 84); $header.BackColor = Color '#102b50'
$form.Controls.Add($header)
$logoPath = Join-Path $App 'assets\orqestra_logo.png'
$left = 22
if (Test-Path $logoPath) {
    $image = [System.Drawing.Image]::FromFile($logoPath)
    $logo = New-Object System.Windows.Forms.PictureBox
    $logo.SetBounds(22, 14, 56, 56); $logo.SizeMode = 'Zoom'; $logo.Image = $image
    $header.Controls.Add($logo)
    $form.Icon = [System.Drawing.Icon]::FromHandle((New-Object System.Drawing.Bitmap $image).GetHicon())
    $left = 92
}
$title = New-Object System.Windows.Forms.Label
$title.Text = 'ORQESTRA'; $title.ForeColor = [System.Drawing.Color]::White; $title.AutoSize = $true
$title.Font = New-Object System.Drawing.Font 'Segoe UI Semibold', 20
$title.Location = New-Object System.Drawing.Point $left, 10
$header.Controls.Add($title)
$tagline = New-Object System.Windows.Forms.Label
$tagline.Text = 'Orchestrate Your Work. Own Your Outcomes.'; $tagline.ForeColor = Color '#ffca60'; $tagline.AutoSize = $true
$tagline.Location = New-Object System.Drawing.Point ($left + 3), 50
$header.Controls.Add($tagline)
$caption = New-Object System.Windows.Forms.Label
$caption.Text = 'Startup checklist'; $caption.ForeColor = Color '#9fb8d6'; $caption.AutoSize = $true
$caption.Location = New-Object System.Drawing.Point 680, 32
$header.Controls.Add($caption)

$console = New-Object System.Windows.Forms.RichTextBox
$console.SetBounds(20, 100, 780, 330)
$console.BackColor = Color '#08111f'; $console.ForeColor = Color '#d9e8f7'
$console.Font = New-Object System.Drawing.Font 'Consolas', 10.5
$console.BorderStyle = 'None'; $console.ReadOnly = $true; $console.DetectUrls = $false
$form.Controls.Add($console)

$status = New-Object System.Windows.Forms.Label
$status.SetBounds(20, 440, 780, 70)
$status.Font = New-Object System.Drawing.Font 'Segoe UI Semibold', 10.5
$form.Controls.Add($status)

$buttons = New-Object System.Windows.Forms.FlowLayoutPanel
$buttons.SetBounds(20, 520, 780, 52); $buttons.FlowDirection = 'RightToLeft'
$form.Controls.Add($buttons)

function Write-Console([string]$Text, [string]$Hex = '#d9e8f7') {
    $console.SelectionStart = $console.TextLength
    $console.SelectionLength = 0
    $console.SelectionColor = Color $Hex
    $console.SelectedText = $Text
    $console.ScrollToCaret()
    [System.Windows.Forms.Application]::DoEvents()
}

function Write-Check($Result) {
    if ($Result.ok) { Write-Console "  [$TICK] " '#3ccf7e' } else { Write-Console "  [$CROSS] " '#ff6b6b' }
    Write-Console ($Result.name.PadRight(26) + ' ') '#ffffff'
    Write-Console "$($Result.detail)`r`n" $(if ($Result.ok) { '#9fb8d6' } else { '#ffb4b4' })
}

function Set-Status([string]$Text, [string]$Hex) {
    $status.Text = $Text; $status.ForeColor = Color $Hex
    [System.Windows.Forms.Application]::DoEvents()
}

function Set-Buttons([object[]]$Specs) {
    # Specs are listed right to left: the first one is the main action at the far right.
    $buttons.Controls.Clear()
    foreach ($spec in $Specs) {
        $b = New-Object System.Windows.Forms.Button
        $b.Text = $spec.Text; $b.AutoSize = $true; $b.Height = 38; $b.MinimumSize = New-Object System.Drawing.Size 110, 38
        $b.FlatStyle = 'Flat'; $b.FlatAppearance.BorderSize = 0; $b.Cursor = 'Hand'
        $b.BackColor = Color $spec.Back; $b.ForeColor = Color $(if ($spec.Fore) { $spec.Fore } else { '#ffffff' })
        $b.Font = New-Object System.Drawing.Font 'Segoe UI Semibold', 10
        $b.Margin = New-Object System.Windows.Forms.Padding 8, 6, 0, 0
        $b.Add_Click($spec.Action)
        $buttons.Controls.Add($b)
    }
    [System.Windows.Forms.Application]::DoEvents()
}

function Show-Error([string]$Message) {
    [System.Windows.Forms.MessageBox]::Show($form, $Message, 'ORQESTRA - startup failed', 'OK', 'Error') | Out-Null
}

$CloseButton = @{ Text = 'Close'; Back = '#33496a'; Action = { $form.Close() } }
$ContinueButton = @{ Text = 'Continue'; Back = '#f5a623'; Fore = '#0c2242'; Action = { Start-Checks } }
$PythonFolderButton = @{ Text = 'Python folder...'; Back = '#33496a'; Action = { Set-PythonFolder } }

function Start-Checks {
    Set-Buttons @()
    if (-not $script:RuntimeInstallFailed -and (Test-RuntimeInstallNeeded)) { Install-PortablePython -Auto; return }
    $console.Clear()
    Write-Console "ORQESTRA startup checklist`r`n" '#ffca60'
    Write-Console "Folder: $App`r`nPython folder: $PortableRoot`r`n`r`n" '#7f93ad'
    Set-Status 'Checking requirements...' '#ffca60'
    $results = @(foreach ($t in $Tests) { $r = & $t; Write-Check $r; $r })
    $failed = @($results | Where-Object { -not $_.ok })
    Write-Console "`r`n"
    if (-not $failed) {
        if ($script:ServerPid) {
            Write-Console "  ORQESTRA was already running - opening it in your browser.`r`n" '#9fb8d6'
            if ($OpenBrowser) { Start-Process $Url }
            Show-Running
        }
        else { Start-Server }
        return
    }
    foreach ($f in $failed) { Write-Console "  -> $($Hints[$f.id])`r`n" '#ffca60' }
    $names = ($failed | ForEach-Object { $_.name }) -join ', '
    $specs = @($ContinueButton, $CloseButton)
    if ($failed.fix -contains 'python') {
        $specs += @{ Text = 'Install Python (no admin)'; Back = '#2f75b5'; Action = { Install-PortablePython } }
    }
    if ($failed.fix -contains 'external-packages') {
        Write-Console "  -> Install packages for the external Python: `"$script:Python`" -m pip install --user -r `"$App\requirements.txt`"`r`n" '#ffca60'
    }
    $specs += $PythonFolderButton
    if ($failed.fix -contains 'spreadsheet') {
        $specs += @{ Text = 'Get LibreOffice'; Back = '#18a303'; Action = { Start-Process 'https://www.libreoffice.org/download/download-libreoffice/' } }
        $specs += @{ Text = 'Install MS Office'; Back = '#217346'; Action = { Open-OfficeInstall } }
    }
    if ($failed.fix -contains 'space') { $specs += @{ Text = 'Free up disk space'; Back = '#6d5bd0'; Action = { Open-StorageSettings } } }
    Set-Buttons $specs
    if ($script:Attempted) {
        $message = "Startup failed. Still missing: $names. ORQESTRA cannot start until every requirement is ticked."
        Set-Status $message '#ff6b6b'
        Show-Error $message
    } else {
        Set-Status "Action needed: fix the items marked $CROSS, then press Continue." '#ffca60'
    }
    $script:Attempted = $true
}

function Start-Server {
    Set-Status 'Starting ORQESTRA...' '#ffca60'
    New-Item -ItemType Directory -Force $LogDir | Out-Null
    Get-ChildItem $LogDir -Filter 'server_*.log' -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -ErrorAction SilentlyContinue
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $out = Join-Path $LogDir "server_$stamp.log"; $err = Join-Path $LogDir "server_${stamp}_errors.log"
    $env:TODAY_DASHBOARD_NO_BROWSER = '1'   # this window opens the browser once the server answers
    try {
        $args = if ($script:RuntimeInstallFailed) { '"today_dashboard.py"' } else { '-s "today_dashboard.py"' }
        $p = Start-Process -FilePath $script:Python -ArgumentList $args -WorkingDirectory $App -WindowStyle Hidden `
            -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
        $null = $p.Handle
    } finally { if ($OpenBrowser) { Remove-Item Env:\TODAY_DASHBOARD_NO_BROWSER -ErrorAction SilentlyContinue } }
    $up = $false
    $deadline = (Get-Date).AddSeconds(45)
    while (-not $up -and -not $p.HasExited -and (Get-Date) -lt $deadline) {
        try { Invoke-WebRequest $Url -UseBasicParsing -TimeoutSec 2 | Out-Null; $up = $true } catch { Wait-UI 300 }
    }
    if ($up) {
        $script:ServerPid = $p.Id
        Write-Check (New-Result 'server' 'ORQESTRA server' $true "running at $Url (process $($p.Id))")
        if ($OpenBrowser) { Start-Process $Url }
        Show-Running
        return
    }
    if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
    $why = (@(Get-Content $err -ErrorAction SilentlyContinue | Where-Object { $_.Trim() }) | Select-Object -Last 1)
    if (-not $why) { $why = 'it did not answer within 45 seconds' }
    Write-Check (New-Result 'server' 'ORQESTRA server' $false "did not start: $why")
    $message = "Startup failed: the ORQESTRA server did not start ($why). Details: $err"
    Set-Status $message '#ff6b6b'
    Set-Buttons @(@{ Text = 'Try again'; Back = '#f5a623'; Fore = '#0c2242'; Action = { Start-Checks } }, $CloseButton)
    Show-Error $message
}

function Show-Running {
    Set-Status "Application started. ORQESTRA is running at $Url and is open in your default browser." '#3ccf7e'
    Set-Buttons @(
        @{ Text = 'Stop server'; Back = '#c0392b'; Action = { Stop-Server } },
        @{ Text = 'Open in browser'; Back = '#2f75b5'; Action = { Start-Process $Url } },
        $PythonFolderButton)
}

function Stop-Server {
    if ($script:ServerPid) {
        Stop-Process -Id $script:ServerPid -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $script:ServerPid -Timeout 10 -ErrorAction SilentlyContinue
    }
    $script:ServerPid = $null
    Write-Console "  [$TICK] " '#3ccf7e'; Write-Console "ORQESTRA server stopped`r`n" '#ffffff'
    Set-Status 'Server stopped. ORQESTRA is no longer running.' '#9fb8d6'
    Set-Buttons @(@{ Text = 'Start again'; Back = '#f5a623'; Fore = '#0c2242'; Action = { $script:Attempted = $false; Start-Checks } },
        $CloseButton, $PythonFolderButton)
}

function Open-OfficeInstall {
    $softwareCenter = Join-Path $env:WINDIR 'CCM\SCClient.exe'
    if (Test-Path $softwareCenter) {
        Start-Process $softwareCenter
        Set-Status 'Software Center is open: install Microsoft Office (Excel), then press Continue.' '#ffca60'
    } else {
        Start-Process 'https://www.office.com/'
        Set-Status 'office.com is open: sign in, install Microsoft Office (Excel), then press Continue.' '#ffca60'
    }
}

function Open-StorageSettings {
    try { Start-Process 'ms-settings:storagesense' } catch { Start-Process 'cleanmgr.exe' }
    $drive = [IO.Path]::GetPathRoot($App).TrimEnd('\')
    Set-Status "Clear space on drive $drive until at least $MinFreeGB GB is free (for example empty the Recycle Bin or delete old downloads), then press Continue." '#ffca60'
}

function Install-PortablePython([switch]$Auto) {
    $shipped = Test-OfflineBundle (Get-Arch)
    $shippedPython = Test-Path -LiteralPath (Join-Path $OfflineDir "python-$PythonVersion-embed-$(Get-Arch).zip")
    if (-not $Auto) {
        $question = if ($shipped) {
            "ORQESTRA will install its own Python $PythonVersion from the ORQESTRA package (no download, no administrator rights):`n`n" +
            "  1. Unzip it into $PortableRoot`n  2. Install the packages ORQESTRA needs`n`nContinue?"
        } elseif ($shippedPython) {
            "ORQESTRA will install its shipped Python $PythonVersion into $PortableRoot. The package bundle is incomplete, so the required packages must be downloaded.`n`nContinue?"
        } else {
            "ORQESTRA will download Python $PythonVersion from python.org (about 11 MB) and set it up without administrator rights:`n`n" +
            "  1. Unzip it into $PortableRoot`n  2. Install pip and the packages ORQESTRA needs (about 12 MB from pypi.org)`n`n" +
            "Downloads use your Windows internet settings (proxy included).`n`nContinue?"
        }
        if ([System.Windows.Forms.MessageBox]::Show($form, $question, 'Install Python (no admin)', 'OKCancel', 'Information') -ne 'OK') { return }
    }
    Set-Buttons @()
    $source = if ($shippedPython) { 'from the ORQESTRA package' } else { 'from python.org' }
    Write-Console "`r`nInstalling ORQESTRA's Python $PythonVersion $source - no administrator rights needed`r`n" '#ffca60'
    $script:Step = { param($Text) Write-Console "$Text`r`n" }
    $script:Progress = { param($Text) Set-Status $Text '#ffca60' }
    try {
        Install-PythonCore
        $script:RuntimeInstallFailed = $false
        Write-Console "  [$TICK] " '#3ccf7e'; Write-Console "Python $PythonVersion is ready - checking again...`r`n" '#ffffff'
        Wait-UI 900
        Start-Checks
    } catch {
        $script:RuntimeInstallFailed = $true
        $reason = $_.Exception.Message
        Write-Console "  [$CROSS] " '#ff6b6b'; Write-Console "$reason`r`n" '#ffb4b4'
        $message = "Python could not be installed in $PortableRoot.`n`n$reason`n`n" +
            "Option 1 (company-managed PC): Open Company Portal (Intune), search for Python, and install the approved version. Contact IT if it is unavailable.`n`n" +
            "Option 2: Visit https://www.python.org/downloads/windows/, install Python 3.8 or newer for your user, and select 'Add python.exe to PATH'.`n`n" +
            "After installation, restart this launcher if necessary and press Continue. Install any missing packages as shown in the checklist."
        Set-Status 'Python installation failed. Install Python using Company Portal or python.org, then press Continue.' '#ff6b6b'
        Show-Error $message
        Set-Buttons @($ContinueButton, $CloseButton,
            @{ Text = 'Open python.org'; Back = '#33496a'; Action = { Start-Process 'https://www.python.org/downloads/windows/' } },
            @{ Text = 'Set package mirror'; Back = '#6d5bd0'; Action = { Set-PackageMirror } },
            @{ Text = 'Try again'; Back = '#2f75b5'; Action = { Install-PortablePython } }, $PythonFolderButton)
    }
}

function Set-PythonFolder {
    # Lets the user choose where ORQESTRA's Python lives; the choice is remembered and Python is installed there.
    if ($env:ORQESTRA_PYTHON_DIR) {
        Show-Error "The Python folder is fixed by the ORQESTRA_PYTHON_DIR environment variable ($env:ORQESTRA_PYTHON_DIR). Remove it to choose a folder here."
        return
    }
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = "Choose the folder for ORQESTRA's Python (about 60 MB, no admin rights needed).`nNow: $PortableRoot"
    $dialog.ShowNewFolderButton = $true
    $parent = Split-Path $PortableRoot -Parent
    if (Test-Path $parent) { $dialog.SelectedPath = $parent }
    if ($dialog.ShowDialog($form) -ne 'OK') { return }
    $target = $dialog.SelectedPath
    # An empty folder or an existing ORQESTRA Python is used as it is; any other folder gets an "ORQESTRA Python" subfolder.
    if ((Get-ChildItem -LiteralPath $target -Force -ErrorAction SilentlyContinue | Select-Object -First 1) -and
        -not (Test-Path (Join-Path $target 'orqestra_runtime.txt'))) { $target = Join-Path $target 'ORQESTRA Python' }
    if ($target.TrimEnd('\') -eq $PortableRoot.TrimEnd('\')) { return }
    try {
        New-Item -ItemType Directory -Force $target | Out-Null
        $probe = Join-Path $target '.orqestra_write_test'; [IO.File]::WriteAllText($probe, ''); Remove-Item $probe
    } catch { Show-Error "ORQESTRA cannot write to $target. Choose a folder you own."; return }
    $synced = @($env:OneDrive, $env:OneDriveCommercial, $env:OneDriveConsumer) | Where-Object { $_ -and $target.StartsWith($_, 'OrdinalIgnoreCase') }
    if ($synced -and [System.Windows.Forms.MessageBox]::Show($form,
            "$target is synced by OneDrive. OneDrive would upload thousands of Python files and may lock them.`n`nUse this folder anyway?",
            'ORQESTRA - Python folder', 'YesNo', 'Warning') -ne 'Yes') { return }
    if ($script:ServerPid -and (Get-Process -Id $script:ServerPid -ErrorAction SilentlyContinue)) {
        if ([System.Windows.Forms.MessageBox]::Show($form, 'ORQESTRA stops while its Python moves, and starts again afterwards. Continue?',
                'ORQESTRA - Python folder', 'OKCancel', 'Question') -ne 'OK') { return }
        Stop-Server
    }
    $old = $PortableRoot
    New-Item -ItemType Directory -Force (Split-Path $SettingsFile -Parent) | Out-Null
    Set-Content -LiteralPath $SettingsFile -Encoding UTF8 -Value (@{ pythonDir = $target } | ConvertTo-Json)
    $script:PortableRoot = $target
    Write-Console "`r`n  Python folder changed to $target`r`n" '#9fb8d6'
    Install-PortablePython -Auto:(Test-OfflineBundle (Get-Arch))
    if (-not $script:RuntimeInstallFailed -and (Test-Path (Join-Path $target 'python.exe')) -and (Test-Path (Join-Path $old 'orqestra_runtime.txt')) -and
        [System.Windows.Forms.MessageBox]::Show($form, "Delete ORQESTRA's previous Python in $old?", 'ORQESTRA - Python folder',
            'YesNo', 'Question') -eq 'Yes') {
        Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Set-PackageMirror {
    # Saves the company's Python package mirror next to ORQESTRA, so this PC (and any copy of the folder) can use it.
    Add-Type -AssemblyName Microsoft.VisualBasic
    $current = if (Test-Path -LiteralPath $MirrorFile) { @(Get-Content -LiteralPath $MirrorFile | Where-Object { $_ -match '^\s*https?://' })[0] } else { '' }
    $prompt = "Enter your company's Python package mirror (its 'simple' address), for example https://<mirror>/repository/pypi-proxy/simple`n`n" +
        "On a PC where ORQESTRA works it is the index-url in C:\ProgramData\pip\pip.ini, or the address in orqestra_package_index.txt in the ORQESTRA folder."
    $url = [Microsoft.VisualBasic.Interaction]::InputBox($prompt, 'ORQESTRA - package mirror', "$current").Trim()
    if (-not $url) { return }
    if ($url -notmatch '^https?://\S+$') { Show-Error "'$url' is not a web address (it must start with https://)."; return }
    Set-Content -LiteralPath $MirrorFile -Encoding Ascii -Value @('# Python package mirror used by ORQESTRA (see docs\user-guide\SETUP_README.txt)', $url.TrimEnd('/'))
    Write-Console "  Package mirror saved: $($url.TrimEnd('/'))`r`n" '#9fb8d6'
    Install-PortablePython
}

$form.Add_Shown({ $form.Activate(); Start-Checks })
$form.Add_FormClosing({
    param($sender, $e)
    if ($script:ServerPid -and (Get-Process -Id $script:ServerPid -ErrorAction SilentlyContinue)) {
        $answer = [System.Windows.Forms.MessageBox]::Show($form,
            "ORQESTRA is still running.`n`nYes - stop the server and close`nNo - keep ORQESTRA running in the background`nCancel - stay here",
            'ORQESTRA', 'YesNoCancel', 'Question')
        if ($answer -eq 'Cancel') { $e.Cancel = $true }
        elseif ($answer -eq 'Yes') { Stop-Process -Id $script:ServerPid -Force -ErrorAction SilentlyContinue }
    }
})

try {
    [void]$form.ShowDialog()
} catch {
    [System.Windows.Forms.MessageBox]::Show("ORQESTRA could not start:`n`n$($_.Exception.Message)", 'ORQESTRA', 'OK', 'Error') | Out-Null
    exit 1
}
