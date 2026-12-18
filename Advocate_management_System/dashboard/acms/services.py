# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Module rules on top of the generic store: what happens when a record is saved (case timeline, next hearing,
invoice numbers and tax, payment receipts, approvals...), the post-hearing workflow and loading all data."""
import os
from datetime import date, datetime, timedelta
from ..i18n import tr
from ..state import current_day
from ..utils import blank
from . import store, security
from .schema import ENTITIES, ADVOCATE_ROLES
from .store import transaction, read, validate, insert, update, settings

TODAY=lambda:current_day()

def _dflt(d,k,v):
    if blank(d.get(k)):d[k]=v

def fnum(v):
    try:return float(v or 0)
    except (TypeError,ValueError):return 0.0

def fin_year(d):
    y=d.year if d.month>=4 else d.year-1
    return f'{y}-{(y+1)%100:02d}'

def next_number(existing,prefix,d):
    p=prefix.replace('{fy}',fin_year(d)).replace('{yyyy}',str(d.year)); n=0
    for x in existing:
        x=str(x or '')
        if x.startswith(p) and x[len(p):].isdigit():n=max(n,int(x[len(p):]))
    return f'{p}{n+1:04d}'

# ------------------------------------------------------------------ derived values
def invoice_figures(inv,payments,today):
    paid=round(sum(fnum(p.get('amount')) for p in payments if str(p.get('invoiceId')).lower()==inv['invoiceId'].lower()),2)
    total=fnum(inv.get('total')) or round(fnum(inv.get('amount'))+fnum(inv.get('taxAmount')),2)
    balance=round(total-paid,2) if inv.get('status') not in ('Cancelled','Draft') else 0
    due=inv.get('dueDate')
    return {'paid':paid,'totalDue':total,'balance':max(balance,0),
            'overdue':bool(balance>0 and due and due<today.isoformat())}

def effective_invoice_status(inv,fig):
    if inv.get('status') in ('Draft','Cancelled'):return inv.get('status')
    if fig['totalDue']>0 and fig['paid']>=fig['totalDue']:return 'Paid'
    if fig['paid']>0:return 'Partially Paid'
    return 'Issued'

def load_db(user):
    """Every module's records the user may see, with derived values (client/case names, invoice balances)."""
    def run(tx):
        db={k:tx.all(k,archived=True) for k in ENTITIES}
        return db,tx.lists()
    db,lists=read(run,user)
    today=TODAY(); live={k:[r for r in v if r.get('archived')!='Yes'] for k,v in db.items()}
    clients={c['clientId']:c for c in db['clients']}; cases={c['caseId']:c for c in db['cases']}
    for inv in db['invoices']:inv.update(invoice_figures(inv,live['payments'],today))
    for k,rows in db.items():
        for r in rows:
            r.pop('_row',None)
            if r.get('clientId') in clients and k!='clients':r['clientName']=clients[r['clientId']].get('name','')
            if r.get('caseId') in cases and k!='cases':
                c=cases[r['caseId']]; r['caseTitle']=c.get('title',''); _dflt(r,'clientId',c.get('clientId',''))
                if not r.get('clientName') and c.get('clientId') in clients:r['clientName']=clients[c['clientId']].get('name','')
    db=security.filter_db(user,db)
    return db,lists

# ------------------------------------------------------------------ generic save with module rules
def _timeline(tx,case_id,action,notes='',doc=None,when=None):
    if not case_id or not settings()['automation'].get('autoTimeline',True):return
    insert(tx,'timeline',{'caseId':case_id,'date':when or TODAY(),'action':action[:300],'notes':(notes or '')[:5000] or None,
                          'documentId':doc,'user':tx.uname})

