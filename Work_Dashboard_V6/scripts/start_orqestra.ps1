# ORQESTRA - Startup checklist window
# Checks every requirement (tick = passed, cross = failed) and starts the server only when all pass.
# Python and packages must be installed by the user beforehand (see SETUP_README.txt).
#
#   powershell -ExecutionPolicy Bypass -STA -File .\scripts\start_orqestra.ps1          # the startup window
#   powershell -ExecutionPolicy Bypass -File .\scripts\start_orqestra.ps1 -Check        # checks only, JSON on stdout
# Options:
#   -MinFreeGB 2      free space required on the drive that holds ORQESTRA
param([switch]$Check, [double]$MinFreeGB = 2)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$App = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Port = if ($env:TODAY_DASHBOARD_PORT) { [int]$env:TODAY_DASHBOARD_PORT } else { 8765 }
$Url = "http://127.0.0.1:$Port"
$OpenBrowser = $env:TODAY_DASHBOARD_NO_BROWSER -ne '1'
$LogDir = Join-Path $env:TEMP 'ORQESTRA'
$TICK = [string][char]0x2714
$CROSS = [string][char]0x2718

$script:Python = $null
$script:ServerPid = $null
$script:Attempted = $false

function Wait-UI([int]$Milliseconds = 100) {
    [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds $Milliseconds
}

function Invoke-Hidden([string]$Exe, [string]$Arguments, [int]$TimeoutSec = 60) {
    New-Item -ItemType Directory -Force $LogDir | Out-Null
    $id = [guid]::NewGuid().ToString('N')
    $out = Join-Path $LogDir "$id.out"; $err = Join-Path $LogDir "$id.err"
    $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $App -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError $err
    $null = $p.Handle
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
        New-Result 'disk' $name $ok $detail $(if (-not $ok) { 'disk' })
    } catch {
        New-Result 'disk' $name $true 'network folder - free space not checked'
    }
}

function Test-Spreadsheet {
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
        return New-Result 'spreadsheet' 'Spreadsheet app' $false 'none found - Microsoft Excel, LibreOffice or another spreadsheet app is needed'
    }
    New-Result 'spreadsheet' 'Spreadsheet app' $true ($found -join ', ')
}

function Test-Python {
    $candidates = @()
    $paths = @($env:Path, [Environment]::GetEnvironmentVariable('Path', 'User'),
        [Environment]::GetEnvironmentVariable('Path', 'Machine')) -join ';'
    
    foreach ($dir in ($paths -split ';' | Where-Object { $_ })) {
        foreach ($name in 'python.exe', 'python3.exe', 'py.exe') {
            $candidate = Join-Path ([Environment]::ExpandEnvironmentVariables($dir.Trim('"'))) $name
            if (Test-Path -LiteralPath $candidate) { $candidates += $candidate }
        }
    }
    
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        try {
            $prefix = if ([IO.Path]::GetFileName($candidate) -eq 'py.exe') { '-3 ' } else { '' }
            $r = Invoke-Hidden $candidate ($prefix + '-c "import sys;print(sys.version.split()[0]);sys.exit(sys.version_info<(3,8))"') 20
            if ($r.Code -eq 0) {
                $version = @($r.Output -split "`r?`n" | Where-Object { $_.Trim() })[0]
                $script:Python = $candidate
                return New-Result 'python' 'Python 3.8 or newer' $true "Python $version - $candidate"
            }
        } catch { }
    }
    
    New-Result 'python' 'Python 3.8 or newer' $false 'not found' 'python'
}

function Test-Packages {
    $name = 'Python packages'
    if (-not $script:Python) { return New-Result 'packages' $name $false 'waiting for Python' }
    
    $r = Invoke-Hidden $script:Python '"scripts\check_prerequisites.py"' 120
    $missing = @($r.Output -split "`r?`n" | Where-Object { $_.StartsWith('[MISSING]') } | ForEach-Object { $_.Substring(9).Trim() })
    if ($r.Code -eq 0) { return New-Result 'packages' $name $true 'openpyxl and file dialogs ready' }
    
    $detail = if ($missing) { ($missing -join '; ') } else { "check failed: $($r.Output)" }
    if ($detail.Length -gt 160) { $detail = $detail.Substring(0, 157) + '...' }
    New-Result 'packages' $name $false $detail 'packages'
}

