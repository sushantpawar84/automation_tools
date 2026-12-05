# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""The Today list and week plan (today_state.json) plus working-day helpers."""
from datetime import date, timedelta
from .config import STATE, FIXED_TODAY, read_json, write_json

def norm_state(s):
    """State = {'date': day the Today list belongs to, 'today': [ordered task ids], 'plan': {'YYYY-MM-DD': [task ids]}}.
    Older files stored today as a dict and spilled tasks as {id: date}; upgrade them transparently."""
    s=s if isinstance(s,dict) else {}
    today=s.get('today') or []
    today=list(today) if isinstance(today,(dict,list)) else []
    plan={d:list(ids) for d,ids in (s.get('plan') or {}).items() if ids}
    for tid,d in (s.get('spilled') or {}).items():
        if tid not in plan.setdefault(d,[]):plan[d].append(tid)
    return {'date':s.get('date',''),'today':today,'plan':plan}

def state():return norm_state(read_json(STATE,{}))

def save_state(s):write_json(STATE,norm_state(s))

def empty_state():return {'date':'','today':[],'plan':{}}

def planned_ids(s):return {x for ids in s['plan'].values() for x in ids}

def unplace(s,tid):
    """Take a task off today's list and every planned day."""
    if tid in s['today']:s['today'].remove(tid)
    for d in list(s['plan']):
        if tid in s['plan'][d]:s['plan'][d].remove(tid)
        if not s['plan'][d]:del s['plan'][d]

def next_working_day(d):
    d+=timedelta(days=1)
    while d.weekday()>=5:d+=timedelta(days=1)
    return d

PLAN_DAYS=7  # today + 6 days

def current_day():return date.fromisoformat(FIXED_TODAY) if FIXED_TODAY else date.today()
