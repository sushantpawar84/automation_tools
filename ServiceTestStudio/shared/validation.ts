/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { TestCase } from './types.ts';

/** Returns blocking problems for a case, or an empty list if it may be sent. Shared by the UI and the runner. */
export function validateCase(tc: TestCase): string[] {
  const p: string[] = [];
  if (tc.status !== 'ready') p.push('Draft: review the case and mark it ready before running.');
  p.push(...readinessProblems(tc));
  return p;
}

/** Problems that prevent a case from being marked ready. */
export function readinessProblems(tc: TestCase): string[] {
  const p: string[] = [];
  if (!tc.name.trim()) p.push('A name is required.');
  if (!tc.operationId) p.push('An operation must be selected.');
  if (tc.assertions.length === 0) p.push('No assertions are defined, so the result could not be judged.');
  for (const a of tc.assertions) {
    const pathTypes = ['jsonPathEquals', 'xmlElementEquals'];
    const noExpected = ['soapFaultAbsent', 'soapFaultPresent', ...pathTypes];
    if (!noExpected.includes(a.type) && !(a.expected ?? '').trim()) p.push(`Assertion "${a.type}" needs an expected value.`);
    if (pathTypes.includes(a.type) && !(a.path ?? '').trim()) p.push(`Assertion "${a.type}" needs a path.`);
    if ((a.type === 'statusCode' || a.type === 'maxResponseTimeMs') && (a.expected ?? '').trim() && !/^\d+$/.test((a.expected ?? '').trim())) {
      p.push(`Assertion "${a.type}" expects a whole number.`);
    }
  }
  for (const x of tc.extract) if (!x.name.trim() || !x.path.trim()) p.push('Every extraction needs a variable name and a path.');
  return p;
}
