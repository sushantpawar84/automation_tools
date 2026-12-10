# Today Work Dashboard
# Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Check (and optionally install) everything Today Work Dashboard needs.

Usage (from the app folder):
    python scripts/check_prerequisites.py            # report only
    python scripts/check_prerequisites.py --install  # also pip-install missing Python packages
Exit code 0 = ready to run, 1 = something required is missing.
"""
import importlib.util, os, platform, site, socket, subprocess, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # the app folder (this script lives in scripts/)
SETUP_DOC = os.path.join('docs', 'user-guide', 'SETUP_README.txt')
APP_FILES = ('today_dashboard.py', os.path.join('dashboard', 'server.py'), os.path.join('static', 'index.html'))
OS = platform.system()  # 'Windows' | 'Darwin' | 'Linux'
OK, MISS, WARN = '[ OK ]', '[MISSING]', '[ WARN ]'
problems = []

def line(tag, msg): print(f'{tag} {msg}')

def have(module): return importlib.util.find_spec(module) is not None

def in_venv(): return sys.prefix != getattr(sys, 'base_prefix', sys.prefix)

def pip_cmd(*pkgs):
    # --user only where the user site is used and Python's own folder is read-only (e.g. a system-wide install);
    # the no-admin embeddable Python ignores the user site, so it installs into its own folder.
    user = not in_venv() and site.ENABLE_USER_SITE and not os.access(sys.prefix, os.W_OK)
    return [os.path.basename(sys.executable), '-m', 'pip', 'install', *(['--user'] if user else []), *pkgs]

def pip_install(*pkgs):
    cmd = [sys.executable] + pip_cmd(*pkgs)[1:]
    print('       running:', ' '.join(cmd))
    ok = subprocess.call(cmd) == 0
    if not ok and OS == 'Linux':
        print('       pip was refused (common on Ubuntu/Debian 23+). Use the system package instead, e.g.\n'
              '         sudo apt install python3-openpyxl\n       or a virtual environment (see ' + SETUP_DOC + ', Linux notes).')
    importlib.invalidate_caches()
    return ok

def main():
    install = '--install' in sys.argv
    print(f'Today Work Dashboard - prerequisite check ({OS} {platform.release()}, Python at {sys.executable})\n')

    # 1. Python version
    if sys.version_info >= (3, 8):
        line(OK, f'Python {platform.python_version()}')
    else:
        line(MISS, f'Python {platform.python_version()} is too old - Python 3.8 or newer is required (see {SETUP_DOC}, step 1).')
        problems.append('python')

    # 2. pip
    if have('pip'):
        line(OK, 'pip')
    else:
        line(MISS, 'pip - install it: ' + {'Linux': 'sudo apt install python3-pip  (Fedora: sudo dnf install python3-pip)',
                                            'Darwin': 'python3 -m ensurepip --upgrade'}.get(OS, 'py -m ensurepip --upgrade'))
        problems.append('pip')

    # 3. tkinter (Windows file open/save dialogs)
    if have('tkinter'):
        line(OK, 'tkinter (file dialogs)')
    elif OS == 'Windows':
        line(OK, 'file dialogs (Windows dialogs; tkinter is not installed)')
    else:
        hint = {'Linux': 'sudo apt install python3-tk  (Fedora: sudo dnf install python3-tkinter, Arch: sudo pacman -S tk)',
                'Darwin': 'brew install python-tk   (or install Python from python.org, which includes it)'}.get(
                OS, 're-run the Python installer -> Modify -> tick "tcl/tk and IDLE"')
        line(MISS, 'tkinter - needed for "Select Excel file" / "Create new Excel" dialogs. Install: ' + hint)
        problems.append('tkinter')

    # 4. Python packages
    pkgs = [('openpyxl', 'openpyxl', True, 'reads and writes .xlsx workbooks')]
    if OS == 'Windows':
        pkgs.append(('win32com', 'pywin32', False, 'work on a workbook while it is open in desktop Excel'))
    for module, pkg, required, why in pkgs:
        if have(module):
            line(OK, f'{pkg} ({why})'); continue
        if install and have('pip'):
            if pip_install(pkg) and have(module):
                line(OK, f'{pkg} installed'); continue
        tag = MISS if required else WARN
        line(tag, f'{pkg} - {why}. Install: {" ".join(pip_cmd(pkg))}'
                  + ('' if install else '   (or run this script with --install)'))
        if required: problems.append(pkg)

    # 5. App files
    missing = [f for f in APP_FILES if not os.path.exists(os.path.join(HERE, f))]
    if missing:
        line(MISS, f'application files not found in {HERE}: ' + ', '.join(missing)); problems.append('files')
    else:
        line(OK, 'application files')
    if not os.access(HERE, os.W_OK):
        line(MISS, f'the app folder is not writable ({HERE}); settings cannot be saved. Copy the app to a folder you own.')
        problems.append('write')

    # 6. Port 8765
    with socket.socket() as s:
        busy = s.connect_ex(('127.0.0.1', 8765)) == 0
    line(OK if not busy else WARN, 'port 8765 is free' if not busy else
         'port 8765 is in use - the dashboard is probably already running (open http://127.0.0.1:8765)')

    # 7. Excel (optional)
    if OS == 'Windows':
        try:
            import winreg
            winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r'Excel.Application'))
            line(OK, 'Microsoft Excel (optional) found')
        except OSError:
            line(WARN, 'Microsoft Excel not found - optional; the dashboard works with the .xlsx file directly.')
    else:
        line(OK, 'Excel is optional on this system (use Excel / LibreOffice / Numbers to view the workbook; close it before making changes from the dashboard)')

    print()
    if problems:
        print('NOT READY - fix the items marked [MISSING] above, then run this check again.')
        return 1
    print('READY - start the dashboard with ' + ('Start_Today_Dashboard.bat' if OS == 'Windows' else './start_today_dashboard.sh'))
    return 0

if __name__ == '__main__':
    sys.exit(main())
