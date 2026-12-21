# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""ACMS modules: module switcher, clients / Client 360, cases + timeline, hearings + post-hearing workflow, documents
(link, preview, text, templates), fees, communications approval, calendar / reminders, portal, reports, AI assistant,
administration, roles / sign-in and the local-only API guard. Everything is stored in the test workbook."""
import json, re, urllib.error, urllib.request, zipfile
import pytest
from playwright.sync_api import expect
from conftest import PICKED_DOC, DOCS_DIR, RUN_DIR
import data_factory as df

TODAY = df.TODAY.isoformat()  # 2026-12-09


def seed(app):
    """One client with a shared case and a hearing today; returns (client id, case id, hearing id)."""
    cl = app.save('clients', {'clientType': 'Individual', 'name': 'Ramesh Kumar', 'phone': '+91 98200 11111',
                              'email': 'ramesh@example.com', 'portalAccess': 'Yes'})
    cs = app.save('cases', {'clientId': cl, 'title': 'Ramesh v. State', 'category': 'Writ Petition', 'stage': 'Filing',
                            'status': 'Open', 'court': 'High Court', 'caseNumber': 'WP 12/2026', 'shared': 'Yes',
                            'oppositeParty': 'State of Maharashtra'})
    hr = app.save('hearings', {'caseId': cs, 'date': TODAY, 'time': '10:30', 'purpose': 'Admission', 'itemNo': '7',
                               'listingVerified': 'Yes'})
    return cl, cs, hr


@pytest.fixture
def acms(page, server):
    from conftest import App
    return App(page, server)


# ------------------------------------------------------------------------------------------------ shell / navigation
@pytest.mark.sanity
def test_module_dropdown_next_to_language_switches_views(acms):
    p = acms.open_acms('dashboard').page
    expect(p.locator('h1')).to_have_text('ACMS')
    expect(p.locator('.tagline')).to_have_text('Advocate Client Management System')
    expect(p.locator('#acmsView')).to_be_visible()
    expect(p.locator('#kpi_cases')).to_be_visible()
    expect(p.locator('.layout')).to_be_hidden()
    module, lang = p.locator('#moduleSelect').bounding_box(), p.locator('#langSelect').bounding_box()
    assert abs(module['y'] - lang['y']) < 4 and module['x'] < lang['x']  # same row, just before the language selector
    labels = p.locator('#moduleSelect option').all_text_contents()
    assert labels == ['Dashboard', 'Clients', 'Cases', 'Hearings', 'Calendar', 'Tasks & Activities', 'Documents', 'Fees & Payments',
                      'Communications', 'Client Portal', 'Reports', 'AI Assistant', 'Administration']
    acms.module('tasks')
    expect(p.locator('#btnCreateTask')).to_be_visible()
    expect(p.locator('#acmsView')).to_be_hidden()
    assert p.evaluate('location.hash') == '#tasks'
    acms.module('clients')
    expect(p.locator('#acmsTabs h2')).to_have_text('Clients')
    p.reload(); p.wait_for_function('A.data')
    expect(p.locator('#moduleSelect')).to_have_value('clients')  # remembered


# ------------------------------------------------------------------------------------------------ clients / cases
@pytest.mark.sanity
def test_add_client_then_case_from_client_360_saved_to_excel(acms):
    p = acms.open_acms('clients').page
    p.locator('#clientList [data-add]').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('select[name=clientType]').select_option('Individual')
    form.locator('input[name=name]').fill('Sunita Rao')
    form.locator('input[name=phone]').fill('+91 99000 12345')
    form.locator('select[name=conflictCheck]').select_option('Cleared')
    form.locator('button[type=submit]').click()
    dlg = p.locator('dialog.acmsDlg .c360')
    expect(dlg).to_contain_text('Sunita Rao')  # Client 360 opens for the new client
    dlg.get_by_role('button', name='Create case').click()
    form = p.locator('dialog.acmsDlg form').last
    expect(form.locator('select[name=clientId]')).to_have_value('CL-0001')
    form.locator('input[name=title]').fill('Rao v. Builder')
    form.locator('select[name=category]').select_option('Consumer')
    form.locator('button[type=submit]').click()
    expect(p.locator('dialog.acmsDlg .caseView')).to_contain_text('Rao v. Builder')
    clients, cases = acms.sheet('Clients'), acms.sheet('Cases')
    assert clients[0]['Client ID'] == 'CL-0001' and clients[0]['Name'] == 'Sunita Rao' and clients[0]['Conflict Check'] == 'Cleared'
    assert cases[0]['Case ID'] == 'CS-0001' and cases[0]['Client ID'] == 'CL-0001'
    assert cases[0]['Status'] == 'Open' and cases[0]['Stage'] == 'Consultation'  # defaults
    timeline = acms.sheet('Case Timeline')
    assert timeline[0]['Action'] == 'Case created' and timeline[0]['Case ID'] == 'CS-0001'
    audit = acms.sheet('Audit Log')
    assert [(a['Action'], a['Record ID']) for a in audit[:2]] == [('Create', 'CL-0001'), ('Create', 'CS-0001')]
    assert 'ACMS Lists' in __import__('openpyxl').load_workbook(acms.workbook).sheetnames


def test_validation_errors_stay_in_the_dialog_and_nothing_is_saved(acms):
    p = acms.open_acms('clients').page
    p.locator('#clientList [data-add]').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('Please fill in')
    form.locator('select[name=clientType]').select_option('Business')
    form.locator('input[name=name]').fill('Acme Traders')
    form.locator('input[name=email]').fill('not-an-email')
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('Email: enter a valid email address.')
    expect(form.locator('.formErr')).to_contain_text('Nothing was saved')
    assert acms.sheet('Clients') == []
    status, body = acms.api({'action': 'acms.save', 'entity': 'cases', 'values': {'clientId': 'CL-9999', 'title': 'x',
                             'category': 'Civil', 'stage': 'Filing', 'status': 'Open'}})
    assert status == 400 and 'CL-9999 does not exist' in body['error']
    status, body = acms.api({'action': 'acms.save', 'entity': 'clients', 'values': {'clientType': 'Alien', 'name': 'x'}})
    assert status == 400 and '"Alien" is not in the list' in body['error']


def test_case_stage_change_is_on_the_timeline_and_audited(acms):
    cl, cs, _ = seed(acms)
    acms.save('cases', {'stage': 'Proceedings'}, cs)
    actions = [t['Action'] for t in acms.sheet('Case Timeline')]
    assert 'Stage changed: Filing -> Proceedings' in actions
    audit = [a for a in acms.sheet('Audit Log') if a['Action'] == 'Update' and a['Record ID'] == cs]
    assert audit and audit[-1]['Field'] == 'Stage' and audit[-1]['Old Value'] == 'Filing' and audit[-1]['New Value'] == 'Proceedings'
    p = acms.open_acms('cases').page
    p.locator('.aTab[data-tab="timeline"]').click()
    p.locator('.aPick select').select_option(cs)
    expect(p.locator('.aTimeline')).to_contain_text('Stage changed: Filing -> Proceedings')


def test_archive_and_restore_client(acms):
    cl, _, _ = seed(acms)
    assert acms.api({'action': 'acms.archive', 'entity': 'clients', 'id': cl})[0] == 200
    p = acms.open_acms('clients').page
    expect(p.locator('#clientList tbody tr')).to_have_count(0)
    p.locator('#clientList [data-archived]').check()
    expect(p.locator('#clientList tbody tr.arch')).to_have_count(1)
    assert acms.sheet('Clients')[0]['Archived'] == 'Yes'
    assert acms.api({'action': 'acms.archive', 'entity': 'clients', 'id': cl, 'restore': True})[0] == 200
    assert acms.sheet('Clients')[0]['Archived'] == 'No'


# ------------------------------------------------------------------------------------------------ hearings
@pytest.mark.sanity
def test_hearing_outcome_schedules_next_hearing_and_creates_confirmed_tasks(acms):
    cl, cs, hr = seed(acms)
    p = acms.open_acms('hearings').page
    row = p.locator(f'#hearingList tr[data-id="{hr}"]')
    expect(row).to_contain_text('Ramesh v. State')
    row.get_by_role('button', name='Record outcome').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('select[name=status]').select_option('Adjourned')
    form.locator('input[name=nextDate]').fill('2027-01-12')
    form.locator('input[name=nextPurpose]').fill('Final hearing')
    form.locator('textarea[name=outcome]').fill('Respondent directed to file reply affidavit within four weeks.')
    form.locator('button[type=submit]').click()
    box = p.locator('dialog.acmsDlg .aSuggest')
    expect(box.locator('.aOk')).to_contain_text('Next hearing HR-0002 was scheduled')
    expect(box.locator('input[name=task0]')).to_have_value('File reply affidavit')
    expect(box.locator('input[name=due0]')).to_have_value('2027-01-06')  # four weeks after the hearing
    expect(box).to_contain_text('within four weeks')  # source passage shown
    box.get_by_role('button', name='Create selected tasks').click()
    expect(p.locator('dialog.acmsDlg')).to_have_count(0)
    hearings = {h['Hearing ID']: h for h in acms.sheet('Hearings')}
    assert hearings[hr]['Status'] == 'Adjourned' and hearings[hr]['Next Date'].date().isoformat() == '2027-01-12'
    assert hearings['HR-0002']['Status'] == 'Scheduled' and hearings['HR-0002']['Purpose'] == 'Final hearing'
    assert acms.sheet('Cases')[0]['Next Hearing'].date().isoformat() == '2027-01-12'
    task = [t for t in acms.excel().values() if t['Task'] == 'File reply affidavit'][0]
    assert task['Case ID'] == cs and task['Client ID'] == cl and task['Due Date'].date().isoformat() == '2027-01-06'


def test_outcome_needs_a_real_status_and_a_later_next_date(acms):
    _, _, hr = seed(acms)
    status, body = acms.api({'action': 'acms.outcome', 'hearingId': hr, 'status': 'Scheduled'})
    assert status == 400 and 'Choose what happened' in body['error']
    status, body = acms.api({'action': 'acms.outcome', 'hearingId': hr, 'status': 'Adjourned', 'nextDate': '2026-12-01'})
    assert status == 400 and 'after the hearing date' in body['error']
    assert len(acms.sheet('Hearings')) == 1


def test_cause_list_shows_verified_listing_and_dashboard_flags_missing_outcomes(acms):
    cl, cs, hr = seed(acms)
    acms.save('hearings', {'caseId': cs, 'date': '2026-12-01', 'purpose': 'Notice', 'itemNo': '3'})  # past, no outcome
    p = acms.open_acms('hearings').page
    p.locator('.aTab[data-tab="causeList"]').click()
    table = p.locator('#causeList table')
    expect(table).to_contain_text('WP 12/2026')
    expect(table).to_contain_text('Ramesh Kumar v. State of Maharashtra')
    expect(table.locator('tbody tr td').first).to_have_text('7')
    acms.module('dashboard')
    expect(p.locator('#briefing')).to_contain_text('Ramesh v. State - Admission')
    expect(p.locator('.warnPanel')).to_contain_text('Hearing outcome not recorded')
    expect(p.locator('#kpi_hearings b')).to_have_text('1')


# ------------------------------------------------------------------------------------------------ documents
@pytest.mark.sanity
def test_link_document_preview_extract_text_and_search(acms):
    cl, cs, _ = seed(acms)
    p = acms.open_acms('documents').page
    p.locator('#docList [data-add]').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('[data-browse]').click()
    expect(form.locator('input[name=filePath]')).to_have_value(str(PICKED_DOC))
    expect(form.locator('input[name=title]')).to_have_value('picked_order')
    form.locator('select[name=category]').select_option('Court Order')
    form.locator('select[name=caseId]').select_option(cs)
    form.locator('button[type=submit]').click()
    expect(p.locator('dialog.acmsDlg')).to_have_count(0)
    expect(p.locator('#docList tbody tr')).to_have_count(1)
    doc = acms.sheet('Documents')[0]
    assert doc['Document ID'] == 'DC-0001' and doc['File Path'] == str(PICKED_DOC) and doc['Client ID'] == cl and doc['Version'] == 1
    status, ctype, body = acms.get('/api/acms/file?id=DC-0001')
    assert status == 200 and ctype.startswith('text/plain') and b'written statement' in body
    assert any(a['Action'] == 'View' and a['Record ID'] == 'DC-0001' for a in acms.sheet('Audit Log'))
    status, body = acms.api({'action': 'acms.docText', 'id': 'DC-0001'})
    assert status == 200 and 'written statement within 30 days' in body['text']
    status, body = acms.api({'action': 'acms.ai', 'op': 'search', 'query': 'written statement'})
    assert body['results'][0]['documentId'] == 'DC-0001'
    status, body = acms.api({'action': 'acms.ai', 'op': 'extract', 'documentId': 'DC-0001', 'base': TODAY})
    assert body['tasks'][0]['task'] == 'File written statement' and body['tasks'][0]['dueDate'] == '2027-01-08'
    assert body['dates'][0]['date'] == TODAY and body['dates'][0]['source']  # with source passage


def test_new_version_and_missing_file_is_refused(acms):
    seed(acms)
    v2 = DOCS_DIR / 'order_v2.txt'; v2.write_text('Second version', encoding='utf-8')
    d1 = acms.save('documents', {'title': 'Order', 'category': 'Court Order', 'filePath': str(PICKED_DOC)})
    d2 = acms.save('documents', {'title': 'Order', 'category': 'Court Order', 'filePath': str(v2), 'previousVersion': d1})
    assert [d['Version'] for d in acms.sheet('Documents')] == [1, 2]
    status, body = acms.api({'action': 'acms.save', 'entity': 'documents', 'values': {'title': 'x', 'category': 'Other',
                             'filePath': str(DOCS_DIR / 'missing.pdf')}})
    assert status == 400 and 'The file was not found' in body['error']
    assert acms.get('/api/acms/file?id=DC-9999')[0] == 400
    status, body = acms.api({'action': 'acms.ai', 'op': 'compare', 'a': d1, 'b': d2})
    assert status == 200 and body['changes']


@pytest.mark.sanity
def test_missing_document_relinks_renamed_file_without_losing_record(acms):
    cl, cs, _ = seed(acms)
    original = DOCS_DIR / 'original_order.txt'
    original.write_text('The original order text.', encoding='utf-8')
    doc = acms.save('documents', {'title': 'original_order', 'category': 'Court Order',
                                 'caseId': cs, 'filePath': str(original)})
    p = acms.open_acms('documents').page
    p.locator(f'#docList tr[data-id="{doc}"]').click()
    expect(p.locator('.aFileStatus')).to_contain_text('File available')
    original.replace(PICKED_DOC)
    p.get_by_role('link', name='Download', exact=True).click()
    expect(p.locator('.aFileStatus')).to_contain_text('The file was not found')
    p.locator('[data-locate]').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('[data-browse]').click()
    expect(form.locator('input[name=filePath]')).to_have_value(str(PICKED_DOC))
    form.locator('button[type=submit]').click()
    expect(p.locator('.aFileStatus')).to_contain_text('File available')
    expect(p.locator('.aFileStatus')).to_contain_text(PICKED_DOC.name)
    records = acms.sheet('Documents')
    assert len(records) == 1
    assert records[0]['Document ID'] == doc and records[0]['Version'] == 1
    assert records[0]['Case ID'] == cs and records[0]['Client ID'] == cl
    assert records[0]['File Path'] == str(PICKED_DOC) and records[0]['Title'] == 'picked_order'
    assert acms.get('/api/acms/file?id=' + doc)[2] == b'The original order text.'
    assert any(r['Record ID'] == doc and r['Field'] == 'File Path' and r['Action'] == 'Update'
               for r in acms.sheet('Audit Log'))


def test_document_relink_rejects_missing_replacement_and_keeps_custom_title(acms):
    cl, cs, _ = seed(acms)
    doc = acms.save('documents', {'title': 'Signed court order', 'category': 'Court Order',
                                 'caseId': cs, 'filePath': str(PICKED_DOC)})
    p = acms.open_acms('documents').page
    p.locator(f'#docList tr[data-id="{doc}"]').click()
    p.locator('[data-locate]').click()
    form = p.locator('dialog.acmsDlg form')
    form.locator('input[name=filePath]').fill(str(DOCS_DIR / 'does_not_exist.txt'))
    form.locator('button[type=submit]').click()
    expect(form.locator('.formErr')).to_contain_text('The file was not found')
    assert acms.sheet('Documents')[0]['File Path'] == str(PICKED_DOC)
    replacement = DOCS_DIR / 'new_name.txt'
    replacement.write_text('Replacement order', encoding='utf-8')
    form.locator('input[name=filePath]').fill(str(replacement))
    form.locator('button[type=submit]').click()
    expect(p.locator('.aFileStatus')).to_contain_text(str(replacement))
    assert acms.sheet('Documents')[0]['Title'] == 'Signed court order'


def test_missing_document_text_offers_relocation(acms):
    doc = acms.save('documents', {'title': 'Order', 'category': 'Court Order', 'filePath': str(PICKED_DOC)})
    p = acms.open_acms('documents').page
    p.locator('.aTab[data-tab="clientDocs"]').click()
    p.locator(f'#docList tr[data-id="{doc}"]').click()
    PICKED_DOC.unlink()
    p.get_by_role('button', name='Text / OCR', exact=True).click()
    top = p.locator('dialog.acmsDlg').last
    expect(top.locator('.dlgErr')).to_contain_text('The file was not found')
    expect(top.get_by_role('button', name='Locate document')).to_be_visible()


def test_template_generates_editable_word_document(acms):
    cl, cs, _ = seed(acms)
    assert acms.api({'action': 'acms.addDefaultTemplates'})[1]['added'] == 4
    status, body = acms.api({'action': 'acms.generate', 'templateId': 'TP-0001', 'caseId': cs})
    assert status == 200
    with zipfile.ZipFile(body['path']) as z:
        xml = z.read('word/document.xml').decode()
    assert 'Ramesh Kumar' in xml and 'WP 12/2026' in xml and 'VAKALATNAMA' in xml
    doc = acms.sheet('Documents')[0]
    assert doc['Category'] == 'Vakalatnama' and doc['Status'] == 'Draft' and doc['Case ID'] == cs


# ------------------------------------------------------------------------------------------------ fees
@pytest.mark.sanity
def test_invoice_payment_receipt_and_outstanding(acms):
    cl, cs, _ = seed(acms)
    inv = acms.save('invoices', {'clientId': cl, 'caseId': cs, 'invoiceDate': '2026-11-01', 'dueDate': '2026-11-30',
                                 'description': 'Professional fee', 'amount': 50000})
    acms.save('payments', {'invoiceId': inv, 'date': TODAY, 'amount': 20000, 'method': 'UPI'})
    row = acms.sheet('Invoices')[0]
    assert row['Invoice Number'] == 'INV/2026-27/0001' and row['Tax Amount'] == 9000 and row['Total'] == 59000
    assert row['Status'] == 'Partially Paid'
    assert acms.sheet('Payments')[0]['Receipt Number'] == 'RCPT/2026-27/0001'
    status, body = acms.api({'action': 'acms.save', 'entity': 'payments', 'values': {'invoiceId': inv, 'date': TODAY,
                             'amount': 40000, 'method': 'Cash'}})
    assert status == 400 and 'more than the balance due (39000' in body['error']
    status, ctype, html = acms.get(f'/api/acms/invoice?id={inv}')
    assert status == 200 and b'Rupees Fifty Nine Thousand Only' in html and b'INV/2026-27/0001' in html
    p = acms.open_acms('fees').page
    p.locator('.aTab[data-tab="outstanding"]').click()
    expect(p.locator('#acmsMain')).to_contain_text('₹39,000.00')
    expect(p.locator('#acmsMain .aPill.bad').first).to_have_text('Overdue')
    acms.save('payments', {'invoiceId': inv, 'date': TODAY, 'amount': 39000, 'method': 'Bank Transfer'})
    assert acms.sheet('Invoices')[0]['Status'] == 'Paid'


# ------------------------------------------------------------------------------------------------ communications / portal
def test_client_update_needs_advocate_approval_before_sharing(acms):
    cl, cs, _ = seed(acms)
    status, body = acms.api({'action': 'acms.save', 'entity': 'communications', 'values': {'clientId': cl, 'caseId': cs,
                             'channel': 'Email', 'type': 'Case Update', 'summary': 'Hearing adjourned', 'shared': 'Yes'}})
    assert status == 400 and 'must approve' in body['error']
    cm = acms.save('communications', {'clientId': cl, 'caseId': cs, 'channel': 'Email', 'type': 'Case Update',
                                      'summary': 'Hearing adjourned to 12 Jan', 'approval': 'Draft'})
    status, body = acms.api({'action': 'acms.save', 'entity': 'communications', 'id': cm, 'values': {'approval': 'Sent'}})
    assert status == 400 and 'must approve' in body['error']
    acms.save('communications', {'approval': 'Approved', 'shared': 'Yes'}, cm)
    assert acms.sheet('Communications')[0]['Approval'] == 'Approved'


@pytest.mark.sanity
def test_portal_export_contains_only_shared_information(acms):
    cl, cs, _ = seed(acms)
    acms.save('cases', {'clientId': cl, 'title': 'Private strategy matter', 'category': 'Civil', 'stage': 'Preparation',
                        'status': 'Open', 'notes': 'internal strategy note'})
    shared = DOCS_DIR / 'shared.txt'; shared.write_text('shared', encoding='utf-8')
    acms.save('documents', {'title': 'Shared order', 'category': 'Court Order', 'caseId': cs, 'filePath': str(shared), 'shared': 'Yes'})
    acms.save('documents', {'title': 'Internal memo', 'category': 'Other', 'caseId': cs, 'filePath': str(PICKED_DOC)})
    p = acms.open_acms('portal').page
    p.locator('.aPick select').select_option(cl)
    preview = p.locator('#portalPreview')
    expect(preview).to_contain_text('Ramesh v. State')
    expect(preview).to_contain_text('Shared order')
    expect(preview).not_to_contain_text('Private strategy matter')
    expect(preview).not_to_contain_text('Internal memo')
    p.locator('#btnPortalExport').click()
    expect(p.locator('#acmsErr')).to_contain_text('Portal package saved in')
    folder = next((RUN_DIR / 'ACMS_Portal').iterdir())
    html = (folder / 'index.html').read_text(encoding='utf-8')
    assert 'Ramesh v. State' in html and 'Shared order' in html
    assert 'Private strategy' not in html and 'Internal memo' not in html and 'internal strategy note' not in html
    assert [f.name for f in (folder / 'documents').iterdir()] == ['DC-0001_shared.txt']


# ------------------------------------------------------------------------------------------------ calendar / reminders / reports
def test_calendar_month_ics_export_and_reminders(acms):
    cl, cs, hr = seed(acms)
    acms.save('events', {'title': 'File reply', 'type': 'Filing Deadline', 'caseId': cs, 'date': '2026-12-12'})
    p = acms.open_acms('calendar').page
    expect(p.locator('.calDay[data-day="2026-12-09"] .calItem.k_hearing')).to_contain_text('Ramesh v. State')
    expect(p.locator('.calDay[data-day="2026-12-12"] .calItem.k_deadline')).to_have_text('File reply')
    status, ctype, ics = acms.get('/api/acms/calendar.ics')
    assert status == 200 and ctype.startswith('text/calendar')
    assert b'SUMMARY:[hearing] Ramesh v. State - Admission' in ics and b'SUMMARY:[deadline] File reply' in ics
    assert b'DTSTART:20261209T103000' in ics
    status, ctype, body = acms.get('/api/acms/alerts')
    kinds = {(r['kind'], r.get('daysBefore')) for r in json.loads(body)['reminders']}
    assert ('hearing', 0) in kinds and ('deadline', 0) in kinds


def test_reports_filter_by_court_and_export(acms):
    cl, cs, _ = seed(acms)
    acms.save('cases', {'clientId': cl, 'title': 'Family matter', 'category': 'Family', 'stage': 'Filing', 'status': 'Open', 'court': 'Family Court'})
    status, body = acms.api({'action': 'acms.reports', 'filters': {'court': 'High Court'}})
    assert body['cases']['total'] == 1 and body['cases']['byCategory'] == [['Writ Petition', 1]]
    p = acms.open_acms('reports').page
    expect(p.locator('#repBody')).to_contain_text('Family Court')
    with p.expect_download() as dl:
        p.locator('#repBody').get_by_role('button', name='Export CSV').first.click()
    assert dl.value.suggested_filename == 'upcoming_hearings.csv'


# ------------------------------------------------------------------------------------------------ administration / security
def test_admin_lists_and_invoice_numbering_settings(acms):
    cl, _, _ = seed(acms)
    assert acms.api({'action': 'acms.saveList', 'key': 'courts', 'values': ['Bombay High Court', 'Pune District Court']})[0] == 200
    lists = acms.sheet('ACMS Lists')
    assert [r['Courts'] for r in lists if r['Courts']] == ['Bombay High Court', 'Pune District Court']
    assert acms.api({'action': 'acms.settings', 'values': {'invoicePrefix': 'RS/{yyyy}/', 'taxRate': 0}})[0] == 200
    acms.save('invoices', {'clientId': cl, 'invoiceDate': TODAY, 'description': 'Consultation', 'amount': 2000})
    row = acms.sheet('Invoices')[0]
    assert row['Invoice Number'] == 'RS/2026/0001' and row['Total'] == 2000
    p = acms.open_acms('admin').page
    p.locator('.aTab[data-tab="roles"]').click()
    expect(p.locator('#roleMatrix')).to_contain_text('Firm Administrator')
    p.locator('.aTab[data-tab="audit"]').click()
    expect(p.locator('#auditTable')).to_contain_text('Update List')


@pytest.mark.sanity
def test_pin_sign_in_roles_and_restricted_cases(acms):
    cl, cs, _ = seed(acms)
    acms.save('invoices', {'clientId': cl, 'invoiceDate': TODAY, 'description': 'Fee', 'amount': 1000})
    admin = acms.save('staff', {'name': 'Asha Admin', 'role': 'Firm Administrator'})
    junior = acms.save('staff', {'name': 'Jai Junior', 'role': 'Junior Advocate'})
    clerk = acms.save('staff', {'name': 'Kiran Clerk', 'role': 'Clerk'})
    acms.save('cases', {'clientId': cl, 'title': 'Sealed matter', 'category': 'Family', 'stage': 'Filing', 'status': 'Open',
                        'restricted': 'Yes', 'advocate': 'Asha Admin'})
    assert acms.api({'action': 'acms.setPin', 'staffId': admin, 'pin': '2468'})[0] == 200
    assert '2468' not in json.dumps(acms.sheet('Staff'), default=str) and acms.sheet('Staff')[0]['PIN Hash'].startswith('pbkdf2$')
    status, _, body = acms.get('/api/acms/data')
    assert status == 401 and json.loads(body)['errorCode'] == 'signin_required'
    assert acms.get('/api/tasks')[0] == 401
    assert acms.api({'action': 'acms.signIn', 'staffId': admin, 'pin': '1111'})[0] == 400
    status, body = acms.api({'action': 'acms.signIn', 'staffId': junior, 'pin': ''})
    assert status == 400 and 'PIN' in body['error']  # once PINs are in use, everyone needs one

    def sign_in(staff_id, pin):
        req = urllib.request.Request(acms.base + '/api/action', data=json.dumps({'action': 'acms.signIn', 'staffId': staff_id, 'pin': pin}).encode(),
                                     headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req) as r:
            return r.headers['Set-Cookie'].split(';')[0]
    ad = sign_in(admin, '2468')
    for sid in (junior, clerk):
        assert acms.api({'action': 'acms.setPin', 'staffId': sid, 'pin': '1357'}, cookie=ad)[0] == 200
    jr, ck = sign_in(junior, '1357'), sign_in(clerk, '1357')
    titles = [c['title'] for c in json.loads(acms.get('/api/acms/data', jr)[2])['db']['cases']]
    assert titles == ['Ramesh v. State']  # the restricted case is hidden
    db = json.loads(acms.get('/api/acms/data', ck)[2])['db']
    assert db['invoices'] == [] and db['cases']  # clerks do not see billing
    status, body = acms.api({'action': 'acms.save', 'entity': 'invoices', 'values': {'clientId': cl, 'invoiceDate': TODAY,
                             'description': 'x', 'amount': 1}}, cookie=ck)
    assert status == 403
    assert acms.api({'action': 'acms.settings', 'values': {'taxRate': 5}}, cookie=jr)[0] == 403
    p = acms.page
    p.goto(acms.base + '/#dashboard')
    dlg = p.locator('dialog.signIn')
    expect(dlg).to_be_visible()
    dlg.locator('select[name=staffId]').select_option(admin)
    dlg.locator('input[name=pin]').fill('2468')
    dlg.locator('button[type=submit]').click()
    p.wait_for_function('typeof A!=="undefined" && A.data && A.meta && A.meta.user.name==="Asha Admin"', timeout=30000)
    expect(p.locator('#btnUser')).to_have_text('Asha Admin (Firm Administrator)')


@pytest.mark.sanity
@pytest.mark.parametrize('headers', [{'Origin': 'http://evil.example'}, {'Host': 'evil.example:8765'}, {'Content-Type': 'text/plain'}])
def test_api_rejects_cross_site_requests(acms, headers):
    status, _ = acms.api({'action': 'acms.save', 'entity': 'clients', 'values': {'clientType': 'Individual', 'name': 'x'}}, headers=headers)
    assert status == 403
    assert acms.sheet('Clients') == []


def test_ai_drafts_and_provider_needs_approval(acms):
    cl, cs, _ = seed(acms)
    status, body = acms.api({'action': 'acms.ai', 'op': 'draft', 'kind': 'clientUpdate', 'caseId': cs})
    assert status == 200 and 'Dear Ramesh Kumar' in body['text'] and 'DRAFT' in body['disclaimer']
    status, body = acms.api({'action': 'acms.ai', 'op': 'ask', 'text': 'x', 'question': 'y', 'useProvider': True})
    assert status == 400 and 'No approved AI provider' in body['error']
    p = acms.open_acms('ai').page
    expect(p.locator('#aiSafeguards')).to_contain_text('Verify extracted facts')
    p.locator('#aiAnalyse textarea[name=text]').fill('Heard. Adjourned to 15/01/2027. The petitioner shall pay costs of Rs. 5,000/- within two weeks.')
    p.locator('#aiAnalyse [data-op="extract"]').click()
    out = p.locator('#aiOut')
    expect(out).to_contain_text('Rs. 5,000')
    expect(out).to_contain_text('Arrange payment / deposit of costs')
    expect(out.locator('.aSrc').first).to_be_visible()


@pytest.mark.slow
@pytest.mark.parametrize('code', ['hi', 'mr', 'ta', 'de', 'ja', 'zh'])
def test_acms_screens_show_no_raw_translation_keys(acms, code):
    seed(acms)
    p = acms.open_acms('dashboard').page
    p.locator('#langSelect').select_option(code)
    for module in ['dashboard', 'clients', 'cases', 'hearings', 'calendar', 'documents', 'fees', 'communications', 'portal', 'reports', 'ai', 'admin']:
        acms.module(module)
        p.wait_for_timeout(300)
        texts = p.locator('body').evaluate("""el => [...el.querySelectorAll('*')].filter(e => e.children.length===0)
            .map(e => (e.textContent||'').trim()).filter(t => /^(acms|server)\\.[\\w.]+$/.test(t))""")
        assert not texts, f'{code}/{module}: untranslated keys {texts}'
