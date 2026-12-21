# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""'Add existing task(s)' dialog: single add, multi-select add, search, select all, clear."""
import pytest
from playwright.sync_api import expect
import data_factory as df

AVAILABLE = [i for i in df.OPEN_IDS if i not in df.DEFAULT_TODAY]


def open_dialog(app):
    app.page.locator('#btnAddExisting').click()
    dlg = app.page.locator('#listDlg')
    expect(dlg).to_be_visible()
    return dlg


@pytest.mark.sanity
def test_lists_every_open_task_not_on_today(app):
    dlg = open_dialog(app)
    ids = dlg.locator('#available .pickRow').evaluate_all('rows => rows.map(r => r.dataset.id)')
    assert sorted(ids) == sorted(AVAILABLE)
    expect(dlg.locator('#addSelBtn')).to_be_disabled()
    expect(dlg.locator('#addSelBtn')).to_have_text('Add selected (0)')


@pytest.mark.sanity
def test_add_single_task(app):
    dlg = open_dialog(app)
    dlg.locator('#available .pickRow[data-id="T-004"] .btn').click()
    expect(app.card('T-004')).to_be_visible()
    expect(dlg.locator('#available .pickRow[data-id="T-004"]')).to_have_count(0)
    assert app.excel()['T-004']['Start Date'].date() == df.TODAY


@pytest.mark.sanity
def test_add_multiple_selected_tasks(app):
    dlg = open_dialog(app)
    dlg.locator('.pickRow[data-id="T-004"] .taskChk').check()
    dlg.locator('.pickRow[data-id="T-006"] .pickTitle').click()  # clicking the row ticks it too
    expect(dlg.locator('#addSelBtn')).to_have_text('Add selected (2)')
    dlg.locator('#addSelBtn').click()
    expect(dlg).to_be_hidden()
    expect(app.card('T-004')).to_be_visible()
    expect(app.card('T-006')).to_be_visible()
    assert set(app.today_ids()[-2:]) == {'T-004', 'T-006'}


def test_search_select_all_and_clear(app):
    dlg = open_dialog(app)
    dlg.locator('#availFilter').fill('critical')
    visible = dlg.locator('#available .pickRow:visible')
    expect(visible).to_have_count(1)
    expect(visible).to_have_attribute('data-id', 'T-005')
    dlg.locator('#availAll').check()
    expect(dlg.locator('#addSelBtn')).to_have_text('Add selected (1)')
    dlg.locator('#availFilter').fill('')
    expect(dlg.locator('#available .pickRow:visible')).to_have_count(len(AVAILABLE))
    dlg.locator('#availAll').check()
    expect(dlg.locator('#addSelBtn')).to_have_text(f'Add selected ({len(AVAILABLE)})')
    dlg.locator('#availClear').click()
    expect(dlg.locator('#addSelBtn')).to_be_disabled()
    expect(dlg.locator('.taskChk:checked')).to_have_count(0)


def test_failed_add_shows_error_inside_the_dialog(app):
    dlg = open_dialog(app)
    app.lock_workbook()
    dlg.locator('.pickRow[data-id="T-004"] .taskChk').check()
    dlg.locator('#addSelBtn').click()
    err = dlg.locator('.dlgErr')
    expect(err).to_be_visible()
    expect(err).to_contain_text('Nothing was saved to Excel')
    expect(app.page.locator('#err')).to_be_hidden()
    expect(app.card('T-004')).to_have_count(0)
