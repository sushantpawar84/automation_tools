/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { caseVariables, readWorkflowsTestData, workflowTarget, type WorkflowsDataCheck } from '../../../shared/testData.ts';
import type { Schedule, ScheduleItem, ScheduleStart, TestDataFile, Workflow, WorkflowPlan } from '../../../shared/types.ts';
import { passedVariableNames } from '../../../shared/variables.ts';
import { api, newId } from '../api.ts';
import { CaseInputDialog } from '../components/CaseInputDialog.tsx';
import { Badge, Card, Empty, Help } from '../components/ui.tsx';
import { WorkflowPreviewDialog } from '../components/WorkflowPreviewDialog.tsx';
import { openFromLocation, parseJsonFile } from '../fileSave.ts';
import { useApp, workflowDirty } from '../state.tsx';
import { syncWorkflowLibrary } from '../workflowLibrary.ts';
import { useOpenWorkflowFile } from './WorkflowsPage.tsx';

interface Row {
  key: string;
  workflow: Workflow;
  /** The open workflow with unsaved changes; the report says so. */
  unsaved: boolean;
  start: ScheduleStart;
  /** Local date-time (yyyy-MM-ddTHH:mm) when start is "at". */
  at: string;
  environmentId: string;
  failurePolicy: 'stop' | 'continue';
}

// The list and the uploaded data are kept while the user visits other pages (this tab only).
let keptRows: Row[] = [];
let keptData: { fileName: string; data: Record<string, TestDataFile> } | undefined;

const OPEN_KEY = '__open__';
const STATE: Record<ScheduleItem['state'], { tone: 'good' | 'bad' | 'warn' | 'info' | 'neutral'; text: string }> = {
  waiting: { tone: 'neutral', text: 'Waiting' },
  running: { tone: 'info', text: 'Running' },
  done: { tone: 'good', text: 'Finished' },
  skipped: { tone: 'warn', text: 'Not run' },
  cancelled: { tone: 'neutral', text: 'Cancelled' },
  error: { tone: 'bad', text: 'Could not start' },
};
const STATUS: Record<Schedule['status'], { tone: 'good' | 'info' | 'neutral'; text: string }> = {
  scheduled: { tone: 'neutral', text: 'Scheduled' },
  running: { tone: 'info', text: 'Running' },
  completed: { tone: 'good', text: 'Completed' },
  cancelled: { tone: 'neutral', text: 'Cancelled' },
};

