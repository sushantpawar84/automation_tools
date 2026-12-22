/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { TestCase, WorkflowStep } from './types.ts';

/** Readable ids shown to the user and used as keys in test-data files: TC001 for test cases, WF001 for workflows. */
export type IdPrefix = 'TC' | 'WF';

export const TEST_CASE_ID = /^TC\d{3,}$/;
export const WORKFLOW_ID = /^WF\d{3,}$/;

export const formatId = (prefix: IdPrefix, n: number) => `${prefix}${String(n).padStart(3, '0')}`;

/** The highest number used by ids with the given prefix (0 when none). */
export function highestId(ids: Iterable<string | undefined>, prefix: IdPrefix): number {
  const re = prefix === 'TC' ? TEST_CASE_ID : WORKFLOW_ID;
  let max = 0;
  for (const id of ids) if (id && re.test(id)) max = Math.max(max, Number(id.slice(2)));
  return max;
}

/**
 * Gives every case without a valid test-case id, or whose id is already used by an earlier case of the list, the next
 * free id from `next`. Returns the same array when nothing changed.
 */
export function numberTestCases(cases: TestCase[], next: () => string): TestCase[] {
  const seen = new Set<string>();
  let changed = false;
  const out = cases.map((c) => {
    if (c.testCaseId && TEST_CASE_ID.test(c.testCaseId) && !seen.has(c.testCaseId)) {
      seen.add(c.testCaseId);
      return c;
    }
    changed = true;
    let id = next();
    while (seen.has(id)) id = next();
    seen.add(id);
    return { ...c, testCaseId: id };
  });
  return changed ? out : cases;
}

/**
 * Makes test-case ids unique within a workflow. A case loaded twice (same test-case file and case) keeps one id in every
 * step; a different case that uses an id already taken by another step gets a new one. Returns the same array when
 * nothing changed.
 */
export function numberWorkflowSteps(steps: WorkflowStep[], next: () => string): WorkflowStep[] {
  const byKey = new Map<string, string>();
  const owner = new Map<string, string>();
  let changed = false;
  const out = steps.map((s) => {
    let stepChanged = false;
    const cases = s.cases.map((c) => {
      const key = `${s.testCaseFile}#${c.id}`;
      const known = byKey.get(key);
      let id = c.testCaseId && TEST_CASE_ID.test(c.testCaseId) && (owner.get(c.testCaseId) ?? key) === key ? c.testCaseId : undefined;
      if (known && id !== known) id = known;
      if (!id) {
        do id = next();
        while (owner.has(id));
      }
      byKey.set(key, id);
      owner.set(id, key);
      if (id === c.testCaseId) return c;
      stepChanged = true;
      return { ...c, testCaseId: id };
    });
    if (!stepChanged) return s;
    changed = true;
    return { ...s, cases };
  });
  return changed ? out : steps;
}
