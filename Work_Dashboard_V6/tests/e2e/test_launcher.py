"""Startup launchers: Windows (Start_Today_Dashboard.bat -> scripts/start_orqestra.ps1) and macOS / Linux
(start_today_dashboard.sh, run here as Linux; on Windows through Git Bash), plus the no-Tk file dialogs."""
import json, os, shutil, socket, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
import pytest
from conftest import APP_DIR

LAUNCHER = APP_DIR / 'scripts' / 'start_orqestra.ps1'
windows_only = pytest.mark.skipif(sys.platform != 'win32', reason='the Windows launcher')


def find_bash():
    if sys.platform != 'win32': return shutil.which('bash')
    git = shutil.which('git')  # C:\Windows\System32\bash.exe is the WSL stub, so use the bash that ships with Git
    bash = git and Path(git).resolve().parents[1] / 'bin' / 'bash.exe'
    return str(bash) if bash and bash.exists() else None


BASH = find_bash()
needs_bash = pytest.mark.skipif(not BASH, reason='bash is not available')


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); return s.getsockname()[1]


def run_launcher(*args, python_dir=None, launcher=LAUNCHER, env=None):
    env = dict(os.environ if env is None else env)
    if python_dir: env['ORQESTRA_PYTHON_DIR'] = str(python_dir)
    return subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(launcher), *args],
                          capture_output=True, text=True, timeout=600, env=env)


def run_checks(*args, python_dir=None):
    r = run_launcher('-Check', *args, python_dir=python_dir)
    return r.returncode, {item['id']: item for item in json.loads(r.stdout)}


def runtime_complete():
    runtime = APP_DIR / 'runtime'
    return all(any(runtime.glob(p)) for p in ('python-*-embed-amd64.zip', 'pip-*.whl', 'openpyxl-*.whl',
                                               'et_xmlfile-*.whl', 'pywin32-*-win_amd64.whl'))


@windows_only
@pytest.mark.sanity
def test_launcher_checks_every_requirement(tmp_path):
    # Strict: only ORQESTRA's own Python counts - a system / Intune Python on this PC must not pass the check.
    code, items = run_checks(python_dir=tmp_path / 'python')
    assert list(items) == ['windows', 'disk', 'spreadsheet', 'python', 'packages', 'files', 'port']
    for key in ('windows', 'files'):
        assert items[key]['ok'], items[key]
    assert not items['python']['ok'] and items['python']['fix'] == 'python', items['python']
    assert str(tmp_path / 'python') in items['python']['detail']
    assert not items['packages']['ok'] and code == 1


