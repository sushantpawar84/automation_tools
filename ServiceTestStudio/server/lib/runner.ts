/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import { randomVariableValue } from '../../shared/randomData.ts';
import { applyFields } from '../../shared/requestFields.ts';
import { caseVariables } from '../../shared/testData.ts';
import type { Assertion, AssertionResult, CaseResult, CaseRunOptions, Environment, Run, Service, TestCase } from '../../shared/types.ts';
import { summarize } from '../../shared/summary.ts';
import { validateCase } from '../../shared/validation.ts';
import { passedVariableNames, SENSITIVE_VARIABLE } from '../../shared/variables.ts';
import { safeFetch } from './http.ts';
import { parseXml, findDescendant, text, elements, localName } from './xml.ts';
import { currentUserId } from './context.ts';
import { runs as runStore, ValidationError } from './store.ts';
import { config } from '../config.ts';

export interface RunRequest {
  cases: TestCase[];
  services: Service[];
  environment?: Environment;
  /** Values entered at run start; they override environment variables for this run only and are never stored. */
  runtimeVariables?: Record<string, string>;
  failurePolicy: 'stop' | 'continue';
  testCaseFile: string;
  unsavedSnapshot: boolean;
  workflowName?: string;
  /** Run-time handling of each case (aligned with `cases`): skip, random data, prompt, test-data values. */
  options?: CaseRunOptions[];
  testDataName?: string;
  /** Service URL chosen on the Run page per service id; replaces the environment's endpoint for this run only. */
  endpointOverrides?: Record<string, string>;
  /** False when nobody can answer (a workflow started at a set time): "Run time" cases without test data do not pause. */
  interactive?: boolean;
}

type InputResolver = (values: Record<string, string> | null) => void;
const active = new Map<string, { run: Run; controller: AbortController; ownerId: string; input?: InputResolver; done: Promise<void> }>();

/** Resolves with the finished (and saved) run; undefined when the run is not active for the current user. */
export async function waitForRun(id: string): Promise<Run | undefined> {
  const a = active.get(id);
  if (!a || a.ownerId !== currentUserId()) return undefined;
  await a.done;
  return a.run;
}

const SENSITIVE_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|.*token.*|.*secret.*|.*password.*)$/i;
const SENSITIVE_FIELDS = ['password', 'passwd', 'pwd', 'pin', 'ssn', 'secret', 'token', 'accesstoken', 'apikey', 'passphrase', 'cvv', 'cardnumber', 'accountnumber', 'securityanswer'];
const VAR_PATTERN = /\$\{(?:#[^#}]*#)?([A-Za-z_][\w.-]*)\}/g;

/** Masks credentials and common sensitive fields in recorded request/response text. */
export function maskText(input: string, secrets: string[]): string {
  let out = input;
  // Longest first, so a secret that contains another one is masked as a whole.
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) if (s.length >= 3) out = out.split(s).join('****');
  const fields = SENSITIVE_FIELDS.join('|');
  out = out.replace(new RegExp(`(<(?:[\\w-]+:)?(${fields})\\b[^>]*>)([^<]*)(</)`, 'gi'), (_m, open, _f, value: string, close) => (value.trim() ? `${open}****${close}` : `${open}${value}${close}`));
  out = out.replace(new RegExp(`("(?:${fields})"\\s*:\\s*)"([^"]*)"`, 'gi'), (_m, k) => `${k}"****"`);
  return out;
}

function maskHeaders(h: Record<string, string>, secrets: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) out[k] = SENSITIVE_HEADER.test(k) ? '****' : maskText(v, secrets);
  return out;
}

function substitute(input: string, vars: Map<string, string>, missing: Set<string>): string {
  return input.replace(VAR_PATTERN, (m, name: string) => {
    const v = vars.get(name);
    if (v === undefined) {
      missing.add(name);
      return m;
    }
    return v;
  });
}

/** True when an environment may read the server variable `name` with `env:NAME` (STS_ENV_VARIABLES; studio settings never). */
export function envVariableAllowed(name: string): boolean {
  if (/^STS_/i.test(name) && !config.envVariables.some((p) => p.toUpperCase() === name.toUpperCase())) return false;
  return config.envVariables.some((p) => (p.endsWith('*') ? name.toUpperCase().startsWith(p.slice(0, -1).toUpperCase()) : p.toUpperCase() === name.toUpperCase()));
}

