# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""E2E test fixtures: an isolated dashboard server, a fresh workbook per test and a Chrome page.

Isolation (nothing touches your real tracker or desktop Excel):
  - the server runs on a free port with its own data folder (TODAY_DASHBOARD_DATA_DIR)
  - desktop Excel is never used (TODAY_DASHBOARD_NO_EXCEL=1); only the generated test workbook is read/written
  - "today" is fixed (TODAY_DASHBOARD_TODAY) so recommendations, planning and reports are deterministic
  - the native file dialogs are answered automatically (TODAY_DASHBOARD_PICK_FILE / _SAVE_PATH)

Options:  --headed  (watch the browser)   --slowmo=MS   --browser-channel=chrome|msedge|chromium
"""
import json, os, shutil, socket, stat, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path
import pytest

APP_DIR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(APP_DIR))
import data_factory as df  # noqa: E402

RUN_DIR = Path(tempfile.mkdtemp(prefix='dashboard_e2e_'))
DATA_DIR = RUN_DIR / 'data'; DATA_DIR.mkdir()
WORKBOOK = RUN_DIR / 'tracker.xlsx'
TEMPLATE = RUN_DIR / 'template.xlsx'
OTHER_WORKBOOK = RUN_DIR / 'other_tracker.xlsx'   # returned by the "Select Excel file" dialog
NEW_WORKBOOK = RUN_DIR / 'new_tracker.xlsx'        # returned by the "Create new Excel" save dialog
DOCS_DIR = RUN_DIR / 'docs'; DOCS_DIR.mkdir()
PICKED_DOC = DOCS_DIR / 'picked_order.txt'         # returned by the ACMS "Browse..." document dialog
OTHER_TASKS = [('X-1', 'Other tracker task', 'Delivery', '', 'Erin', 'High', 'Email', None, None, 'Not Started', 0, '', '', '')]


def _free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); return s.getsockname()[1]


PORT = _free_port()
BASE_URL = f'http://127.0.0.1:{PORT}'
os.environ.update({  # set before importing the app so the test process uses the same isolated settings
    'TODAY_DASHBOARD_DATA_DIR': str(DATA_DIR), 'TODAY_DASHBOARD_PORT': str(PORT), 'TODAY_DASHBOARD_NO_BROWSER': '1',
    'TODAY_DASHBOARD_NO_EXCEL': '1', 'TODAY_DASHBOARD_TODAY': df.TODAY.isoformat(),
    'TODAY_DASHBOARD_PICK_FILE': str(OTHER_WORKBOOK), 'TODAY_DASHBOARD_SAVE_PATH': str(NEW_WORKBOOK),
    'TODAY_DASHBOARD_PICK_DOC': str(PICKED_DOC)})
from dashboard.workbook_template import create_workbook, NEW_COLUMNS  # noqa: E402

COLUMNS = [h for h, _, _ in NEW_COLUMNS]
CONFIG_FILE = DATA_DIR / 'dashboard_config.json'
STATE_FILE = DATA_DIR / 'today_state.json'


@pytest.fixture(scope='session')
def server():
    create_workbook(str(TEMPLATE), COLUMNS); df.fill(TEMPLATE)
    create_workbook(str(OTHER_WORKBOOK), COLUMNS); df.fill(OTHER_WORKBOOK, OTHER_TASKS)
    log = open(RUN_DIR / 'server.log', 'w', encoding='utf-8')
    proc = subprocess.Popen([sys.executable, 'today_dashboard.py'], cwd=APP_DIR, env=os.environ.copy(), stdout=log, stderr=subprocess.STDOUT)
    for _ in range(100):
        try:
            urllib.request.urlopen(BASE_URL + '/', timeout=1); break
        except OSError:
            if proc.poll() is not None: break
            time.sleep(0.2)
    else:
        proc.kill(); pytest.exit('Dashboard server did not start; see ' + str(RUN_DIR / 'server.log'))
    if proc.poll() is not None:
        pytest.exit('Dashboard server exited during start-up; see ' + str(RUN_DIR / 'server.log'))
    yield BASE_URL
    proc.terminate()
    try: proc.wait(10)
    except subprocess.TimeoutExpired: proc.kill()
    log.close()
    if os.environ.get('E2E_KEEP') != '1':
        shutil.rmtree(RUN_DIR, ignore_errors=True)


def write_config(workbook=WORKBOOK):
    CONFIG_FILE.write_text(json.dumps({'workbookPath': str(workbook), 'taskSheet': df.SHEET, 'headerRow': 1, 'columns': {
        'Task / Outcome': 'Task', 'Status': 'Status', 'Task ID': 'Task Id', 'Start Date': 'Start Date',
        'Last Updated': 'Last Update', 'Closure Evidence / Notes': 'Comments/Notes'}}), encoding='utf-8')


def write_state(today=df.DEFAULT_TODAY, plan=None):
    STATE_FILE.write_text(json.dumps({'date': df.TODAY.isoformat(), 'today': list(today), 'plan': plan or {}}), encoding='utf-8')


def _retry(fn, attempts=50):
    """Windows cannot replace a file that is still open; the server may be finishing the previous test's request."""
    for i in range(attempts):
        try: return fn()
        except PermissionError:
            if i == attempts - 1: raise
            time.sleep(0.1)


