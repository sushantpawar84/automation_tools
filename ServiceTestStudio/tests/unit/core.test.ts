/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarize } from '../../shared/summary.ts';
import { applyFields, listFields, randomizeBody } from '../../shared/requestFields.ts';
import { testDataTemplate, validateTestData, workflowTarget } from '../../shared/testData.ts';
import type { CaseResult, TestCase, Workflow } from '../../shared/types.ts';
import { validateCase } from '../../shared/validation.ts';
import { checkUrl, PolicyError } from '../../server/lib/http.ts';
import { serviceFromRestUrl, splitRestUrl } from '../../server/lib/rest.ts';
import { evaluate, fillPathParams, findCycles, jsonPath, maskText } from '../../server/lib/runner.ts';
import { parseSoapUiProject } from '../../server/lib/soapui.ts';
import { parseXml, XmlSafetyError } from '../../server/lib/xml.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(path.join(here, '..', 'fixtures', 'sample-soapui-project.xml'), 'utf8');
const MB = 15 * 1024 * 1024;

const tc = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'a', name: 'n', description: '', serviceId: 's', operationId: 'o', enabled: true, status: 'ready',
  headers: {}, body: '', assertions: [{ id: '1', type: 'statusCode', expected: '200' }], extract: [], dependsOn: [], tags: [], ...over,
});

describe('Request fields, random data and test data', () => {
  const soap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><x:Rq xmlns:x="urn:x"><x:Id>AB-1234</x:Id><x:Item>a</x:Item><x:Item>b&amp;c</x:Item><x:Token>${token}</x:Token><x:On>true</x:On></x:Rq></s:Body></s:Envelope>';

  it('lists and sets XML and JSON leaf fields by path, numbering repeated elements', () => {
    assert.deepEqual(listFields(soap).map((f) => [f.path, f.value]), [['Rq/Id', 'AB-1234'], ['Rq/Item[1]', 'a'], ['Rq/Item[2]', 'b&c'], ['Rq/Token', '${token}'], ['Rq/On', 'true']]);
    const set = applyFields(soap, { 'Rq/Item[2]': 'x<y', 'Rq/Missing': '1' });
    assert.match(set.body, /<x:Item>a<\/x:Item><x:Item>x&lt;y<\/x:Item>/);
    assert.deepEqual(set.unknown, ['Rq/Missing']);
    const json = applyFields('{"a":{"n":5,"list":[{"id":"x"}]}}', { 'a.n': '7', 'a.list[0].id': 'y' });
    assert.deepEqual(JSON.parse(json.body), { a: { n: 7, list: [{ id: 'y' }] } });
  });

  it('random data keeps the shape of each value, and keeps variables and flags', () => {
    const fields = Object.fromEntries(listFields(randomizeBody(soap)).map((f) => [f.path, f.value]));
    assert.match(fields['Rq/Id'], /^[A-Z]{2}-\d{4}$/);
    assert.equal(fields['Rq/Token'], '${token}');
    assert.equal(fields['Rq/On'], 'true');
  });

  it('maps test data onto a workflow by step and case, and lists every mismatch', () => {
    const w: Workflow = {
      id: 'w', name: 'Flow', description: '', variables: [],
      steps: [{ id: 's1', serviceId: 's', testCaseFile: 'f', cases: [tc({ id: 'c1', name: 'One', body: soap }), tc({ id: 'c2', name: 'Two' })], caseIds: ['c1'], options: {} }],
    };
    const target = workflowTarget(w);
    const template = testDataTemplate(target);
    assert.deepEqual(template.variables, { token: '' });
    assert.deepEqual(template.cases.map((c) => [c.step, c.caseId, Object.keys(c.fields).length]), [[1, 'c1', 5]]);
    const ok = validateTestData({ ...template, variables: { token: 't' }, cases: [{ step: 1, caseId: 'c1', case: 'One', fields: { 'Rq/Id': 42 } }] }, target, 'd.json');
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.data?.cases[0].fields, { 'Rq/Id': '42' });
    const bad = validateTestData({ ...template, target: { type: 'workflow', name: 'Other' }, variables: { nope: 'x' }, cases: [{ step: 1, caseId: 'c2', case: 'Two', fields: {} }, { step: 1, caseId: 'c1', fields: { 'Rq/X': '1' } }] }, target);
    assert.equal(bad.data, undefined);
    assert.equal(bad.errors.length, 4);
    assert.match(bad.errors.join('\n'), /made for the workflow “Other”/);
    assert.match(bad.errors.join('\n'), /no test case with id “c2”/);
    assert.match(bad.errors.join('\n'), /field “Rq\/X” does not exist/);
    assert.match(bad.errors.join('\n'), /Variable “nope” is not used/);
    assert.match(validateTestData({ kind: 'other' }, target).errors[0], /not a Service Test Studio test-data file/);
  });
});

