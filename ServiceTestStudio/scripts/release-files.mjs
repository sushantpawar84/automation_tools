// Launchers and helper scripts written into the Windows release packages (see build-release.mjs).
const crlf = (lines) => `${lines.join('\r\n')}\r\n`;

/** Standalone package: one double-click starts the studio for this computer and opens the browser. */
export const standaloneFiles = (version) => ({
  'Start-STS.bat': crlf([
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'if not defined STS_HOST set "STS_HOST=127.0.0.1"',
    'if not defined STS_PORT set "STS_PORT=4173"',
    `title Service Test Studio ${version}`,
    `echo Service Test Studio ${version} is starting at http://127.0.0.1:%STS_PORT%`,
    'echo Keep this window open. Press Ctrl+C to stop the studio.',
    'echo.',
    // Opens the browser once the server answers, without blocking the server window.
    "if not defined STS_NO_BROWSER start \"\" /b powershell -NoProfile -WindowStyle Hidden -Command \"$u='http://127.0.0.1:%STS_PORT%'; for ($i = 0; $i -lt 120; $i++) { try { Invoke-WebRequest -UseBasicParsing ($u + '/api/health') -TimeoutSec 1 | Out-Null; Start-Process $u; break } catch { Start-Sleep -Milliseconds 500 } }\"",
    '"runtime\\node.exe" "app\\sts.mjs"',
    'if errorlevel 1 pause',
  ]),
  'Reset-Admin.bat': crlf([
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    '"runtime\\node.exe" "app\\reset-admin.mjs"',
    'if errorlevel 1 pause',
  ]),
  'START-HERE.txt': crlf([
    `Service Test Studio ${version} - standalone (Windows x64)`,
    '',
    '1. Extract the whole ZIP to a writable folder (not inside another ZIP viewer).',
    '2. Double-click Start-STS.bat. Node.js is included: nothing has to be installed.',
    '3. The browser opens http://127.0.0.1:4173. Sign in as admin with the one-time password',
    '   printed in the window, then choose your own password.',
    '4. Keep the window open while you work; Ctrl+C or closing it stops the studio.',
    '',
    'The studio only accepts connections from this computer. To share it with other people use the',
    'server package (STS_<version>_windows_x64_server.zip) instead.',
    'Data is kept in the data folder next to Start-STS.bat. To update, extract the new version separately',
    'and move the data folder into it (stop the studio first and back the folder up).',
    'Forgot the admin password? Stop the studio and double-click Reset-Admin.bat.',
    'Other settings: set STS_* environment variables before starting (see SETUP.md in the source repository).',
  ]),
});

const SERVICE_PS1 = `param(
  [Parameter(Mandatory)][ValidateSet('install', 'uninstall', 'restart')][string]$Action,
  [Parameter(Mandatory)][string]$Root,
  [int]$Port = 4173
)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\\')
$name = 'Service Test Studio'
$node = Join-Path $Root 'runtime\\node.exe'

function Stop-Studio {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $name }
  # Ending the task does not always end the Node.js process it started.
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.ExecutablePath -and ([IO.Path]::GetFullPath($_.ExecutablePath) -ieq [IO.Path]::GetFullPath($node)) } |
    ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
}

switch ($Action) {
  'install' {
    Stop-Studio
    # Not $action: PowerShell names are case-insensitive, and $Action is the validated parameter.
    $taskAction = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\cmd.exe" -Argument "/d /c \`"\`"$Root\\Start-STS-Server.bat\`" --service\`"" -WorkingDirectory $Root
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $name -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal -Description 'Runs the Service Test Studio web server at system start.' -Force | Out-Null
    Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port | Out-Null
    Start-ScheduledTask -TaskName $name
    Write-Host "Installed and started '$name' on port $Port. It starts automatically with Windows."
    Write-Host "Log file: $Root\\logs\\sts-server.log (the first start writes the admin one-time password there)."
  }
  'restart' {
    Stop-Studio
    Start-ScheduledTask -TaskName $name
    Write-Host "Restarted '$name'."
  }
  'uninstall' {
    Stop-Studio
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
    Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Write-Host "Removed '$name'. The data folder was kept."
  }
}
`;

const elevated = (script) => crlf([
  '@echo off',
  'setlocal',
  'cd /d "%~dp0"',
  'net session >nul 2>&1',
  'if errorlevel 1 (',
  '  echo Right-click this file and choose "Run as administrator".',
  '  if not defined STS_NO_PAUSE pause',
  '  exit /b 1',
  ')',
  'call "%~dp0STS-Server-Settings.cmd"',
  ...script,
  'set "STS_EXIT=%errorlevel%"',
  'if not "%STS_EXIT%"=="0" echo Failed (exit code %STS_EXIT%). See the message above.',
  // STS_NO_PAUSE lets scripts and tests run these files unattended.
  'if not defined STS_NO_PAUSE pause',
  'exit /b %STS_EXIT%',
]);

