# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Small value helpers shared by all modules (blank checks, dates, cell access, Task ID text)."""
import re
from datetime import datetime, date

def dt(v):
    if isinstance(v,datetime):return v.date()
    if isinstance(v,date):return v
    if not v:return None
    for f in ('%Y-%m-%d','%d-%b-%Y','%m/%d/%Y'):
        try:return datetime.strptime(str(v),f).date()
        except:pass

def norm(v):return re.sub(r'[^a-z0-9%]','',str(v or '').lower())

MAX_BLANK_RUN=200  # stop scanning after this many consecutive empty rows (guards against bogus sheet dimensions)

def blank(v):return v is None or str(v).strip()==''

def trim_rows(rows):
    # Always stream rows: ws.cell() on a read-only openpyxl sheet re-parses the XML per call and is O(n^2).
    out=[]; run=0
    for row in rows:
        out.append(tuple(row))
        if any(not blank(v) for v in row):run=0
        else:
            run+=1
            if run>=MAX_BLANK_RUN:break
    while out and all(blank(v) for v in out[-1]):out.pop()
    return out

def cell(rows,r,c):
    return rows[r-1][c-1] if 0<r<=len(rows) and 0<c<=len(rows[r-1]) else None

def id_str(v):
    if isinstance(v,float) and v.is_integer():v=int(v)
    return str(v).strip()

def fmt_day(d):
    from .i18n import current  # English month names only make sense in English; other languages get ISO dates
    return d.strftime('%d-%b-%Y') if current()=='en' else d.isoformat()
