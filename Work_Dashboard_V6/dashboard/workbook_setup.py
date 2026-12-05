# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Choosing a workbook: inspecting its sheets/columns and saving the selection."""
import os
from .config import CONFIG, read_json, write_json
from .excel import use_book
from .layout import MAPPABLE, auto_fields, header_cells, guess_header_row, resolve_layout
from .state import save_state, empty_state
from .i18n import tr, field

def inspect_sheet(path,sheet=None,header_row=None):
    """Describe a workbook for the worksheet/column selection dialog."""
    cfg=read_json(CONFIG,{}); same=os.path.normcase(os.path.abspath(cfg.get('workbookPath',''))) == os.path.normcase(os.path.abspath(path))
    def run(book):
        names=book.sheetnames; sh=sheet if sheet in names else None
        if not sh and same and cfg.get('taskSheet') in names:sh=cfg['taskSheet']
        if not sh:
            for n in names:
                rows=book.rows(n,25); f=auto_fields(header_cells(rows,guess_header_row(rows)))
                if 'Task / Outcome' in f and 'Status' in f:sh=n; break
        sh=sh or names[0]
        saved=same and sh==cfg.get('taskSheet')
        hr=int(header_row or 0) or (saved and int(cfg.get('headerRow') or 0)) or 0
        rows=book.rows(sh,max(25,hr))
        hr=hr or guess_header_row(rows)
        headers=header_cells(rows,hr); auto=auto_fields(headers)
        suggested={f:headers.get(auto.get(f),'') for f in MAPPABLE}
        if saved and int(cfg.get('headerRow') or hr)==hr:
            for f,h in (cfg.get('columns') or {}).items():
                if f in MAPPABLE and (h=='' or h in headers.values()):suggested[f]=h
        return {'path':path,'sheets':names,'sheet':sh,'headerRow':hr,'headers':list(headers.values()),'suggested':suggested,'labels':MAPPABLE}
    return use_book(run,path=path)

def set_workbook(d):
    p=d.get('workbook'); sh=d.get('taskSheet')
    if not p or not sh:raise ValueError(tr('server.setup.required'))
    p=os.path.abspath(p)
    try:hr=int(d.get('headerRow') or 0)
    except ValueError:raise ValueError(tr('server.setup.headerRowNumber'))
    cols={f:str((d.get('columns') or {}).get(f) or '') for f in MAPPABLE}
    for f in ('Task / Outcome','Status'):
        if not cols[f]:raise ValueError(tr('server.setup.selectColumn',field=field(MAPPABLE[f])))
    new={'workbookPath':p,'taskSheet':sh,'headerRow':hr,'columns':cols}
    def validate(book):
        if not book.has_sheet(sh):raise ValueError(tr('server.setup.sheetMissing'))
        resolve_layout(book.rows(sh),new)
    use_book(validate,path=p)
    old=read_json(CONFIG,{})
    write_json(CONFIG,new)
    if (old.get('workbookPath'),old.get('taskSheet'),(old.get('columns') or {}).get('Task ID'))!=(p,sh,cols['Task ID']):
        save_state(empty_state())