def sync_next_hearing(tx,case_id):
    """Case 'Next Hearing' = earliest upcoming scheduled hearing (or the latest announced next date)."""
    if not case_id:return
    today=TODAY().isoformat()
    hs=[h for h in tx.all('hearings') if str(h.get('caseId')).lower()==str(case_id).lower()]
    upcoming=sorted(h['date'] for h in hs if h.get('status')=='Scheduled' and h.get('date')>=today)
    announced=sorted(h['nextDate'] for h in hs if h.get('nextDate') and h['nextDate']>=today)
    nxt=(upcoming or announced or [None])[0]
    case=tx.get('cases',case_id)
    if case and case.get('nextHearing','')!=(nxt or ''):
        update(tx,'cases',case['caseId'],{'nextHearing':date.fromisoformat(nxt) if nxt else None},'Auto Update')

def _check_visible(tx,user,key,rec):
    case_id=rec.get('caseId') if key!='cases' else rec.get('caseId')
    case=tx.get('cases',case_id) if case_id else None
    if case and not security.case_visible(user,case):raise security.Forbidden(tr('server.acms.forbidden'))
    if key=='documents' and not security.doc_visible(user,rec):raise security.Forbidden(tr('server.acms.forbidden'))

def save(user,key,values,rid=None):
    if key not in ENTITIES:raise ValueError(tr('server.requestInvalid'))
    security.require(user,security.entity_perm(key,'edit'))
    values=dict(values or {})
    def run(tx):
        ent=ENTITIES[key]; old=tx.get(key,rid) if rid else None
        if rid and not old:raise ValueError(tr('server.acms.notFound',id=rid))
        if old:_check_visible(tx,user,key,old)
        clean=validate(tx,ent,values,old,required=False)
        rule=RULES.get(key)
        if rule:rule(tx,user,clean,old)
        store.check_required(ent,clean,old)
        merged=dict(old or {})|{k:store.out_val(ent.by_key[k],v) for k,v in clean.items()}
        _check_visible(tx,user,key,merged)
        if old:
            changes=update(tx,key,old[ent.id],clean); new_id=old[ent.id]
        else:
            new_id=insert(tx,key,clean); changes=None
        after=AFTER.get(key)
        if after:after(tx,user,new_id,clean,old,changes)
        return new_id
    return transaction(run,user)

def archive(user,key,rid,restore=False):
    if key not in ENTITIES:raise ValueError(tr('server.requestInvalid'))
    security.require(user,security.entity_perm(key,'edit'))
    def run(tx):
        rec=tx.table(key).get(rid)
        if not rec:raise ValueError(tr('server.acms.notFound',id=rid))
        _check_visible(tx,user,key,rec)
        update(tx,key,rid,{'archived':'No' if restore else 'Yes'},'Restore' if restore else 'Archive')
        if key=='hearings':sync_next_hearing(tx,rec.get('caseId'))
        if key=='payments' and rec.get('invoiceId'):_refresh_invoice(tx,rec['invoiceId'])
    transaction(run,user)

# --- per-module rules (before writing): fill defaults, enforce workflow rules
def _cases(tx,user,c,old):
    if not old:
        _dflt(c,'status','Open'); _dflt(c,'stage','Consultation')
    status=c.get('status',(old or {}).get('status'))
    if status=='Closed' and blank(c.get('closureDate')) and blank((old or {}).get('closureDate')):c['closureDate']=TODAY()

def _hearings(tx,user,h,old):
    if not old:_dflt(h,'status','Scheduled')
    case=tx.get('cases',h.get('caseId') or (old or {}).get('caseId'))
    if case:
        if blank(h.get('court')) and not (old or {}).get('court') and case.get('court'):h['court']=case['court']
        if blank(h.get('advocate')) and not (old or {}).get('advocate') and case.get('advocate'):h['advocate']=case['advocate']

