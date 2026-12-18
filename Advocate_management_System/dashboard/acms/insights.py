# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Read-only views computed from the records: home dashboard + Daily Advocate Briefing, calendar, reminders
(advanced automation) and reports. Input is the user's filtered data, so nobody sees more than they may."""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from ..config import CLOSED

LATE_STAGES={'Filing','Proceedings','Order/Judgment','Appeal'}
DEADLINE_TYPES={'Filing Deadline','Submission'}
MEETING_TYPES={'Client Meeting','Appointment'}

def _d(s):
    try:return date.fromisoformat(str(s)[:10])
    except (ValueError,TypeError):return None

def open_task(t):return str(t.get('Status') or '').lower() not in CLOSED

def _ref(ekey,rec,label,**extra):
    from .schema import ENTITIES
    ent=ENTITIES[ekey]
    return {'entity':ekey,'id':rec[ent.id],'label':label,'caseId':rec.get('caseId',''),'clientId':rec.get('clientId',''),
            'clientName':rec.get('clientName',''),'caseTitle':rec.get('caseTitle',''),**extra}

def hearing_label(h):return ' - '.join(x for x in (h.get('caseTitle'),h.get('purpose')) if x) or h['hearingId']

def attention(db,today):
    T=today.isoformat(); out=[]
    for c in db['cases']:
        if c.get('status')=='Closed':continue
        if c.get('stage') in LATE_STAGES and (not c.get('nextHearing') or c['nextHearing']<T):
            out.append(_ref('cases',c,c.get('title',''),reason='missingNextDate'))
    for h in db['hearings']:
        if h.get('status')=='Scheduled' and h.get('date') and h['date']<T:
            out.append(_ref('hearings',h,hearing_label(h),reason='outcomePending',date=h['date']))
        elif h.get('status') in ('Adjourned','Awaiting Next Date') and not h.get('nextDate'):
            later=[x for x in db['hearings'] if x['caseId']==h['caseId'] and x['date']>h['date']]
            if not later:out.append(_ref('hearings',h,hearing_label(h),reason='nextDateMissing',date=h['date']))
    return out

