/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarize } from '../../shared/summary.ts';
import { applyFields, listFields, randomizeBody } from '../../shared/requestFields.ts';
import { formatId, highestId, numberTestCases, numberWorkflowSteps } from '../../shared/ids.ts';
import { randomVariableValue } from '../../shared/randomData.ts';
import { caseVariables, readTestData, readWorkflowsTestData, testCasesTarget, testDataTemplate, validateTestData, withVariableValues, workflowTarget } from '../../shared/testData.ts';
import { promptVariables, runVariables } from '../../shared/variables.ts';
import type { CaseResult, TestCase, Workflow } from '../../shared/types.ts';
import { validateCase } from '../../shared/validation.ts';
import { blockedAddress, checkUrl, PolicyError, safeFetch } from '../../server/lib/http.ts';
import { serviceFromRestUrl, splitRestUrl } from '../../server/lib/rest.ts';
import { envVariableAllowed, evaluate, fillPathParams, findCycles, jsonPath, maskText } from '../../server/lib/runner.ts';
import { parseSoapUiProject } from '../../server/lib/soapui.ts';
import { parseXml, XmlSafetyError } from '../../server/lib/xml.ts';
import { validateWorkflow } from '../../server/lib/workflow.ts';
import { syncWorkflowLibrary } from '../../client/src/workflowLibrary.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(path.join(here, '..', 'fixtures', 'sample-soapui-project.xml'), 'utf8');
const MB = 15 * 1024 * 1024;

const tc = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'a', name: 'n', description: '', serviceId: 's', operationId: 'o', enabled: true, status: 'ready',
  headers: {}, body: '', assertions: [{ id: '1', type: 'statusCode', expected: '200' }], extract: [], dependsOn: [], tags: [], ...over,
});

describe('Step-specific workflow mappings', () => {
  const repeated = (): Workflow => ({
    id: 'WF001', name: 'Repeated cases', description: '',
    steps: ['s1', 's2', 's3', 's4'].map((id) => ({
      id, serviceId: 's', testCaseFile: 'Repeated', cases: [tc({ testCaseId: 'TC001', body: '{"homeId":"${homeId}","username":"${username}"}' })], caseIds: ['a'], options: {},
    })),
    variables: [
      { id: 'v1', name: 'homeId', stepId: 's1', caseId: 'a', toStepId: 's2', toCaseId: 'a', from: 'request', source: 'variable', path: 'homeId' },
      { id: 'v2', name: 'homeId', stepId: 's3', caseId: 'a', toStepId: 's4', toCaseId: 'a', from: 'request', source: 'variable', path: 'homeId' },
    ],
  });

  it('keeps repeated names for distinct destinations, while rejecting ambiguous and invalid mappings', () => {
    const w = repeated();
    assert.deepEqual(validateWorkflow(w).variables, w.variables);
    for (const [patch, message] of [
      [{ toStepId: 's2' }, /destination must run after/],
      [{ toStepId: 'missing' }, /choose the destination step/],
      [{ toCaseId: 'missing' }, /selected destination test case/],
      [{ toStepId: undefined }, /choose the destination step/],
      [{ name: 'absent' }, /destination request has no/],
      [{ stepId: 's1', toStepId: 's2' }, /defined twice for overlapping destinations/],
      [{ toStepId: undefined, toCaseId: undefined }, /overlapping destinations/],
    ] as const) {
      assert.throws(() => validateWorkflow({ ...w, variables: [w.variables[0], { ...w.variables[1], ...patch }] }), message);
    }
    const legacy = { ...w.variables[0], toStepId: undefined, toCaseId: undefined };
    assert.equal(validateWorkflow({ ...w, variables: [legacy] }).variables[0].toStepId, undefined);
    const moved = { ...w, steps: [w.steps[0], w.steps[2], w.steps[1], w.steps[3]] };
    assert.deepEqual(validateWorkflow(moved).variables, w.variables);
    assert.throws(() => validateWorkflow({ ...w, steps: [...w.steps].reverse() }), /destination must run after/);
  });

  it('excludes mapped values only at their destination, including repeated test-data ids', () => {
    const w = repeated();
    const target = workflowTarget(w);
    assert.deepEqual(target.entries.map((e) => e.passed), [[], ['homeId'], [], ['homeId']]);
    assert.deepEqual(target.variables, ['homeId', 'username']);
    assert.deepEqual(testDataTemplate(target), { WF001: { TC001: ['', ''] } });
    const checked = readTestData({ WF001: { TC001: ['1001', 'first'] } }, target);
    assert.deepEqual(checked.errors, []);
    assert.deepEqual(checked.data?.cases.map((c) => c.values), [
      { homeId: '1001', username: 'first' }, { username: 'first' },
      { homeId: '1001', username: 'first' }, { username: 'first' },
    ]);
    assert.deepEqual(validateTestData(checked.data, target).errors, []);
    const invalid = structuredClone(checked.data!);
    invalid.cases[1].values!.homeId = 'wrong';
    assert.match(validateTestData(invalid, target).errors.join(' '), /homeId.*cannot be given in test data/);
    w.steps[0].options.a = { data: 'prompt', skip: true };
    assert.deepEqual(workflowTarget(w).entries[1].passed, ['homeId']);
    assert.deepEqual(promptVariables([
      tc({ id: 'source', body: '${homeId}', extract: [{ name: 'homeId', source: 'variable', path: 'homeId', from: 'request', targetCaseId: 'target' }] }),
      tc({ id: 'target', body: '${homeId}' }),
      tc({ id: 'other', body: '${homeId}' }),
    ]).map((v) => [v.name, v.usedBy.length]), [['homeId', 2]]);
  });
});

