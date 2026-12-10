/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useId, useState } from 'react';
import type { Assertion, AssertionType, Extraction, TestCase } from '../../../shared/types.ts';
import { readinessProblems } from '../../../shared/validation.ts';
import { api, newId } from '../api.ts';
import { useApp, type ServiceRef } from '../state.tsx';
import { Badge, Help } from './ui.tsx';

const ASSERTION_TYPES: Array<{ value: AssertionType; label: string; needsPath?: string; needsExpected?: string; soapOnly?: boolean }> = [
  { value: 'statusCode', label: 'HTTP status equals', needsExpected: 'Status code, e.g. 200' },
  { value: 'contains', label: 'Response contains text', needsExpected: 'Text that must appear' },
  { value: 'notContains', label: 'Response does not contain text', needsExpected: 'Text that must not appear' },
  { value: 'soapFaultAbsent', label: 'No SOAP fault', soapOnly: true },
  { value: 'soapFaultPresent', label: 'SOAP fault is returned', soapOnly: true },
  { value: 'maxResponseTimeMs', label: 'Response time at most (ms)', needsExpected: 'Milliseconds' },
  { value: 'jsonPathEquals', label: 'JSON value equals', needsPath: 'JSON path, e.g. status.code', needsExpected: 'Expected value' },
  { value: 'xmlElementEquals', label: 'XML element text equals', needsPath: 'Element name, e.g. StatusCode', needsExpected: 'Expected text' },
];

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

interface Props {
  tc: TestCase;
  service: ServiceRef;
  allCases: TestCase[];
  onChange: (tc: TestCase) => void;
}

