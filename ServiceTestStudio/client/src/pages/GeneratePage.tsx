/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AnalysisSummary, ClassSearchResult, Environment, GenerationOptions, GenerationResult, Operation, TestCase } from '../../../shared/types.ts';
import { api, isAbort, newId } from '../api.ts';
import { Badge, Card, Empty, Help, ScrollRegion, Spinner } from '../components/ui.tsx';
import { serviceLabel, useApp, type ServiceRef } from '../state.tsx';
import { useWorkingSetActions } from '../workingSet.ts';

const STATE_LABEL: Record<GenerationResult['state'], { text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  generated: { text: 'Candidates found', tone: 'good' },
  noEvidence: { text: 'No evidence', tone: 'warn' },
  unmapped: { text: 'Not mapped to code', tone: 'warn' },
  failed: { text: 'Analysis failed', tone: 'bad' },
};

export function GeneratePage() {
  const { services, working, info, notify, navigate, environments, reloadEnvironments, choose } = useApp();
  const { addCases } = useWorkingSetActions();
  const [serviceId, setServiceId] = useState(working.serviceId ?? '');
  const [query, setQuery] = useState('');
  const [opIds, setOpIds] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<GenerationResult[]>();
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [finderFor, setFinderFor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; current: string }>();
  const abortRef = useRef<AbortController>(undefined);
  const [options, setOptions] = useState<Required<GenerationOptions>>({ maxDepth: 8, maxCases: 60 });
  const service = services.find((s) => s.id === serviceId);
  const ops = useMemo(() => (service?.operations ?? []).filter((o) => !query || o.name.toLowerCase().includes(query.toLowerCase())), [service, query]);

  // Stop any analysis still running on the server when the page is left.
  useEffect(() => () => abortRef.current?.abort(), []);

  /** Analyses the selected operations one at a time so the user can stop and keep what has finished. */
  const run = async () => {
    if (!service) return;
    const selected = service.operations.filter((o) => opIds.has(o.id));
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setResults(undefined);
    setAccepted(new Set());
    setFinderFor(undefined);
    const collected: GenerationResult[] = [];
    try {
      for (let i = 0; i < selected.length; i++) {
        setProgress({ done: i, total: selected.length, current: selected[i].name });
        const r = await api.post<GenerationResult[]>('/api/generate', { serviceId: service.id, operationIds: [selected[i].id], options }, ac.signal);
        collected.push(...r);
        setResults([...collected]);
        setAccepted((acc) => new Set([...acc, ...r.flatMap((x) => x.candidates.map((c) => c.id))]));
      }
    } catch (e) {
      if (isAbort(e)) notify('info', `Generation stopped. ${collected.length} of ${selected.length} operation(s) were analysed${collected.length ? '; their suggestions are kept below' : ''}.`);
      else notify('error', (e as Error).message);
    } finally {
      if (abortRef.current === ac) abortRef.current = undefined;
      setBusy(false);
      setProgress(undefined);
    }
  };

  const stop = () => abortRef.current?.abort();

  const acceptedCases = (results ?? []).flatMap((r) => r.candidates).filter((c) => accepted.has(c.id));
  const requiredVars = [...new Set(acceptedCases.flatMap((c) => c.generated?.variables ?? []))].sort();

  /** Adds the variables the sample requests need to an environment (existing values are kept). */
  const addVariables = async () => {
    const options = [
      { value: '__cancel', label: 'Cancel', variant: 'secondary' as const },
      ...environments.map((e) => ({ value: e.id, label: e.name, variant: 'secondary' as const })),
      { value: '__new', label: '+ New environment', variant: 'primary' as const },
    ];
    const choice = await choose(
      'Add variables to an environment',
      <p>The sample requests use {requiredVars.length} environment variable(s): <code>{requiredVars.join(', ')}</code>. Missing ones are added with the value <code>CHANGE_ME</code>; existing values are kept.</p>,
      options,
    );
    if (!choice || choice === '__cancel') return;
    const list: Environment[] = structuredClone(environments);
    let env = list.find((e) => e.id === choice);
    if (choice === '__new') {
      env = { id: newId(), name: `${service?.name ?? 'Service'} sample data`.slice(0, 60), endpoints: {}, variables: {} };
      list.push(env);
    }
    if (!env) return;
    let added = 0;
    for (const v of requiredVars) {
      if (env.variables[v] === undefined) {
        env.variables[v] = 'CHANGE_ME';
        added++;
      }
    }
    try {
      await api.put('/api/environments', list);
      await reloadEnvironments();
      notify('success', `Added ${added} variable(s) to “${env.name}”. Set real values on the Environments page before running.`);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  /** Replaces one operation's result after the user picked a class manually. */
  const applyManual = (r: GenerationResult) => {
    setResults((rs) => rs?.map((x) => (x.operationId === r.operationId ? r : x)));
    setAccepted((acc) => {
      const old = results?.find((x) => x.operationId === r.operationId)?.candidates.map((c) => c.id) ?? [];
      const next = new Set([...acc].filter((id) => !old.includes(id)));
      r.candidates.forEach((c) => next.add(c.id));
      return next;
    });
    setFinderFor(undefined);
    notify(r.state === 'generated' ? 'success' : 'warning', `${r.operationName}: ${r.message}`);
  };

  const addSelected = async () => {
    if (!service || !results) return;
    const cases = results.flatMap((r) => r.candidates).filter((c) => accepted.has(c.id));
    if (await addCases(service.id, cases)) {
      notify('success', `Added ${cases.length} draft case(s). Review each one, complete its assertions, mark it ready and save.`);
      navigate('testcases');
    }
  };

  const total = results?.reduce((n, r) => n + r.candidates.length, 0) ?? 0;
  const finderOp = service?.operations.find((o) => o.id === finderFor);

  const p = info?.classPatterns;
  const soapClass = p ? `${p.soapPrefix}…${p.soapSuffix}` : '…';
  const restClass = p ? `${p.restPrefix}…${p.restSuffix}` : '…';

  return (
    <>
      <div className="page-head">
        <h1>Generate test cases from code</h1>
        <p className="lead">Suggest initial test cases by analysing the service’s source code (SOAP <code>{soapClass}</code> classes and REST <code>{restClass}</code> classes). Suggestions are drafts you must review.</p>
      </div>
      <Help>
        The studio starts at the service entry point (SOAP <code>{soapClass}</code> class or REST handler method in a <code>{restClass}</code> class) and follows every call into helper classes, EJB beans and
        data-access code, layer by layer, up to the chosen depth. Every <code>if</code>/<code>else</code>, <code>switch</code> case, <code>catch</code> block and boolean validation helper becomes a path;
        conditions on request fields (for example “Phone length ≠ 10”) are turned into sample data that triggers the path, and status constants are resolved to the exact <code>StatusCode</code>.
        If the class has a different name, use <strong>Find the class</strong>. Codebase directory: {info?.sourceRoots.join(', ') || '…'} (change it and the class naming on the <a href="#/environments">Environments</a> page).
      </Help>
      <Card>
        <div className="toolbar wrap">
          <div className="field inline grow">
            <label htmlFor="gen-service">Service</label>
            <select id="gen-service" value={serviceId} onChange={(e) => { stop(); setServiceId(e.target.value); setOpIds(new Set()); setResults(undefined); setFinderFor(undefined); }}>
              <option value="">— choose a service —</option>
              {services.map((s) => <option key={s.id} value={s.id}>{serviceLabel(s)}</option>)}
            </select>
          </div>
        </div>
        {service && (
          <>
            <div className="toolbar wrap">
              <div className="field inline grow">
                <label htmlFor="gen-search">Filter operations</label>
                <input id="gen-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <button type="button" className="btn small secondary" onClick={() => setOpIds(new Set([...opIds, ...ops.map((o) => o.id)]))}>Select shown</button>
              <button type="button" className="btn small secondary" onClick={() => setOpIds(new Set())}>Clear</button>
            </div>
            <fieldset className="op-checks">
              <legend>Operations ({opIds.size} selected)</legend>
              <ScrollRegion label="Operations to analyse" className="checklist">
                {ops.map((o) => (
                  <label key={o.id} className="check">
                    <input type="checkbox" checked={opIds.has(o.id)} onChange={(e) => { const n = new Set(opIds); if (e.target.checked) n.add(o.id); else n.delete(o.id); setOpIds(n); }} />
                    {o.name}
                  </label>
                ))}
              </ScrollRegion>
            </fieldset>
            <div className="grid-2 tight analysis-options">
              <div className="field">
                <label htmlFor="gen-depth">Analysis depth (layers)</label>
                <input id="gen-depth" type="number" min={1} max={15} value={options.maxDepth} onChange={(e) => setOptions({ ...options, maxDepth: Number(e.target.value) || 1 })} aria-describedby="gen-depth-hint" />
                <small id="gen-depth-hint">How many call layers below the entry point to follow (helpers → EJB beans → data access). Higher finds more paths but takes longer.</small>
              </div>
              <div className="field">
                <label htmlFor="gen-max">Maximum cases per operation</label>
                <input id="gen-max" type="number" min={1} max={300} value={options.maxCases} onChange={(e) => setOptions({ ...options, maxCases: Number(e.target.value) || 1 })} />
                <small>The most valuable paths are kept: visible outcomes and request-driven conditions first.</small>
              </div>
            </div>
            <div className="actions start progress-line">
              <button type="button" className="btn primary" disabled={opIds.size === 0 || busy} onClick={() => void run()}>Analyse code and suggest tests</button>
              {busy && (
                <>
                  <button type="button" className="btn danger-outline" onClick={stop}>■ Stop generating</button>
                  <Spinner label={progress ? `Analysing operation ${progress.done + 1} of ${progress.total}: ${progress.current}… large services can take a minute.` : 'Analysing…'} />
                </>
              )}
            </div>
          </>
        )}
      </Card>

      {results && service && (
        <>
          <Card title="Coverage" id="coverage-title">
            <ScrollRegion label="Generation coverage by operation">
              <table className="table">
                <thead><tr><th>Operation</th><th>Result</th><th>Suggestions</th><th>Details</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.operationId} className={finderFor === r.operationId ? 'current' : ''}>
                      <td>{r.operationName}</td>
                      <td><Badge tone={STATE_LABEL[r.state].tone}>{STATE_LABEL[r.state].text}</Badge></td>
                      <td>{r.candidates.length}</td>
                      <td>
                        {r.message}
                        {r.analysis && <AnalysisDetails a={r.analysis} />}
                      </td>
                      <td>
                        <button type="button" className={`btn small ${r.state === 'generated' ? 'secondary' : 'primary'}`} aria-label={`${r.state === 'generated' ? 'Use a different class for' : 'Find the class for'} ${r.operationName}`} onClick={() => setFinderFor(r.operationId)}>
                          {r.state === 'generated' ? 'Use a different class' : '🔍 Find the class'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          </Card>
          {finderOp && <ClassFinder key={finderOp.id} service={service} op={finderOp} workspaceRoot={info?.workspaceRoot} options={options} onClose={() => setFinderFor(undefined)} onResult={applyManual} />}
          <Card title={`Suggestions (${accepted.size} of ${total} selected)`} id="suggestions-title" actions={
            <>
              {requiredVars.length > 0 && <button type="button" className="btn secondary" onClick={() => void addVariables()}>Add {requiredVars.length} variable(s) to an environment</button>}
              <button type="button" className="btn primary" disabled={accepted.size === 0} onClick={() => void addSelected()}>Add {accepted.size} selected as drafts</button>
            </>
          }>
            {total === 0 ? <Empty>No suggestions yet. See the coverage table — use “Find the class” for operations that were not mapped.</Empty> : (
              <ul className="candidates">
                {results.flatMap((r) => r.candidates).map((c) => (
                  <li key={c.id} className="candidate">
                    <label className="check">
                      <input type="checkbox" checked={accepted.has(c.id)} onChange={(e) => { const n = new Set(accepted); if (e.target.checked) n.add(c.id); else n.delete(c.id); setAccepted(n); }} />
                      <strong>{c.name}</strong>
                    </label>
                    <Badge tone={c.generated?.confidence === 'high' ? 'good' : c.generated?.confidence === 'medium' ? 'warn' : 'bad'}>{c.generated?.confidence} confidence</Badge>
                    <p>{c.description}</p>
                    <CandidateDetails c={c} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}

function AnalysisDetails({ a }: { a: AnalysisSummary }) {
  return (
    <details className="help analysis">
      <summary>Analysis details</summary>
      <dl className="kv compact-kv">
        <dt>Entry point</dt><dd><code>{a.entry}</code></dd>
        <dt>Coverage</dt><dd>{a.decisions} decision points in {a.methods} methods across {a.files} files, {a.maxDepthReached} layers deep</dd>
        <dt>Paths</dt><dd>{a.pathsFound} found · {a.pathsKept} kept · {a.pathsMerged} merged (same outcome) · {a.internalDropped} internal-only skipped{a.contradictions ? ` · ${a.contradictions} impossible combinations removed` : ''}</dd>
        <dt>Time</dt><dd>{(a.durationMs / 1000).toFixed(1)} s</dd>
        {(a.truncated || a.depthLimitHits > 0) && <><dt>Limits</dt><dd>{a.truncated ? 'Some paths were not kept because of the case/method limits. ' : ''}{a.depthLimitHits ? `${a.depthLimitHits} call(s) were deeper than the chosen depth.` : ''}</dd></>}
        {a.unresolved.length > 0 && <><dt>Not followed</dt><dd>Library or external calls (no source in the workspace): <code>{a.unresolved.slice(0, 8).join(', ')}</code></dd></>}
      </dl>
    </details>
  );
}

function CandidateDetails({ c }: { c: TestCase }) {
  const g = c.generated;
  return (
    <>
      <p className="muted">Proposed checks: {c.assertions.map((a) => `${a.type}${a.path ? `(${a.path})` : ''}${a.expected ? ` = ${a.expected}` : a.type === 'statusCode' ? ' (value to confirm)' : ''}`).join(', ')}</p>
      {g?.callPath && g.callPath.length > 1 && (
        <p className="call-path" aria-label="Call path">{g.callPath.map((f, i) => <span key={i}>{i > 0 && <span aria-hidden="true" className="arrow"> ▸ </span>}<code>{f}</code></span>)}</p>
      )}
      {g?.conditions && g.conditions.length > 0 && (
        <details className="help"><summary>Conditions on this path ({g.conditions.length})</summary><ol className="conditions">{g.conditions.map((x, i) => <li key={i}>{x}</li>)}</ol></details>
      )}
      {g?.sampleData && g.sampleData.length > 0 && (
        <details className="help">
          <summary>Sample data ({g.sampleData.length} field{g.sampleData.length === 1 ? '' : 's'}{g.variables?.length ? `, ${g.variables.length} variable(s)` : ''})</summary>
          <ScrollRegion label={`Sample data for ${c.name}`}>
            <table className="table compact sample-table">
              <thead><tr><th>Field</th><th>Value</th><th>Why</th></tr></thead>
              <tbody>{g.sampleData.map((s, i) => <tr key={i}><td>{s.field}</td><td><code>{s.value}</code></td><td>{s.note}</td></tr>)}</tbody>
            </table>
          </ScrollRegion>
        </details>
      )}
      {g?.assumptions.length ? <details className="help"><summary>To confirm ({g.assumptions.length})</summary><ul>{g.assumptions.map((s, i) => <li key={i}>{s}</li>)}</ul></details> : null}
      <details className="help">
        <summary>Code evidence ({c.evidence?.length ?? 0})</summary>
        <ul className="evidence">
          {c.evidence?.map((e, i) => <li key={i}><code>{e.file}:{e.line}</code> — {e.note}<br /><code className="snippet">{e.snippet}</code></li>)}
        </ul>
      </details>
    </>
  );
}

function ClassFinder({ service, op, workspaceRoot, options, onClose, onResult }: { service: ServiceRef; op: Operation; workspaceRoot?: string; options: GenerationOptions; onClose: () => void; onResult: (r: GenerationResult) => void }) {
  const uid = useId();
  const [folder, setFolder] = useState('');
  const [nameFragment, setNameFragment] = useState(op.name.replace(/\s*\(.*\)$/, ''));
  const [className, setClassName] = useState('');
  const [snippet, setSnippet] = useState('');
  const [result, setResult] = useState<ClassSearchResult>();
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState<'search' | 'generate'>();
  const [error, setError] = useState<string>();
  const abortRef = useRef<AbortController>(undefined);
  const snippets = snippet.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Runs a cancellable request; a Stop leaves the previous state untouched. */
  const track = async (kind: 'search' | 'generate', work: (signal: AbortSignal) => Promise<void>) => {
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(kind);
    setError(undefined);
    try {
      await work(ac.signal);
    } catch (err) {
      if (!isAbort(err)) setError((err as Error).message);
    } finally {
      if (abortRef.current === ac) abortRef.current = undefined;
      setBusy(undefined);
    }
  };
  const stopButton = <button type="button" className="btn small danger-outline" onClick={() => abortRef.current?.abort()}>■ Stop</button>;

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setResult(undefined);
    setChosen(undefined);
    await track('search', async (signal) => {
      const r = await api.post<ClassSearchResult>('/api/generate/search', { folder, nameFragment, className, snippets }, signal);
      setResult(r);
      setChosen(r.matches[0]?.file);
    });
  };

  const generate = async () => {
    if (!chosen) return;
    await track('generate', async (signal) => {
      onResult(await api.post<GenerationResult>('/api/generate/from-file', { serviceId: service.id, operationId: op.id, file: chosen, snippets, options }, signal));
    });
  };

  return (
    <Card title={<>Find the class for <span className="accent-text">{op.name}</span></>} id={`${uid}-title`} actions={<button type="button" className="btn small secondary" onClick={onClose}>Close</button>}>
      <p className="muted">Fill in any combination of the fields below. Every field you fill in must match. Leave the folder empty to search the default source folders.</p>
      <form className="finder" onSubmit={(e) => void search(e)}>
        <div className="grid-2 tight">
          <div className="field">
            <label htmlFor={`${uid}-folder`}><span className="field-icon" aria-hidden="true">📁</span>Folder <small>(optional)</small></label>
            <input id={`${uid}-folder`} value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="e.g. src/main/java/... or C:\repos\my-service\src" aria-describedby={`${uid}-folder-hint`} />
            <small id={`${uid}-folder-hint`}>A path relative to {workspaceRoot ?? 'the workspace folder'}, or the full path of any project folder (e.g. C:\repos\my-service\src). Quotes from “Copy as path” are fine.</small>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-fragment`}><span className="field-icon" aria-hidden="true">🧩</span>Part of the class name</label>
            <input id={`${uid}-fragment`} value={nameFragment} onChange={(e) => setNameFragment(e.target.value)} placeholder="e.g. Unsubscribe" aria-describedby={`${uid}-fragment-hint`} />
            <small id={`${uid}-fragment-hint`}>Separate several fragments with spaces; all must appear in the name.</small>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-class`}><span className="field-icon" aria-hidden="true">🏷</span>Exact class name <small>(optional)</small></label>
            <input id={`${uid}-class`} value={className} onChange={(e) => setClassName(e.target.value)} placeholder="e.g. UserUnsubscribeHandler" />
          </div>
          <div className="field">
            <label htmlFor={`${uid}-snippet`}><span className="field-icon" aria-hidden="true">⌨</span>Code snippet(s) <small>(optional)</small></label>
            <textarea id={`${uid}-snippet`} className="code-input" rows={3} value={snippet} onChange={(e) => setSnippet(e.target.value)} placeholder={'One fragment per line, e.g.\nCheckPendingTransactionForPerson'} aria-describedby={`${uid}-snippet-hint`} />
            <small id={`${uid}-snippet-hint`}>Matched per line, ignoring case and spacing. The analysis focuses on the method containing the first snippet.</small>
          </div>
        </div>
        <div className="actions start">
          <button type="submit" className="btn primary" disabled={!!busy || (!nameFragment.trim() && !className.trim() && snippets.length === 0)}>🔍 Search classes</button>
          {busy === 'search' && <>{stopButton}<Spinner label="Searching source files…" /></>}
        </div>
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
      {result && (
        <div className="preview" role="region" aria-label="Class search results">
          <p>
            <strong>{result.total}</strong> matching class(es) in {result.scanned.toLocaleString()} file(s) scanned under <code>{result.searchedIn.join(', ')}</code>
            {result.total > result.matches.length ? ` — showing the best ${result.matches.length}` : ''}{result.truncated ? '. The scan limit was reached; narrow the folder for complete results.' : '.'}
          </p>
          {result.matches.length === 0 ? (
            <Empty>No class matched. Try fewer or shorter fragments, or a different folder.</Empty>
          ) : (
            <fieldset className="radio-list">
              <legend className="sr-only">Matching classes</legend>
              {result.matches.map((m) => (
                <label key={m.file} className="radio-card">
                  <input type="radio" name={`${uid}-match`} value={m.file} checked={chosen === m.file} onChange={() => setChosen(m.file)} />
                  <span>
                    <strong>{m.className}</strong> <small className="muted">{m.reasons.join(' · ')}</small>
                    <br />
                    <code className="break">{m.file}</code>
                    {m.lines.map((l) => <span key={l.line} className="match-line"><code>{l.line}</code> {l.text}</span>)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="actions">
            <button type="button" className="btn primary" disabled={!chosen || !!busy} onClick={() => void generate()}>⚡ Generate from selected class</button>
            {busy === 'generate' && <>{stopButton}<Spinner label="Analysing…" /></>}
          </div>
        </div>
      )}
    </Card>
  );
}
