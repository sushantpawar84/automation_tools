/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import type { PendingInput } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { useApp } from '../state.tsx';

interface Props {
  runId: string;
  input: PendingInput;
  /** Called once the answer was accepted by the server. */
  onAnswered: () => void;
}

/** Shown while a run waits for the data of a case set to "Enter at run time"; the run continues once the user answers. */
export function CaseInputDialog({ runId, input, onAnswered }: Props) {
  const { notify } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(input.fields.map((f) => [f.path, f.value])));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const answer = async (skip: boolean) => {
    setBusy(true);
    try {
      await api.post(`/api/runs/${runId}/input`, skip ? { skip: true } : { values });
      onAnswered();
    } catch (e) {
      notify('error', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog wide" aria-labelledby="caseinput-title" onCancel={(e) => e.preventDefault()}>
      <form method="dialog" onSubmit={(e) => { e.preventDefault(); void answer(false); }}>
        <h2 id="caseinput-title">Enter data for this test case</h2>
        <p className="dialog-body">
          The run is waiting for <strong>{input.caseName}</strong> (case {input.caseIndex + 1}). Enter the request data and send it, or skip the case. Nothing is sent until you answer.
        </p>
        {input.fields.length === 0 ? (
          <p className="muted">The request has no fields to fill in; it is sent as it is.</p>
        ) : (
          <ul className="runvars" aria-label="Request fields">
            {input.fields.map((f) => (
              <li key={f.path} className="runvar">
                <label htmlFor={`ci-${f.path}`} className="runvar-name"><code>{f.path}</code></label>
                <div className="runvar-input">
                  <input id={`ci-${f.path}`} aria-label={`Value for ${f.path}`} autoComplete="off" value={values[f.path] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.path]: e.target.value }))} />
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={() => void answer(true)}>Skip this case</button>
          <button type="submit" className="btn primary" disabled={busy}>Send request</button>
        </div>
      </form>
    </dialog>
  );
}
