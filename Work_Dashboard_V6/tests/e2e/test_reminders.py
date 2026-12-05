"""Reminder settings: enable, update, disable, validation inside the dialog, and reminders firing at the right moments.
Browser notifications are replaced by a recorder so the tests can see what would be shown."""
import json
from datetime import datetime
import pytest
from playwright.sync_api import expect
from conftest import App

NOTIFY_MOCK = """
  window.__notes=[];
  window.Notification=class{constructor(title,o){window.__notes.push({title,body:(o||{}).body||''})}};
  Notification.permission=window.__perm||'granted';
  Notification.requestPermission=async()=>Notification.permission;"""


def open_app(page, server, perm='granted', clock=None):
    if clock is not None:
        page.clock.install(time=clock)
    page.add_init_script(f"window.__perm='{perm}';" + NOTIFY_MOCK)
    return App(page, server).open()


def open_dialog(app):
    app.page.locator('#btnReminders').click()
    dlg = app.page.locator('#remDlg')
    expect(dlg).to_be_visible()
    return dlg


def notes(app):
    return app.page.evaluate('window.__notes')


def saved(app):
    return json.loads(app.page.evaluate("localStorage.getItem('dashReminders')") or 'null')


@pytest.mark.sanity
def test_enable_update_and_disable_reminders(page, server):
    app = open_app(page, server)
    btn = page.locator('#btnReminders')
    expect(btn).to_have_text('Enable reminders')
    dlg = open_dialog(app)
    expect(dlg.locator('.remNote')).to_contain_text('only on the selected days')
    expect(dlg.locator('.remNote')).to_contain_text('until you update them or turn them off with Disable reminders')
    expect(dlg.locator('#remDisable')).to_be_hidden()
    expect(dlg.locator('#remSave')).to_have_text('Enable reminders')
    # defaults: no repeat, one time 09:00, Mon-Fri
    expect(dlg.locator('#remInterval')).to_have_value('0')
    expect(dlg.locator('#remTimes input')).to_have_value('09:00')
    assert dlg.locator('#remDays input:checked').evaluate_all('e=>e.map(x=>+x.value)') == [1, 2, 3, 4, 5]
    # rule 1-4: interval, several "always remind at" times, chosen days
    dlg.locator('#remInterval').select_option('2')
    dlg.locator('#remAddTime').click()
    dlg.locator('#remTimes input').nth(1).fill('15:30')
    dlg.locator('#remAddTime').click()
    dlg.locator('#remTimes input').nth(2).fill('17:00')
    dlg.locator('#remDays input[value="6"]').check()
    dlg.locator('#remDays input[value="1"]').uncheck()
    dlg.locator('#remSave').click()
    expect(dlg).to_be_hidden()
    r = saved(app)
    assert (r['enabled'], r['interval'], r['times'], r['days']) == (True, 2, ['09:00', '15:30', '17:00'], [2, 3, 4, 5, 6])
    assert notes(app)[-1]['title'] == 'Dashboard reminders enabled'
    # rule 6: button changes and survives a reload
    expect(btn).to_have_text('Update/Disable reminders')
    app.reload()
    expect(btn).to_have_text('Update/Disable reminders')
    # update: dialog is prefilled, Disable is offered
    dlg = open_dialog(app)
    expect(dlg.locator('#remSave')).to_have_text('Update reminders')
    expect(dlg.locator('#remDisable')).to_be_visible()
    expect(dlg.locator('#remInterval')).to_have_value('2')
    expect(dlg.locator('#remTimes input')).to_have_count(3)
    dlg.locator('#remTimes .remTime').nth(1).locator('[data-remove-time]').click()
    dlg.locator('#remInterval').select_option('5')
    dlg.locator('#remSave').click()
    expect(dlg).to_be_hidden()
    assert (saved(app)['interval'], saved(app)['times']) == (5, ['09:00', '17:00'])
    assert notes(app)[-1]['title'] == 'Reminders updated'
    # rule 7: disable -> button says Enable reminders again; settings are kept for next time
    open_dialog(app).locator('#remDisable').click()
    expect(btn).to_have_text('Enable reminders')
    assert saved(app)['enabled'] is False
    dlg = open_dialog(app)
    expect(dlg.locator('#remSave')).to_have_text('Enable reminders')
    expect(dlg.locator('#remInterval')).to_have_value('5')


