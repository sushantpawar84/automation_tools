/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useState } from 'react';
import type { Extraction, TestCase, TestCaseFile, TestCaseFileInfo, Workflow, WorkflowStep, WorkflowVariable } from '../../../shared/types.ts';
import { api, newId } from '../api.ts';
import { Badge, Card, Empty, Help, Spinner } from '../components/ui.tsx';
import { serviceLabel, useApp } from '../state.tsx';

const SOURCE_LABELS: Record<Extraction['source'], string> = { jsonPath: 'JSON path', xmlElement: 'XML element', header: 'Response header' };
const SOURCE_HINTS: Record<Extraction['source'], string> = { jsonPath: 'e.g. data.accountId or items[0].id', xmlElement: 'element name, e.g. SessionToken', header: 'e.g. Location' };

const emptyWorkflow = (): Workflow => ({ id: '', name: '', description: '', steps: [], variables: [] });

export function WorkflowsPage() {
  const { services, notify, confirm, navigate, routeParam } = useApp();
  const [list, setList] = useState<Workflow[]>([]);
  const [files, setFiles] = useState<TestCaseFileInfo[]>();
  const [selectedId, setSelectedId] = useState<string | undefined>(routeParam);
  const [draft, setDraft] = useState<Workflow>();
  const [saved, setSaved] = useState<string>('');
  const [cases, setCases] = useState<Record<string, TestCase[] | 'loading' | 'missing'>>({});
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const [wfs, tcf] = await Promise.all([api.get<Workflow[]>('/api/workflows'), api.get<TestCaseFileInfo[]>('/api/testcases')]);
      setList(wfs);
      setFiles(tcf);
      return wfs;
    } catch (e) {
      notify('error', (e as Error).message);
      return [];
    }
  };

  useEffect(() => {
    void load().then((wfs) => {
      const w = wfs.find((x) => x.id === routeParam);
      if (w) open(w);
    });
  }, []);

  const dirty = !!draft && JSON.stringify(draft) !== saved;

  const open = (w: Workflow) => {
    setSelectedId(w.id || undefined);
    setDraft(structuredClone(w));
    setSaved(JSON.stringify(w));
  };

  const guard = async () => !dirty || confirm('Discard unsaved changes?', 'The workflow being edited has unsaved changes.', 'Discard', true);

  // Load the cases of every test-case file used by a step.
  const usedFiles = useMemo(() => [...new Set((draft?.steps ?? []).map((s) => s.testCaseFile).filter(Boolean))], [draft?.steps]);
  useEffect(() => {
    for (const f of usedFiles) {
      if (cases[f]) continue;
      setCases((c) => ({ ...c, [f]: 'loading' }));
      api.get<{ file: TestCaseFile }>(`/api/testcases/${encodeURIComponent(f)}`).then(
        ({ file }) => setCases((c) => ({ ...c, [f]: file.cases })),
        () => setCases((c) => ({ ...c, [f]: 'missing' })),
      );
    }
  }, [usedFiles]);
  const casesOf = (file: string): TestCase[] => (Array.isArray(cases[file]) ? (cases[file] as TestCase[]) : []);

  const update = (patch: Partial<Workflow>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const updateStep = (id: string, patch: Partial<WorkflowStep>) => update({ steps: draft!.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const updateVar = (id: string, patch: Partial<WorkflowVariable>) => update({ variables: draft!.variables.map((v) => (v.id === id ? { ...v, ...patch } : v)) });

  const addStep = () => update({ steps: [...draft!.steps, { id: newId(), serviceId: '', testCaseFile: '', caseIds: [] }] });
  const moveStep = (i: number, delta: number) => {
    const steps = [...draft!.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + delta, 0, s);
    update({ steps });
  };
  const removeStep = async (step: WorkflowStep, n: number) => {
    const used = draft!.variables.filter((v) => v.stepId === step.id);
    if (!(await confirm(`Remove step ${n}?`, used.length ? `The variable(s) ${used.map((v) => v.name).join(', ')} taken from this step are removed as well.` : 'The step is removed from the workflow when you save.', 'Remove step', true))) return;
    update({ steps: draft!.steps.filter((s) => s.id !== step.id), variables: draft!.variables.filter((v) => v.stepId !== step.id) });
  };

  const chooseFile = async (step: WorkflowStep, name: string) => {
    updateStep(step.id, { testCaseFile: name, caseIds: [] });
    if (!name) return;
    try {
      const { file } = await api.get<{ file: TestCaseFile }>(`/api/testcases/${encodeURIComponent(name)}`);
      setCases((c) => ({ ...c, [name]: file.cases }));
      // Pre-select every enabled case; the user can untick any of them.
      setDraft((d) => (d ? { ...d, steps: d.steps.map((s) => (s.id === step.id ? { ...s, caseIds: file.cases.filter((c) => c.enabled).map((c) => c.id) } : s)), variables: d.variables.filter((v) => v.stepId !== step.id) } : d));
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const toggleCase = (step: WorkflowStep, caseId: string, on: boolean) => {
    const order = casesOf(step.testCaseFile).map((c) => c.id);
    const next = new Set(step.caseIds);
    if (on) next.add(caseId);
    else next.delete(caseId);
    updateStep(step.id, { caseIds: order.filter((id) => next.has(id)) });
  };

  const addVariable = () => {
    const step = draft!.steps.find((s) => s.caseIds.length);
    update({ variables: [...draft!.variables, { id: newId(), name: `var${draft!.variables.length + 1}`, stepId: step?.id ?? '', caseId: step?.caseIds[0] ?? '', source: 'jsonPath', path: '' }] });
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const w = draft.id
        ? await api.put<Workflow>(`/api/workflows/${encodeURIComponent(draft.id)}`, { workflow: draft })
        : await api.post<Workflow>('/api/workflows', { workflow: draft });
      open(w);
      await load();
      notify('success', `Workflow “${w.name}” saved with ${w.steps.length} step(s).`);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft?.id || !(await confirm('Delete workflow?', `“${draft.name}” will be deleted. Test-case files and past run reports are kept.`, 'Delete workflow', true))) return;
    try {
      await api.del(`/api/workflows/${encodeURIComponent(draft.id)}`);
      setDraft(undefined);
      setSelectedId(undefined);
      await load();
      notify('success', 'Workflow deleted.');
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  if (files === undefined) return <><div className="page-head"><h1>Workflows</h1></div><Spinner label="Loading…" /></>;

  if (files.length === 0) {
    return (
      <>
        <div className="page-head"><h1>Workflows</h1></div>
        <Empty>
          A workflow is built from saved test cases. Create and save test cases for your services first.{' '}
          <button type="button" className="link-btn" onClick={() => navigate('testcases')}>Go to Test cases</button>
        </Empty>
      </>
    );
  }

  const stepLabel = (s: WorkflowStep, i: number) => `Step ${i + 1} · ${services.find((x) => x.id === s.serviceId)?.name ?? 'choose a service'}`;
  const extractedByCases = draft ? draft.steps.flatMap((s, i) => casesOf(s.testCaseFile).filter((c) => s.caseIds.includes(c.id)).flatMap((c) => c.extract.map((x) => `${x.name} (step ${i + 1})`))) : [];

  return (
    <>
      <div className="page-head">
        <h1>Workflows</h1>
        <p className="lead">Chain saved test cases of one or more services into a workflow that runs in the order you set. Values taken from one response can be passed to later steps.</p>
      </div>
      <div className="split">
        <Card title="Saved workflows" id="wf-list-title" actions={<button type="button" className="btn small primary" onClick={async () => { if (await guard()) open(emptyWorkflow()); }}>+ New workflow</button>}>
          {list.length === 0 ? <Empty>No workflows yet.</Empty> : (
            <ul className="plain nav-list">
              {list.map((w) => (
                <li key={w.id}>
                  <button type="button" className={`tree-item ${selectedId === w.id ? 'selected' : ''}`} aria-current={selectedId === w.id ? 'true' : undefined} onClick={async () => { if (selectedId !== w.id && (await guard())) open(w); }}>
                    {w.name} <small className="muted">· {w.steps.length} step(s)</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {!draft ? (
          <Card><Empty>Select a workflow or create a new one.</Empty></Card>
        ) : (
          <Card title={draft.id ? `Edit: ${draft.name || '(unnamed)'}` : 'New workflow'} id="wf-edit-title" actions={
            <>
              {dirty && <Badge tone="warn">● Unsaved changes</Badge>}
              {draft.id && <button type="button" className="btn small danger-outline" onClick={() => void remove()}>Delete</button>}
              {draft.id && <button type="button" className="btn small secondary" disabled={dirty} title={dirty ? 'Save first' : undefined} onClick={() => navigate('runworkflow', draft.id)}>▶ Run…</button>}
              <button type="button" className="btn small primary" disabled={busy || !dirty} onClick={() => void save()}>Save workflow</button>
            </>
          }>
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
            <Help>Each step runs the selected test cases of one saved test-case file, in the file’s order. A service can appear in several steps. Disabled and draft cases are reported as skipped or blocked when the workflow runs.</Help>
            {draft.steps.length === 0 && <Empty>No steps yet. Add the first step.</Empty>}
            <ol className="wf-steps">
              {draft.steps.map((s, i) => {
                const svcFiles = files.filter((f) => f.serviceId === s.serviceId);
                const fc = cases[s.testCaseFile];
                return (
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
                        <select id={`wf-svc-${s.id}`} value={s.serviceId} onChange={(e) => { updateStep(s.id, { serviceId: e.target.value, testCaseFile: '', caseIds: [] }); update({ variables: draft.variables.filter((v) => v.stepId !== s.id) }); }}>
                          <option value="">— choose a service —</option>
                          {services.filter((x) => files.some((f) => f.serviceId === x.id)).map((x) => <option key={x.id} value={x.id}>{serviceLabel(x)}</option>)}
                        </select>
                      </div>
                      <div className="field">
                        <label htmlFor={`wf-file-${s.id}`}>Test-case file</label>
                        <select id={`wf-file-${s.id}`} value={s.testCaseFile} disabled={!s.serviceId} onChange={(e) => void chooseFile(s, e.target.value)}>
                          <option value="">— choose a file —</option>
                          {svcFiles.map((f) => <option key={f.name} value={f.name}>{f.name} ({f.caseCount})</option>)}
                          {s.testCaseFile && !svcFiles.some((f) => f.name === s.testCaseFile) && <option value={s.testCaseFile}>{s.testCaseFile} (missing)</option>}
                        </select>
                      </div>
                    </div>
                    {s.testCaseFile && (
                      fc === 'loading' ? <Spinner label="Loading test cases…" /> :
                      fc === 'missing' ? <p className="field-error">The file “{s.testCaseFile}” was not found. Choose another file.</p> : (
                        <fieldset className="wf-cases">
                          <legend>Test cases ({s.caseIds.length} of {casesOf(s.testCaseFile).length} selected)</legend>
                          <div className="toolbar">
                            <button type="button" className="btn small secondary" onClick={() => updateStep(s.id, { caseIds: casesOf(s.testCaseFile).map((c) => c.id) })}>Select all</button>
                            <button type="button" className="btn small secondary" onClick={() => updateStep(s.id, { caseIds: [] })}>Select none</button>
                          </div>
                          {casesOf(s.testCaseFile).map((c, ci) => (
                            <label key={c.id} className="check">
                              <input type="checkbox" checked={s.caseIds.includes(c.id)} onChange={(e) => toggleCase(s, c.id, e.target.checked)} aria-label={`Step ${i + 1}: include ${c.name}`} />
                              <span>{ci + 1}. {c.name} {c.status === 'draft' && <Badge tone="warn">Draft</Badge>} {!c.enabled && <Badge tone="neutral">Disabled</Badge>} {c.extract.length > 0 && <Badge tone="info">sets {c.extract.map((x) => x.name).join(', ')}</Badge>}</span>
                            </label>
                          ))}
                        </fieldset>
                      )
                    )}
                  </li>
                );
              })}
            </ol>
            <button type="button" className="btn secondary" onClick={addStep}>+ Add step</button>

            <h3>Variables passed between steps</h3>
            <Help>
              Read a value from the response of a case and use it in any later case as <code>{'${name}'}</code> (in the body, headers or REST path). Example: take <code>SessionToken</code> from the
              Login response in step 1 and use <code>{'${SessionToken}'}</code> in step 2. Values that test cases already extract themselves are passed on automatically too.
            </Help>
            {extractedByCases.length > 0 && <p className="muted">Already extracted by the selected test cases: <code>{extractedByCases.join(', ')}</code></p>}
            {draft.variables.map((v, vi) => {
              const step = draft.steps.find((s) => s.id === v.stepId);
              const stepCases = step ? casesOf(step.testCaseFile).filter((c) => step.caseIds.includes(c.id)) : [];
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
                    <label htmlFor={`wfv-case-${v.id}`}>Response of test case</label>
                    <select id={`wfv-case-${v.id}`} value={v.caseId} onChange={(e) => updateVar(v.id, { caseId: e.target.value })}>
                      <option value="">— test case —</option>
                      {stepCases.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`wfv-src-${v.id}`}>Read from</label>
                    <select id={`wfv-src-${v.id}`} value={v.source} onChange={(e) => updateVar(v.id, { source: e.target.value as Extraction['source'] })}>
                      {Object.entries(SOURCE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`wfv-path-${v.id}`}>{SOURCE_LABELS[v.source]}</label>
                    <input id={`wfv-path-${v.id}`} value={v.path} placeholder={SOURCE_HINTS[v.source]} onChange={(e) => updateVar(v.id, { path: e.target.value })} />
                  </div>
                  <button type="button" className="icon-btn danger" onClick={() => update({ variables: draft.variables.filter((x) => x.id !== v.id) })} aria-label={`Remove variable ${v.name || vi + 1}`}>×</button>
                </div>
              );
            })}
            <button type="button" className="btn small secondary" disabled={!draft.steps.some((s) => s.caseIds.length)} onClick={addVariable}>+ Add variable</button>
          </Card>
        )}
      </div>
    </>
  );
}
