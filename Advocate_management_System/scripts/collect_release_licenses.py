# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Write notices for the Python runtime and third-party packages shipped in ACMS."""
from importlib.metadata import distribution
from pathlib import Path, PurePosixPath
import sys
import sysconfig


PACKAGES = ('openpyxl', 'et_xmlfile', 'pypdf', 'PyInstaller') + (('pywin32',) if sys.platform == 'win32' else ())


def python_license():
    candidates = [
        Path(sys.base_prefix) / 'LICENSE.txt',
        Path(sysconfig.get_path('stdlib')) / 'LICENSE.txt',
        Path(sys.base_prefix) / 'Resources' / 'English.lproj' / 'License.rtf',
    ]
    for path in candidates:
        if path.is_file():
            return path.read_text(encoding='utf-8', errors='replace')
    raise RuntimeError(f'Python runtime license was not found in: {candidates}')


def license_files(package):
    dist = distribution(package)
    declared = dist.metadata.get_all('License-File') or []
    files = list(dist.files or ())
    found = []
    for item in declared:
        suffix = PurePosixPath(item).as_posix().lower()
        for file in files:
            if PurePosixPath(str(file)).as_posix().lower().endswith(suffix):
                path = Path(dist.locate_file(file))
                if path.is_file():
                    found.append((str(file), path.read_text(encoding='utf-8', errors='replace')))
    if not found:
        raise RuntimeError(f'{dist.metadata["Name"]} {dist.version} has no readable declared license files')
    return dist, found


def main(output):
    sections = [
        f'ACMS {sys.platform} runtime notices\nPython {sys.version.split()[0]} runtime license\n\n'
        + python_license()
    ]
    for package in PACKAGES:
        dist, notices = license_files(package)
        seen = set()
        for filename, text in notices:
            if text in seen:
                continue
            seen.add(text)
            sections.append(
                f'{dist.metadata["Name"]} {dist.version} — {filename}\n\n{text}'
            )
    Path(output).write_text('\n\n'.join(sections), encoding='utf-8')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: collect_release_licenses.py OUTPUT')
    main(sys.argv[1])