/**
 * Resolves variables for a run: run-time values override environment values; "env:NAME" values are read from
 * the server process environment when the administrator allows NAME. Secrets and sensitive run-time values are collected for masking.
 */
function resolveEnvironment(env: Environment | undefined, runtime: Record<string, string> = {}): { vars: Map<string, string>; secrets: string[]; unavailable: Map<string, string> } {
  const vars = new Map<string, string>();
  const secrets: string[] = [];
  const unavailable = new Map<string, string>();
  for (const [k, v] of Object.entries(env?.variables ?? {})) {
    if (Object.hasOwn(runtime, k)) continue;
    if (v.startsWith('env:')) {
      const name = v.slice(4);
      const value = envVariableAllowed(name) ? process.env[name] : undefined;
      if (!envVariableAllowed(name)) unavailable.set(k, `the server variable ${name} is not allowed; an administrator can allow it with STS_ENV_VARIABLES`);
      else if (value === undefined) unavailable.set(k, `server environment variable ${name} is not set`);
      else {
        vars.set(k, value);
        secrets.push(value);
      }
    } else vars.set(k, v);
  }
  for (const [k, v] of Object.entries(runtime)) {
    vars.set(k, v);
    if (SENSITIVE_VARIABLE.test(k)) secrets.push(v);
  }
  return { vars, secrets, unavailable };
}

export function jsonPath(value: unknown, path: string): unknown {
  const tokens = path.replace(/^\$\.?/, '').match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let cur: unknown = value;
  for (const t of tokens) {
    if (cur === null || cur === undefined) return undefined;
    cur = t.startsWith('[') ? (cur as unknown[])[Number(t.slice(1, -1))] : (cur as Record<string, unknown>)[t];
  }
  return cur;
}

function xmlElementText(body: string, name: string): string | undefined {
  try {
    const doc = parseXml(body, config.maxResponseBytes);
    const node = findDescendant(doc, name);
    return node === undefined ? undefined : text(node);
  } catch {
    return undefined;
  }
}

function hasSoapFault(body: string): boolean {
  try {
    const doc = parseXml(body, config.maxResponseBytes);
    const envelope = elements(doc).find((e) => localName(e.name) === 'Envelope');
    const bodyEl = envelope && elements(envelope.node).find((e) => localName(e.name) === 'Body');
    return !!bodyEl && elements(bodyEl.node).some((e) => localName(e.name) === 'Fault');
  } catch {
    return false;
  }
}

export function evaluate(a: Assertion, res: { status: number; body: string; durationMs: number }): AssertionResult {
  const r = (passed: boolean, message: string): AssertionResult => ({ assertionId: a.id, type: a.type, passed, message });
  const expected = a.expected ?? '';
  switch (a.type) {
    case 'statusCode':
      return r(String(res.status) === expected.trim(), `Expected HTTP ${expected}, got ${res.status}.`);
    case 'contains':
      return r(res.body.includes(expected), `Response ${res.body.includes(expected) ? 'contains' : 'does not contain'} the expected text.`);
    case 'notContains':
      return r(!res.body.includes(expected), `Response ${res.body.includes(expected) ? 'contains' : 'does not contain'} the forbidden text.`);
    case 'soapFaultAbsent': {
      const fault = hasSoapFault(res.body);
      return r(!fault, fault ? 'A SOAP fault was returned.' : 'No SOAP fault.');
    }
    case 'soapFaultPresent': {
      const fault = hasSoapFault(res.body);
      return r(fault, fault ? 'A SOAP fault was returned as expected.' : 'Expected a SOAP fault, but none was returned.');
    }
    case 'maxResponseTimeMs': {
      const limit = Number(expected);
      return r(Number.isFinite(limit) && res.durationMs <= limit, `Response time ${res.durationMs} ms (limit ${expected} ms).`);
    }
    case 'jsonPathEquals': {
      let actual: unknown;
      try {
        actual = jsonPath(JSON.parse(res.body), a.path ?? '');
      } catch {
        return r(false, 'Response is not valid JSON.');
      }
      const actualText = typeof actual === 'string' ? actual : JSON.stringify(actual);
      return r(actualText === expected, `Expected ${a.path} = "${expected}", got "${actualText ?? 'undefined'}".`);
    }
    case 'xmlElementEquals': {
      const actual = xmlElementText(res.body, a.path ?? '');
      return r(actual === expected, `Expected <${a.path}> = "${expected}", got ${actual === undefined ? 'no such element' : `"${actual}"`}.`);
    }
  }
}

