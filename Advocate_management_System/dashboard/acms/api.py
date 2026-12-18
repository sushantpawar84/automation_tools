# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""HTTP API of the ACMS modules (called from dashboard.server)."""
import json, os, threading
from datetime import date, datetime, timedelta
from urllib.parse import quote
from ..config import workbook_path
from ..i18n import tr
from ..state import current_day
from . import security, services, insights, documents, ai, portal, billing, store
from .schema import ENTITIES, LISTS, schema_meta

_cache={'key':None,'staff':[]}; _gen=[0]; _cache_lock=threading.Lock()

def changed():
    with _cache_lock:_gen[0]+=1

def staff_records():
    p=workbook_path()
    try:m=os.path.getmtime(p)
    except OSError:return []
    key=(p,m,_gen[0])
    with _cache_lock:
        if _cache['key']==key:return _cache['staff']
    try:staff=services.staff_list()
    except Exception:
        with _cache_lock:
            if _cache['staff']:return _cache['staff']  # fail closed: keep the known staff (and their PINs)
        raise
    with _cache_lock:_cache.update(key=key,staff=staff)
    return staff

def token_of(headers):
    for part in (headers.get('Cookie') or '').split(';'):
        k,_,v=part.strip().partition('=')
        if k==security.SESSION_COOKIE:return v
    return ''

def user_for(headers,required=True):
    u=security.resolve(token_of(headers),staff_records())
    if u is None and required:raise security.SignInRequired()
    return u

def session_info(headers):
    staff=staff_records()
    return {'user':security.resolve(token_of(headers),staff),'signinRequired':security.signin_required(staff),
            'staff':[{'staffId':s['staffId'],'name':s['name'],'role':s.get('role',''),'hasPin':bool(s.get('pinHash'))}
                     for s in staff if s.get('active')!='No' and s.get('role')!='Client']}

def _tasks():
    from ..tasks import read_tasks
    try:
        tasks,_,info=read_tasks()
        return tasks,''
    except Exception as e:return [],str(e)

def _safe_settings(user):
    s=store.settings()
    if not security.can(user,'admin'):s['ai']={k:s['ai'].get(k) for k in ('provider','approved')}
    return s

def meta(user):
    return {**schema_meta(),'user':user,'settings':_safe_settings(user),'ai':ai.provider_status(),
            'ocr':{'tesseract':bool(documents.tesseract()),'windows':os.name=='nt'},'today':current_day().isoformat()}

def data(user):
    db,lists=services.load_db(user)
    tasks,terr=_tasks() if security.can(user,'tasks') else ([],'')
    slim=[{k:t.get(k) for k in ('Task ID','Task / Outcome','Status','Owner','Priority','Due Date','Start Date','Client ID','Case ID')} for t in tasks]
    return {'db':db,'lists':lists,'tasks':slim,'taskError':terr,'dashboard':insights.dashboard(db,tasks,current_day()),
            'user':user,'today':current_day().isoformat()}

def _d(s,default):
    try:return date.fromisoformat(str(s)[:10])
    except (TypeError,ValueError):return default

def alerts(user):
    db,_=services.load_db(user); tasks,_=_tasks()
    return {'reminders':insights.reminders(db,tasks,datetime.combine(current_day(),datetime.now().time()).replace(second=0,microsecond=0),store.settings()),
            'now':datetime.now().strftime('%Y-%m-%dT%H:%M')}

