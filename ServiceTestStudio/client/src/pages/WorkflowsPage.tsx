/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useMemo, useState } from 'react';
import { placeholderNames, workflowTarget } from '../../../shared/testData.ts';
import type { CaseDataMode, Extraction, TestCase, TestCaseFile, Workflow, WorkflowCaseOptions, WorkflowStep, WorkflowVariable } from '../../../shared/types.ts';
import { api, newId } from '../api.ts';
import { TestDataPanel } from '../components/TestDataPanel.tsx';
import { Badge, Card, Empty, Help, Spinner } from '../components/ui.tsx';
import { canPickLocation, displayName, openFromLocation, parseJsonFile, saveToLocation, writeToHandle } from '../fileSave.ts';
import { serviceLabel, useApp, workflowDirty, type OpenWorkflow } from '../state.tsx';

const SOURCE_LABELS: Record<Extraction['source'], string> = { jsonPath: 'JSON path', xmlElement: 'XML element', header: 'Response header', variable: 'Variable' };
const SOURCE_HINTS: Record<Extraction['source'], string> = { jsonPath: 'e.g. data.accountId or items[0].id', xmlElement: 'element name, e.g. SessionToken', header: 'e.g. Location', variable: '' };
/** The two ways a workflow case gets the values of its ${variables}. */
const DATA_MODES: Array<[CaseDataMode, string]> = [['prompt', 'Run time'], ['random', 'Random data']];
const NO_OPTIONS: WorkflowCaseOptions = { data: 'prompt', skip: false };

// The workflow id (WF001, …) is assigned when the workflow is opened in the editor (see setOpenWorkflow).
const emptyWorkflow = (): Workflow => ({ kind: 'sts-workflow', schemaVersion: 1, id: '', name: '', description: '', steps: [], variables: [] });

/** Opens a workflow file from the user's computer; shared with the Run workflow page. */
export function useOpenWorkflowFile() {
  const { notify, confirm, openWorkflow, setOpenWorkflow } = useApp();
  return async (): Promise<boolean> => {
    if (workflowDirty(openWorkflow) && !(await confirm('Discard unsaved changes?', 'The open workflow has unsaved changes. Opening another workflow file discards them.', 'Discard and open', true))) return false;
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('workflow');
    } catch (e) {
      notify('error', `Could not open the file: ${(e as Error).message}`);
      return false;
    }
    if (!picked) return false;
    try {
      const w = await api.post<Workflow>('/api/workflows/validate', { workflow: parseJsonFile(picked.text, picked.name) });
      setOpenWorkflow({ workflow: w, saved: JSON.stringify(w), fileName: displayName(picked.name), handle: picked.handle });
      notify('info', `Opened workflow “${w.name}” from “${picked.name}” (${w.steps.length} step(s)); it is listed under Saved workflows for this session.`);
      return true;
    } catch (e) {
      notify('error', `“${picked.name}” cannot be opened: ${(e as Error).message}`);
      return false;
    }
  };
}

/** Opens a workflow from the session's list of saved workflows (as last opened or saved). */
export function useOpenLibraryWorkflow() {
  const { notify, confirm, openWorkflow, setOpenWorkflow, library } = useApp();
  return async (id: string): Promise<boolean> => {
    const item = library.workflows?.find((x) => x.id === id);
    if (!item) return false;
    if (openWorkflow?.workflow.id === id && !workflowDirty(openWorkflow)) return true;
    if (workflowDirty(openWorkflow) && !(await confirm('Discard unsaved changes?', `The open workflow has unsaved changes. Opening “${item.name}” discards them.`, 'Discard and open', true))) return false;
    setOpenWorkflow({ workflow: item.workflow, saved: JSON.stringify(item.workflow), fileName: item.fileName });
    notify('info', `Opened workflow “${item.name}” (${item.id}).`);
    return true;
  };
}

