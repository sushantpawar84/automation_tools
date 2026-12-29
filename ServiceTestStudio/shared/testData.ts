/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { TEST_CASE_ID, WORKFLOW_ID } from './ids.ts';
import { listFields } from './requestFields.ts';
import type { TestCase, TestDataCase, TestDataFile, Workflow } from './types.ts';
import { passedVariableNames, promptVariables, SENSITIVE_VARIABLE, VARIABLE_PATTERN } from './variables.ts';

export interface TestDataTarget {
  type: TestDataFile['target']['type'];
  name: string;
  /** Workflow id (WF001, …) for workflows. */
  id?: string;
  /**
   * The cases the data may address; `step` is the workflow step number (absent for test-case files). `data` is how a
   * workflow case gets its values: `prompt` (Run time: from the test data), `random` (never in test data) or `skip`.
   */
  entries: Array<{ step?: number; tc: TestCase; data?: CaseDataNeed; passed?: string[] }>;
  /** Run-time variable names the cases use. */
  variables: string[];
  /** Variables passed from the request or response of a case of the target; they are never part of test data. */
  passed: string[];
}

export type CaseDataNeed = 'prompt' | 'random' | 'skip';

const label = (t: TestDataFile['target']) => (t.type === 'workflow' ? `workflow “${t.name}”` : `test-case file “${t.name}”`);
const caseLabel = (step: number | undefined, name: string) => (step ? `Step ${step} · “${name}”` : `“${name}”`);

/** `number`: the placeholder stands unquoted in a JSON request, so the value must be a number or true/false. */
export type DataType = 'number' | 'text';

