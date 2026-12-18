/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import { applyFields, listFields, randomizeBody } from '../../shared/requestFields.ts';
import type { Assertion, AssertionResult, CaseResult, CaseRunOptions, Environment, Run, Service, TestCase } from '../../shared/types.ts';
import { summarize } from '../../shared/summary.ts';
import { validateCase } from '../../shared/validation.ts';
import { SENSITIVE_VARIABLE } from '../../shared/variables.ts';
import { safeFetch } from './http.ts';
import { parseXml, findDescendant, text, elements, localName } from './xml.ts';
import { currentUserId } from './context.ts';
import { runs as runStore } from './store.ts';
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
}

type InputResolver = (values: Record<string, string> | null) => void;
const active = new Map<string, { run: Run; controller: AbortController; ownerId: string; input?: InputResolver }>();

const SENSITIVE_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|.*token.*|.*secret.*|.*password.*)$/i;
const SENSITIVE_FIELDS = ['password', 'passwd', 'pwd', 'pin', 'ssn', 'secret', 'token', 'accesstoken', 'apikey', 'passphrase', 'cvv', 'cardnumber', 'accountnumber', 'securityanswer'];
const VAR_PATTERN = /\$\{(?:#[^#}]*#)?([A-Za-z_][\w.-]*)\}/g;

/** Masks credentials and common sensitive fields in recorded request/response text. */
export function maskText(input: string, secrets: string[]): string {
  let out = input;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join('****');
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

/**
 * Resolves variables for a run: run-time values override environment values; "env:NAME" values are read from
 * the server process environment. Secrets and sensitive run-time values are collected for masking.
 */
function resolveEnvironment(env: Environment | undefined, runtime: Record<string, string> = {}): { vars: Map<string, string>; secrets: string[]; unavailable: Map<string, string> } {
  const vars = new Map<string, string>();
  const secrets: string[] = [];
  const unavailable = new Map<string, string>();
  for (const [k, v] of Object.entries(env?.variables ?? {})) {
    if (Object.hasOwn(runtime, k)) continue;
    if (v.startsWith('env:')) {
      const value = process.env[v.slice(4)];
      if (value === undefined) unavailable.set(k, `server environment variable ${v.slice(4)} is not set`);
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

function extract(tc: TestCase, res: { body: string; headers: Record<string, string> }, vars: Map<string, string>): string[] {
  const problems: string[] = [];
  for (const x of tc.extract) {
    let value: string | undefined;
    if (x.source === 'header') value = res.headers[x.path.toLowerCase()];
    else if (x.source === 'xmlElement') value = xmlElementText(res.body, x.path);
    else {
      try {
        const v = jsonPath(JSON.parse(res.body), x.path);
        value = v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
      } catch {
        value = undefined;
      }
    }
    if (value === undefined) problems.push(`Could not extract "${x.name}" from ${x.source} "${x.path}".`);
    else vars.set(x.name, value);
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

export function startRun(req: RunRequest): Run {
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
  active.set(id, { run, controller, ownerId });
  // Persist before removing from memory so status polls never see a gap between the two.
  void execute(run, req, controller.signal).finally(async () => {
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
      finish('skipped', 'Skipped in the workflow.');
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
    const method = svc.protocol === 'SOAP' ? 'POST' : (tc.method ?? op.method ?? 'GET').toUpperCase();
    const pathTemplate = svc.protocol === 'REST' ? (tc.path ?? op.path ?? '') : '';
    const url = substitute(joinUrl(base, fillPathParams(pathTemplate, vars, missing)), vars, missing);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(tc.headers)) headers[k] = substitute(v, vars, missing);
    let prepared = opt?.data === 'random' ? randomizeBody(tc.body) : tc.body;
    if (opt && Object.keys(opt.fields).length) prepared = applyFields(prepared, opt.fields).body;
    const bodyMissing = new Set<string>();
    let body = substitute(prepared, vars, bodyMissing);
    if (opt?.data === 'prompt') {
      const shown = listFields(body).map((f) => ({ path: f.path, value: maskText(f.value, env.secrets) }));
      run.pendingInput = { caseIndex: i, caseName: tc.name, fields: shown };
      const values = await waitForInput(run, signal);
      if (signal.aborted) {
        finish('notRun', 'Run was cancelled while waiting for data.');
        continue;
      }
      if (values === null) {
        finish('skipped', 'Skipped by the user: no data was entered at run time.');
        continue;
      }
      // Masked values that come back unchanged keep the real value.
      const changed = Object.fromEntries(Object.entries(values).filter(([p, v]) => shown.find((f) => f.path === p)?.value !== v));
      body = applyFields(body, changed).body;
      bodyMissing.clear();
      for (const m of body.matchAll(VAR_PATTERN)) if (!vars.has(m[1])) bodyMissing.add(m[1]);
    }
    for (const n of bodyMissing) missing.add(n);
    if (missing.size) {
      finish('blocked', `Unresolved variable(s): ${[...missing].map((n) => (env.unavailable.has(n) ? `${n} (${env.unavailable.get(n)})` : n)).join(', ')}. Provide a value when starting the run or in the environment.`);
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
    const t0 = performance.now();
    try {
      const res = await safeFetch(url, { method, headers, body: body || undefined, signal });
      const durationMs = Math.round(performance.now() - t0);
      result.durationMs = durationMs;
      result.finishedAt = new Date().toISOString();
      result.response = { status: res.status, headers: maskHeaders(res.headers, env.secrets), body: maskText(res.body, env.secrets), truncated: res.truncated };
      result.assertions = tc.assertions.map((a) => evaluate(a, { status: res.status, body: res.body, durationMs }));
      const extractionProblems = extract(tc, res, vars);
      const failedAssertions = result.assertions.filter((a) => !a.passed);
      if (failedAssertions.length) finish('failed', `${failedAssertions.length} of ${result.assertions.length} assertion(s) failed.`);
      else if (extractionProblems.length) finish('error', extractionProblems.join(' '));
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
