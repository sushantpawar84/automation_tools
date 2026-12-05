# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Generating new Task IDs that follow the sheet's existing pattern and are never duplicated."""
import re
from .utils import blank, cell, id_str

def new_id(rows,hr,col):
    """Next ID following the most common existing pattern, e.g. T-041 -> T-042, 17 -> 18."""
    groups={}
    for r in range(hr+1,len(rows)+1):
        v=cell(rows,r,col)
        if isinstance(v,(int,float)) and not isinstance(v,bool) and float(v).is_integer():groups.setdefault(('',0,True),[]).append(int(v)); continue
        m=re.fullmatch(r'([^=]*?)(\d+)',str(v or '').strip())
        if m:groups.setdefault((m.group(1),len(m.group(2)),False),[]).append(int(m.group(2)))
    if not groups:return 'T-001'
    key=max(groups,key=lambda k:len(groups[k])); n=max(groups[key])+1
    return n if key[2] else key[0]+str(n).zfill(key[1])

def existing_ids(rows,hr,fields):
    out=set()
    for r in range(hr+1,len(rows)+1):
        if blank(cell(rows,r,fields['Task / Outcome'])):continue
        v=cell(rows,r,fields['Task ID']) if 'Task ID' in fields else None
        out.add(f'ROW-{r}' if blank(v) else id_str(v))
    return out

def unique_id(tid,ids):
    """Bump a generated ID until it is not already used (manually typed IDs can break the sequence)."""
    while id_str(tid) in ids:
        if isinstance(tid,int):tid+=1; continue
        m=re.fullmatch(r'(.*?)(\d+)',str(tid))
        tid=(m.group(1)+str(int(m.group(2))+1).zfill(len(m.group(2)))) if m else str(tid)+'-1'
    return tid