/** Local date-time string for an input of type datetime-local, `minutes` from now. */
const localInput = (minutes: number) => {
  const d = new Date(Date.now() + minutes * 60_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/**
 * Runs one or more workflows: add them from the drop-down, set when each starts (now, right after the previous, or at
 * a time), its environment and failure policy, optionally upload one test-data file for all of them, and run. The
 * server runs the list one after another; each workflow's preview and live results open in a pop-up.
 */
export function RunWorkflowPage() {
  const { library, openWorkflow, environments, defaultEnvironmentId, notify, confirm, navigate, routeParam } = useApp();
  const openFile = useOpenWorkflowFile();
  const [rows, setRowsState] = useState<Row[]>(keptRows);
  const setRows = (fn: (r: Row[]) => Row[]) => setRowsState((r) => (keptRows = fn(r)));
  const [data, setDataState] = useState(keptData);
  const setData = (d: typeof keptData) => setDataState((keptData = d));
  const [check, setCheck] = useState<{ name: string; result: WorkflowsDataCheck }>();
  const [name, setName] = useState('');
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [preview, setPreview] = useState<{ workflow: Workflow; testData?: TestDataFile; runId?: string }>();
  const [answered, setAnswered] = useState<string>();
  const timer = useRef<number>(undefined);

  const defaultEnv = defaultEnvironmentId ?? environments[0]?.id ?? '';
  const rowFor = (workflow: Workflow, unsaved: boolean): Row => {
    const synced = syncWorkflowLibrary(workflow, library.items).workflow;
    return { key: newId(), workflow: synced, unsaved: unsaved || synced !== workflow, start: 'afterPrevious', at: localInput(60), environmentId: defaultEnv, failurePolicy: 'stop' };
  };
  const openUnsaved = !!openWorkflow && (workflowDirty(openWorkflow) || !openWorkflow.fileName);
  const choices = [
    ...(openWorkflow && openWorkflow.workflow.steps.length && (openUnsaved || !(library.workflows ?? []).some((x) => x.id === openWorkflow.workflow.id))
      ? [{ key: OPEN_KEY, label: `${openWorkflow.workflow.id} · ${openWorkflow.workflow.name || '(unnamed)'} — the open workflow${openUnsaved ? ' (unsaved changes)' : ''}`, workflow: openWorkflow.workflow, unsaved: openUnsaved }]
      : []),
    ...(library.workflows ?? []).map((x) => ({ key: x.id, label: `${x.id} · ${x.name}${x.fileName ? ` (${x.fileName})` : ''}`, workflow: x.workflow, unsaved: false })),
  ];

  // "▶ Run…" on the Workflows page opens this page with the open workflow added (or refreshed) in the list.
  useEffect(() => {
    if (routeParam !== 'open' || !openWorkflow?.workflow.steps.length) return;
    const w = openWorkflow.workflow;
    setRows((r) => (r.some((x) => x.workflow.id === w.id) ? r.map((x) => (x.workflow.id === w.id ? { ...x, workflow: w, unsaved: openUnsaved } : x)) : [...r, rowFor(w, openUnsaved)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeParam]);
  // A workflow removed on the Workflows page (no longer saved in this session and not open) leaves the list too.
  useEffect(() => {
    const known = (id: string) => (library.workflows ?? []).some((x) => x.id === id) || openWorkflow?.workflow.id === id;
    setRows((r) => (r.every((x) => known(x.workflow.id)) ? r : r.filter((x) => known(x.workflow.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.workflows, openWorkflow?.workflow.id]);
  useEffect(() => {
    setRows((current) => {
      const refreshed = current.map((row) => {
        const workflow = syncWorkflowLibrary(row.workflow, library.items).workflow;
        return workflow === row.workflow ? row : { ...row, workflow, unsaved: true };
      });
      return refreshed.some((row, i) => row !== current[i]) ? refreshed : current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.items]);
  // Rows with an environment that no longer exists, or none yet, take the default.
  useEffect(() => {
    setRows((r) => (r.some((x) => x.environmentId && !environments.some((e) => e.id === x.environmentId)) ? r.map((x) => (x.environmentId && !environments.some((e) => e.id === x.environmentId) ? { ...x, environmentId: defaultEnv } : x)) : r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environments]);

  const load = useCallback(async () => {
    try {
      const list = await api.get<Schedule[]>('/api/schedules');
      setSchedules(list);
      window.clearTimeout(timer.current);
      if (list.some((s) => s.status === 'scheduled' || s.status === 'running')) timer.current = window.setTimeout(() => void load(), 700);
    } catch {
      // Shown again on the next refresh.
    }
  }, []);
  useEffect(() => {
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  const targets = useMemo(() => rows.map((r) => workflowTarget(r.workflow)), [rows]);
  const distinct = rows.filter((r, i) => rows.findIndex((x) => x.workflow.id === r.workflow.id) === i);
  const libraryWarnings = distinct.flatMap((row) => syncWorkflowLibrary(row.workflow, library.items).warnings.map((warning) => `${row.workflow.name}: ${warning}`));
  const dataFor = (w: Workflow): TestDataFile | undefined => data?.data[w.id];

  const add = (key: string) => {
    const c = choices.find((x) => x.key === key);
    if (c) setRows((r) => [...r, rowFor(c.workflow, c.unsaved)]);
  };
  const update = (key: string, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => setRows((r) => {
    const n = [...r];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    return n;
  });

  /** Lets the user pick a data file and checks it against every workflow of the list. */
  const pickData = async (): Promise<{ name: string; result: WorkflowsDataCheck } | undefined> => {
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('testdata');
    } catch (e) {
      notify('error', `Could not open the file: ${(e as Error).message}`);
      return undefined;
    }
    if (!picked) return undefined;
    try {
      return { name: picked.name, result: readWorkflowsTestData(parseJsonFile(picked.text, picked.name), targets, picked.name) };
    } catch (e) {
      return { name: picked.name, result: { data: {}, perWorkflow: [], errors: [(e as Error).message], warnings: [] } };
    }
  };
  const applyData = (fileName: string, result: WorkflowsDataCheck) => {
    setData({ fileName, data: result.data });
    setCheck(undefined);
    const n = Object.keys(result.data).length;
    notify(result.warnings.length ? 'warning' : 'success', `Test data “${fileName}” mapped for ${n} workflow(s): ${Object.keys(result.data).join(', ')}.${result.warnings.length ? ` ${result.warnings.join(' ')}` : ''}`);
  };
  const verify = async () => {
    const r = await pickData();
    if (r) setCheck(r);
  };
  const upload = async () => {
    const r = await pickData();
    if (!r) return;
    if (r.result.errors.length) {
      setCheck(r);
      notify('error', `“${r.name}” does not fit the workflows of the list (${r.result.errors.length} problem(s)). Nothing was applied.`);
      return;
    }
    applyData(r.name, r.result);
  };

  const start = async () => {
    if (!rows.length) return;
    const bad = rows.findIndex((r) => r.start === 'at' && !(Date.parse(r.at) > Date.now() - 60_000));
    if (bad >= 0) return notify('error', `Workflow ${bad + 1}: choose a start time in the future${bad === 0 ? ', or “Now”' : ', or “Right after the previous”'}.`);
    setBusy(true);
    try {
      // Plans show problems early and which "Run time" cases will ask for data.
      let asks = 0;
      let unattended = 0;
      for (const [i, r] of rows.entries()) {
        let plan: WorkflowPlan;
        try {
          plan = await api.post<WorkflowPlan>('/api/workflows/plan', { workflow: r.workflow, testData: dataFor(r.workflow) });
        } catch (e) {
          return notify('error', `Workflow ${i + 1} (${r.workflow.id} “${r.workflow.name}”) cannot run: ${(e as Error).message}`);
        }
        if (plan.errors.length) return notify('error', `Workflow ${i + 1} (${r.workflow.id} “${r.workflow.name}”) cannot run: ${plan.errors.join(' ')}`);
        const n = plan.cases.filter((c, j) => c.enabled && !plan.options[j].skip && plan.options[j].data !== 'random' && !Object.keys(plan.options[j].variables ?? {}).length && caseVariables(c, passedVariableNames(plan.cases, c.id)).length).length;
        if (r.start === 'at') unattended += n;
        else asks += n;
      }
      const timed = rows.filter((r) => r.start === 'at').length;
      const ok = await confirm(
        timed ? 'Schedule the workflows?' : 'Run the workflows?',
        <>
          <p><strong>{rows.length}</strong> workflow(s) run one after another{timed ? `; ${timed} wait for their start time` : ''}. They keep running on the server if you leave this page.</p>
          {asks > 0 && <p>{asks} test case(s) are set to “Run time” without test data: the run pauses and asks you for their values. Keep this page open.</p>}
          {unattended > 0 && <div className="callout warn">{unattended} test case(s) set to “Run time” have no test data in workflows that start at a set time; nobody can enter their data, so they use environment values or are blocked.</div>}
          <p className="muted">Schedules are kept in the studio’s memory: they are lost if the studio is restarted.</p>
        </>,
        timed ? 'Schedule' : 'Run now',
      );
      if (!ok) return;
      const s = await api.post<Schedule>('/api/schedules', {
        name: name.trim() || (rows.length === 1 ? `${rows[0].workflow.id} · ${rows[0].workflow.name}` : undefined),
        stopOnFailure,
        items: rows.map((r) => ({
          workflow: r.workflow,
          testData: dataFor(r.workflow),
          environmentId: r.environmentId || undefined,
          failurePolicy: r.failurePolicy,
          start: r.start,
          at: r.start === 'at' ? new Date(r.at).toISOString() : undefined,
          unsaved: r.unsaved,
        })),
      });
      notify('success', `“${s.name}” ${timed ? 'is scheduled' : 'started'}: ${s.items.length} workflow(s).`);
      setName('');
      void load();
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (s: Schedule) => {
    if (!(await confirm('Cancel?', `Workflows of “${s.name}” that have not started will not run; a running workflow is cancelled.`, 'Cancel run', true))) return;
    try {
      await api.post(`/api/schedules/${encodeURIComponent(s.id)}/cancel`);
      void load();
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  /** The workflow a schedule item ran, for its preview (the list row, a saved workflow or the open one). */
  const workflowOf = (it: ScheduleItem): Workflow | undefined =>
    rows.find((r) => r.workflow.id === it.workflowId)?.workflow ?? library.workflows?.find((x) => x.id === it.workflowId)?.workflow ?? (openWorkflow?.workflow.id === it.workflowId ? openWorkflow.workflow : undefined);

  const asking = schedules.flatMap((s) => s.items.filter((it) => it.pendingInput && it.runId).map((it) => ({ s, it }))).find(({ it }) => `${it.runId}-${it.pendingInput!.caseIndex}` !== answered);
  const timed = rows.some((r) => r.start === 'at');

  return (
    <>
      {preview && <WorkflowPreviewDialog workflow={preview.workflow} testData={preview.testData} runId={preview.runId} onClose={() => setPreview(undefined)} />}
      {libraryWarnings.length > 0 && <div className="callout warn" role="alert"><ul>{libraryWarnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></div>}
      {asking && (
        <CaseInputDialog
          key={`${asking.it.runId}-${asking.it.pendingInput!.caseIndex}`}
          runId={asking.it.runId!}
          input={asking.it.pendingInput!}
          context={`${asking.it.workflowId} · ${asking.it.workflowName}`}
          onAnswered={() => { setAnswered(`${asking.it.runId}-${asking.it.pendingInput!.caseIndex}`); void load(); }}
        />
      )}
      <div className="page-head">
        <h1>Run workflow</h1>
        <p className="lead">Add the workflows to run. They run one after another on the server — now, right after each other or at the times you set. Click a workflow to preview it.</p>
      </div>

      <Card title="Workflows to run" id="rw-title">
        <Help>
          Choose workflows from <strong>Saved workflows</strong> (opened or saved in this session) or the open workflow. The first starts <strong>now</strong> or <strong>at a time</strong>; every later one
          starts <strong>right after the previous</strong> one has finished, or not before <strong>its own time</strong>. Values passed between steps stay inside each workflow. Cases set to
          <strong> Run time</strong> use the test data when given, otherwise the run pauses and asks you; <strong>Random data</strong> cases get random values.
        </Help>
        <div className="toolbar wrap">
          {choices.length > 0 ? (
            <div className="field grow">
              <label htmlFor="rw-add">Add a workflow</label>
              <select id="rw-add" value="" disabled={busy} onChange={(e) => { add(e.target.value); e.target.value = ''; }}>
                <option value="">— choose a workflow to add —</option>
                {choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </div>
          ) : (
            <p className="muted">No workflow yet. Open a workflow file or create one on the Workflows page; it is then listed here.</p>
          )}
          <button type="button" className="btn secondary" disabled={busy} onClick={() => void openFile().then((ok) => ok && notify('info', 'Choose it in “Add a workflow” to add it to the list.'))}>📂 Open workflow file…</button>
          <button type="button" className="btn secondary" onClick={() => navigate('workflows')}>Edit workflows</button>
        </div>

        {rows.length === 0 ? (
          <Empty>No workflows in the list. Add one above.</Empty>
        ) : (
          <ol className="sch-rows" aria-label="Workflows to run">
            {rows.map((r, i) => (
              <li key={r.key} className="sch-row" aria-label={`Workflow ${i + 1}`}>
                <span className="sch-name">
                  {i + 1}.{' '}
                  <button type="button" className="link-btn" onClick={() => setPreview({ workflow: r.workflow, testData: dataFor(r.workflow) })} aria-label={`${r.workflow.id} ${r.workflow.name} — preview of workflow ${i + 1}`}>
                    <code className="tc-id">{r.workflow.id}</code> {r.workflow.name}
                  </button>
                  {r.unsaved && <> <Badge tone="warn">unsaved changes</Badge></>}
                  {dataFor(r.workflow) ? <> <Badge tone="good">test data</Badge></> : r.workflow.testData ? <> <Badge tone="info">saved test data</Badge></> : null}
                </span>
                <label>
                  Start{' '}
                  <select value={r.start} aria-label={`Start of workflow ${i + 1}`} onChange={(e) => update(r.key, { start: e.target.value as ScheduleStart })}>
                    <option value="afterPrevious">{i === 0 ? 'Now' : 'Right after the previous'}</option>
                    <option value="at">At a time…</option>
                  </select>
                </label>
                {r.start === 'at' && <input type="datetime-local" aria-label={`Start time of workflow ${i + 1}`} value={r.at} min={localInput(0)} onChange={(e) => update(r.key, { at: e.target.value })} />}
                <label>
                  Environment{' '}
                  <select value={r.environmentId} aria-label={`Environment of workflow ${i + 1}`} onChange={(e) => update(r.key, { environmentId: e.target.value })}>
                    <option value="">Service default endpoints</option>
                    {environments.map((e) => <option key={e.id} value={e.id}>{e.name}{e.isDefault ? ' ★' : ''}</option>)}
                  </select>
                </label>
                <label>
                  If a test fails{' '}
                  <select value={r.failurePolicy} aria-label={`If a test fails in workflow ${i + 1}`} onChange={(e) => update(r.key, { failurePolicy: e.target.value as Row['failurePolicy'] })}>
                    <option value="stop">Stop the workflow</option>
                    <option value="continue">Continue</option>
                  </select>
                </label>
                <span className="row-actions">
                  <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move workflow ${i + 1} up`}>↑</button>
                  <button type="button" className="icon-btn" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move workflow ${i + 1} down`}>↓</button>
                  <button type="button" className="icon-btn danger" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} aria-label={`Remove workflow ${i + 1}`}>×</button>
                </span>
              </li>
            ))}
          </ol>
        )}

        {rows.length > 0 && (
          <section className="test-data" aria-labelledby="rw-td-title">
            <h3 id="rw-td-title">Test data</h3>
            <Help>
              One file for all workflows of the list, keyed by workflow id: <code>{`{${distinct.map((r) => `"${r.workflow.id}": {"TC…": [...]}`).join(', ')}}`}</code>. Each workflow is checked against its own
              section; a workflow without a section uses the test data saved with it, or asks at run time. <strong>Verify data file</strong> checks a file without applying it.
            </Help>
            <p className="td-status" aria-live="polite">
              {data ? <><span>Test data: <strong>{data.fileName}</strong> · for {Object.keys(data.data).join(', ') || 'no workflow'}</span><Badge tone="good">✓ Mapped</Badge></> : <span className="muted">No test data file — each workflow uses its saved test data, or asks at run time.</span>}
            </p>
            <ul className="plain td-per-wf" aria-label="Test data per workflow">
              {distinct.map((r) => (
                <li key={r.workflow.id}>
                  <code className="tc-id">{r.workflow.id}</code> {r.workflow.name}:{' '}
                  {dataFor(r.workflow) ? <Badge tone="good">from “{data!.fileName}”</Badge> : r.workflow.testData ? <Badge tone="info">saved with the workflow (“{r.workflow.testData.fileName ?? 'test data'}”)</Badge> : <Badge tone="neutral">none — Run time cases ask</Badge>}
                </li>
              ))}
            </ul>
            <div className="toolbar wrap">
              <button type="button" className="btn small secondary" onClick={() => void verify()}>✓ Verify data file…</button>
              <button type="button" className="btn small secondary" onClick={() => void upload()}>⬆ Upload test data…</button>
              {data && <button type="button" className="btn small danger-outline" onClick={() => setData(undefined)}>Remove test data</button>}
            </div>
            {check && (
              <div className={`callout ${check.result.errors.length ? 'warn' : 'ok'} td-check`} role="region" aria-label="Data check">
                <strong>Data check of “{check.name}”: {check.result.errors.length ? `✗ ${check.result.errors.length} problem(s) — fix them before uploading.` : '✓ ready — the data fits the workflows of the list.'}</strong>
                {check.result.perWorkflow.length > 0 && (
                  <div className="table-scroll">
                    <table className="table compact" aria-label="Data check per workflow">
                      <thead><tr><th scope="col">Workflow id</th><th scope="col">Workflow</th><th scope="col">Result</th><th scope="col">Test cases</th></tr></thead>
                      <tbody>
                        {check.result.perWorkflow.map((p) => (
                          <tr key={p.id}>
                            <td><code>{p.id}</code></td>
                            <td>{p.name}</td>
                            <td>{p.status === 'ok' ? <Badge tone="good">✓ OK</Badge> : p.status === 'error' ? <Badge tone="bad">✗ Problem</Badge> : <Badge tone="neutral">No data in the file</Badge>}</td>
                            <td>{p.check?.report.map((x) => `${x.testCaseId}: ${x.status === 'ok' ? `${x.values} of ${x.expected}` : x.status === 'noData' ? 'no data' : x.status === 'random' ? 'random data' : x.status === 'skipped' ? 'skipped' : x.status === 'unknown' ? 'unknown id' : 'problem'}`).join(' · ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {check.result.errors.length > 0 && <ul className="td-errors">{check.result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
                {check.result.warnings.length > 0 && <ul className="muted">{check.result.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul>}
                <div className="toolbar">
                  {!check.result.errors.length && <button type="button" className="btn small primary" onClick={() => applyData(check.name, check.result)}>Use this data</button>}
                  <button type="button" className="btn small secondary" onClick={() => setCheck(undefined)}>Close check</button>
                </div>
              </div>
            )}
          </section>
        )}

        {rows.length > 0 && (
          <>
            <div className="grid-2 tight">
              <div className="field">
                <label htmlFor="rw-name">Name of this run (optional)</label>
                <input id="rw-name" value={name} placeholder="e.g. Nightly regression" onChange={(e) => setName(e.target.value)} />
              </div>
              <label className="check sch-stop">
                <input type="checkbox" checked={stopOnFailure} onChange={(e) => setStopOnFailure(e.target.checked)} /> Stop when a workflow has failed test cases
              </label>
            </div>
            <div className="actions start">
              <button type="button" className="btn primary large" disabled={busy} onClick={() => void start()}>{timed ? `🕒 Schedule ${rows.length} workflow(s)` : `▶ Run ${rows.length} workflow(s)`}</button>
            </div>
          </>
        )}
      </Card>

      {schedules.length > 0 && (
        <Card title="Runs and schedules" id="rw-runs-title">
          <Help>Click a workflow to see its cases and live results. A run that waits for data opens a pop-up on this page.</Help>
          <ul className="plain sch-list" aria-label="Schedules">
            {schedules.map((s) => (
              <li key={s.id} className="sch-item" aria-label={`Schedule ${s.name}`}>
                <div className="sch-head">
                  <strong>{s.name}</strong> <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].text}</Badge>
                  <small className="muted">created {new Date(s.createdAt).toLocaleString()}{s.stopOnFailure ? ' · stops when a workflow fails' : ''}</small>
                  {(s.status === 'scheduled' || s.status === 'running') && <button type="button" className="btn small danger-outline" onClick={() => void cancel(s)}>Cancel</button>}
                </div>
                <div className="table-scroll">
                  <table className="table compact">
                    <thead><tr><th scope="col">#</th><th scope="col">Workflow</th><th scope="col">Start</th><th scope="col">Environment</th><th scope="col">State</th><th scope="col">Result</th><th scope="col"><span className="sr-only">Report</span></th></tr></thead>
                    <tbody>
                      {s.items.map((it, i) => {
                        const wf = workflowOf(it);
                        return (
                          <tr key={i}>
                            <td>{i + 1}</td>
                            <td>
                              {wf ? (
                                <button type="button" className="link-btn" onClick={() => setPreview({ workflow: wf, testData: dataFor(wf), runId: it.runId })} aria-label={`${it.workflowId} ${it.workflowName} — results in ${s.name}`}><code className="tc-id">{it.workflowId}</code> {it.workflowName}</button>
                              ) : <><code className="tc-id">{it.workflowId}</code> {it.workflowName}</>}
                            </td>
                            <td>{it.start === 'at' && it.at ? new Date(it.at).toLocaleString() : i === 0 ? 'Now' : 'After the previous'}</td>
                            <td>{it.environmentName}</td>
                            <td>
                              <Badge tone={STATE[it.state].tone}>{it.pendingInput ? 'Waiting for your data' : STATE[it.state].text}</Badge>
                              {it.state === 'waiting' && it.at ? <small className="muted"> until {new Date(it.at).toLocaleTimeString()}</small> : null}
                              {it.state === 'running' && it.progress ? <small className="muted"> {it.progress.done} of {it.progress.total}</small> : null}
                            </td>
                            <td>{it.summary ? `${it.summary.passed} passed, ${it.summary.failed} failed, ${it.summary.error} errors, ${it.summary.blocked} blocked, ${it.summary.skipped} skipped` : ''}{it.reason && <><br /><small className="muted">{it.reason}</small></>}</td>
                            <td>{it.runId && it.state !== 'running' && <button type="button" className="btn small secondary" onClick={() => navigate('reports', it.runId)} aria-label={`Report of ${it.workflowName} in ${s.name}`}>Report</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
