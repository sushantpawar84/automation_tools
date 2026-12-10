/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project, Run, RunListItem, TestCase, TestCaseFile } from '../../shared/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, '..', 'fixtures', 'sample-soapui-project.xml');
const SECRET = 's3cr3t-value';
const SOAP_SERVICE = 'AccountBinding — Sample Bank (SOAP)';
const REST_SERVICE = 'Accounts REST — Sample Bank (REST)';
const MUTATE = { 'X-STS-Request': '1' };

test.describe.configure({ mode: 'serial' });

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

async function saveAs(page: Page, name: string) {
  await page.getByRole('button', { name: /^Save (selected )?as…/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Studio library' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('File name').fill(name);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.file-status')).toContainText(name);
  await expect(page.locator('.file-status')).toContainText('Saved');
}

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

test('security: CSP headers are sent and cross-site API writes are rejected', async ({ request }) => {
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

test('AC-01: imports a SoapUI project after a preview and detects duplicates', async ({ page }) => {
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

test('environments: creates an environment with a server-side secret variable', async ({ page }) => {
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

test('AC-04: creates a case on the fly, saves, reopens, saves as a copy and resolves conflicts', async ({ page, request }) => {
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

  await page.getByRole('button', { name: 'Save', exact: true }).click(); // no file yet → Save as dialog
  await page.getByRole('dialog').getByRole('button', { name: 'Studio library' }).click();
  await page.getByRole('dialog').getByLabel('File name').fill('Regression SOAP');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.file-status')).toContainText('Regression SOAP');
  await expect(page.getByRole('button', { name: /Unsaved test-case changes/ })).toBeHidden();

  // Reload loses the in-memory state; reopening the file restores it exactly.
  await page.reload();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByLabel('Test-case file').selectOption('Regression SOAP');
  await expect(page.locator('.case-name')).toHaveCount(1);
  await expect(page.locator('.case-name').first()).toContainText('Balance of known account');
  await expect(page.locator('.case-name').first()).toContainText('Ready');

  // Add a second case on the fly and Save As a copy; the original stays unchanged.
  await page.getByRole('button', { name: '+ New test case' }).click();
  // A new case opens straight in the popup; Escape closes it.
  await expect(page.getByRole('dialog', { name: 'Edit test case' })).toContainText('Case 2 of 2');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit test case' })).toBeHidden();
  await saveAs(page, 'Regression SOAP copy');
  const original = (await (await request.get('/api/testcases/Regression%20SOAP')).json()) as { file: TestCaseFile };
  const copy = (await (await request.get('/api/testcases/Regression%20SOAP%20copy')).json()) as { file: TestCaseFile };
  expect(original.file.cases).toHaveLength(1);
  expect(copy.file.cases).toHaveLength(2);

  // Someone else changes the copy; saving must ask instead of silently overwriting.
  const external = { ...copy.file, cases: copy.file.cases.slice(0, 1) };
  expect((await request.put('/api/testcases/Regression%20SOAP%20copy', { headers: MUTATE, data: { file: external, overwrite: true } })).ok()).toBeTruthy();
  await page.locator('.case-name').nth(1).click();
  const popup = page.getByRole('dialog', { name: 'Edit test case' });
  await popup.getByRole('button', { name: 'Previous case' }).click();
  await expect(popup).toContainText('Case 1 of 2');
  await popup.getByRole('button', { name: 'Next case' }).click();
  await expect(popup).toContainText('Case 2 of 2');
  await expect(popup.getByRole('button', { name: 'Next case' })).toBeDisabled();
  await page.getByRole('group', { name: /^Edit test case/ }).getByLabel('Name', { exact: true }).fill('Edited after external change');
  await popup.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('was modified after you opened it');
  await confirmDialog(page, 'Overwrite with mine');
  await expect(page.locator('.file-status')).toContainText('Saved');
  const after = (await (await request.get('/api/testcases/Regression%20SOAP%20copy')).json()) as { file: TestCaseFile };
  expect(after.file.cases.map((c) => c.name)).toContain('Edited after external change');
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

test('AC-03/05/06: imports a test-case file for one service and runs it in order with dependencies', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const file: TestCaseFile = { schemaVersion: 1, name: 'flow', serviceId: ids.soap.id, serviceName: ids.soap.name, cases: soapCases(ids) };
  const restFilesBefore = (await (await request.get(`/api/testcases?serviceId=${ids.rest.id}`)).json()) as unknown[];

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
  // Importing into one service leaves other services untouched.
  expect((await (await request.get(`/api/testcases?serviceId=${ids.rest.id}`)).json()) as unknown[]).toHaveLength(restFilesBefore.length);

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
  expect((await request.post('/api/testcases', { headers: MUTATE, data: { name: 'Slow flow', file: slowFile } })).ok()).toBeTruthy();
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByLabel('Test-case file').selectOption('Slow flow');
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
  expect((await request.post('/api/testcases', { headers: MUTATE, data: { name: 'REST flow', file: restFile } })).ok()).toBeTruthy();
  await page.getByRole('link', { name: /Test cases/ }).click();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
  await page.getByLabel('Test-case file').selectOption('REST flow');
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

  // Switching services with unsaved test cases must ask before discarding them.
  await page.getByRole('link', { name: /Generate from code/ }).click();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
  await page.getByLabel('account (GET)').check();
  await page.getByRole('button', { name: 'Analyse code and suggest tests' }).click();
  await page.getByRole('button', { name: /Add \d+ selected as drafts/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Discard unsaved changes?');
  await confirmDialog(page, 'Keep editing');
  await expect(page).toHaveURL(/#\/generate$/);
});

test('bulk "Mark selected ready" applies only to high/medium-confidence generated cases without problems', async ({ page }) => {
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByLabel('Test-case file').selectOption('Generated GetBalance');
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
});

test('starting a run asks for run-time variable values, which can be skipped', async ({ page, request }) => {
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: REST_SERVICE });
  await page.getByLabel('Test-case file').selectOption('REST flow');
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

test('a saved file and its order survive re-reading from the database unchanged', async ({ request }) => {
  const { file } = (await (await request.get('/api/testcases/SOAP%20flow')).json()) as { file: TestCaseFile };
  expect(file.cases.map((c) => c.name)).toEqual(['A Login', 'B Balance known', 'C Balance unknown', 'D Close account faults', 'E Disabled case', 'F Draft case', 'G Depends on disabled', 'H Unknown operation']);
  expect(file.cases.find((c) => c.id === 'disabled')?.enabled).toBe(false);
  const dataDir = path.join(here, '..', '..', '.e2e-data');
  for (const f of ['sts.db', 'sts.db-wal']) {
    if (existsSync(path.join(dataDir, f))) expect(readFileSync(path.join(dataDir, f)).includes(SECRET)).toBe(false);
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

test('test cases: Save as, Export and Delete apply to the ticked cases', async ({ page, request }) => {
  await go(page, 'testcases');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: SOAP_SERVICE });
  await page.getByLabel('Test-case file').selectOption('SOAP flow');
  await expect(page.locator('.case-name')).toHaveCount(8);
  await page.getByLabel('Select A Login').check();
  await page.getByLabel('Select B Balance known').check();
  await page.getByLabel('Select C Balance unknown').check();
  await page.getByLabel('Select C Balance unknown').uncheck();

  await page.getByRole('button', { name: 'Save selected as… (2)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Studio library' }).click();
  await page.getByRole('dialog').getByLabel('File name').fill('SOAP subset');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').first()).toContainText('Saved 2 selected test case(s)');
  await expect(page.locator('.file-status')).toContainText('SOAP flow'); // the open file does not change
  const subset = (await (await request.get('/api/testcases/SOAP%20subset')).json()) as { file: TestCaseFile };
  expect(subset.file.cases.map((c) => c.name)).toEqual(['A Login', 'B Balance known']);
  expect(subset.file.cases[1].dependsOn).toEqual(['login']);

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
  // Discard: reopen the saved file.
  await page.getByLabel('Test-case file').selectOption('SOAP subset');
  await confirmDialog(page, 'Discard and open');
  await expect(page.locator('.case-name')).toHaveCount(2);
});

test('workflows: chains a SOAP login and a REST call, passing the session token between services', async ({ page, request }) => {
  const ids = await sampleProject(request);
  const restCase: TestCase = {
    id: 'acct', name: 'Get account with mapped token', description: '', serviceId: ids.rest.id, operationId: ids.op(ids.rest, 'account (GET)'), enabled: true, status: 'ready',
    method: 'GET', path: '/api/accounts/{accountId}', headers: { Authorization: 'Bearer ${bearer}' }, body: '',
    assertions: [{ id: '1', type: 'jsonPathEquals', path: 'id', expected: '1001' }], extract: [], dependsOn: [], tags: [],
  };
  const created = await request.post('/api/testcases', { headers: MUTATE, data: { name: 'WF account', overwrite: true, file: { schemaVersion: 1, name: 'WF account', serviceId: ids.rest.id, serviceName: ids.rest.name, cases: [restCase] } } });
  expect(created.ok()).toBeTruthy();

  await go(page, 'workflows');
  await page.getByRole('button', { name: '+ New workflow' }).click();
  await page.getByLabel('Workflow name').fill('Login then account');
  await page.getByRole('button', { name: '+ Add step' }).click();
  const step1 = page.getByRole('listitem', { name: 'Step 1' });
  await step1.getByLabel('Service').selectOption({ label: SOAP_SERVICE });
  await step1.getByLabel('Test-case file').selectOption('SOAP flow');
  await step1.getByRole('button', { name: 'Select none' }).click();
  await step1.getByLabel('Step 1: include A Login').check();
  await page.getByRole('button', { name: '+ Add step' }).click();
  const step2 = page.getByRole('listitem', { name: 'Step 2' });
  await step2.getByLabel('Service').selectOption({ label: REST_SERVICE });
  await step2.getByLabel('Test-case file').selectOption('WF account');
  await expect(step2.getByLabel('Step 2: include Get account with mapped token')).toBeChecked();

  await page.getByRole('button', { name: '+ Add variable' }).click();
  const v = page.getByRole('group', { name: 'Variable 1' });
  await v.getByLabel('Name').fill('bearer');
  await v.getByLabel('From step').selectOption({ index: 1 });
  await v.getByLabel('Response of test case').selectOption({ label: 'A Login' });
  await v.getByLabel('Read from').selectOption('xmlElement');
  await v.getByLabel('XML element').fill('SessionToken');
  await axe(page, 'workflow editor');
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.getByRole('status').first()).toContainText('Workflow “Login then account” saved with 2 step(s)');

  await page.getByRole('button', { name: '▶ Run…' }).click();
  await expect(page).toHaveURL(/#\/runworkflow\//);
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
});

test('users: sign-in, an admin-created user replaces the temporary password and sees only their own data', async ({ page, browser, baseURL }) => {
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
