"""Multilingual support: catalogs complete and consistent, every key used in code exists, UI and server messages translate."""
import json, re
import pytest
from playwright.sync_api import expect
from conftest import APP_DIR

LOCALES = APP_DIR / 'static' / 'locales'
LANGS = ['en', 'hi', 'mr', 'gu', 'bn', 'ta', 'te', 'es', 'fr', 'de', 'it', 'nl', 'ko', 'ja', 'zh']
PH = re.compile(r'\{(\w+)\}')


def catalog(code):
    return json.loads((LOCALES / f'{code}.json').read_text(encoding='utf-8'))


@pytest.mark.sanity
def test_every_language_file_matches_english():
    en = catalog('en')
    assert sorted(p.stem for p in LOCALES.glob('*.json')) == sorted(LANGS)
    for code in LANGS:
        cat = catalog(code)
        assert list(cat) == list(en), f'{code}: keys differ from en.json'
        for key, text in en.items():
            assert cat[key].strip(), f'{code}: empty value for {key}'
            assert set(PH.findall(cat[key])) == set(PH.findall(text)), f'{code}: placeholders differ in {key}'
            assert '<' not in cat[key], f'{code}: HTML in {key}'
            if key.startswith('taskFinder.') or key in ('main.findTasks', 'main.filterToday'):
                assert '??' not in cat[key], f'{code}: corrupted translation in {key}'


@pytest.mark.sanity
def test_every_key_used_in_the_code_exists():
    en = catalog('en')
    used = set()
    for f in (APP_DIR / 'static' / 'js').glob('*.js'):
        src = f.read_text(encoding='utf-8')
        used |= set(re.findall(r"\bt\('([\w.]+)'[,)]", src)) | {'field.' + k for k in re.findall(r"\btf\('([^']+)'\)", src)}
    html = (APP_DIR / 'static' / 'index.html').read_text(encoding='utf-8')
    used |= set(re.findall(r'data-i18n(?:-placeholder|-title)?="([\w.]+)"', html))
    for f in (APP_DIR / 'dashboard').rglob('*.py'):
        used |= set(re.findall(r"\btr\('([\w.]+)'[,)]", f.read_text(encoding='utf-8')))
    # keys built at run time from a fixed list
    used |= {f'reports.{k}' for k in ('overdue', 'dueWeek', 'dueMonth', 'dueLater', 'noDue', 'closed')}
    used |= {'mode.live', 'mode.file', 'sheet.useRowNumbers', 'sheet.createWhenNeeded'}
    missing = sorted(k for k in used if k not in en)
    assert not missing, 'keys used in code but missing from en.json: ' + ', '.join(missing)


@pytest.mark.sanity
def test_switching_language_translates_page_and_is_remembered(app):
    p = app.page
    p.locator('#langSelect').select_option('hi')
    hi = catalog('hi')
    expect(p.locator('#btnCreateTask')).to_have_text(hi['main.createTask'])
    expect(p.locator('h1')).to_have_text(hi['header.title'])
    expect(app.card('T-001').locator('[data-act="edit"]')).to_have_text(hi['card.edit'])
    assert p.evaluate('document.documentElement.lang') == 'hi'
    app.reload()
    expect(p.locator('#btnCreateTask')).to_have_text(hi['main.createTask'])
    expect(p.locator('#langSelect')).to_have_value('hi')
    expect(p.locator('footer.credit')).to_contain_text('Sushant Singh Pawar')  # the signature is never translated


def test_validation_messages_are_translated(app):
    p = app.page
    p.locator('#langSelect').select_option('fr')
    p.locator('#btnCreateTask').click()
    p.locator('#newForm button[type=submit]').click()
    fr = catalog('fr')
    prefix = fr['form.required'].split('{fields}')[0]
    expect(p.locator('#newForm .formErr')).to_contain_text(prefix.strip())


def test_server_messages_are_translated(app):
    p = app.page
    p.locator('#langSelect').select_option('de')
    p.evaluate("openEditTask('T-004')")
    form = p.locator('#editForm')
    form.locator('.dependencyInput').click()
    form.locator('.dependencyItem[data-id="T-005"]').click()
    form.locator('.depDone').click()
    form.locator('button[type=submit]').click()
    de = catalog('de')
    expect(form.locator('.formErr')).to_contain_text(de['server.dependency.cycle'].replace('{id}', 'T-004'))
    expect(form.locator('.formErr')).to_contain_text(de['server.nothingSaved'])


def test_unknown_language_header_falls_back_to_english(app):
    status, body = app.api({'action': 'nope', 'taskId': 'T-001'}, lang='../../etc')
    assert status == 400 and body['error'].startswith('Unknown action')


@pytest.mark.slow
@pytest.mark.parametrize('code', LANGS)
def test_every_language_renders_every_screen(app, code):
    """No screen may show a raw key (missing translation) in any language."""
    p = app.page
    p.locator('#langSelect').select_option(code)
    expect(p.locator('#btnCreateTask')).to_have_text(catalog(code)['main.createTask'])
    for theme in ('classic', 'dark', 'retro', 'minecraft', 'beach', 'feel', 'gaming'):
        expect(p.locator(f'#themeSelect option[value="{theme}"]')).to_have_text(catalog(code)[f'theme.{theme}'])
    keys = set(catalog('en'))

    def no_raw_keys(scope):
        texts = p.locator(scope).evaluate("""el => [...el.querySelectorAll('*')].filter(e => e.children.length===0)
            .map(e => (e.textContent||'').trim()).concat([...el.querySelectorAll('[placeholder],[title]')]
            .map(e => e.placeholder||e.title))""")
        bad = [t for t in texts if t in keys or t.startswith('field.')]
        assert not bad, f'{code}: untranslated keys shown in {scope}: {bad}'

    no_raw_keys('body > header'); no_raw_keys('.layout')
    for opener, dlg in [('#btnCreateTask', '#newDlg'), ('#btnAddExisting', '#listDlg'), ('#btnPlanWeek', '#planDlg'),
                        ('#btnFindTasks', '#taskFinderDlg'), ('#btnFilterToday', '#taskFinderDlg'),
                        ('#btnCompleted', '#completedDlg'), ('#btnReports', '#reportsDlg'), ('#btnColumnSettings', '#sheetDlg'),
                        ('#btnCreateExcel', '#createWbDlg'), ('#btnReminders', '#remDlg')]:
        p.locator(opener).click()
        expect(p.locator(dlg)).to_be_visible()
        if dlg == '#reportsDlg': expect(p.locator('#ownerStats .ownerRow').first).to_be_visible()
        if dlg == '#sheetDlg': expect(p.locator('#inspectMsg')).not_to_be_empty()
        no_raw_keys(dlg)
        p.evaluate(f"document.querySelector('{dlg}').close()")
    app.card('T-001').locator('[data-act="edit"]').click()
    no_raw_keys('#editDlg')