/**
 * Reads the case's extractions that come `from` the request or the response into `vars`; returns the problems.
 * `requestVars` are the values the case's `${variables}` had in its request (for the `variable` source).
 */
function extract(tc: TestCase, msg: { body: string; headers: Record<string, string> }, vars: Map<string, string>, scoped: Map<string, Map<string, string>>, from: 'request' | 'response', requestVars?: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  const headers = Object.fromEntries(Object.entries(msg.headers).map(([k, v]) => [k.toLowerCase(), v]));
  for (const x of tc.extract.filter((e) => (e.from ?? 'response') === from)) {
    let value: string | undefined;
    if (x.source === 'variable') value = from === 'request' ? requestVars?.get(x.path) : undefined;
    else if (x.source === 'header') value = headers[x.path.toLowerCase()];
    else if (x.source === 'xmlElement') value = xmlElementText(msg.body, x.path);
    else {
      try {
        const v = jsonPath(JSON.parse(msg.body), x.path);
        value = v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
      } catch {
        value = undefined;
      }
    }
    if (value === undefined) problems.push(`Could not extract "${x.name}" from the ${from} (${x.source} "${x.path}").`);
    else if (x.targetCaseId) {
      const values = scoped.get(x.targetCaseId) ?? new Map<string, string>();
      values.set(x.name, value);
      scoped.set(x.targetCaseId, values);
    } else vars.set(x.name, value);
  }
  return problems;
}

function joinUrl(base: string, path: string): string {
  if (!path) return base;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Detects dependency cycles; returns the ids involved in any cycle. */
/**
 * Fills REST path parameters such as /accounts/{accountId} (URL-encoded). `${name}` variables are left for
 * the general variable substitution, so both styles can be used in a path.
 */
export function fillPathParams(template: string, vars: Map<string, string>, missing: Set<string>): string {
  return template.replace(/(?<!\$)\{([A-Za-z_][\w.-]*)\}/g, (m, name: string) => {
    const v = vars.get(name);
    if (v === undefined) {
      missing.add(name);
      return m;
    }
    return encodeURIComponent(v);
  });
}

export function findCycles(cases: TestCase[]): Set<string> {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const state = new Map<string, 'visiting' | 'done'>();
  const inCycle = new Set<string>();
  const visit = (id: string, path: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') {
      path.slice(path.indexOf(id)).forEach((x) => inCycle.add(x));
      return;
    }
    state.set(id, 'visiting');
    for (const d of byId.get(id)?.dependsOn ?? []) if (byId.has(d)) visit(d, [...path, id]);
    state.set(id, 'done');
  };
  for (const c of cases) visit(c.id, []);
  return inCycle;
}

/** Runs one user may have in progress at the same time. */
const MAX_ACTIVE_RUNS_PER_USER = 5;

export function startRun(req: RunRequest): Run {
  const owner = currentUserId();
  if ([...active.values()].filter((a) => a.ownerId === owner).length >= MAX_ACTIVE_RUNS_PER_USER) {
    throw new ValidationError(`You already have ${MAX_ACTIVE_RUNS_PER_USER} runs in progress. Wait until one has finished or cancel one.`);
  }
  const id = `${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}-${randomUUID().slice(0, 6)}`;
  const serviceById = new Map(req.services.map((s) => [s.id, s]));
  const results: CaseResult[] = req.cases.map((tc, i) => {
    const svc = serviceById.get(tc.serviceId);
    return {
      caseId: tc.id,
      name: tc.name,
      serviceId: tc.serviceId,
      serviceName: svc?.name ?? tc.serviceId,
      operationName: svc?.operations.find((o) => o.id === tc.operationId)?.name ?? tc.operationId,
      order: i + 1,
      outcome: 'notRun',
      assertions: [],
    };
  });
  const run: Run = {
    id,
    status: 'running',
    startedAt: new Date().toISOString(),
    environmentName: (req.environment?.name ?? 'Service default endpoints') + Object.values(req.endpointOverrides ?? {}).map((u) => ` · service URL ${u}`).join(''),
    failurePolicy: req.failurePolicy,
    testCaseFile: req.testCaseFile,
    unsavedSnapshot: req.unsavedSnapshot,
    workflowName: req.workflowName,
    runtimeVariables: Object.keys(req.runtimeVariables ?? {}),
    testDataName: req.testDataName,
    serviceNames: [...new Set(results.map((r) => r.serviceName))],
    results,
    summary: summarize(results, 0),
  };
  const controller = new AbortController();
  const ownerId = currentUserId();
  // Registered before the run starts, so a first case waiting for input can receive it.
  const entry: { run: Run; controller: AbortController; ownerId: string; input?: InputResolver; done: Promise<void> } = { run, controller, ownerId, done: Promise.resolve() };
  active.set(id, entry);
  // Persist before removing from memory so status polls never see a gap between the two.
  entry.done = execute(run, req, controller.signal).finally(async () => {
    await runStore.save(run, ownerId).catch((err) => console.error(`Could not save run ${id}:`, err));
    active.delete(id);
  });
  return run;
}

