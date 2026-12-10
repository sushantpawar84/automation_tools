/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useState } from 'react';
import type { Project, TestCase, TestCaseFile, TestCaseFileInfo } from '../../../shared/types.ts';
import { readinessProblems, validateCase } from '../../../shared/validation.ts';
import { api, ApiError, downloadText, newId, readFileText } from '../api.ts';
import { CaseDialog } from '../components/CaseDialog.tsx';
import { Badge, Card, Empty, Help, ScrollRegion, Spinner } from '../components/ui.tsx';
import { canPickLocation, libraryNameFrom, pickSaveLocation, writeToHandle, type SaveHandle } from '../fileSave.ts';
import { serviceLabel, useApp } from '../state.tsx';
import { mergeCases, newCaseFor, useWorkingSetActions } from '../workingSet.ts';

export function TestCasesPage() {
  const app = useApp();
  const { services, working, setWorking, updateCases, notify, choose, confirm, prompt, navigate } = app;
  const { switchService } = useWorkingSetActions();
  const [files, setFiles] = useState<TestCaseFileInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const service = services.find((s) => s.id === working.serviceId);

  const loadFiles = async (serviceId: string | undefined) => {
    if (!serviceId) return setFiles([]);
    try {
      setFiles(await api.get<TestCaseFileInfo[]>(`/api/testcases?serviceId=${encodeURIComponent(serviceId)}`));
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };
  useEffect(() => {
    void loadFiles(working.serviceId);
  }, [working.serviceId]);

  useEffect(() => {
    if (selectedId && !working.cases.some((c) => c.id === selectedId)) setSelectedId(undefined);
  }, [working.cases, selectedId]);

  const selected = working.cases.find((c) => c.id === selectedId);

  const openFile = async (name: string, force = false) => {
    if (!force && working.dirty && !(await confirm('Discard unsaved changes?', 'Opening another file will discard your unsaved changes.', 'Discard and open', true))) return;
    setBusy(true);
    try {
      const { file, revision } = await api.get<{ file: TestCaseFile; revision: string }>(`/api/testcases/${encodeURIComponent(name)}`);
      setWorking({ serviceId: file.serviceId, fileName: name, revision, cases: file.cases, dirty: false });
      setSelectedId(undefined);
      notify('info', `Opened “${name}” (${file.cases.length} test cases).`);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const fileData = (name: string, cases: TestCase[] = working.cases): TestCaseFile => ({ schemaVersion: 1, name, serviceId: service!.id, serviceName: service!.name, cases });

  /**
   * Cases written by Save as / Export: the ticked cases (in execution order) when any are ticked, otherwise all.
   * Dependencies on cases that are left out are removed so the new file is self-contained.
   */
  const scope = (all = false) => {
    if (all || checked.size === 0) return { cases: working.cases, partial: false, droppedDeps: 0 };
    const ids = new Set(checked);
    let droppedDeps = 0;
    const cases = working.cases
      .filter((c) => ids.has(c.id))
      .map((c) => {
        const deps = c.dependsOn.filter((d) => ids.has(d));
        droppedDeps += c.dependsOn.length - deps.length;
        return deps.length === c.dependsOn.length ? c : { ...c, dependsOn: deps };
      });
    return { cases, partial: true, droppedDeps };
  };

  /** Marks the saved snapshot clean, but keeps edits made while the save was in progress marked as unsaved. */
  const markSaved = (savedCases: TestCase[], fileName: string, revision: string, handle?: SaveHandle | null) =>
    setWorking((w) => ({ ...w, fileName, revision, handle: handle === undefined ? w.handle : (handle ?? undefined), dirty: w.cases !== savedCases }));

  /** Writes to the studio library, asking before an existing file is replaced. Returns undefined when the user declines. */
  const saveToLibrary = async (name: string, data: TestCaseFile): Promise<{ name: string; revision: string } | undefined> => {
    try {
      return await api.post<{ name: string; revision: string }>('/api/testcases', { name, file: data });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) throw e;
      if (!(await confirm('Replace existing file?', `A file named “${name}” already exists in the studio library. Replace it with these test cases?`, 'Replace file', true))) return undefined;
      return api.post<{ name: string; revision: string }>('/api/testcases', { name, file: data, overwrite: true });
    }
  };

  const saveAs = async (all = false): Promise<void> => {
    if (!service) return;
    const { cases, partial, droppedDeps } = scope(all);
    const suggested = working.fileName ? `${working.fileName} copy` : `${service.name.replace(/[^A-Za-z0-9 _.-]+/g, '-').replace(/^-+/, '').slice(0, 50) || 'service'} tests`;
    const what = partial ? `the ${cases.length} selected test case(s)` : `all ${cases.length} test case(s)`;
    const where = await choose(
      'Save as',
      <>
        <p>Save {what} to a new file. The currently open file is not changed.{partial ? '' : ' Tick cases first to save only those.'}</p>
        <p className="muted">
          <strong>Studio library</strong> keeps the file in the studio’s data folder. <strong>Choose location…</strong> lets you pick a folder on this computer; a copy is also kept in the
          studio library so the file can be reopened, run and used in workflows.{canPickLocation() ? '' : ' (This browser cannot open a Save dialog; the file is downloaded instead.)'}
        </p>
      </>,
      [
        { value: 'cancel', label: 'Cancel', variant: 'secondary' },
        { value: 'pick', label: 'Choose location…', variant: 'secondary' },
        { value: 'library', label: 'Studio library', variant: 'primary' },
      ],
    );
    if (!where || where === 'cancel') return;

    let name: string | null;
    let handle: SaveHandle | undefined;
    if (where === 'pick' && canPickLocation()) {
      try {
        handle = await pickSaveLocation(suggested);
      } catch (e) {
        notify('error', `Could not open the Save dialog: ${(e as Error).message}`);
        return;
      }
      if (!handle) return;
      name = libraryNameFrom(handle.name);
    } else {
      name = await prompt('Save as', where === 'pick' ? 'Enter a file name. The file is downloaded and a copy is kept in the studio library.' : `Save ${what} to a new file in the studio library.`, 'File name', suggested, 'Save');
      if (!name) return;
    }

    setBusy(true);
    try {
      const data = fileData(name, cases);
      if (handle) await writeToHandle(handle, JSON.stringify(data, null, 2));
      else if (where === 'pick') downloadText(`${name}.json`, JSON.stringify(data, null, 2));
      const res = await saveToLibrary(name, data);
      if (!res) return;
      const place = handle ? `“${handle.name}” (chosen location) and the studio library as “${res.name}”` : where === 'pick' ? `your downloads and the studio library as “${res.name}”` : `“${res.name}”`;
      const deps = droppedDeps ? ` ${droppedDeps} dependency link(s) to cases that were not selected were removed in the new file.` : '';
      if (partial) {
        notify('success', `Saved ${cases.length} selected test case(s) to ${place}. The open file is unchanged.${deps}`);
      } else {
        markSaved(working.cases, res.name, res.revision, handle ?? null);
        notify('success', `Saved to ${place}. You are now editing this file; the previous file is unchanged.`);
      }
      await loadFiles(service.id);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportCases = () => {
    const { cases, partial } = scope();
    const name = working.fileName ?? 'test-cases';
    downloadText(`${name}${partial ? ' (selected)' : ''}.json`, JSON.stringify(fileData(name, cases), null, 2));
    notify('info', `Exported ${partial ? `${cases.length} selected` : `all ${cases.length}`} test case(s).`);
  };

  const save = async (): Promise<void> => {
    if (!service) return;
    if (!working.fileName) return saveAs(true);
    const fileName = working.fileName;
    const snapshot = working.cases;
    setBusy(true);
    try {
      const put = (overwrite: boolean) => api.put<{ revision: string }>(`/api/testcases/${encodeURIComponent(fileName)}`, { file: fileData(fileName), baseRevision: working.revision, overwrite });
      let res: { revision: string };
      try {
        res = await put(false);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        const answer = await choose('File changed elsewhere', `“${fileName}” was modified after you opened it. What would you like to do?`, [
          { value: 'cancel', label: 'Cancel', variant: 'secondary' },
          { value: 'reload', label: 'Reload file (discard mine)', variant: 'secondary' },
          { value: 'saveas', label: 'Save mine as a new file', variant: 'primary' },
          { value: 'overwrite', label: 'Overwrite with mine', variant: 'danger' },
        ]);
        if (answer === 'reload') {
          setBusy(false);
          return openFile(fileName, true);
        }
        if (answer === 'saveas') {
          setBusy(false);
          return saveAs(true);
        }
        if (answer !== 'overwrite') return;
        res = await put(true);
      }
      markSaved(snapshot, fileName, res.revision);
      let extra = '';
      if (working.handle) {
        try {
          await writeToHandle(working.handle, JSON.stringify(fileData(fileName, snapshot), null, 2));
          extra = ` and “${working.handle.name}” (chosen location)`;
        } catch (e) {
          notify('warning', `Saved to the studio library, but writing “${working.handle.name}” failed: ${(e as Error).message}. Use Save as… to choose the location again.`);
        }
      }
      notify('success', `Saved ${snapshot.length} test case(s) to “${fileName}”${extra}.`);
      await loadFiles(service.id);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addCase = () => {
    if (!service) return;
    const tc = newCaseFor(service, service.operations[0]);
    updateCases((cs) => [...cs, tc]);
    setSelectedId(tc.id);
  };

  const move = (i: number, delta: number) =>
    updateCases((cs) => {
      const next = [...cs];
      const [x] = next.splice(i, 1);
      next.splice(i + delta, 0, x);
      return next;
    });

  const remove = async (tc: TestCase) => {
    const dependents = working.cases.filter((c) => c.dependsOn.includes(tc.id));
    const msg = dependents.length ? `“${tc.name}” is a prerequisite of ${dependents.length} other case(s); those dependencies will be removed.` : `“${tc.name}” will be removed from this file when you save.`;
    if (!(await confirm('Delete test case?', msg, 'Delete', true))) return;
    updateCases((cs) => cs.filter((c) => c.id !== tc.id).map((c) => ({ ...c, dependsOn: c.dependsOn.filter((d) => d !== tc.id) })));
  };

  const duplicate = (tc: TestCase) => {
    const copy = { ...structuredClone(tc), id: newId(), name: `${tc.name} (copy)`, status: 'draft' as const };
    updateCases((cs) => {
      const i = cs.findIndex((c) => c.id === tc.id);
      return [...cs.slice(0, i + 1), copy, ...cs.slice(i + 1)];
    });
    setSelectedId(copy.id);
  };

  const enabledCount = working.cases.filter((c) => c.enabled).length;

  // ---- bulk selection / mark ready ---------------------------------------------
  const [checked, setChecked] = useState<Set<string>>(new Set());
  useEffect(() => {
    setChecked((s) => {
      const ids = new Set(working.cases.map((c) => c.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [working.cases]);
  const toggleChecked = (id: string, on: boolean) => setChecked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const checkedCases = working.cases.filter((c) => checked.has(c.id));
  const eligibleChecked = checkedCases.filter((c) => bulkReadiness(c).ok);
  const allChecked = working.cases.length > 0 && checked.size === working.cases.length;

  const deleteSelected = async () => {
    const ids = new Set(checked);
    const dependents = working.cases.filter((c) => !ids.has(c.id) && c.dependsOn.some((d) => ids.has(d)));
    const ok = await confirm(
      `Delete ${ids.size} test case(s)?`,
      <>
        <p>The selected test case(s) will be removed from this file when you save.</p>
        {dependents.length > 0 && <p>{dependents.length} remaining case(s) depend on them; those dependencies will be removed.</p>}
      </>,
      `Delete ${ids.size}`,
      true,
    );
    if (!ok) return;
    updateCases((cs) => cs.filter((c) => !ids.has(c.id)).map((c) => (c.dependsOn.some((d) => ids.has(d)) ? { ...c, dependsOn: c.dependsOn.filter((d) => !ids.has(d)) } : c)));
    setChecked(new Set());
    notify('success', `Deleted ${ids.size} test case(s). Save to keep the change.`);
  };

  const markSelectedReady = () => {
    const skipped = { ready: 0, confidence: 0, problems: 0 };
    const marked = new Set<string>();
    for (const c of checkedCases) {
      const r = bulkReadiness(c);
      if (r.ok) marked.add(c.id);
      else skipped[r.kind]++;
    }
    if (marked.size) updateCases((cs) => cs.map((c) => (marked.has(c.id) ? { ...c, status: 'ready' } : c)));
    setChecked((s) => new Set([...s].filter((id) => !marked.has(id))));
    const parts = [
      skipped.ready && `${skipped.ready} already ready`,
      skipped.confidence && `${skipped.confidence} not high/medium-confidence generated case(s) — open them to review and mark ready individually`,
      skipped.problems && `${skipped.problems} with problems to fix first (e.g. missing assertion values)`,
    ].filter(Boolean);
    if (marked.size) notify(parts.length ? 'warning' : 'success', `Marked ${marked.size} case(s) ready.${parts.length ? ` Skipped: ${parts.join('; ')}.` : ''} Save to keep the change.`);
    else notify('warning', `No case was marked ready. Skipped: ${parts.join('; ')}.`);
  };

  return (
    <>
      <div className="page-head">
        <h1>Test cases</h1>
        <p className="lead">Create, order, enable and save the test cases for one service. Changes are only written when you click <strong>Save</strong>.</p>
      </div>

      <Card>
        <div className="toolbar wrap">
          <div className="field inline grow">
            <label htmlFor="tc-service">Service</label>
            <select id="tc-service" value={working.serviceId ?? ''} onChange={(e) => e.target.value && void switchService(e.target.value)}>
              <option value="">— choose a service —</option>
              {services.map((s) => <option key={s.id} value={s.id}>{serviceLabel(s)}</option>)}
            </select>
          </div>
          {service && (
            <div className="field inline grow">
              <label htmlFor="tc-file">Test-case file</label>
              <select id="tc-file" value={working.fileName ?? ''} onChange={(e) => e.target.value && void openFile(e.target.value)}>
                <option value="">{working.fileName ? '' : '(new, not yet saved)'}</option>
                {files.map((f) => <option key={f.name} value={f.name}>{f.name} ({f.caseCount})</option>)}
              </select>
            </div>
          )}
        </div>
        {service && (
          <div className="file-status" aria-live="polite">
            <span>
              File: <strong>{working.fileName ?? 'not saved yet'}</strong>
              {working.handle && <small className="muted"> · also saved to “{working.handle.name}” on this computer</small>}
            </span>
            {working.dirty ? <Badge tone="warn">● Unsaved changes</Badge> : working.fileName ? <Badge tone="good">✓ Saved</Badge> : null}
            <span className="muted">{working.cases.length} case(s), {enabledCount} enabled</span>
          </div>
        )}
        {service && (
          <div className="toolbar wrap">
            <button type="button" className="btn primary" onClick={addCase}>+ New test case</button>
            <button type="button" className="btn secondary" onClick={() => setImportOpen((o) => !o)} aria-expanded={importOpen}>Import…</button>
            <button type="button" className="btn secondary" onClick={() => navigate('generate')}>Generate from code</button>
            <span className="spacer" />
            <button type="button" className="btn primary" disabled={busy || (!working.dirty && !!working.fileName) || working.cases.length === 0} onClick={() => void save()}>Save</button>
            <button type="button" className="btn secondary" disabled={busy || working.cases.length === 0} onClick={() => void saveAs()}>{checked.size ? `Save selected as… (${checked.size})` : 'Save as…'}</button>
            <button type="button" className="btn secondary" disabled={working.cases.length === 0} onClick={exportCases}>{checked.size ? `Export selected (${checked.size})` : 'Export'}</button>
            {busy && <Spinner label="Working…" />}
          </div>
        )}
      </Card>

      {!service ? (
        <Empty>Choose a service above to start. Test cases always belong to one service.</Empty>
      ) : (
        <>
          {importOpen && <ImportPanel serviceId={service.id} onClose={() => setImportOpen(false)} onImport={(cases) => { updateCases((cs) => mergeCases(cs, cases)); setImportOpen(false); }} />}
          <Card title={`Execution order (${working.cases.length})`} id="order-title" actions={
            working.cases.length > 0 && (
              <>
                <button type="button" className="btn small secondary" onClick={() => updateCases((cs) => cs.map((c) => ({ ...c, enabled: true })))}>Enable all</button>
                <button type="button" className="btn small secondary" onClick={() => updateCases((cs) => cs.map((c) => ({ ...c, enabled: false })))}>Disable all</button>
              </>
            )
          }>
            <Help>Click a case to open its details in a popup. Cases run from top to bottom. Disabled cases stay in the file but are skipped. Use the arrows to change the order. Tick cases to mark several ready at once — only generated cases with high or medium confidence and no open problems qualify; review the others individually. Ticked cases can also be deleted together, and <strong>Save as…</strong> / <strong>Export</strong> then write only the ticked cases (all cases when none are ticked).</Help>
            {working.cases.length > 0 && (
              <div className="bulk-bar" role="group" aria-label="Bulk actions">
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label="Select all test cases"
                    checked={allChecked}
                    ref={(el) => { if (el) el.indeterminate = checked.size > 0 && !allChecked; }}
                    onChange={(e) => setChecked(e.target.checked ? new Set(working.cases.map((c) => c.id)) : new Set())}
                  />
                  {checked.size ? `${checked.size} selected` : 'Select all'}
                </label>
                <button type="button" className="btn small secondary" onClick={() => setChecked(new Set(working.cases.filter((c) => bulkReadiness(c).ok).map((c) => c.id)))}>
                  Select high &amp; medium confidence
                </button>
                <span className="spacer" />
                <button type="button" className="btn small primary" disabled={checked.size === 0} onClick={markSelectedReady}>
                  ✓ Mark selected ready{checked.size ? ` (${eligibleChecked.length} of ${checked.size} eligible)` : ''}
                </button>
                <button type="button" className="btn small danger-outline" disabled={checked.size === 0} onClick={() => void deleteSelected()}>
                  🗑 Delete selected{checked.size ? ` (${checked.size})` : ''}
                </button>
              </div>
            )}
            {working.cases.length === 0 ? (
              <Empty>No test cases yet. Create one, import a file, or generate drafts from code.</Empty>
            ) : (
              <ol className="case-list" aria-label="Test cases in execution order">
                {working.cases.map((c, i) => {
                  const problems = validateCase(c);
                  const conf = c.generated?.confidence;
                  return (
                    <li key={c.id} className={`case-row ${c.id === selectedId ? 'selected' : ''} ${c.enabled ? '' : 'disabled'} ${checked.has(c.id) ? 'checked' : ''}`}>
                      <input type="checkbox" className="case-check" aria-label={`Select ${c.name}`} checked={checked.has(c.id)} onChange={(e) => toggleChecked(c.id, e.target.checked)} />
                      <span className="case-num" aria-hidden="true">{i + 1}</span>
                      <label className="switch" title={c.enabled ? 'Enabled' : 'Disabled'}>
                        <input type="checkbox" role="switch" checked={c.enabled} onChange={(e) => updateCases((cs) => cs.map((x) => (x.id === c.id ? { ...x, enabled: e.target.checked } : x)))} aria-label={`Enable ${c.name}`} />
                        <span aria-hidden="true" className="slider" />
                      </label>
                      <button type="button" className="case-name" onClick={() => setSelectedId(c.id)} aria-current={c.id === selectedId ? 'true' : undefined}>
                        <span>{c.name || '(unnamed)'}</span>
                        <small>
                          {c.status === 'ready' ? <Badge tone="good">Ready</Badge> : <Badge tone="warn">Draft</Badge>}
                          {conf && <Badge tone={conf === 'high' ? 'good' : conf === 'medium' ? 'info' : 'bad'}>{conf} confidence</Badge>}
                          {!c.enabled && <Badge tone="neutral">Disabled</Badge>}
                          {c.dependsOn.length > 0 && <Badge tone="info">after {c.dependsOn.length}</Badge>}
                          {c.status === 'ready' && problems.length > 0 && <Badge tone="bad">needs fixes</Badge>}
                        </small>
                      </button>
                      <span className="row-actions">
                        <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${c.name} up`}>↑</button>
                        <button type="button" className="icon-btn" disabled={i === working.cases.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${c.name} down`}>↓</button>
                        <button type="button" className="icon-btn" onClick={() => duplicate(c)} aria-label={`Duplicate ${c.name}`}>⧉</button>
                        <button type="button" className="icon-btn danger" onClick={() => void remove(c)} aria-label={`Delete ${c.name}`}>🗑</button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
          {selected && (
            <CaseDialog
              tc={selected}
              index={working.cases.indexOf(selected)}
              allCases={working.cases}
              service={service}
              dirty={working.dirty}
              onChange={(tc) => updateCases((cs) => cs.map((c) => (c.id === tc.id ? tc : c)))}
              onNavigate={setSelectedId}
              onClose={() => setSelectedId(undefined)}
            />
          )}
        </>
      )}
    </>
  );
}

/** Whether a case may be marked ready from the list without opening it. */
export function bulkReadiness(c: TestCase): { ok: true } | { ok: false; kind: 'ready' | 'confidence' | 'problems' } {
  if (c.status === 'ready') return { ok: false, kind: 'ready' };
  const conf = c.generated?.confidence;
  if (conf !== 'high' && conf !== 'medium') return { ok: false, kind: 'confidence' };
  if (readinessProblems(c).length) return { ok: false, kind: 'problems' };
  return { ok: true };
}

function ImportPanel({ serviceId, onClose, onImport }: { serviceId: string; onClose: () => void; onImport: (cases: TestCase[]) => void }) {
  const { projects, notify } = useApp();
  const [source, setSource] = useState<'file' | 'soapui'>('file');
  const [preview, setPreview] = useState<{ cases: TestCase[]; issues: string[] }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const project = useMemo<Project | undefined>(() => projects.find((p) => p.services.some((s) => s.id === serviceId)), [projects, serviceId]);

  const fromFile = async (f: File | undefined) => {
    setPreview(undefined);
    setError(undefined);
    if (!f) return;
    setBusy(true);
    try {
      setPreview(await api.post('/api/testcases/validate', { serviceId, content: await readFileText(f) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const fromSoapUi = async () => {
    if (!project) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.get<{ cases: TestCase[]; unsupported: string[] }>(`/api/projects/${project.id}/soapui-cases?serviceId=${encodeURIComponent(serviceId)}`);
      setPreview({ cases: r.cases, issues: r.unsupported });
      if (r.cases.length === 0) notify('info', 'The project contains no SoapUI test steps for this service.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Import test cases into this service" id="import-cases-title" actions={<button type="button" className="btn small secondary" onClick={onClose}>Close</button>}>
      <fieldset className="radio-inline">
        <legend>Source</legend>
        <label><input type="radio" name="import-src" checked={source === 'file'} onChange={() => { setSource('file'); setPreview(undefined); }} /> Test-case file (.json)</label>
        <label><input type="radio" name="import-src" checked={source === 'soapui'} onChange={() => { setSource('soapui'); setPreview(undefined); }} /> SoapUI test steps from “{project?.name}”</label>
      </fieldset>
      {source === 'file' ? (
        <div className="field">
          <label htmlFor="import-file">Test-case file</label>
          <input id="import-file" type="file" accept=".json,application/json" onChange={(e) => void fromFile(e.target.files?.[0])} />
        </div>
      ) : (
        <button type="button" className="btn secondary" onClick={() => void fromSoapUi()} disabled={busy}>Find SoapUI test steps</button>
      )}
      {busy && <Spinner label="Checking…" />}
      {error && <p className="field-error" role="alert">{error}</p>}
      {preview && (
        <div className="preview" role="region" aria-label="Test-case import preview">
          <p><strong>{preview.cases.length}</strong> test case(s) will be added to the end of the list. Other services are not changed.</p>
          {preview.issues.length > 0 && <div className="callout warn"><strong>Check these items</strong><ul>{preview.issues.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          <ScrollRegion label="Cases to import">
            <table className="table">
              <thead><tr><th>#</th><th>Name</th><th>Status</th><th>Enabled</th></tr></thead>
              <tbody>{preview.cases.map((c, i) => <tr key={c.id}><td>{i + 1}</td><td>{c.name}</td><td>{c.status}</td><td>{c.enabled ? 'Yes' : 'No'}</td></tr>)}</tbody>
            </table>
          </ScrollRegion>
          <div className="actions">
            <button type="button" className="btn secondary" onClick={() => setPreview(undefined)}>Cancel</button>
            <button type="button" className="btn primary" disabled={preview.cases.length === 0} onClick={() => { onImport(preview.cases); notify('success', `Added ${preview.cases.length} imported case(s). Save to keep them.`); }}>
              Add {preview.cases.length} case(s)
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
