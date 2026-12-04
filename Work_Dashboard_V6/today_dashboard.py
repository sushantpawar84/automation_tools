# Today Work Dashboard
# Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
# Source: https://github.com/sushantpawar84/automation_tools
import json, os, re, subprocess, sys, threading, time, webbrowser
from copy import copy
from datetime import datetime, date, timedelta, timezone
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, unquote
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.table import TableColumn
try:
    import pythoncom, pywintypes, win32com.client
except ImportError:  # pywin32 missing: the app still works when the workbook is closed in Excel
    pythoncom=None

BASE=os.path.dirname(os.path.abspath(__file__))
CONFIG=os.path.join(BASE,'dashboard_config.json'); STATE=os.path.join(BASE,'today_state.json'); PORT=8765
DEFAULT_XLSX=os.path.join(BASE,'My_Task_Tracker_sample.xlsx')
CLOSED={'closed','completed','cancelled'}; RANK={'urgent':5,'critical':4,'high':3,'medium':2,'low':1}
LOCKED_MSG=('The workbook is locked by another program and the dashboard could not reach it through Excel. '
            'If it is open in Excel, make sure it is open in desktop Excel on this PC (not a browser), then retry; otherwise close it and retry.')

class WorkbookLocked(PermissionError):pass

def read_json(path, default):
    try:
        with open(path,encoding='utf-8') as f:return json.load(f)
    except:return default

def write_json(path,obj):
    with open(path,'w',encoding='utf-8') as f:json.dump(obj,f,indent=2)

def workbook_path():
    cfg=read_json(CONFIG,{})
    p=cfg.get('workbookPath',DEFAULT_XLSX)
    if not os.path.isabs(p):p=os.path.join(BASE,p)
    return p

def task_sheet_name():
    return read_json(CONFIG,{}).get('taskSheet','Task Tracker')

# Tk is not thread-safe and the HTTP handler runs in worker threads, so the picker runs in its own process.
PICKER_SCRIPT=r'''
import tkinter as tk
from tkinter import filedialog
root=tk.Tk(); root.withdraw(); root.attributes('-topmost',True)
p=filedialog.askopenfilename(title='Select Excel Task Tracker',filetypes=[('Excel workbooks','*.xlsx'),('All files','*.*')])
root.destroy()
print(p or '')
'''
SAVE_SCRIPT=r'''
import os,tkinter as tk
from tkinter import filedialog
root=tk.Tk(); root.withdraw(); root.attributes('-topmost',True)
p=filedialog.asksaveasfilename(title='Create new Excel task tracker',defaultextension='.xlsx',initialfile='My_Task_Tracker.xlsx',
    initialdir=os.path.join(os.path.expanduser('~'),'Documents'),filetypes=[('Excel workbook','*.xlsx')])
root.destroy()
print(p or '')
'''
PICKER_LOCK=threading.Lock()

def run_dialog(script):
    if not PICKER_LOCK.acquire(blocking=False):raise RuntimeError('A file dialog is already open.')
    try:return subprocess.run([sys.executable,'-c',script],capture_output=True,text=True,encoding='utf-8')
    finally:PICKER_LOCK.release()

def choose_new_path():
    res=run_dialog(SAVE_SCRIPT)
    if res.returncode!=0:raise RuntimeError('Could not open the save dialog: '+(res.stderr.strip() or 'unknown error'))
    p=res.stdout.strip()
    if not p:return None
    p=os.path.abspath(p)
    if not p.lower().endswith('.xlsx'):p+='.xlsx'
    return p

def choose_workbook():
    res=run_dialog(PICKER_SCRIPT)
    if res.returncode!=0:raise RuntimeError('Could not open file picker: '+(res.stderr.strip() or 'unknown error'))
    p=res.stdout.strip()
    if not p:return None
    p=os.path.abspath(p)
    if not p.lower().endswith(('.xlsx','.xlsm')):raise ValueError('Please select an Excel workbook (.xlsx or .xlsm).')
    return {'path':p}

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
def current_day():return date.today()
def dt(v):
    if isinstance(v,datetime):return v.date()
    if isinstance(v,date):return v
    if not v:return None
    for f in ('%Y-%m-%d','%d-%b-%Y','%m/%d/%Y'):
        try:return datetime.strptime(str(v),f).date()
        except:pass

FIELD_SYNONYMS={  # canonical field -> header names recognised automatically (earlier names win)
 'Task ID':['Task ID','ID','Task No','Ticket','Ticket ID','Key','Item ID','Ref','Reference'],
 'Task / Outcome':['Task / Outcome','Task','Tasks','Task Name','Title','Outcome','Summary','Action Item','Item','Subject','Description'],
 'Category':['Category'],
 'Sub-Category':['Sub-Category','Subcategory'],
 'Owner':['Owner','Assignee','Assigned To','Responsible'],
 'Priority':['Priority'],
 'Source':['Source'],
 'Start Date':['Start Date','Start'],
 'Due Date':['Due Date','Due','Deadline','Target Date','ETA'],
 'Status':['Status','Task Status','Current Status','State'],
 'Progress %':['Progress %','Progress','% Complete','Percent Complete','Completion %'],
 'Next Action':['Next Action','Next Step','Next Steps'],
 'Waiting On / Dependency':['Waiting On / Dependency','Waiting On','Dependency'],
 'Last Updated':['Last Updated','Last Update','Updated On','Updated','Last Modified','Modified'],
 'Closure Evidence / Notes':['Closure Evidence / Notes','Comments/Notes','Notes','Note','Comments','Comment','Remarks'],
}
# Fields the user can map explicitly in the worksheet dialog ('' = none / create when needed).
MAPPABLE={'Task / Outcome':'Task','Status':'Status','Task ID':'Task ID','Start Date':'Start Date','Last Updated':'Last Updated','Closure Evidence / Notes':'Notes / Comments'}
def norm(v):return re.sub(r'[^a-z0-9%]','',str(v or '').lower())
CANON={norm(s):f for f,ss in FIELD_SYNONYMS.items() for s in ss}
MAX_BLANK_RUN=200  # stop scanning after this many consecutive empty rows (guards against bogus sheet dimensions)
def blank(v):return v is None or str(v).strip()==''

