# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Client self-service portal.

ACMS runs only on this PC (127.0.0.1), so clients cannot log in to it. Instead the portal is a controlled,
self-contained package per client: the advocate previews exactly what the client will see and exports it
(ACMS_Portal/<client>_<date>/index.html plus copies of the shared documents) to send through the firm's secure channel.
Only explicitly shared information is included: cases and events marked 'Shared With Client', approved updates,
shared documents, document requests, non-draft invoices and payments. Notes, internal communications, unshared
documents, expenses, restricted cases and other clients' records are never included."""
import os, shutil
from html import escape
from datetime import datetime
from ..i18n import tr

def h(v):return escape('' if v is None else str(v))
from ..state import current_day
from . import security
from .store import transaction, settings
from .billing import money
from .services import load_db, TODAY

def view(user,client_id):
    security.require(user,'portal')
    db,_=load_db(user)
    client=next((c for c in db['clients'] if c['clientId'].lower()==str(client_id).lower()),None)
    if not client:raise ValueError(tr('server.acms.notFound',id=client_id))
    cid=client['clientId']; T=TODAY().isoformat()
    cases=[c for c in db['cases'] if c['clientId']==cid and c.get('shared')=='Yes']
    ids={c['caseId'] for c in cases}
    pick=lambda r,keys:{k:r.get(k,'') for k in keys}
    return {
     'client':pick(client,('clientId','name','email','phone','portalAccess')),
     'cases':[pick(c,('caseId','title','caseNumber','category','court','stage','status','nextHearing')) for c in cases],
     'hearings':sorted([pick(x,('caseId','caseTitle','date','time','court','purpose','status','nextDate')) for x in db['hearings']
                        if x['caseId'] in ids and x.get('status')!='Cancelled'],key=lambda x:x['date'],reverse=True),
     'updates':sorted([pick(c,('commId','dateTime','caseTitle','summary','approval')) for c in db['communications']
                       if c['clientId']==cid and c.get('shared')=='Yes' and c.get('approval') in ('Approved','Sent') and c.get('type')!='Document Request'],
                      key=lambda x:x['dateTime'],reverse=True),
     'documentRequests':[pick(c,('commId','dateTime','summary','nextActionDate','status')) for c in db['communications']
                         if c['clientId']==cid and c.get('type')=='Document Request' and c.get('shared')=='Yes' and c.get('approval') in ('Approved','Sent')],
     'documents':[pick(d,('documentId','title','category','documentDate','filePath')) for d in db['documents']
                  if d.get('shared')=='Yes' and (d.get('clientId')==cid or d.get('caseId') in ids)],
     'invoices':[pick(i,('invoiceId','invoiceNo','invoiceDate','dueDate','totalDue','paid','balance','status')) for i in db['invoices']
                 if i['clientId']==cid and i.get('status') not in ('Draft','Cancelled')],
     'payments':[pick(p,('receiptNo','date','amount','method')) for p in db['payments'] if p['clientId']==cid],
     'appointments':[pick(e,('title','type','date','time','location')) for e in db['events']
                     if e.get('clientId')==cid and e.get('shared')=='Yes' and e.get('date','')>=T and e.get('status')!='Cancelled'],
    }

def _table(title,rows,cols):
    if not rows:return f'<h2>{h(title)}</h2><p class="muted">{h(tr("acms.ui.nothingShared"))}</p>'
    head=''.join(f'<th>{h(tr("acms.f."+c))}</th>' for c in cols)
    body=''.join('<tr>'+''.join(f'<td>{h(str(r.get(c,"")))}</td>' for c in cols)+'</tr>' for r in rows)
    return f'<h2>{h(title)}</h2><table><tr>{head}</tr>{body}</table>'

def export(user,client_id):
    data=view(user,client_id)
    if data['client'].get('portalAccess')!='Yes':raise ValueError(tr('server.acms.portalDisabled'))
    from ..config import workbook_path
    s=settings(); cur=s.get('currency') or '₹'
    stamp=datetime.now().strftime('%Y%m%d_%H%M')
    folder=os.path.join(os.path.dirname(workbook_path()),'ACMS_Portal',f'{data["client"]["clientId"]}_{stamp}')
    os.makedirs(os.path.join(folder,'documents'),exist_ok=True)
    docs=[]
    for d in data['documents']:
        src=d.pop('filePath','')
        if os.path.isfile(src):
            name=f'{d["documentId"]}_{os.path.basename(src)}'; shutil.copy2(src,os.path.join(folder,'documents',name)); d['file']=name
        docs.append(d)
    for i in data['invoices']:
        for k in ('totalDue','paid','balance'):i[k]=money(i.get(k),cur)
    for p in data['payments']:p['amount']=money(p.get('amount'),cur)
    doc_rows=''.join(f'<tr><td>{h(d["title"])}</td><td>{h(d["category"])}</td><td>{h(d["documentDate"])}</td><td>'+
                     (f'<a href="documents/{h(d["file"])}">{h(tr("acms.ui.open"))}</a>' if d.get('file') else '-')+'</td></tr>' for d in docs)
    html=(f'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
          f'<title>{h(s.get("firmName") or "ACMS")} - {h(data["client"]["name"])}</title><style>body{{font-family:Segoe UI,Arial,sans-serif;'
          f'max-width:900px;margin:24px auto;padding:0 16px;color:#1c2b3a}}h1{{color:#17365d}}h2{{color:#17365d;border-bottom:1px solid #c9d4e2;padding-bottom:4px}}'
          f'table{{width:100%;border-collapse:collapse}}td,th{{border:1px solid #c9d4e2;padding:6px;text-align:left}}th{{background:#eef3f9}}.muted{{color:#5d6d7e}}</style></head><body>'
          f'<h1>{h(s.get("firmName") or "ACMS")}</h1><p>{h(tr("acms.ui.portalFor",name=data["client"]["name"]))}<br>'
          f'<span class="muted">{h(tr("acms.ui.portalGenerated",date=current_day().isoformat()))}</span></p>'
          +_table(tr('acms.m.cases'),data['cases'],('title','caseNumber','court','stage','status','nextHearing'))
          +_table(tr('acms.m.hearings'),data['hearings'],('caseTitle','date','time','court','purpose','status'))
          +_table(tr('acms.ui.progressUpdates'),data['updates'],('dateTime','caseTitle','summary'))
          +_table(tr('acms.ui.documentRequests'),data['documentRequests'],('dateTime','summary','nextActionDate','status'))
          +(f'<h2>{h(tr("acms.m.documents"))}</h2><table><tr><th>{h(tr("acms.f.title"))}</th><th>{h(tr("acms.f.category"))}</th>'
            f'<th>{h(tr("acms.f.documentDate"))}</th><th></th></tr>{doc_rows}</table>' if docs else _table(tr('acms.m.documents'),[],()))
          +_table(tr('acms.tab.invoices'),data['invoices'],('invoiceNo','invoiceDate','dueDate','totalDue','paid','balance','status'))
          +_table(tr('acms.tab.payments'),data['payments'],('receiptNo','date','amount','method'))
          +_table(tr('acms.ui.appointments'),data['appointments'],('title','type','date','time','location'))
          +f'<p class="muted">{h(tr("acms.ui.portalConfidential"))}</p></body></html>')
    with open(os.path.join(folder,'index.html'),'w',encoding='utf-8') as f:f.write(html)
    transaction(lambda tx:tx.audit('Portal Export','Clients',data['client']['clientId'],'','',folder),user)
    return {'folder':folder,'documents':len(docs)}