def _documents(tx,user,d,old):
    p=d.get('filePath')
    if p is not None:
        p=os.path.abspath(os.path.expanduser(str(p).strip().strip('"')))
        if not os.path.isfile(p):raise ValueError(tr('server.acms.fileMissing',path=p))
        d['filePath']=p
        if old and 'title' not in d:
            old_name=os.path.basename(old.get('filePath') or '')
            if old.get('title') in (old_name,os.path.splitext(old_name)[0]):
                d['title']=os.path.splitext(os.path.basename(p))[0]
    prev=d.get('previousVersion')
    if prev and blank(d.get('version')):
        pv=tx.get('documents',prev); d['version']=int(fnum(pv.get('version')) or 1)+1
    if not old:
        _dflt(d,'version',1); _dflt(d,'access','All Staff')
        if blank(d.get('version')):d['version']=1
    case=tx.get('cases',d.get('caseId')) if d.get('caseId') else None
    if case and blank(d.get('clientId')) and not (old or {}).get('clientId'):d['clientId']=case.get('clientId')

def _invoices(tx,user,inv,old):
    s=settings(); base=old or {}
    case=tx.get('cases',inv.get('caseId')) if inv.get('caseId') else None
    if case and blank(inv.get('clientId')) and not base.get('clientId'):inv['clientId']=case.get('clientId')
    if not old:
        _dflt(inv,'status','Issued')
        if blank(inv.get('taxRate')):inv['taxRate']=s.get('taxRate') or 0
        if blank(inv.get('invoiceNo')):
            inv['invoiceNo']=next_number([i.get('invoiceNo') for i in tx.all('invoices',True)],s['invoicePrefix'],inv.get('invoiceDate') or TODAY())
    amount=fnum(inv['amount'] if 'amount' in inv else base.get('amount'))
    rate=fnum(inv['taxRate'] if 'taxRate' in inv else base.get('taxRate'))
    if 'amount' in inv or 'taxRate' in inv or not old:
        tax=round(amount*rate/100,2); inv['taxAmount']=int(tax) if float(tax).is_integer() else tax
        tot=round(amount+tax,2); inv['total']=int(tot) if float(tot).is_integer() else tot
    if inv.get('invoiceNo'):
        dup=[i for i in tx.all('invoices',True) if str(i.get('invoiceNo')).lower()==str(inv['invoiceNo']).lower() and i['invoiceId']!=base.get('invoiceId')]
        if dup:raise ValueError(tr('server.acms.duplicateNumber',number=inv['invoiceNo']))

def _payments(tx,user,p,old):
    s=settings(); base=old or {}
    inv_id=p.get('invoiceId',base.get('invoiceId'))
    if inv_id:
        inv=tx.get('invoices',inv_id)
        if inv.get('status')=='Cancelled':raise ValueError(tr('server.acms.invoiceCancelled',number=inv.get('invoiceNo') or inv_id))
        if blank(p.get('clientId')) and not base.get('clientId'):p['clientId']=inv.get('clientId')
        if blank(p.get('caseId')) and not base.get('caseId') and inv.get('caseId'):p['caseId']=inv.get('caseId')
        others=[x for x in tx.all('payments') if x['paymentId']!=base.get('paymentId')]
        fig=invoice_figures(inv,others,TODAY())
        amt=fnum(p.get('amount',base.get('amount')))
        if amt>fig['totalDue']-fig['paid']+0.005:
            raise ValueError(tr('server.acms.overpayment',amount=amt,balance=round(fig['totalDue']-fig['paid'],2)))
    if not old and blank(p.get('receiptNo')):
        p['receiptNo']=next_number([x.get('receiptNo') for x in tx.all('payments',True)],s['receiptPrefix'],p.get('date') or TODAY())

def _communications(tx,user,c,old):
    if not old:
        _dflt(c,'status','Open'); _dflt(c,'dateTime',tx.now.replace(second=0))
    new=c.get('approval'); prev=(old or {}).get('approval','')
    if new and new!=prev:
        if new in ('Approved','Sent') and user.get('role') not in ADVOCATE_ROLES:
            raise security.Forbidden(tr('server.acms.approvalRole'))
        if new=='Sent' and prev!='Approved':raise ValueError(tr('server.acms.approveFirst'))
    shared=c.get('shared',(old or {}).get('shared'))
    if shared=='Yes' and c.get('approval',prev) not in ('Approved','Sent'):raise ValueError(tr('server.acms.approveFirst'))