def trim_rows(rows):
    # Always stream rows: ws.cell() on a read-only openpyxl sheet re-parses the XML per call and is O(n^2).
    out=[]; run=0
    for row in rows:
        out.append(tuple(row))
        if any(not blank(v) for v in row):run=0
        else:
            run+=1
            if run>=MAX_BLANK_RUN:break
    while out and all(blank(v) for v in out[-1]):out.pop()
    return out

# ---------------------------------------------------------------------------
# Workbook backends.
# Desktop Excel locks an open .xlsx, so neither reading nor saving the file is possible from outside.
# When the workbook is open in Excel on this PC we work on that live copy through COM and ask Excel to save it;
# otherwise we fall back to openpyxl on the file itself.
# ---------------------------------------------------------------------------
class XlsxSheet:
    def __init__(self,ws):self.ws=ws; self.rows=trim_rows(ws.iter_rows(values_only=True))
    def set(self,r,c,v):
        x=self.ws.cell(r,c); x.value=v
        if isinstance(v,datetime) and x.number_format=='General':x.number_format='dd-mmm-yyyy hh:mm'
        elif isinstance(v,date) and not isinstance(v,datetime) and x.number_format=='General':x.number_format='dd-mmm-yyyy'
    def add_column(self,hr,c,name,width):
        ws=self.ws; h=ws.cell(hr,c); h.value=name
        if c>1:h._style=copy(ws.cell(hr,c-1)._style)
        ws.column_dimensions[get_column_letter(c)].width=width
        for tab in ws.tables.values():
            c1,r1,c2,r2=range_boundaries(tab.ref)
            if r1==hr and c2==c-1:
                tab.ref=f'{get_column_letter(c1)}{r1}:{get_column_letter(c)}{r2}'
                if tab.autoFilter is not None:tab.autoFilter.ref=tab.ref
                tab.tableColumns.append(TableColumn(id=max([t.id for t in tab.tableColumns] or [0])+1,name=name))
    def prepare_new_row(self,r,src,last_col,hr):
        ws=self.ws
        if src!=r:
            for c in range(1,last_col+1):
                ws.cell(r,c)._style=copy(ws.cell(src,c)._style); ws.cell(r,c).number_format=ws.cell(src,c).number_format
        for tab in ws.tables.values():
            c1,r1,c2,r2=range_boundaries(tab.ref)
            if r1==hr and r>r2:tab.ref=f'{get_column_letter(c1)}{r1}:{get_column_letter(c2)}{r}'

class XlsxBook:
    def __init__(self,path,write):
        self.path=path; self.wb=load_workbook(path,read_only=not write,data_only=False)
    @property
    def sheetnames(self):return self.wb.sheetnames
    def has_sheet(self,name):return name in self.wb.sheetnames
    def rows(self,name,max_row=None):return trim_rows(self.wb[name].iter_rows(max_row=max_row,values_only=True))
    def sheet(self,name):return XlsxSheet(self.wb[name])
    def save(self):
        tmp=self.path+'.dashboard.tmp.xlsx'
        try:self.wb.save(tmp); os.replace(tmp,self.path)
        finally:
            if os.path.exists(tmp):os.remove(tmp)
    def close(self):self.wb.close()

def com_value(v):
    # Excel dates carry no timezone, but pywin32 shifts naive datetimes from local time to UTC; mark them UTC to store as-is.
    if isinstance(v,datetime):return datetime(v.year,v.month,v.day,v.hour,v.minute,v.second,tzinfo=timezone.utc)
    if isinstance(v,date):return datetime(v.year,v.month,v.day,tzinfo=timezone.utc)
    # Leading apostrophe stores text literally, otherwise Excel would turn e.g. "1:1" into a time or "=x" into a formula.
    if isinstance(v,str) and v:return "'"+v
    return v

def com_rows(ws,max_row=None):
    ur=ws.UsedRange; r0,c0=ur.Row,ur.Column; last_r=r0+ur.Rows.Count-1
    if max_row:last_r=min(last_r,max_row)
    v=ur.Value if (r0,c0)==(1,1) and not max_row else ws.Range(ws.Cells(1,1),ws.Cells(last_r,c0+ur.Columns.Count-1)).Value
    if not isinstance(v,tuple):v=((v,),)
    # pywintypes datetimes are tz-aware; normalise to naive local datetimes like openpyxl returns.
    return trim_rows(tuple(datetime(x.year,x.month,x.day,x.hour,x.minute,x.second) if isinstance(x,datetime) else x for x in row) for row in v)