def dashboard(db,tasks,today):
    T=today.isoformat(); TM=(today+timedelta(days=1)).isoformat(); W=(today+timedelta(days=7)).isoformat()
    month=T[:7]
    live_h=[h for h in db['hearings'] if h.get('status')!='Cancelled']
    by_time=lambda h:(h.get('date',''),h.get('time') or '99:99')
    h_today=sorted([h for h in live_h if h['date']==T],key=by_time); h_tom=sorted([h for h in live_h if h['date']==TM],key=by_time)
    open_tasks=[t for t in tasks if open_task(t)]
    inv=db['invoices']
    outstanding=round(sum(i.get('balance',0) for i in inv),2)
    deadlines=[_ref('events',e,e['title'],date=e['date'],type=e['type']) for e in db['events']
               if e.get('type') in DEADLINE_TYPES and e.get('status')!='Done' and e.get('status')!='Cancelled' and e.get('date') and e['date']<=W]
    deadlines+=[{'entity':'tasks','id':t['Task ID'],'label':t.get('Task / Outcome',''),'date':t.get('Due Date'),'type':'Task',
                 'caseId':t.get('Case ID') or '','clientId':t.get('Client ID') or ''} for t in open_tasks if t.get('Due Date') and t['Due Date']<=W]
    deadlines.sort(key=lambda x:x.get('date') or '')
    pending=[_ref('communications',c,c.get('nextAction') or c.get('summary','')[:80],date=c.get('nextActionDate',''),type=c.get('type'))
             for c in db['communications'] if c.get('status')!='Resolved' and (not c.get('nextActionDate') or c['nextActionDate']<=(today+timedelta(days=3)).isoformat())]
    docs=[_ref('documents',d,d['title'],status=d.get('status')) for d in db['documents'] if d.get('status') in ('Awaiting Submission','Requested from Client')]
    docs+=[_ref('communications',c,c.get('summary','')[:80],status='Document Request') for c in db['communications']
           if c.get('type')=='Document Request' and c.get('status')!='Resolved']
    recent=sorted(db['cases'],key=lambda c:c.get('updatedOn',''),reverse=True)[:6]
    since=(today-timedelta(days=30)).isoformat()
    orders=[_ref('documents',d,d['title'],date=d.get('documentDate') or d.get('createdOn','')[:10]) for d in db['documents']
            if d.get('category') in ('Court Order','Judgment') and (d.get('documentDate') or d.get('createdOn','')[:10])>=since]
    overdue_inv=[_ref('invoices',i,i.get('invoiceNo') or i['invoiceId'],balance=i.get('balance',0),date=i.get('dueDate','')) for i in inv if i.get('overdue')]
    meetings=[_ref('events',e,e['title'],date=e['date'],time=e.get('time',''),type=e['type']) for e in db['events']
              if e.get('date')==T and e.get('status')!='Cancelled' and e.get('type') not in DEADLINE_TYPES]
    hearing=lambda h:_ref('hearings',h,hearing_label(h),date=h['date'],time=h.get('time',''),court=h.get('court',''),
                          courtroom=h.get('courtroom',''),itemNo=h.get('itemNo','') if h.get('listingVerified')=='Yes' else '',status=h.get('status'))
    return {
     'kpis':{'activeCases':sum(1 for c in db['cases'] if c.get('status')!='Closed'),'todaysHearings':len(h_today),
             'pendingTasks':len(open_tasks),'outstandingFees':outstanding},
     'hearingsToday':[hearing(h) for h in h_today],'hearingsTomorrow':[hearing(h) for h in h_tom],
     'meetingsToday':sorted(meetings,key=lambda x:x.get('time') or ''),
     'deadlines':deadlines[:30],'pendingResponses':pending[:30],'documentsAwaiting':docs[:30],
     'recentCases':[_ref('cases',c,c.get('title',''),status=c.get('status'),stage=c.get('stage'),date=c.get('updatedOn','')[:10]) for c in recent],
     'attention':attention(db,today)[:40],'recentOrders':orders[:20],
     'finance':{'outstanding':outstanding,'monthReceipts':round(sum(float(p.get('amount') or 0) for p in db['payments'] if str(p.get('date','')).startswith(month)),2),
                'overdueCount':len(overdue_inv),'overdueAmount':round(sum(x['balance'] for x in overdue_inv),2),'overdue':overdue_inv[:20]},
     'tasksDueToday':[{'id':t['Task ID'],'label':t.get('Task / Outcome',''),'date':t.get('Due Date'),'overdue':t['Due Date']<T}
                      for t in open_tasks if t.get('Due Date') and t['Due Date']<=T],
    }

def calendar(db,tasks,start,end):
    s,e=start.isoformat(),end.isoformat(); items=[]
    inr=lambda d:d and s<=d<=e
    for h in db['hearings']:
        if inr(h.get('date')) and h.get('status')!='Cancelled':
            items.append(_ref('hearings',h,hearing_label(h),date=h['date'],time=h.get('time',''),kind='hearing',status=h.get('status'),court=h.get('court','')))
    for ev in db['events']:
        if inr(ev.get('date')) and ev.get('status')!='Cancelled':
            items.append(_ref('events',ev,ev['title'],date=ev['date'],time=ev.get('time',''),kind='deadline' if ev['type'] in DEADLINE_TYPES else 'meeting' if ev['type'] in MEETING_TYPES else 'event',
                              status=ev.get('status'),type=ev['type']))
    for t in tasks:
        if open_task(t) and inr(t.get('Due Date')):
            items.append({'entity':'tasks','id':t['Task ID'],'label':t.get('Task / Outcome',''),'date':t['Due Date'],'time':'','kind':'task',
                          'caseId':t.get('Case ID') or '','clientId':t.get('Client ID') or ''})
    for i in db['invoices']:
        if i.get('balance',0)>0 and inr(i.get('dueDate')):
            items.append(_ref('invoices',i,i.get('invoiceNo') or i['invoiceId'],date=i['dueDate'],time='',kind='fee',balance=i['balance']))
    for d in db['documents']:
        if inr(d.get('expiryDate')):items.append(_ref('documents',d,d['title'],date=d['expiryDate'],time='',kind='expiry'))
    for c in db['communications']:
        if c.get('status')!='Resolved' and inr(c.get('nextActionDate')):
            items.append(_ref('communications',c,c.get('nextAction') or c.get('summary','')[:80],date=c['nextActionDate'],time='',kind='followup'))
    return sorted(items,key=lambda x:(x['date'],x.get('time') or '99:99'))

