# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Records the narrated tutorial video: docs/tutorial/ORQESTRA_Tutorial.mp4 (+ .srt subtitles + chapter list).

    python scripts/make_tutorial.py            # needs: playwright, imageio-ffmpeg (requirements-dev.txt), Google Chrome
    python scripts/make_tutorial.py --no-voice # captions only (no Windows text-to-speech)
    python scripts/make_tutorial.py --screens DIR  # no video: caption-free PNG of every highlight (+ screens.json), for slides

It starts its own dashboard on a demo workbook (your tracker, settings and desktop Excel are never touched), drives
every feature in Chrome with on-screen captions, and narrates each step with the Windows built-in voice.
Re-run it after changing the app to refresh the video.
"""
import json, os, shutil, socket, subprocess, sys, tempfile, time, urllib.request, wave
from datetime import date
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
OUT = APP / 'docs' / 'tutorial'
VIDEO = OUT / 'ORQESTRA_Tutorial.mp4'
W, H = 1280, 720
TODAY = date(2026, 12, 9)  # a Wednesday; the demo data is laid out around it
SCREENS = Path(sys.argv[sys.argv.index('--screens') + 1]).resolve() if '--screens' in sys.argv else None
VOICE = '--no-voice' not in sys.argv and not SCREENS

WORK = Path(tempfile.mkdtemp(prefix='dashboard_tutorial_'))
DATA = WORK / 'data'; DATA.mkdir()
WORKBOOK = WORK / 'Team_Task_Tracker.xlsx'
with socket.socket() as s:
    s.bind(('127.0.0.1', 0)); PORT = s.getsockname()[1]
os.environ.update({'TODAY_DASHBOARD_DATA_DIR': str(DATA), 'TODAY_DASHBOARD_PORT': str(PORT), 'TODAY_DASHBOARD_NO_BROWSER': '1',
                   'TODAY_DASHBOARD_NO_EXCEL': '1', 'TODAY_DASHBOARD_TODAY': TODAY.isoformat(),
                   'TODAY_DASHBOARD_PICK_FILE': '', 'TODAY_DASHBOARD_SAVE_PATH': ''})
sys.path[:0] = [str(APP), str(APP / 'tests' / 'e2e')]
from dashboard.workbook_template import create_workbook, NEW_COLUMNS  # noqa: E402
import data_factory  # noqa: E402

d = date
DEMO_TASKS = [  # Task Id, Task, Category, Sub Category, Owner, Priority, Source, Start, Due, Status, Progress, Next Action, Dependencies, Notes
    ('T-001', 'Prepare Q4 release notes', 'Delivery', 'Release', 'Priya', 'High', 'Email', d(2026, 12, 1), d(2026, 12, 8), 'In Progress', 0.5, 'Draft the summary for stakeholders', '', ''),
    ('T-002', 'Review open pull requests', 'Delivery', 'Code Review', 'Rahul', 'Medium', 'Teams', d(2026, 12, 9), d(2026, 12, 11), 'Not Started', 0, '', '', ''),
    ('T-003', 'Sprint planning for next iteration', 'Initiatives', 'Planning', 'Priya', 'Urgent', 'Meeting', d(2026, 12, 9), d(2026, 12, 20), 'Waiting', 0, 'Waiting for the backlog estimates', '', ''),
    ('T-004', 'Update onboarding documentation', 'Learning', 'Documentation', 'Anita', 'Low', 'Self', None, None, 'Not Started', 0, '', '', ''),
    ('T-005', 'Fix login timeout bug', 'Production Support', 'Defect', 'Rahul', 'Critical', 'Jira Board', None, d(2026, 12, 10), 'In Progress', 0.2, 'Reproduce on staging', '', ''),
    ('T-006', 'Team one-to-one meetings', 'Team Management', '1:1', 'Priya', 'Medium', '1:1', None, d(2027, 2, 1), 'Ready', 0, '', '', ''),
    ('T-007', 'Security patch review', 'Security / Compliance', 'Cyber', 'Vikram', 'High', 'Email', None, None, 'Not Started', 0, '', '', ''),
    ('T-008', 'Interview frontend candidates', 'Hiring', 'Team', '', 'Medium', 'Meeting', None, d(2026, 12, 30), 'Not Started', 0, '', '', ''),
    ('T-009', 'Database migration', 'Delivery', 'Release', 'Priya', 'High', 'Email', d(2026, 11, 1), d(2026, 11, 20), 'Completed', 1, '', '', 'Migrated on 20 November'),
    ('T-010', 'Vendor demo call', 'Other', 'Vendor', 'Rahul', 'Low', 'Teams', None, None, 'Cancelled', 0, '', '', 'Vendor withdrew'),
    ('T-011', 'Production incident 4512', 'Production Support', 'Incident', 'Anita', 'Urgent', 'Jira Board', None, d(2026, 12, 2), 'Closed', 1, '', '', 'Root cause fixed and deployed'),
]

# ----------------------------------------------------------------------------------------------- on-screen overlay
OVERLAY_JS = r"""
window.__tut={
  init(){
    if(document.getElementById('tutCap'))return;
    const s=document.createElement('style');s.textContent=`
      #tutCap,#tutRing,#tutCard{margin:0;border:0;padding:0;background:transparent;overflow:visible}
      #tutCap{inset:auto auto 14px 50%;transform:translateX(-50%);width:min(1040px,92vw);background:#0b1f3a52;color:#fff;
        border-radius:12px;padding:8px 18px;font:600 17px/1.35 Segoe UI,Arial;pointer-events:none;
        text-shadow:0 1px 2px #000,0 0 8px #000c}
      #tutCap b{display:block;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#a9d6ff;margin-bottom:1px}
      #tutRing{position:fixed;inset:auto;border:3px solid #ffb300;border-radius:10px;box-shadow:0 0 0 4000px #00000026,0 0 18px #ffb300;
        pointer-events:none;transition:all .35s ease}
      #tutCard{inset:0;width:100vw;height:100vh;max-width:none;max-height:none;display:none;place-items:center;text-align:center;
        background:linear-gradient(120deg,#17365d,#2f75b5);color:#fff;font-family:Segoe UI,Arial}
      #tutCard:popover-open{display:grid}
      #tutCard img{width:104px;height:104px;margin-bottom:14px;border-radius:26px;box-shadow:0 8px 28px #0007}
      #tutCard h1{font-size:46px;margin:0 0 12px;letter-spacing:.12em} #tutCard p{font-size:22px;margin:6px 0;opacity:.92} #tutCard small{font-size:16px;opacity:.75}`;
    document.head.appendChild(s);
    for(const id of ['tutCard','tutRing','tutCap']){const e=document.createElement('div');e.id=id;e.popover='manual';document.body.appendChild(e)}
  },
  top(e){try{e.hidePopover()}catch(x){}e.showPopover()},
  retop(){this.init();const r=document.getElementById('tutRing'),c=document.getElementById('tutCap');
    if(r.dataset.on==='1')this.top(r);if(c.dataset.on==='1')this.top(c)},
  caption(ch,text){this.init();const c=document.getElementById('tutCap');c.innerHTML='<b></b><span></span>';
    c.querySelector('b').textContent=ch;c.querySelector('span').textContent=text;c.dataset.on='1';this.retop()},
  // keep the caption away from the highlighted control: lower-screen highlights move it to the top
  place(top){const c=document.getElementById('tutCap');if(!c)return;c.style.top=top?'14px':'auto';c.style.bottom=top?'auto':'14px'},
  ring(b){this.init();const r=document.getElementById('tutRing');Object.assign(r.style,{left:b.x+'px',top:b.y+'px',width:b.w+'px',height:b.h+'px'});
    this.place(b.y+b.h>innerHeight*0.6&&b.y>innerHeight*0.25);r.dataset.on='1';this.retop()},
  noRing(){const r=document.getElementById('tutRing');if(r){r.dataset.on='0';try{r.hidePopover()}catch(x){}}this.place(false)},
  card(title,lines,small){this.init();const k=document.getElementById('tutCard');
    k.innerHTML='<div><img src="/img/orqestra-logo.svg" alt=""><h1></h1>'+lines.map(()=>'<p></p>').join('')+'<small></small></div>';
    k.querySelector('h1').textContent=title;k.querySelectorAll('p').forEach((p,i)=>p.textContent=lines[i]);
    k.querySelector('small').textContent=small||'';this.top(k);this.retop()},
  noCard(){const k=document.getElementById('tutCard');if(k)try{k.hidePopover()}catch(x){}}
};
document.addEventListener('DOMContentLoaded',()=>__tut.init());
window.__notes=[];
window.Notification=class{constructor(t,o){window.__notes.push(t)}};
Notification.permission='granted';Notification.requestPermission=async()=>'granted';
if(!localStorage.getItem('dashLang'))localStorage.setItem('dashLang','en');
"""


class Demo:
    def __init__(self, page): self.page, self.step, self.box, self.snaps = page, 0, None, []
    def loc(self, t): return self.page.locator(t) if isinstance(t, str) else t
    def js(self, code, arg=None): return self.page.evaluate(code, arg)
    def caption(self, chapter, text): self.js('([c,t])=>__tut.caption(c,t)', [chapter, text])
    def retop(self): self.js('__tut.retop()')
    def noring(self): self.box = None; self.js('__tut.noRing()')
    def idle(self): self.page.wait_for_load_state('networkidle'); time.sleep(0.3)

    def snap(self):
        """--screens only: caption-free screenshot of the current highlight, numbered per step."""
        if not SCREENS: return
        time.sleep(0.45)  # let the ring finish moving
        name = f'step{self.step:02}_{sum(s["step"] == self.step for s in self.snaps)}.png'
        hide = "v=>{const c=document.getElementById('tutCap');if(c)c.style.visibility=v}"
        self.js(hide, 'hidden'); self.page.screenshot(path=str(SCREENS / name)); self.js(hide, '')
        self.snaps.append({'step': self.step, 'file': name, 'box': self.box})

    def ring(self, target, pad=6, snap=True):
        l = self.loc(target).first
        l.scroll_into_view_if_needed(); time.sleep(0.2)
        b = l.bounding_box()
        if b:
            self.box = {'x': b['x'] - pad, 'y': b['y'] - pad, 'w': b['width'] + 2 * pad, 'h': b['height'] + 2 * pad}
            self.js('b=>__tut.ring(b)', self.box)
            if snap: self.snap()

    def click(self, target, after=0.6):
        l = self.loc(target).first
        self.ring(l); time.sleep(0.7)
        l.click(); self.noring(); time.sleep(after); self.idle(); self.retop()

    def type(self, target, text, delay=55):
        l = self.loc(target).first
        self.ring(l, snap=False); l.click(); l.press_sequentially(text, delay=delay); self.retop(); self.snap()

    def select(self, target, value):
        l = self.loc(target).first
        self.ring(l, snap=False); time.sleep(0.5); l.select_option(value); time.sleep(0.4); self.retop(); self.snap()

    def date(self, target, value):
        l = self.loc(target).first
        self.ring(l, snap=False); time.sleep(0.4); l.fill(value); l.dispatch_event('change'); time.sleep(0.4); self.retop(); self.snap()

    def close(self, dialog):
        self.click(f'{dialog} .head button')


# ----------------------------------------------------------------------------------------------- the tutorial
STEPS = []
def step(chapter, text):
    def deco(fn): STEPS.append((chapter, text, fn)); return fn
    return deco


@step('Welcome', 'Welcome to ORQESTRA: Orchestrate Your Work. Own Your Outcomes. This tutorial walks you through every feature: '
      'the daily focus list, finding and filtering tasks, creating and editing tasks, dependencies, the week planner, completed tasks, '
      'reports, reminders, languages and workbook setup.')
def _(x):
    x.js('([t,l,s])=>__tut.card(t,l,s)', ['ORQESTRA', ['Orchestrate Your Work. Own Your Outcomes.',
         'Focus list · Task finder · Dependencies · Week planner · Reports · Reminders · Languages · Excel setup'],
         'A local, Excel-powered workspace'])


@step('Welcome', 'The dashboard is a small app that runs on your own computer and works directly with your Excel task tracker. '
      'Your data always stays in your Excel file.')
def _(x):
    x.js('__tut.noCard()'); time.sleep(0.5); x.ring('header')


@step('Layout', 'On the left, the Excel source panel shows which workbook and worksheet are in use, the status column, the header row, '
      'and whether the dashboard is working on the file directly, or live inside an open Excel window.')
def _(x): x.ring('aside.side .kv >> nth=0'); time.sleep(2.5); x.ring('#wbMode')


@step('Layout', 'The counters show how many tasks are on today\'s list, and how many open tasks your tracker has.')
def _(x): x.ring('.counts')


@step('Layout', 'The main area is today\'s focus list. Every working day, the dashboard recommends up to five open tasks, '
      'ranked by priority, due date, status, and how long they have been waiting.')
def _(x): x.ring('#today')


@step('Find tasks', 'Find tasks sits with the links at the top right of the header. It opens every task in your tracker, whatever its status: '
      'open, completed, closed or cancelled. The counter shows how many tasks are in view.')
def _(x): x.click('#btnFindTasks'); x.ring('#taskFinderCount')


@step('Find tasks', 'Type in the search box to look through every task detail at once: name, ID, status, category, owner or notes.')
def _(x):
    x.type('#taskFinderText', 'release'); time.sleep(1.2); x.ring('#taskFinderResults')


@step('Find tasks', 'Or combine filters: category, subcategory, status, priority, owner, source, and a date range on the due date, start date '
      'or last update. The results update as you refine them.')
def _(x):
    x.loc('#taskFinderText').fill(''); x.js('renderTaskFinder()')
    x.select('#taskFinderCategory', 'Delivery')
    x.select('#taskFinderSubCategory', 'Release')
    x.select('#taskFinderStatus', 'Completed')
    x.select('#taskFinderDateField', 'Due Date')
    x.date('#taskFinderFrom', '2026-11-01')
    x.date('#taskFinderTo', '2026-11-30')
    x.ring('#taskFinderResults .taskResult[data-id="T-009"]')
    x.close('#taskFinderDlg')


@step('Filter today\'s tasks', 'On the dashboard, Filter today\'s tasks opens the same finder already limited to today\'s focus list.')
def _(x): x.click('#btnFilterToday'); x.ring('#taskFinderScope')


@step('Filter today\'s tasks', 'Pick a status, priority or any other filter to see just that slice of today. '
      'Switch Show tasks back to All tasks whenever you need the whole tracker.')
def _(x):
    x.select('#taskFinderStatus', 'In Progress'); time.sleep(1); x.ring('#taskFinderResults')
    x.close('#taskFinderDlg')


@step('Today\'s tasks', 'Each card shows the task name, its current status, the task ID, priority, due date, progress, '
      'and the next action from your sheet. Urgent and critical tasks get a red edge.')
def _(x): x.ring('#today .card[data-id="T-001"]'); time.sleep(3); x.ring('#today .card[data-id="T-005"]')


@step('Today\'s tasks', 'Drag a card by its handle to reorder the list by priority. The new order is saved straight away.')
def _(x):
    src, dst = x.loc('#today .card[data-id="T-005"]'), x.loc('#today .card[data-id="T-001"]')
    x.ring(src.locator('.grip')); time.sleep(0.8)
    src.drag_to(dst, target_position={'x': 40, 'y': 6}); x.noring(); x.idle(); x.ring('#today .card >> nth=0')


@step('Today\'s tasks', 'Change Status opens every status from your Master Lists sheet. Pick one and add an optional comment. '
      'Both are written to Excel, and the comment is added to the notes column with today\'s date.')
def _(x):
    x.click('#today .card[data-id="T-002"] [data-act="status"]')
    x.click('#statusDlg label:has(input[value="In Progress"])', after=0.3)
    x.type('#statusComment', 'Started with the two oldest pull requests')
    x.click('#statusDlg button[type=submit]')


@step('Today\'s tasks', 'Completed marks a task as done in one click. Excel gets the new status, one hundred percent progress and a dated note, '
      'and the card leaves today\'s list.')
def _(x): x.click('#today .card[data-id="T-002"] [data-act="complete"]', after=1)


@step('Today\'s tasks', 'Spill to tomorrow moves a task you could not finish to the next working day. '
      'Its start date in Excel is updated, and it comes back on that day\'s list.')
def _(x): x.click('#today .card[data-id="T-003"] [data-act="tomorrow"]', after=1)


@step('Today\'s tasks', 'Remove takes a task off today\'s list without changing anything in Excel. It simply goes back to the pool of open tasks.')
def _(x): x.click('#today .card[data-id="T-001"] [data-act="remove"]', after=1)


@step('Add existing tasks', 'Add existing tasks lists every open task that is not on today\'s list or planned for another day. '
      'Type in the search box to filter by name, ID, status or priority.')
def _(x):
    x.click('#btnAddExisting'); x.type('#availFilter', 'high'); time.sleep(1.5)
    x.loc('#availFilter').fill(''); x.js("filterAvail()"); x.retop()


@step('Add existing tasks', 'Tick as many tasks as you like. The Add selected button counts your choice, and Select all ticks every visible task. '
      'Each row also has its own Add button for a single task.')
def _(x):
    for tid in ('T-001', 'T-004', 'T-007'):
        x.click(f'#available .pickRow[data-id="{tid}"] .taskChk', after=0.3)
    x.ring('#addSelBtn'); time.sleep(1.5); x.ring('#available .pickRow[data-id="T-006"] button')


@step('Add existing tasks', 'Click Add selected, and all of them join today\'s list together.')
def _(x): x.click('#addSelBtn', after=1.2)


@step('Create a task', 'Create new task opens a form that adapts to the columns in your sheet. Mandatory fields are marked with a star. '
      'If something is missing, the message appears right inside the form, and the fields are outlined in red.')
def _(x): x.click('#btnCreateTask'); x.click('#newForm button[type=submit]', after=0.4); x.ring('#newForm .formErr')


@step('Create a task', 'Dates are checked as well. The start date must be on or before the due date, and the calendar greys out impossible days.')
def _(x):
    x.type('#newForm input[name=task]', 'Prepare customer demo')
    x.select('#newForm select[name=category]', 'Delivery')
    x.type('#newForm input[name=owner]', 'Priya', delay=40)
    x.select('#newForm select[name=priority]', 'High')
    x.select('#newForm select[name=source]', 'Meeting')
    x.date('#newForm input[name=startDate]', '2026-12-12')
    x.date('#newForm input[name=dueDate]', '2026-12-10')
    x.click('#newForm button[type=submit]', after=0.3); x.ring('#newForm .formErr')


@step('Create a task', 'Dependencies are the tasks that must be finished first. Click the box, search by name, ID or owner, and click tasks to select them. '
      'They appear as tags that you can remove with the cross.')
def _(x):
    x.date('#newForm input[name=dueDate]', '2026-12-16')
    x.type('#newForm .dependencyInput', 'login')
    x.click('#newForm .dependencyItem[data-id="T-005"]', after=0.3)
    x.loc('#newForm .dependencyInput').fill('')
    x.type('#newForm .dependencyInput', 'security')
    x.click('#newForm .dependencyItem[data-id="T-007"]', after=0.3)
    x.click('#newForm .depDone', after=0.3); x.ring('#newForm .selectedDeps')


@step('Create a task', 'Click Create, and the task is written to a new row in Excel with the next task ID, and added to today\'s list. '
      'If Excel refuses the change, nothing is saved at all: the dashboard undoes everything, so your workbook is never half updated.')
def _(x): x.click('#newForm button[type=submit]', after=1.2); x.ring('#today .card[data-id="T-012"]')


@step('Edit a task', 'Edit opens the same form, filled in with the task\'s current values. Only the fields you change are written back, '
      'and the same checks apply, including protection against circular dependencies.')
def _(x):
    x.click('#today .card[data-id="T-012"] [data-act="edit"]')
    x.select('#editForm select[name=priority]', 'Urgent')
    x.date('#editForm input[name=dueDate]', '2026-12-15')
    x.click('#editForm button[type=submit]', after=1)
    x.ring('#today .card[data-id="T-012"]')


@step('Plan my week', 'Plan my week shows today and the next six days. The number on each day is how many tasks are planned for it, '
      'and weekends are shaded.')
def _(x): x.click('#btnPlanWeek'); x.ring('#planDays')


@step('Plan my week', 'Pick a day, then use Add existing task to choose the tasks for it.')
def _(x):
    x.click('#planDays .day[data-day="2026-12-11"]')
    x.click('#pickerBtn')
    x.click('#pickerList .option[data-id="T-006"] button', after=0.3)
    x.click('#pickerList .option[data-id="T-008"] button', after=0.3)


@step('Plan my week', 'You can also create a brand new task directly for that day. It is saved to Excel and added to the day\'s plan.')
def _(x):
    x.click('#planNewTaskBtn')
    x.type('#newForm input[name=task]', 'Weekly status report')
    x.select('#newForm select[name=category]', 'Team Management')
    x.type('#newForm input[name=owner]', 'Priya', delay=40)
    x.select('#newForm select[name=priority]', 'Medium')
    x.select('#newForm select[name=source]', 'Self')
    x.click('#newForm button[type=submit]', after=1)


@step('Plan my week', 'The pencil edits a task right from the planner, and the cross removes it from that day.')
def _(x):
    x.ring('#planList .planItem[data-id="T-006"] [data-plan="edit"]'); time.sleep(1.2)
    x.click('#planList .planItem[data-id="T-006"] [data-plan="edit"]', after=1.2)
    x.close('#editDlg'); x.ring('#planList .planItem[data-id="T-008"] [data-plan="remove"]')


@step('Plan my week', 'Click Save. Planned tasks are hidden from the other lists until their day arrives, and their start date in Excel is set to that day.')
def _(x): x.click('#planSaveBtn', after=1); x.ring('#planDays .day[data-day="2026-12-11"]'); time.sleep(2); x.click('#planDlg .head button')


@step('Completed tasks', 'Completed tasks lists everything that is completed, closed or cancelled, with priority, due date, and closing notes.')
def _(x): x.click('#btnCompleted'); x.ring('#completedList')


@step('Completed tasks', 'Search filters the list by name, ID, status, priority or notes, and the counter shows how many tasks match.')
def _(x): x.type('#completedFilter', 'incident'); x.ring('#completedCount'); time.sleep(2.5); x.close('#completedDlg')


@step('Reports', 'Reports cover open and closed tasks together. The doughnut chart shows how tasks are spread across statuses, '
      'and the bar chart shows the priorities.')
def _(x):
    x.click('#btnReports', after=1.5); x.ring('#statusChart'); time.sleep(4); x.ring('#priorityChart')


@step('Reports', 'Owner workload counts each person\'s tasks, split into open and closed. Click an owner to see all of their tasks, '
      'with start date, due date and status. Overdue dates are red, and closed tasks are greyed out.')
def _(x):
    x.ring('#ownerStats'); time.sleep(3)
    x.click('#ownerStats .ownerRow[data-owner="Priya"]', after=1); x.ring('#ownerList table'); time.sleep(3); x.close('#ownerDlg')


@step('Reports', 'Due date analysis shows what is overdue, due this week, due this month or later, and which open tasks have no due date at all.')
def _(x): x.ring('#dueDateStats'); time.sleep(5); x.close('#reportsDlg')


@step('Reminders', 'Enable reminders opens the reminder settings. The note explains that reminders appear only on the selected days, '
      'and keep repeating until you update them or disable them.')
def _(x): x.click('#btnReminders'); x.ring('#remDlg .remNote')


@step('Reminders', 'Choose a repeating reminder every one, two, three or five hours, and add as many always remind at times as you need. '
      'Then tick the days of the week.')
def _(x):
    x.select('#remInterval', '2')
    x.click('#remAddTime', after=0.3)
    x.date('#remTimes input >> nth=1', '15:30')
    x.click('#remDays input[value="6"]', after=0.3)
    x.ring('#remDays')


@step('Reminders', 'Save, and the header button changes to Update, Disable reminders. Each reminder is a browser notification '
      'telling you how many of today\'s tasks are not in progress yet.')
def _(x): x.click('#remSave', after=0.8); x.ring('#btnReminders')


@step('Reminders', 'Open it again to change the settings, or click Disable reminders to switch them off. The button then says Enable reminders again.')
def _(x): x.click('#btnReminders'); x.ring('#remDisable'); time.sleep(2); x.click('#remDisable', after=0.8); x.ring('#btnReminders')


@step('Languages', 'The dashboard speaks fifteen languages. Pick one from the language list at the top, and every screen, button and message switches, '
      'including messages from the server. Your choice is remembered.')
def _(x):
    x.select('#langSelect', 'hi'); time.sleep(1.5); x.ring('.layout')
    time.sleep(1.5); x.click('#btnCreateTask', after=1)


@step('Languages', 'Your task data from Excel is never translated. Switching back to English is just as quick.')
def _(x):
    x.close('#newDlg'); x.select('#langSelect', 'en'); time.sleep(1)


@step('Workbook setup', 'Column settings shows the worksheet and the columns the dashboard detected: task, status, task ID, start date, last updated and notes. '
      'Correct anything that was detected wrongly, and click Use this worksheet.')
def _(x):
    x.click('#btnColumnSettings')
    x.page.wait_for_function("document.getElementById('inspectMsg').textContent.includes('found')")
    x.ring('#sheetDlg .grid'); time.sleep(4); x.ring('#useSheetBtn'); time.sleep(1.5); x.close('#sheetDlg')


@step('Workbook setup', 'Select Excel file lets you switch to a different tracker. The same worksheet and column dialog then opens for it.')
def _(x): x.ring('#btnSelectFile')


@step('Workbook setup', 'No tracker yet? Create new Excel lets you arrange the columns, then creates a ready-made workbook, '
      'with dropdown lists from a Master Lists sheet.')
def _(x):
    x.click('#btnCreateExcel')
    x.click('#colOrder li >> nth=0 >> [data-move="down"]', after=0.4)
    x.click('#colOrder li >> nth=1 >> [data-move="down"]', after=0.4)
    x.click('#resetColsBtn', after=0.4); x.ring('#createWbBtn'); time.sleep(1.5); x.close('#createWbDlg')


@step('Workbook setup', 'Refresh from Excel is available at the top and bottom of the app. It reloads your tracker after workbook edits; '
      'when Excel is open, the dashboard refreshes its live copy.')
def _(x):
    x.ring('#btnRefresh')
    x.click('#btnRefreshBottom', after=1)
    x.ring('#stamp')


@step('That\'s it', 'That is the complete tour. Start the dashboard any time with Start Today Dashboard, or with the desktop shortcut. Happy planning!')
def _(x):
    x.noring()
    x.js('([t,l,s])=>__tut.card(t,l,s)', ['Happy planning!', ['ORQESTRA',
         'Start: Start_Today_Dashboard.bat or the desktop shortcut', 'Docs: docs/README.md'],
         'Orchestrate Your Work. Own Your Outcomes. · © 2026 Sushant Singh Pawar · Apache License 2.0'])
    x.snap()


# ----------------------------------------------------------------------------------------------- pipeline
def narrate():
    """Windows text-to-speech for every step -> list of (wav path, seconds)."""
    if not VOICE: return [(None, max(4.0, len(t.split()) / 2.6)) for _, t, _ in STEPS]
    jobs = [{'path': str(WORK / f'step{i:02}.wav'), 'text': t} for i, (_, t, _) in enumerate(STEPS)]
    (WORK / 'tts.json').write_text(json.dumps(jobs), encoding='utf-8')
    ps = ("Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; "
          "try{$s.SelectVoice('Microsoft Zira Desktop')}catch{}; $s.Rate=0; "
          f"foreach($j in (Get-Content -Raw -Encoding UTF8 '{WORK / 'tts.json'}' | ConvertFrom-Json)){{"
          "$s.SetOutputToWaveFile($j.path); $s.Speak($j.text)}; $s.Dispose()")
    subprocess.run(['powershell', '-NoProfile', '-Command', ps], check=True)
    out = []
    for j in jobs:
        with wave.open(j['path']) as w: out.append((j['path'], w.getnframes() / w.getframerate()))
    return out


def start_server():
    create_workbook(str(WORKBOOK), [h for h, _, _ in NEW_COLUMNS]); data_factory.fill(WORKBOOK, DEMO_TASKS)
    (DATA / 'dashboard_config.json').write_text(json.dumps({'workbookPath': str(WORKBOOK), 'taskSheet': 'Task Tracker', 'headerRow': 1,
        'columns': {'Task / Outcome': 'Task', 'Status': 'Status', 'Task ID': 'Task Id', 'Start Date': 'Start Date',
                    'Last Updated': 'Last Update', 'Closure Evidence / Notes': 'Comments/Notes'}}), encoding='utf-8')
    (DATA / 'today_state.json').write_text(json.dumps({'date': TODAY.isoformat(), 'today': ['T-001', 'T-002', 'T-003', 'T-005'], 'plan': {}}), encoding='utf-8')
    proc = subprocess.Popen([sys.executable, 'today_dashboard.py'], cwd=APP, env=os.environ.copy(),
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try: urllib.request.urlopen(f'http://127.0.0.1:{PORT}/', timeout=1); return proc
        except OSError: time.sleep(0.2)
    proc.kill(); raise SystemExit('dashboard server did not start')


def record(audio):
    from playwright.sync_api import sync_playwright
    timeline = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', headless=True)
        options = {'viewport': {'width': W, 'height': H}, 'locale': 'en-US'}
        if not SCREENS: options.update(record_video_dir=str(WORK / 'video'), record_video_size={'width': W, 'height': H})
        ctx = browser.new_context(**options)
        ctx.add_init_script(OVERLAY_JS)
        try:
            page = ctx.new_page()
        except Exception as e:
            # Playwright records with its own ffmpeg; if it cannot be downloaded (e.g. proxy), the imageio-ffmpeg build works too.
            import re, imageio_ffmpeg
            m = re.search(r"Executable doesn't exist at (\S+ffmpeg[^\s]*\.exe)", str(e))
            if not m: raise
            Path(m.group(1)).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(imageio_ffmpeg.get_ffmpeg_exe(), m.group(1))
            page = ctx.new_page()
        t0 = time.monotonic()
        page.goto(f'http://127.0.0.1:{PORT}/')
        page.wait_for_function("typeof data!=='undefined' && data && data.allTasks")
        x = Demo(page); x.js('__tut.init()')
        for i, ((chapter, text, fn), (_, secs)) in enumerate(zip(STEPS, audio)):
            start = time.monotonic() - t0
            x.caption(chapter, text); x.step = i
            print(f'[{start:6.1f}s] {chapter}: step {i + 1}/{len(STEPS)}', flush=True)
            time.sleep(0.4); fn(x)
            remaining = secs + 0.8 - (time.monotonic() - t0 - start)
            if remaining > 0: time.sleep(remaining)
            timeline.append((start, time.monotonic() - t0, chapter, text))
        time.sleep(1.5)
        video = page.video.path() if page.video else None
        ctx.close(); browser.close()
    if SCREENS:
        steps = [{'chapter': c, 'text': t} for c, t, _ in STEPS]
        (SCREENS / 'screens.json').write_text(json.dumps({'viewport': [W, H], 'steps': steps, 'snaps': x.snaps}, indent=1), encoding='utf-8')
    return (Path(video) if video else None), timeline


def mix(audio, timeline, total):
    """One narration track with every step's speech placed at the moment the step started."""
    paths = [a for a, _ in audio if a]
    if not paths: return None
    with wave.open(paths[0]) as w: params = w.getparams()
    rate, width, ch = params.framerate, params.sampwidth, params.nchannels
    buf = bytearray(int((total + 2) * rate) * width * ch)
    for (path, _), (start, _, _, _) in zip(audio, timeline):
        with wave.open(path) as w: frames = w.readframes(w.getnframes())
        at = int((start + 0.4) * rate) * width * ch
        buf[at:at + len(frames)] = frames
    out = WORK / 'narration.wav'
    with wave.open(str(out), 'wb') as w: w.setparams(params); w.writeframes(bytes(buf))
    return out