class ComSheet:
    def __init__(self,ws):self.ws=ws; self.rows=com_rows(ws)
    def set(self,r,c,v):
        x=self.ws.Cells(r,c); x.Value=com_value(v)
        if isinstance(v,date) and x.NumberFormat=='General':x.NumberFormat='dd-mmm-yyyy hh:mm' if isinstance(v,datetime) else 'dd-mmm-yyyy'
    def add_column(self,hr,c,name,width):
        ws=self.ws
        for lo in ws.ListObjects:
            rng=lo.Range; top=rng.Row; left=rng.Column
            if top==hr and left+rng.Columns.Count-1==c-1:
                ws.Cells(hr,c).Value=name
                lo.Resize(ws.Range(ws.Cells(top,left),ws.Cells(top+rng.Rows.Count-1,c)))
                break
        else:
            if c>1:ws.Cells(hr,c-1).Copy(ws.Cells(hr,c))
            ws.Cells(hr,c).Value=name
        if ws.Columns(c).ColumnWidth<width:ws.Columns(c).ColumnWidth=width
    def prepare_new_row(self,r,src,last_col,hr):
        ws=self.ws; in_table=False
        for lo in ws.ListObjects:
            rng=lo.Range; top=rng.Row; bottom=top+rng.Rows.Count-1
            if top!=hr:continue
            if r>bottom:lo.Resize(ws.Range(ws.Cells(top,rng.Column),ws.Cells(r,rng.Column+rng.Columns.Count-1)))
            in_table=True
        if not in_table and src!=r:
            dst=ws.Range(ws.Cells(r,1),ws.Cells(r,last_col))
            ws.Range(ws.Cells(src,1),ws.Cells(src,last_col)).Copy(dst); dst.ClearContents()

class ComBook:
    def __init__(self,wb):self.wb=wb; self._names=None
    @property
    def sheetnames(self):
        if self._names is None:
            ws=self.wb.Worksheets; self._names=[ws.Item(i).Name for i in range(1,ws.Count+1)]
        return self._names
    def has_sheet(self,name):
        # Enumerating Worksheets over COM is slow (seconds); a direct lookup is one round trip.
        try:self.wb.Worksheets(name); return True
        except pythoncom.com_error:return False
    def rows(self,name,max_row=None):return com_rows(self.wb.Worksheets(name),max_row)
    def sheet(self,name):return ComSheet(self.wb.Worksheets(name))
    def save(self):self.wb.Save()
    def close(self):pass

def _same_file(fullname,path):
    p=os.path.normcase(os.path.abspath(path))
    if not re.match(r'https?://',fullname,re.I):return os.path.normcase(os.path.abspath(fullname))==p
    # OneDrive/SharePoint-synced files are reported by Excel as URLs: compare the path below the OneDrive root.
    url=os.path.normcase(unquote(urlparse(fullname).path).replace('/','\\'))
    for env in ('OneDriveCommercial','OneDrive','OneDriveConsumer'):
        root=os.environ.get(env)
        if root:
            root=os.path.normcase(os.path.abspath(root))
            if p.startswith(root+'\\') and url.endswith('\\'+p[len(root)+1:]):return True
    return False

def _matches(full,path):
    if _same_file(full,path):return 2
    if re.match(r'https?://',full,re.I) and unquote(full.rsplit('/',1)[-1]).lower()==os.path.basename(path).lower():return 1
    return 0

def _pick(cands):
    """cands: [(score, workbook)]. Exact path match wins; otherwise a unique same-name OneDrive/SharePoint match."""
    exact=[w for sc,w in cands if sc==2]
    if exact:return exact[0]
    loose=[w for sc,w in cands if sc==1]
    return loose[0] if len(loose)==1 else None

def find_open_workbook(path,deep=False):
    """Find `path` among workbooks open in desktop Excel.
    Fast path: Running Object Table (Excel registers every open workbook there, ~0.1s).
    deep=True also asks the active Excel instance directly (slower, ~2s) - used only when the file is locked."""
    if pythoncom is None:return None
    cands=[]
    try:
        rot=pythoncom.GetRunningObjectTable(); ctx=pythoncom.CreateBindCtx(0)
        for mk in rot:
            try:
                name=mk.GetDisplayName(ctx,None); sc=_matches(name,path)
                if sc:cands.append((sc,win32com.client.Dispatch(rot.GetObject(mk).QueryInterface(pythoncom.IID_IDispatch))))
            except pythoncom.com_error:continue
    except pythoncom.com_error:pass
    wb=_pick(cands)
    if wb is not None or not deep:return wb
    try:app=win32com.client.GetActiveObject('Excel.Application')
    except pythoncom.com_error:return None
    return _pick([(_matches(w.FullName,path),w) for w in app.Workbooks])

COM_BUSY={-2147418111,-2147417846,-2146777998}  # call rejected / server busy / Excel in edit mode
EXCEL_LOCK=threading.Lock()
NOT_OPEN=object()

def _with_live(path,fn,write,deep):
    """Run fn on the copy open in Excel. Returns NOT_OPEN when the workbook is not open in Excel."""
    if pythoncom is None:return NOT_OPEN
    pythoncom.CoInitialize()
    try:
        for attempt in range(20):
            try:
                wb=find_open_workbook(path,deep)
                if wb is None:return NOT_OPEN
                if write and wb.ReadOnly:raise WorkbookLocked('The workbook is open read-only in Excel (probably opened by someone else). Changes cannot be saved.')
                book=ComBook(wb); result=fn(book)
                if write:book.save()
                return result
            except pythoncom.com_error as e:
                if e.hresult not in COM_BUSY:raise RuntimeError('Excel reported an error: '+str(e.excepinfo[2] if e.excepinfo and e.excepinfo[2] else e.strerror))
                if attempt==19:raise RuntimeError('Excel is busy (a cell may be in edit mode or a dialog is open). Press Enter or Esc in Excel, then retry.')
                time.sleep(0.5)
    finally:pythoncom.CoUninitialize()

