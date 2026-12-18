# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Who is using ACMS and what they may see.

- Staff sign in with their PIN (stored only as a salted PBKDF2 hash in the Staff sheet). Sign-in is required as soon
  as any active staff member has a PIN; until then ACMS runs in single-user mode as the built-in Administrator.
- Sessions live in memory (HttpOnly, SameSite=Strict cookie), expire after 12 idle hours and end when the server stops.
- Role permissions (schema.ROLE_PERMS), case-level restriction (Restricted Access + Responsible Advocate / Team) and
  document access levels are enforced on the server for every read and write."""
import hashlib, hmac, os, secrets, threading, time
from ..i18n import tr
from .schema import ROLE_PERMS, DOC_ACCESS, ENTITIES

SESSION_COOKIE='acms_session'
IDLE=12*3600
MAX_FAILS=5; LOCK_SECONDS=300
_sessions={}; _fails={}; _lock=threading.Lock()
ADMIN={'id':'','name':'Administrator','role':'Firm Administrator'}

class Forbidden(PermissionError):
    def __init__(self,msg):super().__init__(msg); self.code='forbidden'

class SignInRequired(PermissionError):
    def __init__(self):super().__init__(tr('server.acms.signInRequired')); self.code='signin_required'

def hash_pin(pin):
    pin=str(pin or '')
    if not (4<=len(pin)<=12 and pin.isdigit()):raise ValueError(tr('server.acms.pinFormat'))
    salt=os.urandom(16); it=200_000
    return f'pbkdf2${it}${salt.hex()}${hashlib.pbkdf2_hmac("sha256",pin.encode(),salt,it).hex()}'

def verify_pin(pin,stored):
    try:
        _,it,salt,h=str(stored).split('$')
        calc=hashlib.pbkdf2_hmac('sha256',str(pin or '').encode(),bytes.fromhex(salt),int(it)).hex()
        return hmac.compare_digest(calc,h)
    except (ValueError,TypeError):return False

def signin_required(staff):return any(s.get('pinHash') and s.get('active')!='No' for s in staff)

def user_of(staff_rec):
    role=staff_rec.get('role') or ''
    return {'id':staff_rec.get('staffId',''),'name':staff_rec.get('name',''),'role':role}

def with_perms(user):
    if user is None:return None
    return dict(user,perms=sorted(ROLE_PERMS.get(user.get('role'),set())))

def resolve(token,staff):
    """The signed-in user for this request (None = must sign in)."""
    now=time.time()
    with _lock:
        sess=_sessions.get(token) if token else None
        if sess and now-sess['seen']>IDLE:_sessions.pop(token,None); sess=None
        if sess:sess['seen']=now
    if sess:
        rec=next((s for s in staff if s.get('staffId')==sess['staffId'] and s.get('active')!='No'),None)
        if rec:return with_perms(user_of(rec))
    return None if signin_required(staff) else with_perms(ADMIN)

def sign_in(staff,staff_id,pin):
    rec=next((s for s in staff if s.get('staffId')==staff_id and s.get('active')!='No'),None)
    if not rec or rec.get('role')=='Client':raise ValueError(tr('server.acms.signInFailed'))
    if signin_required(staff) and not rec.get('pinHash'):raise ValueError(tr('server.acms.pinNotSet'))  # PINs are mandatory once enabled
    now=time.time()
    with _lock:
        n,until=_fails.get(staff_id,(0,0))
        if until>now:raise ValueError(tr('server.acms.signInLocked',minutes=max(1,round((until-now)/60))))
    if rec.get('pinHash') and not verify_pin(pin,rec['pinHash']):
        with _lock:
            n+=1; _fails[staff_id]=(0,now+LOCK_SECONDS) if n>=MAX_FAILS else (n,0)
        raise ValueError(tr('server.acms.signInFailed'))
    token=secrets.token_urlsafe(32)
    with _lock:_fails.pop(staff_id,None); _sessions[token]={'staffId':staff_id,'seen':now}
    return token,with_perms(user_of(rec))

def sign_out(token):
    with _lock:_sessions.pop(token,None)

def can(user,perm):return bool(user) and perm in (user.get('perms') or ROLE_PERMS.get(user.get('role'),()))

def require(user,perm):
    if not can(user,perm):raise Forbidden(tr('server.acms.forbidden'))

def entity_perm(key,mode):
    p=ENTITIES[key].perm
    return 'admin' if p=='admin' else f'{p}.{mode}'

def _names(s):return {x.strip().lower() for x in str(s or '').split(',') if x.strip()}

def case_visible(user,case):
    if case.get('restricted')!='Yes' or user.get('role') in ('Firm Administrator','Senior Advocate'):return True
    me=str(user.get('name') or '').strip().lower()
    return bool(me) and (me==str(case.get('advocate') or '').strip().lower() or me in _names(case.get('team')))

def doc_visible(user,doc):
    roles=DOC_ACCESS.get(doc.get('access') or '')
    return roles is None or user.get('role') in roles

def filter_db(user,db):
    """Remove everything the user may not see (whole modules, restricted cases and their records, protected documents)."""
    out={}
    hidden_cases={c['caseId'].lower() for c in db.get('cases',[]) if not case_visible(user,c)}
    for key,rows in db.items():
        if key not in ENTITIES:out[key]=rows; continue
        if not can(user,entity_perm(key,'view')) and not (key=='staff'):out[key]=[]; continue
        keep=[]
        for r in rows:
            if key=='cases' and r['caseId'].lower() in hidden_cases:continue
            if str(r.get('caseId') or '').lower() in hidden_cases:continue
            if key=='documents' and not doc_visible(user,r):continue
            if key=='staff':r={k:v for k,v in r.items() if k!='pinHash'}|{'hasPin':bool(r.get('pinHash'))}
            keep.append(r)
        out[key]=keep
    return out