/** Server package: the bundled Node.js server is the web server; no IIS, Node.js or npm is needed on the machine. */
export const serverFiles = (version) => ({
  'STS-Server-Settings.cmd': crlf([
    '@rem Settings of the Service Test Studio server. Edit them, then run Restart-STS-Service.bat',
    '@rem (or restart Start-STS-Server.bat). Environment variables that are already set take precedence.',
    '@rem Every STS_* setting from SETUP.md can be added here the same way.',
    '',
    '@rem Network interface and port: 0.0.0.0 accepts connections from other machines.',
    'if not defined STS_HOST set "STS_HOST=0.0.0.0"',
    'if not defined STS_PORT set "STS_PORT=4173"',
    '',
    '@rem Database folder. Use a folder outside the install folder so updates never touch it.',
    'if not defined STS_DATA_DIR set "STS_DATA_DIR=%~dp0data"',
    '',
    '@rem Set to 1 when users reach the studio over HTTPS (e.g. through a TLS reverse proxy).',
    '@rem if not defined STS_SECURE_COOKIES set "STS_SECURE_COOKIES=1"',
    '',
    '@rem Hosts the studio may call (comma separated, * = all except loopback/link-local/metadata).',
    '@rem if not defined STS_ALLOWED_HOSTS set "STS_ALLOWED_HOSTS=*.example.com"',
  ]),
  'Start-STS-Server.bat': crlf([
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'call "%~dp0STS-Server-Settings.cmd"',
    'if /i "%~1"=="--service" (',
    '  if not exist "%~dp0logs" mkdir "%~dp0logs"',
    '  "runtime\\node.exe" "app\\sts.mjs" >> "%~dp0logs\\sts-server.log" 2>&1',
    '  exit /b %errorlevel%',
    ')',
    `title Service Test Studio server ${version}`,
    'echo Press Ctrl+C to stop the server. To run it in the background at system start, use Install-STS-Service.bat.',
    '"runtime\\node.exe" "app\\sts.mjs"',
    'if errorlevel 1 pause',
  ]),
  'Install-STS-Service.bat': elevated(['powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\sts-service.ps1" -Action install -Root "%~dp0." -Port %STS_PORT%']),
  'Restart-STS-Service.bat': elevated(['powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\sts-service.ps1" -Action restart -Root "%~dp0."']),
  'Uninstall-STS-Service.bat': elevated(['powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\\sts-service.ps1" -Action uninstall -Root "%~dp0."']),
  'Reset-Admin.bat': crlf([
    '@echo off',
    'setlocal',
    'cd /d "%~dp0"',
    'call "%~dp0STS-Server-Settings.cmd"',
    '"runtime\\node.exe" "app\\reset-admin.mjs"',
    'pause',
  ]),
  'tools/sts-service.ps1': SERVICE_PS1.replace(/\n/g, '\r\n'),
  'START-HERE.txt': crlf([
    `Service Test Studio ${version} - web server deployment (Windows x64)`,
    '',
    'Everything needed is included: the Node.js runtime, the server and the web UI. The machine does not',
    'need Node.js, npm or IIS. The bundled server is the web server.',
    '',
    '1. Extract the whole ZIP to a permanent folder, e.g. C:\\ServiceTestStudio.',
    '2. Review STS-Server-Settings.cmd (port, data folder, HTTPS cookies, allowed hosts).',
    '3. Either:',
    '   - Right-click Install-STS-Service.bat > Run as administrator: runs the server in the background',
    '     at every system start (scheduled task "Service Test Studio", restarts on failure) and opens the',
    '     port in Windows Firewall. Output goes to logs\\sts-server.log.',
    '   - or double-click Start-STS-Server.bat to run it in a console window.',
    '4. Users open http://<this-server>:4173. Sign in as admin with the one-time password shown in the',
    '   console or in logs\\sts-server.log, then choose your own password.',
    '',
    'HTTPS: put a TLS reverse proxy (IIS ARR, nginx, a load balancer, ...) in front and set STS_SECURE_COOKIES=1.',
    'After changing the settings run Restart-STS-Service.bat. Uninstall-STS-Service.bat removes the task and',
    'the firewall rule but keeps the data. Forgot the admin password? Run Reset-Admin.bat.',
    'Update: Uninstall-STS-Service.bat, extract the new version next to the old one, copy the data folder (or',
    'keep STS_DATA_DIR outside both), then run Install-STS-Service.bat in the new folder. Back up data first.',
  ]),
});
