/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { listFields } from './requestFields.ts';
import type { TestCase, TestDataCase, TestDataFile, Workflow } from './types.ts';
import { runVariables } from './variables.ts';

export interface TestDataTarget {
  type: TestDataFile['target']['type'];
  name: string;
  /** The cases the data may address; `step` is the workflow step number (absent for test-case files). */
  entries: Array<{ step?: number; tc: TestCase }>;
  /** Run-time variable names the cases use. */
  variables: string[];
}

const label = (t: TestDataFile['target']) => (t.type === 'workflow' ? `workflow “${t.name}”` : `test-case file “${t.name}”`);
const caseLabel = (step: number | undefined, name: string) => (step ? `Step ${step} · “${name}”` : `“${name}”`);

/** A test-data file pre-filled with the current request values of every case, ready to be edited and uploaded. */
export function testDataTemplate(target: TestDataTarget): TestDataFile {
  return {
    kind: 'sts-test-data',
    schemaVersion: 1,
    target: { type: target.type, name: target.name },
    variables: Object.fromEntries(target.variables.map((v) => [v, ''])),
    cases: target.entries.map(({ step, tc }) => ({
      ...(step ? { step } : {}),
      caseId: tc.id,
      case: tc.name,
      fields: Object.fromEntries(listFields(tc.body).map((f) => [f.path, f.value])),
    })),
  };
}

function text(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

/**
 * Checks that uploaded test data maps onto the target: same target, every case exists (by step and id),
 * every field exists in that case's request, and every variable is used. Returns all problems found.
 */
export function validateTestData(input: unknown, target: TestDataTarget, fileName?: string): { data?: TestDataFile; errors: string[] } {
  const d = input as Partial<TestDataFile> | undefined;
  if (!d || typeof d !== 'object' || d.kind !== 'sts-test-data' || d.schemaVersion !== 1) {
    return { errors: ['This is not a Service Test Studio test-data file. Download the template, fill in the values and upload that file.'] };
  }
  const errors: string[] = [];
  const t = d.target;
  const expected = { type: target.type, name: target.name };
  if (!t || typeof t !== 'object' || (t.type !== 'workflow' && t.type !== 'testcases') || typeof t.name !== 'string') {
    errors.push('The file does not say which workflow or test-case file it belongs to ("target" is missing).');
  } else if (t.type !== target.type) {
    errors.push(`This test data was made for the ${label(t)}, not for the ${label(expected)}.`);
  } else if (target.type === 'workflow' && t.name.trim().toLowerCase() !== target.name.trim().toLowerCase()) {
    errors.push(`This test data was made for the ${label(t)}, but the open workflow is “${target.name}”. Download the template of this workflow.`);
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
      cases.push({ ...(step ? { step } : {}), caseId: entry.tc.id, case: entry.tc.name, fields });
    });
  }
  if (errors.length) return { errors };
  return { data: { kind: 'sts-test-data', schemaVersion: 1, fileName, target: expected, variables, cases }, errors };
}

/** Field values of one case from validated test data. */
export function testDataFields(data: TestDataFile | undefined, caseId: string, step?: number): Record<string, string> {
  return data?.cases.find((c) => c.caseId === caseId && c.step === step)?.fields ?? {};
}

/** The selected cases of a workflow (by step) and the run-time variables they need, for templates and validation. */
export function workflowTarget(w: Pick<Workflow, 'name' | 'steps' | 'variables'>): TestDataTarget {
  const entries: TestDataTarget['entries'] = [];
  const withExtracts: TestCase[] = [];
  w.steps.forEach((s, i) => {
    for (const tc of s.cases.filter((c) => s.caseIds.includes(c.id))) {
      entries.push({ step: i + 1, tc });
      const extra = w.variables.filter((v) => v.stepId === s.id && v.caseId === tc.id).map((v) => ({ name: v.name, source: v.source, path: v.path }));
      withExtracts.push({ ...tc, extract: [...tc.extract, ...extra] });
    }
  });
  return { type: 'workflow', name: w.name, entries, variables: runVariables(withExtracts.filter((c) => c.enabled)).map((v) => v.name) };
}

/** Enabled cases of a test-case file and the run-time variables they need. */
export function testCasesTarget(name: string, cases: TestCase[]): TestDataTarget {
  return { type: 'testcases', name, entries: cases.map((tc) => ({ tc })), variables: runVariables(cases.filter((c) => c.enabled)).map((v) => v.name) };
}
