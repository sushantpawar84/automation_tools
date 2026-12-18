/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import { testDataFields, validateTestData, workflowTarget } from '../../shared/testData.ts';
import type { CaseDataMode, Service, TestCase, TestDataFile, Workflow, WorkflowCaseOptions, WorkflowPlan } from '../../shared/types.ts';
import { projects, ValidationError } from './store.ts';
import { normalizeCases } from './testCaseFile.ts';

const VAR_NAME = /^[A-Za-z_][\w.-]{0,99}$/;
const SOURCES = new Set(['jsonPath', 'xmlElement', 'header']);
const MODES = new Set<CaseDataMode>(['asIs', 'random', 'prompt']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Checks test data against a workflow; throws a ValidationError listing every mapping problem. */
export function checkTestData(w: Pick<Workflow, 'name' | 'steps' | 'variables'>, input: unknown, fileName?: string): TestDataFile {
  const { data, errors } = validateTestData(input, workflowTarget(w), fileName);
  if (!data) throw new ValidationError(`The test data does not match the workflow “${w.name}”: ${errors.join(' ')}`);
  return data;
}

/** Checks and normalises a workflow (sent by the UI or loaded from a workflow file). */
export function validateWorkflow(input: unknown): Workflow {
  const w = input as (Partial<Workflow> & { kind?: string }) | undefined;
  if (!w || typeof w !== 'object' || Array.isArray(w)) throw new ValidationError('Not a valid workflow file.');
  if (w.kind !== undefined && w.kind !== 'sts-workflow') throw new ValidationError(w.kind === 'sts-test-data' ? 'This is a test-data file, not a workflow file.' : 'Not a valid workflow file.');
  const name = str(w.name, 120).trim();
  if (!name) throw new ValidationError('Give the workflow a name.');
  if (!Array.isArray(w.steps) || w.steps.length === 0) throw new ValidationError('Add at least one step (test cases of a service) to the workflow.');
  if (w.steps.length > 100) throw new ValidationError('A workflow can have at most 100 steps.');
  const stepIds = new Set<string>();
  const steps = w.steps.map((s, i) => {
    const n = i + 1;
    const stepId = str(s?.id, 40) || randomUUID().slice(0, 8);
    if (stepIds.has(stepId)) throw new ValidationError(`Step ${n} has a duplicate id.`);
    stepIds.add(stepId);
    const serviceId = str(s?.serviceId, 200);
    if (!serviceId) throw new ValidationError(`Step ${n}: choose a service.`);
    if (!Array.isArray(s.cases) || s.cases.length === 0) throw new ValidationError(`Step ${n}: load a test-case file.`);
    const cases = normalizeCases(structuredClone(s.cases), `Step ${n}`);
    const wanted = new Set(Array.isArray(s.caseIds) ? s.caseIds.filter((c): c is string => typeof c === 'string') : []);
    const caseIds = cases.filter((c) => wanted.has(c.id)).map((c) => c.id);
    if (caseIds.length === 0) throw new ValidationError(`Step ${n}: select at least one test case.`);
    const options: Record<string, WorkflowCaseOptions> = {};
    for (const id of caseIds) {
      const o = (s.options ?? {})[id] as Partial<WorkflowCaseOptions> | undefined;
      const data = MODES.has(o?.data as CaseDataMode) ? (o!.data as CaseDataMode) : 'asIs';
      if (data !== 'asIs' || o?.skip === true) options[id] = { data, skip: o?.skip === true };
    }
    return { id: stepId, serviceId, testCaseFile: str(s.testCaseFile, 200).trim() || `Step ${n} test cases`, cases, caseIds, options };
  });
  const names = new Set<string>();
  const variables = (Array.isArray(w.variables) ? w.variables : []).map((v, i) => {
    const vname = str(v?.name, 100).trim();
    if (!VAR_NAME.test(vname)) throw new ValidationError(`Variable ${i + 1}: "${vname}" is not a valid name (letters, digits, "_", "-", "."; must not start with a digit).`);
    if (names.has(vname)) throw new ValidationError(`Variable "${vname}" is defined twice.`);
    names.add(vname);
    const stepId = str(v.stepId, 40);
    const step = steps.find((s) => s.id === stepId);
    if (!step) throw new ValidationError(`Variable "${vname}": choose the step it is taken from.`);
    const caseId = str(v.caseId, 200);
    if (!step.caseIds.includes(caseId)) throw new ValidationError(`Variable "${vname}": choose a selected test case of step ${steps.indexOf(step) + 1}.`);
    if (!SOURCES.has(String(v.source))) throw new ValidationError(`Variable "${vname}": choose where the value is read from.`);
    const path = str(v.path, 500).trim();
    if (!path) throw new ValidationError(`Variable "${vname}": enter the JSON path, XML element or header name to read.`);
    return { id: str(v.id, 40) || randomUUID().slice(0, 8), name: vname, stepId, caseId, source: v.source as Workflow['variables'][number]['source'], path };
  });
  const out: Workflow = { kind: 'sts-workflow', schemaVersion: 1, id: str(w.id, 40) || randomUUID().slice(0, 8), name, description: str(w.description, 2000), steps, variables, updatedAt: new Date().toISOString() };
  if (w.testData !== undefined && w.testData !== null) out.testData = checkTestData(out, w.testData, str(w.testData.fileName, 200) || undefined);
  return out;
}

/**
 * Expands a workflow into one ordered list of cases. Case ids are prefixed per step so files can share ids;
 * dependencies are remapped within their step, and workflow variables become extractions on their source case.
 * `testData` (validated) overrides the data attached to the workflow.
 */
export async function planWorkflow(w: Workflow, testData = w.testData): Promise<WorkflowPlan & { services: Service[] }> {
  const allServices = (await projects.list()).flatMap((p) => p.project.services);
  const plan: WorkflowPlan & { services: Service[] } = { workflowId: w.id, cases: [], stepOfCase: [], options: [], steps: [], errors: [], warnings: [], services: [] };
  const planned = new Map<string, string>();
  for (const [i, step] of w.steps.entries()) {
    const n = i + 1;
    const svc = allServices.find((s) => s.id === step.serviceId);
    if (!svc) plan.errors.push(`Step ${n}: the service no longer exists. Re-import it or remove the step.`);
    else if (!plan.services.includes(svc)) plan.services.push(svc);
    const fileCases = step.cases;
    const wanted = new Set(step.caseIds);
    const selected = fileCases.filter((c) => wanted.has(c.id));
    if (svc) {
      const ops = new Set(svc.operations.map((o) => o.id));
      const unknown = selected.filter((c) => !ops.has(c.operationId));
      if (unknown.length) plan.warnings.push(`Step ${n}: ${unknown.length} case(s) use an operation that is not in “${svc.name}” and will be blocked.`);
    }
    const prefix = `w${n}-`;
    const inFile = new Set(fileCases.map((c) => c.id));
    const chosen = new Set(selected.map((c) => c.id));
    const remapDep = (c: TestCase, d: string): string => {
      if (chosen.has(d)) return prefix + d;
      // A prerequisite run by an earlier step of the workflow (same file) satisfies the dependency.
      const earlier = planned.get(`${step.testCaseFile}#${d}`);
      if (earlier) return earlier;
      const depName = fileCases.find((x) => x.id === d)?.name ?? d;
      plan.warnings.push(`Step ${n}: “${c.name}” depends on “${depName}”, which is not run before it in this workflow, so it will be blocked.`);
      return inFile.has(d) ? prefix + d : d;
    };
    for (const c of selected) {
      const extract = [...c.extract];
      for (const v of w.variables) if (v.stepId === step.id && v.caseId === c.id) extract.push({ name: v.name, source: v.source, path: v.path });
      plan.cases.push({ ...c, serviceId: step.serviceId, id: prefix + c.id, name: `Step ${n} · ${c.name}`, dependsOn: c.dependsOn.map((d) => remapDep(c, d)), extract });
      plan.stepOfCase.push(n);
      const o = step.options?.[c.id];
      plan.options.push({ data: o?.data ?? 'asIs', skip: o?.skip === true, fields: testDataFields(testData, c.id, n) });
    }
    for (const c of selected) planned.set(`${step.testCaseFile}#${c.id}`, prefix + c.id);
    plan.steps.push({ id: step.id, serviceName: svc?.name ?? step.serviceId, testCaseFile: step.testCaseFile, caseCount: selected.length });
  }
  if (plan.cases.length === 0 && plan.errors.length === 0) plan.errors.push('The workflow has no test cases to run.');
  return plan;
}
