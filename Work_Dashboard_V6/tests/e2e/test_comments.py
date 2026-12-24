"""Task comments: viewing existing comments and adding completion comments."""
import pytest
from playwright.sync_api import expect
from conftest import STATE_FILE


def open_dialog(app):
    app.page.locator('#btnAddExisting').click()
    return app.page.locator('#listDlg')


@pytest.mark.sanity
def test_view_comments_link_in_today_tasks(app):
    card = app.card('T-001')
    expect(card.locator('.meta .metaCommentsLink')).to_be_visible()


@pytest.mark.sanity
def test_view_comments_link_in_available_tasks(app):
    dlg = open_dialog(app)
    pickRow = dlg.locator('#available .pickRow[data-id="T-004"]')
    expect(pickRow.locator('.iconComments')).to_be_visible()


def test_view_comments_link_in_completed_tasks(app):
    app.page.locator('#btnCompleted').click()
    dlg = app.page.locator('#completedDlg')
    expect(dlg).to_be_visible()
    # Should have at least one task with a View comments link
    expect(dlg.locator('.metaCommentsLink').first).to_be_visible()


def test_view_comments_link_in_planner(app):
    app.page.locator('#btnPlanWeek').click()
    dlg = app.page.locator('#planDlg')
    expect(dlg).to_be_visible()
    # Should have View comments link in planner (now icon button)
    expect(dlg.locator('.bar .iconComments').first).to_be_visible()


@pytest.mark.sanity
def test_complete_task_with_comment_dialog(app):
    card = app.card('T-002')
    card.locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#completeTaskTitle')).to_contain_text('Review pull requests')


def test_complete_task_with_comment_text(app):
    card = app.card('T-003')
    card.locator('[data-act="complete"]').click()
    dlg = app.page.locator('#completeDlg')
    expect(dlg).to_be_visible()
    dlg.locator('#completionComment').fill('Finished all requirements')
    dlg.locator('button[type=submit]').click()
    expect(app.card('T-003')).to_have_count(0)
    row = app.excel()['T-003']
    assert row['Status'] == 'Completed'
    assert 'Finished all requirements' in row['Comments/Notes']


def test_view_comments_dialog_opens(app):
    card = app.card('T-001')
    card.locator('.meta .metaCommentsLink').click()
    dlg = app.page.locator('#commentsDlg')
    expect(dlg).to_be_visible()
    expect(dlg.locator('#commentTaskTitle')).to_contain_text('Prepare release notes')


@pytest.mark.sanity
def test_comment_status_is_black_only_in_classic_theme(app):
    p = app.page
    card = app.card('T-002')
    card.locator('[data-act="status"]').click()
    p.locator('#statusDlg input[name=newStatus][value="Waiting"]').check()
    p.locator('#statusComment').fill('Waiting for review')
    p.locator('#statusDlg button[type=submit]').click()
    expect(card).to_contain_text('Current status: Waiting')
    card_status_color = card.locator('.status').evaluate('el=>getComputedStyle(el).color')

    for theme in ('classic', 'dark', 'retro', 'minecraft', 'beach', 'feel', 'gaming', 'classic'):
        p.locator('#themeSelect').select_option(theme)
        card.locator('.metaCommentsLink').click()
        status = p.locator('#commentsDlg .commentMeta .status')
        expect(status).to_have_text('Waiting')
        expect(status).to_have_css('color', 'rgb(0, 0, 0)' if theme == 'classic' else 'rgb(255, 255, 255)')
        p.locator('#commentsDlg .head button').click()
        if theme == 'classic':
            expect(card.locator('.status')).to_have_css('color', card_status_color)


def test_view_comments_shows_no_comments_message(app):
    # T-001 may not have comments, so check the message
    card = app.card('T-001')
    card.locator('.meta .metaCommentsLink').click()
    dlg = app.page.locator('#commentsDlg')
    # Either shows comments or no comments message
    hasComments = dlg.locator('.commentEntry').count() > 0
    if not hasComments:
        expect(dlg.locator('.noComments')).to_be_visible()
