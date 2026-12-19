# ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
"""PyInstaller entry point for the compiled-only Windows and macOS releases."""
import os
import sys

from dashboard.config import DATA_DIR, RESOURCE_DIR
from dashboard.server import main

SMOKE_WORKBOOK = os.path.join(DATA_DIR, '.acms-release-smoke.xlsx')
SMOKE_TEXT = os.path.join(DATA_DIR, '.acms-release-smoke.txt')
SMOKE_PDF = os.path.join(DATA_DIR, '.acms-release-smoke.pdf')
SMOKE_CLIENT = 'Compiled Release Smoke Client'


def release_smoke():
    """Prepare isolated workbook and documents for compiled API CRUD smoke checks."""
    if not getattr(sys, 'frozen', False):
        raise RuntimeError('release smoke checks must run from the frozen executable')
    if not os.path.isfile(os.path.join(RESOURCE_DIR, 'static', 'index.html')):
        raise RuntimeError('bundled dashboard assets are missing')
    try:
        if os.path.commonpath([os.path.abspath(DATA_DIR), os.path.abspath(RESOURCE_DIR)]) == os.path.abspath(RESOURCE_DIR):
            raise RuntimeError('user data must be outside the temporary application bundle')
    except ValueError as exc:
        raise RuntimeError('application resources and user data must be on the same volume') from exc

    os.makedirs(DATA_DIR, exist_ok=True)
    from dashboard.acms import documents
    from pypdf import PdfWriter

    with open(SMOKE_TEXT, 'w', encoding='utf-8') as stream:
        stream.write('ACMS compiled release document extraction check.')
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    with open(SMOKE_PDF, 'wb') as stream:
        writer.write(stream)
    if documents.pdf_text(SMOKE_PDF) is None:
        raise RuntimeError('PDF support is missing from the frozen application')
    if sys.platform == 'win32' and not documents.WINDOWS_OCR.strip():
        raise RuntimeError('Windows OCR support is missing from the frozen application')
    print('ACMS_RELEASE_SMOKE_PREPARED', flush=True)


def release_smoke_verify():
    """Verify the API-created module record was persisted to the isolated Excel workbook."""
    if not getattr(sys, 'frozen', False):
        raise RuntimeError('release smoke checks must run from the frozen executable')
    from openpyxl import load_workbook

    if not os.path.isfile(SMOKE_WORKBOOK):
        raise RuntimeError('the isolated ACMS smoke workbook is missing')
    workbook = load_workbook(SMOKE_WORKBOOK, read_only=True, data_only=True)
    try:
        if 'Clients' not in workbook.sheetnames:
            raise RuntimeError('the ACMS Clients worksheet was not created')
        sheet = workbook['Clients']
        rows = sheet.iter_rows(values_only=True)
        headers = next(rows, ())
        if 'Name' not in headers:
            raise RuntimeError('the persisted Clients worksheet has no Name column')
        name_index = headers.index('Name')
        if not any(row[name_index] == SMOKE_CLIENT for row in rows):
            raise RuntimeError('the ACMS CRUD record was not persisted to Excel')
    finally:
        workbook.close()
    print('ACMS_RELEASE_SMOKE_VERIFY_OK', flush=True)


if __name__ == '__main__':
    if '--release-smoke' in sys.argv[1:]:
        release_smoke()
    elif '--release-smoke-verify' in sys.argv[1:]:
        release_smoke_verify()
    else:
        main()
