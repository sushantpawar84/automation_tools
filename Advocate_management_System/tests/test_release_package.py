from dashboard import config
from scripts.release_version import next_version, reserve_version
import pytest


def test_frozen_paths_separate_bundled_assets_from_user_data(tmp_path):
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
