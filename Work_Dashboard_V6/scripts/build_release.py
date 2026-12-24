#!/usr/bin/env python3
# ORQESTRA - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
"""Build platform-specific source ZIPs without developer files or local runtime data."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tempfile
import zipfile

APP_DIR = Path(__file__).resolve().parents[1]
COMMON_FILES = {
    'today_dashboard.py', 'requirements.txt', 'README.md', 'My_Task_Tracker_sample.xlsx',
    'scripts/check_prerequisites.py',
}
PLATFORM_FILES = {
    'windows': {'Start_Today_Dashboard.bat', 'scripts/start_orqestra.ps1', 'scripts/Create_Desktop_Shortcut.ps1'},
    'macos': {'Start_Today_Dashboard.command', 'start_today_dashboard.sh', 'scripts/create_desktop_shortcut.sh'},
}
DIRECTORY_TYPES = {
    'dashboard': {'.py'},
    'static': {'.html', '.css', '.js', '.json', '.svg', '.png', '.ico'},
    'assets': {'.png', '.ico', '.svg'},
    'docs/user-guide': {'.md', '.txt'},
}
REQUIRED_COMMON = COMMON_FILES | {
    'dashboard/server.py', 'dashboard/config.py', 'static/index.html', 'static/js/app.js',
    'static/locales/en.json', 'docs/user-guide/SETUP_README.txt',
}


def new_version():
    run = os.environ.get('GITHUB_RUN_ID')
    attempt = os.environ.get('GITHUB_RUN_ATTEMPT')
    if run is not None or attempt is not None:
        if not run or not attempt or not run.isdigit() or not attempt.isdigit():
            raise ValueError('GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT must both be positive integers')
        if int(run) < 1 or int(attempt) < 1:
            raise ValueError('GitHub run and attempt numbers must be positive')
        return f'6.{run}.{attempt}'
    return datetime.now(timezone.utc).strftime('%Y.%m.%d.%H%M%S%f')


def validate_version(version):
    if not re.fullmatch(r'[0-9]+(?:\.[0-9]+){1,5}(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?', version):
        raise ValueError('Version must be dotted numbers, optionally followed by a release suffix (for example 6.2-rc1)')
    if len(version) > 64:
        raise ValueError('Version must be at most 64 characters')


def include_file(name, platform):
    path = PurePosixPath(name)
    if path.is_absolute() or any(part.startswith('.') or part == '__pycache__' for part in path.parts):
        return False
    if name in COMMON_FILES | PLATFORM_FILES[platform]:
        return True
    return any(name.startswith(folder + '/') and path.suffix.lower() in extensions
               for folder, extensions in DIRECTORY_TYPES.items())


def git_output(app_dir, *args):
    return subprocess.check_output(['git', *args], cwd=app_dir)


def write_entry(archive, name, data, executable=False):
    info = zipfile.ZipInfo('ORQESTRA/' + name, (2026, 1, 1, 0, 0, 0))
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    archive.writestr(info, data)


def build_release(platform, version, app_dir=APP_DIR, output_dir=None):
    validate_version(version)
    if platform not in PLATFORM_FILES:
        raise ValueError(f'Unsupported platform: {platform}')
    app_dir = Path(app_dir).resolve()
    output_dir = Path(output_dir) if output_dir else app_dir / 'dist'
    name = f'ORQESTRA_{version}_{platform}.zip'
    destination = output_dir / name
    checksum_path = output_dir / (name + '.sha256')
    if destination.exists() or checksum_path.exists():
        raise FileExistsError(f'Release {version} already exists for {platform}; choose a new version')

    candidates = git_output(app_dir, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
    files = sorted({os.fsdecode(item) for item in candidates.split(b'\0') if item
                    and include_file(os.fsdecode(item), platform)})
    missing = (REQUIRED_COMMON | PLATFORM_FILES[platform]) - set(files)
    if missing:
        raise ValueError('Required release files are missing: ' + ', '.join(sorted(missing)))
    for name_in_repo in files:
        source = app_dir / name_in_repo
        if source.is_symlink() or not source.is_file() or app_dir not in source.resolve().parents:
            raise ValueError(f'Release source must be a regular file inside the app: {name_in_repo}')
    legal_files = {name: app_dir.parent / name for name in ('LICENSE', 'NOTICE')}
    for name_in_repo, source in legal_files.items():
        if source.is_symlink() or not source.is_file():
            raise ValueError(f'Repository {name_in_repo} is missing or is a symlink')

    metadata = {
        'application': 'ORQESTRA', 'version': version, 'platform': platform,
        'architecture': 'any (requires a compatible installed Python)',
        'python_required': '3.8+', 'bundled_python': False,
        'source_commit': git_output(app_dir, 'rev-parse', 'HEAD').decode().strip(),
        'source_dirty': bool(git_output(app_dir, 'status', '--porcelain', '--untracked-files=normal', '--', '.')),
        'built_at_utc': datetime.now(timezone.utc).isoformat(),
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.orqestra-build-', dir=output_dir) as staging:
        archive_path = Path(staging) / name
        with zipfile.ZipFile(archive_path, 'x') as archive:
            for relative in files:
                data = (app_dir / relative).read_bytes()
                executable = relative.endswith(('.sh', '.command'))
                if executable:
                    data = data.replace(b'\r\n', b'\n')
                write_entry(archive, relative, data, executable)
            for relative, source in legal_files.items():
                write_entry(archive, relative, source.read_bytes())
            write_entry(archive, 'VERSION.txt', (version + '\n').encode())
            write_entry(archive, 'release.json', (json.dumps(metadata, indent=2) + '\n').encode())
        with zipfile.ZipFile(archive_path) as archive:
            bad_file = archive.testzip()
            if bad_file:
                raise ValueError(f'Archive integrity check failed: {bad_file}')
        if archive_path.stat().st_size >= 95 * 1024 * 1024:
            raise ValueError('Release exceeds the 95 MiB publishing limit; do not commit oversized archives')
        digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
        staged_checksum = Path(staging) / checksum_path.name
        staged_checksum.write_text(f'{digest}  {name}\n', encoding='ascii')
        archive_path.rename(destination)
        staged_checksum.rename(checksum_path)
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--platform', choices=tuple(PLATFORM_FILES), default='windows')
    parser.add_argument('--version', help='Default: UTC timestamp locally, 6.<run ID>.<attempt> in GitHub Actions')
    parser.add_argument('--print-version', action='store_true')
    args = parser.parse_args()
    try:
        version = args.version or new_version()
        validate_version(version)
        if args.print_version:
            print(version)
        else:
            archive = build_release(args.platform, version)
            print(f'Built {archive} ({archive.stat().st_size / 1024 / 1024:.1f} MiB)')
            print(f'SHA-256: {archive}.sha256')
    except (OSError, ValueError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        parser.exit(1, f'Build failed: {exc}\n')


if __name__ == '__main__':
    main()
