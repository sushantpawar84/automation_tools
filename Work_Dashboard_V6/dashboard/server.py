# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Local web server: serves the dashboard page from static/ and the JSON API used by it."""
import json, os, sys, threading, webbrowser
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse
from .config import BASE, PORT, STATIC_DIR, CLOSED, NO_BROWSER, config_info
from .state import state, save_state, unplace, planned_ids, next_working_day, current_day, PLAN_DAYS
from .excel import WorkbookLocked
from .i18n import tr, set_language
from .file_dialogs import choose_workbook, choose_new_path
from .workbook_setup import inspect_sheet, set_workbook
from .workbook_template import NEW_COLUMNS, create_workbook
from .tasks import read_tasks, ensure_today, set_start_dates, plan_day, update_task, get_completed_tasks, is_open, score
from .task_editor import add_task, edit_task

class DashboardHandler(SimpleHTTPRequestHandler):
    """Static files come only from static/ (settings, state, code and workbooks are never exposed); /api/* is JSON."""
    def log_message(self,*a):pass
    def list_directory(self,path):
        self.send_error(404,'Not found'); return None
    def end_headers(self):
        if not self.path.startswith('/api/'):self.send_header('Cache-Control','no-cache')  # always pick up an updated dashboard page
        super().end_headers()
    def sendj(self,o,code=200):
        try:
            b=json.dumps(o,default=str).encode(); self.send_response(code); self.send_header('Content-Type','application/json'); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass  # Client disconnected, ignore
    def senderr(self,e,action=None):
        msg,code,ecode=error_reply(e,action); self.sendj({'error':msg,'errorCode':ecode},code)
    def do_GET(self):
        set_language(self.headers.get('X-Dashboard-Lang'))
        path=urlparse(self.path).path
        if path=='/api/config':self.sendj(config_info()); return
        if path=='/api/tasks':
            try:
                tasks,lists,info=read_tasks(); s,placed=ensure_today(tasks,state()); warning=''
                if placed:
                    try:set_start_dates(placed)
                    except Exception as e:warning=tr('server.startDatesWarning',detail=str(e))
                byid={t['Task ID']:t for t in tasks if is_open(t)}
                active=[byid[x] for x in s['today'] if x in byid]
                plan={d:[byid[x] for x in ids if x in byid] for d,ids in sorted(s['plan'].items())}
                taken=set(s['today'])|planned_ids(s)
                avail=sorted([t for t in byid.values() if t['Task ID'] not in taken],key=score,reverse=True)
                self.sendj({'today':active,'available':avail,'plan':plan,'todayDate':current_day().isoformat(),'planDays':PLAN_DAYS,'warning':warning,
                            'lists':lists,'info':info,'config':config_info(),'openCount':len(byid),'allTasks':list(byid.values()),'tasks':tasks})
            except Exception as e:self.senderr(e)
            return
        if path=='/today_dashboard.html':  # old address (bookmarks, earlier shortcuts)
            self.send_response(301); self.send_header('Location','/'); self.send_header('Content-Length','0'); self.end_headers(); return
        if path=='/':self.path='/index.html'
        super().do_GET()
    def do_POST(self):
        set_language(self.headers.get('X-Dashboard-Lang'))
        try:
            n=int(self.headers.get('Content-Length','0')); d=json.loads(self.rfile.read(n) or b'{}'); action=d.get('action')
            if action=='selectWorkbook':
                info=choose_workbook(); self.sendj({'ok':True,'selection':info,'changed':bool(info)}); return
            if action=='inspect':self.sendj(inspect_sheet(os.path.abspath(d['workbook']),d.get('taskSheet'),d.get('headerRow'))); return
            if action=='setWorkbook':set_workbook(d); self.sendj({'ok':True}); return
            if action=='newColumns':self.sendj({'columns':[h for h,_,_ in NEW_COLUMNS]}); return
            if action=='chooseNewPath':p=choose_new_path(); self.sendj({'ok':True,'path':p,'exists':bool(p and os.path.exists(p))}); return
            if action=='createWorkbook':
                if not d.get('path'):raise ValueError(tr('server.workbook.choosePath'))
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
            else:raise ValueError(tr('server.unknownAction'))
            save_state(s); self.sendj({'ok':True})
        except Exception as e:
            self.senderr(e,locals().get('action'))

WRITE_ACTIONS={'new','editTask','complete','status','progress','tomorrow','add','planDay','setWorkbook'}

def error_reply(e,action=None):
    """Turn an exception into (message the user can act on, HTTP status, machine-readable code)."""
    ecode=getattr(e,'code',None) if isinstance(getattr(e,'code',None),str) else None
    if isinstance(e,WorkbookLocked):msg,code=str(e),409
    elif isinstance(e,PermissionError):msg,code=tr('server.workbook.locked'),409
    elif isinstance(e,FileNotFoundError):msg,code=str(e),404
    elif isinstance(e,ValueError):msg,code=str(e),400
    elif isinstance(e,RuntimeError):msg,code=str(e),500
    elif isinstance(e,(KeyError,TypeError,json.JSONDecodeError)):msg,code=tr('server.requestInvalid'),400
    else:
        import traceback; traceback.print_exc()
        msg,code=tr('server.unexpected',type=type(e).__name__,detail=e),500
    if action in WRITE_ACTIONS:
        if getattr(e,'partial',False):msg+=' '+tr('server.partial')
        elif isinstance(e,ValueError) or getattr(e,'rolled_back',False):msg+=' '+tr('server.nothingSaved')
    return msg,code,ecode

def main():
    import socket
    os.chdir(BASE); url=f'http://127.0.0.1:{PORT}'
    with socket.socket() as s:
        s.settimeout(1); running=s.connect_ex(('127.0.0.1',PORT))==0
    if running:
        # Already running (e.g. the shortcut was clicked twice): just bring up the dashboard.
        webbrowser.open(url); return
    ThreadingHTTPServer.allow_reuse_address=True  # Allow socket reuse to prevent TIME_WAIT errors when server restarts
    srv=ThreadingHTTPServer(('127.0.0.1',PORT),partial(DashboardHandler,directory=STATIC_DIR))
    if sys.stdout:
        print('Today Work Dashboard - (c) 2026 Sushant Singh Pawar - Licensed under Apache 2.0',flush=True)
        print(f'Running at {url}  (press Ctrl+C to stop)',flush=True)
    if NO_BROWSER:return run(srv)
    threading.Timer(1,lambda:webbrowser.open(url)).start()
    run(srv)

def run(srv):
    try:srv.serve_forever()
    except KeyboardInterrupt:pass
    finally:srv.server_close()