def use_book(fn,path=None,write=False):
    """Run fn(book) against the workbook, preferring the live copy open in Excel; save afterwards when write=True."""
    path=path or workbook_path()
    if not os.path.exists(path):raise FileNotFoundError('Workbook not found: '+path)
    with EXCEL_LOCK:
        result=_with_live(path,fn,write,deep=False)
        if result is not NOT_OPEN:return result
        try:
            book=XlsxBook(path,write)
            try:
                result=fn(book)
                if write:book.save()
                return result
            finally:book.close()
        except PermissionError:
            # File is locked: it may be open in an Excel instance that did not show up in the fast lookup.
            result=_with_live(path,fn,write,deep=True)
            if result is not NOT_OPEN:return result
            raise WorkbookLocked(LOCKED_MSG)

# ---------------------------------------------------------------------------
# Task logic (backend independent; works on value rows, 1-based row/column numbers)
# ---------------------------------------------------------------------------
def cell(rows,r,c):
    return rows[r-1][c-1] if 0<r<=len(rows) and 0<c<=len(rows[r-1]) else None

def guess_header_row(rows):
    """First row (within 25) with a recognised Status header; otherwise the row with the most text cells."""
    best=(0,1)
    for i,row in enumerate(rows[:25]):
        texts=[norm(v) for v in row if isinstance(v,str) and v.strip()]
        if len(texts)>=2 and any(CANON.get(t)=='Status' for t in texts):return i+1
        if len(texts)>best[0]:best=(len(texts),i+1)
    return best[1]

def header_cells(rows,hr):
    return {c:str(v).strip() for c,v in enumerate(rows[hr-1] if 0<hr<=len(rows) else (),1) if not blank(v)}

def auto_fields(headers):
    by_norm={}
    for c,name in headers.items():by_norm.setdefault(norm(name),c)
    fields={}
    for f,syns in FIELD_SYNONYMS.items():
        for s in syns:
            c=by_norm.get(norm(s))
            if c and c not in fields.values():fields[f]=c; break
    return fields

def resolve_layout(rows,cfg=None):
    """Returns (header_row, {canonical field: column}, {column: header text}) using saved settings + auto-detection."""
    cfg=read_json(CONFIG,{}) if cfg is None else cfg
    hr=int(cfg.get('headerRow') or 0) or guess_header_row(rows)
    headers=header_cells(rows,hr); fields=auto_fields(headers)
    for f,h in (cfg.get('columns') or {}).items():
        if f not in MAPPABLE:continue
        fields.pop(f,None)
        if h:
            c=next((c for c,n in headers.items() if n==h),None)
            if c is None:raise ValueError(f'Column "{h}" (used for {MAPPABLE[f]}) was not found in header row {hr}. Use Column settings to choose it again.')
            for k in [k for k,v in fields.items() if v==c]:fields.pop(k)
            fields[f]=c
    missing=[MAPPABLE[f] for f in ('Task / Outcome','Status') if f not in fields]
    if missing:raise ValueError(f'Could not find the {" and ".join(missing)} column in header row {hr} of the selected worksheet. Use Column settings to choose the header row and columns.')
    return hr,fields,headers

def check_task_sheet(book,name=None):
    name=name or task_sheet_name()
    if not book.has_sheet(name):raise ValueError(f'Task worksheet "{name}" was not found in the workbook. Use Select Excel file to choose it again.')
    return name

def master_lists(book):
    if not book.has_sheet('Master Lists'):return {}
    rows=book.rows('Master Lists')
    hdr=[norm(v) for v in (rows[0] if rows else ())]
    known=any(h in hdr for h in ('category','taskstatus','status','priority','source','subcategory'))
    def col(names,fallback):
        for n in names:
            if n in hdr:return hdr.index(n)
        return fallback if not known else None
    def values(i):return [] if i is None else [r[i] for r in rows[1:] if i<len(r) and not blank(r[i])]
    return {'categories':values(col(['category'],0)),'statuses':values(col(['taskstatus','status'],1)),
            'priorities':values(col(['priority'],2)),'sources':values(col(['source'],3)),'subcategories':values(col(['subcategory'],6))}

def read_lists(book,rows,hr,fields):
    """Dropdown values: the 'Master Lists' sheet when present, otherwise the distinct values already used in the task sheet."""
    master=master_lists(book)
    def distinct(f):
        if f not in fields:return []
        seen={}
        for r in range(hr+1,len(rows)+1):
            v=cell(rows,r,fields[f])
            if not blank(v) and not isinstance(v,(datetime,date)):seen.setdefault(str(v).strip().lower(),str(v).strip())
        return sorted(seen.values(),key=str.lower)
    out={k:master.get(k) or distinct(f) for k,f in (('categories','Category'),('subcategories','Sub-Category'),('priorities','Priority'),('sources','Source'))}
    statuses=list(master.get('statuses') or [])
    for v in distinct('Status'):
        if v.lower() not in {str(s).lower() for s in statuses}:statuses.append(v)
    if not statuses:statuses=['Not Started','In Progress','Waiting','Completed']
    if 'completed' not in {str(s).lower() for s in statuses}:statuses.append('Completed')
    out['statuses']=statuses
    return out

