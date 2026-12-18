# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""'Create new Excel': builds a fresh task-tracker workbook (task table + Master Lists with dropdowns)."""
import os
from openpyxl.utils import get_column_letter
from .config import CONFIG, write_json
from .excel import WorkbookLocked
from .layout import MAPPABLE
from .state import save_state, empty_state
from .i18n import tr

NEW_COLUMNS=[  # (header written to Excel, canonical field, column width)
 ('Task Id','Task ID',10),('Task','Task / Outcome',45),('Category','Category',20),('Sub Category','Sub-Category',18),
 ('Owner','Owner',14),('Priority','Priority',11),('Source','Source',12),('Start Date','Start Date',13),('Due Date','Due Date',13),
 ('Status','Status',18),('Progress','Progress %',10),('Next Action','Next Action',35),('Waiting On/Dependency','Waiting On / Dependency',25),
 ('Dependencies','Dependencies',25),('Client ID','Client ID',11),('Case ID','Case ID',11),('Last Update','Last Updated',17),('Comments/Notes','Closure Evidence / Notes',50)]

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
    if sorted(order)!=sorted(spec):raise ValueError(tr('server.workbook.columnsIncomplete'))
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
    except PermissionError:raise WorkbookLocked(tr('server.workbook.saveNewFailed'))
    finally:
        if os.path.exists(tmp):os.remove(tmp)
    cols={f:'' for f in MAPPABLE}
    for h,f,_ in NEW_COLUMNS:
        if f in MAPPABLE:cols[f]=h
    write_json(CONFIG,{'workbookPath':path,'taskSheet':NEW_SHEET,'headerRow':1,'columns':cols})
    save_state(empty_state())
