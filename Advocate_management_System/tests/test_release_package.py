# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
from dashboard import config
from scripts.release_version import next_version, reserve_version
from scripts.build_release import MAC_FILES, NOTICES, build_lock, validate_archive
from types import SimpleNamespace
from pathlib import Path
import subprocess
import zipfile
import pytest


def test_frozen_paths_separate_bundled_assets_from_user_data(tmp_path, monkeypatch):
    monkeypatch.setattr(config.sys, 'platform', 'win32')
    source = tmp_path / 'checkout'
    bundle = tmp_path / 'onefile-extraction'
    data = tmp_path / 'profile' / 'ACMS'
    paths = config.runtime_paths(
        source_dir=str(source),
        bundled_dir=str(bundle),
        frozen=True,
        environ={'LOCALAPPDATA': str(tmp_path / 'profile')},
    )

    assert paths['resource_dir'] == str(bundle)
    assert paths['static_dir'] == str(bundle / 'static')
    assert paths['data_dir'] == str(data)
    assert paths['base'] == str(data)


def test_frozen_data_override_is_writable_and_non_frozen_paths_stay_in_checkout(tmp_path):
    override = tmp_path / 'isolated-user-data'
    frozen = config.runtime_paths(
        source_dir=str(tmp_path / 'checkout'),
        bundled_dir=str(tmp_path / 'bundle'),
        frozen=True,
        environ={'TODAY_DASHBOARD_DATA_DIR': str(override)},
    )
    probe = override / 'nested' / 'state.json'
    config.write_json(str(probe), {'ready': True})
    assert config.read_json(str(probe), {}) == {'ready': True}
    assert frozen['data_dir'] == str(override)
    assert frozen['resource_dir'] != frozen['data_dir']

    source = tmp_path / 'checkout'
    ordinary = config.runtime_paths(source_dir=str(source), frozen=False, environ={})
    assert ordinary['base'] == str(source)
    assert ordinary['static_dir'] == str(source / 'static')
    assert ordinary['data_dir'] == str(source)


def test_fresh_profile_never_implicitly_opens_sample_workbook(monkeypatch, tmp_path):
    monkeypatch.setattr(config, 'CONFIG', str(tmp_path / 'settings.json'))
    monkeypatch.setattr(config, 'DEFAULT_XLSX', str(tmp_path / 'sample.xlsx'))
    (tmp_path / 'sample.xlsx').write_bytes(b'Not a chosen workbook')
    assert config.workbook_path() == ''
    assert config.config_info()['configured'] is False
    assert config.config_info()['exists'] is False


def test_build_versions_increment_and_cannot_reuse_previous_release(tmp_path):
    (tmp_path / 'app_version.txt').write_text('6.2.0\n', encoding='ascii')
    assert reserve_version(tmp_path, '6.3.0') == '6.3.0'
    assert reserve_version(tmp_path) == '6.3.1'
    assert (tmp_path / 'app_version.txt').read_text().strip() == '6.3.1'
    with pytest.raises(ValueError, match='newer'):
        reserve_version(tmp_path, '6.3.1')
    (tmp_path / 'dist').mkdir()
    (tmp_path / 'dist' / 'ACMS_6.4.0_windows.zip').touch()
    assert reserve_version(tmp_path) == '6.4.1'
    with pytest.raises(ValueError):
        next_version('6.4.1', '../bad')


def test_mac_paths_are_outside_app_bundle_and_override_is_preserved(tmp_path, monkeypatch):
    monkeypatch.setattr(config.sys, 'platform', 'darwin')
    monkeypatch.setattr(config.os.path, 'expanduser', lambda _: str(tmp_path / 'home'))
    paths = config.runtime_paths(source_dir=str(tmp_path / 'checkout'), bundled_dir=str(tmp_path / 'app'),
                                 frozen=True, environ={})
    assert paths['data_dir'] == str(tmp_path / 'home' / 'Library' / 'Application Support' / 'ACMS')
    override = config.runtime_paths(frozen=True, environ={'TODAY_DASHBOARD_DATA_DIR': str(tmp_path / 'custom')})
    assert override['data_dir'] == str(tmp_path / 'custom')


