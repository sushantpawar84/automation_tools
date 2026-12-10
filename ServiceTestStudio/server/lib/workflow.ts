/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { Service, TestCase, Workflow, WorkflowPlan } from '../../shared/types.ts';
import { projects, testCaseFiles, ValidationError, workflows, NotFoundError } from './store.ts';

const VAR_NAME = /^[A-Za-z_][\w.-]{0,99}$/;
const SOURCES = new Set(['jsonPath', 'xmlElement', 'header']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Checks and normalises a workflow sent by the UI. */
export async function validateWorkflow(input: unknown, id?: string): Promise<Workflow> {
  const w = input as Partial<Workflow> | undefined;
  if (!w || typeof w !== 'object') throw new ValidationError('A workflow is required.');
  const name = str(w.name, 120).trim();
  if (!name) throw new ValidationError('Give the workflow a name.');
  if (!Array.isArray(w.steps) || w.steps.length === 0) throw new ValidationError('Add at least one step (test cases of a service) to the workflow.');
  if (w.steps.length > 100) throw new ValidationError('A workflow can have at most 100 steps.');
  const stepIds = new Set<string>();
  const steps = w.steps.map((s, i) => {
    const stepId = str(s?.id, 40) || randomUUID().slice(0, 8);
    if (stepIds.has(stepId)) throw new ValidationError(`Step ${i + 1} has a duplicate id.`);
    stepIds.add(stepId);
    const serviceId = str(s?.serviceId, 200);
    const testCaseFile = str(s?.testCaseFile, 200);
    if (!serviceId || !testCaseFile) throw new ValidationError(`Step ${i + 1}: choose a service and a test-case file.`);
    const caseIds = Array.isArray(s.caseIds) ? [...new Set(s.caseIds.filter((c): c is string => typeof c === 'string'))] : [];
    if (caseIds.length === 0) throw new ValidationError(`Step ${i + 1}: select at least one test case.`);
    return { id: stepId, serviceId, testCaseFile, caseIds };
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
  const wfId = id ?? randomUUID().slice(0, 8);
  const clash = (await workflows.list()).find((x) => x.id !== wfId && x.name.trim().toLowerCase() === name.toLowerCase());
  if (clash) throw new ValidationError(`A workflow named "${clash.name}" already exists.`);
  return { id: wfId, name, description: str(w.description, 2000), steps, variables, updatedAt: new Date().toISOString() };
}

/**
 * Expands a workflow into one ordered list of cases. Case ids are prefixed per step so files can share ids;
 * dependencies are remapped within their step, and workflow variables become extractions on their source case.
 */
export async function planWorkflow(w: Workflow): Promise<WorkflowPlan & { services: Service[] }> {
  const allServices = (await projects.list()).flatMap((p) => p.project.services);
  const plan: WorkflowPlan & { services: Service[] } = { workflowId: w.id, cases: [], stepOfCase: [], steps: [], errors: [], warnings: [], services: [] };
  const planned = new Map<string, string>();
  for (const [i, step] of w.steps.entries()) {
    const n = i + 1;
    const svc = allServices.find((s) => s.id === step.serviceId);
    if (!svc) plan.errors.push(`Step ${n}: the service no longer exists. Re-import it or remove the step.`);
    else if (!plan.services.includes(svc)) plan.services.push(svc);
    let fileCases: TestCase[] = [];
    try {
      const { file } = await testCaseFiles.get(step.testCaseFile);
      if (file.serviceId !== step.serviceId) plan.errors.push(`Step ${n}: “${step.testCaseFile}” now belongs to another service.`);
      fileCases = file.cases;
    } catch (err) {
      if (!(err instanceof NotFoundError || err instanceof ValidationError)) throw err;
      plan.errors.push(`Step ${n}: test-case file “${step.testCaseFile}” was not found.`);
    }
    const wanted = new Set(step.caseIds);
    const selected = fileCases.filter((c) => wanted.has(c.id));
    const missing = step.caseIds.length - selected.length;
    if (fileCases.length && missing > 0) plan.warnings.push(`Step ${n}: ${missing} selected test case(s) are no longer in “${step.testCaseFile}” and are left out.`);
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
      plan.cases.push({ ...c, id: prefix + c.id, name: `Step ${n} · ${c.name}`, dependsOn: c.dependsOn.map((d) => remapDep(c, d)), extract });
      plan.stepOfCase.push(n);
    }
    for (const c of selected) planned.set(`${step.testCaseFile}#${c.id}`, prefix + c.id);
    plan.steps.push({ id: step.id, serviceName: svc?.name ?? step.serviceId, testCaseFile: step.testCaseFile, caseCount: selected.length });
  }
  for (const v of w.variables) {
    const stepIdx = w.steps.findIndex((s) => s.id === v.stepId);
    if (stepIdx < 0) plan.errors.push(`Variable “${v.name}”: its step was removed.`);
    else if (!plan.cases.some((c) => c.id === `w${stepIdx + 1}-${v.caseId}`) && !plan.errors.some((e) => e.startsWith(`Step ${stepIdx + 1}:`))) {
      plan.warnings.push(`Variable “${v.name}”: its source test case is no longer in step ${stepIdx + 1}, so later steps will not receive it.`);
    }
  }
  if (plan.cases.length === 0 && plan.errors.length === 0) plan.errors.push('The workflow has no test cases to run.');
  return plan;
}
