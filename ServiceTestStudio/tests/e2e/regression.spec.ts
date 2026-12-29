/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project, Run, RunListItem, Schedule, TestCase, TestCaseFile, Workflow } from '../../shared/types.ts';
import { installFilePickers, queueOpen, savedFile, saveNextAs } from './files.ts';
import { E2E_ADMIN_PASSWORD } from './global-setup.ts';
import packageInfo from '../../package.json' with { type: 'json' };

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, '..', 'fixtures', 'sample-soapui-project.xml');
const SECRET = 's3cr3t-value';
const SOAP_SERVICE = 'AccountBinding — Sample Bank (SOAP)';
const REST_SERVICE = 'Accounts REST — Sample Bank (REST)';
const MUTATE = { 'X-STS-Request': '1' };

test.describe.configure({ mode: 'serial' });

// Test cases and workflows are saved to (and opened from) files on the user's computer; the native dialogs are replaced by in-memory files.
test.beforeEach(async ({ page }) => installFilePickers(page));

test('release: reports the package version and serves the built UI @sanity', async ({ request, page }) => {
  const response = await request.get('/api/health');
  expect(response.ok()).toBeTruthy();
  expect(await response.json()).toMatchObject({ ok: true, version: packageInfo.version, build: expect.any(String) });
  await page.goto('/');
  await expect(page.locator('main h1')).toBeVisible();
});

test('themes: header choices apply across pages and survive reload without horizontal overflow @sanity', async ({ page }) => {
  await go(page, 'home');
  const picker = page.getByRole('combobox', { name: 'Theme', exact: true });
  await expect(picker.locator('option')).toHaveText([
    'Neon Console', 'Soothing Breeze', 'Retro Dotmatrix Printer Style', 'Vibrant Eco (Tamed)', 'Light Flash Theme', 'Beach Feel',
  ]);
  const signOut = await page.getByRole('button', { name: 'Sign out', exact: true }).boundingBox();
  const themeBox = await picker.boundingBox();
  expect(themeBox!.x).toBeGreaterThanOrEqual(signOut!.x + signOut!.width);
  expect(Math.abs(themeBox!.y - signOut!.y)).toBeLessThan(20);
  const backgrounds = new Set<string>();
  const themes = ['soothing-breeze', 'retro-dotmatrix', 'vibrant-eco-tamed', 'light-flash', 'beach-feel'];
  for (const theme of themes) {
    await picker.selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    backgrounds.add(await page.locator('body').evaluate((el) => getComputedStyle(el).background));
    await axe(page, `home theme ${theme}`);
    await page.getByRole('link', { name: /My account Password/ }).click();
    await expect(picker).toHaveValue(theme);
    await page.reload();
    await expect(picker).toHaveValue(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await axe(page, `account theme ${theme}`);
    await go(page, 'home');
  }
  expect(backgrounds.size).toBe(themes.length);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(picker).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await axe(page, 'compact beach feel theme header');
  for (const removed of ['brazil-disco', 'metallic-chic', 'pastel-meadow-sky', 'vibrant-fashion']) {
    await page.evaluate((theme) => localStorage.setItem('sts.theme', theme), removed);
    await page.reload();
    await expect(picker).toHaveValue('neon-console');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'neon-console');
    await expect(page.getByRole('status')).toContainText('saved theme is no longer available');
    expect(await page.evaluate(() => localStorage.getItem('sts.theme'))).toBe('neon-console');
  }
});

/** Files "saved on disk" by earlier tests (each test starts with a fresh browser page). */
const disk: Record<string, unknown> = {};

async function go(page: Page, hash: string) {
  await page.goto(`/#/${hash}`);
  await expect(page.locator('main h1')).toBeVisible();
}

async function sampleProject(request: APIRequestContext) {
  const projects = (await (await request.get('/api/projects')).json()) as Project[];
  const p = projects.find((x) => x.name === 'Sample Bank');
  if (!p) throw new Error('Sample Bank project has not been imported');
  const soap = p.services.find((s) => s.protocol === 'SOAP')!;
  const rest = p.services.find((s) => s.protocol === 'REST')!;
  const op = (svc: typeof soap, name: string) => svc.operations.find((o) => o.name.startsWith(name))!.id;
  return { p, soap, rest, op };
}

/** The "REST flow" test-case file (Get account + Invalid transfer); built here so tests that use it also run alone (e.g. `--grep @sanity`). */
async function restFlow(request: APIRequestContext): Promise<TestCaseFile> {
  const ids = await sampleProject(request);
  const restCase = (id: string, name: string, extra: Partial<TestCase>): TestCase => ({
    id, name, description: '', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'account (GET)'), enabled: true, status: 'ready',
    method: 'GET', path: '/api/accounts/{accountId}', headers: { Authorization: 'Bearer ${token}' }, body: '', extract: [], dependsOn: [], tags: [],
    assertions: [{ id: '1', type: 'statusCode', expected: '200' }, { id: '2', type: 'jsonPathEquals', path: 'status', expected: 'ACTIVE' }], ...extra,
  });
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'rest', serviceId: ids.rest.id, serviceName: ids.rest.name,
    cases: [
      restCase('r1', 'Get account', {}),
      restCase('r2', 'Invalid transfer', { operationId: ids.op(ids.rest, 'transfer (POST)'), method: 'POST', path: '/api/transfers', headers: {}, body: '{"from":"1001","to":"2002","amount":0}', assertions: [{ id: '1', type: 'statusCode', expected: '201' }] }),
    ],
  };
  disk['REST flow'] = file;
  return file;
}

const SHOTS = process.env.STS_E2E_SCREENSHOTS === '1';

/**
 * Screenshot of the whole page for the UI screenshot report. The viewport is grown to the page height for the shot,
 * because a "full page" capture repeats the fixed header and side bar in the middle of long pages.
 */
async function shot(page: Page, label: string) {
  if (!SHOTS || page.isClosed() || page.url() === 'about:blank') return;
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)).catch(() => size.height);
  if (height > size.height) await page.setViewportSize({ width: size.width, height: Math.min(height, 6000) });
  try {
    await test.info().attach(label, { body: await page.screenshot(), contentType: 'image/png' });
  } finally {
    if (height > size.height) await page.setViewportSize(size);
  }
}

test.afterEach(async ({ page }) => shot(page, 'Final screen'));

async function axe(page: Page, label: string) {
  // Elements fading in (e.g. notifications) are half transparent and would fail the contrast check; endless animations (logo, spinners) are ignored.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)))).catch(() => undefined);
  // Each checked UI state is also a screenshot of the UI report (run_e2e.ps1 -Headed).
  await shot(page, label);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `Accessibility violations on ${label}`).toEqual([]);
}

async function confirmDialog(page: Page, button: string) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Save as… to a file named `name`.json on "disk"; the saved content is remembered for later tests. */
async function saveAs(page: Page, name: string) {
  await saveNextAs(page, `${name}.json`);
  await page.getByRole('button', { name: /^Save (selected )?as…/ }).click();
  await expect(page.locator('.file-status')).toContainText(name);
  await expect(page.locator('.file-status')).toContainText('Saved');
  disk[name] = await savedFile(page, `${name}.json`);
}

/** Opens a test-case file from "disk" on the Test cases page. */
async function openCases(page: Page, name: string, file: unknown = disk[name]) {
  expect(file, `file "${name}" is available`).toBeTruthy();
  await queueOpen(page, `${name}.json`, file);
  await page.getByRole('button', { name: '📂 Open file…' }).click();
  await expect(page.locator('.file-status')).toContainText(name);
  await expect(page.locator('.file-status')).toContainText('Saved');
}

