# -*- mode: python ; coding: utf-8 -*-
# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
from pathlib import Path
import sys
from PyInstaller.utils.hooks import collect_submodules

root = Path(SPECPATH)
build_version = (root / 'app_version.txt').read_text(encoding='ascii').strip()
version_tuple = tuple(map(int, build_version.split('.'))) + (0,)
hiddenimports = collect_submodules('pypdf')
platform_options = {}
if sys.platform == 'win32':
    from PyInstaller.utils.win32.versioninfo import VSVersionInfo, FixedFileInfo, StringFileInfo, StringTable, StringStruct, VarFileInfo, VarStruct
    hiddenimports += ['pythoncom', 'pywintypes', 'win32timezone', 'win32com.client']
    platform_options = {
        'icon': str(root / 'assets' / 'acms_icon.ico'),
        'version': VSVersionInfo(
            ffi=FixedFileInfo(filevers=version_tuple, prodvers=version_tuple, mask=0x3f, flags=0,
                             OS=0x40004, fileType=1, subtype=0, date=(0, 0)),
            kids=[
                StringFileInfo([StringTable('040904b0', [
                    StringStruct('ProductName', 'ACMS'),
                    StringStruct('FileDescription', 'Advocate Client Management System'),
                    StringStruct('FileVersion', build_version),
                    StringStruct('ProductVersion', build_version),
                    StringStruct('OriginalFilename', 'ACMS.exe'),
                ])]),
                VarFileInfo([VarStruct('Translation', [1033, 1200])]),
            ],
        ),
    }

a = Analysis(
    [str(root / 'acms_frozen_entry.py')],
    pathex=[str(root)],
    binaries=[],
    datas=[(str(root / 'static'), 'static'), (str(root / 'app_version.txt'), '.')],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['lxml', 'PIL', 'pptx'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='ACMS',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=sys.platform != 'darwin',
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    **platform_options,
)
if sys.platform == 'darwin':
    app = BUNDLE(
        exe,
        name='ACMS.app',
        bundle_identifier='com.acms.desktop',
        version=build_version,
        info_plist={
            'CFBundleDisplayName': 'ACMS',
            'CFBundleVersion': build_version,
            'CFBundleShortVersionString': build_version,
            'LSMinimumSystemVersion': '15.0',
            'NSHighResolutionCapable': True,
            'NSDocumentsFolderUsageDescription': 'ACMS reads and saves the workbooks and documents you choose.',
        },
    )
