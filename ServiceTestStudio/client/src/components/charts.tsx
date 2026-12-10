/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Outcome, RunSummary } from '../../../shared/types.ts';
import { OUTCOME_LABELS, OUTCOME_ORDER } from '../../../shared/summary.ts';

/** Donut chart of outcome counts; a text alternative is provided via aria-label and the accompanying table. */
export function OutcomeDonut({ summary, size = 200 }: { summary: RunSummary; size?: number }) {
  const data = OUTCOME_ORDER.map((o) => ({ o, n: summary[o] as number })).filter((d) => d.n > 0);
  const total = data.reduce((s, d) => s + d.n, 0);
  const r = 70;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const label = data.map((d) => `${OUTCOME_LABELS[d.o]} ${d.n}`).join(', ') || 'No results';
  return (
    <figure className="donut">
      <svg viewBox="0 0 200 200" width={size} height={size} role="img" aria-label={`Outcome distribution: ${label}`}>
        <circle cx="100" cy="100" r={r} fill="none" className="donut-track" strokeWidth="28" />
        {data.map((d) => {
          const len = (d.n / total) * c;
          const el = (
            <circle key={d.o} cx="100" cy="100" r={r} fill="none" className={`seg o-${d.o}`} strokeWidth="28" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform="rotate(-90 100 100)">
              <title>{`${OUTCOME_LABELS[d.o]}: ${d.n}`}</title>
            </circle>
          );
          offset += len;
          return el;
        })}
        <text x="100" y="96" textAnchor="middle" className="donut-total">{summary.selected}</text>
        <text x="100" y="120" textAnchor="middle" className="donut-caption">test cases</text>
      </svg>
      <figcaption>
        <ul className="legend">
          {OUTCOME_ORDER.map((o) => (
            <li key={o}>
              <span className={`swatch o-${o}`} aria-hidden="true" /> {OUTCOME_LABELS[o]}: <strong>{summary[o]}</strong>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

export interface StackRow {
  label: string;
  counts: Partial<Record<Outcome, number>>;
}

/** Horizontal stacked bars, one per row (e.g. service or run). */
export function StackedBars({ rows, title }: { rows: StackRow[]; title: string }) {
  return (
    <div className="stacked" role="img" aria-label={`${title}: ${rows.map((r) => `${r.label} — ${OUTCOME_ORDER.filter((o) => r.counts[o]).map((o) => `${OUTCOME_LABELS[o]} ${r.counts[o]}`).join(', ')}`).join('; ')}`}>
      {rows.map((r) => {
        const total = OUTCOME_ORDER.reduce((s, o) => s + (r.counts[o] ?? 0), 0) || 1;
        return (
          <div className="stack-row" key={r.label}>
            <div className="stack-label" title={r.label}>{r.label}</div>
            <div className="stack-bar" aria-hidden="true">
              {OUTCOME_ORDER.filter((o) => r.counts[o]).map((o) => (
                <span key={o} className={`stack-seg o-${o}`} style={{ width: `${((r.counts[o] ?? 0) / total) * 100}%` }} title={`${OUTCOME_LABELS[o]}: ${r.counts[o]}`} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
