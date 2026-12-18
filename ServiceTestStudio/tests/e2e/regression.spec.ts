/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project, Run, RunListItem, TestCase, TestCaseFile, TestDataFile, Workflow } from '../../shared/types.ts';
import { installFilePickers, queueOpen, savedFile, saveNextAs } from './files.ts';
import { E2E_ADMIN_PASSWORD } from './global-setup.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, '..', 'fixtures', 'sample-soapui-project.xml');
const SECRET = 's3cr3t-value';
const SOAP_SERVICE = 'AccountBinding — Sample Bank (SOAP)';
const REST_SERVICE = 'Accounts REST — Sample Bank (REST)';
const MUTATE = { 'X-STS-Request': '1' };

test.describe.configure({ mode: 'serial' });

// Test cases and workflows are saved to (and opened from) files on the user's computer; the native dialogs are replaced by in-memory files.
test.beforeEach(async ({ page }) => installFilePickers(page));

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

async function axe(page: Page, label: string) {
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
  const restCase = (id: string, name: string, extra: Partial<TestCase>): TestCase => ({
    id, name, description: '', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'account (GET)'), enabled: true, status: 'ready',
    method: 'GET', path: '/api/accounts/{accountId}', headers: { Authorization: 'Bearer ${token}' }, body: '', extract: [], dependsOn: [], tags: [],
    assertions: [{ id: '1', type: 'statusCode', expected: '200' }, { id: '2', type: 'jsonPathEquals', path: 'status', expected: 'ACTIVE' }], ...extra,
  });
  const restFile: TestCaseFile = {
    schemaVersion: 1, name: 'rest', serviceId: ids.rest.id, serviceName: ids.rest.name,
    cases: [
      restCase('r1', 'Get account', {}),
      restCase('r2', 'Invalid transfer', { operationId: ids.op(ids.rest, 'transfer (POST)'), method: 'POST', path: '/api/transfers', headers: {}, body: '{"from":"1001","to":"2002","amount":0}', assertions: [{ id: '1', type: 'statusCode', expected: '201' }] }),
    ],
  };
  disk['REST flow'] = restFile;
  await page.getByRole('link', { name: /Test cases/ }).click();
  await openCases(page, 'REST flow');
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
  await openCases(page, 'REST flow');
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
  await openCases(page, 'REST flow');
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
  await v.getByLabel('Response of test case').selectOption({ label: 'A Login' });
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
  await expect(page).toHaveURL(/#\/runworkflow$/);
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const preview = page.getByRole('region', { name: 'Workflow preview' });
  await expect(preview.getByRole('row')).toHaveCount(3);
  await expect(preview).toContainText('sets session, bearer');
  await axe(page, 'run workflow page');
  await page.getByRole('button', { name: /Run workflow \(2 case/ }).click();
  await passVariables(page);
  await confirmDialog(page, 'Start workflow');
  await expect(page.locator('.progress-wrap label')).toContainText('Workflow completed', { timeout: 30_000 });
  await expect(preview.getByRole('row').nth(1)).toContainText('Passed');
  await expect(preview.getByRole('row').nth(2)).toContainText('Passed');
  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  const run = (await (await request.get(`/api/runs/${runs[0].id}`)).json()) as Run;
  expect(run.workflowName).toBe('Login then account');
  expect(run.serviceNames).toHaveLength(2);
  expect(run.results[1].request?.headers.Authorization).toBe('****');

  // After a reload nothing is kept in the studio; the workflow is opened again from its file.
  await page.reload();
  await go(page, 'runworkflow');
  await expect(page.locator('main')).toContainText('No workflow is open');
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

test('workflows: each case can use random data, data entered at run time, or be skipped; changes can be discarded @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Options', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [
      { ...base, id: 'rand', name: 'Random account', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>ACCT000123456</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
      { ...base, id: 'ask', name: 'Ask for account', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>9999</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] },
      { ...base, id: 'skip', name: 'Skipped close', operationId: ids.op(ids.soap, 'CloseAccount'), body: soapEnv('CloseAccount', '<acc:AccountId>1001</acc:AccountId>'), assertions: [{ id: '1', type: 'soapFaultAbsent' }] },
    ],
  };
  await newWorkflow(page, 'Options flow', [[SOAP_SERVICE, 'Options', file]]);
  const step = page.getByRole('listitem', { name: 'Step 1' });
  await step.getByLabel('Step 1: request data for Random account').selectOption('random');
  await step.getByLabel('Step 1: request data for Ask for account').selectOption('prompt');
  await step.getByLabel('Step 1: skip Skipped close').check();
  await expect(step.getByLabel('Step 1: request data for Skipped close')).toBeVisible();
  await axe(page, 'workflow case options');
  await saveNextAs(page, 'Options flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const saved = (await savedFile<Workflow>(page, 'Options flow.json'))!;
  expect(saved.steps[0].options).toEqual({ rand: { data: 'random', skip: false }, ask: { data: 'prompt', skip: false }, skip: { data: 'asIs', skip: true } });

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
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const preview = page.getByRole('region', { name: 'Workflow preview' });
  await expect(preview.getByRole('row').nth(1)).toContainText('Random data');
  await expect(preview.getByRole('row').nth(2)).toContainText('Enter at run time');
  await expect(preview.getByRole('row').nth(3)).toContainText('Will be skipped — Skip set in the workflow');
  await page.getByRole('button', { name: /Run workflow \(3 case/ }).click();
  await passVariables(page);
  await expect(page.getByRole('dialog')).toContainText('pause 1 time(s)');
  // The run asks for data right away, so the next dialog may open as soon as this one closes.
  await page.getByRole('dialog').getByRole('button', { name: 'Start workflow', exact: true }).click();

  // The run waits until the data of the "Enter at run time" case is given.
  const ask = page.getByRole('dialog', { name: 'Enter data for this test case' });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await expect(ask).toContainText('Ask for account');
  await expect(page.locator('.progress-wrap label')).toContainText('Waiting for your data');
  await expect(ask.getByLabel('Value for GetBalance/AccountId')).toHaveValue('9999');
  await axe(page, 'run-time data dialog');
  await ask.getByLabel('Value for GetBalance/AccountId').fill('1001');
  await ask.getByRole('button', { name: 'Send request' }).click();
  await expect(page.locator('.progress-wrap label')).toContainText('Workflow completed', { timeout: 30_000 });
  await expect(preview.getByRole('row').nth(1)).toContainText('Passed');
  await expect(preview.getByRole('row').nth(2)).toContainText('Passed');
  await expect(preview.getByRole('row').nth(3)).toContainText('Skipped');

  const runs = (await (await request.get('/api/runs')).json()) as RunListItem[];
  const run = (await (await request.get(`/api/runs/${runs[0].id}`)).json()) as Run;
  const randomId = run.results[0].request?.body.match(/<acc:AccountId>([^<]*)</)?.[1];
  expect(randomId).toMatch(/^[A-Z]{4}\d{9}$/);
  expect(randomId).not.toBe('ACCT000123456');
  expect(run.results[1].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  expect(run.results[2]).toMatchObject({ outcome: 'skipped', reason: 'Skipped in the workflow.' });

  // Skipping the prompt skips the case; an unsaved workflow can run without saving.
  await page.getByRole('button', { name: 'Edit workflow' }).click();
  await step.getByLabel('Step 1: skip Skipped close').uncheck();
  await step.getByLabel('Step 1: include Skipped close').uncheck();
  await page.getByRole('button', { name: '▶ Run without saving' }).click();
  await expect(page.locator('main')).toContainText('unsaved changes will be used');
  await page.getByRole('button', { name: /Run workflow \(2 case/ }).click();
  await passVariables(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Start workflow', exact: true }).click();
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await ask.getByRole('button', { name: 'Skip this case' }).click();
  await expect(page.locator('.progress-wrap label')).toContainText('Workflow completed', { timeout: 30_000 });
  await expect(preview.getByRole('row').nth(2)).toContainText('Skipped');
  const latest = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(latest.unsavedSnapshot).toBe(true);
  expect(latest.results[1].reason).toContain('no data was entered');
});

test('workflows: test data from a downloaded template is mapped onto the workflow; data that does not match is rejected @sanity', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Data', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'bal', name: 'Balance', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>9999</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  };
  await newWorkflow(page, 'Data flow', [[SOAP_SERVICE, 'Data', file]]);
  const panel = page.getByRole('region', { name: 'Test data' });
  await expect(panel).toContainText('No test data');
  await saveNextAs(page, 'Data flow test data.json');
  await panel.getByRole('button', { name: '⬇ Download template' }).click();
  await expect(page.getByRole('status').first()).toContainText('Test-data template saved');
  const template = (await savedFile<TestDataFile>(page, 'Data flow test data.json'))!;
  expect(template).toMatchObject({ kind: 'sts-test-data', target: { type: 'workflow', name: 'Data flow' } });
  expect(template.cases).toEqual([{ step: 1, caseId: 'bal', case: 'Balance', fields: { 'GetBalance/AccountId': '9999' } }]);

  // Data made for another workflow, or naming cases and fields the workflow does not have, is rejected.
  await queueOpen(page, 'other.json', { ...template, target: { type: 'workflow', name: 'Other flow' } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('made for the workflow “Other flow”, but the open workflow is “Data flow”');
  await queueOpen(page, 'wrong.json', { ...template, variables: { nope: '1' }, cases: [{ step: 1, caseId: 'bal', case: 'Balance', fields: { 'GetBalance/Nope': 'x' } }, { step: 2, caseId: 'zzz', case: 'Ghost', fields: {} }] });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  const errors = panel.getByRole('alert');
  await expect(errors).toContainText('field “GetBalance/Nope” does not exist in its request');
  await expect(errors).toContainText('step 2 has no test case with id “zzz”');
  await expect(errors).toContainText('Variable “nope” is not used');
  await expect(panel).toContainText('No test data');
  await axe(page, 'test data errors');

  await queueOpen(page, 'Data flow test data.json', { ...template, cases: [{ ...template.cases[0], fields: { 'GetBalance/AccountId': '1001' } }] });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('✓ Mapped');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await saveNextAs(page, 'Data flow.json');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.locator('.file-status')).toContainText('Saved');
  const savedWf = (await savedFile<Workflow>(page, 'Data flow.json'))!;
  expect(savedWf.testData?.cases[0].fields).toEqual({ 'GetBalance/AccountId': '1001' });

  // Removing the case the data refers to makes the attached data stale.
  await page.getByRole('listitem', { name: 'Step 1' }).getByLabel('Step 1: include Balance').uncheck();
  await expect(panel).toContainText('does not match any more');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await confirmDialog(page, 'Discard changes');
  await expect(panel).toContainText('✓ Mapped');

  await page.getByRole('button', { name: '▶ Run…' }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const preview = page.getByRole('region', { name: 'Workflow preview' });
  await expect(preview).toContainText('1 test-data value(s)');
  await page.getByRole('button', { name: /Run workflow \(1 case/ }).click();
  await passVariables(page);
  await confirmDialog(page, 'Start workflow');
  await expect(page.locator('.progress-wrap label')).toContainText('Workflow completed', { timeout: 30_000 });
  await expect(preview.getByRole('row').nth(1)).toContainText('Passed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.testDataName).toBe('Data flow test data.json');
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
  // The server rejects test data that does not match, too.
  const bad = await request.post('/api/workflows/run', { headers: MUTATE, data: { workflow: savedWf, testData: { ...template, target: { type: 'workflow', name: 'Other' } } } });
  expect(bad.status()).toBe(400);
  expect(((await bad.json()) as { error: string }).error).toContain('does not match the workflow');
});

test('run tests: test data from a template replaces request values; data for other test cases is rejected', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const base = { serviceId: ids.soap.id, description: '', headers: {}, extract: [], tags: [], enabled: true, status: 'ready' as const, dependsOn: [] as string[] };
  const file: TestCaseFile = {
    schemaVersion: 1, name: 'Td cases', serviceId: ids.soap.id, serviceName: ids.soap.name,
    cases: [{ ...base, id: 'bal', name: 'Balance from data', operationId: ids.op(ids.soap, 'GetBalance'), body: soapEnv('GetBalance', '<acc:AccountId>9999</acc:AccountId>'), assertions: [{ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }] }],
  };
  await go(page, 'testcases');
  await openCases(page, 'Td cases', file);
  await page.getByRole('link', { name: /Run tests/ }).click();
  await page.getByLabel('Environment').selectOption({ label: 'QA' });
  const panel = page.getByRole('region', { name: 'Test data' });
  await saveNextAs(page, 'Td cases test data.json');
  await panel.getByRole('button', { name: '⬇ Download template' }).click();
  await expect(page.getByRole('status').first()).toContainText('Test-data template saved');
  const template = (await savedFile<TestDataFile>(page, 'Td cases test data.json'))!;
  expect(template.target).toEqual({ type: 'testcases', name: 'Td cases' });

  await queueOpen(page, 'wf.json', { ...template, target: { type: 'workflow', name: 'Data flow' } });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('made for the workflow “Data flow”, not for the test-case file “Td cases”');
  await queueOpen(page, 'other-cases.json', { ...template, cases: [{ caseId: 'nope', case: 'Unknown', fields: {} }] });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('there is no test case with id “nope”');
  await queueOpen(page, 'not-json.json', 'this is not json');
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel.getByRole('alert')).toContainText('not a valid JSON file');

  await queueOpen(page, 'Td cases test data.json', { ...template, cases: [{ ...template.cases[0], fields: { 'GetBalance/AccountId': '1001' } }] });
  await panel.getByRole('button', { name: '⬆ Upload test data…' }).click();
  await expect(panel).toContainText('✓ Mapped');
  await startRunAndWait(page);
  await expect(liveOutcome(page, 'Balance from data')).toContainText('Passed');
  const run = (await (await request.get(`/api/runs/${((await (await request.get('/api/runs')).json()) as RunListItem[])[0].id}`)).json()) as Run;
  expect(run.testDataName).toBe('Td cases test data.json');
  expect(run.results[0].request?.body).toContain('<acc:AccountId>1001</acc:AccountId>');
});
test('users: sign-in, an admin-created user replaces the temporary password and sees only their own data @sanity', async ({ page, browser, baseURL }) => {
  await go(page, 'admin');
  const form = page.getByRole('region', { name: 'Add a user' });
  await form.getByLabel('User name').fill('tester');
  await form.getByLabel('Temporary password').fill('tester-temp-1');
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
    await p2.getByLabel('Password').fill('tester-temp-1');
    await p2.getByRole('button', { name: 'Sign in' }).click();
    await expect(p2.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await p2.getByLabel('Temporary password').fill('tester-temp-1');
    await p2.getByLabel('New password', { exact: true }).fill('tester-own-1');
    await p2.getByLabel('Repeat new password').fill('tester-own-1');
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
  await page.getByRole('button', { name: 'Back to my data' }).click();
  await expect(page.getByText('Acting as tester')).toHaveCount(0);
  await expect(page.locator('.project-item').first()).toBeVisible();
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
