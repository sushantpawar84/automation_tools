/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// Must be set before the server config is imported.
process.env.STS_SOURCE_ROOTS = path.join(here, '..', 'fixtures', 'src');
process.env.STS_WORKSPACE_ROOT = path.join(here, '..', '..');

const { parseSoapUiProject } = await import('../../server/lib/soapui.ts');
const { generate, generateFromFile, searchClasses } = await import('../../server/lib/generator.ts');
const { buildSample, contradictory } = await import('../../server/lib/sampleData.ts');
const { runAs, DEFAULT_CLASS_PATTERNS } = await import('../../server/lib/context.ts');

type Service = ReturnType<typeof parseSoapUiProject>['project']['services'][number];
type Result = Awaited<ReturnType<typeof generate>>[number];

describe('Deep code analysis (fixtures)', () => {
  let soap: Service;
  let rest: Service;
  let balance: Result;
  const op = (svc: Service, prefix: string) => svc.operations.find((o) => o.name.startsWith(prefix))!.id;
  const named = (r: Result, re: RegExp) => r.candidates.find((c) => re.test(c.name));

  before(async () => {
    const xml = readFileSync(path.join(here, '..', 'fixtures', 'sample-soapui-project.xml'), 'utf8');
    [soap, rest] = parseSoapUiProject(xml, 'sample.xml', 15e6).project.services;
    [balance] = await generate(soap, [op(soap, 'GetBalance')], { maxDepth: 6, maxCases: 40 });
  });

  it('follows the call into the validation helper and turns its conditions into request rules', () => {
    assert.equal(balance.state, 'generated');
    const missing = named(balance, /AccountId is missing \(null\)/);
    const short = named(balance, /AccountId length < 4/);
    const nonDigit = named(balance, /AccountId contains a non-digit character/);
    for (const c of [missing, short, nonDigit]) {
      assert.ok(c, 'expected a case for each validator rule');
      assert.match(c!.name, /INVALID_ACCOUNT \(StatusCode 4102\)/);
      assert.deepEqual(c!.assertions.map((a) => [a.type, a.path, a.expected]), [['soapFaultAbsent', undefined, undefined], ['xmlElementEquals', 'StatusCode', '4102']]);
    }
    // Sample data drives each path: element removed, 3 characters, letters.
    assert.doesNotMatch(missing!.body, /<acc:AccountId>/);
    assert.match(short!.body, /<acc:AccountId>\d{3}<\/acc:AccountId>/);
    assert.match(nonDigit!.body, /<acc:AccountId>[^<]*[a-z][^<]*<\/acc:AccountId>/);
  });

  it('resolves equals() constants, the interface implementation (third layer) and catch → fault mapping', () => {
    const eur = named(balance, /Currency = "EUR"/);
    assert.ok(eur);
    assert.match(eur!.name, /UNSUPPORTED_CURRENCY \(StatusCode 4105\)/);
    assert.match(eur!.body, /<acc:Currency>EUR<\/acc:Currency>/);
    const deep = named(balance, /AccountId starts with "9"/);
    assert.ok(deep, 'condition inside AccountGatewayBean (behind the AccountGateway interface) is found');
    assert.deepEqual(deep!.assertions.map((a) => a.type), ['soapFaultPresent']);
    assert.match(deep!.body, /<acc:AccountId>9\d*<\/acc:AccountId>/);
    assert.ok(deep!.generated?.callPath?.includes('AccountGatewayBean.accountExists'));
  });

  it('stops the analysis when generation is cancelled instead of reporting a failed operation', async () => {
    await assert.rejects(generate(soap, [op(soap, 'GetBalance')], { maxDepth: 6, maxCases: 40 }, AbortSignal.abort()), { name: 'AbortError' });
    const ac = new AbortController();
    const pending = generateFromFile(soap, op(soap, 'GetBalance'), 'tests/fixtures/src/com/example/processor/GetBalanceProcessor.java', [], { maxDepth: 6 }, ac.signal);
    ac.abort();
    await assert.rejects(pending, { name: 'AbortError' });
  });

  it('produces a happy path with resolved success code and synthetic sample data', () => {
    const happy = balance.candidates[0];
    assert.match(happy.name, /happy path → SUCCESS \(StatusCode 0\)/);
    assert.deepEqual(happy.assertions.map((a) => a.expected).filter(Boolean), ['0']);
    assert.match(happy.body, /<acc:AccountId>\d+<\/acc:AccountId>/);
    assert.ok(balance.analysis && balance.analysis.maxDepthReached >= 1 && balance.analysis.files >= 3);
  });

  it('focuses on the method containing the snippet when the class is chosen manually', async () => {
    const r = await generateFromFile(soap, op(soap, 'Login'), 'tests/fixtures/src/com/example/auth/AuthenticationService.java', ['processLogin(']);
    assert.ok(r.candidates.some((c) => /INVALID_CREDENTIALS \(StatusCode 4201\)/.test(c.name)));
    assert.ok(r.candidates.every((c) => !/LOGGED_OUT/.test(c.name)));
    const nullPw = r.candidates.find((c) => /Password is missing/.test(c.name));
    assert.ok(nullPw);
    assert.deepEqual(nullPw!.assertions.map((a) => a.type), ['soapFaultPresent']);
  });

  it('uses the entry operation\'s own string status codes instead of a nested processor\'s success code', async () => {
    const r = await generateFromFile(soap, op(soap, 'Login'), 'tests/fixtures/src/com/example/sso/SsoLoginProcessor.java', ['processSsoLogin(']);
    const expected = (c: (typeof r.candidates)[number]) => c.assertions.find((a) => a.type === 'xmlElementEquals')?.expected;
    assert.match(r.candidates[0].name, /happy path → SUCCESS \(StatusCode USR-0001\)/);
    assert.equal(expected(r.candidates[0]), 'USR-0001');
    const missing = r.candidates.find((c) => /UserId is missing/.test(c.name));
    assert.ok(missing);
    assert.match(missing!.name, /VAL_ERR \(StatusCode USR-0005\)/);
    assert.ok(r.candidates.some((c) => expected(c) === '4201'), 'nested error codes still pass through');
    assert.ok(r.candidates.every((c) => expected(c) !== '0'), 'nested success code 0 is never expected');
  });

  it('maps REST path variables and exception handlers to HTTP statuses', async () => {
    const [r] = await generate(rest, [op(rest, 'account (GET)')], { maxDepth: 4 });
    const empty = r.candidates.find((c) => /path accountId is (missing|empty)/.test(c.name));
    assert.ok(empty, 'path variable constraint');
    assert.equal(empty!.assertions[0].expected, '400');
    assert.ok(r.candidates.some((c) => c.assertions.some((a) => a.expected === '401')), 'AuthorizationFailedException → 401');
  });

  it('accepts a codebase outside the workspace (studio installed outside the repo), and nothing outside the codebase', async () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), 'sts-outside-'));
    try {
      cpSync(path.join(here, '..', 'fixtures', 'src'), outside, { recursive: true });
      await runAs({ userId: 'u', codebaseDir: outside, patterns: DEFAULT_CLASS_PATTERNS }, async () => {
        const found = await searchClasses({ folder: `"${outside}"`, nameFragment: 'Balance' });
        assert.equal(found.matches.length, 1);
        assert.equal(found.matches[0].file, 'com/example/processor/GetBalanceProcessor.java', 'shown relative to the codebase directory');
        const r = await generateFromFile(soap, op(soap, 'GetBalance'), found.matches[0].file);
        assert.equal(r.state, 'generated');
        assert.ok(r.candidates.some((c) => /AccountId length < 4/.test(c.name)), 'helper class beside the outside file is followed');
        // Other folders of the server (e.g. another user's code) cannot be searched or read.
        await assert.rejects(searchClasses({ folder: path.join(here, '..', 'fixtures', 'src'), nameFragment: 'Balance' }), /outside your codebase directory/);
        await assert.rejects(generateFromFile(soap, op(soap, 'GetBalance'), path.join(here, '..', 'fixtures', 'src', 'com', 'example', 'processor', 'GetBalanceProcessor.java')), /outside your codebase directory/);
        await assert.rejects(searchClasses({ folder: os.tmpdir(), nameFragment: 'Balance' }), /outside your codebase directory/);
      });
      await assert.rejects(searchClasses({ folder: '../../..', nameFragment: 'Balance' }), /outside the workspace folder/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('Sample data', () => {
  it('fills placeholders, uses variables for identity fields and applies constraints', () => {
    const body = '<s:Envelope><s:Body><x:Rq><x:Email>?</x:Email><x:SessionID>?</x:SessionID><x:Phone>?</x:Phone><x:Type>MOBILE</x:Type></x:Rq></s:Body></s:Envelope>';
    const r = buildSample(body, [{ field: 'Phone', kind: 'length', op: '==', value: '10', description: '' }, { field: 'Phone', kind: 'charAt', op: '==', index: 0, value: '0', description: '' }]);
    assert.match(r.body, /<x:Email>test\.user@example\.com<\/x:Email>/);
    assert.match(r.body, /<x:SessionID>\$\{SessionID\}<\/x:SessionID>/);
    assert.match(r.body, /<x:Phone>0\d{9}<\/x:Phone>/);
    assert.match(r.body, /<x:Type>MOBILE<\/x:Type>/, 'enumeration-like values are kept');
    assert.deepEqual(r.variables, ['SessionID']);
    const json = buildSample('{"amount":5,"memo":"x"}', [{ field: 'Amount', kind: 'compare', op: '>', value: '1000', description: '' }]);
    assert.equal(JSON.parse(json.body).amount, '1001');
  });

  it('detects impossible constraint combinations', () => {
    assert.equal(contradictory([{ field: 'A', kind: 'null', description: '' }, { field: 'A', kind: 'notNull', description: '' }]), true);
    assert.equal(contradictory([{ field: 'A', kind: 'length', op: '==', value: '10', description: '' }, { field: 'A', kind: 'length', op: '!=', value: '10', description: '' }]), true);
    assert.equal(contradictory([{ field: 'A', kind: 'length', op: '==', value: '10', description: '' }, { field: 'B', kind: 'null', description: '' }]), false);
  });
});
