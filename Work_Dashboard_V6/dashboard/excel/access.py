# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Single entry point for reading/writing the workbook: prefers the live Excel copy, falls back to the file."""
import os, threading
from ..config import workbook_path, NO_EXCEL
from ..i18n import tr
from .errors import WorkbookLocked
from .xlsx_backend import XlsxBook
from .com_backend import NOT_OPEN, _with_live

EXCEL_LOCK=threading.Lock()

# Lock files desktop spreadsheet apps create next to a workbook while it is open. ORQESTRA can only edit a workbook
# live in Excel on Windows (through COM); any other app would keep its own copy and overwrite our save later.
LOCK_FILES=(('.~lock.{}#','LibreOffice / OpenOffice'),('~${}','Excel'))

def open_elsewhere(path):
    """(app, lock file) when another spreadsheet app has the workbook open, else None."""
    folder,name=os.path.split(path)
    for pattern,app in LOCK_FILES:
        if app=='Excel' and os.name=='nt':continue  # Windows Excel is handled through the live copy or the file lock
        lock=os.path.join(folder,pattern.format(name))
        if os.path.exists(lock):return app,lock
    return None

def use_book(fn,path=None,write=False):
    """Run fn(book) against the workbook, preferring the live copy open in Excel; save afterwards when write=True.
    A failed write leaves the workbook unchanged (the file is only saved on success; live Excel edits are rolled back)."""
    try:return _use_book(fn,path,write)
    except BaseException as e:
        if write and not getattr(e,'partial',False):
            try:e.rolled_back=True
            except AttributeError:pass
        raise

def _use_book(fn,path=None,write=False):
    path=path or workbook_path()
    if not os.path.exists(path):
        err=FileNotFoundError(tr('server.workbook.notFound',path=path)); err.code='workbook_not_found'; raise err
    with EXCEL_LOCK:
        if not NO_EXCEL:  # tests run without desktop Excel so they never touch a workbook open on this PC
            result=_with_live(path,fn,write,deep=False)
            if result is not NOT_OPEN:return result
        if write:
            other=open_elsewhere(path)
            if other:raise WorkbookLocked(tr('server.workbook.openElsewhere',app=other[0],lock=other[1]))
        try:
            book=XlsxBook(path,write)
            try:
                result=fn(book)
                if write:book.save()
                return result
            finally:book.close()
        except PermissionError:
            # File is locked: it may be open in an Excel instance that did not show up in the fast lookup.
            if not NO_EXCEL:
                result=_with_live(path,fn,write,deep=True)
                if result is not NOT_OPEN:return result
            raise WorkbookLocked(tr('server.workbook.locked'))
