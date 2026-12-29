/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { TestCase } from './types.ts';

/** `${name}` or SoapUI-style `${#Scope#name}`; must match the runner's substitution pattern. */
export const VARIABLE_PATTERN = /\$\{(?:#[^#}]*#)?([A-Za-z_][\w.-]*)\}/g;

/** Names that hold credentials or session data; their values are masked in run reports. */
export const SENSITIVE_VARIABLE = /pass|pwd|pin$|secret|token|session|cookie|apikey|api_key|auth|ssokey|credential/i;

export interface RunVariable {
  name: string;
  /** Names of the cases that use the variable, in run order. */
  usedBy: string[];
  sensitive: boolean;
}

/**
 * Variables the given cases need at run time, in first-use order. Values that an earlier case in the
 * same run extracts from its response are excluded, because the run supplies them itself.
 */
export function runVariables(cases: TestCase[]): RunVariable[] {
  const found = new Map<string, RunVariable>();
  const extracted = new Set<string>();
  for (const tc of cases) {
    const texts = [tc.path ?? '', tc.body, ...Object.keys(tc.headers), ...Object.values(tc.headers)];
    const names = new Set<string>();
    for (const t of texts) for (const m of t.matchAll(VARIABLE_PATTERN)) names.add(m[1]);
    for (const m of (tc.path ?? '').matchAll(/\{([A-Za-z_][\w.-]*)\}/g)) {
      if ((tc.path ?? '')[Math.max(0, (m.index ?? 0) - 1)] !== '$') names.add(m[1]);
    }
    for (const n of names) {
      if (extracted.has(n)) continue;
      const v = found.get(n);
      if (v) v.usedBy.push(tc.name);
      else found.set(n, { name: n, usedBy: [tc.name], sensitive: SENSITIVE_VARIABLE.test(n) });
    }
    for (const x of tc.extract) if (!x.targetCaseId) extracted.add(x.name);
  }
  return [...found.values()];
}

/** Names that enabled cases take from a response (test-case extractions and workflow variables). */
export function passedVariableNames(cases: Array<Pick<TestCase, 'enabled' | 'extract'>>, targetCaseId?: string): Set<string> {
  return new Set(cases.flatMap((c) => c.extract.filter((x) => x.targetCaseId ? x.targetCaseId === targetCaseId : c.enabled).map((x) => x.name)));
}

/**
 * Variables to ask for when a run starts: those the cases use, except values passed from the response of any case of
 * the run, whatever its position (they are never asked for and never taken from test data).
 */
export function promptVariables(cases: TestCase[]): RunVariable[] {
  const found = new Map<string, RunVariable>();
  for (const tc of cases) {
    const passed = passedVariableNames(cases, tc.id);
    for (const v of runVariables([tc])) {
      if (passed.has(v.name)) continue;
      const known = found.get(v.name);
      if (known) known.usedBy.push(...v.usedBy);
      else found.set(v.name, v);
    }
  }
  return [...found.values()];
}