/** One variable of a test case: a `${name}` placeholder, filled from the value at the same position in the test data. */
export interface CaseVariable {
  name: string;
  type: DataType;
  sensitive: boolean;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const BOOLEAN = /^(true|false)$/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names of the `${name}` placeholders (and REST `{name}` path parameters) of a case, in order of first appearance. */
export function placeholderNames(tc: Pick<TestCase, 'path' | 'headers' | 'body'>): string[] {
  const names: string[] = [];
  const add = (n: string) => void (names.includes(n) || names.push(n));
  const path = tc.path ?? '';
  for (const m of path.matchAll(/\$\{(?:#[^#}]*#)?([A-Za-z_][\w.-]*)\}|\{([A-Za-z_][\w.-]*)\}/g)) add(m[1] ?? m[2]);
  for (const [k, v] of Object.entries(tc.headers ?? {})) for (const t of [k, v]) for (const m of t.matchAll(VARIABLE_PATTERN)) add(m[1]);
  for (const m of (tc.body ?? '').matchAll(VARIABLE_PATTERN)) add(m[1]);
  return names;
}

/**
 * The variables of a test case, in the order their values are given in test data: its distinct `${name}` placeholders
 * in the REST path, headers and body, in order of first appearance. Names in `supplied` (values an earlier case of the
 * run extracts from its response) are left out, because the run fills them itself.
 */
export function caseVariables(tc: TestCase, supplied: ReadonlySet<string> = new Set()): CaseVariable[] {
  const body = tc.body.trim();
  const json = body.startsWith('{') || body.startsWith('[');
  return placeholderNames(tc)
    .filter((n) => !supplied.has(n))
    .map((name) => {
      const bare = json && new RegExp(`(^|[:\\[,]\\s*)\\$\\{(?:#[^#}]*#)?${escapeRe(name)}\\}\\s*(?=[,}\\]]|$)`).test(body);
      return { name, type: bare ? 'number' : 'text', sensitive: SENSITIVE_VARIABLE.test(name) };
    });
}

/** The case with its placeholders replaced by the given values (used to see which run-time variables are still needed). */
export function withVariableValues<T extends Pick<TestCase, 'path' | 'headers' | 'body'>>(tc: T, values: Record<string, string> | undefined): T {
  if (!values || !Object.keys(values).length) return tc;
  const fill = (s: string) => s.replace(VARIABLE_PATTERN, (m, n: string) => (Object.hasOwn(values, n) ? values[n] : m));
  const path = tc.path?.replace(/\$\{(?:#[^#}]*#)?([A-Za-z_][\w.-]*)\}|\{([A-Za-z_][\w.-]*)\}/g, (m, a?: string, b?: string) => (Object.hasOwn(values, a ?? b ?? '') ? values[(a ?? b)!] : m));
  return { ...tc, path, headers: Object.fromEntries(Object.entries(tc.headers ?? {}).map(([k, v]) => [k, fill(v)])), body: fill(tc.body) };
}

/** A case of the target addressed by its test-case id; in workflows the same case may run in several steps. */
export interface DataCase {
  testCaseId: string;
  tc: TestCase;
  steps: number[];
  variables: CaseVariable[];
  /**
   * What the test data must hold for the case: `required` (a Run-time workflow case with variables), `random` (set to
   * Random data in every step it runs: no test data), `skipped` (skipped in every step) or `optional`.
   */
  need: 'required' | 'random' | 'skipped' | 'optional';
}

function dataNeed(type: TestDataTarget['type'], modes: Array<CaseDataNeed | undefined>, variables: number): DataCase['need'] {
  if (type !== 'workflow') return 'optional';
  if (modes.includes('prompt') || modes.includes(undefined)) return variables ? 'required' : 'optional';
  return modes.includes('random') ? 'random' : 'skipped';
}

/**
 * The cases of the target grouped by test-case id, with the variables each takes (values passed from a response by any
 * case of the target are excluded); ids shared by different cases are reported as conflicts.
 */
export function dataCases(target: TestDataTarget): { cases: DataCase[]; conflicts: string[]; unnumbered: string[] } {
  const byId = new Map<string, DataCase>();
  const conflicts: string[] = [];
  const unnumbered: string[] = [];
  const modes = new Map<string, Array<CaseDataNeed | undefined>>();
  for (const { step, tc, data, passed } of target.entries) {
    const supplied = new Set(passed ?? target.passed);
    if (!tc.testCaseId) {
      unnumbered.push(caseLabel(step, tc.name));
      continue;
    }
    const known = byId.get(tc.testCaseId);
    modes.set(tc.testCaseId, [...(modes.get(tc.testCaseId) ?? []), data]);
    if (!known) {
      byId.set(tc.testCaseId, { testCaseId: tc.testCaseId, tc, steps: step ? [step] : [], variables: caseVariables(tc, supplied), need: 'optional' });
      continue;
    }
    if (known.tc.id !== tc.id || known.tc.body !== tc.body) {
      conflicts.push(`${tc.testCaseId} is used by two different test cases (${caseLabel(known.steps[0], known.tc.name)} and ${caseLabel(step, tc.name)}), so its data cannot be mapped. Load the step again so the case gets its own id.`);
    } else {
      if (step) known.steps.push(step);
      const needed = new Set([...known.variables.map((v) => v.name), ...caseVariables(tc, supplied).map((v) => v.name)]);
      known.variables = caseVariables(tc).filter((v) => needed.has(v.name));
    }
  }
  const cases = [...byId.values()].map((c) => ({ ...c, need: dataNeed(target.type, modes.get(c.testCaseId) ?? [], c.variables.length) }));
  return { cases, conflicts, unnumbered };
}

/**
 * A test-data file with one empty value per variable of every case that takes test data (not Random data), in the user format:
 * {"testCases": {"TC001": [...]}} for test cases, {"WF001": {"TC001": [...]}} for a workflow.
 */
export function testDataTemplate(target: TestDataTarget): Record<string, Record<string, Array<string | number>>> {
  const section = Object.fromEntries(dataCases(target).cases.filter((c) => c.need !== 'random').map((c) => [c.testCaseId, c.variables.map((v) => (v.type === 'number' ? 0 : ''))]));
  return target.type === 'workflow' ? { [target.id || 'WF001']: section } : { testCases: section };
}

const describeValue = (v: unknown) => (typeof v === 'string' ? `“${v.length > 40 ? `${v.slice(0, 40)}…` : v}” (text)` : Array.isArray(v) ? 'a list' : v === null ? 'null' : typeof v === 'object' ? 'an object' : `${String(v)} (${typeof v})`);

/** Checks one value against its variable; returns the value as text, or the reason it does not fit. */
function checkValue(value: unknown, v: CaseVariable): { value: string } | { error: string } {
  if (value === null || value === undefined || typeof value === 'object') return { error: `must be a single value (text, a number or true/false), but it is ${describeValue(value)}` };
  if (v.type === 'number') {
    if (typeof value === 'number' && Number.isFinite(value)) return { value: String(value) };
    if (typeof value === 'boolean') return { value: String(value) };
    if (typeof value === 'string' && (NUMBER.test(value.trim()) || BOOLEAN.test(value.trim()))) return { value: value.trim() };
    return { error: `must be a number or true/false (it stands without quotes in the JSON request), but it is ${describeValue(value)}` };
  }
  return { value: String(value) };
}

/** Outcome of checking a test-data file, per test case and overall. */
export interface TestDataCheck {
  /** Set when the data maps without errors. */
  data?: TestDataFile;
  errors: string[];
  warnings: string[];
  /** One row per test case of the target, plus one per unknown test-case id in the file. */
  report: Array<{ testCaseId: string; name: string; steps: number[]; status: 'ok' | 'error' | 'noData' | 'unknown' | 'random' | 'skipped'; values: number; expected: number; problems: string[] }>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const formatHint = (target: TestDataTarget) =>
  target.type === 'workflow' ? `{"${target.id || 'WF001'}": {"TC001": ["value 1", "value 2"]}}` : '{"testCases": {"TC001": ["value 1", "value 2"]}}';

/**
 * Reads test data written by the user and maps it onto the target: for test cases {"testCases": {"TC001": [values]}},
 * for a workflow {"WF001": {"TC001": [values]}} (other workflows in the file are ignored). The values of a case map in
 * order onto its variables (see caseVariables); counts and types are checked and every problem names the test-case id.
 * Data already in the studio's own form (kind "sts-test-data") is checked with validateTestData.
 */
export function readTestData(input: unknown, target: TestDataTarget, fileName?: string): TestDataCheck {
  if (isObject(input) && input.kind === 'sts-test-data') {
    const r = validateTestData(input, target, fileName);
    return { ...r, warnings: [], report: [] };
  }
  const fail = (error: string): TestDataCheck => ({ errors: [error], warnings: [], report: [] });
  if (!isObject(input)) return fail(`The test data must be a JSON object like ${formatHint(target)}.`);

  let section: unknown;
  const warnings: string[] = [];
  if (target.type === 'testcases') {
    if (!('testCases' in input)) {
      const wf = Object.keys(input).filter((k) => WORKFLOW_ID.test(k));
      return fail(wf.length ? `This is workflow test data (${wf.join(', ')}). Test data for test cases must look like ${formatHint(target)}.` : `"testCases" is missing. The file must look like ${formatHint(target)}.`);
    }
    section = input.testCases;
    const extra = Object.keys(input).filter((k) => k !== 'testCases');
    if (extra.length) warnings.push(`Ignored: ${extra.map((k) => `"${k}"`).join(', ')} (only "testCases" is read).`);
  } else {
    if ('testCases' in input) return fail(`This is test data for test cases ("testCases"). Test data for a workflow is keyed by the workflow id: ${formatHint(target)}.`);
    const wf = Object.keys(input);
    if (!target.id || !(target.id in input)) {
      return fail(`The file has no data for the workflow ${target.id ?? ''} (“${target.name}”).${wf.length ? ` It contains: ${wf.join(', ')}.` : ' It is empty.'} Use the workflow id as the key: ${formatHint(target)}.`);
    }
    section = input[target.id];
    const bad = wf.filter((k) => !WORKFLOW_ID.test(k));
    if (bad.length) warnings.push(`Ignored: ${bad.map((k) => `"${k}"`).join(', ')} — not a workflow id (WF001, …).`);
    const others = wf.filter((k) => k !== target.id && WORKFLOW_ID.test(k));
    if (others.length) warnings.push(`Data for the other workflow(s) ${others.join(', ')} is ignored.`);
  }
  if (!isObject(section)) return fail(`${target.type === 'workflow' ? `"${target.id}"` : '"testCases"'} must be an object of test-case ids and value lists: ${formatHint(target)}.`);

  const { cases, conflicts, unnumbered } = dataCases(target);
  const errors: string[] = [...conflicts];
  if (unnumbered.length) warnings.push(`${unnumbered.join(', ')} ha${unnumbered.length > 1 ? 've' : 's'} no test-case id and cannot get data.`);
  const report: TestDataCheck['report'] = [];
  const mapped: TestDataCase[] = [];
  const where = target.type === 'workflow' ? `the workflow ${target.id} (“${target.name}”)` : `“${target.name}”`;

  for (const [key, values] of Object.entries(section)) {
    const c = cases.find((x) => x.testCaseId === key);
    if (!c) {
      const problem = TEST_CASE_ID.test(key)
        ? `${key}: there is no test case with this id in ${where}.${cases.length ? ` Test-case ids: ${cases.map((x) => x.testCaseId).join(', ')}.` : ''}`
        : `“${key}” is not a test-case id. Use the ids shown in the data layout (TC001, …).`;
      errors.push(problem);
      report.push({ testCaseId: key, name: '—', steps: [], status: 'unknown', values: Array.isArray(values) ? values.length : 0, expected: 0, problems: [problem] });
    }
  }
  for (const c of cases) {
    const who = `${c.testCaseId} (“${c.tc.name}”${c.steps.length ? `, step ${c.steps.join(', ')}` : ''})`;
    const row = { testCaseId: c.testCaseId, name: c.tc.name, steps: c.steps, values: 0, expected: c.need === 'random' ? 0 : c.variables.length, problems: [] as string[] };
    const stepWord = c.steps.length > 1 ? `steps ${c.steps.join(', ')}` : `step ${c.steps.join(', ')}`;
    if (c.need === 'random') {
      // Random data fills the case's variables on every run, so the file must not give values for it.
      if (!Object.hasOwn(section, c.testCaseId)) report.push({ ...row, status: 'random' });
      else {
        const problem = `${who}: its Request data is “Random data” in ${stepWord}, so it takes no test data. Remove "${c.testCaseId}" from the file, or set its Request data to “Run time”.`;
        errors.push(problem);
        report.push({ ...row, status: 'error', values: Array.isArray(section[c.testCaseId]) ? (section[c.testCaseId] as unknown[]).length : 0, problems: [problem] });
      }
      continue;
    }
    if (!Object.hasOwn(section, c.testCaseId)) {
      if (c.need === 'required') {
        const list = c.variables.map((v, i) => `${i + 1}. \${${v.name}}`).join(', ');
        const problem = `${who}: no data in the file. Its Request data is “Run time” in ${stepWord}, so the file must give its ${c.variables.length} value(s) in this order: ${list}. Add "${c.testCaseId}": [${c.variables.map((v) => `"<${v.name}>"`).join(', ')}], or set its Request data to “Random data”.`;
        errors.push(problem);
        report.push({ ...row, status: 'error', problems: [problem] });
      } else report.push({ ...row, status: c.need === 'skipped' ? 'skipped' : c.variables.length ? 'noData' : 'ok' });
      continue;
    }
    const values = section[c.testCaseId];
    const problems: string[] = [];
    const vars: Record<string, string> = {};
    const example = `"${c.testCaseId}": [${c.variables.map((v) => `"<${v.name}>"`).join(', ')}]`;
    if (!Array.isArray(values)) problems.push(`${who}: the data must be a list of values in square brackets, e.g. ${example}.`);
    else {
      row.values = values.length;
      if (values.length !== c.variables.length) {
        const list = c.variables.map((v, i) => `${i + 1}. \${${v.name}}`).join(', ');
        problems.push(
          c.variables.length === 0
            ? `${who}: ${values.length} value(s) given, but the test case has no variables (no \${name} placeholders); use [].`
            : `${who}: ${values.length} value(s) given, but the test case has ${c.variables.length} variable(s) — ${values.length < c.variables.length ? 'too few' : 'too many'}. Give exactly ${c.variables.length} value(s) in this order: ${list}.`,
        );
      } else {
        values.forEach((value, i) => {
          const v = c.variables[i];
          const r = checkValue(value, v);
          if ('error' in r) problems.push(`${who}: value ${i + 1} for \${${v.name}} ${r.error}.`);
          else vars[v.name] = r.value;
        });
      }
    }
    errors.push(...problems);
    report.push({ ...row, status: problems.length ? 'error' : 'ok', problems });
    if (!problems.length) for (const step of c.steps.length ? c.steps : [undefined]) {
      const entry = target.entries.find((e) => e.step === step && e.tc.id === c.tc.id)!;
      const supplied = new Set(entry.passed ?? target.passed);
      mapped.push({ ...(step ? { step } : {}), caseId: c.tc.id, testCaseId: c.testCaseId, case: c.tc.name, fields: {}, values: Object.fromEntries(Object.entries(vars).filter(([name]) => !supplied.has(name))) });
    }
  }
  const missing = report.filter((r) => r.status === 'noData' && r.expected > 0);
  if (missing.length) warnings.push(`No data for ${missing.map((r) => r.testCaseId).join(', ')}: ${missing.length > 1 ? 'their variables come' : 'its variables come'} from the environment or are asked for when the run starts.`);
  if (errors.length) return { errors, warnings, report };
  const order = new Map(target.entries.map((e, i) => [`${e.step ?? ''}#${e.tc.id}`, i]));
  mapped.sort((a, b) => (order.get(`${a.step ?? ''}#${a.caseId}`) ?? 0) - (order.get(`${b.step ?? ''}#${b.caseId}`) ?? 0));
  return {
    data: { kind: 'sts-test-data', schemaVersion: 1, fileName, target: { type: target.type, name: target.name, ...(target.id ? { id: target.id } : {}) }, variables: {}, cases: mapped },
    errors: [],
    warnings,
    report,
  };
}

/** Outcome of checking one data file against several workflows (the Run workflow list). */
export interface WorkflowsDataCheck {
  /** Per workflow id of the list: the mapped data (when its section is valid). */
  data: Record<string, TestDataFile>;
  /** Per workflow id of the list: the check of its section, or `missing` when the file has no section for it. */
  perWorkflow: Array<{ id: string; name: string; status: 'ok' | 'error' | 'missing'; check?: TestDataCheck }>;
  /** Every problem, each starting with the workflow id. */
  errors: string[];
  warnings: string[];
}

/**
 * Checks a data file {"WF001": {...}, "WF002": {...}} against every workflow of a list. Each workflow is checked
 * against its own section; a workflow without a section keeps its saved data (or asks at run time); sections for
 * workflows that are not in the list are reported and ignored.
 */
export function readWorkflowsTestData(input: unknown, targets: TestDataTarget[], fileName?: string): WorkflowsDataCheck {
  const out: WorkflowsDataCheck = { data: {}, perWorkflow: [], errors: [], warnings: [] };
  if (!isObject(input)) {
    out.errors.push('The test data must be a JSON object keyed by workflow id, e.g. {"WF001": {"TC001": ["value 1"]}, "WF002": {...}}.');
    return out;
  }
  if ('testCases' in input) {
    out.errors.push('This is test data for test cases ("testCases"). Test data for workflows is keyed by workflow id: {"WF001": {"TC001": [...]}}.');
    return out;
  }
  const unique = targets.filter((t, i) => t.id && targets.findIndex((x) => x.id === t.id) === i);
  for (const t of unique) {
    if (!Object.hasOwn(input, t.id!)) {
      out.perWorkflow.push({ id: t.id!, name: t.name, status: 'missing' });
      continue;
    }
    const check = readTestData({ [t.id!]: input[t.id!] }, t, fileName);
    out.perWorkflow.push({ id: t.id!, name: t.name, status: check.data ? 'ok' : 'error', check });
    if (check.data) out.data[t.id!] = check.data;
    out.errors.push(...check.errors.map((e) => `${t.id} (“${t.name}”): ${e}`));
    out.warnings.push(...check.warnings.map((w) => `${t.id}: ${w}`));
  }
  const listed = new Set(unique.map((t) => t.id));
  const others = Object.keys(input).filter((k) => !listed.has(k));
  const notIds = others.filter((k) => !WORKFLOW_ID.test(k));
  if (notIds.length) out.errors.push(`${notIds.map((k) => `“${k}”`).join(', ')} ${notIds.length > 1 ? 'are not workflow ids' : 'is not a workflow id'} (WF001, …).`);
  const extra = others.filter((k) => WORKFLOW_ID.test(k));
  if (extra.length) out.warnings.push(`Data for ${extra.join(', ')} is ignored: ${extra.length > 1 ? 'these workflows are' : 'this workflow is'} not in the list.`);
  const missing = out.perWorkflow.filter((p) => p.status === 'missing');
  if (missing.length && missing.length < unique.length) out.warnings.push(`No data for ${missing.map((m) => m.id).join(', ')}: ${missing.length > 1 ? 'they use' : 'it uses'} the test data saved with the workflow, or asks at run time.`);
  if (unique.length && missing.length === unique.length) out.errors.push(`The file has no data for ${unique.length > 1 ? 'any of the workflows' : 'the workflow'} ${unique.map((t) => t.id).join(', ')}.${Object.keys(input).length ? ` It contains: ${Object.keys(input).join(', ')}.` : ' It is empty.'}`);
  return out;
}

function text(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

/**
 * Checks test data in the studio's own form (kept with a workflow, sent to the server) against the target: same target,
 * every case exists (by step and id), every field exists in that case's request, and every variable is used.
 */
export function validateTestData(input: unknown, target: TestDataTarget, fileName?: string): { data?: TestDataFile; errors: string[] } {
  const d = input as Partial<TestDataFile> | undefined;
  if (!d || typeof d !== 'object' || d.kind !== 'sts-test-data' || d.schemaVersion !== 1) {
    return { errors: [`This is not test data the studio can read. Write it as ${formatHint(target)}.`] };
  }
  const errors: string[] = [];
  const t = d.target;
  const expected = { type: target.type, name: target.name, ...(target.id ? { id: target.id } : {}) };
  if (!t || typeof t !== 'object' || (t.type !== 'workflow' && t.type !== 'testcases') || typeof t.name !== 'string') {
    errors.push('The file does not say which workflow or test-case file it belongs to ("target" is missing).');
  } else if (t.type !== target.type) {
    errors.push(`This test data was made for the ${label(t)}, not for the ${label(expected)}.`);
  } else if (target.type === 'workflow' && t.id && target.id ? t.id !== target.id : target.type === 'workflow' && t.name.trim().toLowerCase() !== target.name.trim().toLowerCase()) {
    errors.push(`This test data was made for the ${label(t)}${t.id ? ` (${t.id})` : ''}, but the open workflow is “${target.name}”${target.id ? ` (${target.id})` : ''}. Upload the test data of this workflow.`);
  }

  const variables: Record<string, string> = {};
  if (d.variables !== undefined && (typeof d.variables !== 'object' || d.variables === null || Array.isArray(d.variables))) errors.push('"variables" must be an object of name/value pairs.');
  else {
    for (const [k, v] of Object.entries(d.variables ?? {})) {
      const value = text(v);
      if (!target.variables.includes(k)) errors.push(`Variable “${k}” is not used by the ${label(expected)}.${target.variables.length ? ` Variables used: ${target.variables.join(', ')}.` : ''}`);
      else if (value === undefined) errors.push(`Variable “${k}” must be text.`);
      else if (value !== '') variables[k] = value;
    }
  }

  const cases: TestDataCase[] = [];
  if (!Array.isArray(d.cases)) errors.push('"cases" must be a list.');
  else {
    const seen = new Set<string>();
    d.cases.forEach((c, i) => {
      const where = `Entry ${i + 1}`;
      if (!c || typeof c !== 'object') return void errors.push(`${where} is not an object.`);
      const step = target.type === 'workflow' ? Number(c.step) : undefined;
      if (target.type === 'workflow' && (!Number.isInteger(step) || step! < 1)) return void errors.push(`${where} (“${c.case ?? c.caseId}”): "step" must be the workflow step number.`);
      const entry = target.entries.find((e) => e.step === step && e.tc.id === c.caseId);
      // Kept data for a case that is now set to Random data no longer applies; it is left out.
      if (entry?.data === 'random') return;
      if (!entry) {
        const sameName = target.entries.filter((e) => e.tc.name === c.case && (step === undefined || e.step === step));
        return void errors.push(
          `${where}: ${step ? `step ${step} has` : 'there is'} no test case with id “${c.caseId}”${c.case ? ` (“${c.case}”)` : ''}.${sameName.length ? ' A case with that name exists but its id differs: download a new template.' : ' Download a new template for the current cases.'}`,
        );
      }
      const key = `${step ?? ''}#${c.caseId}`;
      if (seen.has(key)) return void errors.push(`${where}: ${caseLabel(step, entry.tc.name)} appears more than once.`);
      seen.add(key);
      if (c.fields !== undefined && (typeof c.fields !== 'object' || c.fields === null || Array.isArray(c.fields))) return void errors.push(`${where} (${caseLabel(step, entry.tc.name)}): "fields" must be an object of field/value pairs.`);
      const known = listFields(entry.tc.body).map((f) => f.path);
      const fields: Record<string, string> = {};
      for (const [p, v] of Object.entries(c.fields ?? {})) {
        const value = text(v);
        if (!known.includes(p)) errors.push(`${caseLabel(step, entry.tc.name)}: field “${p}” does not exist in its request.${known.length ? ` Fields: ${known.slice(0, 8).join(', ')}${known.length > 8 ? ', …' : ''}.` : ' The request has no fields.'}`);
        else if (value === undefined) errors.push(`${caseLabel(step, entry.tc.name)}: the value of “${p}” must be text, a number or true/false.`);
        else fields[p] = value;
      }
      const values: Record<string, string> = {};
      const names = placeholderNames(entry.tc);
      if (c.values !== undefined && (typeof c.values !== 'object' || c.values === null || Array.isArray(c.values))) errors.push(`${where} (${caseLabel(step, entry.tc.name)}): "values" must be an object of variable/value pairs.`);
      else {
        for (const [n, v] of Object.entries(c.values ?? {})) {
          const value = text(v);
          if (!names.includes(n)) errors.push(`${entry.tc.testCaseId ?? caseLabel(step, entry.tc.name)}: variable \${${n}} is not used by this test case.${names.length ? ` Variables: ${names.map((x) => `\${${x}}`).join(', ')}.` : ''}`);
          else if ((entry.passed ?? target.passed).includes(n)) errors.push(`${entry.tc.testCaseId ?? caseLabel(step, entry.tc.name)}: \${${n}} is passed from the request or response of another test case, so it cannot be given in test data.`);
          else if (value === undefined) errors.push(`${entry.tc.testCaseId ?? caseLabel(step, entry.tc.name)}: the value of \${${n}} must be text, a number or true/false.`);
          else values[n] = value;
        }
      }
      cases.push({ ...(step ? { step } : {}), caseId: entry.tc.id, ...(entry.tc.testCaseId ? { testCaseId: entry.tc.testCaseId } : {}), case: entry.tc.name, fields, ...(Object.keys(values).length ? { values } : {}) });
    });
  }
  if (errors.length) return { errors };
  return { data: { kind: 'sts-test-data', schemaVersion: 1, fileName, target: expected, variables, cases }, errors };
}

/** Field values of one case from validated test data. */
export function testDataFields(data: TestDataFile | undefined, caseId: string, step?: number): Record<string, string> {
  return data?.cases.find((c) => c.caseId === caseId && c.step === step)?.fields ?? {};
}

/** `${variable}` values of one case from validated test data. */
export function testDataValues(data: TestDataFile | undefined, caseId: string, step?: number): Record<string, string> {
  return data?.cases.find((c) => c.caseId === caseId && c.step === step)?.values ?? {};
}

/** The selected cases of a workflow (by step) and the run-time variables they need, for templates and validation. */
export function workflowTarget(w: Pick<Workflow, 'name' | 'steps' | 'variables'> & { id?: string }): TestDataTarget {
  const entries: TestDataTarget['entries'] = [];
  const withExtracts: TestCase[] = [];
  w.steps.forEach((s, i) => {
    for (const tc of s.cases.filter((c) => s.caseIds.includes(c.id))) {
      const extra = w.variables.filter((v) => v.stepId === s.id && v.caseId === tc.id).map((v) => ({
        name: v.name, source: v.source, path: v.path, from: v.from ?? 'response',
        ...(v.toStepId ? { targetCaseId: `w${w.steps.findIndex((step) => step.id === v.toStepId) + 1}-${v.toCaseId}` } : {}),
      }));
      const opt = s.options?.[tc.id];
      const withExtract = { ...tc, enabled: tc.enabled && !opt?.skip, extract: [...tc.extract, ...extra] };
      entries.push({ step: i + 1, tc: withExtract, data: opt?.skip || !tc.enabled ? 'skip' : opt?.data === 'random' ? 'random' : 'prompt' });
      withExtracts.push({ ...withExtract, id: `w${i + 1}-${tc.id}` });
    }
  });
  const enabled = withExtracts.filter((c) => c.enabled);
  for (const entry of entries) entry.passed = [...passedVariableNames(withExtracts, `w${entry.step}-${entry.tc.id}`)];
  const variables = [...new Set(entries.filter((e) => e.tc.enabled).flatMap((e) => caseVariables(e.tc, new Set(e.passed)).map((v) => v.name)))];
  return { type: 'workflow', name: w.name, ...(w.id ? { id: w.id } : {}), entries, variables, passed: [...passedVariableNames(enabled)] };
}

/** Enabled cases of a test-case file and the run-time variables they need. */
export function testCasesTarget(name: string, cases: TestCase[]): TestDataTarget {
  const enabled = cases.filter((c) => c.enabled);
  return { type: 'testcases', name, entries: cases.map((tc) => ({ tc })), variables: promptVariables(enabled).map((v) => v.name), passed: [...passedVariableNames(enabled)] };
}