/** A run still in progress, if it belongs to the current user. */
export function getActiveRun(id: string): Run | undefined {
  const a = active.get(id);
  return a && a.ownerId === currentUserId() ? a.run : undefined;
}

export function cancelRun(id: string): boolean {
  const a = active.get(id);
  if (!a || a.ownerId !== currentUserId()) return false;
  a.controller.abort();
  return true;
}

/** Answers the run's request for case data: field values to apply, or null to skip the case. */
export function provideInput(id: string, values: Record<string, string> | null): boolean {
  const a = active.get(id);
  if (!a || a.ownerId !== currentUserId() || !a.input) return false;
  a.input(values);
  return true;
}

/** Pauses the run until the user answers (or the run is cancelled, which yields null). */
function waitForInput(run: Run, signal: AbortSignal): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const a = active.get(run.id);
    const done: InputResolver = (values) => {
      signal.removeEventListener('abort', onAbort);
      if (a) a.input = undefined;
      run.pendingInput = undefined;
      resolve(values);
    };
    const onAbort = () => done(null);
    if (signal.aborted) return done(null);
    signal.addEventListener('abort', onAbort);
    if (a) a.input = done;
  });
}

async function execute(run: Run, req: RunRequest, signal: AbortSignal): Promise<void> {
  const started = Date.now();
  const env = resolveEnvironment(req.environment, req.runtimeVariables);
  const vars = new Map(env.vars);
  const scoped = new Map<string, Map<string, string>>();
  const cycles = findCycles(req.cases);
  const order = new Map(req.cases.map((c, i) => [c.id, i]));
  const serviceById = new Map(req.services.map((s) => [s.id, s]));
  let stopReason: string | undefined;

  for (let i = 0; i < req.cases.length; i++) {
    const tc = req.cases[i];
    const result = run.results[i];
    const finish = (outcome: CaseResult['outcome'], reason?: string) => {
      result.outcome = outcome;
      result.reason = reason;
      run.summary = summarize(run.results, Date.now() - started);
    };

    if (!tc.enabled) {
      finish('skipped', 'Disabled.');
      continue;
    }
    const opt = req.options?.[i];
    if (opt?.skip) {
      finish('skipped', opt.skipReason ?? 'Skipped in the workflow.');
      continue;
    }
    if (signal.aborted) {
      finish('notRun', 'Run was cancelled before this case started.');
      continue;
    }
    if (stopReason) {
      finish('notRun', stopReason);
      continue;
    }
    if (cycles.has(tc.id)) {
      finish('blocked', 'Dependency cycle detected.');
      continue;
    }
    const depProblem = tc.dependsOn
      .map((d) => {
        const idx = order.get(d);
        const name = req.cases.find((c) => c.id === d)?.name ?? d;
        if (idx === undefined) return `Prerequisite "${name}" is not part of this run.`;
        if (idx > i) return `Prerequisite "${name}" is ordered after this case.`;
        const o = run.results[idx].outcome;
        return o === 'passed' ? undefined : `Prerequisite "${name}" did not pass (${o}).`;
      })
      .find(Boolean);
    if (depProblem) {
      finish('blocked', depProblem);
      continue;
    }
    const problems = validateCase(tc);
    if (problems.length) {
      finish('blocked', problems.join(' '));
      continue;
    }

    const svc = serviceById.get(tc.serviceId);
    const op = svc?.operations.find((o) => o.id === tc.operationId);
    if (!svc || !op) {
      finish('blocked', 'The service or operation for this case is no longer available.');
      continue;
    }
    const base = req.endpointOverrides?.[svc.id] || req.environment?.endpoints[svc.id] || svc.endpoints[0] || op.requests[0]?.endpoint || '';
    if (!base) {
      finish('blocked', 'No endpoint is configured for this service. Set one in Environments.');
      continue;
    }

    const missing = new Set<string>();
    // Values for this case only (test data, random data, data entered at run time); values extracted from responses
    // still go into the run-wide `vars`. Variables passed from a response are never replaced.
    const caseVars = new Map(vars);
    const passed = passedVariableNames(req.cases, tc.id);
    const targeted = req.cases.flatMap((c) => c.extract.filter((x) => x.targetCaseId === tc.id).map((x) => x.name));
    // A missing targeted extraction must not fall back to another step's value or the environment.
    for (const name of targeted) caseVars.delete(name);
    for (const [name, value] of scoped.get(tc.id) ?? []) caseVars.set(name, value);
    const own = caseVariables(tc, passed);
    let unattendedNote = '';
    const keepSecret = (k: string, v: string) => {
      if (SENSITIVE_VARIABLE.test(k) && v && !env.secrets.includes(v)) env.secrets.push(v);
    };
    if (opt?.data === 'random') {
      // Credentials and sessions keep their test-data or environment value; everything else gets a random value.
      for (const [k, v] of Object.entries(opt.variables ?? {})) if (!passed.has(k) && SENSITIVE_VARIABLE.test(k)) {
        caseVars.set(k, v);
        keepSecret(k, v);
      }
      for (const v of own) if (!v.sensitive) caseVars.set(v.name, randomVariableValue(v.name, v.type === 'number'));
    } else {
      for (const [k, v] of Object.entries(opt?.variables ?? {})) {
        if (passed.has(k)) continue;
        caseVars.set(k, v);
        keepSecret(k, v);
      }
      // "Run time": the test data is used when given; otherwise the user is asked (attended runs only).
      if (opt?.data === 'prompt' && !Object.keys(opt.variables ?? {}).length && own.length) {
        if (req.interactive === false) {
          unattendedNote = ` “${tc.name}” is set to “Run time”, but nobody can enter data in a workflow that starts at a set time: add test data for ${tc.testCaseId ?? 'this case'} or the value to the environment.`;
        } else {
          const shown = own.map((v) => ({ name: v.name, value: maskText(caseVars.get(v.name) ?? '', env.secrets), sensitive: v.sensitive }));
          run.pendingInput = { caseIndex: i, caseName: tc.name, testCaseId: tc.testCaseId, variables: shown };
          const values = await waitForInput(run, signal);
          if (signal.aborted) {
            finish('notRun', 'Run was cancelled while waiting for data.');
            continue;
          }
          if (values === null) {
            finish('skipped', 'Skipped by the user: no data was entered at run time.');
            continue;
          }
          // Masked values that come back unchanged keep the real value; only the case's own variables can be set.
          for (const s of shown) {
            const v = values[s.name];
            if (v === undefined || v === s.value) continue;
            if (v === '') caseVars.delete(s.name);
            else {
              caseVars.set(s.name, v);
              keepSecret(s.name, v);
            }
          }
        }
      }
    }
    const method = svc.protocol === 'SOAP' ? 'POST' : (tc.method ?? op.method ?? 'GET').toUpperCase();
    const pathTemplate = svc.protocol === 'REST' ? (tc.path ?? op.path ?? '') : '';
    const url = substitute(joinUrl(base, fillPathParams(pathTemplate, caseVars, missing)), caseVars, missing);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(tc.headers)) headers[k] = substitute(v, caseVars, missing);
    const prepared = opt && Object.keys(opt.fields).length ? applyFields(tc.body, opt.fields).body : tc.body;
    const body = substitute(prepared, caseVars, missing);
    if (missing.size) {
      const why = (n: string) => {
        const src = req.cases.findIndex((c) => c.extract.some((x) => x.name === n && (targeted.includes(n) ? x.targetCaseId === tc.id : c.enabled && !x.targetCaseId)));
        if (src >= 0) {
          const from = `“${req.cases[src].name}”`;
          const part = req.cases[src].extract.find((x) => x.name === n && (!x.targetCaseId || x.targetCaseId === tc.id))?.from ?? 'response';
          if (src >= i) return `${n} (passed from the ${part} of ${from}, which ${src === i ? `is this case itself — its ${part} is read after its variables are filled in` : 'runs after this case'})`;
          return `${n} (passed from the ${part} of ${from}, which did not provide it: ${run.results[src].outcome === 'passed' ? `not found in the ${part}` : `it ${run.results[src].outcome === 'failed' ? 'failed' : `is ${run.results[src].outcome}`}`}; check the source case and extraction path)`;
        }
        return env.unavailable.has(n) ? `${n} (${env.unavailable.get(n)})` : n;
      };
      const passedOnly = [...missing].every((n) => passed.has(n));
      finish('blocked', `Unresolved variable(s): ${[...missing].map(why).join(', ')}.${unattendedNote || (passedOnly ? '' : ' Provide a value in the test data, at run time or in the environment.')}`);
      continue;
    }
    const lower = Object.fromEntries(Object.keys(headers).map((k) => [k.toLowerCase(), k]));
    if (svc.protocol === 'SOAP') {
      const action = op.soapAction ?? '';
      if (svc.soapVersion === '1.2') {
        if (!lower['content-type']) headers['Content-Type'] = `application/soap+xml;charset=UTF-8${action ? `;action="${action}"` : ''}`;
      } else {
        if (!lower['content-type']) headers['Content-Type'] = 'text/xml;charset=UTF-8';
        if (!lower['soapaction']) headers['SOAPAction'] = `"${action}"`;
      }
    } else if (body && !lower['content-type']) headers['Content-Type'] = 'application/json';
    const correlationId = randomUUID();
    headers['X-Correlation-ID'] = correlationId;

    result.correlationId = correlationId;
    result.startedAt = new Date().toISOString();
    result.request = { method, url: maskText(url, env.secrets), headers: maskHeaders(headers, env.secrets), body: maskText(body, env.secrets) };
    result.outcome = 'notRun';
    // Values taken from the request are known before it is sent, so later cases get them even if the call fails.
    const requestProblems = extract(tc, { body, headers }, vars, scoped, 'request', caseVars);
    const keepExtractedSecrets = () => {
      // Values extracted under sensitive names (tokens, sessions, …) are masked in later requests too.
      for (const x of tc.extract) {
        const v = (x.targetCaseId ? scoped.get(x.targetCaseId) : vars)?.get(x.name);
        if (v && SENSITIVE_VARIABLE.test(x.name) && !env.secrets.includes(v)) env.secrets.push(v);
      }
    };
    keepExtractedSecrets();
    const t0 = performance.now();
    try {
      const res = await safeFetch(url, { method, headers, body: body || undefined, signal });
      const durationMs = Math.round(performance.now() - t0);
      result.durationMs = durationMs;
      result.finishedAt = new Date().toISOString();
      result.response = { status: res.status, headers: maskHeaders(res.headers, env.secrets), body: maskText(res.body, env.secrets), truncated: res.truncated };
      result.assertions = tc.assertions.map((a) => evaluate(a, { status: res.status, body: res.body, durationMs })).map((a) => ({ ...a, message: maskText(a.message, env.secrets) }));
      const extractionProblems = [...requestProblems, ...extract(tc, res, vars, scoped, 'response')];
      keepExtractedSecrets();
      const failedAssertions = result.assertions.filter((a) => !a.passed);
      if (failedAssertions.length) finish('failed', `${failedAssertions.length} of ${result.assertions.length} assertion(s) failed.`);
      else if (extractionProblems.length) finish('error', maskText(extractionProblems.join(' '), env.secrets));
      else finish('passed');
    } catch (err) {
      result.durationMs = Math.round(performance.now() - t0);
      result.finishedAt = new Date().toISOString();
      if (signal.aborted) finish('cancelled', 'Cancelled while the request was in progress; the request may already have been processed by the service.');
      else {
        const e = err as Error & { cause?: { code?: string } };
        const reason = e.name === 'TimeoutError' ? 'Request timed out.' : `${e.message}${e.cause?.code ? ` (${e.cause.code})` : ''}`;
        finish('error', maskText(reason, env.secrets));
      }
    }
    const finalOutcome = result.outcome as CaseResult['outcome'];
    if (req.failurePolicy === 'stop' && (finalOutcome === 'failed' || finalOutcome === 'error')) {
      stopReason = `Not run: the run stopped after "${tc.name}" ${finalOutcome === 'failed' ? 'failed' : 'had an error'}.`;
    }
  }
  run.status = signal.aborted ? 'cancelled' : 'completed';
  run.finishedAt = new Date().toISOString();
  run.summary = summarize(run.results, Date.now() - started);
}