def _staff(tx,user,s,old):
    if old and old.get('staffId')==user.get('id') and (s.get('active')=='No' or (s.get('role') and s['role']!=old.get('role'))):
        raise ValueError(tr('server.acms.selfChange'))
    if not old:_dflt(s,'active','Yes')

def _events(tx,user,e,old):
    if not old:_dflt(e,'status','Planned')

RULES={'cases':_cases,'hearings':_hearings,'documents':_documents,'invoices':_invoices,'payments':_payments,
       'communications':_communications,'staff':_staff,'events':_events}

# --- after writing: timeline entries and dependent records
def _after_cases(tx,user,cid,c,old,changes):
    if not old:_timeline(tx,cid,tr('server.acms.tl.caseCreated'),c.get('description') or '');return
    for k in ('stage','status','advocate'):
        if changes and k in changes:
            o,n=changes[k]
            _timeline(tx,cid,tr('server.acms.tl.changed',field=store.flabel(k),old=o or '-',new=n or '-'))

def _after_hearings(tx,user,hid,h,old,changes):
    case_id=h.get('caseId') or (old or {}).get('caseId')
    if not old:
        _timeline(tx,case_id,tr('server.acms.tl.hearingScheduled',date=h['date'].isoformat()),h.get('purpose') or '')
    sync_next_hearing(tx,case_id)

def _after_documents(tx,user,did,d,old,changes):
    if not old and d.get('caseId'):_timeline(tx,d['caseId'],tr('server.acms.tl.documentLinked',title=d.get('title','')),'',did)

def _refresh_invoice(tx,inv_id):
    if not settings()['automation'].get('autoInvoiceStatus',True):return
    inv=tx.get('invoices',inv_id)
    if not inv:return
    st=effective_invoice_status(inv,invoice_figures(inv,tx.all('payments'),TODAY()))
    if st!=inv.get('status'):update(tx,'invoices',inv_id,{'status':st},'Auto Update')

def _after_invoices(tx,user,iid,inv,old,changes):
    if not old and inv.get('caseId'):_timeline(tx,inv['caseId'],tr('server.acms.tl.invoiceIssued',number=inv.get('invoiceNo',''),amount=inv.get('total','')))
    if old:_refresh_invoice(tx,iid)

def _after_payments(tx,user,pid,p,old,changes):
    inv_id=p.get('invoiceId') or (old or {}).get('invoiceId')
    if inv_id:_refresh_invoice(tx,inv_id)
    if old and changes and 'invoiceId' in changes and changes['invoiceId'][0]:_refresh_invoice(tx,changes['invoiceId'][0])
    if not old and p.get('caseId'):_timeline(tx,p['caseId'],tr('server.acms.tl.paymentReceived',amount=p.get('amount',''),receipt=p.get('receiptNo','')))

AFTER={'cases':_after_cases,'hearings':_after_hearings,'documents':_after_documents,'invoices':_after_invoices,'payments':_after_payments}

