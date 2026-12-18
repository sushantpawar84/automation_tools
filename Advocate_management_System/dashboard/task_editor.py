# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Create task and Edit task. Everything is validated before the first cell is written,
and a failure while writing is rolled back, so the workbook is never left half-updated."""
from datetime import datetime
from .utils import blank, cell, dt, id_str, fmt_day
from .state import state, save_state, unplace, current_day
from .excel import use_book
from .layout import check_task_sheet, resolve_layout, read_lists, find_row, ensure_column, remember_columns
from .dependencies import clean_deps, check_dep_cycle, check_deps_exist
from .validation import date_field, check_dates, check_text, check_list
from .task_ids import new_id, existing_ids, unique_id
from .i18n import tr, field

def edit_task(task_id, updates):
    """Edit an existing task. Only the task name and form fields can change; everything is validated before writing,
    and a failure while writing restores the old values."""
    updates=dict(updates or {})
    deps=clean_deps(updates.pop('Dependencies'),task_id) if 'Dependencies' in updates else None
    editable={'Task / Outcome':500}|{f:200 for _,f,_ in FORM_FIELDS if f not in DATE_FIELDS}
    upd={}
    for f,v in updates.items():
        if f in DATE_FIELDS:upd[f]=date_field(v,f)
        elif f in editable:
            v=str(v or '').strip(); check_text('Task name' if f=='Task / Outcome' else f,v,editable[f]); upd[f]=v or None
    if 'Task / Outcome' in upd and not upd['Task / Outcome']:raise ValueError(tr('server.task.nameEmpty'))
    lkeys={f:lk for _,f,lk in FORM_FIELDS}
    created={}
    def run(book):
        created.clear()
        sh=book.sheet(check_task_sheet(book)); rows=sh.rows; hr,fields,headers=resolve_layout(rows); r=find_row(rows,hr,fields,task_id)
        lists=read_lists(book,rows,hr,fields)
        empty=[f for f in REQUIRED_FIELDS if f in upd and f in fields and not upd[f]]
        if empty:raise ValueError(tr('server.task.requiredEmpty',fields=', '.join(field(f) for f in sorted(empty))))
        for f,v in upd.items():
            if f in fields and f not in DATE_FIELDS:check_list(f,v,lists,lkeys.get(f))
        cur=lambda f:dt(cell(rows,r,fields[f])) if f in fields else None
        check_dates(upd['Start Date'] if 'Start Date' in upd else cur('Start Date'),upd['Due Date'] if 'Due Date' in upd else cur('Due Date'))
        if deps:
            check_deps_exist(deps,existing_ids(rows,hr,fields))
            check_dep_cycle(rows,hr,fields,task_id,deps)
        # --- validation done; from here on every change is undone if anything fails ---
        for f,v in upd.items():
            if f in fields:sh.set(r,fields[f],v)
        if deps is not None and (deps or 'Dependencies' in fields):
            sh.set(r,ensure_column(sh,hr,fields,headers,'Dependencies','Dependencies',25,created),deps or None)
        sh.set(r,ensure_column(sh,hr,fields,headers,'Last Updated','Last Updated',18,created),datetime.now().replace(microsecond=0))
    use_book(run,write=True)
    remember_columns(created)

FORM_FIELDS=[('category','Category','categories'),('subcategory','Sub-Category','subcategories'),('owner','Owner',None),('priority','Priority','priorities'),('source','Source','sources'),('startDate','Start Date',None),('dueDate','Due Date',None),
             ('clientId','Client ID',None),('caseId','Case ID',None)]

LINK_FIELDS=('Client ID','Case ID')  # ACMS links: the column is added when a task is linked to a client / case

REQUIRED_FIELDS={'Category','Owner','Priority','Source'}

DATE_FIELDS={'Start Date','Due Date'}

def add_task(d):
    """Append a task (Status Not Started, a 'Task created on' comment). It joins today's list only when addToToday is
    set (the default); otherwise it goes to the task list. Everything is validated before the first cell is written;
    a failure while writing is rolled back."""
    to_today=d.get('addToToday',True) not in (False,'false','0',0,'',None)
    name=str(d.get('task') or '').strip()
    if not name:raise ValueError(tr('server.task.nameRequired'))
    check_text('Task name',name,500)
    texts={}
    for k,f,_ in FORM_FIELDS:
        if f in DATE_FIELDS:continue
        texts[f]=str(d.get(k) or '').strip(); check_text(f,texts[f],200)
    start=date_field(d.get('startDate'),'Start Date'); due=date_field(d.get('dueDate'),'Due Date')
    check_dates(start or current_day(),due,start_is_default=not start)
    deps=clean_deps(d.get('dependencies'))
    created={}
    def run(book):
        created.clear()
        sh=book.sheet(check_task_sheet(book)); rows=sh.rows; hr,fields,headers=resolve_layout(rows); lists=read_lists(book,rows,hr,fields)
        missing=[f for f in texts if f in REQUIRED_FIELDS and f in fields and not texts[f]]
        if missing:raise ValueError(tr('server.task.requiredMissing',fields=', '.join(field(f) for f in missing)))
        for k,f,lk in FORM_FIELDS:
            if f in texts and f in fields:check_list(f,texts[f],lists,lk)
        ids=existing_ids(rows,hr,fields)
        if deps:check_deps_exist(deps,ids)
        first=hr+1; tc=fields['Task / Outcome']; last_col=max(list(headers)+list(fields.values()))
        r=first
        while r<=len(rows) and not blank(cell(rows,r,tc)):r+=1
        tid=unique_id(new_id(rows,hr,fields['Task ID']),ids) if 'Task ID' in fields else f'ROW-{r}'
        now=datetime.now().replace(microsecond=0)
        values={'Task ID':tid,'Status':'Not Started','Progress %':0,'Last Updated':now}
        values.update({f:v for f,v in texts.items() if v})
        if start or to_today:values['Start Date']=start or current_day()  # a task added to today starts today
        if due:values['Due Date']=due
        # --- validation done; from here on every change is undone if anything fails ---
        sh.prepare_new_row(r,max(first,r-1),last_col,hr)
        ensure_column(sh,hr,fields,headers,'Closure Evidence / Notes','Notes',40,created)
        for f in LINK_FIELDS:
            if texts.get(f):ensure_column(sh,hr,fields,headers,f,f,12,created)
        values['Closure Evidence / Notes']=f'[{now.strftime("%m/%d")} - Not Started] '+tr('server.task.createdComment',date=fmt_day(current_day()))
        if deps:
            ensure_column(sh,hr,fields,headers,'Dependencies','Dependencies',25,created)
            values['Dependencies']=deps
        values['Task / Outcome']=name
        for f,v in values.items():
            if f in fields:sh.set(r,fields[f],v)
        return id_str(tid)
    tid=use_book(run,write=True)
    remember_columns(created)
    if to_today:s=state(); unplace(s,tid); s['today'].append(tid); save_state(s)
    return tid