def reminders(db,tasks,now,cfg):
    """Due and upcoming reminders (in-app / browser notifications), using the configurable defaults."""
    r=cfg['reminders']; today=now.date(); out=[]
    try:mh,mm=(int(x) for x in str(r.get('hearingMorning') or '08:00').split(':'))
    except ValueError:mh,mm=8,0
    morning=lambda d:datetime(d.year,d.month,d.day,mh,mm)
    lo,hi=now-timedelta(days=1),now+timedelta(days=7)
    def add(key,when,kind,label,ref):
        if lo<=when<=hi:out.append({'key':key,'when':when.strftime('%Y-%m-%dT%H:%M'),'kind':kind,'label':label,**ref})
    for h in db['hearings']:
        d=_d(h.get('date'))
        if not d or h.get('status')!='Scheduled':continue
        ref=_ref('hearings',h,hearing_label(h),date=h['date'])
        for n in sorted(set(int(x) for x in (r.get('hearingDays') or []))|{0}):
            add(f'h:{h["hearingId"]}:{d}:{n}',morning(d-timedelta(days=n)),'hearing',ref['label'],dict(ref,daysBefore=n))
    for ev in db['events']:
        d=_d(ev.get('date'))
        if not d or ev.get('status') in ('Done','Cancelled'):continue
        ref=_ref('events',ev,ev['title'],date=ev['date'],time=ev.get('time',''))
        if ev['type'] in DEADLINE_TYPES:
            for n in sorted({int(r.get('filingDays') or 7),1,0}):add(f'e:{ev["eventId"]}:{d}:{n}',morning(d-timedelta(days=n)),'deadline',ev['title'],dict(ref,daysBefore=n))
        elif ev.get('time'):
            try:hh,mi=(int(x) for x in ev['time'].split(':'))
            except ValueError:continue
            start=datetime(d.year,d.month,d.day,hh,mi)
            add(f'e:{ev["eventId"]}:{start:%Y%m%d%H%M}',start-timedelta(minutes=int(r.get('meetingMinutes') or 60)),'meeting',ev['title'],ref)
        else:add(f'e:{ev["eventId"]}:{d}',morning(d),'meeting',ev['title'],ref)
    for i in db['invoices']:
        d=_d(i.get('dueDate'))
        if d and i.get('balance',0)>0:
            ref=_ref('invoices',i,i.get('invoiceNo') or i['invoiceId'],date=i['dueDate'],balance=i['balance'])
            add(f'i:{i["invoiceId"]}:{d}',morning(d-timedelta(days=int(r.get('feeDays') or 3))),'fee',ref['label'],ref)
    for doc in db['documents']:
        d=_d(doc.get('expiryDate'))
        if d:add(f'd:{doc["documentId"]}:{d}',morning(d-timedelta(days=int(r.get('docExpiryDays') or 30))),'expiry',doc['title'],
                 _ref('documents',doc,doc['title'],date=doc['expiryDate']))
    for c in db['communications']:
        d=_d(c.get('nextActionDate'))
        if d and c.get('status')!='Resolved':
            add(f'c:{c["commId"]}:{d}',morning(d),'followup',c.get('nextAction') or c.get('summary','')[:80],
                _ref('communications',c,c.get('nextAction') or '',date=c['nextActionDate']))
    for a in attention(db,today):
        add(f'a:{a["entity"]}:{a["id"]}:{a["reason"]}:{today}',morning(today),'attention',a['label'],a)
    return sorted(out,key=lambda x:x['when'])