def inspect_sheet(path,sheet=None,header_row=None):
    """Describe a workbook for the worksheet/column selection dialog."""
    cfg=read_json(CONFIG,{}); same=os.path.normcase(os.path.abspath(cfg.get('workbookPath',''))) == os.path.normcase(os.path.abspath(path))
    def run(book):
        names=book.sheetnames; sh=sheet if sheet in names else None
        if not sh and same and cfg.get('taskSheet') in names:sh=cfg['taskSheet']
        if not sh:
            for n in names:
                rows=book.rows(n,25); f=auto_fields(header_cells(rows,guess_header_row(rows)))
                if 'Task / Outcome' in f and 'Status' in f:sh=n; break
        sh=sh or names[0]
        saved=same and sh==cfg.get('taskSheet')
        hr=int(header_row or 0) or (saved and int(cfg.get('headerRow') or 0)) or 0
        rows=book.rows(sh,max(25,hr))
        hr=hr or guess_header_row(rows)
        headers=header_cells(rows,hr); auto=auto_fields(headers)
        suggested={f:headers.get(auto.get(f),'') for f in MAPPABLE}
        if saved and int(cfg.get('headerRow') or hr)==hr:
            for f,h in (cfg.get('columns') or {}).items():
                if f in MAPPABLE and (h=='' or h in headers.values()):suggested[f]=h
        return {'path':path,'sheets':names,'sheet':sh,'headerRow':hr,'headers':list(headers.values()),'suggested':suggested,'labels':MAPPABLE}
    return use_book(run,path=path)

def set_workbook(d):
    p=d.get('workbook'); sh=d.get('taskSheet')
    if not p or not sh:raise ValueError('Workbook and task sheet are required.')
    p=os.path.abspath(p)
    try:hr=int(d.get('headerRow') or 0)
    except ValueError:raise ValueError('Header row must be a number.')
    cols={f:str((d.get('columns') or {}).get(f) or '') for f in MAPPABLE}
    for f in ('Task / Outcome','Status'):
        if not cols[f]:raise ValueError(f'Select the column that holds the {MAPPABLE[f]}.')
    new={'workbookPath':p,'taskSheet':sh,'headerRow':hr,'columns':cols}
    def validate(book):
        if not book.has_sheet(sh):raise ValueError('Selected task sheet was not found.')
        resolve_layout(book.rows(sh),new)
    use_book(validate,path=p)
    old=read_json(CONFIG,{})
    write_json(CONFIG,new)
    if (old.get('workbookPath'),old.get('taskSheet'),(old.get('columns') or {}).get('Task ID'))!=(p,sh,cols['Task ID']):
        save_state(empty_state())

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
            x['Task ID']=f'ROW-{r}' if blank(x.get('Task ID')) else str(x['Task ID']).strip()
            for k,v in list(x.items()):
                if isinstance(v,(date,datetime)):x[k]=v.strftime('%Y-%m-%d')
            x['Progress %']=task_progress(x.get('Progress %'))
            out.append(x)
        info={'mode':'Live in Excel' if isinstance(book,ComBook) else 'Excel file','headerRow':hr,'columns':{f:headers[c] for f,c in fields.items()},'fields':list(fields)}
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
    except ValueError:raise ValueError('Select a valid date.')
    today=current_day(); last=today+timedelta(days=PLAN_DAYS-1)
    if not today<=dd<=last:raise ValueError(f'You can plan from today up to {last:%a %d %b} (one week).')
    s=state()
    if s['date']!=today.isoformat():raise ValueError('The dashboard has changed day. Refresh and try again.')
    ids=list(dict.fromkeys(str(x) for x in ids)); key=dd.isoformat()
    current=s['today'] if dd==today else s['plan'].get(key,[])
    set_start_dates({x:key for x in ids if x not in current})  # Excel first: if it is locked the plan stays unchanged
    for x in ids:unplace(s,x)
    if dd==today:s['today']=ids
    elif ids:s['plan'][key]=ids
    else:s['plan'].pop(key,None)
    save_state(s)

def find_row(rows,header_row,fields,task_id):
    task_id=str(task_id).strip()
    m=re.fullmatch(r'ROW-(\d+)',task_id)
    if m:
        r=int(m.group(1))
        if r>header_row and not blank(cell(rows,r,fields['Task / Outcome'])):return r
    if 'Task ID' in fields:
        for r in range(header_row+1,len(rows)+1):
            v=cell(rows,r,fields['Task ID'])
            if not blank(v) and str(v).strip()==task_id:return r
    raise ValueError('Task not found in Excel: '+task_id)

def ensure_column(sh,hr,fields,headers,field,name,width,created):
    """Return the column for `field`, adding it as a new header in the first fully blank column after the headers."""
    if field in fields:return fields[field]
    if name.lower() in {h.lower() for h in headers.values()}:name='Dashboard '+name
    c=max(list(headers)+[0])+1
    while any(not blank(cell(sh.rows,r,c)) for r in range(1,len(sh.rows)+1)):c+=1
    sh.add_column(hr,c,name,width); fields[field]=c; headers[c]=name; created[field]=name
    return c