# ------------------------------------------------------------------ GET routes returning files / pages
def get(path,query,headers):
    """(status, content type, body bytes, extra headers) or None when the path is not an ACMS route."""
    q=lambda k,d='':(query.get(k) or [d])[0]
    J=lambda o:(200,'application/json',json.dumps(o,default=str).encode(),{})
    if path=='/api/acms/session':return J(session_info(headers))
    if not path.startswith('/api/acms/'):return None
    user=user_for(headers)
    if path=='/api/acms/meta':return J(meta(user))
    if path=='/api/acms/data':return J(data(user))
    if path=='/api/acms/alerts':return J(alerts(user))
    if path=='/api/acms/audit':return J({'rows':services.audit_log(user,int(q('limit','500') or 500),q('entity'),q('record'))})
    if path=='/api/acms/file':
        doc=documents.get_doc(user,q('id'))
        p,mime,inline=documents.file_info(doc)
        download=q('download')=='1' or not inline
        services.log_access(user,'Download' if download else 'View',doc['documentId'])
        with open(p,'rb') as f:body=f.read()
        name=os.path.basename(p)
        disp=('attachment' if download else 'inline')+f"; filename*=UTF-8''{quote(name)}"
        return 200,mime,body,{'Content-Disposition':disp,'X-Content-Type-Options':'nosniff',
                               'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"}
    if path in ('/api/acms/invoice','/api/acms/receipt'):
        html=(billing.invoice_html if path.endswith('invoice') else billing.receipt_html)(user,q('id'))
        return 200,'text/html; charset=utf-8',html.encode(),{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"}
    if path=='/api/acms/calendar.ics':
        db,_=services.load_db(user); tasks,_=_tasks(); today=current_day()
        items=insights.calendar(db,tasks,_d(q('from'),today-timedelta(days=30)),_d(q('to'),today+timedelta(days=180)))
        return 200,'text/calendar; charset=utf-8',insights.ics(items,store.settings().get('firmName','')).encode(),\
               {'Content-Disposition':'attachment; filename="acms_calendar.ics"'}
    raise FileNotFoundError(tr('server.acms.notFound',id=path))

# ------------------------------------------------------------------ POST actions
DEFAULT_TEMPLATES=[
 ('Vakalatnama','Vakalatnama','BEFORE THE {{case.court}}, {{case.location}}\n\n{{case.caseNumber}}\n\n{{client.name}} ... Petitioner / Plaintiff\nVersus\n{{case.oppositeParty}} ... Respondent / Defendant\n\nVAKALATNAMA\n\nI/We, {{client.name}}, {{client.relation}}, residing at {{client.address}}, do hereby appoint and retain {{advocate}}, Advocate, {{firm.firmName}}, to appear, act and plead for me/us in the above matter and to conduct all proceedings connected therewith.\n\nPlace: {{case.location}}\nDate: {{today}}\n\nSignature of client\n\nAccepted\n{{advocate}}, Advocate'),
 ('Client engagement letter','Agreement','{{firm.firmName}}\n{{firm.firmAddress}}\n\nDate: {{today}}\n\nTo,\n{{client.name}}\n{{client.address}}\n\nSubject: Engagement for {{case.title}}\n\nDear {{client.name}},\n\nThank you for engaging us in the above matter ({{case.category}}). Our agreed professional fee is {{case.agreedFee}} on a {{case.billingModel}} basis, excluding court fees, stamp duty and out-of-pocket expenses.\n\nPlease share all documents relevant to the matter and keep us informed of any developments.\n\nRegards,\n{{advocate}}'),
 ('Legal notice','Notice','LEGAL NOTICE\n\nDate: {{today}}\n\nTo,\n{{case.oppositeParty}}\n\nUnder instructions from my client {{client.name}}, residing at {{client.address}}, I hereby serve upon you the following notice:\n\n1. [Facts]\n2. [Breach / cause of action]\n3. You are called upon to [demand] within 15 days of receipt of this notice, failing which my client shall initiate appropriate legal proceedings at your risk as to costs and consequences.\n\n{{advocate}}\nAdvocate'),
 ('Adjournment application','Petition','BEFORE THE {{case.court}}, {{case.location}}\n\n{{case.caseNumber}}\n\n{{client.name}} ... Applicant\nVersus\n{{case.oppositeParty}} ... Respondent\n\nAPPLICATION FOR ADJOURNMENT\n\nThe above matter is listed on {{nextHearing.date}} for {{nextHearing.purpose}}. The applicant respectfully seeks a short adjournment for the following reason: [reason].\n\nIt is prayed that the matter may be adjourned to a suitable date.\n\nDate: {{today}}\n{{advocate}}\nAdvocate for the applicant'),
]

def _ai_text(user,d,key='documentId',text_key='text'):
    if d.get(key):return documents.document_text(user,d[key],use_ocr=bool(d.get('ocr',True)))['text']
    t=str(d.get(text_key) or '')
    if len(t)>2_000_000:raise ValueError(tr('server.acms.tooLong',field='text',max=2000000))
    return t

def ai_action(user,d):
    security.require(user,'ai')
    op=d.get('op'); base=_d(d.get('base'),current_day())
    if d.get('useProvider') and op in ('summarize','ask','extract','draftFree'):
        text=_ai_text(user,d)
        task={'summarize':'Summarise this court document for an advocate.','extract':'List dates, parties, case numbers and proposed tasks.',
              'ask':'Answer the question.','draftFree':'Prepare an editable draft as instructed.'}[op]
        return ai.llm(task,text,str(d.get('question') or ''))
    if op=='extract':return ai.extract(_ai_text(user,d),base)
    if op=='summarize':return ai.summarize(_ai_text(user,d),max(1,min(15,int(d.get('n') or 5))))
    if op=='notes':return ai.structure_notes(_ai_text(user,d),base)
    if op=='compare':
        return ai.compare(documents.document_text(user,d['a'])['text'],documents.document_text(user,d['b'])['text'])
    if op=='search':
        db,_=services.load_db(user); docs=[]
        for doc in db['documents']:
            t=documents.cached_text(doc)
            if t is None:
                try:t=documents.extract_text(doc['filePath'],use_ocr=False)[0]
                except Exception:t=''
            docs.append((doc['documentId'],doc['title'],(t or '')+'\n'+' '.join(str(doc.get(k) or '') for k in ('tags','notes','category'))))
        return {'results':ai.search(str(d.get('query') or ''),docs),'searched':len(docs),'disclaimer':ai.REVIEW}
    if op=='draft':
        def run(tx):
            case=tx.get('cases',d['caseId']) if d.get('caseId') else None
            if case and not security.case_visible(user,case):raise security.Forbidden(tr('server.acms.forbidden'))
            return documents.context(tx,d.get('clientId',''),d.get('caseId',''),user)
        ctx=store.read(run,user)
        return ai.draft(str(d.get('kind')),ctx)
    raise ValueError(tr('server.unknownAction'))

def post(action,d,headers):
    """(reply object, cookie header or None)."""
    if action=='acms.signIn':
        token,user=security.sign_in(staff_records(),str(d.get('staffId') or ''),str(d.get('pin') or ''))
        return {'ok':True,'user':user},f'{security.SESSION_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/'
    if action=='acms.signOut':
        security.sign_out(token_of(headers))
        return {'ok':True},f'{security.SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'
    user=user_for(headers)
    if action=='acms.save':
        rid=services.save(user,str(d.get('entity')),d.get('values') or {},d.get('id') or None); changed()
        return {'ok':True,'id':rid},None
    if action=='acms.archive':
        services.archive(user,str(d.get('entity')),str(d.get('id')),bool(d.get('restore'))); changed()
        return {'ok':True},None
    if action=='acms.outcome':
        out=services.record_outcome(user,str(d.get('hearingId')),d); changed(); return {'ok':True,**out},None
    if action=='acms.createTasks':return {'ok':True,'taskIds':services.create_tasks(user,d.get('items') or [])},None
    if action=='acms.browseDocument':
        security.require(user,'documents.edit')
        from ..file_dialogs import choose_document
        return {'ok':True,'path':choose_document(d.get('initialPath') or '') or ''},None
    if action=='acms.documentStatus':
        doc=documents.get_doc(user,str(d.get('id')))
        path=doc.get('filePath') or ''
        return {'exists':os.path.isfile(path),'filePath':path,'fileName':os.path.basename(path)},None
    if action=='acms.docText':
        return documents.document_text(user,str(d.get('id')),bool(d.get('ocr',True)),bool(d.get('refresh'))),None
    if action=='acms.generate':
        out=documents.generate(user,str(d.get('templateId')),str(d.get('caseId') or ''),str(d.get('clientId') or ''),d.get('body')); changed()
        return {'ok':True,**out},None
    if action=='acms.previewTemplate':
        return {'text':documents.preview_template(user,str(d.get('templateId')),str(d.get('caseId') or ''),str(d.get('clientId') or ''))},None
    if action=='acms.addDefaultTemplates':
        security.require(user,'documents.edit')
        def run(tx):
            have={t['name'].lower() for t in tx.all('templates',True)}; n=0
            for name,cat,body in DEFAULT_TEMPLATES:
                if name.lower() not in have:store.insert(tx,'templates',store.validate(tx,ENTITIES['templates'],{'name':name,'category':cat,'body':body}));n+=1
            return n
        n=store.transaction(run,user); changed(); return {'ok':True,'added':n},None
    if action=='acms.ai':return ai_action(user,d),None
    if action=='acms.portalView':return portal.view(user,str(d.get('clientId'))),None
    if action=='acms.portalExport':return {'ok':True,**portal.export(user,str(d.get('clientId')))},None
    if action=='acms.reports':
        security.require(user,'reports')
        db,_=services.load_db(user); tasks,_=_tasks()
        return insights.reports(db,tasks,current_day(),d.get('filters') or {}),None
    if action=='acms.calendar':
        db,_=services.load_db(user); tasks,_=_tasks() if security.can(user,'tasks') else ([],''); today=current_day()
        return {'items':insights.calendar(db,tasks,_d(d.get('from'),today.replace(day=1)),_d(d.get('to'),today+timedelta(days=42)))},None
    if action=='acms.settings':
        security.require(user,'admin'); return {'ok':True,'settings':store.save_settings(clean_settings(d.get('values') or {}))},None
    if action=='acms.saveList':
        security.require(user,'admin')
        store.transaction(lambda tx:store.save_list(tx,str(d.get('key')),d.get('values') or []),user); changed()
        return {'ok':True},None
    if action=='acms.setPin':
        services.set_pin(user,str(d.get('staffId')),str(d.get('pin') or '')); changed(); return {'ok':True},None
    raise ValueError(tr('server.unknownAction'))

def clean_settings(v):
    """Only known settings, with sane types (the settings file is also read by the launcher-free server)."""
    out={}
    txt=lambda x,n=300:str(x or '').strip()[:n]
    for k in ('firmName','firmAddress','firmPhone','firmEmail','firmGstin','invoicePrefix','receiptPrefix','currency'):
        if k in v:out[k]=txt(v[k])
    for k in ('invoicePrefix','receiptPrefix'):
        if k in out and not out[k]:raise ValueError(tr('server.acms.required',field=tr('acms.set.'+k)))
    if 'taxRate' in v:
        try:out['taxRate']=max(0.0,min(100.0,float(v['taxRate'])))
        except (TypeError,ValueError):raise ValueError(tr('server.acms.invalidNumber',field=tr('acms.f.taxRate')))
    if isinstance(v.get('reminders'),dict):
        r=v['reminders']; o={}
        try:
            if 'hearingDays' in r:o['hearingDays']=sorted({max(0,min(60,int(x))) for x in (r['hearingDays'] if isinstance(r['hearingDays'],list) else str(r['hearingDays']).split(',')) if str(x).strip()},reverse=True)
            for k,hi in (('meetingMinutes',1440),('filingDays',90),('feeDays',90),('docExpiryDays',365)):
                if k in r:o[k]=max(0,min(hi,int(r[k])))
        except (TypeError,ValueError):raise ValueError(tr('server.acms.invalidNumber',field=tr('acms.set.reminders')))
        if 'hearingMorning' in r:
            hm=txt(r['hearingMorning'],5)
            import re
            if not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d',hm):raise ValueError(tr('server.acms.invalidTime',field=tr('acms.set.hearingMorning')))
            o['hearingMorning']=hm
        out['reminders']=o
    if isinstance(v.get('automation'),dict):
        out['automation']={k:bool(v['automation'][k]) for k in ('autoNextHearing','autoInvoiceStatus','autoTimeline','suggestTasks') if k in v['automation']}
    if isinstance(v.get('ai'),dict):
        a=v['ai']; o={}
        if 'provider' in a:o['provider']='openai' if a['provider']=='openai' else 'local'
        for k in ('url','model','apiKeyEnv'):
            if k in a:o[k]=txt(a[k],300)
        if 'approved' in a:o['approved']=bool(a['approved'])
        out['ai']=o
    if isinstance(v.get('ocr'),dict) and 'tesseract' in v['ocr']:out['ocr']={'tesseract':txt(v['ocr']['tesseract'],500)}
    return out
