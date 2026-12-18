/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { workflowTarget } from '../../../shared/testData.ts';
import type { Run, TestDataFile, WorkflowPlan } from '../../../shared/types.ts';
import { isPotentiallyStateChanging } from '../../../shared/summary.ts';
import { validateCase } from '../../../shared/validation.ts';
import { runVariables, type RunVariable } from '../../../shared/variables.ts';
import { api } from '../api.ts';
import { CaseInputDialog } from '../components/CaseInputDialog.tsx';
import { RunVariablesDialog, type VariablePromptResult } from '../components/RunVariablesDialog.tsx';
import { TestDataPanel } from '../components/TestDataPanel.tsx';
import { Badge, Card, Empty, Help, OutcomeBadge, ScrollRegion, Spinner } from '../components/ui.tsx';
import { useApp, workflowDirty } from '../state.tsx';
import { DATA_MODE_LABELS, useOpenWorkflowFile } from './WorkflowsPage.tsx';

export function RunWorkflowPage() {
  const { services, environments, notify, confirm, navigate, openWorkflow } = useApp();
  const openFile = useOpenWorkflowFile();
  const workflow = openWorkflow?.workflow;
  const unsaved = workflowDirty(openWorkflow) || !openWorkflow?.fileName;
  const [plan, setPlan] = useState<WorkflowPlan>();
  const [planError, setPlanError] = useState<string>();
  const [envId, setEnvId] = useState('');
  const envChosen = useRef(false);
  const [policy, setPolicy] = useState<'continue' | 'stop'>('stop');
  const [run, setRun] = useState<Run>();
  const [answered, setAnswered] = useState<number>();
  /** Test data for this run only; when absent the data attached to the workflow is used. */
  const [runData, setRunData] = useState<TestDataFile>();
  const [varPrompt, setVarPrompt] = useState<{ vars: RunVariable[]; resolve: (r: VariablePromptResult | null) => void }>();
  const timer = useRef<number>(undefined);
  const target = useMemo(() => (workflow ? workflowTarget(workflow) : undefined), [workflow]);
  const testData = runData ?? workflow?.testData;

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!envChosen.current && !envId && environments[0]) setEnvId(environments[0].id);
  }, [environments, envId]);
  useEffect(() => {
    setPlan(undefined);
    setPlanError(undefined);
    if (!workflow) return;
    api.post<WorkflowPlan>('/api/workflows/plan', { workflow, testData: runData }).then(setPlan, (e: Error) => setPlanError(e.message));
  }, [workflow, runData]);

  const env = environments.find((e) => e.id === envId);

  const poll = (id: string) => {
    api.get<Run>(`/api/runs/${id}`).then(
      (r) => {
        setRun(r);
        if (r.status === 'running') timer.current = window.setTimeout(() => poll(id), 400);
        else notify(r.summary.failed + r.summary.error > 0 ? 'warning' : 'success', `Workflow finished: ${r.summary.passed} passed, ${r.summary.failed} failed, ${r.summary.error} errors, ${r.summary.blocked} blocked, ${r.summary.skipped} skipped.`);
      },
      (e: Error) => notify('error', e.message),
    );
  };

  const start = async () => {
    if (!workflow || !plan) return;
    let runtimeVariables: Record<string, string> = {};
    const vars = runVariables(plan.cases.filter((c, i) => c.enabled && !plan.options[i]?.skip));
    if (vars.length) {
      const answer = await new Promise<VariablePromptResult | null>((resolve) => setVarPrompt({ vars, resolve }));
      setVarPrompt(undefined);
      if (!answer) return;
      runtimeVariables = answer.values;
    }
    const mutating = plan.cases.filter((c, i) => c.enabled && !plan.options[i]?.skip && isPotentiallyStateChanging(c.method ?? services.find((s) => s.id === c.serviceId)?.operations.find((o) => o.id === c.operationId)?.method, services.find((s) => s.id === c.serviceId)?.protocol ?? 'REST'));
    const prompts = plan.options.filter((o) => o.data === 'prompt' && !o.skip).length;
    const ok = await confirm(
      'Start workflow?',
      <>
        <p><strong>{plan.cases.length}</strong> test case(s) in <strong>{plan.steps.length}</strong> step(s) will run against <strong>{env?.name ?? 'service default endpoints'}</strong>.</p>
        {unsaved && <p>The workflow has unsaved changes; the run uses the current version and the report says so.</p>}
        {prompts > 0 && <p>The run will pause {prompts} time(s) and ask you to enter the data of a case.</p>}
        {mutating.length > 0 && <div className="callout warn"><strong>{mutating.length} case(s) may create, change or delete data.</strong> Only continue against a test environment.</div>}
        {plan.warnings.length > 0 && <div className="callout warn"><ul>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
      </>,
      'Start workflow',
      mutating.length > 0,
    );
    if (!ok) return;
    setRun(undefined);
    setAnswered(undefined);
    try {
      const { id } = await api.post<{ id: string }>('/api/workflows/run', { workflow, testData: runData, environmentId: envId || undefined, failurePolicy: policy, runtimeVariables, unsaved });
      poll(id);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const cancel = async () => {
    if (!run || !(await confirm('Cancel the workflow?', 'Cases that have not started will not run. A request already sent cannot be undone.', 'Cancel run', true))) return;
    await api.post(`/api/runs/${run.id}/cancel`).catch((e: Error) => notify('error', e.message));
  };

  if (!workflow) {
    return (
      <>
        <div className="page-head"><h1>Run workflow</h1></div>
        <Empty>
          No workflow is open. <button type="button" className="link-btn" onClick={() => void openFile()}>Open a workflow file</button> from your computer, or{' '}
          <button type="button" className="link-btn" onClick={() => navigate('workflows')}>create a workflow</button>.
        </Empty>
      </>
    );
  }

  const running = run?.status === 'running';
  const done = run ? run.results.filter((r) => r.outcome !== 'notRun' || r.reason).length : 0;
  const pending = run?.pendingInput && run.pendingInput.caseIndex !== answered ? run.pendingInput : undefined;

  return (
    <>
      {varPrompt && <RunVariablesDialog variables={varPrompt.vars} environment={env} remembered={testData?.variables ?? {}} onDone={varPrompt.resolve} />}
      {run && pending && <CaseInputDialog key={`${run.id}-${pending.caseIndex}`} runId={run.id} input={pending} onAnswered={() => setAnswered(pending.caseIndex)} />}
      <div className="page-head">
        <h1>Run workflow</h1>
        <p className="lead">Run every step of the open workflow in order. Values extracted in one step are passed to the later steps.</p>
      </div>
      <Card title="Workflow and settings" id="rw-settings-title">
        <dl className="kv">
          <dt>Workflow</dt>
          <dd>
            <strong>{workflow.name || '(unnamed)'}</strong> · {openWorkflow?.fileName ? `file “${openWorkflow.fileName}”` : 'not saved'}{' '}
            {unsaved && <Badge tone="warn">{openWorkflow?.fileName ? 'unsaved changes will be used' : 'running without saving'}</Badge>}
            {workflow.description && <><br /><small>{workflow.description}</small></>}
          </dd>
        </dl>
        <div className="grid-2 tight">
          <div className="field">
            <label htmlFor="rw-env">Environment</label>
            <select id="rw-env" value={envId} disabled={running} onChange={(e) => { envChosen.current = true; setEnvId(e.target.value); }}>
              <option value="">Service default endpoints</option>
              {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
          <fieldset className="radio-inline">
            <legend>If a test fails</legend>
            <label><input type="radio" name="rw-policy" checked={policy === 'stop'} disabled={running} onChange={() => setPolicy('stop')} /> Stop the workflow</label>
            <label><input type="radio" name="rw-policy" checked={policy === 'continue'} disabled={running} onChange={() => setPolicy('continue')} /> Continue with the next cases</label>
          </fieldset>
        </div>
        {target && workflow.name.trim() && (
          <TestDataPanel
            idPrefix="rw"
            target={target}
            data={testData}
            onChange={(d) => setRunData(d)}
            templateName={workflow.name}
            help={<>{workflow.testData && !runData ? <>The test data saved with the workflow (“{workflow.testData.fileName}”) is used. </> : null}Upload other test data to use it for this run only; save it with the workflow on the Workflows page.</>}
          />
        )}
        <div className="actions start">
          <button type="button" className="btn secondary" disabled={running} onClick={() => navigate('workflows')}>Edit workflow</button>
          <button type="button" className="btn secondary" disabled={running} onClick={() => void openFile()}>📂 Open another workflow file…</button>
        </div>
      </Card>

      {planError ? (
        <div className="callout warn" role="alert"><strong>The workflow cannot run</strong><p>{planError}</p></div>
      ) : !plan ? <Spinner label="Preparing the workflow…" /> : (
        <Card title={`Preview (${plan.cases.length} case(s) in ${plan.steps.length} step(s))`} id="rw-preview-title">
          {plan.errors.length > 0 && <div className="callout warn" role="alert"><strong>The workflow cannot run</strong><ul>{plan.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
          {plan.warnings.length > 0 && <div className="callout info"><strong>Please note</strong><ul>{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
          {workflow.variables.length > 0 && (
            <p className="muted">Passed between steps: {workflow.variables.map((v) => {
              const n = workflow.steps.findIndex((s) => s.id === v.stepId) + 1;
              return <span key={v.id}><code>{`\${${v.name}}`}</code> (from step {n}) </span>;
            })}</p>
          )}
          <Help>Cases run top to bottom across all steps. Disabled and skipped cases send no request; drafts and cases with problems are blocked.</Help>
          <ScrollRegion label="Workflow preview">
            <table className="table">
              <thead><tr><th scope="col">#</th><th scope="col">Step</th><th scope="col">Service</th><th scope="col">Test case</th><th scope="col">Request data</th><th scope="col">Expected handling</th><th scope="col">Live result</th></tr></thead>
              <tbody>
                {plan.cases.map((c, i) => {
                  const step = plan.stepOfCase[i];
                  const opt = plan.options[i];
                  const problems = c.enabled ? validateCase(c) : [];
                  const live = run?.results[i];
                  const fields = Object.keys(opt?.fields ?? {}).length;
                  return (
                    <tr key={c.id} className={live && running && live.outcome === 'notRun' && !live.reason && live.request ? 'current' : ''}>
                      <td>{i + 1}</td>
                      <td>{step}</td>
                      <td>{plan.steps[step - 1]?.serviceName}</td>
                      <td>{c.name.replace(/^Step \d+ · /, '')} {c.extract.length > 0 && <Badge tone="info">sets {c.extract.map((x) => x.name).join(', ')}</Badge>}</td>
                      <td>{DATA_MODE_LABELS[opt?.data ?? 'asIs']}{fields > 0 && <> <Badge tone="info">{fields} test-data value(s)</Badge></>}</td>
                      <td>{!c.enabled ? <Badge tone="neutral">Will be skipped — Disabled</Badge> : opt?.skip ? <Badge tone="neutral">Will be skipped — Skip set in the workflow</Badge> : problems.length ? <Badge tone="bad">Blocked — {problems[0]}</Badge> : <Badge tone="good">Will run</Badge>}</td>
                      <td>{live ? <span title={live.reason}><OutcomeBadge outcome={live.outcome} /></span> : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollRegion>
          <div className="actions start">
            {!running ? (
              <button type="button" className="btn primary large" disabled={plan.errors.length > 0 || plan.cases.length === 0} onClick={() => void start()}>▶ Run workflow ({plan.cases.length} case(s))</button>
            ) : (
              <button type="button" className="btn danger large" onClick={() => void cancel()}>■ Cancel workflow</button>
            )}
            {run && !running && <button type="button" className="btn secondary" onClick={() => navigate('reports', run.id)}>View report</button>}
          </div>
          {run && (
            <div className="progress-wrap">
              <label htmlFor="rw-progress">{running ? (run.pendingInput ? 'Waiting for your data…' : 'Running…') : `Workflow ${run.status}`} {done} of {run.results.length}</label>
              <progress id="rw-progress" max={run.results.length} value={done} />
            </div>
          )}
        </Card>
      )}
    </>
  );
}