def remember_columns(created):
    if not created:return
    cfg=read_json(CONFIG,{}); cfg.setdefault('columns',{}).update(created); write_json(CONFIG,cfg)

def update_task(task_id,status,comment=''):
    status=str(status or '').strip(); comment=' '.join(str(comment or '').split())
    if not status:raise ValueError('Select a status.')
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

def edit_task(task_id, updates):
    """Edit an existing task with given updates (dict of field: value)."""
    created={}
    def run(book):
        created.clear()
        sh=book.sheet(check_task_sheet(book)); hr,fields,headers=resolve_layout(sh.rows); r=find_row(sh.rows,hr,fields,task_id)
        now=datetime.now().replace(microsecond=0)
        
        for field, value in updates.items():
            if field not in fields and field not in MAPPABLE:continue
            if field in fields:
                if field in ('Start Date','Due Date') and value:
                    sh.set(r,fields[field],dt(value) or value)
                else:
                    sh.set(r,fields[field],value)
        
        sh.set(r,ensure_column(sh,hr,fields,headers,'Last Updated','Last Updated',18,created),now)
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
            x['Task ID']=f'ROW-{r}' if blank(x.get('Task ID')) else str(x['Task ID']).strip()
            for k,v in list(x.items()):
                if isinstance(v,(date,datetime)):x[k]=v.strftime('%Y-%m-%d')
            x['Progress %']=task_progress(x.get('Progress %'))
            out.append(x)
        return out
    return use_book(run)

def new_id(rows,hr,col):
    """Next ID following the most common existing pattern, e.g. T-041 -> T-042, 17 -> 18."""
    groups={}
    for r in range(hr+1,len(rows)+1):
        v=cell(rows,r,col)
        if isinstance(v,(int,float)) and not isinstance(v,bool) and float(v).is_integer():groups.setdefault(('',0,True),[]).append(int(v)); continue
        m=re.fullmatch(r'([^=]*?)(\d+)',str(v or '').strip())
        if m:groups.setdefault((m.group(1),len(m.group(2)),False),[]).append(int(m.group(2)))
    if not groups:return 'T-001'
    key=max(groups,key=lambda k:len(groups[k])); n=max(groups[key])+1
    return n if key[2] else key[0]+str(n).zfill(key[1])

FORM_FIELDS=[('category','Category','categories'),('subcategory','Sub-Category','subcategories'),('owner','Owner',None),('priority','Priority','priorities'),('source','Source','sources'),('startDate','Start Date',None),('dueDate','Due Date',None)]
REQUIRED_FIELDS={'Category','Owner','Priority','Source'}

def add_task(d):
    if blank(d.get('task')):raise ValueError('Mandatory fields missing: Task')
    def run(book):
        sh=book.sheet(check_task_sheet(book)); rows=sh.rows; hr,fields,headers=resolve_layout(rows); lists=read_lists(book,rows,hr,fields)
        missing=[f for k,f,_ in FORM_FIELDS if f in REQUIRED_FIELDS and f in fields and blank(d.get(k))]
        if missing:raise ValueError('Mandatory fields missing: '+', '.join(missing))
        for k,f,lk in FORM_FIELDS:
            if lk and f in fields and d.get(k) and lists[lk] and d[k] not in lists[lk]:raise ValueError('Invalid '+f)
        first=hr+1; tc=fields['Task / Outcome']; last_col=max(list(headers)+list(fields.values()))
        r=first
        while r<=len(rows) and not blank(cell(rows,r,tc)):r+=1
        sh.prepare_new_row(r,max(first,r-1),last_col,hr)
        tid=new_id(rows,hr,fields['Task ID']) if 'Task ID' in fields else f'ROW-{r}'
        values={'Task ID':tid,'Status':'Not Started','Progress %':0,'Last Updated':datetime.now().replace(microsecond=0)}
        for k,f,_ in FORM_FIELDS:
            v=d.get(k)
            if k in ('startDate','dueDate'):
                date_val=dt(v) if v else None
                if date_val:values[f]=date_val
            elif v:
                values[f]=str(v).strip() or None
        if 'Dependencies' in fields and d.get('dependencies'):values['Dependencies']=str(d.get('dependencies')).strip() or None
        values['Start Date']=values.get('Start Date') or current_day()  # a new task is placed on today's list
        values['Task / Outcome']=str(d['task']).strip()  # written last so a retried partial write reuses the same row
        for f,v in values.items():
            if f in fields:sh.set(r,fields[f],v)
        return str(tid)
    tid=use_book(run,write=True)
    s=state(); unplace(s,tid); s['today'].append(tid); save_state(s); return tid

# ---------------------------------------------------------------------------
# New workbook template
# ---------------------------------------------------------------------------
NEW_COLUMNS=[  # (header written to Excel, canonical field, column width)
 ('Task Id','Task ID',10),('Task','Task / Outcome',45),('Category','Category',20),('Sub Category','Sub-Category',18),
 ('Owner','Owner',14),('Priority','Priority',11),('Source','Source',12),('Start Date','Start Date',13),('Due Date','Due Date',13),
 ('Status','Status',18),('Progress','Progress %',10),('Next Action','Next Action',35),('Waiting On/Dependency','Waiting On / Dependency',25),
 ('Dependencies','Dependencies',25),('Last Update','Last Updated',17),('Comments/Notes','Closure Evidence / Notes',50)]