def test_interval_only_without_fixed_times(page, server):
    app = open_app(page, server)
    dlg = open_dialog(app)
    dlg.locator('#remTimes [data-remove-time]').click()
    expect(dlg.locator('.remNoTimes')).to_be_visible()
    dlg.locator('#remInterval').select_option('1')
    dlg.locator('#remSave').click()
    expect(dlg).to_be_hidden()
    assert (saved(app)['interval'], saved(app)['times']) == (1, [])


@pytest.mark.sanity
def test_validation_errors_are_shown_inside_the_dialog(page, server):
    app = open_app(page, server)
    dlg = open_dialog(app)
    err = dlg.locator('.dlgErr')
    dlg.locator('#remAddTime').click()            # empty time row
    dlg.locator('#remSave').click()
    expect(err).to_contain_text('Enter a time in every')
    expect(dlg.locator('#remTimes input.invalid')).to_have_count(1)
    dlg.locator('#remTimes [data-remove-time]').nth(1).click()
    dlg.locator('#remTimes [data-remove-time]').click()  # nothing to remind about
    dlg.locator('#remSave').click()
    expect(err).to_contain_text('Choose a repeat interval or add at least one')
    dlg.locator('#remInterval').select_option('3')
    for box in dlg.locator('#remDays input').all(): box.set_checked(False)
    dlg.locator('#remSave').click()
    expect(err).to_have_text('Select at least one day.')
    expect(page.locator('#err')).to_be_hidden()
    assert saved(app) is None
    expect(page.locator('#btnReminders')).to_have_text('Enable reminders')


def test_blocked_notifications(page, server):
    app = open_app(page, server, perm='denied')
    dlg = open_dialog(app)
    dlg.locator('#remSave').click()
    expect(dlg.locator('.dlgErr')).to_contain_text('Notifications are blocked')
    assert saved(app) is None


def test_unsupported_browser(page, server):
    page.add_init_script('delete window.Notification')
    app = App(page, server).open()
    dlg = open_dialog(app)
    dlg.locator('#remSave').click()
    expect(dlg.locator('.dlgErr')).to_have_text('Browser notifications are not supported.')


def _configure(app, interval='0', times=('10:00',), days=(3,)):
    dlg = open_dialog(app)
    dlg.locator('#remInterval').select_option(interval)
    dlg.locator('#remTimes [data-remove-time]').click()
    for tm in times:
        dlg.locator('#remAddTime').click()
        dlg.locator('#remTimes input').last.fill(tm)
    for box in dlg.locator('#remDays input').all():
        box.set_checked(int(box.get_attribute('value')) in days)
    dlg.locator('#remSave').click()
    expect(dlg).to_be_hidden()


def reminder_notes(app):
    return [n for n in notes(app) if n['title'] == 'Today work reminder']


@pytest.mark.sanity
def test_reminder_fires_at_the_chosen_time_on_selected_days_only(page, server):
    app = open_app(page, server, clock=datetime(2026, 12, 9, 9, 58, 0))  # Wednesday
    _configure(app, times=('10:00',), days=(3,))
    page.clock.run_for('01:30')
    assert reminder_notes(app) == []
    page.clock.run_for('01:00')                                          # passes 10:00
    fired = reminder_notes(app)
    assert len(fired) == 1 and 'not In Progress' in fired[0]['body']
    page.clock.run_for('02:00')
    assert len(reminder_notes(app)) == 1                                 # once per minute, not every check


def test_reminder_does_not_fire_on_unselected_day(page, server):
    app = open_app(page, server, clock=datetime(2026, 12, 9, 9, 58, 0))  # Wednesday
    _configure(app, times=('10:00',), days=(1, 2))                       # Mon, Tue only
    page.clock.run_for('03:00')
    assert reminder_notes(app) == []


def test_repeating_reminder_every_hour(page, server):
    app = open_app(page, server, clock=datetime(2026, 12, 9, 9, 0, 10))
    _configure(app, interval='1', times=(), days=(3,))
    page.clock.run_for('59:00')
    assert reminder_notes(app) == []
    page.clock.run_for('02:00')                                          # 10:00 - one hour after saving
    assert len(reminder_notes(app)) == 1


def test_disabled_reminders_never_fire(page, server):
    app = open_app(page, server, clock=datetime(2026, 12, 9, 9, 58, 0))
    _configure(app, times=('10:00',), days=(3,))
    open_dialog(app).locator('#remDisable').click()
    page.clock.run_for('03:00')
    assert reminder_notes(app) == []
