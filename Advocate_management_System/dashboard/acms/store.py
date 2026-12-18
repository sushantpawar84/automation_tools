# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Generic, validated record storage on top of dashboard.excel.use_book.

transaction(fn,user) runs fn(Tx) in ONE workbook write: everything fn does (records in several sheets plus the audit
log) is saved together or - on any error - not at all. read(fn,user) is the read-only counterpart."""
import copy, re
from datetime import datetime, date, time
from ..config import CONFIG, read_json, write_json
from ..excel import use_book
from ..utils import blank, norm, dt
from ..i18n import tr
from .schema import ENTITIES, LISTS, FIXED_LISTS, LISTS_SHEET, AUDIT_SHEET, AUDIT_HEADERS, DEFAULT_SETTINGS, SYSTEM_KEYS

# ------------------------------------------------------------------ settings (dashboard_config.json, key "acms")
def _merge(base,over):
    out=copy.deepcopy(base)
    for k,v in (over or {}).items():
        out[k]=_merge(out[k],v) if isinstance(out.get(k),dict) and isinstance(v,dict) else v
    return out

def settings():return _merge(DEFAULT_SETTINGS,read_json(CONFIG,{}).get('acms'))

def save_settings(new):
    cfg=read_json(CONFIG,{}); cfg['acms']=_merge(settings(),new); write_json(CONFIG,cfg); return cfg['acms']

def flabel(key):return tr('acms.f.'+key)

# ------------------------------------------------------------------ value conversion
def out_val(f,v):
    """Excel value -> JSON value for field f."""
    if blank(v):return ''
    t=f.type
    if t=='date':
        d=v.date() if isinstance(v,datetime) else v if isinstance(v,date) else dt(v)
        return d.isoformat() if d else str(v)
    if t=='datetime':
        if isinstance(v,datetime):return v.strftime('%Y-%m-%d %H:%M')
        if isinstance(v,date):return v.isoformat()+' 00:00'
        return str(v)
    if t=='time':
        if isinstance(v,(datetime,time)):return v.strftime('%H:%M')
        if isinstance(v,float) and 0<=v<1:m=round(v*1440);return f'{m//60:02d}:{m%60:02d}'
        return str(v)
    if t in ('num','money','pct'):
        if isinstance(v,bool):return int(v)
        if isinstance(v,(int,float)):return int(v) if float(v).is_integer() else round(v,2)
        try:x=float(str(v).replace(',',''));return int(x) if x.is_integer() else round(x,2)
        except ValueError:return str(v)
    if isinstance(v,float) and v.is_integer():return str(int(v))
    if isinstance(v,(datetime,date)):return v.isoformat()
    return str(v).strip()

EMAIL=re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')
PHONE=re.compile(r'^[0-9+()\-\s./]{5,25}$')

def coerce(f,raw,lists):
    """Form value -> Python value written to Excel. Raises ValueError with a message the user can act on."""
    if raw is None:raw=''
    if isinstance(raw,bool):raw='Yes' if raw else 'No'
    if isinstance(raw,(int,float)) and f.type not in ('num','money','pct'):raw=str(raw)
    if isinstance(raw,str):raw=raw.strip()
    if blank(raw):return None
    t=f.type; label=flabel(f.key)
    if t=='date':
        try:return date.fromisoformat(str(raw)[:10])
        except ValueError:raise ValueError(tr('server.acms.invalidDate',field=label))
    if t=='datetime':
        s=str(raw).replace('T',' ')[:16]
        for fmt in ('%Y-%m-%d %H:%M','%Y-%m-%d'):
            try:return datetime.strptime(s,fmt)
            except ValueError:pass
        raise ValueError(tr('server.acms.invalidDate',field=label))
    if t=='time':
        if not re.fullmatch(r'([01]?\d|2[0-3]):[0-5]\d',str(raw)):raise ValueError(tr('server.acms.invalidTime',field=label))
        h,m=str(raw).split(':');return f'{int(h):02d}:{m}'
    if t in ('num','money','pct'):
        try:x=float(str(raw).replace(',',''))
        except ValueError:raise ValueError(tr('server.acms.invalidNumber',field=label))
        if x<0 or x!=x or x>1e12:raise ValueError(tr('server.acms.invalidNumber',field=label))
        x=round(x,2);return int(x) if x.is_integer() else x
    s=str(raw)
    if len(s)>f.max:raise ValueError(tr('server.acms.tooLong',field=label,max=f.max))
    if t=='email' and not EMAIL.match(s):raise ValueError(tr('server.acms.invalidEmail',field=label))
    if t=='phone' and not PHONE.match(s):raise ValueError(tr('server.acms.invalidPhone',field=label))
    if t=='yesno':
        s={'yes':'Yes','true':'Yes','1':'Yes','on':'Yes','no':'No','false':'No','0':'No','off':'No'}.get(s.lower())
        if not s:raise ValueError(tr('server.acms.notInList',field=label,value=raw))
        return s
    if t.startswith('list:'):
        allowed=lists.get(t[5:]) or []
        hit=next((a for a in allowed if str(a).lower()==s.lower()),None)
        if hit is None:raise ValueError(tr('server.acms.notInList',field=label,value=s))
        return hit
    return s

# ------------------------------------------------------------------ worksheets
class Table:
    """One module worksheet: header row 1, one record per row, columns found by header text."""
    def __init__(self,tx,ent):
        self.tx=tx; self.ent=ent; self.sheet=None
        book=tx.book
        if book.has_sheet(ent.sheet):
            if tx.write:self.sheet=book.sheet(ent.sheet); rows=self.sheet.rows
            else:rows=book.rows(ent.sheet)
        else:rows=[]
        self.rows=[list(r) for r in rows]
        self._map_columns()
        self._ready=False
    def _map_columns(self):
        header=self.rows[0] if self.rows else []
        hmap={}
        for c,h in enumerate(header,1):
            if not blank(h):hmap.setdefault(norm(h),c)
        self.col={f.key:hmap[norm(f.header)] for f in self.ent.fields if norm(f.header) in hmap}
    def _ensure(self):
        """Before the first write: create the sheet / add missing columns."""
        if self._ready:return
        ent=self.ent
        if self.sheet is None:
            self.sheet=self.tx.book.add_sheet(ent.sheet,[f.header for f in ent.fields],{f.header:f.width for f in ent.fields})
            self.rows=[list(r) for r in self.sheet.rows] or [[f.header for f in ent.fields]]
            self._map_columns()
        header=self.rows[0] if self.rows else []
        for f in ent.fields:
            if f.key in self.col:continue
            c=max([len(header)]+list(self.col.values()))+1
            self.sheet.add_column(1,c,f.header,f.width); self.col[f.key]=c
            while len(header)<c:header.append(None)
            header[c-1]=f.header
        self._ready=True
    def _cell(self,r,c):
        row=self.rows[r-1] if 0<r<=len(self.rows) else []
        return row[c-1] if 0<c<=len(row) else None
    def record(self,r):
        x={f.key:out_val(f,self._cell(r,self.col[f.key])) if f.key in self.col else '' for f in self.ent.fields}
        x['_row']=r; return x
    def records(self,archived=False):
        out=[]
        idc=self.col.get(self.ent.id)
        if not idc:return out
        for r in range(2,len(self.rows)+1):
            if blank(self._cell(r,idc)):continue
            x=self.record(r)
            if not archived and x.get('archived')=='Yes':continue
            out.append(x)
        return out
    def find(self,rid):
        idc=self.col.get(self.ent.id); rid=str(rid or '').strip()
        if idc and rid:
            for r in range(2,len(self.rows)+1):
                if out_val(self.ent.by_key[self.ent.id],self._cell(r,idc)).lower()==rid.lower():return r
        return None
    def get(self,rid):
        r=self.find(rid);return self.record(r) if r else None
    def ids(self):
        idc=self.col.get(self.ent.id)
        return {str(self._cell(r,idc)).strip().lower() for r in range(2,len(self.rows)+1) if idc and not blank(self._cell(r,idc))}
    def next_id(self):
        p=self.ent.prefix; n=0; rx=re.compile(re.escape(p)+r'-(\d+)$',re.I)
        for i in self.ids():
            m=rx.match(i)
            if m:n=max(n,int(m.group(1)))
        return f'{p}-{n+1:04d}'
    def _set(self,r,key,v):
        c=self.col[key]; self.sheet.set(r,c,v)
        while len(self.rows)<r:self.rows.append([])
        row=self.rows[r-1]
        while len(row)<c:row.append(None)
        row[c-1]=v
    def insert(self,values):
        self._ensure()
        r=len(self.rows)+1
        last=max(self.col.values())
        self.sheet.prepare_new_row(r,r-1 if r>2 else r,last,1)
        for k,v in values.items():
            if k in self.col and v is not None:self._set(r,k,v)
        return r
    def update(self,r,values):
        self._ensure()
        for k,v in values.items():
            if k in self.col:self._set(r,k,v)

class Tx:
    def __init__(self,book,user,write):
        self.book=book; self.user=user or {}; self.write=write; self._t={}; self._audit=[]; self._lists=None
        self.now=datetime.now().replace(microsecond=0)
    @property
    def uname(self):return self.user.get('name') or 'Administrator'
    def table(self,key):
        if key not in self._t:self._t[key]=Table(self,ENTITIES[key])
        return self._t[key]
    def all(self,key,archived=False):return self.table(key).records(archived)
    def get(self,key,rid):return self.table(key).get(rid)
    def lists(self):
        if self._lists is None:self._lists=read_lists(self)
        return self._lists
    def audit(self,action,entity,rid,field='',old='',new=''):
        clip=lambda v:'' if v is None else (str(v) if not isinstance(v,(date,datetime)) else v.isoformat())[:500]
        self._audit.append([self.now,self.uname,action,entity,rid,field,clip(old),clip(new)])
    def flush(self):
        if not self.write:return
        if not self.book.has_sheet(LISTS_SHEET):_create_lists_sheet(self.book)
        if not self._audit:return
        b=self.book
        if b.has_sheet(AUDIT_SHEET):sh=b.sheet(AUDIT_SHEET); rows=list(sh.rows)
        else:sh=b.add_sheet(AUDIT_SHEET,AUDIT_HEADERS,{'Timestamp':17,'Old Value':40,'New Value':40}); rows=list(sh.rows) or [AUDIT_HEADERS]
        r=len(rows)+1
        for row in self._audit:
            for c,v in enumerate(row,1):
                if v not in (None,''):sh.set(r,c,v)
            r+=1
        self._audit.clear()

def transaction(fn,user=None):
    def run(book):
        tx=Tx(book,user,True); out=fn(tx); tx.flush(); return out
    return use_book(run,write=True)

def read(fn,user=None):
    return use_book(lambda book:fn(Tx(book,user,False)))

# ------------------------------------------------------------------ dropdown lists ('ACMS Lists' sheet)
def read_lists(tx):
    out={k:list(v) for k,(_,v) in LISTS.items()}
    if tx.book.has_sheet(LISTS_SHEET):
        rows=tx.book.rows(LISTS_SHEET)
        header=[norm(h) for h in (rows[0] if rows else ())]
        for k,(h,_) in LISTS.items():
            if norm(h) in header:
                c=header.index(norm(h))
                vals=[str(r[c]).strip() for r in rows[1:] if c<len(r) and not blank(r[c])]
                if vals:out[k]=list(dict.fromkeys(vals))
    out.update({k:list(v) for k,v in FIXED_LISTS.items()})
    staff=[s for s in tx.all('staff') if s.get('active')!='No']
    out['staff']=[s['name'] for s in staff if s.get('name')]
    return out

def _create_lists_sheet(book):
    sh=book.add_sheet(LISTS_SHEET,[h for h,_ in LISTS.values()],{h:max(14,max(len(x) for x in v)+2) for h,v in LISTS.values()})
    for c,(_,vals) in enumerate(LISTS.values(),1):
        for r,v in enumerate(vals,2):sh.set(r,c,v)

def save_list(tx,key,values):
    if key not in LISTS:raise ValueError(tr('server.requestInvalid'))
    vals=list(dict.fromkeys(str(v).strip() for v in values if str(v).strip()))
    if not vals:raise ValueError(tr('server.acms.listEmpty'))
    if any(len(v)>100 for v in vals):raise ValueError(tr('server.acms.tooLong',field=LISTS[key][0],max=100))
    b=tx.book
    if not b.has_sheet(LISTS_SHEET):_create_lists_sheet(b)
    sh=b.sheet(LISTS_SHEET); rows=sh.rows; header=[norm(h) for h in (rows[0] if rows else ())]
    h=LISTS[key][0]
    if norm(h) in header:c=header.index(norm(h))+1
    else:c=len(header)+1; sh.add_column(1,c,h,20)
    old=[r[c-1] if c-1<len(r) else None for r in rows[1:]]
    for i in range(max(len(old),len(vals))):
        v=vals[i] if i<len(vals) else None
        if (old[i] if i<len(old) else None)!=v:sh.set(i+2,c,v)
    tx.audit('Update List',LISTS_SHEET,h,'',', '.join(str(x) for x in old if not blank(x)),', '.join(vals))
    tx._lists=None

# ------------------------------------------------------------------ generic validated save
def validate(tx,ent,values,existing=None,required=True):
    """Clean {field key: value} for ent. Unknown and system keys are ignored. existing=None means a new record."""
    lists=tx.lists(); clean={}
    for k,raw in (values or {}).items():
        f=ent.by_key.get(k)
        if not f or k in SYSTEM_KEYS or f.type=='id':continue
        v=coerce(f,raw,lists)
        if f.type.startswith('ref:') and v is not None:
            ref=f.type[4:]
            if str(v).lower() not in tx.table(ref).ids():raise ValueError(tr('server.acms.refMissing',field=flabel(k),id=v))
            if ref==ent.key and existing and str(v).lower()==str(existing.get(ent.id,'')).lower():
                raise ValueError(tr('server.acms.refMissing',field=flabel(k),id=v))
        clean[k]=v
    if required:check_required(ent,clean,existing)
    return clean

def check_required(ent,clean,existing=None):
    for f in ent.fields:
        if not f.required or f.type=='id':continue
        if existing is None and blank(clean.get(f.key)):raise ValueError(tr('server.acms.required',field=flabel(f.key)))
        if existing is not None and f.key in clean and blank(clean[f.key]):raise ValueError(tr('server.acms.required',field=flabel(f.key)))

def insert(tx,key,clean):
    """Append a validated record; returns its new ID."""
    ent=ENTITIES[key]; t=tx.table(key); rid=t.next_id()
    row=dict(clean); row[ent.id]=rid; row.update(archived='No',createdOn=tx.now,createdBy=tx.uname,updatedOn=tx.now,updatedBy=tx.uname)
    t.insert(row)
    tx.audit('Create',ent.sheet,rid,'','',clean.get(ent.title) or '')
    return rid

def update(tx,key,rid,clean,action='Update'):
    """Write only fields whose value changes; returns {field: (old, new)}."""
    ent=ENTITIES[key]; t=tx.table(key); r=t.find(rid)
    if not r:raise ValueError(tr('server.acms.notFound',id=rid))
    old=t.record(r); changes={}
    for k,v in clean.items():
        f=ent.by_key[k]
        if out_val(f,v)!=old.get(k,''):changes[k]=(old.get(k,''),v)
    if changes:
        t.update(r,{k:v for k,(_,v) in changes.items()}|{'updatedOn':tx.now,'updatedBy':tx.uname})
        for k,(o,n) in changes.items():tx.audit(action,ent.sheet,old[ent.id],ENTITIES[key].by_key[k].header,o,n)
    return changes
