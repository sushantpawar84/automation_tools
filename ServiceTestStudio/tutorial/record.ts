/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
/**
 * Records the training walkthrough of Service Test Studio.
 *
 * Starts a throw-away demo studio (own database) and the mock backend, drives the UI as an administrator and a user,
 * captures the screen with Chrome's screencast and writes a timeline (captions, cursor, clicks, title cards) plus
 * annotated screenshots. tutorial/build.py turns that into the MP4 video and the animated PowerPoint deck.
 *
 *   node tutorial/record.ts            (output in .tutorial-work/)
 */
import { chromium, expect, type Locator, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFilePickers, queueOpen, saveNextAs } from '../tests/e2e/files.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.env.TUTORIAL_OUT ?? path.join(root, '.tutorial-work'));
// 4190 is on the browsers' blocked-port list, so use 4180.
const PORT = 4180;
const MOCK_PORT = 4010;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'Demo-Login-Secret';
// Neutral location for the demo source code, so no personal or company paths appear on screen.
const CODE_DIR = process.env.TUTORIAL_CODE_DIR ?? path.join(process.env.PUBLIC ?? os.tmpdir(), 'repos', 'my-product');
const SOAP_SERVICE = 'AccountBinding — Sample Bank (SOAP)';
const REST_SERVICE = 'Accounts REST — Sample Bank (REST)';
const ADMIN_PW = 'Admin-Pass-2026';
const USER_PW = 'Priya-Pass-2026';

// ---- Timeline written for build.py ---------------------------------------

interface Box { x: number; y: number; w: number; h: number; label?: string }
interface Card { t: number; dur: number; kind: string; title: string; subtitle?: string; bullets?: string[]; columns?: Array<{ heading: string; bullets: string[] }> }
const timeline = {
  size: { w: 1280, h: 720 },
  frames: [] as Array<{ file: string; t: number }>,
  captions: [] as Array<{ t: number; chapter: string; text: string }>,
  moves: [] as Array<{ t0: number; t1: number; x0: number; y0: number; x1: number; y1: number }>,
  clicks: [] as Array<{ t: number; x: number; y: number }>,
  cards: [] as Card[],
  slides: [] as Array<{ file?: string; card?: number; chapter: string; title: string; bullets: string[]; notes: string; boxes: Box[] }>,
  end: 0,
};
const now = () => Date.now() / 1000;
// TUTORIAL_SPEED=0.1 runs a quick dry run to check the script; the recording itself uses real time.
const SPEED = Number(process.env.TUTORIAL_SPEED ?? 1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms * SPEED));

let page: Page;
let chapter = '';
let cursor = { x: 640, y: 360 };
let shotNo = 0;

async function caption(text: string, minMs = 0) {
  timeline.captions.push({ t: now(), chapter, text });
  // Time to read: about 15 characters per second, at least 2.5 s.
  await sleep(Math.max(minMs, 2500, text.length * 65));
}

async function card(c: Omit<Card, 't' | 'dur'>, seconds: number, notes = '') {
  timeline.captions.push({ t: now(), chapter: '', text: '' });
  timeline.cards.push({ ...c, t: now(), dur: seconds });
  timeline.slides.push({ card: timeline.cards.length - 1, chapter: c.kind, title: c.title, bullets: c.bullets ?? [], notes, boxes: [] });
  await sleep(seconds * 1000);
}

async function moveTo(x: number, y: number) {
  const dist = Math.hypot(x - cursor.x, y - cursor.y);
  const dur = Math.min(0.9, Math.max(0.35, dist / 1400));
  const t0 = now();
  timeline.moves.push({ t0, t1: t0 + dur, x0: cursor.x, y0: cursor.y, x1: x, y1: y });
  cursor = { x, y };
  await page.mouse.move(x, y);
  await sleep(dur * 1000 + 120);
}

async function center(loc: Locator) {
  await loc.scrollIntoViewIfNeeded();
  await sleep(150);
  const b = (await loc.boundingBox())!;
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
}

async function click(loc: Locator, pause = 700) {
  const c = await center(loc);
  await moveTo(c.x, c.y);
  timeline.clicks.push({ t: now(), x: c.x, y: c.y });
  await loc.click();
  await sleep(pause);
}

