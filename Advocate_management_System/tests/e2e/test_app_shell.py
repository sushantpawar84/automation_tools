# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Page shell: loading, sidebar, footer, refresh, missing workbook, security of the web server and HTML escaping."""
import urllib.error, urllib.request
import pytest
from playwright.sync_api import expect
import data_factory as df
from conftest import write_config, RUN_DIR


@pytest.mark.sanity
def test_dashboard_loads_with_sidebar_counts_and_footer(app):
    p = app.page
    expect(p.locator('h1')).to_have_text('ACMS')
    expect(p.locator('#wbName')).to_have_text('tracker.xlsx')
    expect(p.locator('#wbSheet')).to_have_text(df.SHEET)
    expect(p.locator('#wbStatus')).to_have_text('Status')
    expect(p.locator('#wbHeader')).to_have_text('1')
    expect(p.locator('#wbMode')).to_have_text('Excel file')
    expect(p.locator('#cntToday')).to_have_text(str(len(df.DEFAULT_TODAY)))
    expect(p.locator('#cntOpen')).to_have_text(str(len(df.OPEN_IDS)))
    assert app.today_ids() == df.DEFAULT_TODAY
    expect(p.locator('footer.credit')).to_contain_text('Sushant Singh Pawar')
    expect(p.locator('footer.credit')).to_contain_text('ACMS')
    expect(p.locator('footer.credit')).to_contain_text('Advocate Client Management System')
    assert p.locator('#btnRefresh').evaluate("el => el.closest('header') !== null")
    assert p.locator('#btnRefreshBottom').evaluate("el => el.closest('footer') !== null")
    links = [p.locator(selector).bounding_box() for selector in ('#btnFindTasks', '#btnRefresh', '#btnReminders')]
    language = p.locator('#langSelect').bounding_box()
    footer_button = p.locator('#btnRefreshBottom').bounding_box()
    footer = p.locator('footer.credit').bounding_box()
    assert max(box['y'] for box in links) - min(box['y'] for box in links) < 3
    assert language['y'] > max(box['y'] + box['height'] for box in links)
    assert footer_button['x'] + footer_button['width'] > footer['x'] + footer['width'] - 25
    expect(p.locator('#err')).to_be_hidden()


def test_refresh_picks_up_changes_made_in_excel(app):
    from openpyxl import load_workbook
    wb = load_workbook(app.workbook); ws = wb[df.SHEET]
    for row in ws.iter_rows(min_row=2):
        if row[0].value == 'T-002': row[1].value = 'Review pull requests (edited in Excel)'
    wb.save(app.workbook)
    app.page.locator('#btnRefresh').click()
    expect(app.card('T-002')).to_contain_text('Review pull requests (edited in Excel)')
    for row in ws.iter_rows(min_row=2):
        if row[0].value == 'T-002': row[1].value = 'Review pull requests (refreshed from footer)'
    wb.save(app.workbook)
    app.page.locator('#btnRefreshBottom').click()
    expect(app.card('T-002')).to_contain_text('Review pull requests (refreshed from footer)')


def test_missing_workbook_shows_how_to_fix(page, server):
    write_config(RUN_DIR / 'does_not_exist.xlsx')
    page.goto(server + '/')
    err = page.locator('#err')
    expect(err).to_be_visible()
    expect(err).to_contain_text('Workbook not found')
    expect(err).to_contain_text('Select Excel file')


def test_task_text_is_escaped_not_rendered_as_html(app):
    app.page.locator('#btnAddExisting').click()
    row = app.page.locator('#available .pickRow[data-id="T-007"]')
    expect(row.locator('.pickTitle')).to_have_text('Security review <b>bold</b> & "quotes"')
    assert row.locator('.pickTitle b').count() == 0


@pytest.mark.sanity
@pytest.mark.parametrize('path', ['/dashboard_config.json', '/today_state.json', '/today_dashboard.py', '/dashboard/server.py',
                                  '/My_Task_Tracker_sample.xlsx', '/css/', '/../today_state.json', '/%2e%2e/dashboard_config.json'])
def test_server_exposes_only_the_web_page(server, path):
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(server + path)
    assert e.value.code == 404


def test_old_page_address_redirects(server):
    r = urllib.request.urlopen(server + '/today_dashboard.html')
    assert r.status == 200 and r.url.rstrip('/') == server