describe('SoapUI import', () => {
  it('imports SOAP and REST interfaces, request examples and test steps from the fixture', () => {
    const { project, unsupported } = parseSoapUiProject(fixture, 'sample.xml', MB);
    const [soap, rest] = project.services;
    assert.equal(soap.protocol, 'SOAP');
    assert.deepEqual(soap.operations.map((o) => o.name), ['GetBalance', 'Login', 'CloseAccount', 'Slow']);
    assert.equal(soap.operations[0].requests.length, 2);
    assert.match(soap.operations[0].requests[0].body, /<acc:AccountId>1001</);
    assert.equal(soap.operations[0].soapAction, 'urn:GetBalance');
    assert.equal(rest.protocol, 'REST');
    assert.deepEqual(rest.operations.map((o) => `${o.method} ${o.path}`), ['GET /api/accounts/{accountId}', 'DELETE /api/accounts/{accountId}', 'POST /api/transfers']);
    const steps = project.importedTestCases[0].steps;
    assert.deepEqual(steps.map((s) => s.supported), [true, false, true]);
    assert.equal(steps[2].operationId, rest.operations[0].id);
    assert.equal(unsupported.length, 1);
  });

  it('rejects documents with a DTD (XXE protection) and non-SoapUI files', () => {
    assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>', MB), XmlSafetyError);
    assert.throws(() => parseSoapUiProject('<other/>', 'x.xml', MB), /Not a SoapUI project/);
  });

  it('accepts DOCTYPE text inside CDATA (cached WSDL content)', () => {
    const xml = '<con:soapui-project xmlns:con="http://eviware.com/soapui/config" name="P"><con:x><![CDATA[<!DOCTYPE html>]]></con:x></con:soapui-project>';
    assert.equal(parseSoapUiProject(xml, 'p.xml', MB).project.name, 'P');
  });
});

describe('Outbound URL policy', () => {
  const allowed = ['127.0.0.1:4010', 'qa.example.com'];
  it('allows listed hosts and rejects everything else', () => {
    assert.equal(checkUrl('http://127.0.0.1:4010/x', allowed).host, '127.0.0.1:4010');
    assert.ok(checkUrl('https://qa.example.com/ws', allowed));
    assert.throws(() => checkUrl('http://127.0.0.1:4011/x', allowed), PolicyError);
    assert.throws(() => checkUrl('http://169.254.169.254/latest', allowed), PolicyError);
    assert.throws(() => checkUrl('file:///c:/windows/win.ini', allowed), PolicyError);
    assert.throws(() => checkUrl('http://user:pw@qa.example.com/', allowed), PolicyError);
  });

  it('supports "*" for every host and "*.domain" for a domain and its sub-domains', () => {
    assert.ok(checkUrl('https://qa.example.com/ws?wsdl', ['*']));
    assert.ok(checkUrl('http://10.20.30.40:8080/x', ['*']));
    assert.throws(() => checkUrl('file:///c:/windows/win.ini', ['*']), PolicyError);
    assert.ok(checkUrl('https://qa.example.com/', ['*.example.com']));
    assert.ok(checkUrl('https://example.com/', ['*.example.com']));
    assert.throws(() => checkUrl('https://evilexample.com/', ['*.example.com']), PolicyError);
  });
});