const soapEnv = (op: string, body: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:acc="http://example.com/account"><soapenv:Body><acc:${op}>${body}</acc:${op}></soapenv:Body></soapenv:Envelope>`;

/** Accepts the run-time variables prompt (if the selected cases use variables) with its pre-filled values. */
async function passVariables(page: Page) {
  const prompt = page.getByRole('dialog', { name: 'Run-time values' });
  const appeared = await prompt.waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false);
  if (appeared) {
    await prompt.getByRole('button', { name: /^Continue/ }).click();
    await expect(prompt).toBeHidden();
  }
}

async function startRunAndWait(page: Page) {
  await page.getByRole('button', { name: /Start run/ }).click();
  await passVariables(page);
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText(/Run (completed|cancelled)/, { timeout: 30_000 });
}

/** Chooses the test case of a workflow variable by its name (options read "TC001 · name"). */
async function pickVariableCase(group: Locator, caseName: string) {
  const select = group.getByLabel('Test case', { exact: true });
  await select.selectOption({ label: (await select.locator('option', { hasText: caseName }).first().textContent())!.trim() });
}

/** Picks the QA environment in a select (shown as "QA ★" while it is the default). */
async function selectQa(select: Locator) {
  await select.selectOption({ label: (await select.locator('option', { hasText: /^QA( ★)?$/ }).textContent())!.trim() });
}

/**
 * On the Run workflow page: runs every workflow of the list now against QA under the name `name` and waits until it has
 * finished. Pop-ups asking for "Run time" data are sent with their pre-filled values unless `answer` is false.
 */
async function runListNow(page: Page, name: string, answer = true) {
  const list = page.getByRole('list', { name: 'Workflows to run' });
  const n = await list.getByRole('listitem').count();
  for (let i = 1; i <= n; i++) await selectQa(page.getByLabel(`Environment of workflow ${i}`));
  await page.getByLabel('Name of this run (optional)').fill(name);
  await page.getByRole('button', { name: `▶ Run ${n} workflow(s)` }).click();
  // A "Run time" pop-up may open right after the confirmation closes.
  await page.getByRole('dialog').getByRole('button', { name: 'Run now', exact: true }).click();
  const sched = page.getByRole('listitem', { name: `Schedule ${name}` });
  const ask = page.getByRole('dialog', { name: 'Enter data for this test case' });
  const until = Date.now() + 45_000;
  for (;;) {
    if ((await sched.count()) && /Completed|Cancelled/.test((await sched.locator('.sch-head').textContent()) ?? '')) break;
    if (answer && (await ask.isVisible())) await ask.getByRole('button', { name: 'Send request' }).click();
    if (Date.now() > until) throw new Error(`The run "${name}" did not finish.`);
    await page.waitForTimeout(200);
  }
  return sched;
}

async function latestRun(request: APIRequestContext): Promise<Run> {
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  return (await (await request.get(`/api/runs/${runs[0].id}`)).json()) as Run;
}

function liveOutcome(page: Page, caseName: string) {
  return page.getByRole('row').filter({ has: page.getByRole('cell', { name: caseName, exact: false }) }).locator('td').nth(4);
}

test('security: CSP headers are sent and cross-site API writes are rejected @sanity', async ({ request }) => {
  const home = await request.get('/');
  expect(home.status()).toBe(200);
  const csp = home.headers()['content-security-policy'];
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self'");
  expect(home.headers()['x-content-type-options']).toBe('nosniff');
  const blocked = await request.post('/api/projects', { data: { content: '<x/>' } });
  expect(blocked.status()).toBe(403);
  const foreign = await request.post('/api/projects', { data: { content: '<x/>' }, headers: { ...MUTATE, Origin: 'http://evil.example.com' } });
  expect(foreign.status()).toBe(403);
});

test('home page guides new users through the workflow', async ({ page }) => {
  await go(page, 'home');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Service Test Studio');
  await expect(page.getByRole('listitem').filter({ hasText: 'Import your services' })).toBeVisible();
  await page.getByRole('button', { name: 'Import a project' }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  await expect(page.getByRole('link', { name: /Projects/ })).toHaveAttribute('aria-current', 'page');
  await axe(page, 'projects page');
});

test('AC-01: imports a SoapUI project after a preview and detects duplicates @sanity', async ({ page }) => {
  await go(page, 'projects');
  await page.getByLabel('SoapUI/REST project file (.xml)').setInputFiles(FIXTURE);
  const preview = page.getByLabel('Import preview');
  await expect(preview).toContainText('Preview: Sample Bank');
  await expect(preview).toContainText('2 (1 SOAP, 1 REST)');
  await expect(preview.locator('dd').nth(2)).toHaveText('7'); // operations
  await expect(preview.locator('dd').nth(4)).toHaveText('1'); // SoapUI test cases
  await expect(preview.locator('dd').nth(5)).toHaveText('1'); // unsupported (groovy)
  await expect(preview).toContainText('Step type "groovy" is not supported');
  await page.getByRole('button', { name: 'Import project' }).click();
  await expect(page).toHaveURL(/#\/services$/);
  await expect(page.getByRole('status').first()).toContainText('Imported "Sample Bank"');

  await go(page, 'projects');
  await page.getByLabel('SoapUI/REST project file (.xml)').setInputFiles(FIXTURE);
  await expect(page.getByLabel('Import preview')).toContainText('already imported as “Sample Bank”');
  await expect(page.getByRole('button', { name: 'Import as a copy' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Import preview')).toBeHidden();
  await expect(page.locator('.project-item')).toHaveCount(1);
});

test('AC-09: rejects unsafe XML during import without saving anything', async ({ page }) => {
  await go(page, 'projects');
  await page.getByLabel('SoapUI/REST project file (.xml)').setInputFiles({
    name: 'evil.xml',
    mimeType: 'text/xml',
    buffer: Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///c:/windows/win.ini">]><con:soapui-project xmlns:con="http://eviware.com/soapui/config">&e;</con:soapui-project>'),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'DTD' })).toBeVisible();
  await expect(page.locator('.project-item')).toHaveCount(1);
});

test('AC-02: creates a SOAP service from a WSDL URL with schema-based request templates', async ({ page }) => {
  await go(page, 'projects');
  await page.getByLabel('WSDL URL', { exact: true }).fill('http://127.0.0.1:4010/wsdl/account.wsdl');
  await page.getByLabel('Project name (optional)').fill('Account WSDL');
  await page.getByRole('button', { name: 'Load WSDL' }).click();
  const preview = page.getByLabel('WSDL preview');
  await expect(preview).toContainText('AccountService / AccountPort');
  await expect(preview).toContainText('SOAP 1.1');
  await expect(preview).toContainText('2 operation(s)');
  await page.getByRole('button', { name: 'Create service' }).click();
  await expect(page).toHaveURL(/#\/services$/);

  await page.getByLabel('Search operations').fill('GetBalance');
  const tree = page.getByRole('navigation', { name: 'Services and operations' });
  await tree.locator('details').filter({ hasText: 'AccountPort' }).getByRole('button', { name: 'GetBalance' }).click();
  const code = page.getByRole('region', { name: 'Example request body for GetBalance' });
  await expect(code).toContainText('<ser:AccountId>?</ser:AccountId>');
  await expect(code).toContainText('<!--Optional:-->');
  await expect(code).toContainText('<ser:FromDate>?</ser:FromDate>'); // from the included XSD
  await expect(page.getByText('urn:GetBalance')).toBeVisible();
});

test('AC-09: blocks WSDLs on hosts that are not allow-listed, including via redirects', async ({ page }) => {
  await go(page, 'projects');
  await page.getByLabel('WSDL URL', { exact: true }).fill('http://blocked.example.com/service?wsdl');
  await page.getByRole('button', { name: 'Load WSDL' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'is not in the allowed host list' })).toBeVisible();
  await page.getByLabel('WSDL URL', { exact: true }).fill('http://127.0.0.1:4010/wsdl/redirect');
  await page.getByRole('button', { name: 'Load WSDL' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'blocked.example.com' })).toBeVisible();
  await page.getByLabel('WSDL URL', { exact: true }).fill('http://127.0.0.1:4010/wsdl/doctype');
  await page.getByRole('button', { name: 'Load WSDL' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'DTD' })).toBeVisible();
});

test('environments: creates an environment with a server-side secret variable @sanity', async ({ page }) => {
  await go(page, 'environments');
  await page.getByRole('button', { name: '+ New environment' }).click();
  await page.getByLabel('Name', { exact: true }).fill('QA');
  for (const [k, v] of [['password', `env:E2E_SECRET_TOKEN`], ['token', 'tok-123'], ['accountId', '1001']]) {
    await page.getByRole('button', { name: '+ Add variable' }).click();
    const n = await page.getByLabel(/^Variable \d+ name$/).count();
    await page.getByLabel(`Variable ${n} name`).fill(k);
    await page.getByLabel(`Variable ${n} value`).fill(v);
  }
  await page.getByRole('button', { name: 'Save environments' }).click();
  await expect(page.getByRole('status').first()).toContainText('Environments saved');
  await page.getByRole('button', { name: '+ New environment' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Broken REST');
  await page.getByLabel(REST_SERVICE).fill('http://127.0.0.1:4011');
  await page.getByRole('button', { name: '+ Add variable' }).click();
  await page.getByLabel('Variable 1 name').fill('accountId');
  await page.getByLabel('Variable 1 value').fill('1001');
  await page.getByRole('button', { name: 'Save environments' }).click();
  await expect(page.getByRole('button', { name: 'Save environments' })).toBeDisabled();
  await axe(page, 'environments page');
});

test('AC-04: creates a case on the fly, saves to a file, reopens it, saves a copy, saves back and discards changes @sanity', async ({ page }) => {
  await go(page, 'services');
  const tree = page.getByRole('navigation', { name: 'Services and operations' });
  await tree.locator('details').filter({ hasText: 'Sample Bank' }).first().getByRole('button', { name: 'GetBalance' }).click();
  await page.getByRole('button', { name: 'Create test case from this request' }).click();
  await expect(page).toHaveURL(/#\/testcases$/);
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeVisible();

  await page.locator('.case-name').first().click();
  const caseDialog = page.getByRole('dialog', { name: 'Edit test case' });
  await expect(caseDialog).toBeVisible();
  await expect(caseDialog).toContainText('Case 1 of 1');
  // The list keeps the full width; details are not shown beside it.
  const listBox = (await page.getByRole('list', { name: 'Test cases in execution order' }).boundingBox())!;
  const cardBox = (await page.locator('main .card').filter({ hasText: 'Execution order' }).boundingBox())!;
  expect(listBox.width).toBeGreaterThan(cardBox.width * 0.85);
  const editor = page.getByRole('group', { name: /^Edit test case/ });
  await editor.getByLabel('Name', { exact: true }).fill('Balance of known account');
  await editor.getByRole('button', { name: '+ Add assertion' }).click();
  await editor.getByLabel('Assertion 3 type').selectOption('xmlElementEquals');
  await editor.getByLabel('Assertion 3 path').fill('Balance');
  await editor.getByLabel('Assertion 3 expected value').fill('250.00');
  await editor.getByRole('button', { name: 'Mark as ready' }).click();
  await expect(editor.getByText('✓ Ready')).toBeVisible();
  await axe(page, 'test case editor');
  // Close button at the top right of the popup; the edits stay in the list.
  const closeBox = (await caseDialog.getByRole('button', { name: 'Close' }).boundingBox())!;
  const dialogBox = (await caseDialog.boundingBox())!;
  expect(closeBox.x + closeBox.width).toBeGreaterThan(dialogBox.x + dialogBox.width - 40);
  expect(closeBox.y).toBeLessThan(dialogBox.y + 40);
  await caseDialog.getByRole('button', { name: 'Close' }).click();
  await expect(caseDialog).toBeHidden();
  await expect(page.locator('.case-name').first()).toContainText('Balance of known account');

  await saveNextAs(page, 'Regression SOAP.json');
  await page.getByRole('button', { name: 'Save', exact: true }).click(); // no file yet → asks for a location
  await expect(page.locator('.file-status')).toContainText('Regression SOAP');
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeHidden();
  const first = (await savedFile<TestCaseFile>(page, 'Regression SOAP.json'))!;
  expect(first.cases.map((c) => c.name)).toEqual(['Balance of known account']);

  // A reload keeps the cases in the Studio Library; opening the file from disk restores them exactly.
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.locator('.case-name')).toHaveCount(1);
  await openCases(page, 'Regression SOAP', first);
  await expect(page.getByLabel('Service', { exact: true })).toHaveValue(first.serviceId);
  await expect(page.locator('.case-name')).toHaveCount(1);
  await expect(page.locator('.case-name').first()).toContainText('Balance of known account');
  await expect(page.locator('.case-name').first()).toContainText('Ready');

  // Add a second case on the fly and Save As a copy; the original file stays unchanged.
  await page.getByRole('button', { name: '+ New test case' }).click();
  // A new case opens straight in the popup; Escape closes it.
  await expect(page.getByRole('dialog', { name: 'Edit test case' })).toContainText('Case 2 of 2');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit test case' })).toBeHidden();
  await saveAs(page, 'Regression SOAP copy');
  expect((await savedFile<TestCaseFile>(page, 'Regression SOAP.json'))!.cases).toHaveLength(1);
  expect((disk['Regression SOAP copy'] as TestCaseFile).cases).toHaveLength(2);

  // Save writes back to the open file without asking again.
  await page.locator('.case-name').nth(1).click();
  const popup = page.getByRole('dialog', { name: 'Edit test case' });
  await popup.getByRole('button', { name: 'Previous case' }).click();
  await expect(popup).toContainText('Case 1 of 2');
  await popup.getByRole('button', { name: 'Next case' }).click();
  await expect(popup).toContainText('Case 2 of 2');
  await expect(popup.getByRole('button', { name: 'Next case' })).toBeDisabled();
  await page.getByRole('group', { name: /^Edit test case/ }).getByLabel('Name', { exact: true }).fill('Edited and saved');
  await popup.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').first()).toContainText('Saved 2 test case(s) to “Regression SOAP copy.json”');
  expect((await savedFile<TestCaseFile>(page, 'Regression SOAP copy.json'))!.cases.map((c) => c.name)).toEqual(['Balance of known account', 'Edited and saved']);

  // Discard changes returns to the last saved state.
  await expect(page.getByRole('button', { name: 'Discard changes' })).toBeDisabled();
  await page.locator('.case-name').first().click();
  await page.getByRole('group', { name: /^Edit test case/ }).getByLabel('Name', { exact: true }).fill('Not kept');
  await page.getByRole('dialog', { name: 'Edit test case' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.case-name').first()).toContainText('Not kept');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page.getByRole('dialog')).toContainText('All unsaved changes are lost');
  await confirmDialog(page, 'Discard changes');
  await expect(page.locator('.case-name').first()).toContainText('Balance of known account');
  await expect(page.locator('.case-name')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Discard changes' })).toBeDisabled();

  // Unsaved cases can be run without saving them first.
  await page.getByRole('button', { name: '+ New test case' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '▶ Run without saving' }).click();
  await expect(page).toHaveURL(/#\/run$/);
  await expect(page.locator('main')).toContainText('unsaved changes will be used');
  await expect(page.locator('main table tbody tr')).toHaveCount(3);

  // A file that is not a test-case file is rejected with a message, before anything open is replaced.
  await go(page, 'testcases');
  await queueOpen(page, 'not-cases.json', { kind: 'sts-workflow', name: 'x' });
  await page.getByRole('button', { name: '📂 Open file…' }).click();
  await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: /not imported|Not a valid test-case file/ }).first()).toBeVisible();
  await expect(page.locator('.case-name')).toHaveCount(3);
});

function soapCases(ids: Awaited<ReturnType<typeof sampleProject>>): TestCase[] {
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const env = (op: string, body: string) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:acc="http://example.com/account"><soapenv:Body><acc:${op}>${body}</acc:${op}></soapenv:Body></soapenv:Envelope>`;
  return [
    { ...base, id: 'login', name: 'A Login', operationId: ids.op(ids.soap, 'Login'), body: env('Login', '<acc:UserId>user1</acc:UserId><acc:Password>${#Project#password}</acc:Password>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }], extract: [{ name: 'session', source: 'xmlElement', path: 'SessionToken' }] },
    { ...base, id: 'bal', name: 'B Balance known', operationId: ids.op(ids.soap, 'GetBalance'), dependsOn: ['login'], body: env('GetBalance', '<acc:AccountId>1001</acc:AccountId><acc:Session>${session}</acc:Session>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
    { ...base, id: 'unknown', name: 'C Balance unknown', operationId: ids.op(ids.soap, 'GetBalance'), body: env('GetBalance', '<acc:AccountId>9999</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'StatusCode', expected: '0' }] },
    { ...base, id: 'close', name: 'D Close account faults', operationId: ids.op(ids.soap, 'CloseAccount'), body: env('CloseAccount', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultPresent' }] },
    { ...base, id: 'disabled', name: 'E Disabled case', enabled: false, operationId: ids.op(ids.soap, 'GetBalance'), body: env('GetBalance', ''), assertions: [{ id: '1', type: 'statusCode', expected: '200' }] },
    { ...base, id: 'draft', name: 'F Draft case', status: 'draft', operationId: ids.op(ids.soap, 'GetBalance'), body: env('GetBalance', ''), assertions: [{ id: '1', type: 'statusCode', expected: '200' }] },
    { ...base, id: 'dep', name: 'G Depends on disabled', dependsOn: ['disabled'], operationId: ids.op(ids.soap, 'GetBalance'), body: env('GetBalance', ''), assertions: [{ id: '1', type: 'statusCode', expected: '200' }] },
    { ...base, id: 'unmapped', name: 'H Unknown operation', operationId: 'other-service/DoesNotExist', body: '', assertions: [{ id: '1', type: 'statusCode', expected: '200' }] },
  ];
}

test('AC-03/05/06: imports a test-case file for one service and runs it in order with dependencies @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const file: TestCaseFile = { schemaVersion: 1, name: 'flow', serviceId: ids.soap.id, serviceName: ids.soap.name, cases: soapCases(ids) };

  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByRole('button', { name: 'Import…' }).click();
  await page.getByLabel('Test-case file', { exact: true }).last().setInputFiles({ name: 'flow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const preview = page.getByLabel('Test-case import preview');
  await expect(preview).toContainText('8 test case(s) will be added');
  await expect(preview).toContainText('"H Unknown operation": operation "other-service/DoesNotExist" does not exist');
  await page.getByRole('button', { name: 'Add 8 case(s)' }).click();
  await expect(page.locator('.case-name')).toHaveCount(8);
  await expect(page.locator('.case-row').nth(4)).toHaveClass(/disabled/);

  // Reorder: move "C" above "B" and back again to verify order controls.
  await page.getByRole('button', { name: 'Move C Balance unknown up' }).click();
  await expect(page.locator('.case-name').nth(1)).toContainText('C Balance unknown');
  await page.getByRole('button', { name: 'Move C Balance unknown down' }).click();
  await expect(page.locator('.case-name').nth(1)).toContainText('B Balance known');
  await saveAs(page, 'SOAP flow');
  expect((disk['SOAP flow'] as TestCaseFile).cases.map((c) => c.name)).toEqual(['A Login', 'B Balance known', 'C Balance unknown', 'D Close account faults', 'E Disabled case', 'F Draft case', 'G Depends on disabled', 'H Unknown operation']);

  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const previewTable = page.getByRole('region', { name: 'Run preview' });
  await expect(previewTable).toContainText('Will be skipped — Disabled');
  await expect(previewTable.getByRole('row').filter({ hasText: 'F Draft case' })).toContainText('Blocked — Draft');
  await expect(page.getByRole('button', { name: /Start run \(4 will run\)/ })).toBeVisible();
  await axe(page, 'run page');

  await page.getByRole('button', { name: /Start run/ }).click();
  await passVariables(page);
  await expect(page.getByRole('dialog')).toContainText('may create, change or delete data');
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText('Run completed', { timeout: 30_000 });

  const expected: Record<string, string> = {
    'A Login': 'Passed', 'B Balance known': 'Passed', 'C Balance unknown': 'Failed', 'D Close account faults': 'Passed',
    'E Disabled case': 'Skipped', 'F Draft case': 'Blocked', 'G Depends on disabled': 'Blocked', 'H Unknown operation': 'Blocked',
  };
  for (const [name, outcome] of Object.entries(expected)) await expect(liveOutcome(page, name)).toContainText(outcome);

  // Stop-on-failure policy: everything after the first failure is "not run", disabled stays "skipped".
  await page.getByLabel('Stop the run').check();
  await startRunAndWait(page);
  const stop: Record<string, string> = { 'A Login': 'Passed', 'B Balance known': 'Passed', 'C Balance unknown': 'Failed', 'D Close account faults': 'Not run', 'E Disabled case': 'Skipped', 'F Draft case': 'Not run' };
  for (const [name, outcome] of Object.entries(stop)) await expect(liveOutcome(page, name)).toContainText(outcome);
});

test('AC-06/09: cancellation, transport errors and secret masking are reported correctly', async ({ page, request }) => {
  const ids = await sampleProject(request);
  // Cancellation: a slow request followed by another case.
  const slowFile: TestCaseFile = {
    schemaVersion: 1, name: 'slow', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { id: 's1', name: 'Slow call', description: '', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'Slow'), enabled: true, status: 'ready', headers: {}, body: '<x:Envelope xmlns:x="http://schemas.xmlsoap.org/soap/envelope/"><x:Body><Slow/></x:Body></x:Envelope>', assertions: [{ id: '1', type: 'statusCode', expected: '200' }], extract: [], dependsOn: [], tags: [] },
      { id: 's2', name: 'After slow', description: '', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'GetBalance'), enabled: true, status: 'ready', headers: {}, body: '<GetBalance/>', assertions: [{ id: '1', type: 'statusCode', expected: '200' }], extract: [], dependsOn: [], tags: [] },
    ],
  };
  await go(page, 'testcases');
  await openCases(page, 'Slow flow', slowFile);
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByRole('button', { name: /Start run/ }).click();
  await passVariables(page);
  await confirmDialog(page, 'Start run');
  await expect(page.getByRole('button', { name: '■ Cancel run' })).toBeVisible();
  await page.getByRole('button', { name: '■ Cancel run' }).click();
  await confirmDialog(page, 'Cancel run');
  await expect(page.locator('.progress-wrap label')).toContainText('Run cancelled', { timeout: 15_000 });
  await expect(liveOutcome(page, 'Slow call')).toContainText('Cancelled');
  await expect(liveOutcome(page, 'After slow')).toContainText('Not run');

  // REST: a passing run using variables, then a transport error against an unreachable endpoint.
  await page.getByRole('link', { name: /Test cases/ }).click();
  await openCases(page, 'REST flow', await restFlow(request));
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  await startRunAndWait(page);
  await expect(liveOutcome(page, 'Get account')).toContainText('Passed');
  await expect(liveOutcome(page, 'Invalid transfer')).toContainText('Failed');

  await page.getByLabel('Environment').selectOption({ label: 'Broken REST' });
  await expect(page.getByText('http://127.0.0.1:4011', { exact: true })).toBeVisible();
  await startRunAndWait(page);
  // token is not defined in "Broken REST", so the first case is blocked before sending; the second hits the dead endpoint.
  await expect(liveOutcome(page, 'Get account')).toContainText('Blocked');
  await expect(liveOutcome(page, 'Invalid transfer')).toContainText('Error');

  // Secret masking in stored runs and exports.
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  for (const r of runs) {
    const full = await (await request.get(`/api/runs/${r.id}`)).text();
    expect(full).not.toContain(SECRET);
    const html = await (await request.get(`/api/runs/${r.id}/export?format=html`)).text();
    expect(html).not.toContain(SECRET);
  }
});

test('run tests: the service URL defaults to the environment and can be changed from a list or typed for one run @sanity', async ({ page, request }) => {
  await go(page, 'testcases');
  await openCases(page, 'REST flow', await restFlow(request));
  await page.getByRole('link', { name: /Run tests/ }).click();
  const url = page.getByLabel('Service URL', { exact: true });
  await page.getByLabel('Environment').selectOption({ label: 'Broken REST' });
  await expect(url).toHaveValue('http://127.0.0.1:4011');
  await expect(url.locator('option')).toHaveText(['http://127.0.0.1:4011 — Broken REST environment (default)', 'http://127.0.0.1:4010 — service definition', 'Custom URL…']);

  // A URL typed by the user must be a full http(s) address.
  await url.selectOption({ label: 'Custom URL…' });
  await page.getByLabel('Custom service URL').fill('not a url');
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a full http:// or https:// address.' })).toBeVisible();
  await page.getByRole('button', { name: /Start run/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The custom service URL is not valid' }).first()).toBeVisible();
  await page.getByLabel('Custom service URL').fill('http://127.0.0.1:4010');
  await expect(page.locator('code').filter({ hasText: 'http://127.0.0.1:4010' })).toBeVisible();

  // Changing the environment returns to its own URL; picking another URL from the list applies to this run only.
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  await expect(url).toHaveValue('http://127.0.0.1:4010');
  await page.getByLabel('Environment').selectOption({ label: 'Broken REST' });
  await expect(url).toHaveValue('http://127.0.0.1:4011');
  await url.selectOption('http://127.0.0.1:4010');
  await expect(page.locator('code').filter({ hasText: 'http://127.0.0.1:4010' })).toBeVisible();
  await startRunAndWait(page);
  // The transfer reaches the live service (HTTP 400 → Failed) instead of the dead endpoint of "Broken REST" (Error).
  await expect(liveOutcome(page, 'Invalid transfer')).toContainText('Failed');
  const latest = ((await (await request.get('/api/runs')).json()) as RunListItem[])[0];
  expect(latest.environmentName).toBe('Broken REST · service URL http://127.0.0.1:4010');
  const run = (await (await request.get(`/api/runs/${latest.id}`)).json()) as Run;
  expect(run.results.find((r) => r.name === 'Invalid transfer')?.request?.url).toBe('http://127.0.0.1:4010/api/transfers');
  const env = ((await (await request.get('/api/environments')).json()) as Array<{ name: string; endpoints: Record<string, string> }>).find((e) => e.name === 'Broken REST');
  expect(Object.values(env!.endpoints)).toEqual(['http://127.0.0.1:4011']);

  const bad = await request.post('/api/runs', { headers: MUTATE, data: { cases: [(disk['REST flow'] as TestCaseFile).cases[0]], endpoint: 'ftp://x' } });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error).toContain('not valid');
});

test('AC-08: the overall report shows correct counts, chart and drill-down, and exports', async ({ page, request }) => {
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  const target = runs.find((r) => r.testCaseFile === 'SOAP flow' && r.summary.selected === 8 && r.summary.notRun === 0);
  expect(target, 'the continue-policy SOAP run').toBeTruthy();
  const run = (await (await request.get(`/api/runs/${target!.id}`)).json()) as Run;
  expect(run.summary).toMatchObject({ selected: 8, executed: 4, passed: 3, failed: 1, skipped: 1, blocked: 3, passRate: 0.75 });

  await go(page, `reports/${target!.id}`);
  await expect(page.getByRole('heading', { name: 'Overall result' })).toBeVisible();
  await expect(page.getByTestId('pass-rate')).toHaveText('75%');
  await expect(page.getByRole('img', { name: /Outcome distribution: Passed 3, Failed 1, Blocked 3, Skipped 1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Show chart data as a table' }).click();
  await expect(page.getByRole('table', { name: 'Outcome counts' }).getByRole('row', { name: /Blocked 3/ })).toBeVisible();
  await page.getByLabel('Outcome', { exact: true }).selectOption('failed');
  await expect(page.locator('.results > li')).toHaveCount(1);
  await page.locator('.results summary').first().click();
  await expect(page.locator('.result-detail')).toContainText('Expected <StatusCode> = "0", got "404"');
  await expect(page.getByRole('region', { name: 'Response' })).toContainText('Account not found');
  await axe(page, 'report dashboard');

  // A run with nothing executed reports N/A rather than 0%.
  const cancelled = runs.find((r) => r.summary.executed === 0);
  if (cancelled) {
    await go(page, `reports/${cancelled.id}`);
    await expect(page.getByTestId('pass-rate')).toHaveText('N/A');
  }

  const html = await request.get(`/api/runs/${target!.id}/export?format=html`);
  expect(html.headers()['content-disposition']).toContain('attachment');
  const body = await html.text();
  expect(body).toContain('Test run report');
  expect(body).toContain('Pass rate 75%');
  expect(body).not.toContain('<script');
  const json = (await (await request.get(`/api/runs/${target!.id}/export?format=json`)).json()) as Run;
  expect(json.results.map((r) => r.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

test('GEN: deep analysis follows every layer, resolves status codes and creates runnable cases with sample data', async ({ page }) => {
  await go(page, 'generate');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByLabel('GetBalance').check();
  await page.getByLabel('Login').check();
  await page.getByLabel('Analysis depth (layers)').fill('6');
  await page.getByRole('button', { name: 'Analyse code and suggest tests' }).click();
  const coverage = page.getByRole('region', { name: 'Generation coverage by operation' });
  await expect(coverage.getByRole('row', { name: /GetBalance/ })).toContainText('Candidates found');
  await expect(coverage.getByRole('row', { name: /GetBalance/ })).toContainText(/decision point\(s\) in \d+ method\(s\) across [3-9] file\(s\)/);
  await expect(coverage.getByRole('row', { name: /Login/ })).toContainText('Not mapped to code');
  const suggestions = page.locator('.candidate');
  // Layer 2: every rule inside AccountValidator.isValidAccountId becomes its own case with the exact status code.
  for (const rule of ['AccountId is missing (null)', 'AccountId length < 4', 'AccountId contains a non-digit character']) {
    await expect(suggestions.filter({ hasText: rule }).first()).toContainText('INVALID_ACCOUNT (StatusCode 4102)');
  }
  // Layer 3: a condition inside AccountGatewayBean (behind the AccountGateway interface) mapped to a SOAP fault.
  const deep = suggestions.filter({ hasText: 'AccountId starts with "9"' });
  await expect(deep).toContainText('AccountGatewayBean.accountExists');
  await expect(deep).toContainText('soapFaultPresent');
  await expect(suggestions.filter({ hasText: 'Currency = "EUR"' })).toContainText('StatusCode 4105');
  // Sample data that triggers the path is shown per case.
  const short = suggestions.filter({ hasText: 'AccountId length < 4' }).first();
  await short.getByText(/^Sample data/).click();
  await expect(short.getByRole('region', { name: /Sample data for/ })).toContainText('AccountId length < 4');
  await expect(suggestions.filter({ hasText: 'happy path → SUCCESS (StatusCode 0)' })).toBeVisible();
  await axe(page, 'generate page');

  // Login has no LoginProcessor.java: locate the class manually by folder, name fragment and code snippet.
  await page.getByRole('button', { name: 'Find the class for Login' }).click();
  const finder = page.getByRole('region', { name: /Find the class for/ });
  await finder.getByLabel(/Folder/).fill('../../..');
  await finder.getByRole('button', { name: /Search classes/ }).click();
  await expect(finder.getByRole('alert')).toContainText('outside the workspace folder');
  await finder.getByLabel(/Folder/).fill('ServiceTestStudio/tests/fixtures/src');
  await finder.getByLabel(/Part of the class name/).fill('Authentication');
  await finder.getByLabel(/Code snippet/).fill('processLogin(');
  await finder.getByRole('button', { name: /Search classes/ }).click();
  const found = finder.getByRole('region', { name: 'Class search results' });
  await expect(found).toContainText('1 matching class(es)');
  await expect(found).toContainText('AuthenticationService');
  await expect(found).toContainText('public LoginWSRs processLogin');
  await axe(page, 'class finder');
  await found.getByRole('button', { name: /Generate from selected class/ }).click();
  await expect(coverage.getByRole('row', { name: /Login/ })).toContainText('Candidates found');
  const invalidCreds = suggestions.filter({ hasText: /Login – .*INVALID_CREDENTIALS \(StatusCode 4201\)/ }).first();
  await expect(invalidCreds).toContainText('AuthenticationService.java');
  await expect(invalidCreds).toContainText('Class chosen manually');
  // Analysis focuses on the method containing the snippet, so the other operation in the class is ignored.
  await expect(suggestions.filter({ hasText: 'LOGGED_OUT' })).toHaveCount(0);

  // The Login sample request needs environment-specific values; add them to the QA environment in one step.
  await page.getByRole('button', { name: /Add \d+ variable\(s\) to an environment/ }).click();
  await expect(page.getByRole('dialog')).toContainText('UserId');
  await confirmDialog(page, 'QA');
  await expect(page.getByRole('status').first()).toContainText('variable(s) to “QA”');

  await page.getByRole('button', { name: /Add \d+ selected as drafts/ }).click();
  await expect(page).toHaveURL(/#\/testcases$/);
  const happy = page.locator('.case-name').filter({ hasText: 'GetBalance – happy path' });
  await expect(happy).toContainText('Draft');
  await happy.click();
  const editor = page.getByRole('group', { name: /^Edit test case/ });
  await expect(editor).toContainText('Generated from source code');
  await editor.getByRole('button', { name: 'Mark as ready' }).click();
  await page.getByRole('dialog', { name: 'Edit test case' }).getByRole('button', { name: 'Close' }).click();
  await saveAs(page, 'Generated GetBalance');

  // The generated happy-path case with its synthetic sample data runs green against the service.
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  await page.getByRole('button', { name: 'Select none' }).click();
  await page.getByLabel(/^Include GetBalance – happy path/).check();
  await startRunAndWait(page);
  await expect(liveOutcome(page, 'GetBalance – happy path')).toContainText('Passed');

  await page.getByRole('link', { name: /Generate from code/ }).click();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
  await page.getByLabel('account (GET)').check();
  await page.getByRole('button', { name: 'Analyse code and suggest tests' }).click();
  await expect(page.locator('.candidate').filter({ hasText: 'path accountId is missing (null)' })).toContainText('HTTP 400');
  await expect(page.locator('.candidate').filter({ hasText: 'AuthorizationFailedException → HTTP 401' })).toContainText('AccountController.java');
});

test('the case editor fills a request with sample data, and unsaved work is protected', async ({ page }) => {
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByRole('button', { name: '+ New test case' }).click();
  const editor = page.getByRole('group', { name: /^Edit test case/ });
  await editor.getByLabel('Request body').fill('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><x:Rq xmlns:x="urn:x"><x:Email>?</x:Email><x:SessionID>?</x:SessionID><x:Amount>?</x:Amount></x:Rq></s:Body></s:Envelope>');
  await editor.getByRole('button', { name: /Fill with sample data/ }).click();
  // Messages are shown inside the popup while it is open.
  await expect(page.getByRole('dialog', { name: 'Edit test case' }).getByRole('status')).toContainText('SessionID');
  const body = await editor.getByLabel('Request body').inputValue();
  expect(body).toContain('<x:Email>test.user@example.com</x:Email>');
  expect(body).toContain('<x:SessionID>${SessionID}</x:SessionID>');
  expect(body).toContain('<x:Amount>10.00</x:Amount>');
  await page.keyboard.press('Escape');

  // Switching services keeps the unsaved test cases of the first service in the Studio Library.
  await page.getByRole('link', { name: /Generate from code/ }).click();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
  await page.getByLabel('account (GET)').check();
  await page.getByRole('button', { name: 'Analyse code and suggest tests' }).click();
  await page.getByRole('button', { name: /Add \d+ selected as drafts/ }).click();
  await expect(page).toHaveURL(/#\/testcases$/);
  // Back on the first service, its unsaved case is still open.
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await expect(page.locator('.case-name')).toHaveCount(1);
  await expect(page.locator('.file-status')).toContainText('Unsaved changes');
});

test('Studio Library: Save in Studio Library keeps test cases for the session across services and reloads, workflows use them, and sign-out clears them @sanity', async ({ browser, baseURL, request }) => {
  const ids = await sampleProject(request);
  // A separate sign-in, so signing out does not end the session the other tests use.
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const p = await ctx.newPage();
    await installFilePickers(p);
    await p.goto('/');
    await p.getByLabel('User name').fill('admin');
    await p.getByLabel('Password').fill(E2E_ADMIN_PASSWORD);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await expect(p.getByRole('heading', { level: 1 })).toHaveText('Welcome to Service Test Studio');

    await go(p, 'testcases');
    await p.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
    await p.getByRole('button', { name: 'Import…' }).click();
    const file: TestCaseFile = { schemaVersion: 1, name: 'lib', serviceId: ids.soap.id, serviceName: ids.soap.name, cases: soapCases(ids).slice(0, 3) };
    await p.getByLabel('Test-case file', { exact: true }).last().setInputFiles({ name: 'lib.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await p.getByRole('button', { name: 'Add 3 case(s)' }).click();
    await expect(p.locator('.case-name')).toHaveCount(3);

    // Another service, then back: the imported cases are still there.
    await p.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
    await expect(p.locator('.case-name')).toHaveCount(0);
    await p.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
    await expect(p.locator('.case-name')).toHaveCount(3);

    // A reload keeps them too; imported cases are saved in the Studio Library by default.
    await p.reload();
    await expect(p.locator('main h1')).toBeVisible();
    await expect(p.getByLabel('Service', { exact: true })).toHaveValue(ids.soap.id);
    await expect(p.locator('.case-name')).toHaveCount(3);
    const library = p.getByRole('list', { name: 'Studio Library' });
    await expect(library.getByRole('listitem')).toHaveCount(1);
    await expect(library).toContainText('AccountBinding tests');
    await expect(library).toContainText('3 case(s)');
    await expect(p.locator('.file-status')).toContainText('up to date');
    await axe(p, 'test cases with Studio Library');

    // Save writes the current state to the file the user chooses.
    await saveNextAs(p, 'Library cases.json');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(p.locator('.file-status')).toContainText('Library cases');
    expect((await savedFile<TestCaseFile>(p, 'Library cases.json'))!.cases).toHaveLength(3);

    // Save in Studio Library updates the linked item; for new cases it asks for a name.
    await p.getByRole('button', { name: '+ New test case' }).click();
    await p.keyboard.press('Escape');
    await expect(p.locator('.file-status')).toContainText('older copy');
    await p.getByRole('button', { name: '💾 Save in Studio Library' }).click();
    await expect(p.locator('.file-status')).toContainText('up to date');
    await expect(library).toContainText('4 case(s)');
    await p.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
    await p.getByRole('button', { name: '+ New test case' }).click();
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: '💾 Save in Studio Library' }).click();
    await p.getByRole('dialog').getByLabel('Name').fill('REST smoke');
    await confirmDialog(p, 'Save');
    await expect(library.getByRole('listitem')).toHaveCount(2);
    await expect(library).toContainText('REST smoke');

    // Workflow steps take their test cases from the Studio Library.
    await go(p, 'workflows');
    await p.getByRole('button', { name: '+ New workflow' }).click();
    await p.getByLabel('Workflow name').fill('From library');
    await p.getByRole('button', { name: '+ Add step' }).click();
    const step1 = p.getByRole('listitem', { name: 'Step 1' });
    await step1.getByLabel('Or use test cases from the Studio Library').selectOption({ label: 'AccountBinding tests — AccountBinding (4 case(s))' });
    await expect(step1.getByLabel('Service')).toHaveValue(ids.soap.id);
    await expect(step1).toContainText('of 4 selected');
    await p.getByRole('button', { name: '+ Add step' }).click();
    const step2 = p.getByRole('listitem', { name: 'Step 2' });
    await step2.getByLabel('Service').selectOption({ label: REST_SERVICE });
    await expect(step2.getByLabel('Or use test cases from the Studio Library').locator('option')).toHaveCount(2);
    await step2.getByLabel('Or use test cases from the Studio Library').selectOption({ label: 'REST smoke — Accounts REST (1 case(s))' });
    await expect(step2).toContainText('REST smoke');
    await axe(p, 'workflow step from Studio Library');
    await saveNextAs(p, 'From library.json');
    await p.getByRole('button', { name: 'Save workflow' }).click();
    const wf = (await savedFile<Workflow>(p, 'From library.json'))!;
    expect(wf.steps.map((s) => [s.testCaseFile, s.cases.length])).toEqual([['AccountBinding tests', 4], ['REST smoke', 1]]);

    // Unsaved changes and the Studio Library trigger a warning before sign-out; signing out clears the Studio Library.
    await go(p, 'testcases');
    await p.getByRole('button', { name: '+ New test case' }).click();
    await p.keyboard.press('Escape');
    await p.getByRole('banner').getByRole('button', { name: 'Sign out' }).click();
    await expect(p.getByRole('dialog')).toContainText('Signing out clears the Studio Library');
    await confirmDialog(p, 'Sign out');
    await expect(p.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await p.getByLabel('User name').fill('admin');
    await p.getByLabel('Password').fill(E2E_ADMIN_PASSWORD);
    await p.getByRole('button', { name: 'Sign in' }).click();
    await expect(p.locator('main h1')).toBeVisible();
    await go(p, 'testcases');
    await expect(p.getByLabel('Service', { exact: true })).toHaveValue('');
    await expect(p.getByRole('list', { name: 'Studio Library' })).toHaveCount(0);
  } finally {
    await ctx.close();
  }
});

test('bulk "Mark selected ready" applies only to high/medium-confidence generated cases without problems', async ({ page }) => {
  await go(page, 'testcases');
  await openCases(page, 'Generated GetBalance');
  await page.getByRole('button', { name: '+ New test case' }).click(); // a manual case has no confidence rating
  await page.getByRole('dialog', { name: 'Edit test case' }).getByRole('button', { name: 'Close' }).click();
  const rows = page.locator('.case-row');
  await expect(rows.first()).toBeVisible();
  const readyBefore = await rows.filter({ hasText: 'Ready' }).count();

  await page.getByLabel('Select all test cases').check();
  const markButton = page.getByRole('button', { name: /Mark selected ready \(\d+ of \d+ eligible\)/ });
  await expect(markButton).toBeVisible();
  await axe(page, 'test cases bulk actions');
  await markButton.click();
  const notice = page.getByRole('status').first();
  await expect(notice).toContainText(/Marked \d+ case\(s\) ready/);
  await expect(notice).toContainText('already ready');
  await expect(notice).toContainText('not high/medium-confidence');

  const rowTexts = await rows.evaluateAll((els) => els.map((el) => el.textContent ?? ''));
  for (const text of rowTexts) {
    if (/high confidence|medium confidence/.test(text)) expect(text, text).toContain('Ready');
    else expect(text, text).toContain('Draft');
  }
  expect(await rows.filter({ hasText: 'Ready' }).count()).toBeGreaterThan(readyBefore);
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeVisible();

  // "Select high & medium confidence" only picks cases that are still eligible (none left now).
  await page.getByLabel('Select all test cases').uncheck();
  await page.getByRole('button', { name: 'Select high & medium confidence' }).click();
  await expect(page.getByRole('button', { name: /Mark selected ready/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  expect((await savedFile<TestCaseFile>(page, 'Generated GetBalance.json'))!.cases.some((c) => !c.generated)).toBe(true);
});

test('starting a run asks for run-time variable values, which can be skipped', async ({ page, request }) => {
  await go(page, 'testcases');
  await openCases(page, 'REST flow', await restFlow(request));
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'Service default endpoints' });

  await page.getByRole('button', { name: /Start run/ }).click();
  const prompt = page.getByRole('dialog', { name: 'Run-time values' });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByLabel('Value for token')).toHaveAttribute('type', 'password');
  await prompt.getByLabel('Value for accountId').fill('1001');
  await prompt.getByLabel('Value for token').fill('tok-123');
  await axe(page, 'run-time values dialog');
  await prompt.getByRole('button', { name: 'Continue with 2 value(s)' }).click();
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText('Run completed', { timeout: 30_000 });
  await expect(liveOutcome(page, 'Get account')).toContainText('Passed');

  // Values are offered again for the next run; skipping one leaves it out, so the case that needs it is blocked.
  await page.getByRole('button', { name: /Start run/ }).click();
  await expect(prompt.getByLabel('Value for accountId')).toHaveValue('1001');
  await prompt.getByRole('switch', { name: 'Skip token' }).check();
  await expect(prompt.getByLabel('Value for token')).toBeDisabled();
  await expect(prompt).toContainText('Skipped — Cases that need it will be blocked.');
  await prompt.getByRole('button', { name: 'Continue with 1 value(s)' }).click();
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText('Run completed', { timeout: 30_000 });
  await expect(liveOutcome(page, 'Get account')).toContainText('Blocked');
  await expect(liveOutcome(page, 'Invalid transfer')).toContainText('Failed');

  // Cancelling the prompt does not start a run.
  await page.getByRole('button', { name: /Start run/ }).click();
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByRole('dialog')).toBeHidden();

  // Reports name the run-time variables but never store their values.
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  const latest = (await (await request.get(`/api/runs/${runs[0].id}`)).json()) as Run;
  expect(latest.runtimeVariables).toEqual(['accountId']);
  const blocked = latest.results.find((r) => r.name === 'Get account');
  expect(blocked?.reason).toContain('token');
  const previous = await (await request.get(`/api/runs/${runs[1].id}`)).text();
  expect(previous).not.toContain('tok-123');
});

test('run tests: the run-time values dialog fills variables with random data, one at a time or all at once (credentials are left as they are) @sanity', async ({ page, request }) => {
  await go(page, 'testcases');
  await openCases(page, 'REST flow', await restFlow(request));
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'Service default endpoints' });
  await page.getByRole('button', { name: /Start run/ }).click();
  const prompt = page.getByRole('dialog', { name: 'Run-time values' });
  await expect(prompt.getByLabel('Value for accountId')).toHaveValue('');

  await prompt.getByRole('button', { name: 'Random data for accountId' }).click();
  const first = await prompt.getByLabel('Value for accountId').inputValue();
  expect(first).not.toBe('');
  await expect(prompt).toContainText('Random data — click Random again for a new value, or type over it.');
  // "Random for all" fills every variable except credentials and sessions, which keep their (empty) value.
  await prompt.getByRole('button', { name: 'Random for all' }).click();
  await expect(prompt.getByLabel('Value for accountId')).not.toHaveValue('');
  await expect(prompt.getByLabel('Value for token')).toHaveValue('');
  // A sensitive variable can still get random data on its own, and typing over a random value makes it a typed value.
  await prompt.getByRole('button', { name: 'Random data for token' }).click();
  await expect(prompt.getByLabel('Value for token')).not.toHaveValue('');
  await prompt.getByLabel('Value for token').fill('tok-123');
  await axe(page, 'run-time values with random data');
  const accountId = await prompt.getByLabel('Value for accountId').inputValue();
  await prompt.getByRole('button', { name: 'Continue with 2 value(s)' }).click();
  const start = page.getByRole('dialog', { name: 'Start test run?' });
  await expect(start).toContainText('Random data for: accountId');
  await expect(start).toContainText('Run-time values provided for: token');
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText('Run completed', { timeout: 30_000 });

  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  const latest = (await (await request.get(`/api/runs/${runs[0].id}`)).json()) as Run;
  expect([...latest.runtimeVariables!].sort()).toEqual(['accountId', 'token']);
  expect(latest.results.find((r) => r.name === 'Get account')?.request?.url).toContain(`/${encodeURIComponent(accountId)}`);

  // Random values are not remembered: the next run asks again.
  await page.getByRole('button', { name: /Start run/ }).click();
  await expect(prompt.getByLabel('Value for accountId')).toHaveValue('');
  await expect(prompt.getByLabel('Value for token')).toHaveValue('tok-123');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
});

test('SoapUI test steps can be imported as draft cases; unsupported steps are listed', async ({ page }) => {
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByRole('button', { name: 'Import…' }).click();
  await page.getByLabel(/SoapUI test steps from/).check();
  await page.getByRole('button', { name: 'Find SoapUI test steps' }).click();
  const preview = page.getByLabel('Test-case import preview');
  await expect(preview).toContainText('1 test case(s) will be added');
  await expect(preview).toContainText('Smoke / Balance flow / Log script: Step type "groovy" is not supported');
  await page.getByRole('button', { name: 'Add 1 case(s)' }).click();
  await expect(page.locator('.case-name').filter({ hasText: 'Smoke / Balance flow / Get balance' })).toContainText('Draft');
});

test('AC-10: layouts are usable at 320, 768 and 1280 px without page-level horizontal scrolling', async ({ page }) => {
  const pages = ['home', 'projects', 'services', 'testcases', 'generate', 'run', 'reports', 'environments'];
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const p of pages) {
      await go(page, p);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${p} at ${width}px overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
    }
  }
  // At narrow widths the navigation collapses into a menu that still exposes every page.
  await page.setViewportSize({ width: 320, height: 800 });
  await go(page, 'home');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: /Reports/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reports');
  await expect(nav).toBeHidden();
  // Wide content scrolls inside its own labelled region.
  await page.getByRole('button', { name: 'Open' }).first().click();
  await expect(page.getByRole('region', { name: 'Run history' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('every page except Home has a Back button that returns to the previous page within the app', async ({ page }) => {
  await go(page, 'home');
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Import a project' }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Services/ }).click();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Services');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/#\/projects$/);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/#\/home$/);
  for (const p of ['projects', 'services', 'testcases', 'generate', 'run', 'reports', 'environments']) {
    await go(page, p);
    await expect(page.getByRole('button', { name: 'Back' }), `Back button on ${p}`).toBeVisible();
  }
  // Opening a page directly (no in-app history) makes Back go Home instead of leaving the app.
  await page.goto('about:blank');
  await go(page, 'reports');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/#\/home$/);
});

test('keyboard users can skip to content and operate the main workflow controls', async ({ page }) => {
  await go(page, 'home');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Import a project' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/projects$/);
});

test('test cases and workflows are never stored in the studio, only in files on the user’s computer', async ({ request }) => {
  for (const url of ['/api/testcases', '/api/testcases/SOAP%20flow', '/api/workflows']) expect((await request.get(url)).status(), url).toBe(404);
  expect((await request.post('/api/testcases', { headers: MUTATE, data: { name: 'x', file: {} } })).status()).toBe(404);
  const dataDir = path.join(here, '..', '..', '.e2e-data');
  for (const f of ['sts.db', 'sts.db-wal']) {
    if (!existsSync(path.join(dataDir, f))) continue;
    expect(readFileSync(path.join(dataDir, f)).includes(SECRET)).toBe(false);
  }
});

test('services: loads a REST service directly from its URL', async ({ page }) => {
  await go(page, 'services');
  await page.getByRole('button', { name: '+ Load service from URL' }).click();
  const loader = page.getByRole('region', { name: 'Load a service' });
  await expect(loader.getByRole('tab', { name: 'From WSDL URL' })).toHaveAttribute('aria-selected', 'true');
  await loader.getByRole('tab', { name: 'From REST URL' }).click();
  await loader.getByLabel('REST URL', { exact: true }).fill('http://127.0.0.1:4010/api/customers/{customerId}');
  await loader.getByRole('checkbox', { name: 'POST' }).check();
  await loader.getByLabel('Service name (optional)').fill('Customers REST');
  await expect(loader.getByLabel('Sample request body (optional, JSON)')).toBeVisible();
  await axe(page, 'load service panel');
  await loader.getByRole('button', { name: 'Create REST service' }).click();
  await expect(page.getByRole('status').first()).toContainText('Created REST service “Customers REST” with 2 operation(s)');
  await expect(loader).toBeHidden();
  const card = page.getByRole('region', { name: 'GET /api/customers/{customerId}', exact: true });
  await expect(card).toContainText('http://127.0.0.1:4010');
  await expect(card.locator('dd code')).toHaveText('/api/customers/{customerId}');
});

test('codebase directory: is validated and saved from the Environments page', async ({ page, request }) => {
  await go(page, 'environments');
  const card = page.getByRole('region', { name: 'Codebase directory' });
  await expect(card).toContainText('preset by the administrator');
  await card.getByLabel('Codebase directory').fill(path.join(here, 'missing-folder'));
  await card.getByRole('button', { name: /codebase directory/ }).click();
  await expect(card.getByRole('alert')).toContainText('was not found');
  await card.getByLabel('Codebase directory').fill(path.join(here, '..', 'unit'));
  await card.getByRole('button', { name: /codebase directory/ }).click();
  await expect(card.getByRole('alert')).toContainText('No Java source files');
  const fixtures = path.join(here, '..', 'fixtures', 'src');
  await card.getByLabel('Codebase directory').fill(`"${fixtures}"`);
  await card.getByRole('button', { name: /codebase directory/ }).click();
  await expect(page.getByRole('status').first()).toContainText('Codebase directory linked');
  const info = (await (await request.get('/api/info')).json()) as { codebase: { source: string; directory: string } };
  expect(info.codebase).toEqual({ configured: true, source: 'settings', directory: fixtures });
});

test('codebase directory: a linked directory is locked until it is delinked after confirmation', async ({ page, request }) => {
  await go(page, 'environments');
  const card = page.getByRole('region', { name: 'Codebase directory' });
  const input = card.getByLabel('Codebase directory');
  await expect(input).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Link codebase directory', exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: 'Delink codebase directory' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delink codebase directory?' });
  await expect(dialog).toContainText('fixtures');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(input).toBeDisabled();
  await card.getByRole('button', { name: 'Delink codebase directory' }).click();
  await confirmDialog(page, 'Delink');
  await expect(page.getByRole('status').first()).toContainText('Codebase directory delinked');
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('');
  // STS_SOURCE_ROOTS is set for the test server, so the administrator preset applies again.
  const info = (await (await request.get('/api/info')).json()) as { codebase: { source: string } };
  expect(info.codebase.source).toBe('environment');
  await axe(page, 'codebase directory after delink');
});

test('test cases: Save as, Export and Delete apply to the ticked cases; Discard restores them', async ({ page }) => {
  await go(page, 'testcases');
  await openCases(page, 'SOAP flow');
  await expect(page.locator('.case-name')).toHaveCount(8);
  await page.getByLabel('Select A Login').check();
  await page.getByLabel('Select B Balance known').check();
  await page.getByLabel('Select C Balance unknown').check();
  await page.getByLabel('Select C Balance unknown').uncheck();

  await saveNextAs(page, 'SOAP subset.json');
  await page.getByRole('button', { name: 'Save selected as… (2)' }).click();
  await expect(page.getByRole('status').first()).toContainText('Saved 2 selected test case(s)');
  await expect(page.locator('.file-status')).toContainText('SOAP flow'); // the open file does not change
  const subset = (await savedFile<TestCaseFile>(page, 'SOAP subset.json'))!;
  expect(subset.cases.map((c) => c.name)).toEqual(['A Login', 'B Balance known']);
  expect(subset.cases[1].dependsOn).toEqual(['login']);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export selected (2)' }).click()]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8')) as TestCaseFile;
  expect(exported.cases.map((c) => c.name)).toEqual(['A Login', 'B Balance known']);

  await page.getByRole('button', { name: '🗑 Delete selected (2)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 2 test case(s)?' });
  await expect(dialog).toContainText('removed from this file when you save');
  await dialog.getByRole('button', { name: 'Delete 2' }).click();
  await expect(page.locator('.case-name')).toHaveCount(6);
  await expect(page.locator('.case-name').filter({ hasText: 'A Login' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeVisible();
  // Discard changes brings the deleted cases back.
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(page.locator('.case-name')).toHaveCount(8);
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeHidden();
});

function restAccountFile(ids: Awaited<ReturnType<typeof sampleProject>>): TestCaseFile {
  const restCase: TestCase = {
    id: 'acct', name: 'Get account with mapped token', description: '', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'account (GET)'), enabled: true, status: 'ready',
    method: 'GET', path: '/api/accounts/{accountId}', headers: { Authorization: 'Bearer ${bearer}' }, body: '',
    assertions: [{ id: '1', type: 'jsonPathEquals', path: 'id', expected: '1001' }], extract: [], dependsOn: [], tags: [],
  };
  return { schemaVersion: 1, name: 'WF account', serviceId: ids.rest.id, serviceName: ids.rest.name, cases: [restCase] };
}

/** Starts a new workflow with one step per [service label, file name, file]. */
async function newWorkflow(page: Page, name: string, steps: Array<[string, string, TestCaseFile]>) {
  await go(page, 'workflows');
  await page.getByRole('button', { name: '+ New workflow' }).click();
  await page.getByLabel('Workflow name').fill(name);
  for (const [i, [service, fileName, file]] of steps.entries()) {
    await page.getByRole('button', { name: '+ Add step' }).click();
    const step = page.getByRole('listitem', { name: `Step ${i + 1}` });
    await step.getByLabel('Service').selectOption({ label: service });
    await queueOpen(page, `${fileName}.json`, file);
    await step.getByRole('button', { name: `Load test-case file for step ${i + 1}…` }).click();
    await expect(step).toContainText(fileName);
  }
}

test('workflows: saved Studio edits refresh linked steps and pending runs without losing mappings @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Live cases', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'source', name: 'Live source', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: 'a', type: 'soapFaultAbsent' }] },
      { ...base, id: 'target', name: 'Live target', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${savedAccount}</acc:AccountId>'), assertions: [{ id: 'a', type: 'soapFaultAbsent' }] },
    ],
  };
  await go(page, 'testcases');
  await queueOpen(page, 'Live cases.json', file);
  await page.getByRole('button', { name: '📂 Open file…' }).click();
  await go(page, 'workflows');
  await page.getByRole('button', { name: '+ New workflow' }).click();
  await page.getByLabel('Workflow name').fill('Live workflow');
  for (const number of [1, 2]) {
    await page.getByRole('button', { name: '+ Add step' }).click();
    const step = page.getByRole('listitem', { name: `Step ${number}`, exact: true });
    await step.getByLabel('Or use test cases from the Studio Library').selectOption({ label: 'Live cases — AccountBinding (2 case(s))' });
    await step.getByLabel(`Step ${number}: include ${number === 1 ? 'Live target' : 'Live source'}`).uncheck();
  }
  await page.getByLabel('Step 2: request data for Live target').selectOption('random');
  await page.getByRole('button', { name: '+ Add variable', exact: true }).click();
  const mapping = page.getByRole('group', { name: 'Variable 1', exact: true });
  await mapping.getByLabel('Name', { exact: true }).fill('savedAccount');
  await mapping.getByLabel('Value from').selectOption('request');
  await mapping.getByLabel('Read from').selectOption('xmlElement');
  await mapping.getByLabel('XML element').fill('AccountId');
  await mapping.getByLabel('To step').selectOption({ index: 2 });
  await saveNextAs(page, 'Live workflow.json');
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const before = (await savedFile<Workflow>(page, 'Live workflow.json'))!;
  expect(before.steps.every((s) => !!s.libraryId)).toBeTruthy();
  await page.getByRole('button', { name: '▶ Run…', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Workflows to run' }).getByRole('listitem')).toHaveCount(1);

  // Merely editing does not publish to the library or to workflows.
  await go(page, 'testcases');
  await page.locator('.case-name').filter({ hasText: 'Live source' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit test case', exact: true });
  await editor.getByLabel('Name', { exact: true }).fill('Updated live source');
  await editor.getByLabel('Request body').fill(soapEnv('GetBalance', '<acc:AccountId>1002</acc:AccountId>'));
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await go(page, 'workflows');
  await expect(page.getByLabel('Step 1: include Live source', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Step 1: include Updated live source', { exact: true })).toHaveCount(0);
  await go(page, 'testcases');
  await page.getByRole('button', { name: '💾 Save in Studio Library', exact: true }).click();
  await go(page, 'workflows');
  await expect(page.getByLabel('Step 1: include Updated live source', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Step 2: include Updated live source', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('Step 2: request data for Live target')).toHaveValue('random');
  await expect(mapping.getByLabel('Name', { exact: true })).toHaveValue('savedAccount');
  await expect(page.locator('.file-status')).toContainText('Unsaved changes');
  // Choosing the same set again must no longer clear variables or selections.
  await page.getByRole('listitem', { name: 'Step 1', exact: true }).getByLabel('Or use test cases from the Studio Library').selectOption({ label: 'Live cases — AccountBinding (2 case(s))' });
  await expect(mapping.getByLabel('XML element')).toHaveValue('AccountId');
  await page.getByRole('button', { name: 'Save workflow', exact: true }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const after = (await savedFile<Workflow>(page, 'Live workflow.json'))!;
  expect(after.variables).toEqual(before.variables);
  expect(after.steps.map((s) => [s.id, s.caseIds, s.options, s.cases.map((c) => c.testCaseId)]))
    .toEqual(before.steps.map((s) => [s.id, s.caseIds, s.options, s.cases.map((c) => c.testCaseId)]));
  expect(after.steps.every((s) => s.cases[0].body.includes('1002'))).toBeTruthy();
  await axe(page, 'live library workflow mappings preserved');

  // Use the existing queue entry, not the editor's Run button, to prove it refreshed too.
  await go(page, 'runworkflow');
  const schedule = await runListNow(page, 'Live library run', false);
  await expect(schedule.getByRole('row').nth(1)).toContainText('2 passed, 0 failed');
  const run = await latestRun(request);
  expect(run.results.every((r) => r.request?.body.includes('<acc:AccountId>1002</acc:AccountId>'))).toBeTruthy();

  await go(page, 'testcases');
  await page.getByRole('button', { name: 'Delete Updated live source', exact: true }).click();
  await confirmDialog(page, 'Delete');
  await page.getByRole('button', { name: '💾 Save in Studio Library', exact: true }).click();
  await go(page, 'workflows');
  await expect(page.getByRole('alert').filter({ hasText: 'copies and mappings were kept' })).toBeVisible();
  await expect(page.getByLabel('Step 1: include Updated live source', { exact: true })).toBeChecked();
  await expect(mapping.getByLabel('Name', { exact: true })).toHaveValue('savedAccount');
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  await page.getByRole('button', { name: 'Open workflow Live workflow', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'copies and mappings were kept' })).toBeVisible();
  await expect(mapping.getByLabel('Name', { exact: true })).toHaveValue('savedAccount');
});

test('workflows: chains a SOAP login and a REST call, passing the session token between services; saved to and reopened from a file @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const soapFile: TestCaseFile = { schemaVersion: 1, name: 'SOAP flow', serviceId: ids.soap.id, serviceName: ids.soap.name, cases: soapCases(ids) };
  await newWorkflow(page, 'Login then account', [[SOAP_SERVICE, 'SOAP flow', soapFile], [REST_SERVICE, 'WF account', restAccountFile(ids)]]);
  const step1 = page.getByRole('listitem', { name: 'Step 1' });
  await step1.getByRole('button', { name: 'Select none' }).click();
  await step1.getByLabel('Step 1: include A Login').check();
  const step2 = page.getByRole('listitem', { name: 'Step 2' });
  await expect(step2.getByLabel('Step 2: include Get account with mapped token')).toBeChecked();

  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('bearer');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await expect(v.getByLabel('Value from')).toHaveValue('response');
  await pickVariableCase(v, 'A Login');
  await v.getByLabel('Read from').selectOption('xmlElement');
  await v.getByLabel('XML element').fill('SessionToken');
  await axe(page, 'workflow editor');
  await saveNextAs(page, 'Login then account.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.getByRole('status').first()).toContainText('Workflow “Login then account” saved to “Login then account.json”');
  const saved = (await savedFile<Workflow>(page, 'Login then account.json'))!;
  expect(saved.kind).toBe('sts-workflow');
  expect(saved.steps.map((s) => [s.testCaseFile, s.cases.length, s.caseIds.length])).toEqual([['SOAP flow', 8, 1], ['WF account', 1, 1]]);
  disk['Login then account'] = saved;

  await page.getByRole('button', { name: '▶ Run…' }).click();
  await expect(page).toHaveURL(/#\/runworkflow\/open$/);
  const rows = page.getByRole('list', { name: 'Workflows to run' });
  await expect(rows.getByRole('listitem')).toHaveCount(1);
  await expect(rows).toContainText(saved.id);
  // Clicking a workflow opens its preview in a pop-up.
  await rows.getByRole('button', { name: /preview of workflow 1$/ }).click();
  const preview = page.getByRole('dialog', { name: 'Workflow preview' });
  await expect(preview.getByRole('row')).toHaveCount(3);
  await expect(preview).toContainText('sets session, bearer');
  await axe(page, 'workflow preview');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
  await expect(preview).toBeHidden();
  await axe(page, 'run workflow page');
  const sched = await runListNow(page, 'Chain');
  await expect(sched.getByRole('row').nth(1)).toContainText('2 passed, 0 failed');
  const run = await latestRun(request);
  expect(run.workflowName).toBe('Login then account');
  expect(run.serviceNames).toHaveLength(2);
  expect(run.results[1].request?.headers.Authorization).toBe('****');

  // After a reload nothing is kept in the studio; the workflow is opened again from its file.
  await page.reload();
  await go(page, 'runworkflow');
  await expect(page.locator('main')).toContainText('No workflows in the list');
  await go(page, 'workflows');
  await queueOpen(page, 'Login then account.json', saved);
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await expect(page.getByLabel('Workflow name')).toHaveValue('Login then account');
  await expect(page.locator('.file-status')).toContainText('Login then account');
  await expect(page.locator('.file-status')).toContainText('Saved');
  await expect(page.getByRole('listitem', { name: 'Step 2' })).toContainText('WF account');

  // A file of another kind is rejected with a message.
  await queueOpen(page, 'data.json', { kind: 'sts-test-data', schemaVersion: 1, target: { type: 'workflow', name: 'x' }, variables: {}, cases: [] });
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'This is a test-data file, not a workflow file.' }).first()).toBeVisible();
});

test('workflows: each case gets its ${variables} as random data or at run time (pop-up), or is skipped; changes can be discarded @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Options', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'rand', name: 'Random account', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId><acc:Email>${emailId}</acc:Email>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
      { ...base, id: 'ask', name: 'Ask for account', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${askAcct}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
      { ...base, id: 'skip', name: 'Skipped close', operationId: ids.op(ids.soap, 'CloseAccount'), body: soapEnv('CloseAccount', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
    ],
  };
  await newWorkflow(page, 'Options flow', [[SOAP_SERVICE, 'Options', file]]);
  const step = page.getByRole('listitem', { name: 'Step 1' });
  // Two ways to get the data: Run time (test data or a pop-up) and Random data.
  await expect(step.getByLabel('Step 1: request data for Random account').locator('option')).toHaveText(['Run time', 'Random data']);
  await expect(step.getByLabel('Step 1: request data for Ask for account')).toHaveValue('prompt');
  await step.getByLabel('Step 1: request data for Random account').selectOption('random');
  await step.getByLabel('Step 1: skip Skipped close').check();
  await expect(step.getByLabel('Step 1: request data for Skipped close')).toBeVisible();
  await axe(page, 'workflow case options');
  await saveNextAs(page, 'Options flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Options flow.json'))!;
  expect(saved.steps[0].options).toEqual({ rand: { data: 'random', skip: false }, skip: { data: 'prompt', skip: true } });

  // Discard changes returns to the saved workflow.
  await expect(page.getByRole('button', { name: 'Discard changes' })).toBeDisabled();
  await page.getByLabel('Workflow name').fill('Changed name');
  await step.getByLabel('Step 1: skip Skipped close').uncheck();
  await expect(page.locator('.file-status')).toContainText('Unsaved changes');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(page.getByLabel('Workflow name')).toHaveValue('Options flow');
  await expect(step.getByLabel('Step 1: skip Skipped close')).toBeChecked();
  await expect(page.locator('.file-status')).toContainText('Saved');

  await page.getByRole('button', { name: '▶ Run…' }).click();
  const rows = page.getByRole('list', { name: 'Workflows to run' });
  await rows.getByRole('button', { name: /preview of workflow 1$/ }).click();
  const preview = page.getByRole('dialog', { name: 'Workflow preview' });
  await expect(preview.getByRole('row').nth(1)).toContainText('Random data');
  await expect(preview.getByRole('row').nth(2)).toContainText('Run time');
  await expect(preview.getByRole('row').nth(2)).toContainText('asked in a pop-up');
  await expect(preview.getByRole('row').nth(3)).toContainText('Will be skipped — Skip set in the workflow');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
  await selectQa(page.getByLabel('Environment of workflow 1'));
  await page.getByLabel('Name of this run (optional)').fill('Options run');
  await page.getByRole('button', { name: '▶ Run 1 workflow(s)' }).click();
  await expect(page.getByRole('dialog')).toContainText('1 test case(s) are set to “Run time” without test data');
  await page.getByRole('dialog').getByRole('button', { name: 'Run now', exact: true }).click();

  // The run waits until the values of the "Run time" case are entered.
  const ask = page.getByRole('dialog', { name: 'Enter data for this test case' });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await expect(ask).toContainText('Ask for account');
  await expect(ask).toContainText(saved.id);
  const sched = page.getByRole('listitem', { name: 'Schedule Options run' });
  await expect(sched).toContainText('Waiting for your data');
  await expect(ask.getByLabel('Value for askAcct')).toHaveValue('');
  await axe(page, 'run-time data dialog');
  await ask.getByLabel('Value for askAcct').fill('1001');
  await ask.getByRole('button', { name: 'Send request' }).click();
  await expect(sched.locator('.sch-head')).toContainText('Completed', { timeout: 30_000 });
  await expect(sched.getByRole('row').nth(1)).toContainText('2 passed, 0 failed, 0 errors, 0 blocked, 1 skipped');
  const run = await latestRun(request);
  expect(run.results[0].request?.body.match(/<acc:AccountId>([^<]*)</)?.[1]).toMatch(/^\d{10}$/);
  expect(run.results[0].request?.body).toMatch(/<acc:Email>user\d{6}@example\.com<\/acc:Email>/);
  expect(run.results[1].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  expect(run.results[2]).toMatchObject({ outcome: 'skipped', reason: 'Skipped in the workflow.' });
  // The results of a run open in the pop-up too.
  await sched.getByRole('button', { name: /Options flow — results in Options run$/ }).click();
  await expect(preview).toContainText('Run completed');
  await expect(preview.getByRole('row').nth(2)).toContainText('Passed');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();

  // Skipping the pop-up skips the case; an unsaved workflow can run without saving.
  await page.getByRole('button', { name: 'Edit workflows' }).click();
  await step.getByLabel('Step 1: skip Skipped close').uncheck();
  await step.getByLabel('Step 1: include Skipped close').uncheck();
  await page.getByRole('button', { name: '▶ Run without saving' }).click();
  await expect(rows.getByRole('listitem')).toHaveCount(1);
  await expect(rows).toContainText('unsaved changes');
  await selectQa(page.getByLabel('Environment of workflow 1'));
  await page.getByLabel('Name of this run (optional)').fill('Options unsaved');
  await page.getByRole('button', { name: '▶ Run 1 workflow(s)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run now', exact: true }).click();
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await ask.getByRole('button', { name: 'Skip this case' }).click();
  const sched2 = page.getByRole('listitem', { name: 'Schedule Options unsaved' });
  await expect(sched2.locator('.sch-head')).toContainText('Completed', { timeout: 30_000 });
  await expect(sched2.getByRole('row').nth(1)).toContainText('1 skipped');
  const latest = await latestRun(request);
  expect(latest.unsavedSnapshot).toBe(true);
  expect(latest.results[1].reason).toContain('no data was entered');
});

/** The test-case id (TC…) shown for a case in the data layout of a test-data panel (the layout is collapsed again). */
async function layoutId(panel: Locator, caseName: string): Promise<string> {
  const layout = panel.getByRole('table', { name: 'Data layout' });
  await panel.getByText(/^Data layout/).click();
  const row = layout.getByRole('row').filter({ hasText: caseName });
  const id = ((await row.locator('td').first().textContent()) ?? '').trim();
  expect(id).toMatch(/^TC\d{3,}$/);
  await panel.getByText(/^Data layout/).click();
  await expect(layout).toHaveCount(0);
  return id;
}

test('test cases get unique test-case ids (TC…) that are shown and saved with the file; copies get their own id @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[], assertions: [{ id: '1', type: 'soapFaultAbsent' as const }] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Ids', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'one', name: 'Id one', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>1001</acc:AccountId>') },
      { ...base, id: 'two', name: 'Id two', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>1002</acc:AccountId>') },
    ],
  };
  await go(page, 'testcases');
  await openCases(page, 'Ids', file);
  const shown = await page.locator('.case-name .tc-id').allTextContents();
  expect(shown).toHaveLength(2);
  for (const id of shown) expect(id).toMatch(/^TC\d{3,}$/);
  expect(new Set(shown).size).toBe(2);

  await page.getByRole('button', { name: 'Duplicate Id one' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit test case' });
  await expect(editor).toContainText('Id one (copy)');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  const after = await page.locator('.case-name .tc-id').allTextContents();
  expect(after).toHaveLength(3);
  expect(new Set(after).size).toBe(3);
  expect([after[0], after[2]]).toEqual(shown);
  await page.locator('.case-name').first().click();
  await expect(editor).toContainText(shown[0]);
  await page.keyboard.press('Escape');

  await saveAs(page, 'Ids saved');
  const saved = disk['Ids saved'] as TestCaseFile;
  expect(saved.cases.map((c) => c.testCaseId)).toEqual(after);
  // Reopening the saved file keeps the ids.
  await page.reload();
  await go(page, 'testcases');
  await openCases(page, 'Ids saved', saved);
  expect(await page.locator('.case-name .tc-id').allTextContents()).toEqual(after);
  // The server rejects a file in which two cases share a test-case id.
  const bad = await request.post('/api/testcases/validate', { headers: MUTATE, data: { serviceId: ids.soap.id, content: JSON.stringify({ ...saved, cases: saved.cases.map((c) => ({ ...c, testCaseId: 'TC001' })) }) } });
  expect(bad.status()).toBe(400);
  expect(((await bad.json()) as { error: string }).error).toContain('Test-case id TC001 is used by');
});

test('workflows: get a workflow id; test data {"WF…": {"TC…": [values]}} is pre-verified, fills the ${variables} of each case and is not asked for at run time @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Data', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'bal', name: 'Balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  };
  await newWorkflow(page, 'Data flow', [[SOAP_SERVICE, 'Data', file]]);
  const wfId = ((await page.getByLabel('Workflow id').textContent()) ?? '').trim();
  expect(wfId).toMatch(/^WF\d{3,}$/);
  await expect(page.locator('#wf-edit-title')).toContainText(`Edit: Data flow · ${wfId}`);
  const panel = page.getByRole('region', { name: 'Test data' });
  await expect(panel).toContainText(`Workflow id: ${wfId} — write this workflow's data under "${wfId}"`);
  await expect(panel).toContainText('No test data');
  const tcId = await layoutId(panel, 'Balance');
  await panel.getByText(/^Data layout/).click();
  await expect(panel.getByRole('table', { name: 'Data layout' })).toContainText('${acctNo}');
  await axe(page, 'test data layout');
  await panel.getByText(/^Data layout/).click();
  await expect(page.getByRole('listitem', { name: 'Step 1' })).toContainText(tcId);

  await saveNextAs(page, 'Data flow test data.json');
  await panel.getByRole('button', { name: '⬇ Download template' }).click();
  await expect(page.getByRole('status').first()).toContainText('Test-data template saved');
  expect(await savedFile(page, 'Data flow test data.json')).toEqual({ [wfId]: { [tcId]: [''] } });

  // Pre-verify: a value that is not a single value, an unknown test-case id, too many values; nothing is applied.
  await queueOpen(page, 'bad types.json', { [wfId]: { [tcId]: [{ id: 1 }], TC999: [1] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  const check = panel.getByRole('region', { name: 'Data check' });
  await expect(check).toContainText('✗ 2 problem(s)');
  await expect(check).toContainText(`${tcId} (“Balance”, step 1): value 1 for ${'${acctNo}'} must be a single value (text, a number or true/false), but it is an object`);
  await expect(check).toContainText('TC999: there is no test case with this id in the workflow');
  await expect(check.getByRole('table', { name: 'Data check per test case' })).toContainText('Unknown id');
  await expect(check.getByRole('button', { name: 'Use this data' })).toHaveCount(0);
  await axe(page, 'test data check');
  await queueOpen(page, 'too many.json', { [wfId]: { [tcId]: [1001, 2] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText(`${tcId} (“Balance”, step 1): 2 value(s) given, but the test case has 1 variable(s) — too many. Give exactly 1 value(s) in this order: 1. ${'${acctNo}'}.`);
  await expect(panel).toContainText('No test data');

  // Upload rejects data of another workflow, and test-case data.
  await queueOpen(page, 'other.json', { WF999: { [tcId]: [1] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText(`The file has no data for the workflow ${wfId} (“Data flow”). It contains: WF999.`);
  await queueOpen(page, 'cases.json', { testCases: { [tcId]: [1] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('This is test data for test cases');
  await expect(panel).toContainText('No test data');
  await axe(page, 'test data errors');

  // A file that passes the check can be used straight away; other workflows in the same file are ignored.
  await queueOpen(page, 'Data flow test data.json', { WF999: { TC123: ['x'] }, [wfId]: { [tcId]: ['1001'] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText('✓ ready');
  await expect(check).toContainText('Data for the other workflow(s) WF999 is ignored.');
  await check.getByRole('button', { name: 'Use this data' }).click();
  await expect(panel).toContainText('✓ Mapped');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await saveNextAs(page, 'Data flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const savedWf = (await savedFile<Workflow>(page, 'Data flow.json'))!;
  expect(savedWf.id).toBe(wfId);
  expect(savedWf.steps[0].cases[0].testCaseId).toBe(tcId);
  expect(savedWf.testData?.cases[0]).toMatchObject({ step: 1, testCaseId: tcId, values: { acctNo: '1001' } });

  // Removing the case the data refers to makes the attached data stale.
  await page.getByRole('listitem', { name: 'Step 1' }).getByLabel('Step 1: include Balance').uncheck();
  await expect(panel).toContainText('does not match any more');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(panel).toContainText('✓ Mapped');

  await page.getByRole('button', { name: '▶ Run…' }).click();
  const rows = page.getByRole('list', { name: 'Workflows to run' });
  await expect(rows).toContainText(wfId);
  await expect(rows).toContainText('saved test data');
  await rows.getByRole('button', { name: /preview of workflow 1$/ }).click();
  const preview = page.getByRole('dialog', { name: 'Workflow preview' });
  await expect(preview).toContainText('1 test-data value(s)');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
  // ${acctNo} comes from the test data, so the run does not ask for it.
  const sched = await runListNow(page, 'Data flow run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('1 passed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.testDataName).toBe('Data flow test data.json');
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  // The server maps the user format too, and rejects data that does not match.
  const plan = await request.post('/api/workflows/plan', { headers: MUTATE, data: { workflow: savedWf, testData: { [wfId]: { [tcId]: [4242] } } } });
  expect(plan.status()).toBe(200);
  expect(((await plan.json()) as { options: Array<{ variables: Record<string, string> }> }).options[0].variables).toEqual({ acctNo: '4242' });
  const bad = await request.post('/api/workflows/run', { headers: MUTATE, data: { workflow: savedWf, testData: { [wfId]: { [tcId]: ['1', '2'] } } } });
  expect(bad.status()).toBe(400);
  expect(((await bad.json()) as { error: string }).error).toContain(`does not match the workflow “Data flow”: ${tcId} (“Balance”, step 1): 2 value(s) given, but the test case has 1 variable(s) — too many`);
});

test('workflows: test data leaves out test cases set to Random data and values passed from a request, and must cover every Run-time case @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Data needs', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'first', name: 'Run-time balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
      { ...base, id: 'rand', name: 'Random balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${rndAcct}</acc:AccountId><acc:Email>${emailId}</acc:Email>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
      { ...base, id: 'same', name: 'Same balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${sameNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
    ],
  };
  await newWorkflow(page, 'Data needs flow', [[SOAP_SERVICE, 'Data needs', file]]);
  const step = page.getByRole('listitem', { name: 'Step 1' });
  await step.getByLabel('Step 1: request data for Random balance').selectOption('random');
  // ${sameNo} is the value ${acctNo} had in the request of the first case.
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('sameNo');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await pickVariableCase(v, 'Run-time balance');
  await v.getByLabel('Read from').selectOption('variable');
  await page.getByRole('dialog', { name: 'Variable is read from the request' }).getByRole('button', { name: 'Switch to Request' }).click();
  await v.getByLabel('Request variable').selectOption('acctNo');

  const wfId = ((await page.getByLabel('Workflow id').textContent()) ?? '').trim();
  const panel = page.getByRole('region', { name: 'Test data' });
  const [tcFirst, tcRand, tcSame] = [await layoutId(panel, 'Run-time balance'), await layoutId(panel, 'Random balance'), await layoutId(panel, 'Same balance')];
  await panel.getByText(/^Data layout/).click();
  const layout = panel.getByRole('table', { name: 'Data layout' });
  await expect(layout.getByRole('row').filter({ hasText: 'Random balance' })).toContainText('Random data — leave this test case out of the file');
  await expect(layout.getByRole('row').filter({ hasText: 'Same balance' })).toContainText('no ${variables}: use []');
  await expect(panel).toContainText('Passed from another test case (its request or response), so never given in test data or asked for at run time: ${sameNo}');
  await axe(page, 'data layout with random data');
  await panel.getByText(/^Data layout/).click();
  // The template has no entry for the Random-data case.
  await saveNextAs(page, 'Data needs template.json');
  await panel.getByRole('button', { name: '⬇ Download template' }).click();
  await expect(page.getByRole('status').first()).toContainText('Test-data template saved');
  expect(await savedFile(page, 'Data needs template.json')).toEqual({ [wfId]: { [tcFirst]: [''], [tcSame]: [] } });

  const check = panel.getByRole('region', { name: 'Data check' });
  // Data for the Random-data case is rejected.
  await queueOpen(page, 'with random.json', { [wfId]: { [tcFirst]: ['1001'], [tcRand]: ['5', 'a@b.c'] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText('✗ 1 problem(s)');
  await expect(check).toContainText(`${tcRand} (“Random balance”, step 1): its Request data is “Random data” in step 1, so it takes no test data. Remove "${tcRand}" from the file, or set its Request data to “Run time”.`);
  // A Run-time case without data is reported with its id and the values it needs.
  await queueOpen(page, 'missing run time.json', { [wfId]: { [tcSame]: [] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText(`${tcFirst} (“Run-time balance”, step 1): no data in the file. Its Request data is “Run time” in step 1, so the file must give its 1 value(s) in this order: 1. ${'${acctNo}'}.`);
  // A value passed from a request is never given in the data.
  await queueOpen(page, 'passed value.json', { [wfId]: { [tcFirst]: ['1001'], [tcSame]: ['1001'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText(`${tcSame} (“Same balance”, step 1): 1 value(s) given, but the test case has no variables`);
  await expect(panel).toContainText('No test data');
  await axe(page, 'test data with random data rejected');

  // The right file: only the Run-time case.
  await queueOpen(page, 'Data needs data.json', { [wfId]: { [tcFirst]: ['1001'] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText('✓ ready');
  const table = check.getByRole('table', { name: 'Data check per test case' });
  await expect(table.getByRole('row').filter({ hasText: 'Random balance' })).toContainText('Random data — no test data');
  await expect(table.getByRole('row').filter({ hasText: 'Run-time balance' })).toContainText('✓ OK');
  await axe(page, 'test data check with random data');
  await check.getByRole('button', { name: 'Use this data' }).click();
  await expect(panel).toContainText('✓ Mapped');

  await page.getByRole('button', { name: /Run without saving|Run…/ }).click();
  await expect(page.getByRole('list', { name: 'Workflows to run' }).getByRole('listitem')).toHaveCount(1);
  const sched = await runListNow(page, 'Data needs run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('3 passed, 0 failed');
  const run = await latestRun(request);
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  expect(run.results[1].request?.body).toMatch(/<acc:Email>user\d{6}@example\.com<\/acc:Email>/);
  expect(run.results[2].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
});

test('workflows: a value passed from one response to the next request is never asked for at run time and never part of the test data @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Pass on', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'login', name: 'Pass login', operationId: ids.op(ids.soap, 'Login'), body: soapEnv('Login', '<acc:UserId>${userId}</acc:UserId><acc:Password>${password}</acc:Password>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
      { ...base, id: 'bal', name: 'Pass balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:Session>${sessionToken}</acc:Session><acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
    ],
  };
  await newWorkflow(page, 'Pass on flow', [[SOAP_SERVICE, 'Pass on', file], [SOAP_SERVICE, 'Pass on', file]]);
  const step1 = page.getByRole('listitem', { name: 'Step 1' });
  await step1.getByLabel('Step 1: include Pass balance').uncheck();
  const step2 = page.getByRole('listitem', { name: 'Step 2' });
  await step2.getByLabel('Step 2: include Pass login').uncheck();
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('sessionToken');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await pickVariableCase(v, 'Pass login');
  await v.getByLabel('Read from').selectOption('xmlElement');
  await v.getByLabel('XML element').fill('SessionToken');

  const wfId = ((await page.getByLabel('Workflow id').textContent()) ?? '').trim();
  const panel = page.getByRole('region', { name: 'Test data' });
  const loginId = await layoutId(panel, 'Pass login');
  const balId = await layoutId(panel, 'Pass balance');
  await panel.getByText(/^Data layout/).click();
  const layout = panel.getByRole('table', { name: 'Data layout' });
  await expect(layout.getByRole('row').filter({ hasText: 'Pass balance' })).not.toContainText('${sessionToken}');
  await expect(panel).toContainText('Passed from another test case (its request or response), so never given in test data or asked for at run time: ${sessionToken}');
  await panel.getByText(/^Data layout/).click();

  // A value for the passed variable counts as one value too many.
  await queueOpen(page, 'with session.json', { [wfId]: { [loginId]: ['user1', SECRET], [balId]: ['tok-x', '1001'] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  const check = panel.getByRole('region', { name: 'Data check' });
  await expect(check).toContainText(`${balId} (“Pass balance”, step 2): 2 value(s) given, but the test case has 1 variable(s) — too many. Give exactly 1 value(s) in this order: 1. \${acctNo}.`);
  await queueOpen(page, 'pass on data.json', { [wfId]: { [loginId]: ['user1', SECRET], [balId]: ['1001'] } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText('✓ ready');
  await check.getByRole('button', { name: 'Use this data' }).click();
  await expect(panel).toContainText('✓ Mapped');

  await page.getByRole('button', { name: '▶ Run without saving' }).click();
  // Nothing is asked: the test data fills the other variables and sessionToken comes from the login response.
  const sched = await runListNow(page, 'Pass on run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('2 passed, 0 failed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.runtimeVariables).toEqual([]);
  expect(run.results[1].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  expect(run.results[1].request?.body).toMatch(/<acc:Session>(tok-123|\*\*\*\*)<\/acc:Session>/);

  // Taking the value from a case that runs later is warned about in the preview and explained when the case is blocked.
  const wf = (await (await request.post('/api/workflows/validate', { headers: MUTATE, data: { workflow: { name: 'Late', steps: [
    { id: 'a', serviceId: ids.soap.id, testCaseFile: 'Pass on', cases: file.cases, caseIds: ['bal'], options: {} },
    { id: 'b', serviceId: ids.soap.id, testCaseFile: 'Pass on', cases: file.cases, caseIds: ['login'], options: {} },
  ], variables: [{ name: 'sessionToken', stepId: 'b', caseId: 'login', source: 'xmlElement', path: 'SessionToken' }] } } })).json()) as Workflow;
  const plan = (await (await request.post('/api/workflows/plan', { headers: MUTATE, data: { workflow: wf } })).json()) as { warnings: string[] };
  expect(plan.warnings.join(' ')).toContain('uses ${sessionToken}, which is passed from the response of “Step 2 · Pass login”, which runs later');
});

test('run tests: test data {"testCases": {"TC…": [values]}} fills the ${variables} of each case without asking at run time; wrong data is rejected with the test-case id', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Td cases', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'bal', name: 'Balance from data', operationId: ids.op(ids.soap, 'GetBalance'), headers: { 'X-Channel': '${channel}' }, body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  };
  await go(page, 'testcases');
  await openCases(page, 'Td cases', file);
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const panel = page.getByRole('region', { name: 'Test data' });
  const tcId = await layoutId(panel, 'Balance from data');
  await saveNextAs(page, 'Td cases test data.json');
  await panel.getByRole('button', { name: '⬇ Download template' }).click();
  await expect(page.getByRole('status').first()).toContainText('Test-data template saved');
  expect(await savedFile(page, 'Td cases test data.json')).toEqual({ testCases: { [tcId]: ['', ''] } });

  await queueOpen(page, 'wf.json', { WF001: { [tcId]: ['1'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('This is workflow test data (WF001)');
  await queueOpen(page, 'other-cases.json', { testCases: { TC999: ['1'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('TC999: there is no test case with this id in “Td cases”');
  await queueOpen(page, 'too-few.json', { testCases: { [tcId]: ['1001'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText(`${tcId} (“Balance from data”): 1 value(s) given, but the test case has 2 variable(s) — too few. Give exactly 2 value(s) in this order: 1. ${'${channel}'}, 2. ${'${acctNo}'}.`);
  await queueOpen(page, 'not-json.json', 'this is not json');
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('not a valid JSON file');

  await queueOpen(page, 'Td cases test data.json', { testCases: { [tcId]: ['web', 1001] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('✓ Mapped');
  // Both variables come from the test data, so the run does not ask for run-time values.
  await page.getByRole('button', { name: /Start run/ }).click();
  await confirmDialog(page, 'Start run');
  await expect(page.getByRole('dialog', { name: 'Run-time values' })).toHaveCount(0);
  await expect(page.locator('.progress-wrap label')).toContainText(/Run (completed|cancelled)/, { timeout: 30_000 });
  await expect(liveOutcome(page, 'Balance from data')).toContainText('Passed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.testDataName).toBe('Td cases test data.json');
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  expect(run.results[0].request?.headers['X-Channel']).toBe('web');
});

test('test data: the SSO login request with 6 elements but 10 ${variables} (header, body and CDATA) takes 10 values, verified and applied without asking at run time @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const sso = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://webservices.cashedge.com/services">
   <soapenv:Header>
      <ser:HomeID>\${baseHomeID}</ser:HomeID>
      <ser:Username>\${adminUser}</ser:Username>
      <ser:Password>\${adminPass}</ser:Password>
   </soapenv:Header>
   <soapenv:Body>
      <ser:SSOLogin>
         <ser:RqUID>d3de53b5-e981-48af-851b-ff4a5d838448</ser:RqUID>
        <ser:Payload><![CDATA[INSTITUTION_ID=\${homeId}&USER_FI_NUMBER=\${username}&FIRST_NAME=Stanford&LAST_NAME=Hark&EMAIL=\${emailId}&STREET=1221%20SCENERY%20Dr&CITY=cheton&STATE=MN&ZIP=51120&SSN=\${ssn}&DOB=\${dob}&PHONE=\${phone}&ANUM0=443794&ACCOUNT_NUMBER0=\${acnum}&ADSC0=CHECKING1&ATYP0=1&ASTAT0=0&BALANCE0=2100&ASEG0=&RTN0=322070381&DRV_LIC=258963177&DRV_LIC_STATE=MN&USER_IN_GOOD_STANDING=&CE_APPLICATION_CODE=TN]]></ser:Payload>
         <ser:AgreementAccepted>true</ser:AgreementAccepted>
     </ser:SSOLogin>
   </soapenv:Body>
</soapenv:Envelope>`;
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'SSO data', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ id: 'sso', name: 'SSOLogin happy path', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'Login'), description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready', dependsOn: [], body: sso, assertions: [{ id: '1', type: 'statusCode', expected: '200' }] }],
  };
  await go(page, 'testcases');
  await openCases(page, 'SSO data', file);
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const panel = page.getByRole('region', { name: 'Test data' });
  const tcId = await layoutId(panel, 'SSOLogin happy path');
  await panel.getByText(/^Data layout/).click();
  const vars = panel.getByRole('table', { name: 'Data layout' }).locator('.td-vars li');
  await expect(vars).toHaveText(['${baseHomeID}', '${adminUser}', '${adminPass}', '${homeId}', '${username}', '${emailId}', '${ssn}', '${dob}', '${phone}', '${acnum}']);
  await axe(page, 'data layout of the SSO login');
  await panel.getByText(/^Data layout/).click();

  const values = ['0', 'jsfadmin', 'JsfAdminUser2021$@', '88850102', 'zeroJbBfHCKU', 'gedag@fiserv.com', '0351063920', '01/01/1959', '3666082066', '443794'];
  await queueOpen(page, 'sampleTestData.json', { testCases: { [tcId]: values.slice(0, 6) } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  const check = panel.getByRole('region', { name: 'Data check' });
  await expect(check).toContainText(`${tcId} (“SSOLogin happy path”): 6 value(s) given, but the test case has 10 variable(s) — too few. Give exactly 10 value(s) in this order: 1. \${baseHomeID}, 2. \${adminUser}, 3. \${adminPass}`);
  await queueOpen(page, 'sampleTestData.json', { testCases: { [tcId]: values } });
  await panel.getByRole('button', { name: '✓ Verify data file…' }).click();
  await expect(check).toContainText('✓ ready');
  await expect(check.getByRole('table', { name: 'Data check per test case' })).toContainText('10 of 10');
  await axe(page, 'data check of the SSO login');
  await check.getByRole('button', { name: 'Use this data' }).click();
  await expect(panel).toContainText('✓ Mapped');

  await page.getByRole('button', { name: /Start run/ }).click();
  await confirmDialog(page, 'Start run');
  await expect(page.getByRole('dialog', { name: 'Run-time values' })).toHaveCount(0);
  await expect(page.locator('.progress-wrap label')).toContainText(/Run (completed|cancelled)/, { timeout: 30_000 });
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  const body = run.results[0].request?.body ?? '';
  expect(body).toContain('<ser:HomeID>0</ser:HomeID>');
  expect(body).toContain('<ser:Username>jsfadmin</ser:Username>');
  expect(body).not.toContain('JsfAdminUser2021$@');
  expect(body).toContain('INSTITUTION_ID=88850102&USER_FI_NUMBER=zeroJbBfHCKU');
  expect(body).toContain('SSN=0351063920&DOB=01/01/1959&PHONE=3666082066');
  expect(body).toContain('ACCOUNT_NUMBER0=443794');
  expect(body).not.toContain('${');
});

test('an open page that runs an older version of the studio asks the user to reload', async ({ page }) => {
  await go(page, 'home');
  const banner = page.getByRole('alert').filter({ hasText: 'A new version of Service Test Studio is available' });
  await expect(banner).toHaveCount(0);
  await page.route('**/api/health', (route) => route.fulfill({ json: { ok: true, build: 'index-NEWER123.js' } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(banner).toBeVisible();
  await axe(page, 'update banner');
  await page.unroute('**/api/health');
  await banner.getByRole('button', { name: 'Reload now' }).click();
  await expect(page.locator('main h1')).toBeVisible();
  await expect(banner).toHaveCount(0);
});

test('run tests: saved test cases can be picked from a list, and their uploaded test data stays with them for the session @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const fileOf = (name: string, caseName: string): TestCaseFile => ({
    schemaVersion: 1, name, serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'b', name: caseName, operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  });
  await go(page, 'testcases');
  await openCases(page, 'Pick A', fileOf('Pick A', 'Balance A'));
  await openCases(page, 'Pick B', fileOf('Pick B', 'Balance B'));

  await go(page, 'run');
  const saved = page.getByLabel('Saved test cases');
  await expect(saved.locator('option')).toContainText([/Pick A/, /Pick B/]);
  await saved.selectOption({ label: (await saved.locator('option', { hasText: 'Pick A' }).textContent())!.trim() });
  await expect(page.locator('main table tbody tr')).toContainText(['Balance A']);
  await expect(page.locator('main')).toContainText('Pick A');
  const panel = page.getByRole('region', { name: 'Test data' });
  const tcId = await layoutId(panel, 'Balance A');
  await queueOpen(page, 'pick a data.json', { testCases: { [tcId]: ['1001'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('pick a data.json');
  await expect(panel).toContainText('✓ Mapped');
  await axe(page, 'run tests with saved test cases and test data');

  // Another set has its own (no) test data; switching back, and leaving the page or reloading, keeps the data.
  await saved.selectOption({ label: (await saved.locator('option', { hasText: 'Pick B' }).textContent())!.trim() });
  await expect(page.locator('main table tbody tr')).toContainText(['Balance B']);
  await expect(panel).toContainText('No test data');
  await saved.selectOption({ label: (await saved.locator('option', { hasText: 'Pick A' }).textContent())!.trim() });
  await expect(panel).toContainText('pick a data.json');
  await go(page, 'home');
  await page.reload();
  await go(page, 'run');
  await expect(page.locator('main table tbody tr')).toContainText(['Balance A']);
  await expect(panel).toContainText('✓ Mapped');
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  await page.getByRole('button', { name: /Start run/ }).click();
  await confirmDialog(page, 'Start run');
  await expect(page.locator('.progress-wrap label')).toContainText(/Run (completed|cancelled)/, { timeout: 30_000 });
  await expect(liveOutcome(page, 'Balance A')).toContainText('Passed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.testDataName).toBe('pick a data.json');
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');

  // Removing the data is the only way it goes away (besides signing out).
  await panel.getByRole('button', { name: 'Remove test data' }).click();
  await expect(panel).toContainText('No test data');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Test data' })).toContainText('No test data');
});

test('workflows: workflows opened or saved in the session are listed and can be opened on the Workflows and Run workflow pages @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'List cases', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'b', name: 'List balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] }],
  };
  for (const name of ['List flow A', 'List flow B']) {
    await newWorkflow(page, name, [[SOAP_SERVICE, 'List cases', file]]);
    await saveNextAs(page, `${name}.json`);
    await page.getByRole('button', { name: 'Save workflow' }).click();
    await expect(page.locator('.file-status')).toContainText('Saved');
    disk[name] = await savedFile(page, `${name}.json`);
  }
  const list = page.getByRole('list', { name: 'Saved workflows' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('List flow B');
  await expect(list.getByRole('listitem').first()).toContainText('Open');
  await axe(page, 'saved workflows list');
  await list.getByRole('button', { name: 'Open workflow List flow A' }).click();
  await expect(page.getByLabel('Workflow name')).toHaveValue('List flow A');
  await expect(page.locator('.file-status')).toContainText('List flow A');

  // Unsaved changes are protected when another workflow is opened from the list.
  await page.getByLabel('Workflow name').fill('List flow A changed');
  await list.getByRole('button', { name: 'Open workflow List flow B' }).click();
  await confirmDialog(page, 'Discard and open');
  await expect(page.getByLabel('Workflow name')).toHaveValue('List flow B');

  await page.getByRole('button', { name: '▶ Run…' }).click();
  const rows = page.getByRole('list', { name: 'Workflows to run' });
  await expect(rows.getByRole('listitem')).toHaveCount(1);
  await expect(rows).toContainText('List flow B');
  const add = page.getByLabel('Add a workflow');
  await expect(add.locator('option')).toHaveCount(3);
  await add.selectOption({ label: (await add.locator('option', { hasText: 'List flow A' }).textContent())!.trim() });
  await expect(rows.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove workflow 1' }).click();
  await expect(rows.getByRole('listitem')).toHaveCount(1);
  await expect(rows).toContainText('List flow A');
  await runListNow(page, 'List run');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.workflowName).toBe('List flow A');

  // The list survives a reload; Remove takes a workflow off the list.
  await page.reload();
  await go(page, 'workflows');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('button', { name: 'Remove workflow List flow B from the list' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  // The last workflow can be removed too, also while it is open: it is closed and leaves Run workflow as well.
  await list.getByRole('button', { name: 'Open workflow List flow A' }).click();
  await expect(list.getByRole('listitem').first()).toContainText('Open');
  await page.getByRole('button', { name: '▶ Run…' }).click();
  await expect(page.getByRole('list', { name: 'Workflows to run' })).toContainText('List flow A');
  await page.getByRole('button', { name: 'Edit workflows' }).click();
  await list.getByRole('button', { name: 'Remove workflow List flow A from the list' }).click();
  await expect(list).toHaveCount(0);
  await expect(page.getByLabel('Workflow name')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Create a new workflow, or open a workflow file from your computer.');
  await page.getByRole('link', { name: /^Run workflow/ }).click();
  await expect(page.locator('main')).toContainText('No workflows in the list');
  await expect(page.getByLabel('Add a workflow')).toHaveCount(0);

  // Removing an open workflow with unsaved changes asks first.
  await queueOpen(page, 'List flow A.json', disk['List flow A']);
  await go(page, 'workflows');
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await page.getByLabel('Workflow name').fill('Changed');
  await list.getByRole('button', { name: 'Remove workflow List flow A from the list' }).click();
  await confirmDialog(page, 'Cancel');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByLabel('Workflow name')).toHaveValue('Changed');
  await list.getByRole('button', { name: 'Remove workflow List flow A from the list' }).click();
  await confirmDialog(page, 'Remove');
  await expect(list).toHaveCount(0);
  await expect(page.getByLabel('Workflow name')).toHaveCount(0);
});

test('environments: one environment is the default and is pre-selected on the run pages; it can be set on the Environments and Run pages @sanity', async ({ page, request }) => {
  await go(page, 'environments');
  await page.getByRole('button', { name: 'Broken REST', exact: true }).click();
  await page.getByRole('button', { name: '★ Set as default' }).click();
  await expect(page.locator('main')).toContainText('★ Default environment');
  await expect(page.getByRole('status').filter({ hasText: '“Broken REST” is now the default environment.' })).toBeVisible();
  let envs = (await (await request.get('/api/environments')).json()) as Array<{ name: string; isDefault?: boolean }>;
  expect(envs.filter((e) => e.isDefault).map((e) => e.name)).toEqual(['Broken REST']);
  await axe(page, 'default environment');

  // The run pages pre-select the default.
  const ids = await sampleProject(request);
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Default env', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ id: 'b', name: 'Default env balance', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'GetBalance'), description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready', dependsOn: [], body: soapEnv('GetBalance', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] }],
  };
  await go(page, 'testcases');
  await openCases(page, 'Default env', file);
  await go(page, 'run');
  const env = page.getByLabel('Environment');
  await expect(env.locator('option:checked')).toHaveText('Broken REST');
  await expect(page.locator('main')).toContainText('★ Default');
  // The chosen environment can be made the default from the run page.
  await env.selectOption({ label: 'QA' });
  await page.getByRole('button', { name: '★ Make default' }).click();
  await expect(page.getByRole('status').filter({ hasText: '“QA” is now the default environment.' })).toBeVisible();
  envs = (await (await request.get('/api/environments')).json()) as Array<{ name: string; isDefault?: boolean }>;
  expect(envs.filter((e) => e.isDefault).map((e) => e.name)).toEqual(['QA']);
  await newWorkflow(page, 'Default env flow', [[SOAP_SERVICE, 'Default env', file]]);
  await page.getByRole('button', { name: '▶ Run without saving' }).click();
  await expect(page.getByLabel('Environment of workflow 1').locator('option:checked')).toHaveText('QA ★');
  // The server keeps at most one default.
  const all = (await (await request.get('/api/environments')).json()) as Array<Record<string, unknown>>;
  const put = await request.put('/api/environments', { headers: MUTATE, data: all.map((e) => ({ ...e, isDefault: true })) });
  expect(((await put.json()) as Array<{ isDefault?: boolean }>).filter((e) => e.isDefault)).toHaveLength(1);
});

test('workflows: opening a test-case or test-data file as a workflow, while a workflow is open, explains what the file is and keeps the open workflow', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'GetContacts tests', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ id: 'b', name: 'Contacts', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'GetBalance'), description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready', dependsOn: [], body: soapEnv('GetBalance', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] }],
  };
  await newWorkflow(page, 'Kept open', [[SOAP_SERVICE, 'GetContacts tests', file]]);
  await saveNextAs(page, 'Kept open.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');

  await queueOpen(page, 'GetContacts_HappyPath.json', file);
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  const msg = page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: '“GetContacts_HappyPath.json” cannot be opened: This is a test-case file of the service “AccountBinding” (1 test case(s)), not a workflow file.' });
  await expect(msg.first()).toBeVisible();
  await expect(msg.first()).toContainText('Load test-case file for step');
  await queueOpen(page, 'wf data.json', { WF001: { TC001: ['x'] } });
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'This is a test-data file for workflow(s) WF001, not a workflow file.' }).first()).toBeVisible();
  await expect(page.getByLabel('Workflow name')).toHaveValue('Kept open');
});

test('workflows: several workflows run one after another, now or from a chosen time, on the server; schedules can be cancelled @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const fileOf = (n: string, acct: string): TestCaseFile => ({
    schemaVersion: 1, name: n, serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'b', name: `${n} balance`, operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', `<acc:AccountId>${acct}</acc:AccountId>`), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  });
  const saved: Workflow[] = [];
  for (const [n, acct] of [['Sched one', '1001'], ['Sched two', '9999'], ['Sched three', '1001']] as const) {
    await newWorkflow(page, n, [[SOAP_SERVICE, n, fileOf(n, acct)]]);
    await saveNextAs(page, `${n}.json`);
    await page.getByRole('button', { name: 'Save workflow' }).click();
    await expect(page.locator('.file-status')).toContainText('Saved');
    saved.push((await savedFile<Workflow>(page, `${n}.json`))!);
  }
  await go(page, 'runworkflow');
  const panel = page.getByRole('region', { name: 'Workflows to run' });
  const add = panel.getByLabel('Add a workflow');
  const pick = async (name: string) => add.selectOption({ label: (await add.locator('option', { hasText: name }).first().textContent())!.trim() });
  await pick('Sched one');
  await pick('Sched two');
  await pick('Sched three');
  const rows = panel.getByRole('list', { name: 'Workflows to run' });
  await expect(rows.getByRole('listitem')).toHaveCount(3);
  await expect(panel.getByLabel('Start of workflow 1').locator('option:checked')).toHaveText('Now');
  await expect(panel.getByLabel('Start of workflow 2').locator('option:checked')).toHaveText('Right after the previous');
  for (const n of [1, 2, 3]) {
    const sel = panel.getByLabel(`Environment of workflow ${n}`);
    await sel.selectOption({ label: (await sel.locator('option', { hasText: /^QA( ★)?$/ }).textContent())!.trim() });
  }
  await panel.getByLabel('Name of this run (optional)').fill('Back to back');
  await panel.getByText('Stop when a workflow has failed test cases').click();
  await axe(page, 'run several workflows');
  await panel.getByRole('button', { name: '▶ Run 3 workflow(s)' }).click();
  await confirmDialog(page, 'Run now');
  const sched = page.getByRole('listitem', { name: 'Schedule Back to back' });
  await expect(sched).toContainText('Completed', { timeout: 30_000 });
  const cells = sched.getByRole('row');
  await expect(cells.nth(1)).toContainText('Finished');
  await expect(cells.nth(1)).toContainText('1 passed, 0 failed');
  await expect(cells.nth(2)).toContainText('0 passed, 1 failed');
  // Workflow 2 failed and the schedule stops when a workflow fails: workflow 3 does not run.
  await expect(cells.nth(3)).toContainText('Not run');
  await expect(cells.nth(3)).toContainText('“Sched two” had 1 failed test case(s)');
  await sched.getByRole('button', { name: 'Report of Sched one in Back to back' }).click();
  await expect(page).toHaveURL(/#\/reports\//);
  await expect(page.locator('main')).toContainText('Sched one');

  // A workflow with a start time waits on the server until then.
  const envs = (await (await request.get('/api/environments')).json()) as Array<{ id: string; name: string }>;
  const qa = envs.find((e) => e.name === 'QA')!.id;
  const timed = await request.post('/api/schedules', { headers: MUTATE, data: { name: 'Timed', items: [
    { workflow: saved[0], environmentId: qa, start: 'at', at: new Date(Date.now() + 3000).toISOString() },
    { workflow: saved[2], environmentId: qa, start: 'afterPrevious' },
  ] } });
  expect(timed.status()).toBe(201);
  const created = (await timed.json()) as Schedule;
  expect(created.status).toBe('scheduled');
  expect(created.items.map((i) => i.state)).toEqual(['waiting', 'waiting']);
  await expect.poll(async () => ((await (await request.get(`/api/schedules/${created.id}`)).json()) as Schedule).status, { timeout: 30_000 }).toBe('completed');
  const finished = (await (await request.get(`/api/schedules/${created.id}`)).json()) as Schedule;
  expect(finished.items.map((i) => [i.state, i.summary?.passed])).toEqual([['done', 1], ['done', 1]]);
  expect(Date.parse(finished.items[0].startedAt!)).toBeGreaterThanOrEqual(Date.parse(created.items[0].at!) - 50);
  // Start times in the past and invalid workflows are rejected with the workflow number.
  const bad = await request.post('/api/schedules', { headers: MUTATE, data: { items: [{ workflow: saved[0], start: 'at', at: '2020-01-01T00:00:00Z' }, { workflow: { name: 'x', steps: [] } }] } });
  expect(bad.status()).toBe(400);
  const err = ((await bad.json()) as { error: string }).error;
  expect(err).toContain('Workflow 1 (“Sched one”): its start time');
  expect(err).toContain('is in the past');
  expect(err).toContain('Workflow 2 (“x”): Add at least one step');

  // Scheduled for later in the UI, then cancelled before it starts.
  await page.reload();
  await go(page, 'runworkflow');
  await expect(panel).toBeVisible();
  await pick('Sched three');
  await panel.getByLabel('Start of workflow 1').selectOption('at');
  await expect(panel.getByLabel('Start time of workflow 1')).toBeVisible();
  await panel.getByLabel('Name of this run (optional)').fill('Later');
  await panel.getByRole('button', { name: '🕒 Schedule 1 workflow(s)' }).click();
  await confirmDialog(page, 'Schedule');
  const later = page.getByRole('listitem', { name: 'Schedule Later' });
  await expect(later).toContainText('Scheduled');
  await expect(later.getByRole('row').nth(1)).toContainText('Waiting');
  await later.getByRole('button', { name: 'Cancel', exact: true }).click();
  await confirmDialog(page, 'Cancel run');
  await expect(later).toContainText('Cancelled');
  await expect(later.getByRole('row').nth(1)).toContainText('cancelled before this workflow started');
  // Schedules belong to their user.
  expect((await request.get('/api/schedules/sch-unknown')).status()).toBe(404);
});

test('run workflow: one test-data file for all workflows of the list is checked per workflow id @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const fileOf = (n: string): TestCaseFile => ({
    schemaVersion: 1, name: n, serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'b', name: `${n} balance`, operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  });
  const saved: Workflow[] = [];
  for (const n of ['Multi A', 'Multi B']) {
    await newWorkflow(page, n, [[SOAP_SERVICE, n, fileOf(n)]]);
    await saveNextAs(page, `${n}.json`);
    await page.getByRole('button', { name: 'Save workflow' }).click();
    await expect(page.locator('.file-status')).toContainText('Saved');
    saved.push((await savedFile<Workflow>(page, `${n}.json`))!);
  }
  const [a, b] = saved.map((w) => ({ wf: w.id, tc: w.steps[0].cases[0].testCaseId! }));
  await go(page, 'runworkflow');
  const add = page.getByLabel('Add a workflow');
  for (const n of ['Multi A', 'Multi B']) await add.selectOption({ label: (await add.locator('option', { hasText: n }).first().textContent())!.trim() });
  const td = page.getByRole('region', { name: 'Test data' });
  await expect(td).toContainText(`{"${a.wf}": {"TC…": [...]}, "${b.wf}": {"TC…": [...]}}`);
  await expect(td.getByRole('list', { name: 'Test data per workflow' }).getByRole('listitem')).toHaveCount(2);
  await expect(td.getByRole('list', { name: 'Test data per workflow' })).toContainText('none — Run time cases ask');

  // Each workflow is checked against its own section; a workflow that is not in the list is ignored.
  await queueOpen(page, 'multi.json', { [a.wf]: { [a.tc]: ['1001'] }, [b.wf]: { [b.tc]: ['1', '2'] }, WF999: { TC001: ['x'] } });
  await td.getByRole('button', { name: '✓ Verify data file…' }).click();
  const check = td.getByRole('region', { name: 'Data check' });
  await expect(check).toContainText('✗ 1 problem(s)');
  await expect(check).toContainText(`${b.wf} (“Multi B”): ${b.tc} (“Multi B balance”, step 1): 2 value(s) given, but the test case has 1 variable(s) — too many`);
  await expect(check).toContainText('Data for WF999 is ignored: this workflow is not in the list.');
  const perWf = check.getByRole('table', { name: 'Data check per workflow' });
  await expect(perWf.getByRole('row').nth(1)).toContainText('✓ OK');
  await expect(perWf.getByRole('row').nth(2)).toContainText('✗ Problem');
  await axe(page, 'test data check for several workflows');
  await queueOpen(page, 'multi.json', { [a.wf]: { [a.tc]: ['1001'] }, [b.wf]: { [b.tc]: ['1', '2'] } });
  await td.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(td).toContainText('No test data file');
  await queueOpen(page, 'none.json', { WF999: { TC001: ['x'] } });
  await td.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(check).toContainText(`The file has no data for any of the workflows ${a.wf}, ${b.wf}. It contains: WF999.`);

  await queueOpen(page, 'multi.json', { [a.wf]: { [a.tc]: ['1001'] }, [b.wf]: { [b.tc]: [1001] } });
  await td.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(td).toContainText('✓ Mapped');
  await expect(td.getByRole('list', { name: 'Test data per workflow' })).toContainText(`${b.wf} Multi B: from “multi.json”`);
  // The preview pop-up of each workflow shows the values it gets.
  await page.getByRole('button', { name: /preview of workflow 2$/ }).click();
  const preview = page.getByRole('dialog', { name: 'Workflow preview' });
  await expect(preview).toContainText(b.wf);
  await expect(preview).toContainText('1 test-data value(s)');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
  const sched = await runListNow(page, 'Multi run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('1 passed');
  await expect(sched.getByRole('row').nth(2)).toContainText('1 passed');
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  for (const r of runs.slice(0, 2)) {
    const run = (await (await request.get(`/api/runs/${r.id}`)).json()) as Run;
    expect(run.testDataName).toBe('multi.json');
    expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  }
});

test('workflows: a value can be taken from the request of a case, as well as from its response, and used in a later step @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'From request', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      // The account sent in step 1 comes from the test data; step 2 sends the same account, taken from step 1's request.
      { ...base, id: 'first', name: 'First balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
      { ...base, id: 'again', name: 'Same account again', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${sentAccount}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
    ],
  };
  await newWorkflow(page, 'From request flow', [[SOAP_SERVICE, 'From request', file], [SOAP_SERVICE, 'From request', file]]);
  await page.getByRole('listitem', { name: 'Step 1' }).getByLabel('Step 1: include Same account again').uncheck();
  await page.getByRole('listitem', { name: 'Step 2' }).getByLabel('Step 2: include First balance').uncheck();
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('sentAccount');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await expect(v.getByLabel('Value from').locator('option')).toHaveText(['Request', 'Response']);
  await v.getByLabel('Value from').selectOption('request');
  await pickVariableCase(v, 'First balance');
  await v.getByLabel('Read from').selectOption('xmlElement');
  await v.getByLabel('XML element').fill('AccountId');
  await axe(page, 'variable from a request');
  const wfId = ((await page.getByLabel('Workflow id').textContent()) ?? '').trim();
  const panel = page.getByRole('region', { name: 'Test data' });
  const tcId = await layoutId(panel, 'First balance');
  // ${sentAccount} is passed from step 1, so the data layout only asks for ${acctNo}.
  await panel.getByText(/^Data layout/).click();
  await expect(panel).toContainText('Passed from another test case (its request or response), so never given in test data or asked for at run time: ${sentAccount}');
  await panel.getByText(/^Data layout/).click();
  await queueOpen(page, 'from request data.json', { [wfId]: { [tcId]: ['1001'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('✓ Mapped');
  await saveNextAs(page, 'From request flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'From request flow.json'))!;
  expect(saved.variables[0]).toMatchObject({ name: 'sentAccount', from: 'request', source: 'xmlElement', path: 'AccountId' });

  await page.getByRole('button', { name: '▶ Run…' }).click();
  const sched = await runListNow(page, 'From request run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('2 passed, 0 failed');
  const run = await latestRun(request);
  expect(run.results[1].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  // Older workflow files without "from" keep reading the response.
  const old = await request.post('/api/workflows/validate', { headers: MUTATE, data: { workflow: { ...saved, variables: [{ ...saved.variables[0], from: undefined }] } } });
  expect(((await old.json()) as Workflow).variables[0].from).toBe('response');
});

test('workflows: "Read from: Variable" passes the value a ${variable} had in a request; it only goes with "Value from: Request" and switching asks first @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Variable source', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'first', name: 'Balance by number', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${acctNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
      { ...base, id: 'again', name: 'Balance of the same number', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>${sameNo}</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
    ],
  };
  await newWorkflow(page, 'Variable source flow', [[SOAP_SERVICE, 'Variable source', file], [SOAP_SERVICE, 'Variable source', file]]);
  await page.getByRole('listitem', { name: 'Step 1' }).getByLabel('Step 1: include Balance of the same number').uncheck();
  await page.getByRole('listitem', { name: 'Step 2' }).getByLabel('Step 2: include Balance by number').uncheck();
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('sameNo');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await pickVariableCase(v, 'Balance by number');
  await expect(v.getByLabel('Read from').locator('option')).toHaveText(['JSON path', 'XML element', 'Response header', 'Variable']);
  await expect(v.getByLabel('Value from')).toHaveValue('response');

  // Choosing Variable while "Value from" is Response explains why and asks; Cancel keeps everything as it was.
  await v.getByLabel('Read from').selectOption('variable');
  let ask = page.getByRole('dialog', { name: 'Variable is read from the request' });
  await expect(ask).toContainText('but “Value from” is Response');
  await axe(page, 'variable needs the request');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(v.getByLabel('Read from')).toHaveValue('jsonPath');
  await expect(v.getByLabel('Value from')).toHaveValue('response');
  // Confirming switches "Value from" to Request.
  await v.getByLabel('Read from').selectOption('variable');
  await page.getByRole('dialog', { name: 'Variable is read from the request' }).getByRole('button', { name: 'Switch to Request' }).click();
  await expect(v.getByLabel('Read from')).toHaveValue('variable');
  await expect(v.getByLabel('Value from')).toHaveValue('request');
  await expect(v.getByLabel('Request variable').locator('option')).toHaveText(['— variable —', '${acctNo}']);
  await v.getByLabel('Request variable').selectOption('acctNo');

  // Switching "Value from" to Response while Variable is chosen asks too; Cancel keeps Request and Variable.
  await v.getByLabel('Value from').selectOption('response');
  ask = page.getByRole('dialog', { name: 'Variable can only be read from the request' });
  await expect(ask).toContainText('cannot be used with “Value from: Response”');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(v.getByLabel('Value from')).toHaveValue('request');
  await expect(v.getByLabel('Read from')).toHaveValue('variable');
  await expect(v.getByLabel('Request variable')).toHaveValue('acctNo');

  // Confirming on a second variable switches to Response and clears Variable from "Read from".
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v2 = page.getByRole('group', { name: 'Variable 2' });
  await v2.getByLabel('From step').selectOption({ index: 1 });
  await pickVariableCase(v2, 'Balance by number');
  await v2.getByLabel('Read from').selectOption('variable');
  await page.getByRole('dialog', { name: 'Variable is read from the request' }).getByRole('button', { name: 'Switch to Request' }).click();
  await v2.getByLabel('Value from').selectOption('response');
  await page.getByRole('dialog', { name: 'Variable can only be read from the request' }).getByRole('button', { name: 'Switch to Response' }).click();
  await expect(v2.getByLabel('Value from')).toHaveValue('response');
  await expect(v2.getByLabel('Read from')).toHaveValue('xmlElement');
  await v2.getByRole('button', { name: /^Remove variable / }).click();
  await axe(page, 'variable read from a request variable');

  // ${sameNo} is passed from step 1, so test data only gives ${acctNo}.
  const wfId = ((await page.getByLabel('Workflow id').textContent()) ?? '').trim();
  const panel = page.getByRole('region', { name: 'Test data' });
  const tcId = await layoutId(panel, 'Balance by number');
  await queueOpen(page, 'variable source data.json', { [wfId]: { [tcId]: ['1001'] } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('✓ Mapped');
  await saveNextAs(page, 'Variable source flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Variable source flow.json'))!;
  expect(saved.variables).toHaveLength(1);
  expect(saved.variables[0]).toMatchObject({ name: 'sameNo', from: 'request', source: 'variable', path: 'acctNo' });
  // The server refuses Variable with Response, and a variable the request does not have.
  for (const [patch, message] of [[{ from: 'response' }, '“Value from” must be “Request”'], [{ path: 'nope' }, 'has no ${nope} variable']] as const) {
    const bad = await request.post('/api/workflows/validate', { headers: MUTATE, data: { workflow: { ...saved, variables: [{ ...saved.variables[0], ...patch }] } } });
    expect(bad.status()).toBe(400);
    expect(await bad.text()).toContain(message);
  }

  await page.getByRole('button', { name: '▶ Run…' }).click();
  await expect(page.getByRole('list', { name: 'Workflows to run' }).getByRole('listitem')).toHaveCount(1);
  const sched = await runListNow(page, 'Variable source run', false);
  await expect(sched.getByRole('row').nth(1)).toContainText('2 passed, 0 failed');
  const run = await latestRun(request);
  expect(run.results[1].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
});

test('workflows: configure destination variables in a horizontal pop-up from multiple earlier steps, save and run @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const source = (id: string, account: string): TestCaseFile => ({
    schemaVersion: 1, name: id, serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id, name: id, serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'GetBalance'),
      body: soapEnv('GetBalance', `<acc:AccountId>${account}</acc:AccountId>`), assertions: [{ id: 'a', type: 'soapFaultAbsent' }] }],
  });
  const destination: TestCaseFile = {
    schemaVersion: 1, name: 'Popup destination', serviceId: ids.rest.id, serviceName: ids.rest.name,
    cases: [{ ...base, id: 'destination', name: 'Mapped transfer', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'transfer (POST)'),
      method: 'POST', path: '/api/transfers', body: '{"amount":1,"homeId":"${homeId}","responseCode":"${responseCode}"}',
      assertions: [{ id: 'a', type: 'statusCode', expected: '201' }] }],
  };
  await newWorkflow(page, 'Step popup flow', [
    [SOAP_SERVICE, 'First source', source('First source', '1001')],
    [SOAP_SERVICE, 'Second source', source('Second source', '1002')],
    [REST_SERVICE, destination.name, destination],
  ]);
  await page.getByRole('button', { name: 'Configure variables for step 1', exact: true }).click();
  const first = page.getByRole('dialog', { name: 'Configure variables for step 1', exact: true });
  await expect(first).toContainText('No earlier step has selected test cases');
  await expect(first.getByRole('button', { name: '+ Add variable' })).toBeDisabled();
  await first.getByRole('button', { name: 'Cancel', exact: true }).click();

  const open = page.getByRole('button', { name: 'Configure variables for step 3', exact: true });
  await open.click();
  const popup = page.getByRole('dialog', { name: 'Configure variables for step 3', exact: true });
  await popup.getByRole('button', { name: '+ Add variable' }).click();
  const home = popup.getByRole('group', { name: 'Variable 1', exact: true });
  await expect(home.getByRole('combobox').first()).toHaveAccessibleName('Variable name');
  await expect(home.getByLabel('Variable name')).toHaveValue('homeId');
  await expect(home.getByLabel('Variable name').locator('option')).toHaveText(['— variable —', 'homeId', 'responseCode']);
  await expect(home.getByLabel('From step').locator('option')).toHaveCount(3);
  await expect(home.getByLabel('From step').locator('option')).not.toContainText(['Step 3']);
  await expect(home.getByLabel('To step', { exact: true })).toHaveCount(0);
  await popup.getByRole('button', { name: 'Apply variables' }).click();
  await expect(popup.getByRole('alert')).toContainText('enter a path');
  await home.getByLabel('Value from').selectOption('request');
  await home.getByLabel('XML element').fill('AccountId');
  await popup.getByRole('button', { name: '+ Add variable' }).click();
  const response = popup.getByRole('group', { name: 'Variable 2', exact: true });
  await expect(response.getByLabel('Variable name')).toHaveValue('responseCode');
  await response.getByLabel('From step').selectOption({ index: 2 });
  await response.getByLabel('XML element').fill('StatusCode');
  await expect(popup.getByRole('button', { name: '+ Add variable' })).toBeDisabled();
  await response.getByLabel('Variable name').selectOption('homeId');
  await popup.getByRole('button', { name: 'Apply variables' }).click();
  await expect(popup.getByRole('alert')).toContainText('already mapped');
  await response.getByLabel('Variable name').selectOption('responseCode');
  const boxes = await home.locator('input, select, button').evaluateAll((elements) => elements.map((el) => {
    const rect = el.getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  }));
  expect(Math.max(...boxes.map((r) => r.top)) - Math.min(...boxes.map((r) => r.top))).toBeLessThanOrEqual(12);
  expect(boxes.at(-1)!.left).toBeGreaterThanOrEqual(boxes.at(-2)!.right);
  await axe(page, 'step variables popup');
  await popup.getByRole('button', { name: 'Apply variables' }).click();
  await expect(popup).toBeHidden();
  await expect(open).toContainText('(2)');
  await open.click();
  await popup.getByRole('button', { name: 'Remove variable homeId', exact: true }).click();
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await open.click();
  await expect(popup.getByRole('group', { name: /^Variable \d/ })).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const region = popup.getByRole('region', { name: 'Step variable mappings' });
  expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBeTruthy();
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await saveNextAs(page, 'Step popup flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Step popup flow.json'))!;
  expect(saved.variables).toEqual([
    expect.objectContaining({ name: 'homeId', stepId: saved.steps[0].id, from: 'request', path: 'AccountId', toStepId: saved.steps[2].id, toCaseId: 'destination' }),
    expect.objectContaining({ name: 'responseCode', stepId: saved.steps[1].id, from: 'response', path: 'StatusCode', toStepId: saved.steps[2].id, toCaseId: 'destination' }),
  ]);
  await queueOpen(page, 'Step popup flow.json', saved);
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await open.click();
  await expect(home.getByLabel('Variable name')).toHaveValue('homeId');
  await expect(response.getByLabel('XML element')).toHaveValue('StatusCode');
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: '▶ Run…' }).click();
  const schedule = await runListNow(page, 'Step popup run', false);
  await expect(schedule.getByRole('row').nth(1)).toContainText('3 passed, 0 failed');
  const run = await latestRun(request);
  expect(JSON.parse(run.results[2].request!.body)).toMatchObject({ homeId: '1001', responseCode: '404' });
});

test('workflows: repeated source and destination cases have independent step-specific request and response mappings @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const source: TestCaseFile = {
    schemaVersion: 1, name: 'Scoped source', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'source', name: 'Repeated source', serviceId: ids.soap.id, operationId: ids.op(ids.soap, 'GetBalance'),
      body: soapEnv('GetBalance', '<acc:AccountId>${homeId}</acc:AccountId><acc:Username>${username}</acc:Username>'),
      assertions: [{ id: 'a', type: 'soapFaultAbsent' }] }],
  };
  const destination: TestCaseFile = {
    schemaVersion: 1, name: 'Scoped destination', serviceId: ids.rest.id, serviceName: ids.rest.name,
    cases: [{ ...base, id: 'destination', name: 'Repeated destination', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'transfer (POST)'),
      method: 'POST', path: '/api/transfers', body: '{"amount":1,"homeId":"${homeId}","username":"${username}","responseCode":"${responseCode}"}',
      assertions: [{ id: 'a', type: 'statusCode', expected: '201' }] }],
  };
  await newWorkflow(page, 'Scoped repetitions', [
    [SOAP_SERVICE, source.name, source], [REST_SERVICE, destination.name, destination],
    [SOAP_SERVICE, source.name, source], [REST_SERVICE, destination.name, destination],
  ]);
  let number = 0;
  for (const [from, to] of [[1, 2], [3, 4]]) {
    for (const [name, part, path] of [['homeId', 'request', 'AccountId'], ['username', 'request', 'Username'], ['responseCode', 'response', 'StatusCode']]) {
      await page.getByRole('button', { name: '+ Add variable' }).click();
      const variable = page.getByRole('group', { name: `Variable ${++number}`, exact: true });
      await variable.getByLabel('Name', { exact: true }).fill(name);
      await variable.getByLabel('From step').selectOption({ index: from });
      await pickVariableCase(variable, 'Repeated source');
      await variable.getByLabel('Value from').selectOption(part);
      await variable.getByLabel('Read from').selectOption('xmlElement');
      await variable.getByLabel('XML element').fill(path);
      await variable.getByLabel('To step').selectOption({ index: to });
      await variable.getByLabel('Destination test case').selectOption('destination');
    }
  }
  await axe(page, 'step-specific workflow mappings');
  await saveNextAs(page, 'Scoped repetitions.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Scoped repetitions.json'))!;
  expect(saved.variables.filter((v) => v.name === 'homeId').map((v) => [v.stepId, v.toStepId])).toEqual([
    [saved.steps[0].id, saved.steps[1].id], [saved.steps[2].id, saved.steps[3].id],
  ]);
  await queueOpen(page, 'Scoped repetitions.json', saved);
  await page.getByRole('button', { name: '📂 Open workflow file…' }).click();
  await expect(page.getByRole('group', { name: 'Variable 4', exact: true }).getByLabel('To step')).toHaveValue(saved.steps[3].id);
  await page.getByRole('button', { name: '▶ Run…' }).click();
  await page.getByRole('list', { name: 'Workflows to run' }).getByRole('button', { name: /preview of workflow 1$/ }).click();
  const preview = page.getByRole('dialog', { name: 'Workflow preview' });
  await expect(preview).toContainText('from step 3 to step 4, Repeated destination');
  await expect(preview.getByRole('row').nth(2)).toContainText('no variables');
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click();
  await selectQa(page.getByLabel('Environment of workflow 1'));
  await page.getByLabel('Name of this run (optional)').fill('Scoped run');
  await page.getByRole('button', { name: '▶ Run 1 workflow(s)' }).click();
  await expect(page.getByRole('dialog')).toContainText('2 test case(s) are set to “Run time” without test data');
  await page.getByRole('dialog').getByRole('button', { name: 'Run now', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Enter data for this test case' });
  for (const [step, homeId, username] of [[1, '1001', 'first-user'], [3, '1002', 'second-user']] as const) {
    await expect(ask).toContainText(`Step ${step}`);
    await ask.getByLabel('Value for homeId').fill(homeId);
    await ask.getByLabel('Value for username').fill(username);
    await ask.getByRole('button', { name: 'Send request' }).click();
  }
  const schedule = page.getByRole('listitem', { name: 'Schedule Scoped run' });
  await expect(schedule.locator('.sch-head')).toContainText('Completed', { timeout: 30_000 });
  const run = await latestRun(request);
  expect(run.summary.passed).toBe(4);
  expect(JSON.parse(run.results[1].request!.body)).toMatchObject({ homeId: '1001', username: 'first-user', responseCode: '0' });
  expect(JSON.parse(run.results[3].request!.body)).toMatchObject({ homeId: '1002', username: 'second-user', responseCode: '404' });

  // Both sources run before either destination: values must still come from the selected occurrence.
  const reordered: Workflow = { ...saved, steps: [saved.steps[0], saved.steps[2], saved.steps[1], saved.steps[3]] };
  reordered.testData = {
    kind: 'sts-test-data', schemaVersion: 1, target: { type: 'workflow', id: saved.id, name: saved.name }, variables: {},
    cases: [1, 2].map((step) => ({ step, caseId: 'source', case: 'Repeated source', fields: {}, values: { homeId: step === 1 ? '1001' : '1002', username: step === 1 ? 'first-user' : 'second-user' } })),
  };
  const execute = async (workflow: Workflow) => {
    const response = await request.post('/api/workflows/run', { headers: MUTATE, data: { workflow } });
    expect(response.status()).toBe(202);
    const { id } = await response.json() as { id: string };
    await expect.poll(async () => ((await (await request.get(`/api/runs/${id}`)).json()) as Run).status).toBe('completed');
    return (await (await request.get(`/api/runs/${id}`)).json()) as Run;
  };
  const reorderedRun = await execute(reordered);
  expect(reorderedRun.summary.passed).toBe(4);
  expect(JSON.parse(reorderedRun.results[2].request!.body)).toMatchObject({ homeId: '1001', responseCode: '0' });
  expect(JSON.parse(reorderedRun.results[3].request!.body)).toMatchObject({ homeId: '1002', responseCode: '404' });
  const skipped = structuredClone(reordered);
  skipped.steps[1].options.source = { data: 'prompt', skip: true };
  const skippedRun = await execute(skipped);
  expect(skippedRun.results[2].outcome).toBe('passed');
  expect(skippedRun.results[3].outcome).toBe('blocked');
  expect(skippedRun.results[3].request).toBeUndefined();
  expect(skippedRun.results[3].reason).toContain('is skipped');

  await page.getByRole('button', { name: 'Edit workflows' }).click();
  await page.getByRole('button', { name: 'Remove step 4', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove step', exact: true }).click();
  await expect(page.getByRole('group', { name: /^Variable \d$/ })).toHaveCount(3);
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard changes', exact: true }).click();
});

test('workflows: steps can be reordered, re-pointed to another service or file and removed together with their variables; variables can be removed', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const soapFile: TestCaseFile = { schemaVersion: 1, name: 'SOAP flow', serviceId: ids.soap.id, serviceName: ids.soap.name, cases: soapCases(ids) };
  await newWorkflow(page, 'Edit steps flow', [[SOAP_SERVICE, 'SOAP flow', soapFile], [REST_SERVICE, 'WF account', restAccountFile(ids)]]);
  await page.getByLabel('Description (optional)').fill('Checks every step control');
  const step1 = page.getByRole('listitem', { name: 'Step 1' });
  const step2 = page.getByRole('listitem', { name: 'Step 2' });
  await expect(step1.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
  await expect(step2.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
  await expect(step1.getByRole('group', { name: /Test cases \(\d+ of 8 selected\)/ })).toBeVisible();
  await step1.getByRole('button', { name: 'Select all' }).click();
  await expect(step1.getByRole('group', { name: 'Test cases (8 of 8 selected)' })).toBeVisible();
  await step1.getByRole('button', { name: 'Select none' }).click();
  await expect(step1.getByRole('group', { name: 'Test cases (0 of 8 selected)' })).toBeVisible();
  await step1.getByLabel('Step 1: include A Login').check();

  // A variable taken from step 1 (SOAP login).
  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v1 = page.getByRole('group', { name: 'Variable 1' });
  await v1.getByLabel('Name').fill('bearer');
  await v1.getByLabel('From step').selectOption({ index: 1 });
  await pickVariableCase(v1, 'A Login');
  await v1.getByLabel('Read from').selectOption('xmlElement');
  await v1.getByLabel('XML element').fill('SessionToken');

  // Reorder: step 2 moves up and back down.
  await step2.getByRole('button', { name: 'Move step 2 up' }).click();
  await expect(step1).toContainText('WF account');
  await expect(step2).toContainText('SOAP flow');
  await expect(v1.getByLabel('From step').locator('option:checked')).toHaveText(/Step 2 · /);
  await axe(page, 'workflow steps reordered');
  await step1.getByRole('button', { name: 'Move step 1 down' }).click();
  await expect(step1).toContainText('SOAP flow');
  await expect(step2).toContainText('WF account');

  // Choosing another service clears the step's test cases; a file is then loaded again, and can be replaced.
  await step2.getByLabel('Service').selectOption({ label: SOAP_SERVICE });
  await expect(step2).toContainText('none loaded');
  await step2.getByLabel('Service').selectOption({ label: REST_SERVICE });
  await queueOpen(page, 'WF account.json', restAccountFile(ids));
  await step2.getByRole('button', { name: 'Load test-case file for step 2…' }).click();
  await expect(step2).toContainText('WF account');
  await queueOpen(page, 'WF account v2.json', { ...restAccountFile(ids), name: 'WF account v2' });
  await step2.getByRole('button', { name: 'Replace file of step 2…' }).click();
  await expect(step2).toContainText('WF account v2');
  await expect(page.getByRole('status').first()).toContainText('Step 2: loaded 1 test case(s) from “WF account v2.json”');

  // A second variable is added and removed again.
  await page.getByRole('button', { name: '+ Add variable' }).click();
  await expect(page.getByRole('group', { name: /^Variable \d$/ })).toHaveCount(2);
  await page.getByRole('group', { name: 'Variable 2' }).getByRole('button', { name: /^Remove variable / }).click();
  await expect(page.getByRole('group', { name: /^Variable \d$/ })).toHaveCount(1);
  await axe(page, 'workflow step editing');

  // Removing step 1 asks first and also removes the variable taken from it.
  await step1.getByRole('button', { name: 'Remove step 1' }).click();
  const ask = page.getByRole('dialog', { name: 'Remove step 1?' });
  await expect(ask).toContainText('bearer');
  await ask.getByRole('button', { name: 'Remove step', exact: true }).click();
  await expect(page.getByRole('listitem', { name: /^Step \d$/ })).toHaveCount(1);
  await expect(step1).toContainText('WF account v2');
  await expect(page.getByRole('group', { name: /^Variable \d$/ })).toHaveCount(0);
  await expect(page.locator('.file-status')).toContainText('1 step(s)');

  await saveNextAs(page, 'Edit steps flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Edit steps flow.json'))!;
  expect(saved).toMatchObject({ name: 'Edit steps flow', description: 'Checks every step control', variables: [] });
  expect(saved.steps.map((s) => s.testCaseFile)).toEqual(['WF account v2']);
  await page.getByRole('button', { name: '▶ Run…' }).click();
  await expect(page.getByRole('list', { name: 'Workflows to run' }).getByRole('listitem')).toHaveCount(1);
  const sched = await runListNow(page, 'Edited steps');
  // With the login step and its variable gone, ${bearer} is no longer passed in, so the case is blocked with a clear reason.
  await expect(sched.getByRole('row').nth(1)).toContainText('0 passed, 0 failed, 0 errors, 1 blocked');
  const run = await latestRun(request);
  expect(run.results[0].reason).toContain('Unresolved variable(s): bearer');
});

test('users: sign-in, an admin-created user replaces the temporary password and sees only their own data @sanity', async ({ page, browser, baseURL }) => {
  await go(page, 'admin');
  const form = page.getByRole('region', { name: 'Add a user' });
  await form.getByLabel('User name').fill('tester');
  await form.getByLabel('Temporary password').fill('Temp-Entry-58');
  await form.getByRole('button', { name: 'Add user' }).click();
  await expect(page.getByRole('status').first()).toContainText('User “tester” created');
  await expect(page.getByRole('row').filter({ hasText: 'tester' })).toContainText('Password change pending');
  await axe(page, 'administration page');

  // A fresh browser without the admin session (contexts otherwise inherit the configured storage state).
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const p2 = await ctx.newPage();
    await p2.goto('/');
    await expect(p2.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await axe(p2, 'sign-in page');
    await p2.getByLabel('User name').fill('tester');
    await p2.getByLabel('Password').fill('wrong-password');
    await p2.getByRole('button', { name: 'Sign in' }).click();
    await expect(p2.getByRole('alert')).toContainText('incorrect');
    await p2.getByLabel('Password').fill('Temp-Entry-58');
    await p2.getByRole('button', { name: 'Sign in' }).click();
    await expect(p2.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await p2.getByLabel('Temporary password').fill('Temp-Entry-58');
    await p2.getByLabel('New password', { exact: true }).fill('Own-Phrase-92');
    await p2.getByLabel('Repeat new password').fill('Own-Phrase-92');
    await p2.getByRole('button', { name: 'Change password' }).click();
    await expect(p2.getByRole('heading', { level: 1 })).toHaveText('Welcome to Service Test Studio');
    await expect(p2.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Administration/ })).toHaveCount(0);
    await p2.goto('/#/projects');
    await expect(p2.locator('main h1')).toBeVisible();
    await expect(p2.locator('.project-item')).toHaveCount(0);
    const forbidden = await p2.request.get('/api/admin/users');
    expect(forbidden.status()).toBe(403);
    await p2.getByRole('button', { name: 'Sign out' }).click();
    await expect(p2.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  } finally {
    await ctx.close();
  }
});

test('users: an administrator acts on behalf of a user and switches back', async ({ page }) => {
  await go(page, 'admin');
  await page.getByRole('button', { name: 'Act as tester' }).click();
  await expect(page.getByRole('note').filter({ hasText: 'Acting as tester' })).toBeVisible();
  await go(page, 'projects');
  await expect(page.locator('.project-item')).toHaveCount(0);
  // The switch-back control stays in the top bar on every page and returns to Administration.
  const back = page.getByRole('banner').getByRole('button', { name: /^⇦ Switch back to / });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.getByText('Acting as tester')).toHaveCount(0);
  await expect(page.locator('main h1')).toHaveText('Administration');
  await go(page, 'projects');
  await expect(page.locator('.project-item').first()).toBeVisible();
  // The banner button does the same.
  await go(page, 'admin');
  await page.getByRole('button', { name: 'Act as tester' }).click();
  await page.getByRole('button', { name: /^Back to my data/ }).click();
  await expect(page.getByText('Acting as tester')).toHaveCount(0);
});

test('codebase directory: the SOAP and REST class naming is saved per user', async ({ page, request }) => {
  await go(page, 'environments');
  const card = page.getByRole('region', { name: 'Codebase directory' });
  await expect(card.getByLabel('SOAP class suffix')).toHaveValue('Processor');
  await expect(card.getByLabel('REST class suffix')).toHaveValue('Controller');
  await card.getByLabel('SOAP class prefix').fill('Ws');
  await card.getByLabel('SOAP class suffix').fill('Handler');
  await card.getByRole('button', { name: 'Save class naming' }).click();
  await expect(page.getByRole('status').first()).toContainText('Class naming saved');
  await expect(card).toContainText('WsGetBalanceHandler');
  const info = (await (await request.get('/api/info')).json()) as { classPatterns: Record<string, string> };
  expect(info.classPatterns).toEqual({ soapPrefix: 'Ws', soapSuffix: 'Handler', restPrefix: '', restSuffix: 'Controller' });
  const restored = await request.put('/api/settings/class-patterns', { data: { soapPrefix: '', soapSuffix: 'Processor', restPrefix: '', restSuffix: 'Controller' }, headers: MUTATE });
  expect(restored.status()).toBe(200);
});