def reports(db,tasks,today,f):
    """Case, finance and operations reports filtered by date range, advocate, court, client and case."""
    frm=_d(f.get('from')) or date(1900,1,1); to=_d(f.get('to')) or date(2999,12,31)
    adv=str(f.get('advocate') or '').strip().lower(); court=str(f.get('court') or '').strip().lower()
    cl=str(f.get('clientId') or '').strip().lower(); cs=str(f.get('caseId') or '').strip().lower()
    cases={c['caseId']:c for c in db['cases']}
    def case_ok(cid,client=''):
        c=cases.get(cid) or {}
        if cs and str(cid).lower()!=cs:return False
        if cl and str(c.get('clientId') or client).lower()!=cl:return False
        if adv and str(c.get('advocate') or '').lower()!=adv:return False
        if court and str(c.get('court') or '').lower()!=court:return False
        return True
    def rec_ok(r):
        cid=r.get('caseId') or ''
        if cid:return case_ok(cid,r.get('clientId'))
        if cs or adv or court:return False
        return not cl or str(r.get('clientId') or '').lower()==cl
    inr=lambda s:(lambda d:bool(d) and frm<=d<=to)(_d(s))
    sel=[c for c in db['cases'] if case_ok(c['caseId'],c.get('clientId'))]
    count=lambda key:sorted(Counter(c.get(key) or '-' for c in sel).items(),key=lambda x:(-x[1],x[0]))
    T=today.isoformat(); horizon=(today+timedelta(days=30)).isoformat()
    hearings=[h for h in db['hearings'] if rec_ok(h) and h.get('status')!='Cancelled']
    upcoming=[_ref('hearings',h,hearing_label(h),date=h['date'],court=h.get('court',''),advocate=h.get('advocate',''))
              for h in sorted(hearings,key=lambda h:h['date']) if h.get('status')=='Scheduled' and h['date']>=T and
              (h['date']<=horizon if not f.get('to') else inr(h['date']))]
    missing=[a for a in attention(db,today) if a['reason']=='missingNextDate' and case_ok(a['id'])]
    inv=[i for i in db['invoices'] if rec_ok(i) and i.get('status') not in ('Draft','Cancelled')]
    pays=[p for p in db['payments'] if rec_ok(p)]
    exps=[e for e in db['expenses'] if rec_ok(e)]
    num=lambda v:float(v or 0)
    bal_client=defaultdict(lambda:{'invoiced':0,'paid':0,'balance':0,'name':''}); bal_case=defaultdict(lambda:{'invoiced':0,'paid':0,'balance':0,'name':''})
    for i in inv:
        for key,store_,name in ((i.get('clientId'),bal_client,i.get('clientName','')),(i.get('caseId'),bal_case,i.get('caseTitle',''))):
            if not key:continue
            x=store_[key]; x['invoiced']+=num(i.get('totalDue')); x['paid']+=num(i.get('paid')); x['balance']+=num(i.get('balance')); x['name']=name
    monthly=defaultdict(float)
    for p in pays:
        if inr(p.get('date')):monthly[str(p['date'])[:7]]+=num(p.get('amount'))
    open_tasks=[t for t in tasks if open_task(t) and (not (cs or cl) or (cs and str(t.get('Case ID') or '').lower()==cs) or (cl and str(t.get('Client ID') or '').lower()==cl))]
    comms=[c for c in db['communications'] if rec_ok(c)]
    rnd=lambda v:round(v,2)
    return {
     'cases':{'total':len(sel),'byCategory':count('category'),'byCourt':count('court'),'byAdvocate':count('advocate'),
              'byStatus':count('status'),'byStage':count('stage'),
              'closedInRange':sum(1 for c in sel if c.get('status')=='Closed' and inr(c.get('closureDate'))),
              'openedInRange':sum(1 for c in sel if inr(c.get('filingDate') or c.get('createdOn'))),
              'upcomingHearings':upcoming[:100],'missingNextDate':missing},
     'finance':{'invoiced':rnd(sum(num(i.get('totalDue')) for i in inv if inr(i.get('invoiceDate')))),
                'collected':rnd(sum(num(p.get('amount')) for p in pays if inr(p.get('date')))),
                'overdue':rnd(sum(num(i.get('balance')) for i in inv if i.get('overdue'))),
                'outstanding':rnd(sum(num(i.get('balance')) for i in inv)),
                'expenses':rnd(sum(num(e.get('amount')) for e in exps if inr(e.get('date')))),
                'billableExpenses':rnd(sum(num(e.get('amount')) for e in exps if inr(e.get('date')) and e.get('billable')=='Yes')),
                'monthly':sorted((k,rnd(v)) for k,v in monthly.items()),
                'byClient':sorted([dict(v,id=k,invoiced=rnd(v['invoiced']),paid=rnd(v['paid']),balance=rnd(v['balance'])) for k,v in bal_client.items()],key=lambda x:-x['balance']),
                'byCase':sorted([dict(v,id=k,invoiced=rnd(v['invoiced']),paid=rnd(v['paid']),balance=rnd(v['balance'])) for k,v in bal_case.items()],key=lambda x:-x['balance'])},
     'operations':{'overdueTasks':[{'id':t['Task ID'],'label':t.get('Task / Outcome',''),'date':t.get('Due Date'),'owner':t.get('Owner','')}
                                   for t in open_tasks if t.get('Due Date') and t['Due Date']<T],
                   'missingDocuments':[_ref('documents',d,d['title'],status=d.get('status')) for d in db['documents']
                                       if rec_ok(d) and d.get('status') in ('Awaiting Submission','Requested from Client')]+
                                      [_ref('communications',c,c.get('summary','')[:80],status='Document Request') for c in comms
                                       if c.get('type')=='Document Request' and c.get('status')!='Resolved'],
                   'upcomingDeadlines':[_ref('events',e,e['title'],date=e['date'],type=e['type']) for e in db['events']
                                        if rec_ok(e) and e.get('type') in DEADLINE_TYPES and e.get('status') not in ('Done','Cancelled') and e.get('date','')>=T
                                        and (e['date']<=horizon if not f.get('to') else inr(e['date']))],
                   'unresolvedRequests':[_ref('communications',c,c.get('summary','')[:80],date=str(c.get('dateTime',''))[:10],type=c.get('type'))
                                         for c in comms if c.get('status')!='Resolved' and c.get('type') in ('Client Instruction','Document Request')]},
    }

