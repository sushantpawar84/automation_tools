# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Day arrows on the dashboard: < > switch the dashboard between today and the planned days of the week."""
import json
from datetime import date
import pytest
from playwright.sync_api import expect
from conftest import STATE_FILE, write_state

THURSDAY, FRIDAY, LAST = '2026-12-10', '2026-12-11', '2026-12-15'


def plan():
    return json.loads(STATE_FILE.read_text(encoding='utf-8'))['plan']


def go_to(app, day):
    while app.page.locator('#dayLabel').get_attribute('data-day') != day:
        app.page.locator('#dayNext').click()


@pytest.mark.sanity
def test_arrows_show_the_dashboard_of_the_next_and_previous_day(app):
    write_state(plan={THURSDAY: ['T-004', 'T-005']})
    app.reload()
    p = app.page
    expect(p.locator('#dayLabel')).to_contain_text('Today')
    expect(p.locator('#dayPrev')).to_be_disabled()
    p.locator('#dayNext').click()
    expect(p.locator('#dayLabel')).to_have_attribute('data-day', THURSDAY)
    expect(p.locator('#dayLabel')).not_to_contain_text('Today')
    expect(p.locator('#dayPrev')).to_be_enabled()
    assert app.today_ids() == ['T-004', 'T-005']
    expect(app.card('T-004').locator('[data-act="tomorrow"]')).to_have_count(0)  # spill only applies to today
    p.locator('#dayNext').click()
    expect(p.locator('#today')).to_contain_text('No tasks planned for this day yet.')
    go_to(app, LAST)
    expect(p.locator('#dayNext')).to_be_disabled()
    for _ in range(6):
        p.locator('#dayPrev').click()
    expect(p.locator('#dayLabel')).to_contain_text('Today')
    assert app.today_ids() == ['T-001', 'T-002', 'T-003']


def test_add_existing_task_to_the_viewed_day(app):
    go_to(app, FRIDAY)
    app.page.locator('#btnAddExisting').click()
    app.page.locator('#available .pickRow[data-id="T-004"] .pickActions .btn').click()
    app.wait_idle()
    assert plan()[FRIDAY] == ['T-004']
    assert app.excel()['T-004']['Start Date'].date() == date(2026, 12, 11)
    app.page.locator('#listDlg').evaluate('d => d.close()')
    expect(app.card('T-004')).to_be_visible()
    assert 'T-004' not in json.loads(STATE_FILE.read_text(encoding='utf-8'))['today']


def test_remove_from_a_planned_day(app):
    write_state(plan={FRIDAY: ['T-004', 'T-006']})
    app.reload()
    go_to(app, FRIDAY)
    app.card('T-004').locator('[data-act="remove"]').click()
    expect(app.card('T-004')).to_have_count(0)
    assert plan()[FRIDAY] == ['T-006']


def test_create_task_while_viewing_another_day_plans_it_for_that_day(app):
    go_to(app, FRIDAY)
    app.page.locator('#btnCreateTask').click()
    form = app.page.locator('#newForm')
    expect(form.locator('.checkRow')).not_to_contain_text("Today's")
    expect(form.locator('input[name=addToToday]')).to_be_checked()
    form.locator('input[name=task]').fill('Friday task')
    form.locator('select[name=category]').select_option('Delivery')
    form.locator('input[name=owner]').fill('Alice')
    form.locator('select[name=priority]').select_option('High')
    form.locator('select[name=source]').select_option('Email')
    form.locator('button[type=submit]').click()
    expect(app.page.locator('#newDlg')).to_be_hidden()
    expect(app.card('T-012')).to_be_visible()
    assert plan()[FRIDAY] == ['T-012']
    assert 'T-012' not in json.loads(STATE_FILE.read_text(encoding='utf-8'))['today']
