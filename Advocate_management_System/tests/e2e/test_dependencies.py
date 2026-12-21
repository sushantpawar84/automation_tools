# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Dependency picker component (shared by Create and Edit): open, search, select, badges, close behaviour."""
import pytest
from playwright.sync_api import expect
import data_factory as df


def picker(app):
    app.page.locator('#btnCreateTask').click()
    root = app.page.locator('#newForm .depField')
    root.locator('.dependencyInput').click()
    expect(root.locator('.dependencyPicker')).to_be_visible()
    return root


@pytest.mark.sanity
def test_select_tasks_shows_badges_and_hidden_value(app):
    root = picker(app)
    expect(root.locator('.dependencyItem')).to_have_count(len(df.OPEN_IDS))
    root.locator('.dependencyItem[data-id="T-002"]').click()
    root.locator('.dependencyItem[data-id="T-003"] input').click(force=True)  # the checkbox itself works too
    expect(root.locator('.depBadge')).to_have_count(2)
    expect(root.locator('.depCount')).to_contain_text('2 selected')
    expect(root.locator('.dependencyItem.selected')).to_have_count(2)
    assert root.locator('input[name=dependencies]').input_value() == 'T-002,T-003'
    root.locator('.dependencyItem[data-id="T-002"]').click()  # click again to unselect
    assert root.locator('input[name=dependencies]').input_value() == 'T-003'


def test_search_by_name_id_or_owner(app):
    root = picker(app)
    root.locator('.dependencyInput').fill('carol')
    expect(root.locator('.dependencyItem')).to_have_count(1)
    expect(root.locator('.dependencyItem')).to_have_attribute('data-id', 'T-004')
    root.locator('.dependencyInput').fill('nothing matches this')
    expect(root.locator('.depItems')).to_contain_text('No matching open tasks.')


def test_done_escape_and_outside_click_close_only_the_list(app):
    root = picker(app)
    root.locator('.depDone').click()
    expect(root.locator('.dependencyPicker')).to_be_hidden()
    root.locator('.dependencyInput').click()
    app.page.keyboard.press('Escape')
    expect(root.locator('.dependencyPicker')).to_be_hidden()
    expect(app.page.locator('#newDlg')).to_be_visible()  # Esc closes the list, not the dialog
    root.locator('.dependencyInput').click()
    app.page.locator('#newDlg .head b').click()
    expect(root.locator('.dependencyPicker')).to_be_hidden()


def test_badge_remove_button(app):
    root = picker(app)
    root.locator('.dependencyItem[data-id="T-001"]').click()
    root.locator('.depBadge button').click()
    expect(root.locator('.depBadge')).to_have_count(0)
    assert root.locator('input[name=dependencies]').input_value() == ''


def test_task_cannot_be_its_own_dependency_in_edit(app):
    app.card('T-001').locator('[data-act="edit"]').click()
    root = app.page.locator('#editForm .depField')
    root.locator('.dependencyInput').click()
    expect(root.locator('.dependencyItem[data-id="T-001"]')).to_have_count(0)
    expect(root.locator('.dependencyItem')).to_have_count(len(df.OPEN_IDS) - 1)


def test_existing_dependencies_are_preselected_in_edit(app):
    app.page.evaluate("openEditTask('T-005')")
    root = app.page.locator('#editForm .depField')
    expect(root.locator('.depBadge')).to_contain_text('T-004 · Update documentation')