async function type(loc: Locator, text: string, fast = false) {
  await click(loc, 150);
  await loc.fill('');
  if (fast || text.length > 40) await loc.fill(text);
  else await loc.pressSequentially(text, { delay: 45 * SPEED });
  await sleep(350);
}

async function pick(loc: Locator, option: Parameters<Locator['selectOption']>[0]) {
  const c = await center(loc);
  await moveTo(c.x, c.y);
  timeline.clicks.push({ t: now(), x: c.x, y: c.y });
  await loc.selectOption(option);
  await sleep(600);
}

async function point(loc: Locator) {
  const c = await center(loc);
  await moveTo(c.x, c.y);
}

/** Dismisses the stacked notices so they do not cover the screen being explained. */
async function clearNotices() {
  await page.locator('.notice .icon-btn').evaluateAll((buttons) => buttons.forEach((b) => (b as HTMLButtonElement).click()));
  await sleep(200);
}

/** Screenshot for the slide deck, with highlight boxes around the elements the slide talks about. */
async function shot(title: string, bullets: string[], highlights: Array<[Locator, string]> = [], notes = '') {
  await clearNotices();
  await sleep(250);
  const boxes: Box[] = [];
  for (const [loc, label] of highlights) {
    const b = await loc.first().boundingBox();
    if (b && b.width > 0 && b.y < 720 && b.y + b.height > 0) {
      const y = Math.max(0, b.y);
      boxes.push({ x: Math.max(0, b.x), y, w: Math.min(b.width, 1280 - b.x), h: Math.min(b.y + b.height, 720) - y, label });
    }
  }
  const file = `shot-${String(++shotNo).padStart(2, '0')}.png`;
  await page.screenshot({ path: path.join(OUT, 'shots', file) });
  timeline.slides.push({ file, chapter, title, bullets, notes: notes || bullets.join('. '), boxes });
}

async function goTo(link: Locator, pause = 1000) {
  await clearNotices();
  await click(link, pause);
}

const nav = (name: RegExp) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });
const status = () => page.getByRole('status').first();

// ---- Demo environment ------------------------------------------------------

function start(cmd: string[], env: Record<string, string>): ChildProcess {
  return spawn(process.execPath, cmd, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] });
}

async function waitFor(url: string) {
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await sleep(200);
  }
  throw new Error(`${url} did not start`);
}

async function main() {
  const dataDir = path.join(root, '.tutorial-data');
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(path.join(OUT, 'frames'), { recursive: true });
  mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  rmSync(CODE_DIR, { recursive: true, force: true });
  cpSync(path.join(root, 'tests', 'fixtures', 'src'), path.join(CODE_DIR, 'src'), { recursive: true });

  const mock = start(['tests/mock-server.ts'], { MOCK_PORT: String(MOCK_PORT), E2E_SECRET_TOKEN: SECRET });
  const studio = start(['server/index.ts'], { STS_PORT: String(PORT), STS_DATA_DIR: dataDir, QA_LOGIN_PASSWORD: SECRET, STS_SOURCE_ROOTS: '', STS_ALLOWED_HOSTS: '*' });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome', headless: true });
  try {
    await waitFor(`http://127.0.0.1:${MOCK_PORT}/health`);
    await waitFor(`${BASE}/api/health`);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, baseURL: BASE, reducedMotion: 'reduce' });
    page = await context.newPage();
    await installFilePickers(page);
    const cdp = await context.newCDPSession(page);
    let frameNo = 0;
    cdp.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
      const file = `f${String(++frameNo).padStart(6, '0')}.jpg`;
      writeFileSync(path.join(OUT, 'frames', file), Buffer.from(f.data, 'base64'));
      timeline.frames.push({ file, t: f.metadata.timestamp ?? now() });
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
    });
    await page.goto('/');
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1280, maxHeight: 720 });
    await sleep(500);

    await script();

    timeline.end = now();
    await cdp.send('Page.stopScreencast');
    await sleep(300);
  } finally {
    writeFileSync(path.join(OUT, 'timeline.json'), JSON.stringify(timeline, null, 1));
    await browser.close();
    mock.kill();
    studio.kill();
    rmSync(CODE_DIR, { recursive: true, force: true });
  }
  console.log(`Recorded ${timeline.frames.length} frames and ${timeline.slides.length} slides into ${OUT}`);
}

// ---- The walkthrough -------------------------------------------------------

