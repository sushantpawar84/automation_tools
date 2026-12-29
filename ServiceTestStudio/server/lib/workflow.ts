/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import { placeholderNames, readTestData, testDataFields, testDataValues, workflowTarget } from '../../shared/testData.ts';
import type { CaseDataMode, Environment, Run, Service, TestCase, TestDataFile, Workflow, WorkflowCaseOptions, WorkflowPlan } from '../../shared/types.ts';
import { startRun } from './runner.ts';
import { projects, ValidationError } from './store.ts';
import { normalizeCases } from './testCaseFile.ts';

const VAR_NAME = /^[A-Za-z_][\w.-]{0,99}$/;
const SOURCES = new Set(['jsonPath', 'xmlElement', 'header', 'variable']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Checks test data (user format or the studio's own form) against a workflow; throws a ValidationError listing every mapping problem. */
export function checkTestData(w: Pick<Workflow, 'id' | 'name' | 'steps' | 'variables'>, input: unknown, fileName?: string): TestDataFile {
  const { data, errors } = readTestData(input, workflowTarget(w), fileName);
  if (!data) throw new ValidationError(`The test data does not match the workflow “${w.name}”: ${errors.join(' ')}`);
  return data;
}

/** Names the kind of a JSON file that is not a workflow, so opening it gives a precise message. */
function notAWorkflow(w: Record<string, unknown>): string | undefined {
  if (w.kind === 'sts-test-data' || (w.testCases && typeof w.testCases === 'object')) return 'This is a test-data file, not a workflow file. Upload it with “⬆ Upload test data…” in the Test data panel instead.';
  const keys = Object.keys(w);
  if (keys.length && keys.every((k) => /^WF\d{3,}$/.test(k))) return `This is a test-data file for workflow(s) ${keys.join(', ')}, not a workflow file. Open the workflow, then upload this file with “⬆ Upload test data…” in its Test data panel.`;
  if (w.kind === undefined && !('steps' in w) && Array.isArray(w.cases) && typeof w.serviceId === 'string') {
    const n = (w.cases as unknown[]).length;
    return `This is a test-case file${typeof w.serviceName === 'string' ? ` of the service “${w.serviceName}”` : ''} (${n} test case(s)), not a workflow file. Open it on the Test cases page, or add it to a workflow: create or open a workflow, add a step and use “Load test-case file for step …”.`;
  }
  return undefined;
}

/** Checks and normalises a workflow (sent by the UI or loaded from a workflow file). */
export function validateWorkflow(input: unknown): Workflow {
  const w = input as (Partial<Workflow> & { kind?: string }) | undefined;
  if (!w || typeof w !== 'object' || Array.isArray(w)) throw new ValidationError('Not a valid workflow file.');
  const other = notAWorkflow(w as Record<string, unknown>);
  if (other) throw new ValidationError(other);
  if (w.kind !== undefined && w.kind !== 'sts-workflow') throw new ValidationError('Not a valid workflow file.');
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
      // Older files may say "asIs" (as saved): it is the same as "Run time" (test data when given, otherwise asked).
      const data: CaseDataMode = o?.data === 'random' ? 'random' : 'prompt';
      if (data !== 'prompt' || o?.skip === true) options[id] = { data, skip: o?.skip === true };
    }
    const libraryId = str(s.libraryId, 200).trim();
    return { id: stepId, serviceId, ...(libraryId ? { libraryId } : {}), testCaseFile: str(s.testCaseFile, 200).trim() || `Step ${n} test cases`, cases, caseIds, options };
  });
  const destinations = new Map<string, Array<string | undefined>>();
  const variables = (Array.isArray(w.variables) ? w.variables : []).map((v, i) => {
    const vname = str(v?.name, 100).trim();
    if (!VAR_NAME.test(vname)) throw new ValidationError(`Variable ${i + 1}: "${vname}" is not a valid name (letters, digits, "_", "-", "."; must not start with a digit).`);
    const stepId = str(v.stepId, 40);
    const step = steps.find((s) => s.id === stepId);
    if (!step) throw new ValidationError(`Variable "${vname}": choose the step it is taken from.`);
    const caseId = str(v.caseId, 200);
    if (!step.caseIds.includes(caseId)) throw new ValidationError(`Variable "${vname}": choose a selected test case of step ${steps.indexOf(step) + 1}.`);
    let destination: { toStepId: string; toCaseId: string } | undefined;
    if (v.toStepId !== undefined || v.toCaseId !== undefined) {
      const toStepId = str(v.toStepId, 40);
      const toCaseId = str(v.toCaseId, 200);
      const target = steps.find((s) => s.id === toStepId);
      if (!target) throw new ValidationError(`Variable "${vname}": choose the destination step, or select "All later cases".`);
      if (!target.caseIds.includes(toCaseId)) throw new ValidationError(`Variable "${vname}": choose a selected destination test case of step ${steps.indexOf(target) + 1}.`);
      const sourceIndex = steps.indexOf(step);
      const targetIndex = steps.indexOf(target);
      if (targetIndex < sourceIndex || (targetIndex === sourceIndex && target.caseIds.indexOf(toCaseId) <= step.caseIds.indexOf(caseId))) {
        throw new ValidationError(`Variable "${vname}": the destination must run after the source. Choose a later step or test case.`);
      }
      if (!placeholderNames(target.cases.find((c) => c.id === toCaseId)!).includes(vname)) {
        throw new ValidationError(`Variable "${vname}": the destination request has no \${${vname}} placeholder. Add it to the destination request or change the variable name.`);
      }
      destination = { toStepId, toCaseId };
    }
    const key = destination ? JSON.stringify([destination.toStepId, destination.toCaseId]) : undefined;
    const previous = destinations.get(vname) ?? [];
    if (previous.length && (key === undefined || previous.includes(undefined) || previous.includes(key))) {
      throw new ValidationError(`Variable "${vname}" is defined twice for overlapping destinations. Choose different destination steps/test cases or use different names.`);
    }
    destinations.set(vname, [...previous, key]);
    if (!SOURCES.has(String(v.source))) throw new ValidationError(`Variable "${vname}": choose where the value is read from.`);
    const path = str(v.path, 500).trim();
    const from: 'request' | 'response' = v.from === 'request' ? 'request' : 'response';
    if (v.source === 'variable') {
      if (from !== 'request') throw new ValidationError(`Variable "${vname}": “Read from: Variable” reads a \${variable} of the request, so “Value from” must be “Request”.`);
      if (!path) throw new ValidationError(`Variable "${vname}": choose the request variable to read.`);
      const tc = step.cases.find((c) => c.id === caseId)!;
      if (!placeholderNames(tc).includes(path)) throw new ValidationError(`Variable "${vname}": the request of “${tc.name}” has no \${${path}} variable.`);
    }
    if (!path) throw new ValidationError(`Variable "${vname}": enter the JSON path, XML element or header name to read.`);
    return { id: str(v.id, 40) || randomUUID().slice(0, 8), name: vname, stepId, caseId, ...destination, from, source: v.source as Workflow['variables'][number]['source'], path };
  });
  const out: Workflow = { kind: 'sts-workflow', schemaVersion: 1, id: str(w.id, 40) || `WF-${randomUUID().slice(0, 8)}`, name, description: str(w.description, 2000), steps, variables, updatedAt: new Date().toISOString() };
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
      for (const v of w.variables) if (v.stepId === step.id && v.caseId === c.id) extract.push({
        name: v.name, source: v.source, path: v.path, from: v.from ?? 'response',
        ...(v.toStepId ? { targetCaseId: `w${w.steps.findIndex((s) => s.id === v.toStepId) + 1}-${v.toCaseId}` } : {}),
      });
      plan.cases.push({ ...c, serviceId: step.serviceId, id: prefix + c.id, name: `Step ${n} · ${c.name}`, dependsOn: c.dependsOn.map((d) => remapDep(c, d)), extract });
      plan.stepOfCase.push(n);
      const o = step.options?.[c.id];
      plan.options.push({ data: o?.data === 'random' ? 'random' : 'prompt', skip: o?.skip === true, fields: testDataFields(testData, c.id, n), variables: testDataValues(testData, c.id, n) });
    }
    for (const c of selected) planned.set(`${step.testCaseFile}#${c.id}`, prefix + c.id);
    plan.steps.push({ id: step.id, serviceName: svc?.name ?? step.serviceId, testCaseFile: step.testCaseFile, caseCount: selected.length });
  }
  if (plan.cases.length === 0 && plan.errors.length === 0) plan.errors.push('The workflow has no test cases to run.');
  // A value passed from a response is never asked for, so warn when it cannot be available before the case that uses it.
  const runs = plan.cases.map((c, i) => c.enabled && !plan.options[i].skip);
  plan.cases.forEach((c, i) => {
    if (!runs[i]) return;
    for (const name of placeholderNames(c)) {
      const sources = plan.cases.map((x, j) => (runs[j] && x.extract.some((e) => e.name === name && (!e.targetCaseId || e.targetCaseId === c.id)) ? j : -1)).filter((j) => j >= 0);
      if (!sources.length || sources.some((j) => j < i)) continue;
      const src = plan.cases[sources[0]];
      const part = src.extract.find((e) => e.name === name)?.from === 'request' ? 'request' : 'response';
      plan.warnings.push(`${c.name} uses \${${name}}, which is passed from the ${part} of “${src.name}”${sources[0] === i ? ` — the same case, whose ${part} is read only after its own variables are filled in` : ', which runs later'}. It will be blocked: take the value from a case that runs earlier.`);
    }
  });
  return plan;
}

export interface WorkflowRunOptions {
  workflow: Workflow;
  testData?: TestDataFile;
  environment?: Environment;
  runtimeVariables: Record<string, string>;
  failurePolicy: 'stop' | 'continue';
  unsaved: boolean;
  /** Started at a set time: nobody can enter data, so "Run time" cases without test data do not pause. */
  unattended?: boolean;
}

/** Plans and starts a workflow run; throws a ValidationError when the workflow cannot run. */
export async function startWorkflowRun(o: WorkflowRunOptions): Promise<Run> {
  const plan = await planWorkflow(o.workflow, o.testData);
  if (plan.errors.length) throw new ValidationError(`The workflow cannot run: ${plan.errors.join(' ')}`);
  return startRun({
    cases: plan.cases,
    services: plan.services,
    options: plan.options,
    interactive: !o.unattended,
    environment: o.environment,
    runtimeVariables: { ...(o.testData?.variables ?? {}), ...o.runtimeVariables },
    failurePolicy: o.failurePolicy,
    testCaseFile: `Workflow “${o.workflow.name}”`,
    unsavedSnapshot: o.unsaved,
    workflowName: o.workflow.name,
    testDataName: o.testData ? (o.testData.fileName ?? 'test data') : undefined,
  });
}