describe('Live Studio Library workflow cases', () => {
  const original = tc({ testCaseId: 'TC007', body: '${account}', headers: { Source: 'before' } });
  const workflow = (): Workflow => ({
    id: 'WF001', name: 'Linked cases', description: '',
    steps: ['first', 'second'].map((id) => ({
      id, serviceId: 's', libraryId: 'library-a', testCaseFile: 'Cases', cases: [original],
      caseIds: ['a'], options: { a: { data: 'random', skip: id === 'second' } },
    })),
    variables: [{ id: 'v', name: 'account', stepId: 'first', caseId: 'a', toStepId: 'second', toCaseId: 'a', from: 'request', source: 'variable', path: 'account' }],
  });

  it('refreshes every linked occurrence while preserving workflow ids, selections, options and mappings', () => {
    const before = workflow();
    const snapshot = JSON.stringify(before);
    const source = {
      id: 'library-a', name: 'Cases', serviceId: 's',
      cases: [{ ...original, testCaseId: 'TC001', name: 'Edited', body: '{"id":"${account}"}', headers: { Source: 'after' },
        assertions: [{ id: 'a', type: 'statusCode' as const, expected: '201' }] }, tc({ id: 'new', testCaseId: 'TC009' })],
    };
    const { workflow: after, warnings } = syncWorkflowLibrary(before, [source]);
    assert.deepEqual(warnings, []);
    for (const [i, step] of after.steps.entries()) {
      assert.equal(step.cases[0].name, 'Edited');
      assert.equal(step.cases[0].body, '{"id":"${account}"}');
      assert.deepEqual(step.cases[0].headers, { Source: 'after' });
      assert.equal(step.cases[0].assertions[0].expected, '201');
      assert.equal(step.cases[0].testCaseId, 'TC007');
      assert.equal(step.cases.length, 2);
      assert.equal(step.caseIds, before.steps[i].caseIds);
      assert.equal(step.options, before.steps[i].options);
    }
    assert.equal(after.variables, before.variables);
    assert.equal(JSON.stringify(before), snapshot);
    assert.equal(syncWorkflowLibrary(after, [source]).workflow, after);
    const saved = validateWorkflow(after);
    assert.deepEqual(saved.steps.map((s) => s.libraryId), ['library-a', 'library-a']);
    assert.equal(syncWorkflowLibrary(saved, [source]).workflow, saved);
  });

  it('keeps deleted source cases and mappings with an actionable warning, and leaves unavailable sources usable offline', () => {
    const before = workflow();
    const empty = { id: 'library-a', name: 'Cases', serviceId: 's', cases: [] };
    const result = syncWorkflowLibrary(before, [empty]);
    assert.equal(result.workflow, before);
    assert.equal(result.warnings.length, 2);
    assert.match(result.warnings[0], /Step 1.*no longer exist.*copies and mappings were kept.*Restore/);
    assert.equal(syncWorkflowLibrary(before, []).workflow, before);
    assert.equal(syncWorkflowLibrary(before, [{ ...empty, serviceId: 'another-service' }]).workflow, before);
  });

  it('adopts only an unambiguous legacy source and never redirects an explicit link to another set', () => {
    const explicit = workflow();
    const legacy = { ...explicit, steps: explicit.steps.map(({ libraryId: _libraryId, ...step }) => step) };
    const item = { id: 'library-a', name: 'Cases', serviceId: 's', cases: [{ ...original, name: 'Updated' }] };
    assert.equal(syncWorkflowLibrary(legacy, [item]).workflow.steps[0].cases[0].name, 'Updated');
    assert.equal(syncWorkflowLibrary(legacy, [item]).workflow.steps[0].libraryId, item.id);
    assert.equal(syncWorkflowLibrary(legacy, [item, { ...item, id: 'library-b' }]).workflow, legacy);
    assert.equal(syncWorkflowLibrary(legacy, [{ ...item, name: 'Different set' }]).workflow, legacy);
    assert.equal(syncWorkflowLibrary(explicit, [{ ...item, id: 'library-b' }]).workflow, explicit);
  });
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
      steps: [{ id: 's1', serviceId: 's', testCaseFile: 'f', cases: [tc({ id: 'c1', testCaseId: 'TC001', name: 'One', body: soap }), tc({ id: 'c2', name: 'Two' })], caseIds: ['c1'], options: {} }],
    };
    const target = workflowTarget(w);
    const template = { kind: 'sts-test-data', schemaVersion: 1, target: { type: 'workflow', name: 'Flow' }, variables: {}, cases: [{ step: 1, caseId: 'c1', case: 'One', fields: {} }] };
    const ok = validateTestData({ ...template, variables: { token: 't' }, cases: [{ step: 1, caseId: 'c1', case: 'One', fields: { 'Rq/Id': 42 } }] }, target, 'd.json');
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.data?.cases[0], { step: 1, caseId: 'c1', testCaseId: 'TC001', case: 'One', fields: { 'Rq/Id': '42' } });
    const bad = validateTestData({ ...template, target: { type: 'workflow', name: 'Other' }, variables: { nope: 'x' }, cases: [{ step: 1, caseId: 'c2', case: 'Two', fields: {} }, { step: 1, caseId: 'c1', fields: { 'Rq/X': '1' } }] }, target);
    assert.equal(bad.data, undefined);
    assert.equal(bad.errors.length, 4);
    assert.match(bad.errors.join('\n'), /made for the workflow “Other”/);
    assert.match(bad.errors.join('\n'), /no test case with id “c2”/);
    assert.match(bad.errors.join('\n'), /field “Rq\/X” does not exist/);
    assert.match(bad.errors.join('\n'), /Variable “nope” is not used/);
    assert.match(validateTestData({ kind: 'other' }, target).errors[0], /not test data the studio can read/);
  });
});

