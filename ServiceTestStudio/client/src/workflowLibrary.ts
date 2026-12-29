/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { TestCase, Workflow } from '../../shared/types.ts';

interface CaseSource {
  id: string;
  name: string;
  serviceId: string;
  cases: TestCase[];
}

/** Refreshes saved Studio cases, never working edits or workflow-specific selections and mappings. */
export function syncWorkflowLibrary(workflow: Workflow, items: readonly CaseSource[]): { workflow: Workflow; warnings: string[] } {
  const warnings: string[] = [];
  let changed = false;
  const steps = workflow.steps.map((step, index) => {
    let item = items.find((x) => x.id === step.libraryId && x.serviceId === step.serviceId);
    if (!item && !step.libraryId) {
      // Older workflows have no link. Only an unambiguous same-set match can adopt one.
      const matches = items.filter((x) => x.serviceId === step.serviceId && x.name === step.testCaseFile
        && step.cases.length > 0 && step.cases.every((c) => x.cases.some((source) => source.id === c.id)));
      if (matches.length === 1) item = matches[0];
    }
    if (!item) return step;
    const old = new Map(step.cases.map((c) => [c.id, c]));
    const sourceIds = new Set(item.cases.map((c) => c.id));
    const missing = step.cases.filter((c) => !sourceIds.has(c.id));
    if (missing.length) warnings.push(`Step ${index + 1}: ${missing.map((c) => `"${c.name}"`).join(', ')} no longer exist in Studio Library "${item.name}". Their workflow copies and mappings were kept. Restore them in the library or remove them from this workflow explicitly.`);
    const cases = [
      ...item.cases.map((c) => {
        const previous = old.get(c.id);
        // Workflow-local readable ids may differ from the library's ids; attached test data uses them.
        return previous?.testCaseId ? { ...c, testCaseId: previous.testCaseId } : c;
      }),
      ...missing,
    ];
    if (step.libraryId === item.id && step.testCaseFile === item.name && JSON.stringify(cases) === JSON.stringify(step.cases)) return step;
    changed = true;
    return { ...step, libraryId: item.id, testCaseFile: item.name, cases };
  });
  return { workflow: changed ? { ...workflow, steps } : workflow, warnings };
}