def ics(items,firm=''):
    """iCalendar export of calendar items (import into Outlook / Google / Apple Calendar)."""
    esc=lambda s:str(s or '').replace('\\','\\\\').replace(';','\\;').replace(',','\\,').replace('\n','\\n')
    lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//ACMS//Advocate Client Management System//EN','CALSCALE:GREGORIAN']
    stamp=datetime.utcnow().strftime('%Y%m%dT%H%M%SZ')
    for it in items:
        d=_d(it['date'])
        if not d:continue
        lines+=['BEGIN:VEVENT',f'UID:{it["entity"]}-{it["id"]}-{d:%Y%m%d}@acms',f'DTSTAMP:{stamp}']
        if it.get('time'):
            hh,mm=it['time'].split(':');st=datetime(d.year,d.month,d.day,int(hh),int(mm))
            lines+=[f'DTSTART:{st:%Y%m%dT%H%M%S}',f'DTEND:{st+timedelta(hours=1):%Y%m%dT%H%M%S}']
        else:lines+=[f'DTSTART;VALUE=DATE:{d:%Y%m%d}',f'DTEND;VALUE=DATE:{d+timedelta(days=1):%Y%m%d}']
        title=f'[{it["kind"]}] {it["label"]}'+(f' - {it["clientName"]}' if it.get('clientName') else '')
        lines+=[f'SUMMARY:{esc(title)}',f'DESCRIPTION:{esc(" / ".join(x for x in (it.get("caseTitle"),it.get("court"),firm) if x))}','END:VEVENT']
    lines.append('END:VCALENDAR')
    out=[]
    for ln in lines:  # RFC 5545 line folding (75 octets)
        b=ln.encode('utf-8')
        while len(b)>75:
            cut=75
            while (b[cut]&0xC0)==0x80:cut-=1
            out.append(b[:cut].decode('utf-8')); b=b' '+b[cut:]
        out.append(b.decode('utf-8'))
    return '\r\n'.join(out)+'\r\n'
