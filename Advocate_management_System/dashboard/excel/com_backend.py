# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Live workbook access through Excel (COM / pywin32), used when the workbook is open in desktop Excel.
Desktop Excel locks an open .xlsx, so neither reading nor saving the file is possible from outside: we work on the
live copy and ask Excel to save it. Every change is recorded so a failed operation can be rolled back."""
import os, re, time
from datetime import datetime, date, timezone
from urllib.parse import urlparse, unquote
try:
    import pythoncom, win32com.client
except ImportError:  # pywin32 missing: the app still works when the workbook is closed in Excel
    pythoncom=None
from ..utils import trim_rows
from ..i18n import tr
from .errors import WorkbookLocked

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

def com_put(obj,name,value):
    # pywin32's attribute assignment hides Excel's real error behind "Property '<unknown>.X' can not be set"
    # (and so skips the busy-retry logic); invoking the property put directly surfaces the actual com_error.
    o=obj._oleobj_; o.Invoke(o.GetIDsOfNames(name),0,pythoncom.DISPATCH_PROPERTYPUT,0,value)

def com_snapshot(x):
    return ('f',x.Formula) if x.HasFormula else ('v',x.Value2)

def com_restore(x,snap):
    kind,v=snap
    if kind=='f':com_put(x,'Formula',v)
    elif v is None or v=='':x.ClearContents()
    else:com_put(x,'Value2',"'"+v if isinstance(v,str) else v)

class ComSheet:
    """Live worksheet in Excel. Every change is recorded so a failed operation can be rolled back (see ComBook.rollback)."""
    def __init__(self,ws):self.ws=ws; self.rows=com_rows(ws); self.undo=[]
    def set(self,r,c,v):
        x=self.ws.Cells(r,c); snap=com_snapshot(x); fmt=x.NumberFormat
        def undo():
            com_restore(x,snap)
            if fmt is not None and x.NumberFormat!=fmt:com_put(x,'NumberFormat',fmt)
        self.undo.append(undo)
        com_put(x,'Value',com_value(v))
        if isinstance(v,date) and fmt=='General':
            try:com_put(x,'NumberFormat','dd-mmm-yyyy hh:mm' if isinstance(v,datetime) else 'dd-mmm-yyyy')
            except pythoncom.com_error as e:
                if e.hresult in COM_BUSY:raise  # otherwise formatting is cosmetic; the date value itself is stored
    def add_column(self,hr,c,name,width):
        ws=self.ws; old_width=ws.Columns(c).ColumnWidth; table=None
        for lo in ws.ListObjects:
            rng=lo.Range; top=rng.Row; left=rng.Column
            if top==hr and left+rng.Columns.Count-1==c-1:
                table=(lo,rng.Address)
                com_put(ws.Cells(hr,c),'Value',com_value(name))
                lo.Resize(ws.Range(ws.Cells(top,left),ws.Cells(top+rng.Rows.Count-1,c)))
                break
        else:
            if c>1:ws.Cells(hr,c-1).Copy(ws.Cells(hr,c))
            com_put(ws.Cells(hr,c),'Value',com_value(name))
        def undo():
            if table:table[0].Resize(ws.Range(table[1]))
            ws.Cells(hr,c).Clear()
            if ws.Columns(c).ColumnWidth!=old_width:com_put(ws.Columns(c),'ColumnWidth',old_width)
        self.undo.append(undo)
        if ws.Columns(c).ColumnWidth<width:com_put(ws.Columns(c),'ColumnWidth',width)
    def prepare_new_row(self,r,src,last_col,hr):
        ws=self.ws; in_table=False
        for lo in ws.ListObjects:
            rng=lo.Range; top=rng.Row; bottom=top+rng.Rows.Count-1
            if top!=hr:continue
            if r>bottom:
                addr=rng.Address
                lo.Resize(ws.Range(ws.Cells(top,rng.Column),ws.Cells(r,rng.Column+rng.Columns.Count-1)))
                self.undo.append(lambda lo=lo,addr=addr:lo.Resize(ws.Range(addr)))
            in_table=True
        if not in_table and src!=r:
            cells=[ws.Cells(r,c) for c in range(1,last_col+1)]; snaps=[com_snapshot(x) for x in cells]
            def undo():
                for x,s in zip(cells,snaps):com_restore(x,s)
            self.undo.append(undo)
            dst=ws.Range(ws.Cells(r,1),ws.Cells(r,last_col))
            ws.Range(ws.Cells(src,1),ws.Cells(src,last_col)).Copy(dst); dst.ClearContents()

class ComBook:
    def __init__(self,wb):self.wb=wb; self._names=None; self._sheets=[]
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
    def sheet(self,name):s=ComSheet(self.wb.Worksheets(name)); self._sheets.append(s); return s
    def add_sheet(self,name,headers,widths=None):
        """New worksheet after the last one with a header row; rolled back by deleting it."""
        wss=self.wb.Worksheets; ws=wss.Add(pythoncom.Missing,wss.Item(wss.Count))
        holder=ComSheet(ws); self._sheets.append(holder)
        def undo():
            app=self.wb.Application; alerts=app.DisplayAlerts; com_put(app,'DisplayAlerts',False)
            try:ws.Delete()
            finally:com_put(app,'DisplayAlerts',alerts)
        holder.undo.append(undo)
        com_put(ws,'Name',name); self._names=None
        for c,h in enumerate(headers,1):
            com_put(ws.Cells(1,c),'Value',com_value(h))
            com_put(ws.Columns(c),'ColumnWidth',(widths or {}).get(h,16))
        hdr=ws.Range(ws.Cells(1,1),ws.Cells(1,len(headers)))
        com_put(hdr.Font,'Bold',True); com_put(hdr.Font,'Color',0xFFFFFF); com_put(hdr.Interior,'Color',0x5D3617)
        holder.rows=com_rows(ws)
        return holder
    def save(self):self.wb.Save()
    def close(self):pass
    def rollback(self):
        """Undo every recorded change, newest first. Returns the number of steps that could not be undone."""
        failed=0
        for s in reversed(self._sheets):
            for step in reversed(s.undo):
                for attempt in range(20):
                    try:step(); break
                    except (pythoncom.com_error,AttributeError) as e:
                        busy=e.hresult in COM_BUSY if isinstance(e,pythoncom.com_error) else '<unknown>' in str(e) or 'can not be set' in str(e)
                        if busy and attempt<19:time.sleep(0.5); continue
                        failed+=1; break
                    except Exception:failed+=1; break
            s.undo.clear()
        return failed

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

NOT_OPEN=object()

def _with_live(path,fn,write,deep):
    """Run fn on the copy open in Excel. Returns NOT_OPEN when the workbook is not open in Excel.
    When writing, a failure rolls back every change fn already made, so Excel is left exactly as it was."""
    if pythoncom is None:return NOT_OPEN
    pythoncom.CoInitialize()
    try:
        for attempt in range(20):
            book=None
            try:
                wb=find_open_workbook(path,deep)
                if wb is None:return NOT_OPEN
                if write and wb.ReadOnly:raise WorkbookLocked(tr('server.workbook.readOnly'))
                book=ComBook(wb)
                try:
                    result=fn(book)
                    if write:book.save()
                    return result
                except BaseException as e:
                    if write and book.rollback():e.partial=True
                    raise
            except pythoncom.com_error as e:
                if getattr(e,'partial',False):
                    err=RuntimeError(excel_error(e)); err.partial=True; raise err
                if e.hresult not in COM_BUSY:raise RuntimeError(excel_error(e))
                if attempt==19:raise RuntimeError(tr('server.excel.busy'))
                time.sleep(0.5)
            except AttributeError as e:
                # pywin32 reports a call Excel rejected because it was busy as "<unknown>.X" / "Property ... can not be set".
                if '<unknown>' not in str(e) and 'can not be set' not in str(e):raise
                if getattr(e,'partial',False):
                    err=RuntimeError(tr('server.excel.notAccepted')); err.partial=True; raise err
                if attempt==19:raise RuntimeError(tr('server.excel.busy'))
                time.sleep(0.5)
    finally:pythoncom.CoUninitialize()

def excel_error(e):
    msg=e.excepinfo[2] if e.excepinfo and e.excepinfo[2] else e.strerror
    return tr('server.excel.rejected',detail=msg,code=f'0x{e.hresult & 0xFFFFFFFF:08X}')
