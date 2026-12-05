# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Application paths, the settings file (dashboard_config.json) and app-wide constants."""
import json, os

APP_DIR=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # folder that holds today_dashboard.py
BASE=APP_DIR
STATIC_DIR=os.path.join(APP_DIR,'static')  # the only folder the web server exposes
ENV=os.environ.get
DATA_DIR=ENV('TODAY_DASHBOARD_DATA_DIR') or APP_DIR  # where settings and the Today list are stored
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

def config_info():
    cfg=read_json(CONFIG,{}); p=workbook_path()
    return {'configured':'workbookPath' in cfg,'workbook':p,'name':os.path.basename(p),'folder':os.path.dirname(p),'exists':os.path.exists(p),
            'sheet':task_sheet_name(),'headerRow':cfg.get('headerRow') or None,'columns':cfg.get('columns') or {}}
