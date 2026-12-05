# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Task dependencies: normalising the ID list, checking the tasks exist and detecting circular dependencies."""
import re
from .utils import blank, cell
from .i18n import tr

DEP_ID=re.compile(r'[\w.\-/ ]{1,40}')

def clean_deps(value,self_id=None):
    """Normalise a dependency list to 'ID1,ID2'; rejects malformed IDs (e.g. Excel formulas) and self-references."""
    ids=[]
    for x in re.split(r'[,;\n]',str(value or '')):
        x=x.strip()
        if not x:continue
        if not DEP_ID.fullmatch(x):raise ValueError(tr('server.dependency.invalidId',id=x[:40]))
        if self_id is not None and x==str(self_id).strip():raise ValueError(tr('server.dependency.self'))
        if x not in ids:ids.append(x)
    if len(ids)>50:raise ValueError(tr('server.dependency.tooMany'))
    return ','.join(ids)

def check_dep_cycle(rows,hr,fields,task_id,deps):
    """Raise if making task_id depend on deps would create a circular dependency."""
    if not deps or 'Dependencies' not in fields:return
    task_id=str(task_id).strip(); graph={}
    for r in range(hr+1,len(rows)+1):
        if blank(cell(rows,r,fields['Task / Outcome'])):continue
        v=cell(rows,r,fields['Task ID']) if 'Task ID' in fields else None
        key=f'ROW-{r}' if blank(v) else str(v).strip()
        graph[key]=[x.strip() for x in str(cell(rows,r,fields['Dependencies']) or '').split(',') if x.strip()]
    graph[task_id]=deps.split(',')
    seen=set(); stack=list(graph[task_id])
    while stack:
        x=stack.pop()
        if x==task_id:raise ValueError(tr('server.dependency.cycle',id=task_id))
        if x in seen:continue
        seen.add(x); stack.extend(graph.get(x,[]))

def check_deps_exist(deps,ids):
    missing=[x for x in deps.split(',') if x and x not in ids]
    if missing:raise ValueError(tr('server.dependency.missing',ids=', '.join(missing)))
