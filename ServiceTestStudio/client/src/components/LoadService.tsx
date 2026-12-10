/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useId, useState, type FormEvent } from 'react';
import type { Project, WsdlPreview } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { allowedHostsText, useApp } from '../state.tsx';
import { Badge, Empty, Spinner } from './ui.tsx';

type Source = 'wsdl' | 'rest';

/** Loads a service directly from a WSDL URL (SOAP) or a REST resource URL. */
export function LoadServiceForm({ onCreated, initial = 'wsdl' }: { onCreated: (p: Project) => void; initial?: Source }) {
  const uid = useId();
  const [source, setSource] = useState<Source>(initial);
  const tab = (s: Source, label: string) => (
    <button type="button" role="tab" id={`${uid}-tab-${s}`} aria-selected={source === s} aria-controls={`${uid}-panel`} tabIndex={source === s ? 0 : -1} onClick={() => setSource(s)}>
      {label}
    </button>
  );
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Service source">
        {tab('wsdl', 'From WSDL URL')}
        {tab('rest', 'From REST URL')}
      </div>
      <div id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-tab-${source}`}>
        {source === 'wsdl' ? <WsdlForm onCreated={onCreated} /> : <RestForm onCreated={onCreated} />}
      </div>
    </>
  );
}

function hostNote(allowed: string[] | undefined): string {
  if (allowed?.includes('*')) return 'Any host or IP address can be contacted.';
  return `Only hosts approved by your administrator can be contacted: ${allowedHostsText(allowed)}.`;
}

function WsdlForm({ onCreated }: { onCreated: (p: Project) => void }) {
  const { reloadProjects, notify, info } = useApp();
  const uid = useId();
  const [url, setUrl] = useState('');
  const [projectName, setProjectName] = useState('');
  const [preview, setPreview] = useState<WsdlPreview>();
  const [port, setPort] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    setPreview(undefined);
    setPort(undefined);
    setBusy(true);
    try {
      const p = await api.post<WsdlPreview>('/api/wsdl/preview', { url: url.trim() });
      setPreview(p);
      setPort(p.services.flatMap((s) => s.ports.map((pt) => `${s.name}|${pt.name}`))[0]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!preview || !port) return;
    const [serviceName, portName] = port.split('|');
    setBusy(true);
    try {
      const p = await api.post<Project>('/api/wsdl/import', { url: preview.url, serviceName, portName, projectName: projectName.trim() || serviceName });
      notify('success', `Created service with ${p.services[0].operations.length} operation(s). Request templates were generated from the WSDL.`);
      setPreview(undefined);
      setUrl('');
      setProjectName('');
      await reloadProjects();
      onCreated(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <form onSubmit={(e) => void load(e)}>
        <div className="field">
          <label htmlFor={`${uid}-url`}>WSDL URL</label>
          <input id={`${uid}-url`} type="url" required placeholder="https://host/service?wsdl" value={url} onChange={(e) => setUrl(e.target.value)} aria-describedby={`${uid}-hint`} />
          <small id={`${uid}-hint`}>{hostNote(info?.allowedHosts)}</small>
        </div>
        <div className="field">
          <label htmlFor={`${uid}-project`}>Project name (optional)</label>
          <input id={`${uid}-project`} value={projectName} onChange={(e) => setProjectName(e.target.value)} />
        </div>
        <button type="submit" className="btn primary" disabled={busy || !url.trim()}>Load WSDL</button>
        {busy && <Spinner label="Contacting WSDL…" />}
      </form>
      {error && <p className="field-error" role="alert">{error}</p>}
      {preview && (
        <div className="preview" role="region" aria-label="WSDL preview">
          <h3>Select a port</h3>
          <p className="muted">Target namespace: {preview.targetNamespace || '(none)'}</p>
          {preview.services.flatMap((s) => s.ports).length === 0 && <Empty>No SOAP ports were found.</Empty>}
          <fieldset className="radio-list">
            <legend className="sr-only">Service port</legend>
            {preview.services.map((s) =>
              s.ports.map((pt) => {
                const v = `${s.name}|${pt.name}`;
                return (
                  <label key={v} className="radio-card">
                    <input type="radio" name={`${uid}-port`} value={v} checked={port === v} onChange={() => setPort(v)} />
                    <span>
                      <strong>{s.name} / {pt.name}</strong> <Badge tone="info">SOAP {pt.soapVersion}</Badge>
                      <br />
                      <small>{pt.operations.length} operation(s) · endpoint {pt.endpoint || '(none)'}</small>
                    </span>
                  </label>
                );
              }),
            )}
          </fieldset>
          {preview.warnings.length > 0 && (
            <div className="callout warn"><strong>Warnings</strong><ul>{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
          )}
          <div className="actions">
            <button type="button" className="btn secondary" onClick={() => setPreview(undefined)}>Cancel</button>
            <button type="button" className="btn primary" disabled={!port || busy} onClick={() => void create()}>Create service</button>
          </div>
        </div>
      )}
    </>
  );
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function RestForm({ onCreated }: { onCreated: (p: Project) => void }) {
  const { reloadProjects, notify, info } = useApp();
  const uid = useId();
  const [url, setUrl] = useState('');
  const [methods, setMethods] = useState<Set<string>>(new Set(['GET']));
  const [serviceName, setServiceName] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const needsBody = [...methods].some((m) => m === 'POST' || m === 'PUT' || m === 'PATCH');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const p = await api.post<Project>('/api/rest/import', { url: url.trim(), methods: METHODS.filter((m) => methods.has(m)), serviceName: serviceName.trim(), body: needsBody ? body : undefined });
      notify('success', `Created REST service “${p.services[0].name}” with ${p.services[0].operations.length} operation(s).`);
      setUrl('');
      setServiceName('');
      setBody('');
      await reloadProjects();
      onCreated(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void create(e)}>
      <div className="field">
        <label htmlFor={`${uid}-url`}>REST URL</label>
        <input id={`${uid}-url`} required placeholder="https://host/api/accounts/{accountId}" value={url} onChange={(e) => setUrl(e.target.value)} aria-describedby={`${uid}-hint`} />
        <small id={`${uid}-hint`}>
          Full resource URL. The scheme and host become the service endpoint and the rest becomes the resource path; use <code>{'{name}'}</code> for path parameters. Nothing is sent now. {hostNote(info?.allowedHosts)}
        </small>
      </div>
      <fieldset className="method-checks">
        <legend>HTTP methods (one operation each)</legend>
        {METHODS.map((m) => (
          <label key={m} className="check">
            <input type="checkbox" checked={methods.has(m)} onChange={(e) => { const n = new Set(methods); if (e.target.checked) n.add(m); else n.delete(m); setMethods(n); }} />
            <span className={`method m-${m}`}>{m}</span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`${uid}-name`}>Service name (optional)</label>
        <input id={`${uid}-name`} value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="Defaults to host and path" />
      </div>
      {needsBody && (
        <div className="field">
          <label htmlFor={`${uid}-body`}>Sample request body (optional, JSON)</label>
          <textarea id={`${uid}-body`} className="code-input" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'{\n  "accountId": "${accountId}"\n}'} />
        </div>
      )}
      <button type="submit" className="btn primary" disabled={busy || !url.trim() || methods.size === 0}>Create REST service</button>
      {busy && <Spinner label="Creating service…" />}
      {error && <p className="field-error" role="alert">{error}</p>}
    </form>
  );
}
