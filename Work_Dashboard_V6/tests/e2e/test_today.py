"""Today's list: task cards, Completed, Change Status, Spill to tomorrow, Remove, drag-to-reorder, failed saves."""
import json
from datetime import date
import pytest
from playwright.sync_api import expect
from conftest import STATE_FILE


@pytest.mark.sanity
def test_card_shows_task_details_and_actions(app):
    card = app.card('T-001')
    expect(card.locator('.title')).to_contain_text('Prepare release notes')
    expect(card).to_contain_text('Current status: In Progress')
    expect(card).to_contain_text('Priority: High')
    expect(card).to_contain_text('Due: 2026-12-08')
    expect(card).to_contain_text('Progress: 50%')
    expect(card.locator('.next')).to_contain_text('Draft the summary')
    # Check action buttons by data-act, except 'comments' which is now in meta as metaCommentsLink
    for act in ('complete', 'status', 'edit', 'tomorrow', 'remove'):
        expect(card.locator(f'[data-act="{act}"]')).to_be_visible()
    # Check comments link in meta section
    expect(card.locator('.meta .metaCommentsLink')).to_be_visible()


def test_urgent_and_critical_cards_are_highlighted(app):
    assert 'critical' in app.card('T-003').get_attribute('class')       # Urgent
    assert 'critical' not in app.card('T-002').get_attribute('class')   # Medium


@pytest.mark.sanity
def test_complete_task_removes_card_and_updates_excel(app):
    app.card('T-002').locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    from playwright.sync_api import expect
    expect(dlg).to_be_visible()
    # Save without adding a comment
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-002')).to_have_count(0)
    row = app.excel()['T-002']
    assert row['Status'] == 'Completed'
    assert row['Progress'] in (1, 100)
    assert '[' in (row['Comments/Notes'] or '') and 'Completed' in row['Comments/Notes']


def test_complete_task_with_comment(app):
    from playwright.sync_api import expect
    app.card('T-003').locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    expect(dlg).to_be_visible()
    dlg.locator('#completionComment').fill('Task finished successfully')
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-003')).to_have_count(0)
    row = app.excel()['T-003']
    assert row['Status'] == 'Completed'
    assert 'Task finished successfully' in row['Comments/Notes']
    assert 'Completed' in row['Comments/Notes']


def test_change_status_with_comment(app):
    p = app.page
    app.card('T-002').locator('[data-act="status"]').click()
    dlg = p.locator('#statusDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#statusTask')).to_have_text('Review pull requests')
    expect(dlg.locator('label.current')).to_contain_text('Not Started')
    dlg.locator('input[name=newStatus][value="Waiting"]').check()
    dlg.locator('#statusComment').fill('Waiting for the reviewers')
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-002')).to_contain_text('Current status: Waiting')
    row = app.excel()['T-002']
    assert row['Status'] == 'Waiting'
    assert 'Waiting for the reviewers' in row['Comments/Notes']


def test_change_status_to_closed_removes_from_today(app):
    app.card('T-003').locator('[data-act="status"]').click()
    app.page.locator('#statusDlg input[name=newStatus][value="Cancelled"]').check()
    app.page.locator('#statusDlg button[type=submit]').click()
    expect(app.card('T-003')).to_have_count(0)
    assert app.excel()['T-003']['Status'] == 'Cancelled'


def test_spill_to_tomorrow_plans_next_working_day(app):
    app.card('T-003').locator('[data-act="tomorrow"]').click()
    expect(app.card('T-003')).to_have_count(0)
    state = json.loads(STATE_FILE.read_text(encoding='utf-8'))
    assert 'T-003' in state['plan']['2026-12-10']
    assert app.excel()['T-003']['Start Date'].date() == date(2026, 12, 10)


@pytest.mark.sanity
def test_remove_moves_task_back_to_available(app):
    app.card('T-001').locator('[data-act="remove"]').click()
    expect(app.card('T-001')).to_have_count(0)
    app.page.locator('#btnAddExisting').click()
    expect(app.page.locator('#available .pickRow[data-id="T-001"]')).to_be_visible()
    assert app.excel()['T-001']['Status'] == 'In Progress'  # removing from today does not change Excel


def test_drag_to_reorder_is_saved(app):
    app.card('T-003').drag_to(app.card('T-001'), target_position={'x': 20, 'y': 5})
    app.page.wait_for_function("data.today[0]['Task ID']==='T-003'")
    app.page.wait_for_load_state('networkidle')
    app.reload()
    assert app.today_ids() == ['T-003', 'T-001', 'T-002']


def test_failed_save_shows_error_and_changes_nothing(app):
    before = app.excel()['T-002']
    app.lock_workbook()
    app.card('T-002').locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    from playwright.sync_api import expect
    expect(dlg).to_be_visible()
    # Save without adding a comment
    dlg.locator('button[type=submit]').click()
    # Wait for dialog to close and error to appear
    expect(dlg).not_to_be_visible()
    err = app.page.locator('#err')
    expect(err).to_be_visible()
    expect(err).to_contain_text('Nothing was saved to Excel')
    expect(app.card('T-002')).to_be_visible()
    assert app.excel()['T-002'] == before


def test_save_is_refused_while_another_spreadsheet_app_has_the_workbook_open(app):
    """LibreOffice / OpenOffice keep their own copy of an open workbook and would overwrite our save later."""
    before = app.excel()['T-002']
    lock = app.workbook.parent / f'.~lock.{app.workbook.name}#'
    lock.write_text('ORQESTRA test,host,user,10.12.2026 22:00,file:///', encoding='utf-8')
    try:
        app.card('T-002').locator('[data-act="complete"]').click()
        dlg = app.page.locator('#completeDlg')
        from playwright.sync_api import expect
        expect(dlg).to_be_visible()
        # Save without adding a comment
        dlg.locator('button[type=submit]').click()
        # Wait for dialog to close and error to appear
        expect(dlg).not_to_be_visible()
        err = app.page.locator('#err')
        expect(err).to_contain_text('The workbook is open in LibreOffice / OpenOffice')
        expect(err).to_contain_text(lock.name)
        expect(err).to_contain_text('Nothing was saved to Excel')
        assert app.excel()['T-002'] == before
    finally:
        lock.unlink()
    app.card('T-002').locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    from playwright.sync_api import expect
    expect(dlg).to_be_visible()
    # Save without adding a comment
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-002')).to_have_count(0)
