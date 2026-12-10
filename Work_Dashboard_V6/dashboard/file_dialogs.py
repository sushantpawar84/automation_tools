# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Native open/save file dialogs (run in a separate process because Tk is not thread-safe).

Uses Tk when it is installed; on Windows without Tk (e.g. the no-admin embeddable Python) it uses the Windows dialogs."""
import importlib.util, os, subprocess, sys, threading
from .i18n import tr

USE_TK = os.name != 'nt' or importlib.util.find_spec('tkinter') is not None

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

WINDOWS_DIALOG=r'''
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$owner=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}
$d=New-Object System.Windows.Forms.%s
%s
if($d.ShowDialog($owner) -eq 'OK'){[Console]::Out.Write($d.FileName)}
'''
WINDOWS_OPEN=WINDOWS_DIALOG%('OpenFileDialog',"$d.Title='Select Excel Task Tracker'\n"
    "$d.Filter='Excel workbooks (*.xlsx;*.xlsm)|*.xlsx;*.xlsm|All files (*.*)|*.*'")
WINDOWS_SAVE=WINDOWS_DIALOG%('SaveFileDialog',"$d.Title='Create new Excel task tracker'\n$d.DefaultExt='xlsx'\n"
    "$d.FileName='My_Task_Tracker.xlsx'\n$d.InitialDirectory=[Environment]::GetFolderPath('MyDocuments')\n"
    "$d.Filter='Excel workbook (*.xlsx)|*.xlsx'")

from types import SimpleNamespace
from . import config

PICKER_LOCK=threading.Lock()

def dialog_command(save):
    if USE_TK:return [sys.executable,'-c',SAVE_SCRIPT if save else PICKER_SCRIPT]
    return ['powershell','-NoProfile','-STA','-ExecutionPolicy','Bypass','-Command',WINDOWS_SAVE if save else WINDOWS_OPEN]

def run_dialog(save,scripted=None):
    if scripted is not None:return SimpleNamespace(returncode=0,stdout=scripted,stderr='')  # E2E tests: no real dialog
    if not PICKER_LOCK.acquire(blocking=False):raise RuntimeError(tr('server.dialog.alreadyOpen'))
    try:return subprocess.run(dialog_command(save),capture_output=True,text=True,encoding='utf-8')
    finally:PICKER_LOCK.release()

def choose_new_path():
    res=run_dialog(True,config.SAVE_PATH)
    if res.returncode!=0:raise RuntimeError(tr('server.dialog.saveFailed',detail=res.stderr.strip() or tr('server.dialog.unknownError')))
    p=res.stdout.strip()
    if not p:return None
    p=os.path.abspath(p)
    if not p.lower().endswith('.xlsx'):p+='.xlsx'
    return p

def choose_workbook():
    res=run_dialog(False,config.PICK_FILE)
    if res.returncode!=0:raise RuntimeError(tr('server.dialog.openFailed',detail=res.stderr.strip() or tr('server.dialog.unknownError')))
    p=res.stdout.strip()
    if not p:return None
    p=os.path.abspath(p)
    if not p.lower().endswith(('.xlsx','.xlsm')):raise ValueError(tr('server.dialog.notExcel'))
    return {'path':p}