def test_frozen_mac_pickers_use_native_helpers_not_python(monkeypatch, tmp_path):
    from dashboard import file_dialogs
    monkeypatch.setattr(file_dialogs.sys, 'platform', 'darwin')
    monkeypatch.setattr(file_dialogs.sys, 'frozen', True, raising=False)
    monkeypatch.setattr(config, 'PICK_DOC', None)
    monkeypatch.setattr(config, 'PICK_FILE', None)
    monkeypatch.setattr(config, 'SAVE_PATH', None)
    assert file_dialogs.use_tk() is False
    selected = tmp_path / 'Renamed "order".txt'
    calls = []

    def run(command, **kwargs):
        calls.append(command)
        return SimpleNamespace(returncode=0, stdout=str(selected), stderr='')

    monkeypatch.setattr(file_dialogs.subprocess, 'run', run)
    assert file_dialogs.choose_document(str(tmp_path / 'missing' / 'old.txt')) == str(selected)
    command = calls[-1]
    assert command[0] == '/usr/bin/osascript'
    assert command[-2:] == ['document', str(tmp_path)]
    assert str(tmp_path) not in command[2]
    assert file_dialogs.dialog_command(True)[-1] == 'save'
    assert file_dialogs.dialog_command(False)[-1] == 'open'
    monkeypatch.setattr(file_dialogs.subprocess, 'run',
                        lambda *a, **k: SimpleNamespace(returncode=0, stdout='', stderr=''))
    assert file_dialogs.choose_document() is None
    assert file_dialogs.choose_workbook() is None
    assert file_dialogs.choose_new_path() is None
    monkeypatch.setattr(file_dialogs.subprocess, 'run',
                        lambda *a, **k: SimpleNamespace(returncode=1, stdout='', stderr='permission denied'))
    with pytest.raises(RuntimeError, match='permission denied'):
        file_dialogs.choose_document()


def test_version_reservation_includes_mac_archives_and_ci_tags(tmp_path, monkeypatch):
    from scripts import release_version
    (tmp_path / 'app_version.txt').write_text('6.3.0\n', encoding='ascii')
    (tmp_path / 'dist').mkdir()
    (tmp_path / 'dist' / 'ACMS_6.3.8_macos_arm64.zip').touch()
    (tmp_path / 'dist' / 'ACMS_6.3.9_macos_x86_64.zip').touch()
    assert reserve_version(tmp_path) == '6.3.10'
    monkeypatch.setattr(release_version.subprocess, 'check_output',
                        lambda *a, **k: 'acms-v6.4.0\nacms-v6.3.11\nunrelated\n')
    assert reserve_version(tmp_path, include_git_tags=True) == '6.4.1'


@pytest.mark.parametrize('target', ['windows', 'macos_arm64', 'macos_x86_64'])
def test_archive_rejects_source_files_and_preserves_native_executable_mode(tmp_path, target):
    archive = tmp_path / 'release.zip'
    with zipfile.ZipFile(archive, 'w') as output:
        for name in NOTICES | ({'ACMS.exe'} if target == 'windows' else MAC_FILES):
            entry = zipfile.ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100755 << 16
            output.writestr(entry, b'binary-or-notice')
    validate_archive(archive, target)
    with zipfile.ZipFile(archive, 'a') as output:
        output.writestr('dashboard/server.py', b'not for distribution')
    with pytest.raises(RuntimeError, match='Unexpected release'):
        validate_archive(archive, target)


def test_mac_archive_rejects_non_executable_binary(tmp_path):
    archive = tmp_path / 'release.zip'
    with zipfile.ZipFile(archive, 'w') as output:
        for name in NOTICES | MAC_FILES:
            output.writestr(name, b'not executable')
    with pytest.raises(RuntimeError, match='permissions'):
        validate_archive(archive, 'macos_arm64')


def test_build_lock_cannot_be_shared_and_is_released_after_failure(tmp_path):
    with pytest.raises(ValueError):
        with build_lock(tmp_path):
            with pytest.raises(RuntimeError, match='locked'):
                with build_lock(tmp_path):
                    pytest.fail('A second build obtained the lock')
            raise ValueError('failed build')
    assert not (tmp_path / 'build-release.lock').exists()

SIGNED_SUFFIXES = {'.py', '.spec', '.js', '.css', '.html', '.svg', '.ps1', '.sh', '.command', '.bat', '.ini'}


def test_every_source_file_carries_the_author_and_apache_license_signature():
    app = Path(__file__).resolve().parents[1]
    tracked = subprocess.run(['git', 'ls-files'], cwd=app, capture_output=True, text=True)
    if tracked.returncode:
        pytest.skip('not a git checkout')
    unsigned = []
    for rel in tracked.stdout.splitlines():
        path = app / rel
        if rel.startswith(('Python/', 'runtime/', 'build/')) or path.suffix not in SIGNED_SUFFIXES or not path.exists():
            continue
        head = ''.join(path.read_text(encoding='utf-8-sig').splitlines(keepends=True)[:12])
        if 'Sushant Singh Pawar' not in head or not ('Apache' in head or 'SPDX' in head):
            unsigned.append(rel)
    assert not unsigned
