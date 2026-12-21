# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""All-status task finder and Today-only filtering."""
import pytest
from playwright.sync_api import expect


@pytest.mark.sanity
def test_finder_includes_closed_tasks_and_combines_filters(app):
    p = app.page
    p.locator('#btnFindTasks').click()
    dlg = p.locator('#taskFinderDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#taskFinderCount')).to_have_text('Showing 11 of 11 tasks in this view')
    expect(dlg.locator('.taskResult[data-id="T-009"]')).to_contain_text('Completed')
    expect(dlg.locator('.taskResult[data-id="T-010"]')).to_contain_text('Cancelled')
    expect(dlg.locator('.taskResult[data-id="T-011"]')).to_contain_text('Closed')

    dlg.locator('#taskFinderCategory').select_option('Delivery')
    dlg.locator('#taskFinderSubCategory').select_option('Release')
    dlg.locator('#taskFinderStatus').select_option('Completed')
    dlg.locator('#taskFinderDateField').select_option('Due Date')
    dlg.locator('#taskFinderFrom').fill('2026-11-01')
    dlg.locator('#taskFinderTo').fill('2026-11-30')

    expect(dlg.locator('#taskFinderCount')).to_have_text('Showing 1 of 11 tasks in this view')
    expect(dlg.locator('.taskResult')).to_have_count(1)
    expect(dlg.locator('.taskResult[data-id="T-009"]')).to_be_visible()


@pytest.mark.sanity
def test_today_filter_uses_only_tasks_on_todays_dashboard(app):
    p = app.page
    p.locator('#btnFilterToday').click()
    dlg = p.locator('#taskFinderDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#taskFinderScope')).to_have_value('today')
    expect(dlg.locator('#taskFinderCount')).to_have_text("Showing 3 of 3 tasks in this view")
    expect(dlg.locator('.taskResult[data-id="T-001"]')).to_be_visible()
    expect(dlg.locator('.taskResult[data-id="T-005"]')).to_have_count(0)

    dlg.locator('#taskFinderStatus').select_option('In Progress')
    expect(dlg.locator('#taskFinderCount')).to_have_text("Showing 1 of 3 tasks in this view")
    expect(dlg.locator('.taskResult[data-id="T-001"]')).to_be_visible()
    expect(dlg.locator('.taskResult[data-id="T-005"]')).to_have_count(0)


def test_finder_works_with_a_server_that_only_sends_open_tasks(app):
    """A dashboard server started before the finder existed sends no all-status list; both entry points must still work."""
    p = app.page

    def without_all_status_list(route):
        response = route.fetch(); body = response.json(); body.pop('tasks', None)
        route.fulfill(response=response, json=body)

    p.route('**/api/tasks*', without_all_status_list)
    app.reload()
    p.locator('#btnFindTasks').click()
    dlg = p.locator('#taskFinderDlg')
    expect(dlg.locator('#taskFinderCount')).to_have_text('Showing 11 of 11 tasks in this view')
    expect(dlg.locator('.taskResult[data-id="T-011"]')).to_contain_text('Closed')
    expect(p.locator('#err')).to_be_hidden()
    dlg.locator('.head button').click()
    p.locator('#btnFilterToday').click()
    expect(dlg.locator('#taskFinderCount')).to_have_text('Showing 3 of 3 tasks in this view')