export function CaseEditor({ tc, service, allCases, onChange }: Props) {
  const uid = useId();
  const { notify } = useApp();
  const [filling, setFilling] = useState(false);
  const set = <K extends keyof TestCase>(key: K, value: TestCase[K]) => onChange({ ...tc, [key]: value });
  const problems = readinessProblems(tc);
  const op = service.operations.find((o) => o.id === tc.operationId);

  const fillSample = async () => {
    const source = tc.body.trim() ? tc.body : (op?.requests.find((r) => r.body.trim())?.body ?? '');
    if (!source.trim()) {
      notify('warning', 'There is no request body to fill. Choose an operation with an example request or paste a body first.');
      return;
    }
    setFilling(true);
    try {
      const r = await api.post<{ body: string; path?: string; variables: string[] }>('/api/sample-data', { body: source, path: tc.path });
      onChange({ ...tc, body: r.body, path: r.path ?? tc.path });
      notify('success', `Filled the request with sample data${r.variables.length ? `. It uses environment variable(s): ${r.variables.join(', ')}` : ''}.`);
    } catch (e) {
      notify('error', (e as Error).message);
    } finally {
      setFilling(false);
    }
  };

  const setAssertion = (i: number, patch: Partial<Assertion>) => set('assertions', tc.assertions.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const setExtract = (i: number, patch: Partial<Extraction>) => set('extract', tc.extract.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const headers = Object.entries(tc.headers);
  const setHeaders = (entries: Array<[string, string]>) => set('headers', Object.fromEntries(entries));

  const bodyCheck = (() => {
    const b = tc.body.trim();
    if (!b) return undefined;
    if (b.startsWith('{') || b.startsWith('[')) {
      try {
        JSON.parse(b.replace(/\$\{[^}]+\}/g, '0'));
        return { ok: true, text: 'Valid JSON' };
      } catch (e) {
        return { ok: false, text: `JSON problem: ${(e as Error).message}` };
      }
    }
    if (b.startsWith('<')) {
      const doc = new DOMParser().parseFromString(b, 'application/xml');
      const err = doc.querySelector('parsererror');
      return err ? { ok: false, text: `XML problem: ${err.textContent?.split('\n')[0] ?? 'not well-formed'}` } : { ok: true, text: 'Well-formed XML' };
    }
    return undefined;
  })();

  const formatBody = () => {
    const b = tc.body.trim();
    try {
      if (b.startsWith('{') || b.startsWith('[')) set('body', JSON.stringify(JSON.parse(b), null, 2));
    } catch {
      /* leave unchanged; the problem is already shown */
    }
  };

  return (
    <div className="editor" role="group" aria-label={`Edit test case ${tc.name}`}>
      <div className="grid-2 tight">
        <div className="field">
          <label htmlFor={`${uid}-name`}>Name</label>
          <input id={`${uid}-name`} value={tc.name} onChange={(e) => set('name', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${uid}-op`}>Operation</label>
          <select
            id={`${uid}-op`}
            value={tc.operationId}
            onChange={(e) => {
              const o = service.operations.find((x) => x.id === e.target.value);
              onChange({ ...tc, operationId: e.target.value, method: o?.method, path: o?.path });
            }}
          >
            <option value="">— select an operation —</option>
            {service.operations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-desc`}>Description <small>(optional)</small></label>
        <textarea id={`${uid}-desc`} rows={2} value={tc.description} onChange={(e) => set('description', e.target.value)} />
      </div>

      {service.protocol === 'REST' && (
        <div className="grid-rest">
          <div className="field">
            <label htmlFor={`${uid}-method`}>HTTP method</label>
            <select id={`${uid}-method`} value={tc.method ?? op?.method ?? 'GET'} onChange={(e) => set('method', e.target.value)}>
              {METHODS.map((m) => <option key={m}>{m}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${uid}-path`}>Path</label>
            <input id={`${uid}-path`} value={tc.path ?? ''} onChange={(e) => set('path', e.target.value)} aria-describedby={`${uid}-path-hint`} />
            <small id={`${uid}-path-hint`}>Use {'{name}'} for path parameters; values come from environment or extracted variables.</small>
          </div>
        </div>
      )}

      <fieldset className="group">
        <legend>Headers</legend>
        {headers.length === 0 && <p className="muted">No custom headers. {service.protocol === 'SOAP' ? 'Content-Type and SOAPAction are added automatically.' : ''}</p>}
        {headers.map(([k, v], i) => (
          <div className="row" key={i}>
            <input aria-label={`Header ${i + 1} name`} placeholder="Name" value={k} onChange={(e) => setHeaders(headers.map((h, j) => (j === i ? [e.target.value, h[1]] : h)))} />
            <input aria-label={`Header ${i + 1} value`} placeholder="Value or ${variable}" value={v} onChange={(e) => setHeaders(headers.map((h, j) => (j === i ? [h[0], e.target.value] : h)))} />
            <button type="button" className="icon-btn" aria-label={`Remove header ${k || i + 1}`} onClick={() => setHeaders(headers.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="btn small secondary" onClick={() => setHeaders([...headers, [`X-Header-${headers.length + 1}`, '']])}>+ Add header</button>
      </fieldset>

      <div className="field">
        <div className="label-row">
          <label htmlFor={`${uid}-body`}>Request body</label>
          {bodyCheck && <span className={bodyCheck.ok ? 'ok-text' : 'error-text'} aria-live="polite">{bodyCheck.ok ? '✓ ' : '✕ '}{bodyCheck.text}</span>}
          {tc.body.trim().startsWith('{') && <button type="button" className="btn small secondary" onClick={formatBody}>Format JSON</button>}
          <button type="button" className="btn small secondary" disabled={filling} onClick={() => void fillSample()}>✨ Fill with sample data</button>
        </div>
        <textarea id={`${uid}-body`} className="code-input" rows={12} spellCheck={false} value={tc.body} onChange={(e) => set('body', e.target.value)} aria-describedby={`${uid}-body-hint`} />
        <small id={`${uid}-body-hint`}>Use {'${name}'} to insert environment variables or values extracted by earlier test cases.</small>
      </div>

      <fieldset className="group">
        <legend>Assertions <small>(how a pass is decided)</small></legend>
        {tc.assertions.length === 0 && <p className="error-text">Add at least one assertion; a case without assertions is never counted as passed.</p>}
        {tc.assertions.map((a, i) => {
          const meta = ASSERTION_TYPES.find((t) => t.value === a.type)!;
          return (
            <div className="row assertion" key={a.id}>
              <select aria-label={`Assertion ${i + 1} type`} value={a.type} onChange={(e) => setAssertion(i, { type: e.target.value as AssertionType })}>
                {ASSERTION_TYPES.filter((t) => !t.soapOnly || service.protocol === 'SOAP').map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              {meta.needsPath && <input aria-label={`Assertion ${i + 1} path`} placeholder={meta.needsPath} value={a.path ?? ''} onChange={(e) => setAssertion(i, { path: e.target.value })} />}
              {meta.needsExpected && <input aria-label={`Assertion ${i + 1} expected value`} placeholder={meta.needsExpected} value={a.expected ?? ''} onChange={(e) => setAssertion(i, { expected: e.target.value })} />}
              <button type="button" className="icon-btn" aria-label={`Remove assertion ${i + 1}`} onClick={() => set('assertions', tc.assertions.filter((_, j) => j !== i))}>×</button>
            </div>
          );
        })}
        <button type="button" className="btn small secondary" onClick={() => set('assertions', [...tc.assertions, { id: newId(), type: 'statusCode', expected: '200' }])}>+ Add assertion</button>
      </fieldset>

      <fieldset className="group">
        <legend>Save values for later test cases</legend>
        <Help>Extract a value from this response (for example a session token) and use it in later cases as {'${name}'}. Later cases should depend on this one.</Help>
        {tc.extract.map((x, i) => (
          <div className="row" key={i}>
            <input aria-label={`Extraction ${i + 1} variable name`} placeholder="Variable name" value={x.name} onChange={(e) => setExtract(i, { name: e.target.value })} />
            <select aria-label={`Extraction ${i + 1} source`} value={x.source} onChange={(e) => setExtract(i, { source: e.target.value as Extraction['source'] })}>
              <option value="jsonPath">JSON path</option>
              <option value="xmlElement">XML element</option>
              <option value="header">Response header</option>
            </select>
            <input aria-label={`Extraction ${i + 1} path`} placeholder="Path / element / header" value={x.path} onChange={(e) => setExtract(i, { path: e.target.value })} />
            <button type="button" className="icon-btn" aria-label={`Remove extraction ${i + 1}`} onClick={() => set('extract', tc.extract.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="btn small secondary" onClick={() => set('extract', [...tc.extract, { name: '', source: service.protocol === 'SOAP' ? 'xmlElement' : 'jsonPath', path: '' }])}>+ Add extraction</button>
      </fieldset>

      <fieldset className="group">
        <legend>Runs only after</legend>
        {allCases.filter((c) => c.id !== tc.id).length === 0 ? (
          <p className="muted">There are no other test cases to depend on.</p>
        ) : (
          <div className="checks">
            {allCases.filter((c) => c.id !== tc.id).map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={tc.dependsOn.includes(c.id)} onChange={(e) => set('dependsOn', e.target.checked ? [...tc.dependsOn, c.id] : tc.dependsOn.filter((d) => d !== c.id))} />
                {c.name}
              </label>
            ))}
          </div>
        )}
        <small>If a prerequisite fails, is disabled or is not selected, this case is reported as blocked instead of running.</small>
      </fieldset>

      <div className="field">
        <label htmlFor={`${uid}-tags`}>Tags <small>(comma separated)</small></label>
        <input id={`${uid}-tags`} value={tc.tags.join(', ')} onChange={(e) => set('tags', e.target.value.split(',').map((t) => t.trim()).filter(Boolean))} />
      </div>

      {tc.generated && (
        <div className="callout info">
          <strong>Generated from source code</strong> <Badge tone={tc.generated.confidence === 'high' ? 'good' : tc.generated.confidence === 'medium' ? 'warn' : 'bad'}>{tc.generated.confidence} confidence</Badge>
          {tc.generated.callPath && tc.generated.callPath.length > 1 && (
            <p className="call-path" aria-label="Call path">{tc.generated.callPath.map((f, i) => <span key={i}>{i > 0 && <span aria-hidden="true" className="arrow"> ▸ </span>}<code>{f}</code></span>)}</p>
          )}
          {tc.generated.conditions && tc.generated.conditions.length > 0 && (<><p>Conditions on this path:</p><ol className="conditions">{tc.generated.conditions.map((x, i) => <li key={i}>{x}</li>)}</ol></>)}
          {tc.generated.variables && tc.generated.variables.length > 0 && <p>Uses environment variables: <code>{tc.generated.variables.join(', ')}</code></p>}
          {tc.generated.assumptions.length > 0 && (<><p>Please confirm:</p><ul>{tc.generated.assumptions.map((s, i) => <li key={i}>{s}</li>)}</ul></>)}
          {tc.evidence && tc.evidence.length > 0 && (
            <ul className="evidence">{tc.evidence.map((e, i) => <li key={i}><code>{e.file}:{e.line}</code> — {e.note}<br /><code className="snippet">{e.snippet}</code></li>)}</ul>
          )}
        </div>
      )}

      <div className="ready-box">
        {tc.status === 'ready' ? (
          <>
            <Badge tone="good">✓ Ready</Badge> This case will be executed when enabled.
            <button type="button" className="btn small secondary" onClick={() => set('status', 'draft')}>Move back to draft</button>
          </>
        ) : (
          <>
            <Badge tone="warn">Draft</Badge> Drafts are never executed.
            {problems.length > 0 ? (
              <ul className="error-list" aria-label="Problems to fix before marking ready">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
            ) : null}
            <button type="button" className="btn small primary" disabled={problems.length > 0} onClick={() => set('status', 'ready')}>Mark as ready</button>
          </>
        )}
      </div>
    </div>
  );
}