MASTER_VALUES=[  # Master Lists sheet columns: (header, values, task column that gets the dropdown)
 ('Category',['Administrative','Delivery','Follow-up','Hiring','Initiatives','Learning','Other','Production Support','Release Management','Security / Compliance','Team Management'],'Category'),
 ('Task Status',['Not Started','Ready','In Progress','Waiting','Blocked','Ready For Validation','Completed','Closed','Cancelled'],'Status'),
 ('Priority',['Urgent','Critical','High','Medium','Low'],'Priority'),
 ('Source',['Email','Teams','Meeting','1:1','Self','Jira Board','Other'],'Source'),
 ('Sub-category',['1:1','Action Item','ADHOC','AI','Automation','Change','CI/CD','Code Quality','Code Review','Compliance','Customer','Cyber','Decision',
   'Defect','Dependency','Deployment','Discussion Point','Documentation','Email','Escalation','Improvements','Incident','JIRA','Modernization','Planning',
   'POC','Presentation','Problem','Production Support','Release','Requirement','Risk','Sprint','Talking Point','Team','Testing','Training','UVM',
   'UX Improvement','Vendor'],'Sub Category')]
NEW_SHEET='Task Tracker'; NEW_ROWS=1000

def create_workbook(path,order):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.worksheet.table import Table, TableStyleInfo
    spec={h:(h,f,w) for h,f,w in NEW_COLUMNS}
    order=[str(x) for x in (order or [])]
    if sorted(order)!=sorted(spec):raise ValueError('The column list is incomplete. Reopen Create new Excel and try again.')
    wb=Workbook(); ws=wb.active; ws.title=NEW_SHEET
    hfont=Font(bold=True,color='FFFFFF'); hfill=PatternFill('solid',fgColor='17365D')
    for c,h in enumerate(order,1):
        x=ws.cell(1,c,h); x.font=hfont; x.fill=hfill; x.alignment=Alignment(vertical='center',wrap_text=True)
        ws.column_dimensions[get_column_letter(c)].width=spec[h][2]
        L=get_column_letter(c); f=spec[h][1]
        fmt={'Start Date':'dd-mmm-yyyy','Due Date':'dd-mmm-yyyy','Last Updated':'dd-mmm-yyyy hh:mm','Progress %':'0%'}.get(f)
        if fmt:
            for r in range(2,NEW_ROWS+2):ws.cell(r,c).number_format=fmt
        if f in ('Task / Outcome','Next Action','Waiting On / Dependency','Closure Evidence / Notes'):
            for r in range(2,NEW_ROWS+2):ws.cell(r,c).alignment=Alignment(wrap_text=True,vertical='top')
    ws.freeze_panes='C2' if order[:2]==['Task Id','Task'] else 'A2'
    last=get_column_letter(len(order))
    tab=Table(displayName='TaskTable',ref=f'A1:{last}2'); tab.tableStyleInfo=TableStyleInfo(name='TableStyleMedium2',showRowStripes=True)
    ws.add_table(tab)
    ml=wb.create_sheet('Master Lists')
    for c,(h,vals,target) in enumerate(MASTER_VALUES,1):
        ml.cell(1,c,h).font=Font(bold=True); ml.column_dimensions[get_column_letter(c)].width=max(14,max(len(v) for v in vals)+2)
        for r,v in enumerate(vals,2):ml.cell(r,c,v)
        tc=order.index(target)+1; L=get_column_letter(c); T=get_column_letter(tc)
        dv=DataValidation(type='list',formula1=f"='Master Lists'!${L}$2:${L}${len(vals)+1}",allow_blank=True)
        dv.add(f'{T}2:{T}{NEW_ROWS+1}'); ws.add_data_validation(dv)
    pc=get_column_letter(order.index('Progress')+1)
    pv=DataValidation(type='decimal',operator='between',formula1='0',formula2='1',allow_blank=True,
                      error='Enter a percentage between 0% and 100%.',errorTitle='Progress'); pv.add(f'{pc}2:{pc}{NEW_ROWS+1}'); ws.add_data_validation(pv)
    for dc in ('Start Date','Due Date'):
        L=get_column_letter(order.index(dc)+1)
        dv=DataValidation(type='date',operator='greaterThan',formula1='1',allow_blank=True,error='Enter a date.',errorTitle=dc); dv.add(f'{L}2:{L}{NEW_ROWS+1}'); ws.add_data_validation(dv)
    tmp=path+'.dashboard.tmp.xlsx'
    try:
        wb.save(tmp); os.replace(tmp,path)
    except PermissionError:raise WorkbookLocked('Could not save the new workbook (the file may be open or the folder read-only). Choose another location.')
    finally:
        if os.path.exists(tmp):os.remove(tmp)
    cols={f:'' for f in MAPPABLE}
    for h,f,_ in NEW_COLUMNS:
        if f in MAPPABLE:cols[f]=h
    write_json(CONFIG,{'workbookPath':path,'taskSheet':NEW_SHEET,'headerRow':1,'columns':cols})
    save_state(empty_state())

def config_info():
    cfg=read_json(CONFIG,{}); p=workbook_path()
    return {'configured':'workbookPath' in cfg,'workbook':p,'name':os.path.basename(p),'folder':os.path.dirname(p),'exists':os.path.exists(p),
            'sheet':task_sheet_name(),'headerRow':cfg.get('headerRow') or None,'columns':cfg.get('columns') or {}}