@windows_only
@pytest.mark.sanity
@pytest.mark.skipif(not runtime_complete(), reason='runtime\\ (shipped in the release package) is not present')
def test_launcher_installs_the_shipped_python(tmp_path):
    app = tmp_path / 'unpacked app'
    (app / 'scripts').mkdir(parents=True)
    shutil.copy2(LAUNCHER, app / 'scripts' / LAUNCHER.name)
    shutil.copy2(APP_DIR / 'requirements.txt', app)
    shutil.copy2(APP_DIR / 'scripts' / 'check_prerequisites.py', app / 'scripts')
    for name in ('today_dashboard.py', 'dashboard/server.py', 'static/index.html'):
        path = app / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
    shutil.copytree(APP_DIR / 'runtime', app / 'runtime')
    env = dict(os.environ, TEMP=str(tmp_path), TMP=str(tmp_path))
    env.pop('ORQESTRA_PYTHON_DIR', None)
    launcher = app / 'scripts' / LAUNCHER.name
    r = run_launcher('-InstallPython', launcher=launcher, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    assert 'from ' + str(app / 'runtime') in r.stdout
    assert (app / 'Python' / 'orqestra_runtime.txt').read_text().startswith('python-3.12')
    r = run_launcher('-Check', launcher=launcher, env=env)
    items = {item['id']: item for item in json.loads(r.stdout)}
    assert items['python']['ok'] and items['packages']['ok'], (items['python'], items['packages'])
    assert str(app / 'Python') in items['python']['detail']


@windows_only
def test_launcher_rejects_unmanaged_python_folder(tmp_path):
    target = tmp_path / 'existing'
    target.mkdir()
    (target / 'python.exe').write_text('do not remove')
    r = run_launcher('-InstallPython', python_dir=target, env=dict(os.environ, TEMP=str(tmp_path)))
    assert r.returncode != 0
    assert 'not an ORQESTRA-managed Python folder' in r.stdout
    assert (target / 'python.exe').read_text() == 'do not remove'


@windows_only
def test_failed_install_offers_external_python_and_can_detect_it(tmp_path):
    code = r'''
$source = [IO.File]::ReadAllText($env:TEST_LAUNCHER)
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)
foreach ($name in 'New-Result', 'Test-Python', 'Install-PortablePython') {
    $fn = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
    Invoke-Expression $fn.Extent.Text
}
function Get-Arch { 'amd64' }
function Test-OfflineBundle { $true }
function Install-PythonCore { throw 'installation blocked' }
function Set-Buttons {}
function Write-Console {}
function Set-Status {}
function Show-Error($message) { $script:message = $message }
function Invoke-Hidden($exe, $arguments, $timeout) {
    $output = & $exe -c 'import sys;print(sys.executable);print(sys.version.split()[0]);sys.exit(sys.version_info<(3,8))' 2>&1
    [pscustomobject]@{ Code = $LASTEXITCODE; Output = ($output -join "`n") }
}
$PythonVersion = '3.12.8'; $PortableRoot = $env:TEST_PORTABLE; $CROSS = 'X'
$env:Path = $env:TEST_PYTHON_DIR
Install-PortablePython -Auto
$result = Test-Python
@{ message = $script:message; result = $result; failed = $script:RuntimeInstallFailed } | ConvertTo-Json -Compress
'''
    env = dict(os.environ, TEST_LAUNCHER=str(LAUNCHER), TEST_PORTABLE=str(tmp_path / 'Python'),
               TEST_PYTHON_DIR=str(Path(sys.executable).parent))
    r = subprocess.run(['powershell', '-NoProfile', '-Command', code], env=env, capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stdout + r.stderr
    data = json.loads(r.stdout)
    assert data['failed'] and data['result']['ok'], data
    assert 'Company Portal (Intune)' in data['message'] and 'python.org/downloads/windows/' in data['message']


@windows_only
def test_launcher_blocks_start_when_disk_space_is_short():
    code, items = run_checks('-MinFreeGB', '100000')
    assert code == 1
    assert not items['disk']['ok'] and items['disk']['fix'] == 'space'
    assert 'at least 100000 GB needed' in items['disk']['detail']


def test_file_dialogs_use_windows_dialogs_without_tk(monkeypatch):
    from dashboard import config, file_dialogs
    calls = []
    monkeypatch.setattr(config, 'PICK_FILE', None)
    monkeypatch.setattr(file_dialogs, 'USE_TK', False)
    monkeypatch.setattr(file_dialogs.subprocess, 'run',
                        lambda cmd, **kw: calls.append(cmd) or SimpleNamespace(returncode=0, stdout='C:\\Trackers\\Team.xlsx', stderr=''))
    assert file_dialogs.choose_workbook() == {'path': 'C:\\Trackers\\Team.xlsx'}
    assert calls[0][0] == 'powershell' and 'OpenFileDialog' in calls[0][-1]


# ------------------------------------------------------------------------------------------------ macOS / Linux launcher
@pytest.fixture
def shell(tmp_path):
    """Runs start_today_dashboard.sh as Linux, with a fake LibreOffice on the PATH and its own port."""
    fake = tmp_path / 'bin'; fake.mkdir()
    (fake / 'libreoffice').write_bytes(b'#!/bin/sh\nexit 0\n'); (fake / 'libreoffice').chmod(0o755)
    port = free_port()
    env = {**os.environ, 'ORQESTRA_OS': 'Linux', 'TODAY_DASHBOARD_PORT': str(port), 'TODAY_DASHBOARD_NO_BROWSER': '1',
           'ORQESTRA_PYTHON_DIR': str(tmp_path / 'python'), 'PATH': str(fake) + os.pathsep + os.environ['PATH']}

    def run(*args, stdin='', **extra):
        r = subprocess.run([BASH, str(APP_DIR / 'start_today_dashboard.sh'), *args], input=stdin, capture_output=True,
                           text=True, encoding='utf-8', timeout=300, env={**env, **extra}, cwd=APP_DIR)
        return r.returncode, r.stdout + r.stderr
    run.port = port
    return run


def listening(port):
    with socket.socket() as s:
        return s.connect_ex(('127.0.0.1', port)) == 0


@needs_bash
@pytest.mark.sanity
def test_shell_launcher_checks_every_requirement(shell):
    code, out = shell('--check')
    rows = {line.split('\t')[0]: line.split('\t') for line in out.strip().splitlines()}
    assert list(rows) == ['os', 'disk', 'spreadsheet', 'python', 'packages', 'files', 'port'], out
    assert rows['spreadsheet'][1] == '1' and 'LibreOffice' in rows['spreadsheet'][3]
    assert code == 0, out


@needs_bash
def test_shell_install_defaults_to_unpacked_folder(tmp_path):
    app = tmp_path / 'unpacked app'
    (app / 'scripts').mkdir(parents=True)
    shutil.copy2(APP_DIR / 'start_today_dashboard.sh', app)
    (app / 'scripts' / 'check_prerequisites.py').write_text('raise SystemExit(1)\n')
    for name in ('today_dashboard.py', 'dashboard/server.py', 'static/index.html', 'requirements.txt'):
        path = app / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
    env = dict(os.environ, ORQESTRA_OS='Linux', ORQESTRA_INTERACTIVE='1', TODAY_DASHBOARD_NO_BROWSER='1')
    env.pop('ORQESTRA_PYTHON_DIR', None)
    r = subprocess.run([BASH, str(app / 'start_today_dashboard.sh')], input='p\nn\nq\n', capture_output=True,
                       text=True, encoding='utf-8', timeout=60, env=env, cwd=app)
    assert 'Unpack it into ' in r.stdout
    assert 'unpacked app/Python' in r.stdout.replace('\\', '/')
    assert not (app / 'Python').exists()


@needs_bash
def test_shell_launcher_refuses_to_start_when_a_requirement_fails(shell):
    code, out = shell(stdin='c\nq\n', ORQESTRA_INTERACTIVE='1', ORQESTRA_MIN_FREE_GB='100000')
    assert code == 1
    assert 'Action needed' in out and '[D] Free up disk space' in out
    assert 'Startup failed. Still missing: Free disk space (100000 GB)' in out
    assert 'ORQESTRA was not started' in out and not listening(shell.port)


@needs_bash
def test_shell_launcher_starts_and_stops_the_server(shell):
    code, out = shell(stdin='s\nq\n', ORQESTRA_INTERACTIVE='1')
    assert code == 0, out
    assert 'Application started. ORQESTRA is running at http://127.0.0.1:%d' % shell.port in out
    assert 'ORQESTRA server stopped' in out and not listening(shell.port)
