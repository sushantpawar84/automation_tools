/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useId, useState } from 'react';
import type { Project, ProjectPreview } from '../../../shared/types.ts';
import { api, ApiError, readFileText } from '../api.ts';
import { LoadServiceForm } from '../components/LoadService.tsx';
import { Badge, Card, Empty, Help, Spinner } from '../components/ui.tsx';
import { useApp } from '../state.tsx';

export function ProjectsPage() {
  return (
    <>
      <div className="page-head">
        <h1>Projects</h1>
        <p className="lead">Bring services into the studio. Imports are previewed first and never run scripts or send requests.</p>
      </div>
      <div className="grid-2">
        <ImportProject />
        <AddWsdl />
      </div>
      <ProjectList />
    </>
  );
}

function ImportProject() {
  const { reloadProjects, notify, navigate } = useApp();
  const inputId = useId();
  const [file, setFile] = useState<{ name: string; content: string }>();
  const [preview, setPreview] = useState<ProjectPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const onFile = async (f: File | undefined) => {
    setPreview(undefined);
    setError(undefined);
    if (!f) return;
    setBusy(true);
    try {
      const content = await readFileText(f);
      setFile({ name: f.name, content });
      setPreview(await api.post<ProjectPreview>('/api/projects/preview', { fileName: f.name, content }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!file || !preview) return;
    setBusy(true);
    try {
      const p = await api.post<Project>('/api/projects', { fileName: file.name, content: file.content, allowDuplicate: !!preview.duplicateOf });
      notify('success', `Imported "${p.name}" with ${p.services.length} service(s).`);
      setPreview(undefined);
      setFile(undefined);
      await reloadProjects();
      navigate('services');
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? `${e.message} Choose “Import as a copy” to keep both.` : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Import a SoapUI/REST project" id="import-title">
      <p>Choose a SoapUI/REST project file (for example <code>MyService-soapui-project.xml</code>). You will see a summary before anything is saved.</p>
      <div className="field">
        <label htmlFor={inputId}>SoapUI/REST project file (.xml)</label>
        <input id={inputId} type="file" accept=".xml,text/xml,application/xml" onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {busy && <Spinner label="Reading project…" />}
      {error && <p className="field-error" role="alert">{error}</p>}
      {preview && (
        <div className="preview" role="region" aria-label="Import preview">
          <h3>Preview: {preview.name}</h3>
          <dl className="kv">
            <dt>SoapUI version</dt><dd>{preview.soapUiVersion ?? 'unknown'}</dd>
            <dt>Services</dt><dd>{preview.serviceCount} ({preview.soapServices} SOAP, {preview.restServices} REST)</dd>
            <dt>Operations</dt><dd>{preview.operationCount}</dd>
            <dt>Request examples</dt><dd>{preview.requestExampleCount}</dd>
            <dt>SoapUI test cases</dt><dd>{preview.testCaseCount}</dd>
            <dt>Unsupported items</dt><dd>{preview.unsupportedCount}</dd>
          </dl>
          <ul className="plain">
            {preview.services.map((s, i) => (
              <li key={i}><Badge tone={s.protocol === 'SOAP' ? 'info' : 'neutral'}>{s.protocol}</Badge> {s.name} — {s.operations} operation(s)</li>
            ))}
          </ul>
          {preview.warnings.length > 0 && (
            <div className="callout warn">
              <strong>Please note</strong>
              <ul>{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          {preview.duplicateOf && <div className="callout warn">This exact file was already imported as “{preview.duplicateOf}”.</div>}
          <div className="actions">
            <button type="button" className="btn secondary" onClick={() => { setPreview(undefined); setFile(undefined); }}>Cancel</button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void doImport()}>
              {preview.duplicateOf ? 'Import as a copy' : 'Import project'}
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

function AddWsdl() {
  const { navigate } = useApp();
  return (
    <Card title="Add a service from a WSDL or REST URL" id="wsdl-title">
      <LoadServiceForm onCreated={() => navigate('services')} />
    </Card>
  );
}
function ProjectList() {
  const { projects, reloadProjects, confirm, notify } = useApp();
  const remove = async (p: Project) => {
    if (!(await confirm('Remove project?', `“${p.name}” and its services will be removed from the studio. Saved test-case files and reports are kept.`, 'Remove project', true))) return;
    try {
      await api.del(`/api/projects/${encodeURIComponent(p.id)}`);
      notify('success', `Removed “${p.name}”.`);
      await reloadProjects();
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };
  return (
    <Card title="Imported projects" id="projects-title">
      <Help>A project groups the services imported from one SoapUI file, WSDL or REST URL. Removing a project does not delete saved test-case files or reports.</Help>
      {projects.length === 0 ? (
        <Empty>No projects yet. Import a SoapUI project or add a service from a WSDL or REST URL to get started.</Empty>
      ) : (
        <ul className="project-list">
          {projects.map((p) => (
            <li key={p.id} className="project-item">
              <div>
                <strong>{p.name}</strong> <Badge tone="neutral">{p.source === 'soapui' ? `SoapUI ${p.soapUiVersion ?? ''}` : p.source === 'rest' ? 'REST URL' : 'WSDL'}</Badge>
                <div className="muted">
                  {p.services.length} service(s) · {p.services.reduce((n, s) => n + s.operations.length, 0)} operation(s) · imported {new Date(p.importedAt).toLocaleString()}
                </div>
                {p.warnings.length > 0 && (
                  <details className="help">
                    <summary>{p.warnings.length} import note(s)</summary>
                    <ul>{p.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </details>
                )}
              </div>
              <button type="button" className="btn danger-outline" onClick={() => void remove(p)} aria-label={`Remove project ${p.name}`}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
