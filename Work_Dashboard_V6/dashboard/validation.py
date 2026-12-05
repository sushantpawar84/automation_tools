# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Form validation shared by Create task and Edit task."""
from .utils import blank, dt, fmt_day
from .i18n import tr, field

def date_field(v,label):
    if blank(v):return None
    x=dt(v)
    if x is None:raise ValueError(tr('server.validation.badDate',field=field(label),value=v))
    return x

def check_dates(start,due,start_is_default=False):
    if start and due and start>due:
        if start_is_default:raise ValueError(tr('server.validation.dueBeforeToday',due=fmt_day(due),today=fmt_day(start)))
        raise ValueError(tr('server.validation.startAfterDue',start=fmt_day(start),due=fmt_day(due)))

def check_text(label,v,limit):
    if len(v)>limit:raise ValueError(tr('server.validation.tooLong',field=field(label),n=len(v),max=limit))

def check_list(label,v,lists,lk):
    if lk and v and lists.get(lk) and v not in lists[lk]:
        raise ValueError(tr('server.validation.notInList',field=field(label),value=v))
