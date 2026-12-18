# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Worksheet layout: header-row detection, column mapping, dropdown lists and adding missing columns."""
from datetime import datetime, date
import re
from .config import CONFIG, read_json, write_json, task_sheet_name
from .utils import norm, blank, cell, id_str
from .i18n import tr, field

FIELD_SYNONYMS={  # canonical field -> header names recognised automatically (earlier names win)
 'Task ID':['Task ID','ID','Task No','Ticket','Ticket ID','Key','Item ID','Ref','Reference'],
 'Task / Outcome':['Task / Outcome','Task','Tasks','Task Name','Title','Outcome','Summary','Action Item','Item','Subject','Description'],
 'Category':['Category'],
 'Sub-Category':['Sub-Category','Subcategory'],
 'Owner':['Owner','Assignee','Assigned To','Responsible'],
 'Priority':['Priority'],
 'Source':['Source'],
 'Start Date':['Start Date','Start'],
 'Due Date':['Due Date','Due','Deadline','Target Date','ETA'],
 'Status':['Status','Task Status','Current Status','State'],
 'Progress %':['Progress %','Progress','% Complete','Percent Complete','Completion %'],
 'Next Action':['Next Action','Next Step','Next Steps'],
 'Waiting On / Dependency':['Waiting On / Dependency','Waiting On','Dependency'],
 'Dependencies':['Dependencies','Depends On','Dependent On','Predecessors','Blocked By'],
 'Last Updated':['Last Updated','Last Update','Updated On','Updated','Last Modified','Modified'],
 'Closure Evidence / Notes':['Closure Evidence / Notes','Comments/Notes','Notes','Note','Comments','Comment','Remarks'],
 'Client ID':['Client ID'],
 'Case ID':['Case ID','Matter ID'],
}

# Fields the user can map explicitly in the worksheet dialog ('' = none / create when needed).
MAPPABLE={'Task / Outcome':'Task','Status':'Status','Task ID':'Task ID','Start Date':'Start Date','Last Updated':'Last Updated','Closure Evidence / Notes':'Notes / Comments'}

CANON={norm(s):f for f,ss in FIELD_SYNONYMS.items() for s in ss}

def guess_header_row(rows):
    """First row (within 25) with a recognised Status header; otherwise the row with the most text cells."""
    best=(0,1)
    for i,row in enumerate(rows[:25]):
        texts=[norm(v) for v in row if isinstance(v,str) and v.strip()]
        if len(texts)>=2 and any(CANON.get(t)=='Status' for t in texts):return i+1
        if len(texts)>best[0]:best=(len(texts),i+1)
    return best[1]

def header_cells(rows,hr):
    return {c:str(v).strip() for c,v in enumerate(rows[hr-1] if 0<hr<=len(rows) else (),1) if not blank(v)}

def auto_fields(headers):
    by_norm={}
    for c,name in headers.items():by_norm.setdefault(norm(name),c)
    fields={}
    for f,syns in FIELD_SYNONYMS.items():
        for s in syns:
            c=by_norm.get(norm(s))
            if c and c not in fields.values():fields[f]=c; break
    return fields

def resolve_layout(rows,cfg=None):
    """Returns (header_row, {canonical field: column}, {column: header text}) using saved settings + auto-detection."""
    cfg=read_json(CONFIG,{}) if cfg is None else cfg
    hr=int(cfg.get('headerRow') or 0) or guess_header_row(rows)
    headers=header_cells(rows,hr); fields=auto_fields(headers)
    for f,h in (cfg.get('columns') or {}).items():
        if f not in MAPPABLE:continue
        fields.pop(f,None)
        if h:
            c=next((c for c,n in headers.items() if n==h),None)
            if c is None:raise ValueError(tr('server.layout.columnMissing',column=h,field=field(MAPPABLE[f]),row=hr))
            for k in [k for k,v in fields.items() if v==c]:fields.pop(k)
            fields[f]=c
    missing=[MAPPABLE[f] for f in ('Task / Outcome','Status') if f not in fields]
    if missing:raise ValueError(tr('server.layout.requiredMissing',fields=' / '.join(field(m) for m in missing),row=hr))
    return hr,fields,headers

def check_task_sheet(book,name=None):
    name=name or task_sheet_name()
    if not book.has_sheet(name):raise ValueError(tr('server.layout.sheetMissing',sheet=name))
    return name

def master_lists(book):
    if not book.has_sheet('Master Lists'):return {}
    rows=book.rows('Master Lists')
    hdr=[norm(v) for v in (rows[0] if rows else ())]
    known=any(h in hdr for h in ('category','taskstatus','status','priority','source','subcategory'))
    def col(names,fallback):
        for n in names:
            if n in hdr:return hdr.index(n)
        return fallback if not known else None
    def values(i):return [] if i is None else [r[i] for r in rows[1:] if i<len(r) and not blank(r[i])]
    return {'categories':values(col(['category'],0)),'statuses':values(col(['taskstatus','status'],1)),
            'priorities':values(col(['priority'],2)),'sources':values(col(['source'],3)),'subcategories':values(col(['subcategory'],6))}

def read_lists(book,rows,hr,fields):
    """Dropdown values: the 'Master Lists' sheet when present, otherwise the distinct values already used in the task sheet."""
    master=master_lists(book)
    def distinct(f):
        if f not in fields:return []
        seen={}
        for r in range(hr+1,len(rows)+1):
            v=cell(rows,r,fields[f])
            if not blank(v) and not isinstance(v,(datetime,date)):seen.setdefault(str(v).strip().lower(),str(v).strip())
        return sorted(seen.values(),key=str.lower)
    out={k:master.get(k) or distinct(f) for k,f in (('categories','Category'),('subcategories','Sub-Category'),('priorities','Priority'),('sources','Source'))}
    statuses=list(master.get('statuses') or [])
    for v in distinct('Status'):
        if v.lower() not in {str(s).lower() for s in statuses}:statuses.append(v)
    if not statuses:statuses=['Not Started','In Progress','Waiting','Completed']
    if 'completed' not in {str(s).lower() for s in statuses}:statuses.append('Completed')
    out['statuses']=statuses
    return out

def find_row(rows,header_row,fields,task_id):
    task_id=str(task_id).strip()
    m=re.fullmatch(r'ROW-(\d+)',task_id)
    if m:
        r=int(m.group(1))
        if r>header_row and not blank(cell(rows,r,fields['Task / Outcome'])):return r
    if 'Task ID' in fields:
        for r in range(header_row+1,len(rows)+1):
            v=cell(rows,r,fields['Task ID'])
            if not blank(v) and id_str(v)==task_id:return r
    raise ValueError(tr('server.task.notFound',id=task_id))

def ensure_column(sh,hr,fields,headers,field,name,width,created):
    """Return the column for `field`, adding it as a new header in the first fully blank column after the headers."""
    if field in fields:return fields[field]
    if name.lower() in {h.lower() for h in headers.values()}:name='Dashboard '+name
    c=max(list(headers)+[0])+1
    while any(not blank(cell(sh.rows,r,c)) for r in range(1,len(sh.rows)+1)):c+=1
    sh.add_column(hr,c,name,width); fields[field]=c; headers[c]=name; created[field]=name
    return c

def remember_columns(created):
    if not created:return
    cfg=read_json(CONFIG,{}); cfg.setdefault('columns',{}).update(created); write_json(CONFIG,cfg)
