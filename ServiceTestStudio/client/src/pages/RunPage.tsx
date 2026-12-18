/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { testCasesTarget } from '../../../shared/testData.ts';
import type { Run, TestCase, TestDataFile } from '../../../shared/types.ts';
import { isPotentiallyStateChanging } from '../../../shared/summary.ts';
import { validateCase } from '../../../shared/validation.ts';
import { runVariables, type RunVariable } from '../../../shared/variables.ts';
import { api } from '../api.ts';
import { RunVariablesDialog, type VariablePromptResult } from '../components/RunVariablesDialog.tsx';
import { TestDataPanel } from '../components/TestDataPanel.tsx';
import { Badge, Card, Empty, Help, OutcomeBadge, ScrollRegion } from '../components/ui.tsx';
import { serviceLabel, useApp } from '../state.tsx';

/** Values entered in this browser tab, offered again on the next run (kept in memory only). */
let rememberedValues: Record<string, string> = {};

const CUSTOM_URL = '__custom__';

interface PlanRow {
  tc: TestCase;
  selected: boolean;
  expectation: 'run' | 'skip' | 'block' | 'notSelected';
  reason?: string;
  mutating: boolean;
}

export function RunPage() {
  const { working, services, environments, navigate, confirm, notify } = useApp();
  const service = services.find((s) => s.id === working.serviceId);
  const [selection, setSelection] = useState<Set<string>>(() => new Set(working.cases.map((c) => c.id)));
  const [envId, setEnvId] = useState(environments[0]?.id ?? '');
  const [policy, setPolicy] = useState<'continue' | 'stop'>('continue');
  const [run, setRun] = useState<Run>();
  const [varPrompt, setVarPrompt] = useState<{ vars: RunVariable[]; resolve: (r: VariablePromptResult | null) => void }>();
  const [remembered, setRememberedState] = useState<Record<string, string>>(rememberedValues);
  const setRemembered = (fn: (r: Record<string, string>) => Record<string, string>) =>
    setRememberedState((r) => {
      rememberedValues = fn(r);
      return rememberedValues;
    });
  const timer = useRef<number>(undefined);
  const [testData, setTestData] = useState<TestDataFile>();
  const dataTarget = useMemo(() => testCasesTarget(working.fileName ?? 'unsaved test cases', working.cases), [working.fileName, working.cases]);

  const envChosen = useRef(false);
  useEffect(() => setSelection(new Set(working.cases.map((c) => c.id))), [working.cases]);
  useEffect(() => {
    // Pre-select the first environment once; never override the user's choice (including "Service default endpoints").
    if (!envChosen.current && !envId && environments[0]) setEnvId(environments[0].id);
  }, [environments, envId]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const env = environments.find((e) => e.id === envId);
  const defaultEndpoint = service ? env?.endpoints[service.id] || service.endpoints[0] || service.operations[0]?.requests[0]?.endpoint || '' : '';
  /** Service URLs known for this service: the chosen environment's first, then other environments, then the service definition. */
  const urlOptions = useMemo(() => {
    if (!service) return [];
    const out: Array<{ url: string; source: string }> = [];
    const add = (url: string | undefined, source: string) => {
      const u = url?.trim();
      if (u && !out.some((o) => o.url === u)) out.push({ url: u, source });
    };
    add(defaultEndpoint, env?.endpoints[service.id] ? `${env.name} environment (default)` : 'service definition (default)');
    for (const e of environments) add(e.endpoints[service.id], `${e.name} environment`);
    for (const u of service.endpoints) add(u, 'service definition');
    for (const op of service.operations) for (const r of op.requests) add(r.endpoint, 'project request');
    return out;
  }, [service, environments, env, defaultEndpoint]);
  // undefined = follow the environment's default; CUSTOM_URL = typed by the user.
  const [urlChoice, setUrlChoice] = useState<string>();
  const [customUrl, setCustomUrl] = useState('');
  useEffect(() => setUrlChoice(undefined), [envId]);
  const endpoint = urlChoice === CUSTOM_URL ? customUrl.trim() : urlChoice ?? defaultEndpoint;
  const customInvalid = urlChoice === CUSTOM_URL && !/^https?:\/\/[^\s/]+/i.test(customUrl.trim());

  const plan = useMemo<PlanRow[]>(() => {
    // Mirrors the runner: a case is blocked when any prerequisite will not pass (not selected, disabled, blocked or ordered later).
    const willRun = new Set<string>();
    const seen = new Set<string>();
    return working.cases.map((tc) => {
      const op = service?.operations.find((o) => o.id === tc.operationId);
      const mutating = isPotentiallyStateChanging(tc.method ?? op?.method, service?.protocol ?? 'REST');
      const row = ((): PlanRow => {
        if (!selection.has(tc.id)) return { tc, selected: false, expectation: 'notSelected', mutating };
        if (!tc.enabled) return { tc, selected: true, expectation: 'skip', reason: 'Disabled', mutating };
        const problems = validateCase(tc);
        const badDep = tc.dependsOn.find((d) => !willRun.has(d));
        if (badDep) {
          const dep = working.cases.find((c) => c.id === badDep);
          problems.push(!dep ? 'A prerequisite no longer exists.' : !seen.has(badDep) ? `Prerequisite “${dep.name}” is ordered after this case.` : `Prerequisite “${dep.name}” will not run.`);
        }
        return problems.length ? { tc, selected: true, expectation: 'block', reason: problems[0], mutating } : { tc, selected: true, expectation: 'run', mutating };
      })();
      seen.add(tc.id);
      if (row.expectation === 'run') willRun.add(tc.id);
      return row;
    });
  }, [working.cases, selection, service]);

  const toRun = plan.filter((p) => p.expectation === 'run');

  const poll = (id: string) => {
    api.get<Run>(`/api/runs/${id}`).then(
      (r) => {
        setRun(r);
        if (r.status === 'running') timer.current = window.setTimeout(() => poll(id), 400);
        else notify(r.summary.failed + r.summary.error > 0 ? 'warning' : 'success', `Run finished: ${r.summary.passed} passed, ${r.summary.failed} failed, ${r.summary.error} errors.`);
      },
      (e) => notify('error', (e as Error).message),
    );
  };

  const start = async () => {
    if (!service) return;
    if (customInvalid) {
      notify('error', 'The custom service URL is not valid. Enter a full http:// or https:// address, or choose a URL from the list.');
      return;
    }
    const runCases = toRun.map((p) => p.tc);
    let runtimeVariables: Record<string, string> = {};
    const vars = runVariables(runCases);
    if (vars.length) {
      const answer = await new Promise<VariablePromptResult | null>((resolve) => setVarPrompt({ vars, resolve }));
      setVarPrompt(undefined);
      if (!answer) return;
      runtimeVariables = answer.values;
      // Remember only what the user typed: values that came from the environment must not carry over to another environment.
      const envVars = environments.find((e) => e.id === envId)?.variables ?? {};
      const typed = Object.fromEntries(Object.entries(answer.values).filter(([k, v]) => envVars[k] !== v));
      setRemembered((r) => ({ ...r, ...typed }));
    }
    const mutating = toRun.filter((p) => p.mutating);
    const message = (
      <>
        <p>
          <strong>{toRun.length}</strong> case(s) will send requests to <code>{endpoint || '(no endpoint)'}</code> using <strong>{env?.name ?? 'service default endpoints'}</strong>.
        </p>
        {mutating.length > 0 && (
          <div className="callout warn">
            <strong>{mutating.length} case(s) may create, change or delete data</strong>
            <ul>{mutating.slice(0, 8).map((p) => <li key={p.tc.id}>{p.tc.name}</li>)}</ul>
            Only continue against a test environment with test data.
          </div>
        )}
        {working.dirty && <p>The test cases have unsaved changes; the run will use the current unsaved version and the report will say so.</p>}
        {testData && <p>Test data “{testData.fileName}” is applied to the request fields it lists.</p>}
        {Object.keys(runtimeVariables).length > 0 && <p>Run-time values provided for: <code>{Object.keys(runtimeVariables).join(', ')}</code>.</p>}
      </>
    );
    if (!(await confirm('Start test run?', message, 'Start run', mutating.length > 0))) return;
    setRun(undefined);
    try {
      const cases = working.cases.filter((c) => selection.has(c.id));
      const ids = new Set(cases.map((c) => c.id));
      const { id } = await api.post<{ id: string }>('/api/runs', {
        cases,
        environmentId: envId || undefined,
        endpoint: endpoint && endpoint !== defaultEndpoint ? endpoint : undefined,
        runtimeVariables,
        failurePolicy: policy,
        testCaseFile: working.fileName ?? '(unsaved)',
        unsavedSnapshot: working.dirty || !working.fileName,
        testData: testData ? { ...testData, cases: testData.cases.filter((c) => ids.has(c.caseId)) } : undefined,
      });
      poll(id);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const cancel = async () => {
    if (!run) return;
    if (!(await confirm('Cancel the run?', 'Cases that have not started will not run. A request already sent cannot be undone.', 'Cancel run', true))) return;
    await api.post(`/api/runs/${run.id}/cancel`).catch((e: Error) => notify('error', e.message));
  };

  if (!service || working.cases.length === 0) {
    return (
      <>
        <div className="page-head"><h1>Run tests</h1></div>
        <Empty>
          Open or create test cases first. <button type="button" className="link-btn" onClick={() => navigate('testcases')}>Go to Test cases</button>
        </Empty>
      </>
    );
  }

  const done = run ? run.results.filter((r) => r.outcome !== 'notRun' || r.reason).length : 0;
  const running = run?.status === 'running';

  return (
    <>
      {varPrompt && <RunVariablesDialog variables={varPrompt.vars} environment={environments.find((e) => e.id === envId)} remembered={{ ...(testData?.variables ?? {}), ...remembered }} onDone={varPrompt.resolve} />}
      <div className="page-head">
        <h1>Run tests</h1>
        <p className="lead">Check what will run, then start. Cases run one after another in the order shown.</p>
      </div>
      <Card title="Run settings" id="settings-title">
        <dl className="kv">
          <dt>Service</dt><dd>{serviceLabel(service)}</dd>
          <dt>Test-case file</dt><dd>{working.fileName ?? 'not saved'} {working.dirty && <Badge tone="warn">unsaved changes will be used</Badge>}</dd>
        </dl>
        <div className="grid-2 tight">
          <div className="field">
            <label htmlFor="run-env">Environment</label>
            <select id="run-env" value={envId} onChange={(e) => { envChosen.current = true; setEnvId(e.target.value); }}>
              <option value="">Service default endpoints</option>
              {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <small>Target: <code className="break">{endpoint || 'none — configure an endpoint in Environments'}</code></small>
          </div>
          <div className="field">
            <label htmlFor="run-url">Service URL</label>
            <select
              id="run-url"
              value={urlChoice === CUSTOM_URL ? CUSTOM_URL : endpoint && urlOptions.some((o) => o.url === endpoint) ? endpoint : ''}
              onChange={(e) => setUrlChoice(e.target.value === defaultEndpoint ? undefined : e.target.value)}
              aria-describedby="run-url-hint"
            >
              {!defaultEndpoint && <option value="">— no URL configured —</option>}
              {urlOptions.map((o) => <option key={o.url} value={o.url}>{o.url} — {o.source}</option>)}
              <option value={CUSTOM_URL}>Custom URL…</option>
            </select>
            {urlChoice === CUSTOM_URL && (
              <div className="endpoint-custom">
                <label htmlFor="run-url-custom">Custom service URL</label>
                <input id="run-url-custom" type="url" placeholder="https://host:port/path" value={customUrl} onChange={(e) => setCustomUrl(e.target.value)} aria-invalid={customInvalid} />
                {customInvalid && customUrl.trim() !== '' && <p className="field-error" role="alert">Enter a full http:// or https:// address.</p>}
              </div>
            )}
            <small id="run-url-hint">Defaults to the URL set for this service in the chosen environment. Change it here for this run only; the environment is not changed.</small>
          </div>
          <fieldset className="radio-inline">
            <legend>If a test fails</legend>
            <label><input type="radio" name="policy" checked={policy === 'continue'} onChange={() => setPolicy('continue')} /> Continue with independent cases</label>
            <label><input type="radio" name="policy" checked={policy === 'stop'} onChange={() => setPolicy('stop')} /> Stop the run</label>
          </fieldset>
        </div>
        <TestDataPanel
          idPrefix="run"
          target={dataTarget}
          data={testData}
          onChange={setTestData}
          templateName={working.fileName ?? `${service.name} tests`}
          help={<>Download a template with every request field of these test cases, change the values and upload it. The values replace the saved request values for this run only. The file must belong to these cases: an unknown case, field or variable is rejected with a message.</>}
        />
      </Card>

      <Card title="Preview" id="preview-title" actions={
        <>
          <button type="button" className="btn small secondary" onClick={() => setSelection(new Set(working.cases.map((c) => c.id)))}>Select all</button>
          <button type="button" className="btn small secondary" onClick={() => setSelection(new Set())}>Select none</button>
        </>
      }>
        <Help>“Select” only affects this run. Disabled cases (set on the Test cases page) are reported as skipped. Drafts and cases with problems are reported as blocked and send no request.</Help>
        <ScrollRegion label="Run preview">
          <table className="table">
            <thead><tr><th scope="col">Run</th><th scope="col">#</th><th scope="col">Test case</th><th scope="col">Expected handling</th><th scope="col">Live result</th></tr></thead>
            <tbody>
              {plan.map((p, i) => {
                const live = run?.results.find((r) => r.caseId === p.tc.id);
                return (
                  <tr key={p.tc.id} className={live && running && live.outcome === 'notRun' && !live.reason && live.request ? 'current' : ''}>
                    <td><input type="checkbox" aria-label={`Include ${p.tc.name} in this run`} checked={p.selected} disabled={running} onChange={(e) => { const n = new Set(selection); if (e.target.checked) n.add(p.tc.id); else n.delete(p.tc.id); setSelection(n); }} /></td>
                    <td>{i + 1}</td>
                    <td>{p.tc.name} {p.mutating && p.expectation === 'run' && <Badge tone="warn">may change data</Badge>}</td>
                    <td>
                      {p.expectation === 'run' && <Badge tone="good">Will run</Badge>}
                      {p.expectation === 'skip' && <Badge tone="neutral">Will be skipped — {p.reason}</Badge>}
                      {p.expectation === 'block' && <Badge tone="bad">Blocked — {p.reason}</Badge>}
                      {p.expectation === 'notSelected' && <span className="muted">Not selected</span>}
                    </td>
                    <td>{live ? <span title={live.reason}><OutcomeBadge outcome={live.outcome} /></span> : <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollRegion>
        <div className="actions start">
          {!running ? (
            <button type="button" className="btn primary large" disabled={plan.every((p) => !p.selected)} onClick={() => void start()}>
              ▶ Start run ({toRun.length} will run)
            </button>
          ) : (
            <button type="button" className="btn danger large" onClick={() => void cancel()}>■ Cancel run</button>
          )}
          {run && !running && <button type="button" className="btn secondary" onClick={() => navigate('reports', run.id)}>View report</button>}
        </div>
        {run && (
          <div className="progress-wrap">
            <label htmlFor="run-progress">{running ? 'Running…' : `Run ${run.status}`} {done} of {run.results.length}</label>
            <progress id="run-progress" max={run.results.length} value={done} />
          </div>
        )}
      </Card>
    </>
  );
}
