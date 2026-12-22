/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useState } from 'react';
import type { Project, TestCase, TestCaseFile } from '../../../shared/types.ts';
import { readinessProblems, validateCase } from '../../../shared/validation.ts';
import { api, downloadText, newId, readFileText } from '../api.ts';
import { CaseDialog } from '../components/CaseDialog.tsx';
import { Badge, Card, Empty, Help, ScrollRegion, Spinner } from '../components/ui.tsx';
import { canPickLocation, displayName, openFromLocation, parseJsonFile, saveToLocation, writeToHandle, type FileHandle } from '../fileSave.ts';
import { serviceLabel, useApp } from '../state.tsx';
import { mergeCases, newCaseFor, useWorkingSetActions } from '../workingSet.ts';

export function TestCasesPage() {
  const app = useApp();
  const { services, working, setWorking, updateCases, notify, confirm, prompt, navigate, library, saveToLibrary, openLibraryItem, removeLibraryItem } = app;
  const { switchService } = useWorkingSetActions();
  const [selectedId, setSelectedId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const service = services.find((s) => s.id === working.serviceId);
  const linkedItem = library.items.find((i) => i.id === working.libraryId);
  const libraryCurrent = useMemo(() => !!linkedItem && (linkedItem.cases === working.cases || JSON.stringify(linkedItem.cases) === JSON.stringify(working.cases)), [linkedItem, working.cases]);
  const defaultLibraryName = () => linkedItem?.name ?? working.fileName ?? `${service?.name ?? 'Service'} tests`;

  useEffect(() => {
    if (selectedId && !working.cases.some((c) => c.id === selectedId)) setSelectedId(undefined);
  }, [working.cases, selectedId]);

  const selected = working.cases.find((c) => c.id === selectedId);

  /** Opens a test-case file from the user's computer as the open cases of its service, and keeps a copy in the Studio Library. */
  const openFile = async () => {
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('testcases');
    } catch (e) {
      return notify('error', `Could not open the file: ${(e as Error).message}`);
    }
    if (!picked) return;
    setBusy(true);
    try {
      const data = parseJsonFile(picked.text, picked.name) as Partial<TestCaseFile>;
      const target = services.find((s) => s.id === data?.serviceId) ?? service;
      if (!target) throw new Error(`“${picked.name}” belongs to a service that is not imported. Choose the service above first, then open the file again.`);
      const r = await api.post<{ cases: TestCase[]; issues: string[] }>('/api/testcases/validate', { serviceId: target.id, content: picked.text });
      if (library.sets[target.id]?.dirty && !(await confirm('Discard unsaved changes?', `“${target.name}” has unsaved test-case changes. Opening “${picked.name}” replaces them.`, 'Discard and open', true))) return;
      const name = displayName(picked.name);
      const cases = app.numberCases(r.cases);
      setWorking({ serviceId: target.id, fileName: name, handle: picked.handle, cases, baseline: cases, dirty: false });
      saveToLibrary({ name, serviceId: target.id, cases });
      setSelectedId(undefined);
      if (r.issues.length) notify('warning', `Opened “${picked.name}” with ${r.issues.length} issue(s): ${r.issues.join(' ')}`);
      else notify('info', `Opened “${picked.name}” (${r.cases.length} test cases); also saved in the Studio Library.`);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Saves the open cases in the Studio Library: to their library item, or under a name the user chooses. */
  const saveInLibrary = async () => {
    if (!service) return;
    let name = linkedItem?.name;
    if (!name) {
      const answer = await prompt('Save in Studio Library', 'The test cases are kept in the Studio Library until you sign out and can be used in workflows. Use Save to keep them in a file.', 'Name', defaultLibraryName(), 'Save');
      name = answer?.trim();
      if (!name) return;
    }
    saveToLibrary({ name, serviceId: service.id, cases: working.cases });
    notify('success', `Saved ${working.cases.length} test case(s) in the Studio Library as “${name}”.`);
  };

  /** Keeps the linked Studio Library item in step with what was written to a file. */
  const syncLibrary = (cases: TestCase[]) => {
    if (service && linkedItem) saveToLibrary({ name: linkedItem.name, serviceId: service.id, cases });
  };

  const fileData = (name: string, cases: TestCase[] = working.cases): TestCaseFile => ({ schemaVersion: 1, name, serviceId: service!.id, serviceName: service!.name, savedAt: new Date().toISOString(), cases });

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
  const markSaved = (savedCases: TestCase[], fileName: string, handle?: FileHandle) =>
    setWorking((w) => ({ ...w, fileName, handle, baseline: savedCases, dirty: w.cases !== savedCases }));

  const saveAs = async (all = false): Promise<void> => {
    if (!service) return;
    const { cases, partial, droppedDeps } = scope(all);
    const suggested = working.fileName ? `${working.fileName}${partial ? ' selected' : ' copy'}` : `${service.name.replace(/[^A-Za-z0-9 _.-]+/g, '-').replace(/^-+/, '').slice(0, 50) || 'service'} tests`;
    setBusy(true);
    try {
      const name = displayName(suggested);
      const res = await saveToLocation('testcases', suggested, JSON.stringify(fileData(name, cases), null, 2));
      if (!res) return;
      const place = res.handle ? `“${res.name}”` : `“${res.name}” (downloaded; this browser cannot choose a location)`;
      const deps = droppedDeps ? ` ${droppedDeps} dependency link(s) to cases that were not selected were removed in the new file.` : '';
      if (partial) notify('success', `Saved ${cases.length} selected test case(s) to ${place}. The open cases are unchanged.${deps}`);
      else {
        markSaved(working.cases, displayName(res.name), res.handle);
        syncLibrary(working.cases);
        notify('success', `Saved ${cases.length} test case(s) to ${place}.`);
      }
    } catch (e) {
      notify('error', `Could not save the file: ${(e as Error).message}`);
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

  /** Writes back to the file that was opened or last saved; asks for a location when there is none. */
  const save = async (): Promise<void> => {
    if (!service) return;
    if (!working.handle || !working.fileName) return saveAs(true);
    const snapshot = working.cases;
    setBusy(true);
    try {
      await writeToHandle(working.handle, JSON.stringify(fileData(working.fileName, snapshot), null, 2));
      markSaved(snapshot, working.fileName, working.handle);
      syncLibrary(snapshot);
      notify('success', `Saved ${snapshot.length} test case(s) to “${working.handle.name}”.`);
    } catch (e) {
      notify('error', `Could not write “${working.handle.name}”: ${(e as Error).message}. Use Save as… to choose a location again.`);
    } finally {
      setBusy(false);
    }
  };

  /** Returns to the cases as they were last opened or saved. */
  const discard = async () => {
    const back = working.baseline ?? [];
    const what = working.fileName ? `the cases as last opened or saved (“${working.fileName}”, ${back.length} case(s))` : 'an empty list (the cases were never saved)';
    if (!(await confirm('Discard changes?', `All unsaved changes are lost and you return to ${what}.`, 'Discard changes', true))) return;
    setWorking((w) => ({ ...w, cases: w.baseline ?? [], dirty: false }));
    setSelectedId(undefined);
    notify('info', 'Unsaved changes were discarded.');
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
    const copy = { ...structuredClone(tc), id: newId(), testCaseId: undefined, name: `${tc.name} (copy)`, status: 'draft' as const };
    updateCases((cs) => {
      const i = cs.findIndex((c) => c.id === tc.id);
      return [...cs.slice(0, i + 1), copy, ...cs.slice(i + 1)];
    });
    setSelectedId(copy.id);
  };

  const enabledCount = working.cases.filter((c) => c.enabled).length;
  const libraryItems = [...library.items].sort((a, b) => a.name.localeCompare(b.name));

  const openItem = async (id: string) => {
    const item = library.items.find((i) => i.id === id);
    if (!item) return;
    const open = library.sets[item.serviceId];
    if (open?.dirty && open.libraryId !== id && !(await confirm('Discard unsaved changes?', `The open test cases of this service have unsaved changes. Opening “${item.name}” replaces them.`, 'Discard and open', true))) return;
    openLibraryItem(id);
    setSelectedId(undefined);
  };

  const removeItem = async (id: string, name: string) => {
    if (!(await confirm('Remove from the Studio Library?', `“${name}” is removed from the Studio Library. The open test cases and saved files are not affected.`, 'Remove', true))) return;
    removeLibraryItem(id);
  };

  /** Imported cases are appended to the open cases, which are then saved in the Studio Library by default. */
  const importCases = (cases: TestCase[]) => {
    if (!service) return;
    const merged = app.numberCases(mergeCases(working.cases, cases));
    setWorking((w) => ({ ...w, cases: merged, dirty: true }));
    saveToLibrary({ name: defaultLibraryName(), serviceId: service.id, cases: merged });
    setImportOpen(false);
  };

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
        <p className="lead">Create, order, enable and save the test cases for one service. Open test cases are kept for this session (until you sign out). <strong>Save in Studio Library</strong> keeps a named copy that workflows can use (opened and imported files are saved there automatically); <strong>Save</strong> writes the cases to a file on your computer.</p>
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
          <button type="button" className="btn secondary" disabled={busy} onClick={() => void openFile()}>📂 Open file…</button>
        </div>
        {service && (
          <div className="file-status" aria-live="polite">
            <span>
              File: <strong>{working.fileName ?? 'not saved yet'}</strong>
              {working.fileName && !working.handle && <small className="muted"> · Save asks for a location</small>}
            </span>
            {working.dirty ? <Badge tone="warn">● Unsaved changes</Badge> : working.fileName ? <Badge tone="good">✓ Saved</Badge> : null}
            <span className="library-status">
              Studio Library: {linkedItem ? <><strong>{linkedItem.name}</strong> {libraryCurrent ? <Badge tone="good">✓ up to date</Badge> : <Badge tone="warn">older copy</Badge>}</> : <span className="muted">not saved</span>}
            </span>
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
            <button type="button" className="btn secondary" disabled={busy || working.cases.length === 0 || libraryCurrent} onClick={() => void saveInLibrary()}>💾 Save in Studio Library</button>
            <button type="button" className="btn danger-outline" disabled={busy || !working.dirty} onClick={() => void discard()}>Discard changes</button>
            <button type="button" className="btn secondary" disabled={busy || working.cases.length === 0} onClick={() => void saveAs()}>{checked.size ? `Save selected as… (${checked.size})` : 'Save as…'}</button>
            <button type="button" className="btn secondary" disabled={working.cases.length === 0} onClick={exportCases}>{checked.size ? `Export selected (${checked.size})` : 'Export'}</button>
            <button type="button" className="btn secondary" disabled={working.cases.length === 0} onClick={() => navigate('run')}>{working.dirty || !working.fileName ? '▶ Run without saving' : '▶ Run'}</button>
            {busy && <Spinner label="Working…" />}
          </div>
        )}
        {service && !canPickLocation() && <p className="muted">This browser cannot show a Save dialog: files are downloaded to your Downloads folder instead.</p>}
      </Card>

      {libraryItems.length > 0 && (
        <Card title={`Studio Library (${libraryItems.length})`} id="library-title">
          <Help>Test cases saved in this session with <strong>Save in Studio Library</strong> or opened/imported from files. Workflows can use them. The Studio Library is cleared when you sign out; use <strong>Save</strong> to keep test cases in a file.</Help>
          <ul className="library-list" aria-label="Studio Library">
            {libraryItems.map((item) => {
              const svc = services.find((s) => s.id === item.serviceId);
              const isOpen = item.id === working.libraryId && item.serviceId === working.serviceId;
              return (
                <li key={item.id} className={`library-item ${isOpen ? 'selected' : ''}`}>
                  <span className="library-name">
                    <strong>{item.name}</strong>
                    <small className="muted">{svc ? serviceLabel(svc) : 'Service no longer imported'} · {item.cases.length} case(s) · saved {new Date(item.savedAt).toLocaleTimeString()}</small>
                  </span>
                  <span className="row-actions">
                    {isOpen ? <Badge tone="info">Open</Badge> : <button type="button" className="btn small secondary" disabled={!svc} onClick={() => void openItem(item.id)} aria-label={`Open ${item.name} from the Studio Library`}>Open</button>}
                    <button type="button" className="btn small danger-outline" onClick={() => void removeItem(item.id, item.name)} aria-label={`Remove ${item.name} from the Studio Library`}>Remove</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {!service ? (
        <Empty>Choose a service above to start. Test cases always belong to one service.</Empty>
      ) : (
        <>
          {importOpen && <ImportPanel serviceId={service.id} onClose={() => setImportOpen(false)} onImport={importCases} />}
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
                          {c.testCaseId && <code className="tc-id" title="Test-case id">{c.testCaseId}</code>}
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
