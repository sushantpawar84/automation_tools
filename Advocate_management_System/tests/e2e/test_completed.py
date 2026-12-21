# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Completed / Closed / Cancelled tasks dialog."""
import pytest
from playwright.sync_api import expect
import data_factory as df


@pytest.mark.sanity
def test_lists_every_closed_task_with_details(app):
    app.page.locator('#btnCompleted').click()
    dlg = app.page.locator('#completedDlg')
    expect(dlg).to_be_visible()
    cards = dlg.locator('#completedList .card[data-id]')
    expect(cards).to_have_count(len(df.CLOSED_IDS))
    done = dlg.locator('.card[data-id="T-009"]')
    expect(done).to_contain_text('Old migration')
    expect(done).to_contain_text('Completed')
    expect(done).to_contain_text('Priority: High')
    expect(done).to_contain_text('Done in November')
    expect(dlg.locator('.card[data-id="T-010"]')).to_contain_text('Cancelled')
    expect(dlg.locator('.card[data-id="T-011"]')).to_contain_text('Closed')


def test_newly_completed_task_appears(app):
    app.card('T-002').locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    from playwright.sync_api import expect
    expect(dlg).to_be_visible()
    # Save without adding a comment
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-002')).to_have_count(0)
    app.page.locator('#btnCompleted').click()
    expect(app.page.locator('#completedList .card[data-id="T-002"]')).to_contain_text('Review pull requests')


@pytest.mark.sanity
def test_search_filters_the_completed_list(app):
    app.page.locator('#btnCompleted').click()
    dlg = app.page.locator('#completedDlg')
    total = len(df.CLOSED_IDS)
    expect(dlg.locator('#completedCount')).to_have_text(f'Showing {total} of {total}')
    dlg.locator('#completedFilter').fill('migration')  # task name
    expect(dlg.locator('.card[data-id]:visible')).to_have_count(1)
    expect(dlg.locator('.card[data-id]:visible')).to_have_attribute('data-id', 'T-009')
    expect(dlg.locator('#completedCount')).to_have_text(f'Showing 1 of {total}')
    dlg.locator('#completedFilter').fill('t-011')  # ID, case-insensitive
    expect(dlg.locator('.card[data-id]:visible')).to_have_attribute('data-id', 'T-011')
    dlg.locator('#completedFilter').fill('root cause')  # notes
    expect(dlg.locator('.card[data-id]:visible')).to_have_attribute('data-id', 'T-011')
    dlg.locator('#completedFilter').fill('cancelled')  # status
    expect(dlg.locator('.card[data-id]:visible')).to_have_attribute('data-id', 'T-010')


def test_search_without_matches_and_reset_on_reopen(app):
    app.page.locator('#btnCompleted').click()
    dlg = app.page.locator('#completedDlg')
    dlg.locator('#completedFilter').fill('nothing matches this')
    expect(dlg.locator('.card[data-id]:visible')).to_have_count(0)
    expect(dlg.locator('#completedNoMatch')).to_have_text('No completed tasks match your search.')
    dlg.locator('button', has_text='Close').click()
    app.page.locator('#btnCompleted').click()
    expect(dlg.locator('#completedFilter')).to_have_value('')
    expect(dlg.locator('.card[data-id]:visible')).to_have_count(len(df.CLOSED_IDS))
    expect(dlg.locator('#completedNoMatch')).to_be_hidden()
