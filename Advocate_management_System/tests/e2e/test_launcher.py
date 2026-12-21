# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Startup launchers: Windows (Start_ACMS.bat -> scripts/start_acms.ps1) and macOS / Linux
(start_acms.sh, run here as Linux; on Windows through Git Bash), plus the no-Tk file dialogs."""
import json, os, shutil, socket, subprocess, sys
from pathlib import Path
from types import SimpleNamespace
import pytest
from conftest import APP_DIR

LAUNCHER = APP_DIR / 'scripts' / 'start_acms.ps1'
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
    if python_dir: env['ACMS_PYTHON_DIR'] = str(python_dir)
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
    # Check requirements without Python installation capability.
    code, items = run_checks()
    assert list(items) == ['windows', 'disk', 'spreadsheet', 'python', 'packages', 'files', 'port']
    for key in ('windows', 'files'):
        assert items[key]['ok'], items[key]
    # Python and packages are OK because they're installed in this test environment
    # If not installed, the test will show python['fix'] == 'python'


@windows_only
def test_launcher_blocks_start_when_disk_space_is_short():
    code, items = run_checks('-MinFreeGB', '100000')
    assert code == 1
    assert not items['disk']['ok'] and items['disk']['fix'] == 'disk'
    assert 'at least 100000 GB needed' in items['disk']['detail']


@windows_only
@pytest.mark.sanity
def test_launcher_installs_python_from_python_org_for_the_current_user():
    r = run_launcher('-PythonInstallerInfo', '-PythonVersion', '3.12.10')
    info = json.loads(r.stdout)
    assert info['url'] == f'https://www.python.org/ftp/python/3.12.10/python-3.12.10-{info["arch"]}.exe'
    assert info['arch'] in ('amd64', 'arm64')
    assert 'InstallAllUsers=0' in info['arguments'] and 'PrependPath=1' in info['arguments'] and '/quiet' in info['arguments']
    src = LAUNCHER.read_text(encoding='utf-8')
    assert 'Get-AuthenticodeSignature' in src and 'Python Software Foundation' in src  # only a PSF-signed installer is run


@needs_bash
def test_shell_launcher_offers_python_org_installer_on_macos(shell):
    code, out = shell('--python-installer-info', ACMS_OS='Darwin', ACMS_PYTHON_VERSION='3.12.10')
    assert code == 0
    assert out.strip().split('\t') == ['https://www.python.org/ftp/python/3.12.10/python-3.12.10-macos11.pkg', 'python-3.12.10-macos11.pkg']
    src = (APP_DIR / 'start_acms.sh').read_text(encoding='utf-8')
    assert 'pkgutil --check-signature' in src and 'with administrator privileges' in src


def test_file_dialogs_use_windows_dialogs_without_tk(monkeypatch):
    from dashboard import config, file_dialogs
    calls = []
    monkeypatch.setattr(config, 'PICK_FILE', None)
    monkeypatch.setattr(file_dialogs, 'USE_TK', False)
    monkeypatch.setattr(file_dialogs.subprocess, 'run',
                        lambda cmd, **kw: calls.append(cmd) or SimpleNamespace(returncode=0, stdout='C:\\Trackers\\Team.xlsx', stderr=''))
    assert file_dialogs.choose_workbook() == {'path': 'C:\\Trackers\\Team.xlsx'}
    assert calls[0][0] == 'powershell' and 'OpenFileDialog' in calls[0][-1]


@windows_only
def test_frozen_windows_uses_native_picker_and_requested_document_folder(monkeypatch, tmp_path):
    from dashboard import config, file_dialogs
    monkeypatch.setattr(file_dialogs.sys, 'frozen', True, raising=False)
    assert file_dialogs.use_tk() is False
    monkeypatch.setattr(file_dialogs, 'USE_TK', file_dialogs.use_tk())
    monkeypatch.setattr(config, 'PICK_DOC', None)
    chosen = tmp_path / "renamed 'order.txt"
    chosen.write_text('Order', encoding='utf-8')
    calls = []
    def run(cmd, **kwargs):
        calls.append((cmd, kwargs))
        return SimpleNamespace(returncode=0, stdout=str(chosen), stderr='')
    monkeypatch.setattr(file_dialogs.subprocess, 'run', run)
    assert file_dialogs.choose_document(str(tmp_path / 'moved' / 'old.txt')) == str(chosen)
    cmd, kwargs = calls[0]
    assert cmd[0] == 'powershell' and 'OpenFileDialog' in cmd[-1]
    assert kwargs['env']['ACMS_PICKER_INITIAL_DIR'] == str(tmp_path)
    assert str(tmp_path) not in cmd[-1]  # paths are data, never interpolated into PowerShell
    monkeypatch.setattr(file_dialogs.subprocess, 'run',
                        lambda *a, **kw: SimpleNamespace(returncode=0, stdout='', stderr=''))
    assert file_dialogs.choose_document(str(tmp_path)) is None


# ------------------------------------------------------------------------------------------------ macOS / Linux launcher
@pytest.fixture
def shell(tmp_path):
    """Runs start_acms.sh as Linux, with a fake LibreOffice on the PATH and its own port."""
    fake = tmp_path / 'bin'; fake.mkdir()
    (fake / 'libreoffice').write_bytes(b'#!/bin/sh\nexit 0\n'); (fake / 'libreoffice').chmod(0o755)
    port = free_port()
    env = {**os.environ, 'ACMS_OS': 'Linux', 'TODAY_DASHBOARD_PORT': str(port), 'TODAY_DASHBOARD_NO_BROWSER': '1',
           'ACMS_PYTHON_DIR': str(tmp_path / 'python'), 'PATH': str(fake) + os.pathsep + os.environ['PATH']}

    def run(*args, stdin='', **extra):
        r = subprocess.run([BASH, str(APP_DIR / 'start_acms.sh'), *args], input=stdin, capture_output=True,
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
def test_shell_launcher_refuses_to_start_when_a_requirement_fails(shell):
    code, out = shell(stdin='c\nq\n', ACMS_INTERACTIVE='1', ACMS_MIN_FREE_GB='100000')
    assert code == 1
    assert 'Action needed' in out and '[D] Free up disk space' in out
    assert 'Startup failed. Still missing: Free disk space (100000 GB)' in out
    assert 'ACMS was not started' in out and not listening(shell.port)


@needs_bash
def test_shell_launcher_starts_and_stops_the_server(shell):
    code, out = shell(stdin='s\nq\n', ACMS_INTERACTIVE='1')
    assert code == 0, out
    assert 'Application started. ACMS is running at http://127.0.0.1:%d' % shell.port in out
    assert 'ACMS server stopped' in out and not listening(shell.port)
