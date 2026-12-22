/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import { randomVariableValue } from '../../../shared/randomData.ts';
import type { Environment } from '../../../shared/types.ts';
import type { RunVariable } from '../../../shared/variables.ts';
import { Badge } from './ui.tsx';

export interface VariablePromptResult {
  values: Record<string, string>;
  /** Names whose value is random data generated in the dialog (and not changed afterwards). */
  random: string[];
}

interface Row {
  name: string;
  value: string;
  skip: boolean;
  random: boolean;
}

interface Props {
  variables: RunVariable[];
  /** Variables that must be numeric (unquoted in a JSON request); their random values are numbers. */
  numeric?: ReadonlySet<string>;
  environment?: Environment;
  remembered: Record<string, string>;
  onDone: (result: VariablePromptResult | null) => void;
}

/**
 * Asks for the values of the variables used by the cases about to run. Each variable can be skipped:
 * a skipped variable falls back to the environment value, or blocks the cases that need it.
 */
export function RunVariablesDialog({ variables, numeric, environment, remembered, onDone }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const envValue = (n: string) => environment?.variables[n];
  const [rows, setRows] = useState<Row[]>(() =>
    variables.map((v) => {
      const ev = envValue(v.name);
      const plainEnv = ev !== undefined && !ev.startsWith('env:') ? ev : undefined;
      return { name: v.name, value: remembered[v.name] ?? plainEnv ?? '', skip: ev?.startsWith('env:') === true && remembered[v.name] === undefined, random: false };
    }),
  );
  const [reveal, setReveal] = useState<Set<string>>(new Set());

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // Empty values are treated as "not provided" so nothing is sent by accident.
  const provided = rows.filter((r) => !r.skip && r.value !== '').length;
  const randomRow = (r: Row): Row => ({ ...r, value: randomVariableValue(r.name, numeric?.has(r.name)), skip: false, random: true });
  // Credentials and sessions keep their value: random data for them would only make the cases fail.
  const randomAll = () => setRows((rs) => rs.map((r, i) => (variables[i].sensitive ? r : randomRow(r))));

  const submit = () => {
    const values: Record<string, string> = {};
    for (const r of rows) if (!r.skip && r.value !== '') values[r.name] = r.value;
    onDone({ values, random: rows.filter((r) => r.random && Object.hasOwn(values, r.name)).map((r) => r.name) });
  };

  return (
    <dialog ref={ref} className="dialog wide" aria-labelledby="runvars-title" onCancel={(e) => { e.preventDefault(); onDone(null); }}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h2 id="runvars-title">Run-time values</h2>
        <p className="dialog-body">
          The selected test cases use {variables.length} variable(s). Enter values for this run, use <strong>Random</strong> for random data shaped by the variable name
          (e-mail, phone, date, amount, …; <strong>Random for all</strong> leaves credentials and sessions as they are), or switch on <strong>Skip</strong> to leave a value out
          (an empty value is also left out). A value that is left out falls back to the environment; cases that still have no value are reported as blocked.
          Values entered here are used for this run only and are not saved; sensitive ones are masked in the report.
        </p>
        <ul className="runvars" aria-label="Variables">
          {variables.map((v, i) => {
            const row = rows[i];
            const ev = envValue(v.name);
            const fallback = ev === undefined ? 'Cases that need it will be blocked.' : ev.startsWith('env:') ? 'The server secret from the environment will be used.' : `The environment value will be used.`;
            const masked = v.sensitive && !reveal.has(v.name);
            return (
              <li key={v.name} className={`runvar ${row.skip ? 'skipped' : ''}`}>
                <div className="runvar-head">
                  <label htmlFor={`runvar-${v.name}`} className="runvar-name">
                    <code>{v.name}</code>
                  </label>
                  {v.sensitive && <Badge tone="warn">sensitive</Badge>}
                  {ev !== undefined && <Badge tone="info">{ev.startsWith('env:') ? 'server secret available' : `in “${environment?.name}”`}</Badge>}
                  <span className="muted runvar-used" title={v.usedBy.join('\n')}>used by {v.usedBy.length} case(s)</span>
                  <label className="skip-toggle">
                    <span className="switch">
                      <input type="checkbox" role="switch" aria-label={`Skip ${v.name}`} checked={row.skip} onChange={(e) => update(i, { skip: e.target.checked })} />
                      <span aria-hidden="true" className="slider" />
                    </span>
                    Skip
                  </label>
                </div>
                <div className="runvar-input">
                  <input
                    id={`runvar-${v.name}`}
                    aria-label={`Value for ${v.name}`}
                    type={masked ? 'password' : 'text'}
                    autoComplete="off"
                    value={row.value}
                    disabled={row.skip}
                    placeholder={row.skip ? 'Skipped' : 'Enter a value'}
                    onChange={(e) => update(i, { value: e.target.value, random: false })}
                  />
                  <button type="button" className="btn small secondary" aria-label={`Random data for ${v.name}`} title="Fill with random data (click again for a new value)" onClick={() => update(i, randomRow(row))}>
                    <span aria-hidden="true">🎲 </span>Random
                  </button>
                  {v.sensitive && (
                    <button type="button" className="btn small secondary" aria-pressed={reveal.has(v.name)} disabled={row.skip} onClick={() => setReveal((r) => { const n = new Set(r); if (n.has(v.name)) n.delete(v.name); else n.add(v.name); return n; })}>
                      {reveal.has(v.name) ? 'Hide' : 'Show'}
                    </button>
                  )}
                </div>
                {row.skip ? <small className="muted">Skipped — {fallback}</small> : row.value === '' ? <small className="muted">No value entered — {fallback}</small> : row.random ? <small className="muted">Random data — click Random again for a new value, or type over it.</small> : null}
              </li>
            );
          })}
        </ul>
        <div className="actions">
          <button type="button" className="btn secondary" onClick={() => onDone(null)}>Cancel</button>
          <button type="button" className="btn secondary" onClick={randomAll}>
            <span aria-hidden="true">🎲 </span>Random for all
          </button>
          <button type="button" className="btn secondary" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, skip: true })))}>Skip all</button>
          <button type="submit" className="btn primary">Continue with {provided} value(s)</button>
        </div>
      </form>
    </dialog>
  );
}