describe('Runner helpers', () => {
  it('fills {name} path parameters but leaves ${name} variables intact', () => {
    const vars = new Map([['accountId', 'a/1']]);
    const missing = new Set<string>();
    assert.equal(fillPathParams('/accounts/{accountId}', vars, missing), '/accounts/a%2F1');
    assert.equal(fillPathParams('/accounts/${accountId}/x/{other}', vars, missing), '/accounts/${accountId}/x/{other}');
    assert.deepEqual([...missing], ['other']);
  });
  it('masks secrets and sensitive fields', () => {
    const out = maskText('<a:Password>hunter2</a:Password> {"token":"abc"} key=TOPSECRET', ['TOPSECRET']);
    assert.ok(!out.includes('hunter2') && !out.includes('abc') && !out.includes('TOPSECRET'));
  });

  it('evaluates assertions', () => {
    const soapFault = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>x</faultcode></s:Fault></s:Body></s:Envelope>';
    assert.equal(evaluate({ id: '1', type: 'soapFaultPresent' }, { status: 500, body: soapFault, durationMs: 1 }).passed, true);
    assert.equal(evaluate({ id: '1', type: 'soapFaultAbsent' }, { status: 500, body: soapFault, durationMs: 1 }).passed, false);
    assert.equal(evaluate({ id: '1', type: 'jsonPathEquals', path: 'a.b[1]', expected: 'y' }, { status: 200, body: '{"a":{"b":["x","y"]}}', durationMs: 1 }).passed, true);
    assert.equal(evaluate({ id: '1', type: 'xmlElementEquals', path: 'Balance', expected: '250.00' }, { status: 200, body: '<r><x:Balance xmlns:x="u">250.00</x:Balance></r>', durationMs: 1 }).passed, true);
    assert.equal(evaluate({ id: '1', type: 'maxResponseTimeMs', expected: '10' }, { status: 200, body: '', durationMs: 11 }).passed, false);
    assert.equal(jsonPath({ a: [{ b: 1 }] }, '$.a[0].b'), 1);
  });

  it('detects dependency cycles', () => {
    const cycles = findCycles([tc({ id: 'a', dependsOn: ['b'] }), tc({ id: 'b', dependsOn: ['a'] }), tc({ id: 'c', dependsOn: ['a'] })]);
    assert.deepEqual([...cycles].sort(), ['a', 'b']);
  });

  it('never allows a case without assertions or in draft to run', () => {
    assert.deepEqual(validateCase(tc()), []);
    assert.ok(validateCase(tc({ assertions: [] })).length > 0);
    assert.ok(validateCase(tc({ status: 'draft' })).length > 0);
    assert.ok(validateCase(tc({ assertions: [{ id: '1', type: 'statusCode', expected: '' }] })).length > 0);
  });
});

describe('Run summary', () => {
  const r = (outcome: CaseResult['outcome'], executed: boolean): CaseResult => ({
    caseId: outcome, name: outcome, serviceId: 's', serviceName: 's', operationName: 'o', order: 1, outcome, assertions: [],
    request: executed ? { method: 'GET', url: 'u', headers: {}, body: '' } : undefined,
  });
  it('counts each case once and computes pass rate over executed cases', () => {
    const s = summarize([r('passed', true), r('failed', true), r('error', true), r('skipped', false), r('blocked', false), r('notRun', false)], 5);
    assert.equal(s.selected, 6);
    assert.equal(s.executed, 3);
    assert.equal(s.passRate, 1 / 3);
    assert.equal(s.passed + s.failed + s.error + s.skipped + s.blocked + s.cancelled + s.notRun, 6);
  });
  it('reports N/A (null) when nothing executed', () => {
    assert.equal(summarize([r('skipped', false)], 0).passRate, null);
  });
});

describe('REST service from a URL', () => {
  it('splits the endpoint from the resource path and keeps {placeholders} unencoded', () => {
    assert.deepEqual(splitRestUrl('https://api.example.com:8443/v1/accounts/{accountId}?expand=1'), { endpoint: 'https://api.example.com:8443', path: '/v1/accounts/{accountId}?expand=1' });
    assert.deepEqual(splitRestUrl('http://host'), { endpoint: 'http://host', path: '/' });
    assert.throws(() => splitRestUrl('ftp://host/x'), /full http/);
    assert.throws(() => splitRestUrl('https://user:pw@host/x'), /Credentials/);
  });

  it('creates one operation per method with a body template only where a body is sent', () => {
    const p = serviceFromRestUrl({ url: 'https://h/api/accounts/{id}', methods: ['get', 'POST', 'GET', 'BOGUS'] });
    const [svc] = p.services;
    assert.equal(p.source, 'rest');
    assert.equal(svc.protocol, 'REST');
    assert.deepEqual(svc.endpoints, ['https://h']);
    assert.deepEqual(svc.operations.map((o) => [o.method, o.path, o.requests[0].body]), [['GET', '/api/accounts/{id}', ''], ['POST', '/api/accounts/{id}', '{\n}']]);
    assert.throws(() => serviceFromRestUrl({ url: 'https://h/x', methods: [] }), /at least one HTTP method/);
  });
});
