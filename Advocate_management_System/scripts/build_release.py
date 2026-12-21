# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Build and smoke-test a source-free native Windows or macOS release."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import Request, urlopen
import zipfile

from scripts.collect_release_licenses import main as collect_licenses
from scripts.release_version import reserve_version

APP = Path(__file__).resolve().parents[1]
NOTICES = {'LICENSE', 'NOTICE', 'THIRD_PARTY_LICENSES.txt'}
MAC_FILES = {
    'ACMS.app/Contents/Info.plist',
    'ACMS.app/Contents/MacOS/ACMS',
    'ACMS.app/Contents/Resources/icon-windowed.icns',
    'ACMS.app/Contents/_CodeSignature/CodeResources',
}


def target_platform():
    if sys.platform == 'win32':
        return 'windows'
    if sys.platform == 'darwin' and platform.machine() in ('arm64', 'x86_64'):
        return 'macos_' + platform.machine()
    raise RuntimeError('Build on Windows, or on an arm64/x86_64 Mac. Cross-compilation is not supported.')


@contextmanager
def build_lock(app):
    lock = app / 'build-release.lock'
    try:
        descriptor = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise RuntimeError('A release build is locked. If a prior build crashed, confirm it stopped before removing build-release.lock.') from exc
    try:
        with os.fdopen(descriptor, 'w') as stream:
            stream.write(str(os.getpid()))
        yield
    finally:
        lock.unlink()


def validate_archive(archive, target):
    expected = NOTICES | ({'ACMS.exe'} if target == 'windows' else MAC_FILES)
    with zipfile.ZipFile(archive) as source:
        names = [entry.filename for entry in source.infolist() if not entry.is_dir()]
        if set(names) != expected or len(names) != len(expected):
            raise RuntimeError(f'Unexpected release archive contents: {names}')
        if source.testzip() is not None:
            raise RuntimeError('Release archive integrity check failed.')
        if target != 'windows':
            mode = source.getinfo('ACMS.app/Contents/MacOS/ACMS').external_attr >> 16
            if not mode & 0o111:
                raise RuntimeError('The Mac executable lost its executable permissions.')


def api(base, path, body=None):
    request = Request(base + path)
    if body is not None:
        request = Request(base + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    with urlopen(request, timeout=5) as response:
        return json.load(response)


def smoke_environment(data, scratch):
    env = dict(os.environ)
    # Never inherit development picker answers, a selected workbook, or an active session.
    for key in list(env):
        if key.startswith(('TODAY_DASHBOARD_', 'PYTHON', 'ACMS_PICKER_')):
            del env[key]
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    env.update(
        TODAY_DASHBOARD_DATA_DIR=str(data), TODAY_DASHBOARD_NO_BROWSER='1',
        TODAY_DASHBOARD_NO_EXCEL='1', TODAY_DASHBOARD_PORT=str(port),
        TEMP=str(scratch), TMP=str(scratch), TMPDIR=str(scratch),
    )
    if sys.platform == 'win32':
        windows = Path(os.environ['SystemRoot'])
        env['PATH'] = os.pathsep.join((str(windows / 'System32'), str(windows)))
    else:
        # Native helpers use absolute paths; no external Python or development tools are available.
        empty_bin = scratch / 'empty-bin'
        empty_bin.mkdir()
        env['PATH'] = str(empty_bin)
    return env, f'http://127.0.0.1:{port}'


def stop_process_tree(process):
    if sys.platform == 'win32':
        if process.poll() is None:
            subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'], check=True, capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        if sys.platform != 'win32':
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
        process.wait(timeout=10)


def smoke_release(executable, scratch, version):
    data = scratch / 'isolated-user-data'
    env, base = smoke_environment(data, scratch)
    subprocess.run([str(executable), '--release-smoke'], cwd=scratch, env=env, check=True, timeout=60)
    log = scratch / 'server.log'
    with log.open('w', encoding='utf-8') as output:
        process = subprocess.Popen(
            [str(executable)], cwd=scratch, env=env, stdout=output, stderr=subprocess.STDOUT,
            start_new_session=sys.platform != 'win32',
        )
        try:
            deadline = time.monotonic() + 60
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f'Packaged server exited early:\n{log.read_text(encoding="utf-8")}')
                try:
                    fresh = api(base, '/api/config')
                    break
                except URLError as exc:
                    if time.monotonic() >= deadline:
                        raise RuntimeError(f'Packaged server did not start:\n{log.read_text(encoding="utf-8")}') from exc
                    time.sleep(.5)
            if fresh['configured'] or fresh['exists'] or fresh['version'] != version:
                raise RuntimeError(f'Expected a fresh profile and version {version}, got {fresh}')
            for path in ('/', '/img/acms-logo.svg'):
                with urlopen(base + path, timeout=5) as response:
                    if response.status != 200:
                        raise RuntimeError(f'Missing packaged asset {path}')
            columns = api(base, '/api/action', {'action': 'newColumns'})['columns']
            api(base, '/api/action', {
                'action': 'createWorkbook', 'path': str(data / '.acms-release-smoke.xlsx'), 'columns': columns,
            })
            client = api(base, '/api/action', {
                'action': 'acms.save', 'entity': 'clients',
                'values': {'clientType': 'Individual', 'name': 'Compiled Release Smoke Client', 'conflictCheck': 'Cleared'},
            })
            for extension in ('txt', 'pdf'):
                document = api(base, '/api/action', {
                    'action': 'acms.save', 'entity': 'documents',
                    'values': {'title': f'Release smoke {extension}', 'category': 'Other',
                               'filePath': str(data / f'.acms-release-smoke.{extension}')},
                })
                extracted = api(base, '/api/action', {'action': 'acms.docText', 'id': document['id'], 'ocr': False})
                if extracted.get('text') is None or (extension == 'txt' and 'document extraction check' not in extracted['text']):
                    raise RuntimeError(f'Packaged {extension} extraction failed: {extracted}')
            db = api(base, '/api/acms/data')['db']
            if not any(row['clientId'] == client['id'] for row in db['clients']) or len(db['documents']) != 2:
                raise RuntimeError('Packaged CRUD records were not read back from Excel.')
            meta = api(base, '/api/acms/meta')
            if sys.platform == 'win32' and not meta['ocr']['windows']:
                raise RuntimeError('Native Windows OCR support is missing.')
        finally:
            stop_process_tree(process)
    subprocess.run([str(executable), '--release-smoke-verify'], cwd=scratch, env=env, check=True, timeout=60)


