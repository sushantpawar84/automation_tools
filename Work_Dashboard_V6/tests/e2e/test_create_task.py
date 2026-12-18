"""Create task dialog: validation inside the popup, saving to Excel, dependencies, server-side checks, rollback."""
import json, re
import pytest
from playwright.sync_api import expect
import data_factory as df
from conftest import STATE_FILE


def open_form(app):
    app.page.locator('#btnCreateTask').click()
    form = app.page.locator('#newForm')
    expect(form).to_be_visible()
    return form


def fill_required(form, name='New automation task'):
    form.locator('input[name=task]').fill(name)
    form.locator('select[name=category]').select_option('Delivery')
    form.locator('input[name=owner]').fill('Alice')
    form.locator('select[name=priority]').select_option('High')
    form.locator('select[name=source]').select_option('Email')


def submit(form):
    form.locator('button[type=submit]').click()


@pytest.mark.sanity
def test_create_task_saves_row_and_adds_to_today(app):
    form = open_form(app)
    expect(form.locator('input[name=addToToday]')).to_be_checked()
    fill_required(form)
    form.locator('select[name=subcategory]').select_option('Automation')
    form.locator('input[name=dueDate]').fill('2026-12-15')
    submit(form)
    expect(app.page.locator('#newDlg')).to_be_hidden()
    new_id = 'T-012'
    expect(app.card(new_id)).to_contain_text('New automation task')
    row = app.excel()[new_id]
    assert (row['Category'], row['Sub Category'], row['Owner'], row['Priority'], row['Source'], row['Status']) == \
        ('Delivery', 'Automation', 'Alice', 'High', 'Email', 'Not Started')
    assert row['Start Date'].date() == df.TODAY and row['Due Date'].date().isoformat() == '2026-12-15'
    assert re.fullmatch(r'\[\d\d/\d\d - Not Started\] Task Created on 09-Dec-2026', row['Comments/Notes'])


@pytest.mark.sanity
def test_create_task_without_add_to_today_goes_to_task_list(app):
    form = open_form(app)
    fill_required(form, 'Backlog task')
    form.locator('input[name=addToToday]').uncheck()
    submit(form)
    expect(app.page.locator('#newDlg')).to_be_hidden()
    expect(app.card('T-012')).to_have_count(0)
    state = json.loads(STATE_FILE.read_text(encoding='utf-8'))
    assert 'T-012' not in state['today'] and 'T-012' not in {x for ids in state['plan'].values() for x in ids}
    row = app.excel()['T-012']
    assert row['Status'] == 'Not Started' and row['Start Date'] is None
    assert row['Comments/Notes'].endswith('Task Created on 09-Dec-2026')
    app.page.locator('#btnAddExisting').click()
    expect(app.page.locator('#available .pickRow[data-id="T-012"]')).to_be_visible()


@pytest.mark.sanity
def test_required_fields_error_is_shown_inside_the_popup(app):
    form = open_form(app)
    submit(form)
    err = form.locator('.formErr')
    expect(err).to_be_visible()
    expect(err).to_have_text('Please fill in the mandatory field(s): Task, Category, Owner, Priority, Source.')
    expect(app.page.locator('#err')).to_be_hidden()
    expect(form.locator('.invalid')).to_have_count(5)
    assert len(app.excel()) == len(df.TASKS)


@pytest.mark.sanity
def test_start_after_due_error_is_shown_inside_the_popup(app):
    form = open_form(app)
    fill_required(form)
    form.locator('input[name=startDate]').fill('2026-12-20')
    form.locator('input[name=dueDate]').fill('2026-12-15')
    submit(form)
    err = form.locator('.formErr')
    expect(err).to_contain_text('must be on or before the Due Date')
    expect(app.page.locator('#err')).to_be_hidden()
    expect(app.page.locator('#newDlg')).to_be_visible()
    assert len(app.excel()) == len(df.TASKS)


def test_due_date_before_today_without_start_date(app):
    form = open_form(app)
    fill_required(form)
    form.locator('input[name=dueDate]').fill('2026-12-01')
    submit(form)
    expect(form.locator('.formErr')).to_contain_text('is before today')


def test_date_pickers_limit_start_and_due(app):
    form = open_form(app)
    form.locator('input[name=startDate]').fill('2026-12-12')
    form.locator('input[name=startDate]').dispatch_event('change')
    expect(form.locator('input[name=dueDate]')).to_have_attribute('min', '2026-12-12')


def test_create_task_with_dependencies(app):
    form = open_form(app)
    fill_required(form, 'Task with dependencies')
    form.locator('.dependencyInput').click()
    form.locator('.dependencyItem[data-id="T-001"]').click()
    form.locator('.dependencyItem[data-id="T-004"]').click()
    form.locator('.depDone').click()
    submit(form)
    expect(app.card('T-012')).to_be_visible()
    assert app.excel()['T-012']['Dependencies'] == 'T-001,T-004'


def test_server_rejects_value_not_in_master_lists(app):
    form = open_form(app)
    fill_required(form)
    form.locator('select[name=category]').evaluate("s=>{s.add(new Option('Not a category'));s.value='Not a category'}")
    submit(form)
    err = form.locator('.formErr')
    expect(err).to_contain_text('is not one of the allowed values')
    expect(err).to_contain_text('Nothing was saved to Excel')
    assert len(app.excel()) == len(df.TASKS)


def test_new_id_follows_the_highest_existing_id(app):
    from openpyxl import load_workbook
    wb = load_workbook(app.workbook); ws = wb[df.SHEET]
    ws.cell(2, 1).value = 'T-040'  # an ID typed by hand, out of sequence
    wb.save(app.workbook)
    app.reload()
    form = open_form(app)
    fill_required(form)
    submit(form)
    expect(app.card('T-041')).to_be_visible()


def test_failed_create_adds_nothing_to_excel(app):
    form = open_form(app)
    fill_required(form)
    app.lock_workbook()
    submit(form)
    err = form.locator('.formErr')
    expect(err).to_contain_text('Nothing was saved to Excel')
    expect(app.page.locator('#newDlg')).to_be_visible()
    assert len(app.excel()) == len(df.TASKS)
    expect(form.locator('button[type=submit]')).to_be_enabled()


def test_long_task_name_is_limited(app):
    form = open_form(app)
    assert form.locator('input[name=task]').get_attribute('maxlength') == '500'
    status, body = app.api({'action': 'new', 'task': 'x' * 501, 'category': 'Delivery', 'owner': 'A', 'priority': 'High', 'source': 'Email'})
    assert status == 400 and 'too long' in body['error']