# ------------------------------------------------------------------ post-hearing workflow
def record_outcome(user,hearing_id,d):
    """Record what happened at a hearing; schedules the next hearing (automation) and returns proposed follow-up tasks
    for the advocate to review - nothing is created as a task until the advocate confirms it."""
    security.require(user,'cases.edit')
    status=str(d.get('status') or '').strip()
    def run(tx):
        h=tx.get('hearings',hearing_id)
        if not h:raise ValueError(tr('server.acms.notFound',id=hearing_id))
        _check_visible(tx,user,'hearings',h)
        clean=validate(tx,ENTITIES['hearings'],{'status':status,'outcome':d.get('outcome'),'nextDate':d.get('nextDate'),
                                                'orderSheet':d.get('orderSheet'),'notes':d.get('notes')},h)
        if clean.get('status') in (None,'Scheduled'):raise ValueError(tr('server.acms.outcomeStatus'))
        nd=clean.get('nextDate')
        if nd and nd<=date.fromisoformat(h['date']):raise ValueError(tr('server.acms.nextDateAfter'))
        update(tx,'hearings',hearing_id,{k:v for k,v in clean.items() if k in d or k=='status'})
        _timeline(tx,h['caseId'],tr('server.acms.tl.hearingOutcome',date=h['date'],status=clean['status']),clean.get('outcome') or '')
        new_id=None
        if nd and settings()['automation'].get('autoNextHearing',True):
            exists=[x for x in tx.all('hearings') if x['caseId']==h['caseId'] and x['date']==nd.isoformat() and x['status']=='Scheduled']
            if not exists:
                new_id=insert(tx,'hearings',{'caseId':h['caseId'],'court':h.get('court') or None,'date':nd,'status':'Scheduled',
                                             'purpose':str(d.get('nextPurpose') or '').strip()[:300] or None,'advocate':h.get('advocate') or None,
                                             'courtroom':h.get('courtroom') or None})
                _timeline(tx,h['caseId'],tr('server.acms.tl.hearingScheduled',date=nd.isoformat()),str(d.get('nextPurpose') or ''))
        sync_next_hearing(tx,h['caseId'])
        case=tx.get('cases',h['caseId']) or {}
        return {'nextHearingId':new_id,'caseId':h['caseId'],'clientId':case.get('clientId',''),
                'text':' '.join(str(clean.get(k) or '') for k in ('outcome','orderSheet','notes')),'base':h['date']}
    out=transaction(run,user)
    from . import ai
    out['suggestions']=ai.suggest_tasks(out.pop('text'),date.fromisoformat(out.pop('base'))) if settings()['automation'].get('suggestTasks',True) else []
    return out

def create_tasks(user,items):
    """Create the follow-up tasks the advocate confirmed (Tasks module / task tracker sheet)."""
    security.require(user,'tasks')
    from ..task_editor import add_task
    made=[]
    for it in items or []:
        made.append(add_task({'task':it.get('task'),'dueDate':it.get('dueDate') or '','owner':it.get('owner') or user.get('name') or '',
                              'priority':it.get('priority') or '','category':it.get('category') or '','source':it.get('source') or '',
                              'clientId':it.get('clientId') or '','caseId':it.get('caseId') or '','addToToday':False}))
    return made

def set_pin(user,staff_id,pin):
    if user.get('id')!=staff_id:security.require(user,'admin')
    h=security.hash_pin(pin) if pin else None
    def run(tx):
        if not tx.get('staff',staff_id):raise ValueError(tr('server.acms.notFound',id=staff_id))
        t=tx.table('staff'); r=t.find(staff_id); t.update(r,{'pinHash':h,'updatedOn':tx.now,'updatedBy':tx.uname})
        tx.audit('Set PIN' if h else 'Remove PIN','Staff',staff_id)
    transaction(run,user)

def staff_list():
    return read(lambda tx:tx.all('staff'))

def audit_log(user,limit=500,entity='',record=''):
    security.require(user,'admin')
    from .schema import AUDIT_SHEET, AUDIT_HEADERS
    def run(tx):
        if not tx.book.has_sheet(AUDIT_SHEET):return []
        rows=tx.book.rows(AUDIT_SHEET)[1:]
        out=[]
        for r in reversed(rows):
            x={h:(r[i] if i<len(r) else '') for i,h in enumerate(AUDIT_HEADERS)}
            if isinstance(x['Timestamp'],datetime):x['Timestamp']=x['Timestamp'].strftime('%Y-%m-%d %H:%M:%S')
            x={k:('' if v is None else str(v)) for k,v in x.items()}
            if entity and x['Entity']!=entity:continue
            if record and x['Record ID'].lower()!=record.lower():continue
            out.append(x)
            if len(out)>=limit:break
        return out
    return read(run,user)

def log_access(user,action,doc_id):
    """Document view/download log; best effort (a locked workbook must not block reading a file)."""
    try:transaction(lambda tx:tx.audit(action,'Documents',doc_id),user)
    except Exception:pass