def ts(sec, sep=','):
    h, rem = divmod(sec, 3600); m, s = divmod(rem, 60)
    return f'{int(h):02}:{int(m):02}:{int(s):02}{sep}{int((s % 1) * 1000):03}'


def write_docs(timeline, duration):
    srt = []
    for i, (start, end, _, text) in enumerate(timeline, 1):
        srt += [str(i), f'{ts(start + 0.4)} --> {ts(end)}', text, '']
    VIDEO.with_suffix('.srt').write_text('\n'.join(srt), encoding='utf-8')
    chapters, lines = [], []
    for start, _, chapter, text in timeline:
        if not chapters or chapters[-1][1] != chapter: chapters.append((start, chapter))
    lines += ['# ORQESTRA - tutorial video', '',
              f'**[{VIDEO.name}]({VIDEO.name})** - {int(duration // 60)} min {int(duration % 60)} s, narrated, with captions '
              f'(subtitles: [{VIDEO.with_suffix(".srt").name}]({VIDEO.with_suffix(".srt").name})).', '',
              '[Interactive tutorial slides](ORQESTRA_Tutorial.pptx) accompany the video: 33 slides with a clickable contents page,',
              'a lesson per feature (highlighted on the real screen, click-to-reveal steps), animated step-by-step flows and a slide',
              'listing all 15 supported languages. Open it in PowerPoint and start the Slide Show.', '',
              'Recorded automatically on a demo workbook by `scripts/make_tutorial.py`; re-run it after changing the app.', '',
              '## Chapters', '', '| Time | Chapter |', '|---|---|']
    lines += [f'| {ts(s, ".")[3:8]} | {c} |' for s, c in chapters]
    lines += ['', '## Transcript', '']
    current = None
    for start, _, chapter, text in timeline:
        if chapter != current: lines += ['', f'### {chapter}', '']; current = chapter
        lines.append(f'- `{ts(start, ".")[3:8]}` {text}')
    (OUT / 'README.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


def main():
    import imageio_ffmpeg
    if SCREENS:
        SCREENS.mkdir(parents=True, exist_ok=True)
        server = start_server()
        try: record([(None, 0.0)] * len(STEPS))
        finally: server.terminate()
        shutil.rmtree(WORK, ignore_errors=True)
        print(f'Done: {len(list(SCREENS.glob("*.png")))} screenshots in {SCREENS}')
        return
    OUT.mkdir(parents=True, exist_ok=True)
    print('Generating narration...', flush=True)
    audio = narrate()
    print(f'{len(STEPS)} steps, about {sum(s for _, s in audio) / 60:.1f} min of narration', flush=True)
    server = start_server()
    try: webm, timeline = record(audio)
    finally: server.terminate()
    total = timeline[-1][1] + 1.5
    track = mix(audio, timeline, total)
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error', '-i', str(webm)]
    if track: cmd += ['-i', str(track), '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '128k']
    cmd += ['-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', str(VIDEO)]
    print('Encoding MP4...', flush=True)
    subprocess.run(cmd, check=True)
    write_docs(timeline, total)
    shutil.rmtree(WORK, ignore_errors=True)
    print(f'Done: {VIDEO} ({VIDEO.stat().st_size / 1e6:.1f} MB, {total / 60:.1f} min)')


if __name__ == '__main__':
    main()
