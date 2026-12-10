/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Run } from '../../shared/types.ts';
import { formatPassRate, OUTCOME_LABELS, OUTCOME_ORDER } from '../../shared/summary.ts';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const COLORS: Record<string, string> = {
  passed: '#1a7f37',
  failed: '#cf222e',
  error: '#bc4c00',
  blocked: '#8250df',
  skipped: '#6e7781',
  cancelled: '#9a6700',
  notRun: '#afb8c1',
};

/** Self-contained, escaped HTML report (no scripts) suitable for sharing. Sensitive values are already masked in the run. */
export function renderHtmlReport(run: Run): string {
  const s = run.summary;
  const counts = OUTCOME_ORDER.map((o) => ({ o, n: s[o] as number })).filter((x) => x.n > 0);
  const total = s.selected || 1;
  let x = 0;
  const bar = counts
    .map(({ o, n }) => {
      const w = (n / total) * 600;
      const rect = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="28" fill="${COLORS[o]}"><title>${esc(OUTCOME_LABELS[o])}: ${n}</title></rect>`;
      x += w;
      return rect;
    })
    .join('');
  const rows = run.results
    .map(
      (r) => `<tr><td>${r.order}</td><td>${esc(r.name)}</td><td>${esc(r.serviceName)}</td><td>${esc(r.operationName)}</td><td class="o-${r.outcome}">${esc(OUTCOME_LABELS[r.outcome])}</td><td>${r.durationMs ?? ''}</td><td>${esc(r.reason ?? '')}${r.assertions
        .filter((a) => !a.passed)
        .map((a) => `<div>✗ ${esc(a.type)}: ${esc(a.message)}</div>`)
        .join('')}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test run ${esc(run.id)}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:24px;color:#1f2328}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d0d7de;padding:6px;text-align:left;vertical-align:top}th{background:#f6f8fa}
${Object.entries(COLORS).map(([k, c]) => `.o-${k}{color:${c};font-weight:600}`).join('')}.legend span{margin-right:16px}</style></head><body>
<h1>Test run report</h1>
<p><strong>Run:</strong> ${esc(run.id)} &nbsp; <strong>Status:</strong> ${esc(run.status)} &nbsp; <strong>Environment:</strong> ${esc(run.environmentName)}<br>
<strong>Test-case file:</strong> ${esc(run.testCaseFile)}${run.unsavedSnapshot ? ' (unsaved snapshot)' : ''} &nbsp; <strong>Started:</strong> ${esc(run.startedAt)} &nbsp; <strong>Finished:</strong> ${esc(run.finishedAt ?? '')}<br>
<strong>Services:</strong> ${esc(run.serviceNames.join(', '))} &nbsp; <strong>Failure policy:</strong> ${esc(run.failurePolicy)}</p>
<h2>Summary</h2>
<p>Selected ${s.selected} · Executed ${s.executed} · Pass rate ${esc(formatPassRate(s.passRate))} (passed ÷ executed) · Duration ${s.durationMs} ms</p>
<svg width="600" height="28" role="img" aria-label="Outcome distribution">${bar}</svg>
<p class="legend">${OUTCOME_ORDER.map((o) => `<span class="o-${o}">${esc(OUTCOME_LABELS[o])}: ${s[o]}</span>`).join('')}</p>
<h2>Results in execution order</h2>
<table><thead><tr><th>#</th><th>Test case</th><th>Service</th><th>Operation</th><th>Outcome</th><th>ms</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`;
}
