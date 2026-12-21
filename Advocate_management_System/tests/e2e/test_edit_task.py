# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Edit task dialog: saving changes, validation inside the popup, dependency rules, rollback."""
import pytest
from playwright.sync_api import expect


def open_edit(app, tid):
    app.card(tid).locator('[data-act="edit"]').click()
    form = app.page.locator('#editForm')
    expect(form).to_be_visible()
    return form


def open_edit_any(app, tid):
    """Open the editor for a task that is not on today's list (via the page function the planner uses)."""
    app.page.evaluate('id => openEditTask(id)', tid)
    form = app.page.locator('#editForm')
    expect(form).to_be_visible()
    return form


@pytest.mark.sanity
def test_edit_prefills_and_saves_changes(app):
    form = open_edit(app, 'T-001')
    expect(app.page.locator('#editTitle')).to_have_text('Edit task: Prepare release notes')
    expect(form.locator('input[name=task]')).to_have_value('Prepare release notes')
    expect(form.locator('select[name=priority]')).to_have_value('High')
    expect(form.locator('input[name=dueDate]')).to_have_value('2026-12-08')
    form.locator('input[name=task]').fill('Prepare release notes v2')
    form.locator('select[name=priority]').select_option('Urgent')
    form.locator('input[name=dueDate]').fill('2026-12-18')
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#editDlg')).to_be_hidden()
    expect(app.card('T-001')).to_contain_text('Prepare release notes v2')
    row = app.excel()['T-001']
    assert (row['Task'], row['Priority'], row['Due Date'].date().isoformat()) == ('Prepare release notes v2', 'Urgent', '2026-12-18')
    assert row['Owner'] == 'Alice'  # untouched fields stay as they were


def test_saving_without_changes_writes_nothing(app):
    before = app.excel()['T-002']
    form = open_edit(app, 'T-002')
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#editDlg')).to_be_hidden()
    assert app.excel()['T-002'] == before


@pytest.mark.sanity
def test_start_after_due_error_is_shown_inside_the_popup(app):
    form = open_edit(app, 'T-002')
    form.locator('input[name=startDate]').fill('2026-12-20')
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('must be on or before the Due Date')
    expect(app.page.locator('#err')).to_be_hidden()
    expect(app.page.locator('#editDlg')).to_be_visible()


def test_mandatory_field_cannot_be_cleared(app):
    form = open_edit(app, 'T-002')
    form.locator('input[name=owner]').fill('')
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('Owner')
    assert app.excel()['T-002']['Owner'] == 'Bob'


def test_circular_dependency_is_rejected_by_the_server(app):
    form = open_edit_any(app, 'T-004')  # T-005 already depends on T-004
    form.locator('.dependencyInput').click()
    form.locator('.dependencyItem[data-id="T-005"]').click()
    form.locator('.depDone').click()
    form.locator('button[type=submit]').click()
    err = form.locator('.formErr')
    expect(err).to_contain_text('Circular dependency')
    expect(err).to_contain_text('Nothing was saved to Excel')
    assert not app.excel()['T-004']['Dependencies']


def test_remove_a_dependency(app):
    form = open_edit_any(app, 'T-005')
    badge = form.locator('.depBadge')
    expect(badge).to_contain_text('T-004')
    badge.locator('button').click()
    expect(form.locator('.depBadge')).to_have_count(0)
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#editDlg')).to_be_hidden()
    app.page.wait_for_load_state('networkidle')
    assert not app.excel()['T-005']['Dependencies']


def test_failed_edit_keeps_old_values(app):
    before = app.excel()['T-001']
    form = open_edit(app, 'T-001')
    form.locator('input[name=task]').fill('This must not be saved')
    app.lock_workbook()
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('Nothing was saved to Excel')
    assert app.excel()['T-001'] == before
