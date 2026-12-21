# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Reports: status and priority distribution (incl. closed tasks), owner workload + owner popup, due-date analysis."""
import json
import pytest
from playwright.sync_api import expect


def open_reports(app):
    app.page.locator('#btnReports').click()
    dlg = app.page.locator('#reportsDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#ownerStats .ownerRow').first).to_be_visible()
    return dlg


@pytest.mark.sanity
def test_status_and_priority_include_open_and_closed_tasks(app):
    open_reports(app)
    status = json.loads(app.page.locator('#statusChart').get_attribute('data-labels'))
    assert status == {'In Progress': 2, 'Not Started': 4, 'Waiting': 1, 'Ready': 1, 'Completed': 1, 'Cancelled': 1, 'Closed': 1}
    priority = json.loads(app.page.locator('#priorityChart').get_attribute('data-labels'))
    assert priority == {'High': 3, 'Medium': 3, 'Urgent': 2, 'Low': 2, 'Critical': 1}


@pytest.mark.sanity
def test_due_date_analysis(app):
    dlg = open_reports(app)
    expected = {'overdue': 1, 'dueWeek': 2, 'dueMonth': 2, 'dueLater': 1, 'noDue': 2, 'closed': 3}
    for tile, n in expected.items():
        expect(dlg.locator(f'.dueTile[data-tile="{tile}"] b')).to_have_text(str(n))


def test_owner_workload_counts(app):
    dlg = open_reports(app)
    rows = dlg.locator('#ownerStats .ownerRow')
    expect(rows.first).to_contain_text('Alice')  # most tasks first
    expect(dlg.locator('.ownerRow[data-owner="Alice"]')).to_contain_text('4 task(s) · 3 open · 1 closed')
    expect(dlg.locator('.ownerRow[data-owner="Bob"]')).to_contain_text('3 task(s) · 2 open · 1 closed')
    unassigned = dlg.locator('.ownerRow', has_text='Unassigned')
    expect(unassigned).to_contain_text('1 task(s) · 1 open · 0 closed')


@pytest.mark.sanity
def test_owner_popup_lists_tasks_with_dates_and_status(app):
    dlg = open_reports(app)
    dlg.locator('.ownerRow[data-owner="Alice"]').click()
    owner = app.page.locator('#ownerDlg')
    expect(owner).to_be_visible()
    expect(owner.locator('#ownerTitle')).to_have_text('Alice - 4 task(s)')
    expect(owner.locator('thead th')).to_have_text(['Task ID', 'Task', 'Start Date', 'Due Date', 'Status'])
    ids = owner.locator('tbody tr').evaluate_all('rows => rows.map(r => r.dataset.id)')
    assert ids == ['T-001', 'T-003', 'T-006', 'T-009']  # open tasks by due date, then closed
    first = owner.locator('tbody tr[data-id="T-001"] td')
    expect(first).to_have_text(['T-001', 'Prepare release notes', '2026-12-01', '2026-12-08', 'In Progress'])
    expect(owner.locator('tbody tr[data-id="T-001"] td.overdue')).to_have_count(1)
    assert 'closedRow' in owner.locator('tbody tr[data-id="T-009"]').get_attribute('class')


def test_unassigned_owner_popup(app):
    dlg = open_reports(app)
    dlg.locator('.ownerRow', has_text='Unassigned').click()
    expect(app.page.locator('#ownerDlg tbody tr')).to_have_count(1)
    expect(app.page.locator('#ownerDlg tbody tr')).to_have_attribute('data-id', 'T-008')
