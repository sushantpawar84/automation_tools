# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Reading tasks, recommending today's list, planning days and status updates."""
from datetime import date, datetime, timedelta
from .config import CLOSED, RANK
from .utils import blank, cell, dt, id_str
from .state import save_state, planned_ids, next_working_day, current_day, state, unplace, PLAN_DAYS
from .excel import use_book, ComBook
from .i18n import tr
from .utils import fmt_day
from .layout import check_task_sheet, resolve_layout, read_lists, find_row, ensure_column, remember_columns

def task_progress(v):
    if isinstance(v,(int,float)) and not isinstance(v,bool):return round(v*100) if v<=1 else round(v)
    return v

def read_tasks():
    def run(book):
        name=check_task_sheet(book); rows=book.rows(name); hr,fields,headers=resolve_layout(rows); out=[]
        for r in range(hr+1,len(rows)+1):
            mapped=set(fields.values())
            x={h:cell(rows,r,c) for c,h in headers.items() if c not in mapped}
            x.update({f:cell(rows,r,c) for f,c in fields.items()})
            if blank(x.get('Task / Outcome')):continue
            x['Task ID']=f'ROW-{r}' if blank(x.get('Task ID')) else id_str(x['Task ID'])
            for k,v in list(x.items()):
                if isinstance(v,(date,datetime)):x[k]=v.strftime('%Y-%m-%d')
            x['Progress %']=task_progress(x.get('Progress %'))
            out.append(x)
        info={'modeKey':'live' if isinstance(book,ComBook) else 'file','headerRow':hr,'columns':{f:headers[c] for f,c in fields.items()},'fields':list(fields)}
        return out,read_lists(book,rows,hr,fields),info
    return use_book(run)

def score(t):
    now=current_day(); due=dt(t.get('Due Date')); last=dt(t.get('Last Updated'))
    d=0
    if due:
        days=(due-now).days; d=60 if days<0 else 40 if days==0 else max(0,25-days)
    return RANK.get(str(t.get('Priority') or '').lower(),0)*20+d+(min(20,(now-last).days//7) if last else 10)+(8 if str(t.get('Owner') or '').lower()=='sushant' else 0)+(10 if str(t.get('Status') or '').lower()=='in progress' else 0)

def is_open(t):return str(t.get('Status') or '').lower() not in CLOSED

def ensure_today(tasks,s):
    """Start a new day's list. Returns (state, {task id: date placed}) for tasks whose Start Date must be updated.
    Unfinished tasks still on the previous day's list (not completed, removed or spilled) move to the next working day;
    planned tasks whose day has arrived join today's list; on working days the list is topped up to 5 recommendations."""
    key=current_day().isoformat(); placed={}
    if s.get('date')==key:return s,placed
    openids={t['Task ID'] for t in tasks if is_open(t)}
    plan=s['plan']
    if s.get('date') and s['date']<key:
        nwd=next_working_day(date.fromisoformat(s['date'])).isoformat()
        already=planned_ids(s)
        for tid in s['today']:
            if tid in openids and tid not in already:
                plan.setdefault(nwd,[]).append(tid); placed[tid]=max(nwd,key)
    today=[]
    for d in sorted(plan):
        if d<=key:today+=[x for x in plan.pop(d) if x not in today]
    today=[x for x in today if x in openids]
    future={x for ids in plan.values() for x in ids}
    for t in (sorted(tasks,key=score,reverse=True) if current_day().weekday()<5 else []):  # no auto-recommendations on weekends
        if len(today)>=5:break
        if is_open(t) and t['Task ID'] not in today and t['Task ID'] not in future:today.append(t['Task ID'])
    s={'date':key,'today':today,'plan':plan}; save_state(s)
    return s,placed

def set_start_dates(placed):
    """Write Start Date = the day each task was placed on; adds a Start Date column at the end if the sheet has none."""
    if not placed:return
    created={}
    def run(book):
        created.clear()
        sh=book.sheet(check_task_sheet(book)); hr,fields,headers=resolve_layout(sh.rows)
        c=ensure_column(sh,hr,fields,headers,'Start Date','Start Date',14,created)
        for tid,d in placed.items():
            try:r=find_row(sh.rows,hr,fields,tid)
            except ValueError:continue
            sh.set(r,c,date.fromisoformat(d))
    use_book(run,write=True)
    remember_columns(created)

def plan_day(day,ids):
    try:dd=date.fromisoformat(str(day))
    except ValueError:raise ValueError(tr('server.plan.badDate'))
    today=current_day(); last=today+timedelta(days=PLAN_DAYS-1)
    if not today<=dd<=last:raise ValueError(tr('server.plan.range',date=fmt_day(last)))
    s=state()
    if s['date']!=today.isoformat():raise ValueError(tr('server.plan.dayChanged'))
    ids=list(dict.fromkeys(str(x) for x in ids)); key=dd.isoformat()
    current=s['today'] if dd==today else s['plan'].get(key,[])
    set_start_dates({x:key for x in ids if x not in current})  # Excel first: if it is locked the plan stays unchanged
    for x in ids:unplace(s,x)
    if dd==today:s['today']=ids
    elif ids:s['plan'][key]=ids
    else:s['plan'].pop(key,None)
    save_state(s)

def update_task(task_id,status,comment=''):
    status=str(status or '').strip(); comment=' '.join(str(comment or '').split())
    if not status:raise ValueError(tr('server.status.required'))
    created={}
    def run(book):
        created.clear()
        sh=book.sheet(check_task_sheet(book)); hr,fields,headers=resolve_layout(sh.rows); r=find_row(sh.rows,hr,fields,task_id)
        now=datetime.now().replace(microsecond=0)
        sh.set(r,fields['Status'],status)
        sh.set(r,ensure_column(sh,hr,fields,headers,'Last Updated','Last Updated',18,created),now)
        nc=ensure_column(sh,hr,fields,headers,'Closure Evidence / Notes','Notes',40,created)
        entry=f'[{now.strftime("%m/%d")} - {status}]'+(f' {comment}' if comment else '')
        old=str(cell(sh.rows,r,nc) or '').strip()
        if not old.endswith(entry):sh.set(r,nc,(old+'\n'+entry).strip())
        if status.lower()=='completed' and 'Progress %' in fields:
            pc=fields['Progress %']
            nums=[cell(sh.rows,x,pc) for x in range(hr+1,len(sh.rows)+1)]
            sh.set(r,pc,100 if any(isinstance(v,(int,float)) and v>1 for v in nums) else 1)
    use_book(run,write=True)
    remember_columns(created)

def get_completed_tasks():
    """Retrieve all completed/closed/cancelled tasks."""
    def run(book):
        name=check_task_sheet(book); rows=book.rows(name); hr,fields,headers=resolve_layout(rows); out=[]
        for r in range(hr+1,len(rows)+1):
            mapped=set(fields.values())
            x={h:cell(rows,r,c) for c,h in headers.items() if c not in mapped}
            x.update({f:cell(rows,r,c) for f,c in fields.items()})
            if blank(x.get('Task / Outcome')):continue
            if str(x.get('Status') or '').lower() not in CLOSED:continue
            x['Task ID']=f'ROW-{r}' if blank(x.get('Task ID')) else id_str(x['Task ID'])
            for k,v in list(x.items()):
                if isinstance(v,(date,datetime)):x[k]=v.strftime('%Y-%m-%d')
            x['Progress %']=task_progress(x.get('Progress %'))
            out.append(x)
        return out
    return use_book(run)
