# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Application paths, the settings file (dashboard_config.json) and app-wide constants."""
import json, os, sys

def runtime_paths(source_dir=None,bundled_dir=None,frozen=None,environ=None):
    """Keep bundled read-only resources separate from writable per-user application data."""
    source_dir=os.path.abspath(source_dir or os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    environ=os.environ if environ is None else environ
    frozen=bool(getattr(sys,'frozen',False)) if frozen is None else frozen
    bundled_dir=os.path.abspath(bundled_dir or getattr(sys,'_MEIPASS',source_dir))
    resource_dir=bundled_dir if frozen else source_dir
    default_data=os.path.join(environ.get('LOCALAPPDATA') or os.path.expanduser('~'),'ACMS') if frozen else source_dir
    if frozen and sys.platform == 'darwin':
        default_data=os.path.join(os.path.expanduser('~'),'Library','Application Support','ACMS')
    data_dir=os.path.abspath(environ.get('TODAY_DASHBOARD_DATA_DIR') or default_data)
    return {'app_dir':source_dir,'resource_dir':resource_dir,'base':data_dir if frozen else source_dir,
            'static_dir':os.path.join(resource_dir,'static'),'data_dir':data_dir}

APP_DIR=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # source folder that holds today_dashboard.py
_PATHS=runtime_paths(APP_DIR)
BASE=_PATHS['base']
RESOURCE_DIR=_PATHS['resource_dir']
STATIC_DIR=_PATHS['static_dir']  # the only folder the web server exposes
with open(os.path.join(RESOURCE_DIR,'app_version.txt'),encoding='ascii') as _version_file:
    VERSION=_version_file.read().strip()
ENV=os.environ.get
DATA_DIR=_PATHS['data_dir']  # settings, state, and caches are writable per-user data
CONFIG=os.path.join(DATA_DIR,'dashboard_config.json'); STATE=os.path.join(DATA_DIR,'today_state.json')
PORT=int(ENV('TODAY_DASHBOARD_PORT') or 8765)
DEFAULT_XLSX=os.path.join(BASE,'My_Task_Tracker_sample.xlsx')
CLOSED={'closed','completed','cancelled'}; RANK={'urgent':5,'critical':4,'high':3,'medium':2,'low':1}

# Switches used by the automated E2E tests (tests/e2e); all are off unless the environment variable is set.
NO_BROWSER=ENV('TODAY_DASHBOARD_NO_BROWSER')=='1'   # do not open a browser tab on start
NO_EXCEL=ENV('TODAY_DASHBOARD_NO_EXCEL')=='1'       # never use desktop Excel (COM), only the .xlsx file
FIXED_TODAY=ENV('TODAY_DASHBOARD_TODAY') or ''       # YYYY-MM-DD used as "today"
PICK_FILE=ENV('TODAY_DASHBOARD_PICK_FILE')           # answer for the "Select Excel file" dialog ('' = cancel)
SAVE_PATH=ENV('TODAY_DASHBOARD_SAVE_PATH')           # answer for the "Create new Excel" save dialog ('' = cancel)
PICK_DOC=ENV('TODAY_DASHBOARD_PICK_DOC')             # answer for the ACMS "Browse..." document dialog ('' = cancel)

def read_json(path, default):
    try:
        with open(path,encoding='utf-8') as f:return json.load(f)
    except:return default

def write_json(path,obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)),exist_ok=True)
    with open(path,'w',encoding='utf-8') as f:json.dump(obj,f,indent=2)

def workbook_path():
    cfg=read_json(CONFIG,{})
    p=cfg.get('workbookPath') or ''
    if not p:return ''
    if not os.path.isabs(p):p=os.path.join(BASE,p)
    return p

def task_sheet_name():
    return read_json(CONFIG,{}).get('taskSheet','Task Tracker')

def config_info():
    cfg=read_json(CONFIG,{}); p=workbook_path()
    return {'version':VERSION,'configured':bool(cfg.get('workbookPath')),'workbook':p,'name':os.path.basename(p),'folder':os.path.dirname(p),'exists':os.path.isfile(p),
            'sheet':task_sheet_name(),'headerRow':cfg.get('headerRow') or None,'columns':cfg.get('columns') or {}}
