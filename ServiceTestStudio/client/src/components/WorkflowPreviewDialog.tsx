/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import { caseVariables } from '../../../shared/testData.ts';
import type { Run, TestDataFile, Workflow, WorkflowPlan } from '../../../shared/types.ts';
import { validateCase } from '../../../shared/validation.ts';
import { passedVariableNames } from '../../../shared/variables.ts';
import { api } from '../api.ts';
import { useApp } from '../state.tsx';
import { Badge, OutcomeBadge, ScrollRegion, Spinner } from './ui.tsx';

export const DATA_MODE_LABELS = { asIs: 'Run time', prompt: 'Run time', random: 'Random data' } as const;

interface Props {
  workflow: Workflow;
  /** Test data for this run (otherwise the data saved with the workflow). */
  testData?: TestDataFile;
  /** Shows the results of this run (live while it runs) next to the plan. */
  runId?: string;
  onClose: () => void;
}

/** Pop-up with every case of a workflow by step, how it gets its data, what will happen and (after a run) the results. */
export function WorkflowPreviewDialog({ workflow, testData, runId, onClose }: Props) {
  const { navigate } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState<WorkflowPlan>();
  const [error, setError] = useState<string>();
  const [run, setRun] = useState<Run>();

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    api.post<WorkflowPlan>('/api/workflows/plan', { workflow, testData }).then(setPlan, (e: Error) => setError(e.message));
  }, [workflow, testData]);
  useEffect(() => {
    if (!runId) return;
    let timer: number | undefined;
    const load = () =>
      api.get<Run>(`/api/runs/${encodeURIComponent(runId)}`).then((r) => {
        setRun(r);
        if (r.status === 'running') timer = window.setTimeout(load, 800);
      }, () => undefined);
    void load();
    return () => window.clearTimeout(timer);
  }, [runId]);

  return (
    <dialog ref={ref} className="dialog xwide" aria-labelledby="wfp-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="case-dialog-title">
        <h2 id="wfp-title">Workflow preview</h2>
        <span className="muted"><code className="tc-id">{workflow.id}</code> <strong>{workflow.name}</strong> · {workflow.steps.length} step(s){testData ? ` · test data “${testData.fileName ?? 'uploaded'}”` : workflow.testData ? ` · test data saved with the workflow (“${workflow.testData.fileName ?? ''}”)` : ''}</span>
        <button type="button" className="dialog-close" onClick={onClose} aria-label="Close" title="Close (Esc)" autoFocus>✕</button>
      </div>
      {error ? (
        <div className="callout warn" role="alert"><strong>The workflow cannot run</strong><p>{error}</p></div>
      ) : !plan ? <Spinner label="Preparing the preview…" /> : (
        <>
          {plan.errors.length > 0 && <div className="callout warn" role="alert"><strong>The workflow cannot run</strong><ul>{plan.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
          {plan.warnings.length > 0 && <div className="callout info"><strong>Please note</strong><ul>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
          {workflow.variables.length > 0 && (
            <p className="muted">Passed between steps: {workflow.variables.map((v) => {
              const target = workflow.steps.find((s) => s.id === v.toStepId);
              return <span key={v.id}><code>{`\${${v.name}}`}</code> (from step {workflow.steps.findIndex((s) => s.id === v.stepId) + 1}{target ? ` to step ${workflow.steps.indexOf(target) + 1}, ${target.cases.find((c) => c.id === v.toCaseId)?.name}` : ' to all later cases'}) </span>;
            })}</p>
          )}
          {run && <p>Run <strong>{run.status}</strong>: {run.summary.passed} passed, {run.summary.failed} failed, {run.summary.error} errors, {run.summary.blocked} blocked, {run.summary.skipped} skipped. <button type="button" className="link-btn" onClick={() => { onClose(); navigate('reports', run.id); }}>Open the report</button></p>}
          <ScrollRegion label="Workflow cases">
            <table className="table">
              <thead><tr><th scope="col">#</th><th scope="col">Step</th><th scope="col">Service</th><th scope="col">Test case</th><th scope="col">Request data</th><th scope="col">Expected handling</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {plan.cases.map((c, i) => {
                  const step = plan.stepOfCase[i];
                  const opt = plan.options[i];
                  const problems = c.enabled ? validateCase(c) : [];
                  const values = Object.keys(opt?.variables ?? {}).length + Object.keys(opt?.fields ?? {}).length;
                  const own = caseVariables(c, passedVariableNames(plan.cases, c.id)).length;
                  const live = run?.results[i];
                  const dataNote = opt?.data === 'random' ? 'random values' : values ? `${values} test-data value(s)` : own ? 'asked in a pop-up' : 'no variables';
                  return (
                    <tr key={c.id}>
                      <td>{i + 1}</td>
                      <td>{step}</td>
                      <td>{plan.steps[step - 1]?.serviceName}</td>
                      <td>{c.testCaseId && <code className="tc-id">{c.testCaseId}</code>} {c.name.replace(/^Step \d+ · /, '')} {c.extract.length > 0 && <Badge tone="info">sets {c.extract.map((x) => x.name).join(', ')}</Badge>}</td>
                      <td>{DATA_MODE_LABELS[opt?.data ?? 'prompt']} <small className="muted">({dataNote})</small></td>
                      <td>{!c.enabled ? <Badge tone="neutral">Will be skipped — Disabled</Badge> : opt?.skip ? <Badge tone="neutral">Will be skipped — Skip set in the workflow</Badge> : problems.length ? <Badge tone="bad">Blocked — {problems[0]}</Badge> : <Badge tone="good">Will run</Badge>}</td>
                      <td>{live ? <span title={live.reason}><OutcomeBadge outcome={live.outcome} />{live.reason && live.outcome !== 'passed' ? <><br /><small className="muted">{live.reason}</small></> : null}</span> : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollRegion>
        </>
      )}
      <div className="actions"><button type="button" className="btn primary" onClick={onClose}>Close</button></div>
    </dialog>
  );
}