describe('Test-case ids, workflow ids and test data by id', () => {
  // The request from the bug report: 6 elements, but 10 distinct ${variables} (header, body and inside CDATA).
  const sso = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="http://webservices.cashedge.com/services">
   <soapenv:Header><ser:HomeID>\${baseHomeID}</ser:HomeID><ser:Username>\${adminUser}</ser:Username><ser:Password>\${adminPass}</ser:Password></soapenv:Header>
   <soapenv:Body><ser:SSOLogin><ser:RqUID>d3de53b5-e981-48af-851b-ff4a5d838448</ser:RqUID>
   <ser:Payload><![CDATA[INSTITUTION_ID=\${homeId}&USER_FI_NUMBER=\${username}&FIRST_NAME=Stanford&EMAIL=\${emailId}&SSN=\${ssn}&DOB=\${dob}&PHONE=\${phone}&ANUM0=443794&ACCOUNT_NUMBER0=\${acnum}&CE_APPLICATION_CODE=TN]]></ser:Payload>
   <ser:AgreementAccepted>true</ser:AgreementAccepted></ser:SSOLogin></soapenv:Body></soapenv:Envelope>`;
  const ssoValues = ['0', 'jsfadmin', 'JsfAdminUser2021$@', '88850102', 'zeroJbBfHCKU', 'gedag@fiserv.com', '0351063920', '01/01/1959', '3666082066', '443794'];
  const json = '{"user":"${user}","age":${age},"note":"${user} again"}';

  it('numbers cases without a valid or unique id, and keeps one id per case across workflow steps', () => {
    let n = 7;
    const next = () => formatId('TC', n++);
    const out = numberTestCases([tc({ id: 'a', testCaseId: 'TC001' }), tc({ id: 'b' }), tc({ id: 'c', testCaseId: 'TC001' }), tc({ id: 'd', testCaseId: 'x' })], next);
    assert.deepEqual(out.map((c) => c.testCaseId), ['TC001', 'TC007', 'TC008', 'TC009']);
    const same = [tc({ testCaseId: 'TC002' })];
    assert.equal(numberTestCases(same, next), same);
    assert.equal(highestId(['TC004', 'WF010', 'TC012', undefined], 'TC'), 12);
    const step = (id: string, file: string, cases: TestCase[]) => ({ id, serviceId: 's', testCaseFile: file, cases, caseIds: cases.map((c) => c.id), options: {} });
    const steps = numberWorkflowSteps([step('1', 'f', [tc({ id: 'a', testCaseId: 'TC001' })]), step('2', 'f', [tc({ id: 'a', testCaseId: 'TC001' })]), step('3', 'g', [tc({ id: 'z', testCaseId: 'TC001' })])], next);
    assert.deepEqual(steps.map((s) => s.cases[0].testCaseId), ['TC001', 'TC001', 'TC010']);
  });

  it('maps {"testCases": {...}} values in order onto the ${variables} of each case, not onto request fields', () => {
    const cases = [tc({ id: 's', testCaseId: 'TC007', name: 'SSO login', body: sso }), tc({ id: 'u', testCaseId: 'TC008', name: 'User', body: json, path: '/users/{uid}', headers: { 'X-Key': '${apiKey}' } })];
    const target = testCasesTarget('SSO tests', cases);
    assert.deepEqual(caseVariables(cases[0]).map((v) => v.name), ['baseHomeID', 'adminUser', 'adminPass', 'homeId', 'username', 'emailId', 'ssn', 'dob', 'phone', 'acnum']);
    assert.deepEqual(caseVariables(cases[1]).map((v) => [v.name, v.type]), [['uid', 'text'], ['apiKey', 'text'], ['user', 'text'], ['age', 'number']]);
    assert.deepEqual(testDataTemplate(target), { testCases: { TC007: Array(10).fill(''), TC008: ['', '', '', 0] } });
    const ok = readTestData({ testCases: { TC007: ssoValues, TC008: ['u1', 'k', 'bob', 41] } }, target, 'd.json');
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.data?.cases[0].values?.adminPass, 'JsfAdminUser2021$@');
    assert.equal(ok.data?.cases[0].values?.acnum, '443794');
    assert.deepEqual(ok.data?.cases[1].values, { uid: 'u1', apiKey: 'k', user: 'bob', age: '41' });
    const filled = withVariableValues(cases[0], ok.data?.cases[0].values);
    assert.match(filled.body, /<ser:Username>jsfadmin<\/ser:Username>/);
    assert.match(filled.body, /SSN=0351063920&DOB=01\/01\/1959/);
    assert.deepEqual(runVariables([filled]), []);
    const partial = readTestData({ testCases: { TC008: ['u1', 'k', 'bob', 41] } }, target);
    assert.equal(partial.data?.cases.length, 1);
    assert.match(partial.warnings.join(' '), /No data for TC007/);

    const bad = readTestData({ testCases: { TC007: ssoValues.slice(0, 9), TC008: ['u1', 'k', 'bob', 'forty'], TC009: [1], Oops: [] } }, target);
    assert.equal(bad.data, undefined);
    const text = bad.errors.join('\n');
    assert.match(text, /TC007 \(“SSO login”\): 9 value\(s\) given, but the test case has 10 variable\(s\) — too few\. Give exactly 10 value\(s\) in this order: 1\. \$\{baseHomeID\}, 2\. \$\{adminUser\}/);
    assert.match(text, /TC008 \(“User”\): value 4 for \$\{age\} must be a number or true\/false .* but it is “forty” \(text\)/);
    assert.match(text, /TC009: there is no test case with this id/);
    assert.match(text, /“Oops” is not a test-case id/);
    assert.deepEqual(bad.report.map((r) => [r.testCaseId, r.status]), [['TC009', 'unknown'], ['Oops', 'unknown'], ['TC007', 'error'], ['TC008', 'error']]);
    assert.match(readTestData({ testCases: { TC008: ['u1', 'k', { x: 1 }, 2] } }, target).errors[0], /value 3 for \$\{user\} must be a single value/);
    assert.match(readTestData({ WF001: {} }, target).errors[0], /This is workflow test data \(WF001\)/);
  });

  it('maps {"WF001": {...}} data for the open workflow only; values extracted by earlier steps are not asked for', () => {
    const login = tc({ id: 'l', testCaseId: 'TC001', name: 'Login', body: '<a><u>${user}</u></a>', extract: [{ name: 'session', source: 'xmlElement', path: 'S' }] });
    const pay = tc({ id: 'p', testCaseId: 'TC002', name: 'Pay', body: '<a><s>${session}</s><n>${amount}</n></a>' });
    const w: Workflow = {
      id: 'WF002', name: 'Login and pay', description: '', variables: [],
      steps: [{ id: 's1', serviceId: 's', testCaseFile: 'f', cases: [login, pay], caseIds: ['l', 'p'], options: {} }, { id: 's2', serviceId: 's', testCaseFile: 'f', cases: [login, pay], caseIds: ['p'], options: {} }],
    };
    const target = workflowTarget(w);
    assert.deepEqual(testDataTemplate(target), { WF002: { TC001: [''], TC002: [''] } });
    const ok = readTestData({ WF001: { TC009: ['x'] }, WF002: { TC001: ['amy'], TC002: [25] } }, target);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.data?.cases.map((c) => [c.step, c.testCaseId, c.values]), [[1, 'TC001', { user: 'amy' }], [1, 'TC002', { amount: '25' }], [2, 'TC002', { amount: '25' }]]);
    assert.deepEqual(ok.data?.target, { type: 'workflow', name: 'Login and pay', id: 'WF002' });
    assert.match(ok.warnings.join(' '), /other workflow\(s\) WF001 is ignored/);
    assert.match(readTestData({ WF001: {} }, target).errors[0], /no data for the workflow WF002 \(“Login and pay”\)\. It contains: WF001/);
    assert.match(readTestData({ testCases: {} }, target).errors[0], /This is test data for test cases/);
    // Data kept with the workflow follows it when the workflow is renamed (matched by id), and is re-checked.
    assert.deepEqual(validateTestData(ok.data, workflowTarget({ ...w, name: 'Renamed' })).errors, []);
    const stale = { ...ok.data!, cases: [{ ...ok.data!.cases[0], values: { nope: '1' } }] };
    assert.match(validateTestData(stale, target).errors[0], /TC001: variable \$\{nope\} is not used by this test case/);
  });

  it('never asks for or takes test data for a value passed between cases, whatever the order', () => {
    const accounts = tc({ id: 'a', testCaseId: 'TC010', name: 'Accounts', body: '<a><h>${HomeID}</h><s>${SessionID}</s><n>${acct}</n></a>' });
    const sso = tc({ id: 's', testCaseId: 'TC011', name: 'SSO', body: '<a><u>${user}</u></a>' });
    // The workflow variable is taken from a case of a later step: still never asked for and never in the test data.
    const w: Workflow = {
      id: 'WF003', name: 'Order', description: '',
      variables: [{ id: 'v', name: 'SessionID', stepId: 's2', caseId: 's', source: 'xmlElement', path: 'SessionID' }],
      steps: [{ id: 's1', serviceId: 's', testCaseFile: 'f', cases: [accounts], caseIds: ['a'], options: {} }, { id: 's2', serviceId: 's', testCaseFile: 'g', cases: [sso], caseIds: ['s'], options: {} }],
    };
    const target = workflowTarget(w);
    assert.deepEqual(target.passed, ['SessionID']);
    assert.deepEqual(target.variables, ['HomeID', 'acct', 'user']);
    assert.deepEqual(testDataTemplate(target), { WF003: { TC010: ['', ''], TC011: [''] } });
    assert.deepEqual(readTestData({ WF003: { TC010: ['0', '443794'], TC011: ['jsf'] } }, target).errors, []);
    assert.match(readTestData({ WF003: { TC010: ['0', 'sid', '443794'] } }, target).errors[0], /3 value\(s\) given, but the test case has 2 variable\(s\) — too many.*1\. \$\{HomeID\}, 2\. \$\{acct\}/);
    const legacy = { kind: 'sts-test-data', schemaVersion: 1, target: { type: 'workflow', name: 'Order', id: 'WF003' }, variables: {}, cases: [{ step: 1, caseId: 'a', case: 'Accounts', fields: {}, values: { SessionID: 'x' } }] };
    assert.match(validateTestData(legacy, target).errors[0], /\$\{SessionID\} is passed from the request or response of another test case/);
    // A case that extracts the value it also uses is not asked for either.
    const self = tc({ body: '<a>${token}</a>', extract: [{ name: 'token', source: 'xmlElement', path: 'T' }] });
    assert.deepEqual(promptVariables([self]).map((v) => v.name), []);
    assert.deepEqual(runVariables([self]).map((v) => v.name), ['token']);
  });
});

describe('Workflow data: random values and one data file for several workflows', () => {
  it('random values are shaped by the variable name, and numbers where the JSON request needs one', () => {
    assert.match(randomVariableValue('emailId'), /^user\d{6}@example\.com$/);
    assert.match(randomVariableValue('ssn'), /^\d{9}$/);
    assert.match(randomVariableValue('dob'), /^\d{2}\/\d{2}\/(19[5-9]\d|2000)$/);
    assert.match(randomVariableValue('phone'), /^[1-9]\d{9}$/);
    assert.match(randomVariableValue('acnum'), /^\d{10}$/);
    assert.match(randomVariableValue('RqUID'), /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    assert.match(randomVariableValue('age', true), /^\d+$/);
    assert.notEqual(randomVariableValue('anything'), randomVariableValue('anything'));
  });

  it('workflow data leaves out Random-data cases and passed values, and must cover every Run-time case', () => {
    const login = tc({ id: 'l', testCaseId: 'TC001', name: 'Login', body: '<a><u>${user}</u><p>${pin}</p></a>' });
    const rnd = tc({ id: 'r', testCaseId: 'TC002', name: 'Register', body: '<a><e>${email}</e></a>' });
    const pay = tc({ id: 'p', testCaseId: 'TC003', name: 'Pay', body: '<a><u>${sameUser}</u><n>${amount}</n></a>' });
    const off = tc({ id: 'o', testCaseId: 'TC004', name: 'Audit', body: '<a>${note}</a>' });
    const w: Workflow = {
      id: 'WF005', name: 'Modes', description: '',
      // ${sameUser} is taken from the request of Login: never in the data.
      variables: [{ id: 'v', name: 'sameUser', stepId: 's1', caseId: 'l', from: 'request', source: 'variable', path: 'user' }],
      steps: [{ id: 's1', serviceId: 's', testCaseFile: 'f', cases: [login, rnd, pay, off], caseIds: ['l', 'r', 'p', 'o'], options: { r: { data: 'random', skip: false }, o: { data: 'prompt', skip: true } } }],
    };
    const target = workflowTarget(w);
    assert.deepEqual(testDataTemplate(target), { WF005: { TC001: ['', ''], TC003: [''], TC004: [''] } });
    const ok = readTestData({ WF005: { TC001: ['amy', '1234'], TC003: [25] } }, target);
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.report.map((r) => [r.testCaseId, r.status]), [['TC001', 'ok'], ['TC002', 'random'], ['TC003', 'ok'], ['TC004', 'skipped']]);
    assert.deepEqual(ok.data?.cases.map((c) => c.testCaseId), ['TC001', 'TC003']);
    const bad = readTestData({ WF005: { TC001: ['amy', '1234'], TC002: ['x@y.z'] } }, target);
    assert.equal(bad.data, undefined);
    assert.match(bad.errors.join('\n'), /TC002 \(“Register”, step 1\): its Request data is “Random data” in step 1, so it takes no test data\. Remove "TC002" from the file/);
    assert.match(bad.errors.join('\n'), /TC003 \(“Pay”, step 1\): no data in the file\. Its Request data is “Run time” in step 1, so the file must give its 1 value\(s\) in this order: 1\. \$\{amount\}/);
    assert.match(readTestData({ WF005: { TC001: ['amy', '1234', 'amy'], TC003: [25] } }, target).errors[0], /TC001 .*too many.*1\. \$\{user\}, 2\. \$\{pin\}/);
  });

  it('checks each workflow of a list against its own section of one file', () => {
    const mk = (id: string, tcId: string): Workflow => ({
      id, name: `Flow ${id}`, description: '', variables: [],
      steps: [{ id: 's', serviceId: 's', testCaseFile: id, cases: [tc({ id: 'c', testCaseId: tcId, body: '<a><n>${acct}</n></a>' })], caseIds: ['c'], options: {} }],
    });
    const targets = [workflowTarget(mk('WF001', 'TC001')), workflowTarget(mk('WF002', 'TC002')), workflowTarget(mk('WF001', 'TC001'))];
    const ok = readWorkflowsTestData({ WF001: { TC001: ['1'] }, WF002: { TC002: [2] }, WF009: {} }, targets, 'f.json');
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(Object.keys(ok.data), ['WF001', 'WF002']);
    assert.deepEqual(ok.data.WF002.cases[0].values, { acct: '2' });
    assert.match(ok.warnings.join(' '), /Data for WF009 is ignored/);
    const partial = readWorkflowsTestData({ WF001: { TC001: ['1'] } }, targets);
    assert.deepEqual(partial.perWorkflow.map((p) => [p.id, p.status]), [['WF001', 'ok'], ['WF002', 'missing']]);
    assert.match(partial.warnings.join(' '), /No data for WF002/);
    const bad = readWorkflowsTestData({ WF001: { TC001: [] }, Nope: {} }, targets);
    assert.match(bad.errors[0], /^WF001 \(“Flow WF001”\): TC001 .*0 value\(s\) given/);
    assert.match(bad.errors.join(' '), /“Nope” is not a workflow id/);
    assert.match(readWorkflowsTestData({ WF777: {} }, targets).errors[0], /no data for any of the workflows WF001, WF002\. It contains: WF777/);
    assert.match(readWorkflowsTestData({ testCases: {} }, targets).errors[0], /test data for test cases/);
  });
});

describe('Security fixes (exploits from the security review)', () => {
  it('SSRF: loopback, link-local/cloud-metadata and unspecified addresses are refused unless the exact host is allow-listed', async () => {
    for (const ip of ['127.0.0.1', '127.8.9.10', '::1', '169.254.169.254', '0.0.0.0', '::ffff:127.0.0.1', 'fe80::1', '224.0.0.1']) assert.ok(blockedAddress(ip), ip);
    for (const ip of ['10.1.2.3', '192.168.1.5', '8.8.8.8', '2001:db8::1']) assert.equal(blockedAddress(ip), undefined, ip);
    assert.match(blockedAddress('10.1.2.3', true) ?? '', /private network/);
    assert.throws(() => checkUrl('http://127.0.0.1:4199/api/health', ['*']), /resolves to 127\.0\.0\.1, a loopback/);
    assert.throws(() => checkUrl('http://169.254.169.254/latest/meta-data/', ['*']), PolicyError);
    assert.throws(() => checkUrl('http://[::1]:80/', ['*']), PolicyError);
    assert.equal(checkUrl('http://127.0.0.1:4010/x', ['127.0.0.1:4010']).port, '4010');
    // Host names are resolved and every address is checked before connecting (no DNS rebinding to localhost).
    await assert.rejects(safeFetch('http://localhost:9/'), /resolves to (127\.0\.0\.1|::1), a loopback/);
  });

  it('prototype pollution: request field paths never reach inherited properties', () => {
    const r = applyFields('{"a":{"b":"1"}}', { '__proto__.toString': 'polluted', 'a.constructor.prototype.x': 'y', 'a.toString': 'z' });
    assert.deepEqual(r.unknown, ['__proto__.toString', 'a.constructor.prototype.x', 'a.toString']);
    assert.equal(typeof ({} as { toString: unknown }).toString, 'function');
    assert.equal(({} as Record<string, unknown>).x, undefined);
  });

  it('XML: a DTD hidden behind a comment that contains "<![CDATA[" is rejected', () => {
    assert.throws(() => parseXml('<!-- <![CDATA[ --><!DOCTYPE r [<!ENTITY x "y">]><r>&x;</r><!-- ]]> -->', MB), XmlSafetyError);
    assert.doesNotThrow(() => parseXml('<r><![CDATA[<!DOCTYPE in cdata is text>]]><!-- <!DOCTYPE in a comment --></r>', MB));
  });

  it('server environment variables can only be read when an administrator allows them', () => {
    assert.equal(envVariableAllowed('PATH'), false);
    assert.equal(envVariableAllowed('STS_ADMIN_PASSWORD'), false);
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
