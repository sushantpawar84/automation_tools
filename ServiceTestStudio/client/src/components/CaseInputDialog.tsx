/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import type { PendingInput } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { useApp } from '../state.tsx';
import { Badge } from './ui.tsx';

interface Props {
  runId: string;
  input: PendingInput;
  /** Shown in the title, e.g. the workflow id and name. */
  context?: string;
  /** Called once the answer was accepted by the server. */
  onAnswered: () => void;
}

/** Shown while a run waits for the ${variables} of a case set to "Run time"; the run continues once the user answers. */
export function CaseInputDialog({ runId, input, context, onAnswered }: Props) {
  const { notify } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(input.variables.map((v) => [v.name, v.value])));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const answer = async (skip: boolean) => {
    setBusy(true);
    try {
      await api.post(`/api/runs/${encodeURIComponent(runId)}/input`, skip ? { skip: true } : { values });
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
          {context && <><strong>{context}</strong> · </>}The run is waiting for {input.testCaseId && <code className="tc-id">{input.testCaseId}</code>} <strong>{input.caseName}</strong>, which is set to
          <strong> Run time</strong>. Enter the values of its variables and send the request, or skip the case. Values shown come from the environment; nothing is sent until you answer.
        </p>
        <ul className="runvars" aria-label="Variables">
          {input.variables.map((v) => (
            <li key={v.name} className="runvar">
              <div className="runvar-head">
                <label htmlFor={`ci-${v.name}`} className="runvar-name"><code>{`\${${v.name}}`}</code></label>
                {v.sensitive && <Badge tone="warn">sensitive</Badge>}
              </div>
              <div className="runvar-input">
                <input id={`ci-${v.name}`} aria-label={`Value for ${v.name}`} type={v.sensitive ? 'password' : 'text'} autoComplete="off" value={values[v.name] ?? ''} onChange={(e) => setValues((x) => ({ ...x, [v.name]: e.target.value }))} />
              </div>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={() => void answer(true)}>Skip this case</button>
          <button type="submit" className="btn primary" disabled={busy}>Send request</button>
        </div>
      </form>
    </dialog>
  );
}