def build(requested=None, expected_arch=None):
    target = target_platform()
    if expected_arch and platform.machine().lower() != expected_arch.lower():
        raise RuntimeError(f'Expected {expected_arch}, but this Python runs on {platform.machine()}.')
    subprocess.run([sys.executable, '-m', 'PyInstaller', '--version'], check=True)
    with build_lock(APP):
        version = reserve_version(APP, requested)
        dist = APP / 'dist'
        dist.mkdir(exist_ok=True)
        archive = dist / f'ACMS_{version}_{target}.zip'
        with tempfile.TemporaryDirectory(prefix='acms-release-') as directory:
            scratch = Path(directory).resolve()
            built = scratch / 'dist'
            env = dict(os.environ)
            if sys.platform == 'darwin':
                env['MACOSX_DEPLOYMENT_TARGET'] = '15.0'
            subprocess.run([
                sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean', '--log-level', 'WARN',
                '--distpath', str(built), '--workpath', str(scratch / 'work'), str(APP / 'acms.spec'),
            ], cwd=APP, env=env, check=True)
            stage = scratch / 'stage'
            stage.mkdir()
            if target == 'windows':
                shutil.copy2(built / 'ACMS.exe', stage / 'ACMS.exe')
            else:
                bundle = stage / 'ACMS.app'
                shutil.copytree(built / 'ACMS.app', bundle, symlinks=True)
                executable = bundle / 'Contents' / 'MacOS' / 'ACMS'
                archs = subprocess.check_output(['/usr/bin/lipo', '-archs', str(executable)], text=True).split()
                if archs != [platform.machine()]:
                    raise RuntimeError(f'Expected native {platform.machine()} binary, got {archs}')
                subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)
                from dashboard.file_dialogs import MAC_DIALOG
                subprocess.run(['/usr/bin/osacompile', '-o', str(scratch / 'picker.scpt'), '-'],
                               input=MAC_DIALOG, text=True, check=True)
            for name in ('LICENSE', 'NOTICE'):
                shutil.copy2(APP.parent / name, stage / name)
            collect_licenses(stage / 'THIRD_PARTY_LICENSES.txt')
            candidate = scratch / archive.name
            if target == 'windows':
                with zipfile.ZipFile(candidate, 'w', compression=zipfile.ZIP_DEFLATED) as output:
                    for file in stage.iterdir():
                        output.write(file, file.name)
            else:
                subprocess.run(['/usr/bin/ditto', '-c', '-k', '--norsrc', str(stage), str(candidate)], check=True)
            validate_archive(candidate, target)
            extracted = scratch / 'extracted'
            extracted.mkdir()
            if target == 'windows':
                with zipfile.ZipFile(candidate) as source:
                    source.extractall(extracted)
                executable = extracted / 'ACMS.exe'
            else:
                subprocess.run(['/usr/bin/ditto', '-x', '-k', str(candidate), str(extracted)], check=True)
                executable = extracted / 'ACMS.app' / 'Contents' / 'MacOS' / 'ACMS'
                subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', str(extracted / 'ACMS.app')], check=True)
            smoke_release(executable, scratch, version)
            shutil.copy2(candidate, archive)
        checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
        archive.with_suffix('.zip.sha256').write_text(f'{checksum}  {archive.name}\n', encoding='ascii')
        print(f'Verified release: {archive} ({archive.stat().st_size / 1024**2:.1f} MB)')
        print('Fresh setup, assets, CRUD, Excel persistence and document extraction passed without Python on PATH.')
        return archive


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', help='Strictly newer major.minor.patch; default: next patch.')
    parser.add_argument('--expected-arch', help='Reject a runner/interpreter with the wrong architecture.')
    args = parser.parse_args()
    build(args.version, args.expected_arch)
