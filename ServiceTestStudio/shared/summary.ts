/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { CaseResult, Outcome, RunSummary } from './types.ts';

/** Each case contributes exactly one terminal outcome; "executed" means a request was attempted. */
export function summarize(results: CaseResult[], durationMs: number): RunSummary {
  const count = (o: Outcome) => results.filter((r) => r.outcome === o).length;
  const passed = count('passed');
  const executed = results.filter((r) => r.request !== undefined).length;
  return {
    selected: results.length,
    executed,
    passed,
    failed: count('failed'),
    error: count('error'),
    skipped: count('skipped'),
    blocked: count('blocked'),
    cancelled: count('cancelled'),
    notRun: count('notRun'),
    passRate: executed === 0 ? null : passed / executed,
    durationMs,
  };
}

export function formatPassRate(rate: number | null): string {
  return rate === null ? 'N/A' : `${Math.round(rate * 1000) / 10}%`;
}

export const OUTCOME_LABELS: Record<Outcome, string> = {
  passed: 'Passed',
  failed: 'Failed',
  error: 'Error',
  skipped: 'Skipped',
  blocked: 'Blocked',
  cancelled: 'Cancelled',
  notRun: 'Not run',
};

export const OUTCOME_ORDER: Outcome[] = ['passed', 'failed', 'error', 'blocked', 'skipped', 'cancelled', 'notRun'];

/** HTTP methods that may change server state; SOAP requests are treated as potentially state-changing. */
export function isPotentiallyStateChanging(method: string | undefined, protocol: 'SOAP' | 'REST'): boolean {
  if (protocol === 'SOAP') return true;
  return !['GET', 'HEAD', 'OPTIONS'].includes((method ?? 'GET').toUpperCase());
}
