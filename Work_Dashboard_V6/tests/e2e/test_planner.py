"""Week planner: day strip, planning tasks for a day, removing, editing and creating tasks from the planner."""
import json
from datetime import date
import pytest
from playwright.sync_api import expect
from conftest import STATE_FILE, write_state

FRIDAY = '2026-12-11'


def open_planner(app):
    app.page.locator('#btnPlanWeek').click()
    dlg = app.page.locator('#planDlg')
    expect(dlg).to_be_visible()
    return dlg


@pytest.mark.sanity
def test_planner_shows_seven_days_starting_today(app):
    dlg = open_planner(app)
    days = dlg.locator('#planDays .day')
    expect(days).to_have_count(7)
    expect(days.first).to_have_attribute('data-day', '2026-12-09')
    expect(days.first).to_contain_text('Today')
    assert 'sel' in days.first.get_attribute('class')
    expect(dlg.locator('#planTitle')).to_contain_text('Today')
    expect(dlg.locator('#planList .planItem')).to_have_count(3)
    assert 'weekend' in dlg.locator('#planDays .day[data-day="2026-12-12"]').get_attribute('class')


@pytest.mark.sanity
def test_plan_a_task_for_another_day(app):
    dlg = open_planner(app)
    dlg.locator(f'#planDays .day[data-day="{FRIDAY}"]').click()
    expect(dlg.locator('#planList')).to_contain_text('No tasks planned for this day yet.')
    dlg.locator('#pickerBtn').click()
    dlg.locator('#pickerList .option[data-id="T-004"] button').click()
    expect(dlg.locator('#planState')).to_contain_text('Unsaved changes')
    dlg.locator('#planSaveBtn').click()
    expect(dlg.locator('#planMsg')).to_have_text('Saved.')
    expect(dlg.locator(f'#planDays .day[data-day="{FRIDAY}"] .n')).to_have_text('1')
    state = json.loads(STATE_FILE.read_text(encoding='utf-8'))
    assert state['plan'][FRIDAY] == ['T-004']
    assert app.excel()['T-004']['Start Date'].date() == date(2026, 12, 11)
    dlg.locator('button', has_text='Close').first.click()
    app.page.locator('#btnAddExisting').click()
    expect(app.page.locator('#available .pickRow[data-id="T-004"]')).to_have_count(0)  # planned tasks are hidden


def test_picker_filter(app):
    dlg = open_planner(app)
    dlg.locator('#pickerBtn').click()
    dlg.locator('#pickerFilter').fill('login')
    expect(dlg.locator('#pickerList .option')).to_have_count(1)
    expect(dlg.locator('#pickerList .option')).to_have_attribute('data-id', 'T-005')


def test_remove_task_from_today_in_planner(app):
    dlg = open_planner(app)
    dlg.locator('#planList .planItem[data-id="T-002"] [data-plan="remove"]').click()
    dlg.locator('#planSaveBtn').click()
    expect(dlg.locator('#planMsg')).to_have_text('Saved.')
    expect(app.card('T-002')).to_have_count(0)


def test_edit_task_from_planner(app):
    write_state(plan={FRIDAY: ['T-006']})
    app.reload()
    dlg = open_planner(app)
    dlg.locator(f'#planDays .day[data-day="{FRIDAY}"]').click()
    dlg.locator('#planList .planItem[data-id="T-006"] [data-plan="edit"]').click()
    form = app.page.locator('#editForm')
    expect(form).to_be_visible()
    form.locator('input[name=task]').fill('Team 1:1 meetings (edited)')
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#editDlg')).to_be_hidden()
    assert app.excel()['T-006']['Task'] == 'Team 1:1 meetings (edited)'


def test_create_new_task_from_planner_adds_it_to_the_day(app):
    dlg = open_planner(app)
    dlg.locator(f'#planDays .day[data-day="{FRIDAY}"]').click()
    dlg.locator('#planNewTaskBtn').click()
    form = app.page.locator('#newForm')
    expect(form.locator('button[type=submit]')).to_have_text('Create and add to this day')
    form.locator('input[name=task]').fill('Planned from the planner')
    form.locator('select[name=category]').select_option('Delivery')
    form.locator('input[name=owner]').fill('Bob')
    form.locator('select[name=priority]').select_option('Low')
    form.locator('select[name=source]').select_option('Self')
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#newDlg')).to_be_hidden()
    expect(dlg.locator('#planList .planItem[data-id="T-012"]')).to_be_visible()
    dlg.locator('#planSaveBtn').click()
    expect(dlg.locator('#planMsg')).to_have_text('Saved.')
    assert json.loads(STATE_FILE.read_text(encoding='utf-8'))['plan'][FRIDAY] == ['T-012']


def test_unsaved_changes_are_confirmed(app):
    dlg = open_planner(app)
    dlg.locator('#planList .planItem[data-id="T-002"] [data-plan="remove"]').click()
    messages = []
    app.page.once('dialog', lambda d: (messages.append(d.message), d.dismiss()))
    dlg.locator(f'#planDays .day[data-day="{FRIDAY}"]').click()
    assert messages == ['Discard unsaved changes for this day?']
    expect(dlg.locator('#planState')).to_contain_text('Unsaved changes')  # still on today, change kept


def test_failed_plan_save_shows_error_inside_the_planner(app):
    dlg = open_planner(app)
    dlg.locator(f'#planDays .day[data-day="{FRIDAY}"]').click()
    dlg.locator('#pickerBtn').click()
    dlg.locator('#pickerList .option[data-id="T-004"] button').click()
    app.lock_workbook()
    dlg.locator('#planSaveBtn').click()
    err = dlg.locator('.dlgErr')
    expect(err).to_be_visible()
    expect(err).to_contain_text('Nothing was saved to Excel')
    expect(app.page.locator('#err')).to_be_hidden()