async function signIn(user: string, password: string) {
  await type(page.getByLabel('User name'), user);
  await type(page.getByLabel('Password'), password);
  await click(page.getByRole('button', { name: 'Sign in' }), 1200);
}

async function changePassword(current: string, next: string) {
  await type(page.getByLabel('Temporary password'), current);
  await type(page.getByLabel('New password', { exact: true }), next);
  await type(page.getByLabel('Repeat new password'), next);
}

async function signOut() {
  await click(page.getByRole('banner').getByRole('button', { name: 'Sign out' }), 1200);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

async function script() {
  // ---- Introduction
  await card({ kind: 'title', title: 'Service Test Studio', subtitle: 'Training: how to use the studio as an Administrator and as a User' }, 5,
    'Welcome. This training walks through Service Test Studio: first as the administrator who sets it up and manages users, then as a user who tests services, and finally how an administrator helps users.');
  await card({
    kind: 'roles', title: 'Two roles',
    columns: [
      { heading: 'User', bullets: ['Links their own code folder and class naming', 'Own environments, projects, test cases, workflows', 'Runs tests and reads their own reports', 'Cannot see other users’ work'] },
      { heading: 'Administrator', bullets: ['Everything a user can do, plus:', 'Adds, edits and deletes users; assigns roles', 'Renames or deletes any user’s project', 'Acts on behalf of any user'] },
    ],
  }, 9, 'There are two roles. Users work only with their own code settings, environments, projects, test cases, workflows and reports. Administrators can additionally manage users and roles, manage every project, and act on behalf of any user.');
  await card({
    kind: 'nav', title: 'Navigation pattern',
    bullets: [
      'Left menu: every page in workflow order — Get started → Projects → Services → Test cases → Generate → Run → Workflows → Reports → Environments',
      'Top bar: your name and role (opens My account) and Sign out',
      'Each page: breadcrumb + Back button; “What is this?” links explain the screen',
      'Pages stay locked until you link your code on Get started',
      'Yellow banner when an administrator is acting for another user',
    ],
  }, 12, 'The navigation pattern is the same everywhere: the left menu lists the pages in the order you normally use them, the top bar shows who you are and lets you sign out, and every page has a breadcrumb and a Back button.');

  // ---- Part 1: administrator
  await card({ kind: 'part', title: 'Part 1 — Administrator', subtitle: 'First start and user management', bullets: ['Sign in with the one-time password', 'Choose your own password', 'Add users and assign roles'] }, 5);
  chapter = 'Administrator · First sign-in';
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await caption('Open the studio in your browser, for example http://<server>:4173. Everyone starts on the Sign in screen.');
  await shot('Sign in', ['Every user signs in first', 'First start: user admin, one-time password admin', 'Five wrong attempts lock the user name for a minute'], [[page.locator('.auth-card'), 'Sign-in form']]);
  await caption('On the very first start, sign in as admin with the one-time password admin.');
  await signIn('admin', 'admin');
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await caption('The one-time password must be replaced before you can do anything else.');
  await changePassword('admin', ADMIN_PW);
  await shot('Choose a new password', ['Shown at first sign-in and after an administrator resets a password', 'At least 8 characters', 'The default password stops working afterwards'], [[page.locator('.auth-card form'), 'Password change']]);
  await click(page.getByRole('button', { name: 'Change password' }), 1500);

  chapter = 'Administrator · Getting around';
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Service Test Studio');
  await caption('This is Get started. The left menu lists every page in the order you normally use them.');
  await point(nav(/Get started/));
  await point(nav(/Environments/));
  await caption('The top bar shows who is signed in and the role. Click your name for My account; Sign out is next to it.');
  await point(page.locator('.user-chip'));
  await caption('Pages that need source code stay locked until you link your code. Administration is always available to administrators.');
  await shot('Get started — the home page', ['Left menu: pages in workflow order', 'Top bar: name, role, Sign out', 'Locked pages open after the code folder is linked'], [
    [page.locator('#primary-nav'), 'Left menu'],
    [page.locator('.user-area'), 'User & sign out'],
    [page.getByRole('region', { name: 'Set up your codebase directory' }), 'Link your code'],
  ]);

  chapter = 'Administrator · Users';
  await goTo(nav(/Administration/), 1200);
  await caption('Administration is only visible to administrators. Here you add users and assign their role.');
  const form = page.getByRole('region', { name: 'Add a user' });
  await type(form.getByLabel('User name'), 'priya');
  await type(form.getByLabel('Display name'), 'Priya Sharma');
  await pick(form.getByLabel('Role'), 'user');
  await type(form.getByLabel('Temporary password'), 'Welcome-123');
  await caption('Give a temporary password. The user must replace it at their first sign-in.');
  await shot('Administration — add a user', ['User name, optional display name', 'Role: User or Administrator', 'Temporary password (min. 8 characters)'], [[form, 'Add a user']]);
  await click(form.getByRole('button', { name: 'Add user' }), 1200);
  await expect(status()).toContainText('User “priya” created');
  await caption('Add a second administrator the same way — choose Administrator as the role.');
  await type(form.getByLabel('User name'), 'ravi');
  await type(form.getByLabel('Display name'), 'Ravi Kumar');
  await pick(form.getByLabel('Role'), 'admin');
  await type(form.getByLabel('Temporary password'), 'Welcome-456');
  await click(form.getByRole('button', { name: 'Add user' }), 1200);
  const users = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Users', exact: true }) });
  await users.scrollIntoViewIfNeeded();
  await caption('The user list shows each user’s role, whether a password change is pending, and how much they have created.');
  await click(page.getByRole('button', { name: 'Edit priya' }), 900);
  await caption('Edit changes the user name, display name or role. Entering a new password resets it — the user is signed out and must change it again.');
  await shot('Administration — manage users', ['Edit: name, display name, role', 'Reset password: temporary again, user is signed out', 'Act as: work on behalf of the user', 'Delete: removes the user and all their data'], [
    [page.getByRole('region', { name: /Edit user/ }), 'Edit form'],
    [users, 'Users'],
  ]);
  await click(page.getByRole('button', { name: 'Cancel' }), 600);
  await caption('Done for now. Sign out from the top bar; next we work as the user Priya.');
  await signOut();

  // ---- Part 2: user
  await card({
    kind: 'part', title: 'Part 2 — User', subtitle: 'Set up and test a service',
    bullets: ['Sign in and choose your password', 'Link your code and class naming', 'Import → Services → Test cases → Environments', 'Generate → Run → Reports → Workflows'],
  }, 6);
  chapter = 'User · First sign-in';
  await caption('Priya signs in with the temporary password she received from the administrator.');
  await signIn('priya', 'Welcome-123');
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await changePassword('Welcome-123', USER_PW);
  await click(page.getByRole('button', { name: 'Change password' }), 1500);

  chapter = 'User · Link your code';
  const setup = page.getByRole('region', { name: 'Set up your codebase directory' });
  await expect(setup).toBeVisible();
  await caption('First, link your code once: the folder with the services’ Java source code. Everything here is yours only.');
  await type(setup.getByLabel('Codebase directory'), CODE_DIR, true);
  await caption('Service class naming tells the studio how entry classes are named. SOAP operation GetBalance → GetBalanceProcessor; REST handlers in …Controller classes.');
  await point(setup.getByLabel('SOAP class suffix'));
  await point(setup.getByLabel('REST class suffix'));
  await shot('Link your code (once per user)', ['Codebase directory: folder with the Java source', 'SOAP prefix/suffix: GetBalance → GetBalanceProcessor', 'REST prefix/suffix: handlers in …Controller classes', 'Change both later on Environments'], [
    [setup.getByLabel('Codebase directory'), 'Code folder'],
    [setup.locator('fieldset'), 'Class naming'],
  ]);
  await click(setup.getByRole('button', { name: 'Link codebase directory' }), 400);
  await expect(status()).toContainText('Codebase directory linked', { timeout: 30_000 });
  await caption('The folder is checked in the background. When it is linked, every page in the left menu opens.');

  chapter = 'User · Projects';
  await goTo(nav(/Projects/), 1000);
  await caption('Projects: import a SoapUI project file, or add a service from a WSDL or REST URL.');
  await point(page.getByLabel('SoapUI/REST project file (.xml)'));
  await page.getByLabel('SoapUI/REST project file (.xml)').setInputFiles(path.join(root, 'tests', 'fixtures', 'sample-soapui-project.xml'));
  const preview = page.getByLabel('Import preview');
  await expect(preview).toContainText('Preview: Sample Bank');
  await caption('A preview shows services, operations, examples and anything unsupported. Nothing is saved or executed yet.');
  await shot('Projects — import with preview', ['Import a SoapUI project (.xml)', 'Or add a service from a WSDL or REST URL', 'Preview first; duplicates are detected'], [[preview, 'Import preview']]);
  await click(page.getByRole('button', { name: 'Import project' }), 1500);

  chapter = 'User · Services';
  await expect(page).toHaveURL(/#\/services$/);
  await caption('Services lists every SOAP operation and REST resource. Pick one to see its example requests.');
  const tree = page.getByRole('navigation', { name: 'Services and operations' });
  await click(tree.locator('details').filter({ hasText: 'Sample Bank' }).first().getByRole('button', { name: 'GetBalance' }), 1000);
  await shot('Services — browse operations', ['Search and filter operations', 'View example requests', 'Create a test case from any request'], [
    [tree, 'Services & operations'],
    [page.getByRole('button', { name: 'Create test case from this request' }), 'Create test case'],
  ]);
  await caption('“Create test case from this request” starts a test case with this request.');
  await click(page.getByRole('button', { name: 'Create test case from this request' }), 1200);

  chapter = 'User · Test cases';
  await expect(page).toHaveURL(/#\/testcases$/);
  await caption('Test cases are listed in execution order. Click a case to edit it in a popup.');
  await click(page.locator('.case-name').first(), 900);
  const editor = page.getByRole('group', { name: /^Edit test case/ });
  await type(editor.getByLabel('Name', { exact: true }), 'Balance of a known account');
  await editor.getByLabel('Request body').fill('<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:acc="http://example.com/account"><soapenv:Body><acc:GetBalance><acc:AccountId>${accountId}</acc:AccountId></acc:GetBalance></soapenv:Body></soapenv:Envelope>');
  await point(editor.getByLabel('Request body'));
  await caption('Use ${variables} for values that differ per environment — here ${accountId}.');
  await click(editor.getByRole('button', { name: '+ Add assertion' }), 500);
  const n = await editor.getByLabel(/^Assertion \d+ type$/).count();
  await pick(editor.getByLabel(`Assertion ${n} type`), 'xmlElementEquals');
  await type(editor.getByLabel(`Assertion ${n} path`), 'Balance');
  await type(editor.getByLabel(`Assertion ${n} expected value`), '250.00');
  await caption('Assertions decide pass or fail: status code, SOAP fault, XML element or JSON path values, response time…');
  await shot('Test case editor', ['Name, request, headers and ${variables}', 'Assertions decide pass/fail', 'Extract values for later cases', '“Mark as ready” — drafts never run'], [
    [editor.getByLabel('Request body'), 'Request'],
    [editor.getByLabel(`Assertion ${n} type`), 'Assertion'],
    [editor.getByRole('button', { name: 'Mark as ready' }), 'Mark as ready'],
  ]);
  await click(editor.getByRole('button', { name: 'Mark as ready' }), 600);
  await caption('Only cases marked Ready are run. Close the popup — the list keeps your changes.');
  await click(page.getByRole('dialog', { name: 'Edit test case' }).getByRole('button', { name: 'Close' }), 700);

  // A prepared test-case file with the login step, imported like a colleague's file.
  const project = (await (await page.request.get(`${BASE}/api/projects`)).json()) as Array<{ services: Array<{ id: string; name: string; protocol: string; operations: Array<{ id: string; name: string }> }> }>;
  const soap = project[0].services.find((s) => s.protocol === 'SOAP')!;
  const rest = project[0].services.find((s) => s.protocol === 'REST')!;
  const env = (op: string, body: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:acc="http://example.com/account"><soapenv:Body><acc:${op}>${body}</acc:${op}></soapenv:Body></soapenv:Envelope>`;
  const loginFile = {
    schemaVersion: 1, name: 'login', serviceId: soap.id, serviceName: soap.name,
    cases: [{
      id: 'login', name: 'Login', description: 'Signs in and keeps the session token.', serviceId: soap.id, operationId: soap.operations.find((o) => o.name === 'Login')!.id,
      enabled: true, status: 'ready', headers: {}, body: env('Login', '<acc:UserId>user1</acc:UserId><acc:Password>${password}</acc:Password>'),
      assertions: [{ id: 'a1', type: 'soapFaultAbsent' }], extract: [{ name: 'session', source: 'xmlElement', path: 'SessionToken' }], dependsOn: [], tags: [],
    }],
  };
  const loginPath = path.join(OUT, 'login-cases.json');
  writeFileSync(loginPath, JSON.stringify(loginFile));
  await caption('You can also import a test-case file, for example one shared by a colleague.');
  await click(page.getByRole('button', { name: 'Import…' }), 700);
  await page.getByLabel('Test-case file', { exact: true }).last().setInputFiles(loginPath);
  await expect(page.getByLabel('Test-case import preview')).toContainText('1 test case(s) will be added');
  await click(page.getByRole('button', { name: /Add 1 case\(s\)/ }), 900);
  await caption('Arrange the execution order with the arrows: the Login case should run first.');
  await click(page.getByRole('button', { name: 'Move Login up' }), 900);
  await shot('Test cases — order, import and save', ['Execution order with ↑ ↓', 'Import a test-case file', 'Save / Save as… to a file on your computer', 'Tick cases for bulk actions'], [
    [page.getByRole('list', { name: 'Test cases in execution order' }), 'Execution order'],
    [page.getByRole('button', { name: 'Save', exact: true }), 'Save'],
  ]);
  await caption('Save the list as a test-case file in a folder on your computer.');
  await saveNextAs(page, 'Smoke SOAP.json');
  await click(page.getByRole('button', { name: 'Save', exact: true }), 900);
  await expect(page.locator('.file-status')).toContainText('Saved');

  chapter = 'User · Environments';
  await goTo(nav(/Environments/), 1000);
  await caption('Environments hold where requests are sent and the values of your variables. Your code settings live here too.');
  await click(page.getByRole('button', { name: '+ New environment' }), 600);
  await type(page.getByLabel('Name', { exact: true }), 'QA');
  for (const [k, v] of [['password', 'env:QA_LOGIN_PASSWORD'], ['accountId', '1001']]) {
    await click(page.getByRole('button', { name: '+ Add variable' }), 300);
    const i = await page.getByLabel(/^Variable \d+ name$/).count();
    await type(page.getByLabel(`Variable ${i} name`), k);
    await type(page.getByLabel(`Variable ${i} value`), v);
  }
  await caption('For secrets write env:NAME — the value is read on the server, never shown, and masked in reports.');
  await shot('Environments', ['Endpoint per service (empty = project default)', 'Variables used as ${name}', 'Secrets as env:NAME', 'Code folder and class naming (top of the page)'], [
    [page.getByRole('group', { name: 'Variables' }), 'Variables'],
    [page.getByRole('group', { name: 'Endpoint per service' }), 'Endpoints'],
  ]);
  await click(page.getByRole('button', { name: 'Save environments' }), 900);
  await expect(status()).toContainText('Environments saved');

  chapter = 'User · Generate from code';
  await goTo(nav(/Generate from code/), 1000);
  await caption('Generate from code reads the service’s source code and suggests test cases for every path it finds.');
  await pick(page.getByLabel('Service', { exact: true }), { label: SOAP_SERVICE });
  await click(page.getByLabel('GetBalance'), 400);
  await click(page.getByRole('button', { name: 'Analyse code and suggest tests' }), 400);
  const coverage = page.getByRole('region', { name: 'Generation coverage by operation' });
  await expect(coverage.getByRole('row', { name: /GetBalance/ })).toContainText('Candidates found', { timeout: 60_000 });
  await caption('Each suggestion shows the code path, the expected outcome and sample data that triggers it.');
  await page.locator('.candidate').first().scrollIntoViewIfNeeded();
  await shot('Generate from code', ['Starts at GetBalanceProcessor (your class naming)', 'Follows helpers, beans and DAOs layer by layer', 'Suggestions are drafts: review, then add', 'Find the class: when a class is named differently'], [
    [coverage, 'Coverage'],
    [page.locator('.candidate').first(), 'Suggested case'],
  ]);
  await caption('Tick the suggestions you want and add them as drafts; review each one before marking it ready.');
  await point(page.getByRole('button', { name: /Add \d+ selected as drafts/ }));

  chapter = 'User · Run tests';
  await goTo(nav(/Run tests/), 1000);
  await caption('Run tests: choose the environment and preview what will run, be skipped or be blocked.');
  await pick(page.getByLabel('Environment'), { label: 'QA' });
  await shot('Run tests — preview', ['Choose environment', 'Preview: will run / skipped / blocked and why', 'Failure policy: continue or stop'], [
    [page.getByLabel('Environment'), 'Environment'],
    [page.getByRole('region', { name: 'Run preview' }), 'Preview'],
  ]);
  await click(page.getByRole('button', { name: /Start run/ }), 900);
  const vars = page.getByRole('dialog', { name: 'Run-time values' });
  if (await vars.isVisible().catch(() => false)) {
    await caption('If cases use variables you are asked for their values; they are pre-filled from the environment.');
    await click(vars.getByRole('button', { name: /^Continue/ }), 800);
  }
  await click(page.getByRole('dialog').getByRole('button', { name: 'Start run', exact: true }), 600);
  await expect(page.locator('.progress-wrap label')).toContainText('Run completed', { timeout: 30_000 });
  await caption('Results appear live, case by case.');
  await shot('Run tests — live results', ['Live progress and Cancel', 'Outcome per case', 'Login passes the session to later cases'], [[page.locator('.progress-wrap'), 'Progress']]);

  chapter = 'User · Reports';
  await goTo(nav(/Reports/), 1000);
  await click(page.getByRole('button', { name: /^Open report for run/ }).first(), 1200);
  await expect(page.getByRole('heading', { name: 'Overall result' })).toBeVisible();
  await caption('Reports: pass rate, outcome chart, per-service results and the full request/response of every case.');
  await shot('Reports', ['Pass rate and outcome chart', 'Filter and drill down to requests/responses', 'Export as HTML or JSON', 'Run history of your runs'], [
    [page.getByTestId('pass-rate'), 'Pass rate'],
    [page.getByRole('link', { name: 'Export HTML' }), 'Export'],
  ]);
  await page.locator('.results summary').first().scrollIntoViewIfNeeded();
  await click(page.locator('.results summary').first(), 1200);
  await caption('Passwords, tokens and env: secrets are masked everywhere.');

  chapter = 'User · Workflows';
  // A REST test-case file prepared the same way as Smoke SOAP, and the Smoke SOAP file saved above.
  const accountChecks = {
    schemaVersion: 1, name: 'Account checks', serviceId: rest.id, serviceName: rest.name,
    cases: [{
      id: 'acct', name: 'Get account', description: '', serviceId: rest.id, operationId: rest.operations.find((o) => o.name.startsWith('account (GET)'))!.id,
      enabled: true, status: 'ready', method: 'GET', path: '/api/accounts/${accountId}', headers: { Authorization: 'Bearer ${bearer}' }, body: '',
      assertions: [{ id: 'a1', type: 'jsonPathEquals', path: 'status', expected: 'ACTIVE' }], extract: [], dependsOn: [], tags: [],
    }],
  };
  const smokeSoap = await page.evaluate(() => (window as unknown as { __stsFiles: Record<string, string> }).__stsFiles['Smoke SOAP.json']);
  await goTo(nav(/^Workflows/), 1000);
  await caption('Workflows chain test-case files of several services and pass values between them.');
  await click(page.getByRole('button', { name: '+ New workflow' }), 600);
  await type(page.getByLabel('Workflow name'), 'Login then account');
  await click(page.getByRole('button', { name: '+ Add step' }), 600);
  const step1 = page.getByRole('listitem', { name: 'Step 1' });
  await pick(step1.getByLabel('Service'), { label: SOAP_SERVICE });
  await queueOpen(page, 'Smoke SOAP.json', smokeSoap);
  await click(step1.getByRole('button', { name: 'Load test-case file for step 1…' }), 600);
  await click(step1.getByRole('button', { name: 'Select none' }), 300);
  await click(step1.getByLabel('Step 1: include Login'), 300);
  await click(page.getByRole('button', { name: '+ Add step' }), 600);
  const step2 = page.getByRole('listitem', { name: 'Step 2' });
  await pick(step2.getByLabel('Service'), { label: REST_SERVICE });
  await queueOpen(page, 'Account checks.json', accountChecks);
  await click(step2.getByRole('button', { name: 'Load test-case file for step 2…' }), 600);
  await caption('Pass the session token from the SOAP login to the REST call as ${bearer}.');
  await click(page.getByRole('button', { name: '+ Add variable' }), 500);
  const v = page.getByRole('group', { name: 'Variable 1' });
  await type(v.getByLabel('Name'), 'bearer');
  await pick(v.getByLabel('From step'), { index: 1 });
  await pick(v.getByLabel('Response of test case'), { label: 'Login' });
  await pick(v.getByLabel('Read from'), 'xmlElement');
  await type(v.getByLabel('XML element'), 'SessionToken');
  await shot('Workflows', ['Step = service + test-case file + chosen cases', 'Per case: as saved, random data, enter at run time, or skip', 'Variables passed between steps', 'Test data from a template', 'Save to a file, then ▶ Run…'], [
    [step2, 'Step 2'],
    [v, 'Variable passed on'],
  ]);
  await saveNextAs(page, 'Login then account.json');
  await click(page.getByRole('button', { name: 'Save workflow' }), 900);
  await expect(status()).toContainText('saved to');

  chapter = 'User · Run workflow';
  await click(page.getByRole('button', { name: '▶ Run…' }), 1200);
  await pick(page.getByLabel('Environment'), { label: 'QA' });
  await caption('Run workflow shows every case by step and which variables each step sets.');
  await click(page.getByRole('button', { name: /Run workflow \(2 case/ }), 900);
  const wvars = page.getByRole('dialog', { name: 'Run-time values' });
  if (await wvars.isVisible().catch(() => false)) await click(wvars.getByRole('button', { name: /^Continue/ }), 800);
  await click(page.getByRole('dialog').getByRole('button', { name: 'Start workflow' }), 600);
  await expect(page.locator('.progress-wrap label')).toContainText('Workflow completed', { timeout: 30_000 });
  await caption('Both steps passed: the REST call used the token from the SOAP login.');
  await shot('Run workflow', ['Choose environment and failure policy', 'Preview by step', 'Results feed into Reports'], [[page.getByRole('region', { name: 'Workflow preview' }), 'Workflow preview']]);

  chapter = 'User · My account';
  await click(page.locator('.user-chip'), 1000);
  await caption('My account: change your password at any time (your other sessions are signed out) or sign out.');
  await shot('My account', ['Who is signed in and the role', 'Change password', 'Sign out'], [[page.locator('main form'), 'Change password']]);
  await signOut();

  // ---- Part 3: administrator helps users
  await card({ kind: 'part', title: 'Part 3 — Administrator', subtitle: 'Oversee projects and help users', bullets: ['See every user’s projects', 'Rename or delete any project', 'Act as a user to help them'] }, 5);
  chapter = 'Administrator · All projects';
  await signIn('admin', ADMIN_PW);
  await goTo(nav(/Administration/), 1200);
  const all = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'All projects', exact: true }) });
  await all.scrollIntoViewIfNeeded();
  await caption('All projects lists every user’s projects. Rename or Delete them here, or Open one as its owner.');
  await shot('Administration — all projects', ['Owner, services and operations', 'Rename / Delete any project', 'Open: switch to the owner’s data'], [[all, 'All projects']]);
  chapter = 'Administrator · Act as a user';
  await caption('Act as switches the whole studio to a user’s data — useful to help or to review their work.');
  await click(page.getByRole('button', { name: 'Act as priya' }), 1500);
  const banner = page.getByRole('note').filter({ hasText: 'Acting as Priya Sharma' });
  await expect(banner).toBeVisible();
  await caption('The yellow banner shows whose data you are working on. Everything you create now belongs to Priya.');
  await goTo(nav(/Reports/), 1200);
  await shot('Acting as a user', ['Banner: whose data you see', 'Same pages, the user’s data', '“Back to my data” returns'], [[banner, 'Acting-as banner']]);
  await click(banner.getByRole('button', { name: 'Back to my data' }), 1500);
  await caption('Back to my data returns to your own workspace.');

  await card({
    kind: 'summary', title: 'Summary',
    bullets: [
      'Admin: first sign-in admin / admin → new password → add users and roles',
      'User: sign in → link code + class naming → import → test cases → environment',
      'Then: generate from code → run → reports → workflows',
      'Admin helps with All projects and Act as',
      'Help: “What is this?” on every page, README.md and SETUP.md',
    ],
  }, 10, 'To summarise: the administrator signs in once with the default password, chooses a new one and adds users. Each user links their code and class naming, imports services, builds test cases, sets up an environment, and then generates, runs and reviews tests. Administrators oversee projects and can act as any user.');
}

await main();