@pytest.fixture(autouse=True)
def reset(server):
    """Every test starts from the same workbook, settings and Today list (and no ACMS sign-in sessions)."""
    for p in (WORKBOOK, NEW_WORKBOOK):
        if p.exists():
            os.chmod(p, stat.S_IWRITE | stat.S_IREAD); _retry(p.unlink)
    _retry(lambda: shutil.copy(TEMPLATE, WORKBOOK))
    write_config(); write_state()
    PICKED_DOC.write_text('Order dated 09/12/2026. The respondent shall file a written statement within 30 days.', encoding='utf-8')
    yield
    if WORKBOOK.exists(): os.chmod(WORKBOOK, stat.S_IWRITE | stat.S_IREAD)


@pytest.fixture(scope='session')
def browser(pytestconfig):
    from playwright.sync_api import sync_playwright, expect
    expect.set_options(timeout=15000)
    channel = pytestconfig.getoption('browser_channel')
    with sync_playwright() as p:
        b = p.chromium.launch(channel=None if channel == 'chromium' else channel, headless=not pytestconfig.getoption('headed'),
                              slow_mo=pytestconfig.getoption('slowmo'))
        yield b
        b.close()


class App:
    """Helpers shared by the tests (page = the Playwright page)."""
    workbook = WORKBOOK

    def __init__(self, page, base):
        self.page, self.base = page, base

    def open(self, path='/'):
        self.page.goto(self.base + path); self.wait_loaded(); return self

    def wait_loaded(self):
        self.page.wait_for_function("typeof data!=='undefined' && data && data.allTasks", timeout=30000)

    def reload(self):
        self.page.reload(); self.wait_loaded()

    def wait_idle(self):
        """Wait for a save to finish and the list to be reloaded."""
        self.page.wait_for_function("document.getElementById('busy').style.display!=='block'", timeout=30000)
        self.page.wait_for_load_state('networkidle')

    def card(self, tid):
        return self.page.locator(f'#today .card[data-id="{tid}"]')

    def today_ids(self):
        return self.page.locator('#today .card[data-id]').evaluate_all('els => els.map(e => e.dataset.id)')

    def excel(self):
        return df.read_tasks(WORKBOOK)

    def lock_workbook(self):
        os.chmod(WORKBOOK, stat.S_IREAD)  # read-only file: every save fails

    def api(self, body, lang='en', headers=None, cookie=''):
        hdrs = {'Content-Type': 'application/json', 'X-Dashboard-Lang': lang, **({'Cookie': cookie} if cookie else {}), **(headers or {})}
        req = urllib.request.Request(self.base + '/api/action', data=json.dumps(body).encode(), headers=hdrs)
        try:
            with urllib.request.urlopen(req) as r: return r.status, json.load(r)
        except urllib.error.HTTPError as e: return e.code, json.load(e)

    def get(self, path, cookie=''):
        """(status, content type, body bytes) of a GET request."""
        req = urllib.request.Request(self.base + path, headers={'Cookie': cookie} if cookie else {})
        try:
            with urllib.request.urlopen(req) as r: return r.status, r.headers.get('Content-Type', ''), r.read()
        except urllib.error.HTTPError as e: return e.code, e.headers.get('Content-Type', ''), e.read()

    def save(self, entity, values, rid='', cookie=''):
        """Create / update an ACMS record through the API; returns its ID (fails the test on an error)."""
        status, body = self.api({'action': 'acms.save', 'entity': entity, 'id': rid, 'values': values}, cookie=cookie)
        assert status == 200, body
        return body['id']

    def module(self, name):
        """Open an ACMS module from the module selector and wait until it is rendered."""
        self.page.locator('#moduleSelect').select_option(name)
        self.page.wait_for_function("m => A.module===m && A.data", arg=name, timeout=30000)

    def open_acms(self, module='dashboard'):
        self.page.goto(f'{self.base}/#{module}')
        self.page.wait_for_function("typeof A!=='undefined' && A.data && A.meta", timeout=30000)
        return self

    def sheet(self, name):
        """[{header: value}] of an ACMS worksheet, read straight from the workbook file."""
        from openpyxl import load_workbook
        wb = load_workbook(WORKBOOK, data_only=True)
        if name not in wb.sheetnames: return []
        rows = list(wb[name].iter_rows(values_only=True)); wb.close()
        return [dict(zip(rows[0], r)) for r in rows[1:] if any(v not in (None, '') for v in r)]


@pytest.fixture
def page(browser, server):
    context = browser.new_context(viewport={'width': 1366, 'height': 900}, locale='en-US')
    pg = context.new_page()
    # The original task screens live in the "Tasks & Activities" module; ACMS tests navigate to other modules by URL hash.
    pg.add_init_script("if(!localStorage.getItem('dashLang'))localStorage.setItem('dashLang','en');"
                       "if(!localStorage.getItem('acmsModule'))localStorage.setItem('acmsModule','tasks')")
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    yield pg
    context.close()
    assert not errors, 'JavaScript errors on the page: ' + '; '.join(errors)


@pytest.fixture
def app(page, server):
    return App(page, server).open()
