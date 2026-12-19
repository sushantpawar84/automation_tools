# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Native open/save file dialogs (run in a separate process because Tk is not thread-safe).

Uses native AppleScript dialogs on macOS, Windows dialogs in frozen Windows builds, and Tk otherwise."""
import importlib.util, os, subprocess, sys, threading
from .i18n import tr

def use_tk():
    if sys.platform == 'darwin':return False
    return os.name != 'nt' or (not getattr(sys,'frozen',False) and importlib.util.find_spec('tkinter') is not None)

USE_TK = use_tk()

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
p=filedialog.asksaveasfilename(title='Create ACMS workbook',defaultextension='.xlsx',initialfile='ACMS.xlsx',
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
WINDOWS_SAVE=WINDOWS_DIALOG%('SaveFileDialog',"$d.Title='Create ACMS workbook'\n$d.DefaultExt='xlsx'\n"
    "$d.FileName='ACMS.xlsx'\n$d.InitialDirectory=[Environment]::GetFolderPath('MyDocuments')\n"
    "$d.Filter='Excel workbook (*.xlsx)|*.xlsx'")

from types import SimpleNamespace
from . import config

PICKER_LOCK=threading.Lock()

MAC_DIALOG = r'''
on run argv
    try
        activate
        if item 1 of argv is "save" then
            set chosen to choose file name with prompt "Create ACMS workbook" default name "ACMS.xlsx"
        else if item 1 of argv is "document" then
            if (count of argv) > 1 and item 2 of argv is not "" then
                set chosen to choose file with prompt "Select document" default location (POSIX file (item 2 of argv))
            else
                set chosen to choose file with prompt "Select document"
            end if
        else
            set chosen to choose file with prompt "Select Excel workbook" of type {"xlsx", "xlsm"}
        end if
        return POSIX path of chosen
    on error messageText number errorNumber
        if errorNumber is -128 then return ""
        error messageText number errorNumber
    end try
end run
'''

def dialog_command(save):
    if sys.platform == 'darwin':return ['/usr/bin/osascript','-e',MAC_DIALOG,'save' if save else 'open']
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

DOC_PICKER_SCRIPT=r'''
import os,tkinter as tk
from tkinter import filedialog
root=tk.Tk(); root.withdraw(); root.attributes('-topmost',True)
p=filedialog.askopenfilename(title='Select document',initialdir=os.environ.get('ACMS_PICKER_INITIAL_DIR') or None,
    filetypes=[('Documents','*.pdf *.docx *.doc *.png *.jpg *.jpeg *.tif *.tiff *.bmp *.txt'),('All files','*.*')])
root.destroy()
print(p or '')
'''
WINDOWS_DOC=WINDOWS_DIALOG%('OpenFileDialog',"$d.Title='Select document'\n"
    "$d.InitialDirectory=$env:ACMS_PICKER_INITIAL_DIR\n$d.CheckFileExists=$true\n"
    "$d.Filter='Documents (*.pdf;*.docx;*.doc;*.png;*.jpg;*.jpeg;*.tif;*.tiff;*.bmp;*.txt)|*.pdf;*.docx;*.doc;*.png;*.jpg;*.jpeg;*.tif;*.tiff;*.bmp;*.txt|All files (*.*)|*.*'")

def document_directory(initial_path):
    """Open in the requested folder, or the nearest existing parent of a moved file."""
    p=os.path.abspath(os.path.expanduser(str(initial_path).strip().strip('"'))) if initial_path else ''
    while p and not os.path.isdir(p):
        parent=os.path.dirname(p)
        if parent==p:return ''
        p=parent
    return p

def choose_document(initial_path=''):
    """Path of a document to link (ACMS Documents); None when cancelled."""
    if config.PICK_DOC is not None:return os.path.abspath(config.PICK_DOC) if config.PICK_DOC else None
    if not PICKER_LOCK.acquire(blocking=False):raise RuntimeError(tr('server.dialog.alreadyOpen'))
    try:
        directory=document_directory(initial_path)
        if sys.platform == 'darwin':
            cmd=['/usr/bin/osascript','-e',MAC_DIALOG,'document',directory]
        else:
            cmd=[sys.executable,'-c',DOC_PICKER_SCRIPT] if USE_TK else ['powershell','-NoProfile','-STA','-ExecutionPolicy','Bypass','-Command',WINDOWS_DOC]
        env=dict(os.environ,ACMS_PICKER_INITIAL_DIR=directory)
        res=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',env=env)
    finally:PICKER_LOCK.release()
    if res.returncode!=0:raise RuntimeError(tr('server.dialog.openFailed',detail=res.stderr.strip() or tr('server.dialog.unknownError')))
    p=res.stdout.strip()
    return os.path.abspath(p) if p else None
