"""Release ZIP contents, version safety and the extracted application's HTTP endpoints."""
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

import pytest

from scripts import build_release as release


@pytest.fixture(params=['windows', 'macos'])
def package(request, tmp_path):
    platform = request.param
    archive = release.build_release(platform, '6.2-test', output_dir=tmp_path / 'dist')
    return platform, archive


def test_package_contains_only_distribution_files_with_version_and_checksum(package):
    platform, archive = package
    digest, filename = Path(str(archive) + '.sha256').read_text().split()
    assert filename == archive.name
    assert digest == hashlib.sha256(archive.read_bytes()).hexdigest()
    with zipfile.ZipFile(archive) as contents:
        names = set(contents.namelist())
        assert contents.testzip() is None
        required = release.REQUIRED_COMMON | release.PLATFORM_FILES[platform]
        assert {'ORQESTRA/' + name for name in required} <= names
        assert {'ORQESTRA/LICENSE', 'ORQESTRA/NOTICE', 'ORQESTRA/VERSION.txt', 'ORQESTRA/release.json'} <= names
        assert contents.read('ORQESTRA/VERSION.txt') == b'6.2-test\n'
        metadata = json.loads(contents.read('ORQESTRA/release.json'))
        assert metadata['version'] == '6.2-test' and metadata['platform'] == platform
        assert metadata['bundled_python'] is False
        for name in names:
            relative = name.removeprefix('ORQESTRA/')
            assert relative in ('LICENSE', 'NOTICE', 'VERSION.txt', 'release.json') or release.include_file(relative, platform)
        excluded_platform = 'macos' if platform == 'windows' else 'windows'
        assert not {'ORQESTRA/' + name for name in release.PLATFORM_FILES[excluded_platform]} & names
        assert not any(part in name.split('/') for name in names for part in ('Python', 'runtime', 'dist', 'tests', '__pycache__'))
        assert 'ORQESTRA/dashboard_config.json' not in names
        assert 'ORQESTRA/today_state.json' not in names
        if platform == 'macos':
            for name in release.PLATFORM_FILES['macos']:
                info = contents.getinfo('ORQESTRA/' + name)
                assert stat.S_IMODE(info.external_attr >> 16) == 0o755
                assert b'\r\n' not in contents.read(info)


@pytest.mark.sanity
def test_extracted_release_serves_dashboard_and_sample_tasks(package, tmp_path):
    _, archive = package
    extracted = tmp_path / 'extracted'
    with zipfile.ZipFile(archive) as contents:
        contents.extractall(extracted)
        if os.name != 'nt':
            for info in contents.infolist():
                (extracted / info.filename).chmod(stat.S_IMODE(info.external_attr >> 16))
    app = extracted / 'ORQESTRA'
    data = tmp_path / 'state'
    data.mkdir()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    env = {
        **os.environ, 'TODAY_DASHBOARD_DATA_DIR': str(data), 'TODAY_DASHBOARD_PORT': str(port),
        'TODAY_DASHBOARD_NO_BROWSER': '1', 'TODAY_DASHBOARD_NO_EXCEL': '1',
    }
    with (tmp_path / 'server.log').open('w', encoding='utf-8') as log:
        proc = subprocess.Popen([sys.executable, 'today_dashboard.py'], cwd=app, env=env, stdout=log, stderr=log)
        try:
            base = f'http://127.0.0.1:{port}'
            for _ in range(100):
                try:
                    with urllib.request.urlopen(base + '/api/config', timeout=1) as response:
                        config = json.load(response)
                    break
                except urllib.error.URLError:
                    if proc.poll() is not None:
                        pytest.fail('Extracted server exited: ' + (tmp_path / 'server.log').read_text(encoding='utf-8'))
                    time.sleep(0.1)
            else:
                pytest.fail('Extracted server did not become ready')
            assert config['exists']
            assert Path(config['workbook']).resolve() == app / 'My_Task_Tracker_sample.xlsx'
            with urllib.request.urlopen(base + '/') as response:
                assert 'themeSelect' in response.read().decode()
            with urllib.request.urlopen(base + '/css/themes.css') as response:
                assert b'data-theme=gaming' in response.read()
            with urllib.request.urlopen(base + '/api/tasks') as response:
                tasks = json.load(response)
                assert isinstance(tasks['allTasks'], list)
                assert isinstance(tasks['today'], list)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)


def test_old_release_is_never_overwritten(package):
    platform, archive = package
    before = archive.read_bytes()
    with pytest.raises(FileExistsError, match='already exists'):
        release.build_release(platform, '6.2-test', output_dir=archive.parent)
    assert archive.read_bytes() == before


@pytest.mark.parametrize('version', ['../outside', '6.2/next', '6.2\\next', '6.2;echo bad', '', '6.2\n'])
def test_unsafe_versions_are_rejected_before_writing(version, tmp_path):
    destination = tmp_path / 'dist'
    with pytest.raises(ValueError, match='Version'):
        release.build_release('windows', version, output_dir=destination)
    assert not destination.exists()


def test_github_versions_change_for_each_run_and_retry(monkeypatch):
    monkeypatch.setenv('GITHUB_RUN_ID', '1234')
    monkeypatch.setenv('GITHUB_RUN_ATTEMPT', '1')
    first = release.new_version()
    monkeypatch.setenv('GITHUB_RUN_ATTEMPT', '2')
    retry = release.new_version()
    monkeypatch.setenv('GITHUB_RUN_ID', '1235')
    assert len({first, retry, release.new_version()}) == 3
    monkeypatch.delenv('GITHUB_RUN_ATTEMPT')
    with pytest.raises(ValueError, match='GITHUB_RUN'):
        release.new_version()


@pytest.mark.parametrize('name', [
    'dashboard_config.json', 'today_state.json', 'personal.xlsx', 'Python/python.exe',
    'runtime/python.zip', 'dist/old.zip', 'static/.env.json', 'dashboard/__pycache__/cached.py',
    'tests/test_private.py', '../private.py', 'scripts/build_release.py',
])
def test_personal_and_developer_files_are_excluded(name):
    assert not release.include_file(name, 'windows')
    assert not release.include_file(name, 'macos')