export function WorkflowsPage() {
  const { services, notify, confirm, navigate, openWorkflow, setOpenWorkflow, library, removeLibraryWorkflow } = useApp();
  const openFile = useOpenWorkflowFile();
  const openSaved = useOpenLibraryWorkflow();
  const [busy, setBusy] = useState(false);
  const draft = openWorkflow?.workflow;
  const dirty = workflowDirty(openWorkflow);
  const target = useMemo(() => (draft ? workflowTarget(draft) : undefined), [draft]);

  const edit = (fn: (w: Workflow) => Workflow) => setOpenWorkflow((o) => (o ? { ...o, workflow: fn(o.workflow) } : o));
  const update = (patch: Partial<Workflow>) => edit((w) => ({ ...w, ...patch }));
  const updateStep = (id: string, patch: Partial<WorkflowStep>) => edit((w) => ({ ...w, steps: w.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const updateVar = (id: string, patch: Partial<WorkflowVariable>) => edit((w) => ({ ...w, variables: w.variables.map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
  const setOption = (step: WorkflowStep, caseId: string, patch: Partial<WorkflowCaseOptions>) =>
    updateStep(step.id, { options: { ...step.options, [caseId]: { ...(step.options[caseId] ?? NO_OPTIONS), ...patch } } });

  const guard = async () => !dirty || confirm('Discard unsaved changes?', 'The open workflow has unsaved changes.', 'Discard', true);

  /** Removes a workflow from the session completely: from the list, from Run workflow, and closes it when it is open. */
  const removeSaved = async (id: string, name: string) => {
    const isOpen = openWorkflow?.workflow.id === id;
    if (isOpen && dirty && !(await confirm('Remove the open workflow?', `“${name}” is open and has unsaved changes. Removing it closes it and the changes are lost; its file on your computer is not changed.`, 'Remove', true))) return;
    removeLibraryWorkflow(id);
    if (isOpen) setOpenWorkflow(undefined);
    notify('info', `Removed workflow “${name}”${isOpen ? ' and closed it' : ''}. Its file on your computer is not changed; open it again to use it.`);
  };

  const newWorkflow = async () => {
    if (!(await guard())) return;
    const w = emptyWorkflow();
    setOpenWorkflow({ workflow: w, saved: JSON.stringify(w) });
  };

  /** Normalised copy checked by the server (names, steps, variables and attached test data). */
  const validated = async (): Promise<Workflow | undefined> => {
    try {
      return await api.post<Workflow>('/api/workflows/validate', { workflow: draft });
    } catch (e) {
      notify('error', `The workflow cannot be saved: ${(e as Error).message}`);
      return undefined;
    }
  };

  const saved = (w: Workflow, patch: Partial<OpenWorkflow>) => setOpenWorkflow((o) => (o ? { ...o, ...patch, workflow: w, saved: JSON.stringify(w) } : o));

  const saveAs = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const w = await validated();
      if (!w) return;
      const res = await saveToLocation('workflow', openWorkflow?.fileName ? `${openWorkflow.fileName} copy` : w.name, JSON.stringify(w, null, 2));
      if (!res) return;
      saved(w, { fileName: displayName(res.name), handle: res.handle });
      notify('success', `Workflow “${w.name}” saved to “${res.name}”${res.handle ? '' : ' (downloaded; this browser cannot choose a location)'}.`);
    } catch (e) {
      notify('error', `Could not save the file: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    if (!openWorkflow?.handle) return saveAs();
    setBusy(true);
    try {
      const w = await validated();
      if (!w) return;
      await writeToHandle(openWorkflow.handle, JSON.stringify(w, null, 2));
      saved(w, {});
      notify('success', `Workflow “${w.name}” saved to “${openWorkflow.handle.name}”.`);
    } catch (e) {
      notify('error', `Could not write the file: ${(e as Error).message}. Use Save as… to choose a location again.`);
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!openWorkflow || !(await confirm('Discard changes?', openWorkflow.fileName ? `All unsaved changes are lost and the workflow returns to its last saved state (“${openWorkflow.fileName}”).` : 'All unsaved changes are lost.', 'Discard changes', true))) return;
    setOpenWorkflow((o) => (o ? { ...o, workflow: JSON.parse(o.saved) as Workflow } : o));
    notify('info', 'Unsaved workflow changes were discarded.');
  };

  const addStep = () => update({ steps: [...draft!.steps, { id: newId(), serviceId: '', testCaseFile: '', cases: [], caseIds: [], options: {} }] });
  const moveStep = (i: number, delta: number) => {
    const steps = [...draft!.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + delta, 0, s);
    update({ steps });
  };
  const removeStep = async (step: WorkflowStep, n: number) => {
    const used = draft!.variables.filter((v) => v.stepId === step.id || v.toStepId === step.id);
    if (!(await confirm(`Remove step ${n}?`, used.length ? `The variable(s) ${used.map((v) => v.name).join(', ')} mapped from or to this step are removed as well.` : 'The step is removed from the workflow when you save.', 'Remove step', true))) return;
    edit((w) => ({ ...w, steps: w.steps.filter((s) => s.id !== step.id), variables: w.variables.filter((v) => v.stepId !== step.id && v.toStepId !== step.id) }));
  };

  /** Loads a test-case file from the user's computer into a step; its cases are stored in the workflow. */
  const loadCases = async (step: WorkflowStep, n: number) => {
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('testcases');
    } catch (e) {
      return notify('error', `Could not open the file: ${(e as Error).message}`);
    }
    if (!picked) return;
    try {
      const data = parseJsonFile(picked.text, picked.name) as Partial<TestCaseFile>;
      const serviceId = step.serviceId || services.find((s) => s.id === data?.serviceId)?.id;
      if (!serviceId) throw new Error(`“${picked.name}” belongs to a service that is not imported. Choose the service of step ${n} first.`);
      const r = await api.post<{ cases: TestCase[]; issues: string[] }>('/api/testcases/validate', { serviceId, content: picked.text });
      if (r.cases.length === 0) throw new Error(`“${picked.name}” contains no test cases.`);
      edit((w) => ({
        ...w,
        // Pre-select every enabled case; the user can untick any of them.
        steps: w.steps.map((s) => (s.id === step.id ? { ...s, serviceId, testCaseFile: displayName(picked.name), cases: r.cases, caseIds: r.cases.filter((c) => c.enabled).map((c) => c.id), options: {} } : s)),
        variables: w.variables.filter((v) => v.stepId !== step.id && v.toStepId !== step.id),
      }));
      notify(r.issues.length ? 'warning' : 'info', `Step ${n}: loaded ${r.cases.length} test case(s) from “${picked.name}”.${r.issues.length ? ` ${r.issues.join(' ')}` : ''}`);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  /** Uses test cases saved in the Studio Library for a step; like a file, its cases are stored in the workflow. */
  const applyLibraryItem = (step: WorkflowStep, n: number, itemId: string) => {
    const item = library.items.find((i) => i.id === itemId);
    if (!item) return;
    if (item.cases.length === 0) return notify('error', `“${item.name}” in the Studio Library contains no test cases.`);
    edit((w) => ({
      ...w,
      steps: w.steps.map((s) => (s.id === step.id ? { ...s, serviceId: item.serviceId, testCaseFile: item.name, cases: item.cases, caseIds: item.cases.filter((c) => c.enabled).map((c) => c.id), options: {} } : s)),
      variables: w.variables.filter((v) => v.stepId !== step.id && v.toStepId !== step.id),
    }));
    notify('info', `Step ${n}: using ${item.cases.length} test case(s) from “${item.name}” in the Studio Library.`);
  };

  const toggleCase = (step: WorkflowStep, caseId: string, on: boolean) => {
    const next = new Set(step.caseIds);
    if (on) next.add(caseId);
    else next.delete(caseId);
    updateStep(step.id, { caseIds: step.cases.map((c) => c.id).filter((id) => next.has(id)) });
  };

  const addVariable = () => {
    const step = draft!.steps.find((s) => s.caseIds.length);
    update({ variables: [...draft!.variables, { id: newId(), name: `var${draft!.variables.length + 1}`, stepId: step?.id ?? '', caseId: step?.caseIds[0] ?? '', from: 'response', source: 'jsonPath', path: '' }] });
  };

  /** "Read from: Variable" reads a ${variable} of the request, so it only goes with "Value from: Request". */
  const changeVarFrom = async (v: WorkflowVariable, from: 'request' | 'response') => {
    if (from === 'response' && v.source === 'variable') {
      const ok = await confirm(
        'Variable can only be read from the request',
        <>“Read from: <strong>Variable</strong>” takes the value a <code>{'${variable}'}</code> had in the <strong>request</strong> of the test case, so it cannot be used with “Value from: Response”. Switch to <strong>Response</strong> and clear <strong>Variable</strong> from “Read from”?</>,
        'Switch to Response',
      );
      if (!ok) return;
      const step = draft!.steps.find((s) => s.id === v.stepId);
      const soap = services.find((x) => x.id === step?.serviceId)?.protocol === 'SOAP';
      return updateVar(v.id, { from, source: soap ? 'xmlElement' : 'jsonPath', path: '' });
    }
    updateVar(v.id, { from });
  };

  const changeVarSource = async (v: WorkflowVariable, source: Extraction['source']) => {
    if (source === 'variable' && (v.from ?? 'response') === 'response') {
      const ok = await confirm(
        'Variable is read from the request',
        <>“Read from: <strong>Variable</strong>” takes the value a <code>{'${variable}'}</code> had in the <strong>request</strong> of the test case, but “Value from” is <strong>Response</strong>. Switch “Value from” to <strong>Request</strong> and read a variable?</>,
        'Switch to Request',
      );
      if (!ok) return;
      return updateVar(v.id, { source, from: 'request', path: '' });
    }
    updateVar(v.id, source === 'variable' || v.source === 'variable' ? { source, path: '' } : { source });
  };

  const stepLabel = (s: WorkflowStep, i: number) => `Step ${i + 1} · ${services.find((x) => x.id === s.serviceId)?.name ?? 'choose a service'}`;
  const extractedByCases = draft ? draft.steps.flatMap((s, i) => s.cases.filter((c) => s.caseIds.includes(c.id)).flatMap((c) => c.extract.map((x) => `${x.name} (step ${i + 1})`))) : [];

  return (
    <>
      <div className="page-head">
        <h1>Workflows</h1>
        <p className="lead">Chain test cases of one or more services into a workflow that runs in the order you set. Workflows are saved to a file on your computer and opened from there.</p>
      </div>

      <Card>
        <div className="toolbar wrap">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void newWorkflow()}>+ New workflow</button>
          <button type="button" className="btn secondary" disabled={busy} onClick={() => void openFile()}>📂 Open workflow file…</button>
          {draft && (
            <>
              <span className="spacer" />
              <button type="button" className="btn primary" disabled={busy || (!dirty && !!openWorkflow?.fileName)} onClick={() => void save()}>Save workflow</button>
              <button type="button" className="btn danger-outline" disabled={busy || !dirty} onClick={() => void discard()}>Discard changes</button>
              <button type="button" className="btn secondary" disabled={busy} onClick={() => void saveAs()}>Save as…</button>
              <button type="button" className="btn secondary" disabled={busy || draft.steps.length === 0} onClick={() => navigate('runworkflow', 'open')}>{dirty || !openWorkflow?.fileName ? '▶ Run without saving' : '▶ Run…'}</button>
            </>
          )}
          {busy && <Spinner label="Working…" />}
        </div>
        {draft && (
          <div className="file-status" aria-live="polite">
            <span>File: <strong>{openWorkflow?.fileName ?? 'not saved yet'}</strong>{openWorkflow?.fileName && !openWorkflow.handle && <small className="muted"> · Save asks for a location</small>}</span>
            {dirty ? <Badge tone="warn">● Unsaved changes</Badge> : openWorkflow?.fileName ? <Badge tone="good">✓ Saved</Badge> : null}
            <span className="muted">{draft.steps.length} step(s)</span>
            {draft.id && <span>Workflow id: <code className="tc-id" aria-label="Workflow id">{draft.id}</code></span>}
          </div>
        )}
        {!canPickLocation() && <p className="muted">This browser cannot show a Save dialog: workflow files are downloaded to your Downloads folder instead.</p>}
      </Card>

      {(library.workflows?.length ?? 0) > 0 && (
        <Card title={`Saved workflows (${library.workflows!.length})`} id="wf-library-title">
          <Help>Workflows opened or saved in this session, newest first. <strong>Open</strong> loads a workflow as last saved. The list is cleared when you sign out; the workflow files stay on your computer.</Help>
          <ul className="library-list" aria-label="Saved workflows">
            {library.workflows!.map((x) => {
              const isOpen = draft?.id === x.id;
              return (
                <li key={x.id} className={`library-item ${isOpen ? 'selected' : ''}`}>
                  <span className="library-name">
                    <strong><code className="tc-id">{x.id}</code> {x.name}</strong>
                    <small className="muted">{x.fileName ? `file “${x.fileName}”` : 'no file'} · {x.workflow.steps.length} step(s){x.workflow.testData ? ' · test data' : ''} · saved {new Date(x.savedAt).toLocaleTimeString()}</small>
                  </span>
                  <span className="row-actions">
                    {isOpen ? <Badge tone="info">Open</Badge> : <button type="button" className="btn small secondary" disabled={busy} onClick={() => void openSaved(x.id)} aria-label={`Open workflow ${x.name}`}>Open</button>}
                    <button type="button" className="btn small danger-outline" onClick={() => void removeSaved(x.id, x.name)} aria-label={`Remove workflow ${x.name} from the list`}>Remove</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {!draft ? (
        <Card><Empty>Create a new workflow, or open a workflow file from your computer.</Empty></Card>
      ) : (
        <Card title={`${draft.name ? `Edit: ${draft.name}` : 'New workflow'}${draft.id ? ` · ${draft.id}` : ''}`} id="wf-edit-title">
          <div className="grid-2 tight">
            <div className="field">
              <label htmlFor="wf-name">Workflow name</label>
              <input id="wf-name" value={draft.name} onChange={(e) => update({ name: e.target.value })} placeholder="e.g. Login → balance → transfer" />
            </div>
            <div className="field">
              <label htmlFor="wf-desc">Description (optional)</label>
              <input id="wf-desc" value={draft.description} onChange={(e) => update({ description: e.target.value })} />
            </div>
          </div>

          <h3>Steps (run top to bottom)</h3>
          <Help>
            Each step runs the selected test cases of a test-case file you load from your computer, in the file’s order; the cases are stored in the workflow. For every selected case choose how its request
            gets the values of its <code>{'${variables}'}</code>: <strong>Run time</strong> (the values from the test data when a file is given, otherwise the run pauses and asks you in a pop-up) or <strong>Random data</strong> (new random values on every run, shaped by the variable name; credentials keep their test-data or environment value). Values passed between steps are never replaced.
            <strong> Skip</strong> keeps a case in the workflow but does not run it.
          </Help>
          {draft.steps.length === 0 && <Empty>No steps yet. Add the first step.</Empty>}
          <ol className="wf-steps">
            {draft.steps.map((s, i) => (
              <li key={s.id} className="wf-step" aria-label={`Step ${i + 1}`}>
                <div className="wf-step-head">
                  <strong>{stepLabel(s, i)}</strong>
                  <span className="row-actions">
                    <button type="button" className="icon-btn" disabled={i === 0} onClick={() => moveStep(i, -1)} aria-label={`Move step ${i + 1} up`}>↑</button>
                    <button type="button" className="icon-btn" disabled={i === draft.steps.length - 1} onClick={() => moveStep(i, 1)} aria-label={`Move step ${i + 1} down`}>↓</button>
                    <button type="button" className="icon-btn danger" onClick={() => void removeStep(s, i + 1)} aria-label={`Remove step ${i + 1}`}>🗑</button>
                  </span>
                </div>
                <div className="grid-2 tight">
                  <div className="field">
                    <label htmlFor={`wf-svc-${s.id}`}>Service</label>
                    <select id={`wf-svc-${s.id}`} value={s.serviceId} onChange={(e) => edit((w) => ({ ...w, steps: w.steps.map((x) => (x.id === s.id ? { ...x, serviceId: e.target.value, testCaseFile: '', cases: [], caseIds: [], options: {} } : x)), variables: w.variables.filter((v) => v.stepId !== s.id && v.toStepId !== s.id) }))}>
                      <option value="">— choose a service —</option>
                      {services.map((x) => <option key={x.id} value={x.id}>{serviceLabel(x)}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <span className="label">Test-case file</span>
                    <div className="toolbar">
                      <span>{s.testCaseFile ? <strong>{s.testCaseFile}</strong> : <span className="muted">none loaded</span>}</span>
                      <button type="button" className="btn small secondary" onClick={() => void loadCases(s, i + 1)}>📂 {s.cases.length ? `Replace file of step ${i + 1}…` : `Load test-case file for step ${i + 1}…`}</button>
                    </div>
                  </div>
                  <div className="field">
                    {(() => {
                      const items = library.items.filter((x) => (!s.serviceId || x.serviceId === s.serviceId) && services.some((svc) => svc.id === x.serviceId));
                      return items.length ? (
                        <>
                          <label htmlFor={`wf-lib-${s.id}`}>Or use test cases from the Studio Library</label>
                          <select id={`wf-lib-${s.id}`} value="" onChange={(e) => e.target.value && applyLibraryItem(s, i + 1, e.target.value)}>
                            <option value="">— choose saved test cases —</option>
                            {items.map((x) => <option key={x.id} value={x.id}>{x.name} — {services.find((svc) => svc.id === x.serviceId)?.name} ({x.cases.length} case(s))</option>)}
                          </select>
                        </>
                      ) : (
                        <>
                          <span className="label">Or use test cases from the Studio Library</span>
                          <small className="muted">{s.serviceId ? 'No test cases of this service in the Studio Library.' : 'The Studio Library is empty.'} Use <strong>Save in Studio Library</strong> on the Test cases page.</small>
                        </>
                      );
                    })()}
                  </div>
                </div>
                {s.cases.length > 0 && (
                  <fieldset className="wf-cases">
                    <legend>Test cases ({s.caseIds.length} of {s.cases.length} selected)</legend>
                    <div className="toolbar">
                      <button type="button" className="btn small secondary" onClick={() => updateStep(s.id, { caseIds: s.cases.map((c) => c.id) })}>Select all</button>
                      <button type="button" className="btn small secondary" onClick={() => updateStep(s.id, { caseIds: [] })}>Select none</button>
                    </div>
                    <ul className="plain wf-case-list">
                      {s.cases.map((c, ci) => {
                        const included = s.caseIds.includes(c.id);
                        const opt = s.options[c.id] ?? NO_OPTIONS;
                        return (
                          <li key={c.id} className={`wf-case ${opt.skip ? 'skipped' : ''}`}>
                            <label className="check">
                              <input type="checkbox" checked={included} onChange={(e) => toggleCase(s, c.id, e.target.checked)} aria-label={`Step ${i + 1}: include ${c.name}`} />
                              <span>{ci + 1}. {c.testCaseId && <code className="tc-id">{c.testCaseId}</code>} {c.name} {c.status === 'draft' && <Badge tone="warn">Draft</Badge>} {!c.enabled && <Badge tone="neutral">Disabled</Badge>} {c.extract.length > 0 && <Badge tone="info">sets {c.extract.map((x) => x.name).join(', ')}</Badge>} {included && opt.skip && <Badge tone="neutral">Skipped</Badge>}</span>
                            </label>
                            {included && (
                              <span className="wf-case-opts">
                                <label>
                                  Request data{' '}
                                  <select value={opt.data === 'random' ? 'random' : 'prompt'} aria-label={`Step ${i + 1}: request data for ${c.name}`} onChange={(e) => setOption(s, c.id, { data: e.target.value as CaseDataMode })}>
                                    {DATA_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                  </select>
                                </label>
                                <label className="check">
                                  <input type="checkbox" checked={opt.skip} aria-label={`Step ${i + 1}: skip ${c.name}`} onChange={(e) => setOption(s, c.id, { skip: e.target.checked })} /> Skip
                                </label>
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </fieldset>
                )}
              </li>
            ))}
          </ol>
          <button type="button" className="btn secondary" onClick={addStep}>+ Add step</button>

          <h3>Variables passed between steps</h3>
          <Help>
            Read a value from the <strong>request</strong> a case sends or from the <strong>response</strong> it gets, and use it in any later case as <code>{'${name}'}</code> (in the body, headers or REST
            path). Examples: take <code>SessionToken</code> from the Login <strong>response</strong> in step 1 and use <code>{'${SessionToken}'}</code> in step 2; or take <code>AccountId</code> from the
            <strong> request</strong> of step 1 (the value actually sent, after its own variables are filled in) to send the same account in step 2. With <strong>Read from: Variable</strong> (only with
            “Value from: Request”) you pick one of the case’s <code>{'${variables}'}</code> and get the value it had in that request. Values that test cases already extract themselves are
            passed on automatically too.
            Choose <strong>To step</strong> and <strong>Destination test case</strong> to pass the value only to that occurrence.
            The same name can have different sources for different destinations (for example, step 1 to step 2 and step 3 to step 4).
            <strong> All later cases</strong> keeps the original workflow-wide behavior.
          </Help>
          {extractedByCases.length > 0 && <p className="muted">Already extracted by the selected test cases: <code>{extractedByCases.join(', ')}</code></p>}
          {draft.variables.map((v, vi) => {
            const step = draft.steps.find((s) => s.id === v.stepId);
            const stepCases = step ? step.cases.filter((c) => step.caseIds.includes(c.id)) : [];
            const targetStep = draft.steps.find((s) => s.id === v.toStepId);
            return (
              <div key={v.id} className="wf-var" role="group" aria-label={`Variable ${vi + 1}`}>
                <div className="field">
                  <label htmlFor={`wfv-name-${v.id}`}>Name</label>
                  <input id={`wfv-name-${v.id}`} value={v.name} onChange={(e) => updateVar(v.id, { name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor={`wfv-step-${v.id}`}>From step</label>
                  <select id={`wfv-step-${v.id}`} value={v.stepId} onChange={(e) => { const st = draft.steps.find((s) => s.id === e.target.value); updateVar(v.id, { stepId: e.target.value, caseId: st?.caseIds[0] ?? '' }); }}>
                    <option value="">— step —</option>
                    {draft.steps.map((s, i) => <option key={s.id} value={s.id}>{stepLabel(s, i)}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`wfv-from-${v.id}`}>Value from</label>
                  <select id={`wfv-from-${v.id}`} value={v.from ?? 'response'} onChange={(e) => void changeVarFrom(v, e.target.value as 'request' | 'response')}>
                    <option value="request">Request</option>
                    <option value="response">Response</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`wfv-case-${v.id}`}>Test case</label>
                  <select id={`wfv-case-${v.id}`} value={v.caseId} onChange={(e) => updateVar(v.id, { caseId: e.target.value })}>
                    <option value="">— test case —</option>
                    {stepCases.map((c) => <option key={c.id} value={c.id}>{c.testCaseId ? `${c.testCaseId} · ` : ''}{c.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={`wfv-to-step-${v.id}`}>To step</label>
                  <select id={`wfv-to-step-${v.id}`} value={v.toStepId ?? ''} onChange={(e) => {
                    const target = draft.steps.find((s) => s.id === e.target.value);
                    updateVar(v.id, { toStepId: target?.id, toCaseId: target ? target.caseIds[0] ?? '' : undefined });
                  }}>
                    <option value="">All later cases</option>
                    {draft.steps.map((s, i) => <option key={s.id} value={s.id}>{stepLabel(s, i)}</option>)}
                  </select>
                </div>
                {v.toStepId && <div className="field">
                  <label htmlFor={`wfv-to-case-${v.id}`}>Destination test case</label>
                  <select id={`wfv-to-case-${v.id}`} value={v.toCaseId ?? ''} onChange={(e) => updateVar(v.id, { toCaseId: e.target.value })}>
                    <option value="">— test case —</option>
                    {targetStep?.cases.filter((c) => targetStep.caseIds.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.testCaseId ? `${c.testCaseId} · ` : ''}{c.name}</option>)}
                  </select>
                </div>}
                <div className="field">
                  <label htmlFor={`wfv-src-${v.id}`}>Read from</label>
                  <select id={`wfv-src-${v.id}`} value={v.source} onChange={(e) => void changeVarSource(v, e.target.value as Extraction['source'])}>
                    {Object.entries(SOURCE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
                {v.source === 'variable' ? (
                  <div className="field">
                    <label htmlFor={`wfv-path-${v.id}`}>Request variable</label>
                    <select id={`wfv-path-${v.id}`} value={v.path} onChange={(e) => updateVar(v.id, { path: e.target.value })}>
                      <option value="">— variable —</option>
                      {(() => {
                        const tc = stepCases.find((c) => c.id === v.caseId);
                        const names = tc ? placeholderNames(tc) : [];
                        if (v.path && !names.includes(v.path)) names.push(v.path);
                        return names.map((n) => <option key={n} value={n}>{`\${${n}}`}</option>);
                      })()}
                    </select>
                  </div>
                ) : (
                  <div className="field">
                    <label htmlFor={`wfv-path-${v.id}`}>{SOURCE_LABELS[v.source]}</label>
                    <input id={`wfv-path-${v.id}`} value={v.path} placeholder={SOURCE_HINTS[v.source]} onChange={(e) => updateVar(v.id, { path: e.target.value })} />
                  </div>
                )}
                <button type="button" className="icon-btn danger" onClick={() => update({ variables: draft.variables.filter((x) => x.id !== v.id) })} aria-label={`Remove variable ${v.name || vi + 1}`}>×</button>
              </div>
            );
          })}
          <button type="button" className="btn small secondary" disabled={!draft.steps.some((s) => s.caseIds.length)} onClick={addVariable}>+ Add variable</button>

          {draft.name.trim() && target ? (
            <TestDataPanel
              idPrefix="wf"
              target={target}
              data={draft.testData}
              onChange={(testData) => update({ testData })}
              templateName={draft.name}
              help={
                <>
                  Write the data as <code>{`{"${draft.id || 'WF001'}": {"TC001": ["value 1", "value 2"]}}`}</code>: the workflow id, then for each test-case id the values of its variables in the
                  order shown in the data layout. Several workflows can share one file. <strong>Verify data file</strong> checks a file without applying it; <strong>Upload</strong> maps the data onto the
                  workflow and saves it with the workflow. Data that does not fit (unknown ids, too few or too many values, text where a number is expected) is rejected with the test-case id and reason.
                </>
              }
            />
          ) : (
            <p className="muted">Name the workflow and add steps to download a test-data template.</p>
          )}
        </Card>
      )}
    </>
  );
}