function Test-AppFiles {
    $missing = @('today_dashboard.py', 'dashboard\server.py', 'static\index.html', 'requirements.txt' |
        Where-Object { -not (Test-Path (Join-Path $App $_)) })
    if ($missing) { return New-Result 'files' 'Application files' $false "missing: $($missing -join ', ')" }
    try {
        $probe = Join-Path $App '.orqestra_write_test'
        [IO.File]::WriteAllText($probe, ''); Remove-Item $probe
    } catch {
        return New-Result 'files' 'Application files' $false 'the ORQESTRA folder is read-only'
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
    New-Result 'port' $name $false "in use by $owner (process $($conn.OwningProcess))"
}

$Tests = @(
    { Test-WindowsVersion }, { Test-DiskSpace }, { Test-Spreadsheet }, { Test-Python }, { Test-Packages }, { Test-AppFiles }, { Test-Port }
)

if ($Check) {
    $results = @(foreach ($t in $Tests) { & $t })
    ConvertTo-Json -InputObject $results -Compress -Depth 3
    exit $(if (@($results | Where-Object { -not $_.ok }).Count) { 1 } else { 0 })
}

# ---------------------------------------- window
function Color([string]$Hex) { [System.Drawing.ColorTranslator]::FromHtml($Hex) }

$Hints = @{
    windows     = 'ORQESTRA requires Windows 10 or later.'
    disk        = "Free up at least $MinFreeGB GB on the drive, then press Continue."
    spreadsheet = 'Install Microsoft Excel, LibreOffice (free) or another spreadsheet app, then press Continue.'
    python      = 'Install Python 3.8 or newer from https://www.python.org/downloads/windows/, then press Continue.'
    packages    = 'Install the missing packages: run  python -m pip install -r requirements.txt  then press Continue.'
    files       = 'Copy the complete ORQESTRA folder to a folder you own, then start it again.'
    port        = "Close the program using port $Port, then press Continue."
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

function Start-Checks {
    Set-Buttons @()
    $console.Clear()
    Write-Console "ORQESTRA startup checklist`r`n" '#ffca60'
    Write-Console "Folder: $App`r`n`r`n" '#7f93ad'
    Set-Status 'Checking requirements...' '#ffca60'
    $results = @(foreach ($t in $Tests) { $r = & $t; Write-Check $r; $r })
    $failed = @($results | Where-Object { -not $_.ok })
    Write-Console "`r`n"
    
    if (-not $failed) {
        if ($script:ServerPid) {
            Write-Console "  ORQESTRA was already running - opening it in your browser.`r`n" '#9fb8d6'
            if ($OpenBrowser) { Start-Process $Url }
            Show-Running
        } else {
            Start-Server
        }
        return
    }
    
    foreach ($f in $failed) {
        Write-Console "  -> $($Hints[$f.id])`r`n" '#ffca60'
    }
    
    $names = ($failed | ForEach-Object { $_.name }) -join ', '
    if ($script:Attempted) {
        $message = "Startup failed. Still missing: $names. ORQESTRA cannot start until every requirement is ticked."
        Set-Status $message '#ff6b6b'
        Show-Error $message
    } else {
        Set-Status "Action needed: fix the items marked $CROSS, then press Continue." '#ffca60'
    }
    
    Set-Buttons @($ContinueButton, $CloseButton)
    $script:Attempted = $true
}

function Start-Server {
    Set-Status 'Starting ORQESTRA...' '#ffca60'
    New-Item -ItemType Directory -Force $LogDir | Out-Null
    Get-ChildItem $LogDir -Filter 'server_*.log' -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -ErrorAction SilentlyContinue
    
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $out = Join-Path $LogDir "server_$stamp.log"; $err = Join-Path $LogDir "server_${stamp}_errors.log"
    $env:TODAY_DASHBOARD_NO_BROWSER = '1'
    
    try {
        $p = Start-Process -FilePath $script:Python -ArgumentList '"today_dashboard.py"' -WorkingDirectory $App -WindowStyle Hidden `
            -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
        $null = $p.Handle
    } finally {
        if ($OpenBrowser) { Remove-Item Env:\TODAY_DASHBOARD_NO_BROWSER -ErrorAction SilentlyContinue }
    }
    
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
        @{ Text = 'Open in browser'; Back = '#2f75b5'; Action = { Start-Process $Url } }
    )
}

function Stop-Server {
    if ($script:ServerPid) {
        Stop-Process -Id $script:ServerPid -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $script:ServerPid -Timeout 10 -ErrorAction SilentlyContinue
    }
    $script:ServerPid = $null
    Write-Console "  [$TICK] " '#3ccf7e'; Write-Console "ORQESTRA server stopped`r`n" '#ffffff'
    Set-Status 'Server stopped. ORQESTRA is no longer running.' '#9fb8d6'
    Set-Buttons @(
        @{ Text = 'Start again'; Back = '#f5a623'; Fore = '#0c2242'; Action = { $script:Attempted = $false; Start-Checks } },
        $CloseButton
    )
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