class H(SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def sendj(self,o,code=200):
        try:
            b=json.dumps(o,default=str).encode(); self.send_response(code); self.send_header('Content-Type','application/json'); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass  # Client disconnected, ignore
    def do_GET(self):
        path=urlparse(self.path).path
        if path=='/api/config':self.sendj(config_info()); return
        if path=='/api/tasks':
            try:
                tasks,lists,info=read_tasks(); s,placed=ensure_today(tasks,state()); warning=''
                if placed:
                    try:set_start_dates(placed)
                    except Exception as e:warning='Unfinished tasks were moved to the next working day, but their Start Date could not be updated in Excel: '+str(e)
                byid={t['Task ID']:t for t in tasks if is_open(t)}
                active=[byid[x] for x in s['today'] if x in byid]
                plan={d:[byid[x] for x in ids if x in byid] for d,ids in sorted(s['plan'].items())}
                taken=set(s['today'])|planned_ids(s)
                avail=sorted([t for t in byid.values() if t['Task ID'] not in taken],key=score,reverse=True)
                self.sendj({'today':active,'available':avail,'plan':plan,'todayDate':current_day().isoformat(),'planDays':PLAN_DAYS,'warning':warning,
                            'lists':lists,'info':info,'config':config_info(),'openCount':len(byid),'allTasks':list(byid.values())})
            except WorkbookLocked as e:self.sendj({'error':str(e)},409)
            except PermissionError:self.sendj({'error':LOCKED_MSG},409)
            except Exception as e:self.sendj({'error':str(e)},500)
            return
        if self.path=='/':self.path='/today_dashboard.html'
        super().do_GET()
    def do_POST(self):
        try:
            n=int(self.headers.get('Content-Length','0')); d=json.loads(self.rfile.read(n) or b'{}'); action=d.get('action')
            if action=='selectWorkbook':
                info=choose_workbook(); self.sendj({'ok':True,'selection':info,'changed':bool(info)}); return
            if action=='inspect':self.sendj(inspect_sheet(os.path.abspath(d['workbook']),d.get('taskSheet'),d.get('headerRow'))); return
            if action=='setWorkbook':set_workbook(d); self.sendj({'ok':True}); return
            if action=='newColumns':self.sendj({'columns':[h for h,_,_ in NEW_COLUMNS]}); return
            if action=='chooseNewPath':p=choose_new_path(); self.sendj({'ok':True,'path':p,'exists':bool(p and os.path.exists(p))}); return
            if action=='createWorkbook':
                if not d.get('path'):raise ValueError('Choose where to save the new workbook.')
                create_workbook(os.path.abspath(d['path']),d.get('columns')); self.sendj({'ok':True}); return
            if action=='new':tid=add_task(d); self.sendj({'ok':True,'taskId':tid}); return
            if action=='completedTasks':
                completed=get_completed_tasks(); self.sendj({'tasks':completed,'count':len(completed)}); return
            if action=='planDay':plan_day(d.get('date'),d.get('taskIds') or []); self.sendj({'ok':True}); return
            if action=='reorder':
                s=state(); ids=[x for x in (str(v) for v in d.get('taskIds') or []) if x in s['today']]
                s['today']=list(dict.fromkeys(ids))+[x for x in s['today'] if x not in ids]; save_state(s); self.sendj({'ok':True}); return
            if action=='editTask':
                tid=str(d['taskId']); updates=d.get('updates',{})
                edit_task(tid,updates); self.sendj({'ok':True}); return
            tid=str(d['taskId'])
            if action in ('complete','status','progress'):
                status={'complete':'Completed','progress':'In Progress'}.get(action) or d.get('status')
                update_task(tid,status,d.get('comment',''))
            elif action=='tomorrow':
                nwd=next_working_day(current_day()).isoformat(); set_start_dates({tid:nwd})
            elif action=='add':set_start_dates({tid:current_day().isoformat()})
            s=state()
            if action in ('complete','status','progress'):
                if str(status).lower() in CLOSED:unplace(s,tid)
            elif action=='remove':
                if tid in s['today']:s['today'].remove(tid)
            elif action=='tomorrow':unplace(s,tid); s['plan'].setdefault(nwd,[]).append(tid)
            elif action=='add':unplace(s,tid); s['today'].append(tid)
            else:raise ValueError('Unknown action')
            save_state(s); self.sendj({'ok':True})
        except WorkbookLocked as e:self.sendj({'error':str(e)},409)
        except PermissionError:self.sendj({'error':LOCKED_MSG},409)
        except Exception as e:self.sendj({'error':str(e)},500)

def main():
    import socket
    os.chdir(BASE); url=f'http://127.0.0.1:{PORT}'
    with socket.socket() as s:
        s.settimeout(1); running=s.connect_ex(('127.0.0.1',PORT))==0
    if running:
        # Already running (e.g. the shortcut was clicked twice): just bring up the dashboard.
        webbrowser.open(url); return
    ThreadingHTTPServer.allow_reuse_address=True  # Allow socket reuse to prevent TIME_WAIT errors when server restarts
    srv=ThreadingHTTPServer(('127.0.0.1',PORT),H)
    if sys.stdout:
        print('Today Work Dashboard - (c) 2026 Sushant Singh Pawar - Licensed under Apache 2.0',flush=True)
        print(f'Running at {url}  (press Ctrl+C to stop)',flush=True)
    threading.Timer(1,lambda:webbrowser.open(url)).start()
    try:srv.serve_forever()
    except KeyboardInterrupt:pass
    finally:srv.server_close()
if __name__=='__main__':main()
