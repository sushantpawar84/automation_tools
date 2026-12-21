# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Builds the deterministic test workbooks used by the E2E suite.

"Today" for the whole suite is TODAY (a Wednesday). Dates below are chosen relative to it so the reports and the
due-date analysis have exactly one known value per bucket.
"""
from datetime import date, datetime
from openpyxl import load_workbook

TODAY = date(2026, 12, 9)  # Wednesday
SHEET = 'Task Tracker'

# Task Id, Task, Category, Sub Category, Owner, Priority, Source, Start, Due, Status, Progress, Next Action, Dependencies, Notes
TASKS = [
    ('T-001', 'Prepare release notes', 'Delivery', 'Release', 'Alice', 'High', 'Email', date(2026, 12, 1), date(2026, 12, 8), 'In Progress', 0.5, 'Draft the summary', '', ''),
    ('T-002', 'Review pull requests', 'Delivery', 'Code Review', 'Bob', 'Medium', 'Teams', date(2026, 12, 9), date(2026, 12, 11), 'Not Started', 0, '', '', ''),
    ('T-003', 'Plan sprint', 'Initiatives', 'Planning', 'Alice', 'Urgent', 'Meeting', date(2026, 12, 9), date(2026, 12, 20), 'Waiting', 0, '', '', ''),
    ('T-004', 'Update documentation', 'Learning', 'Documentation', 'Carol', 'Low', 'Self', None, None, 'Not Started', 0, '', '', ''),
    ('T-005', 'Fix login bug', 'Production Support', 'Defect', 'Bob', 'Critical', 'Jira Board', None, date(2026, 12, 10), 'In Progress', 0.2, '', 'T-004', ''),
    ('T-006', 'Team one-to-one meetings', 'Team Management', '1:1', 'Alice', 'Medium', '1:1', None, date(2027, 2, 1), 'Ready', 0, '', '', ''),
    ('T-007', 'Security review <b>bold</b> & "quotes"', 'Security / Compliance', 'Cyber', 'Dave', 'High', 'Email', None, None, 'Not Started', 0, '', '', ''),
    ('T-008', 'Hiring interviews', 'Hiring', 'Team', '', 'Medium', 'Meeting', None, date(2026, 12, 30), 'Not Started', 0, '', '', ''),
    ('T-009', 'Old migration', 'Delivery', 'Release', 'Alice', 'High', 'Email', date(2026, 11, 1), date(2026, 11, 20), 'Completed', 1, '', '', 'Done in November'),
    ('T-010', 'Cancelled vendor call', 'Other', 'Vendor', 'Bob', 'Low', 'Teams', None, None, 'Cancelled', 0, '', '', ''),
    ('T-011', 'Closed incident', 'Production Support', 'Incident', 'Carol', 'Urgent', 'Jira Board', None, date(2026, 12, 2), 'Closed', 1, '', '', 'Root cause fixed'),
]
OPEN_IDS = [t[0] for t in TASKS if t[9] not in ('Completed', 'Cancelled', 'Closed')]
CLOSED_IDS = [t[0] for t in TASKS if t[0] not in OPEN_IDS]
DEFAULT_TODAY = ['T-001', 'T-002', 'T-003']  # the Today list every test starts with

FIELD_HEADER = {  # canonical field -> header written by 'Create new Excel'
    'Task ID': 'Task Id', 'Task / Outcome': 'Task', 'Category': 'Category', 'Sub-Category': 'Sub Category', 'Owner': 'Owner',
    'Priority': 'Priority', 'Source': 'Source', 'Start Date': 'Start Date', 'Due Date': 'Due Date', 'Status': 'Status',
    'Progress %': 'Progress', 'Next Action': 'Next Action', 'Dependencies': 'Dependencies', 'Last Updated': 'Last Update',
    'Closure Evidence / Notes': 'Comments/Notes'}


def fill(path, tasks=TASKS):
    """Write `tasks` into a workbook made by dashboard.workbook_template.create_workbook and grow its table."""
    wb = load_workbook(path)
    ws = wb[SHEET]
    col = {ws.cell(1, c).value: c for c in range(1, ws.max_column + 1) if ws.cell(1, c).value}
    keys = ['Task ID', 'Task / Outcome', 'Category', 'Sub-Category', 'Owner', 'Priority', 'Source', 'Start Date', 'Due Date',
            'Status', 'Progress %', 'Next Action', 'Dependencies', 'Closure Evidence / Notes']
    for r, task in enumerate(tasks, 2):
        for key, value in zip(keys, task):
            if value not in ('', None):
                ws.cell(r, col[FIELD_HEADER[key]], value)
        ws.cell(r, col[FIELD_HEADER['Last Updated']], datetime(2026, 12, 1, 9, 0))
    for tab in ws.tables.values():
        first, last = tab.ref.split(':')
        tab.ref = f'{first}:{"".join(ch for ch in last if ch.isalpha())}{max(2, len(tasks) + 1)}'
        if tab.autoFilter is not None: tab.autoFilter.ref = tab.ref
    wb.save(path)


def read_tasks(path):
    """{Task ID: {header: value}} straight from the workbook file."""
    wb = load_workbook(path, data_only=True)
    ws = wb[SHEET]
    headers = [ws.cell(1, c).value for c in range(1, ws.max_column + 1)]
    out = {}
    for row in ws.iter_rows(min_row=2, values_only=True):
        rec = dict(zip(headers, row))
        if rec.get('Task'):
            out[str(rec.get('Task Id') or '')] = rec
    wb.close()
    return out
