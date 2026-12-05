"""Workbook setup: Column settings dialog, Select Excel file, Create new Excel (file dialogs are answered by the test hooks)."""
import pytest
from playwright.sync_api import expect
import data_factory as df
from conftest import NEW_WORKBOOK, OTHER_WORKBOOK, COLUMNS


def open_settings(app):
    app.page.locator('#btnColumnSettings').click()
    dlg = app.page.locator('#sheetDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#inspectMsg')).to_contain_text('column headers found in row 1')
    return dlg


@pytest.mark.sanity
def test_column_settings_detects_sheet_and_columns(app):
    dlg = open_settings(app)
    expect(dlg.locator('#selectedFile')).to_have_text(str(app.workbook))
    assert dlg.locator('#taskSheetSelect option').all_inner_texts() == [df.SHEET, 'Master Lists']
    expect(dlg.locator('#headerRowInput')).to_have_value('1')
    expect(dlg.locator('#inspectMsg')).to_have_text(f'{len(COLUMNS)} column headers found in row 1.')
    for sel, header in {'#col_task': 'Task', '#col_status': 'Status', '#col_id': 'Task Id', '#col_start': 'Start Date',
                        '#col_updated': 'Last Update', '#col_notes': 'Comments/Notes'}.items():
        expect(dlg.locator(sel)).to_have_value(header)


def test_column_settings_requires_task_and_status_columns(app):
    dlg = open_settings(app)
    dlg.locator('#col_status').select_option('')
    dlg.locator('#useSheetBtn').click()
    err = dlg.locator('.dlgErr')
    expect(err).to_have_text('Select the Task column and the Status column.')
    expect(app.page.locator('#err')).to_be_hidden()


def test_wrong_header_row_is_reported(app):
    dlg = open_settings(app)
    dlg.locator('#headerRowInput').fill('50')
    dlg.locator('#headerRowInput').dispatch_event('change')
    expect(dlg.locator('#inspectMsg')).to_contain_text('No headers found in row 50')


def test_use_this_worksheet_saves_settings(app):
    dlg = open_settings(app)
    dlg.locator('#useSheetBtn').click()
    expect(dlg).to_be_hidden()
    expect(app.page.locator('#wbSheet')).to_have_text(df.SHEET)
    assert app.today_ids() == df.DEFAULT_TODAY  # same workbook and Task ID column: the Today list is kept


@pytest.mark.sanity
def test_select_another_excel_file(app):
    app.page.locator('#btnSelectFile').click()
    dlg = app.page.locator('#sheetDlg')
    expect(dlg.locator('#selectedFile')).to_have_text(str(OTHER_WORKBOOK))
    expect(dlg.locator('#inspectMsg')).to_contain_text('column headers found')
    dlg.locator('#useSheetBtn').click()
    expect(dlg).to_be_hidden()
    expect(app.page.locator('#wbName')).to_have_text(OTHER_WORKBOOK.name)
    expect(app.page.locator('#cntOpen')).to_have_text('1')
    expect(app.card('X-1')).to_contain_text('Other tracker task')


@pytest.mark.sanity
def test_create_new_excel_with_custom_column_order(app):
    app.page.locator('#btnCreateExcel').click()
    dlg = app.page.locator('#createWbDlg')
    items = dlg.locator('#colOrder li .nm')
    expect(items).to_have_count(len(COLUMNS))
    expect(items.first).to_have_text(COLUMNS[0])
    dlg.locator('#colOrder li').first.locator('[data-move="down"]').click()
    expect(items.nth(0)).to_have_text(COLUMNS[1])
    expect(items.nth(1)).to_have_text(COLUMNS[0])
    dlg.locator('#resetColsBtn').click()
    expect(items.first).to_have_text(COLUMNS[0])
    dlg.locator('#colOrder li').first.locator('[data-move="down"]').click()
    dlg.locator('#createWbBtn').click()
    expect(dlg).to_be_hidden()
    expect(app.page.locator('#wbName')).to_have_text(NEW_WORKBOOK.name)
    expect(app.page.locator('#today')).to_contain_text('No tasks selected for today.')
    from openpyxl import load_workbook
    wb = load_workbook(NEW_WORKBOOK)
    assert wb.sheetnames == [df.SHEET, 'Master Lists']
    headers = [c.value for c in wb[df.SHEET][1]][:2]
    assert headers == [COLUMNS[1], COLUMNS[0]]


def test_move_buttons_are_disabled_at_the_ends(app):
    app.page.locator('#btnCreateExcel').click()
    rows = app.page.locator('#colOrder li')
    expect(rows.first.locator('[data-move="up"]')).to_be_disabled()
    expect(rows.last.locator('[data-move="down"]')).to_be_disabled()
