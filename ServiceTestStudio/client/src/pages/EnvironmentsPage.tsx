/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState } from 'react';
import type { Environment } from '../../../shared/types.ts';
import { api, newId } from '../api.ts';
import { CodebaseSetup } from '../components/CodebaseSetup.tsx';
import { Badge, Card, Empty, Help } from '../components/ui.tsx';
import { allowedHostsText, serviceLabel, useApp } from '../state.tsx';

export function EnvironmentsPage() {
  const { environments, reloadEnvironments, services, info, notify, confirm, codebaseMissing, setDefaultEnvironment } = useApp();
  const [draft, setDraft] = useState<Environment[]>(environments);
  const [selectedId, setSelectedId] = useState<string>();
  const lastServer = useRef(environments);
  const dirty = JSON.stringify(draft) !== JSON.stringify(environments);

  // Adopt server data only when there are no local edits, so a late load never discards unsaved work.
  useEffect(() => {
    setDraft((d) => (JSON.stringify(d) === JSON.stringify(lastServer.current) ? environments : d));
    lastServer.current = environments;
  }, [environments]);
  const env = draft.find((e) => e.id === selectedId) ?? draft[0];
  const update = (patch: Partial<Environment>) => setDraft((d) => d.map((e) => (e.id === env!.id ? { ...e, ...patch } : e)));
  const vars = env ? Object.entries(env.variables) : [];
  const setVars = (entries: Array<[string, string]>) => update({ variables: Object.fromEntries(entries) });

  const add = () => {
    const e: Environment = { id: newId(), name: `Environment ${draft.length + 1}`, endpoints: {}, variables: {} };
    setDraft([...draft, e]);
    setSelectedId(e.id);
  };
  const remove = async () => {
    if (!env || !(await confirm('Delete environment?', `“${env.name}” will be deleted when you save.`, 'Delete', true))) return;
    setDraft(draft.filter((e) => e.id !== env.id));
    setSelectedId(undefined);
  };
  const save = async () => {
    try {
      await api.put('/api/environments', draft);
      await reloadEnvironments();
      notify('success', 'Environments saved.');
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };
  /** Saved right away when there are no other edits; otherwise it is part of the next save. */
  const makeDefault = async () => {
    if (!env) return;
    if (!dirty && environments.some((e) => e.id === env.id)) return setDefaultEnvironment(env.id);
    setDraft((d) => d.map(({ isDefault: _d, ...e }) => (e.id === env.id ? { ...e, isDefault: true } : e)));
    notify('info', `“${env.name}” becomes the default environment when you save the environments.`);
  };

  return (
    <>
      <div className="page-head">
        <h1>Environments</h1>
        <p className="lead">Link the codebase directory, set where requests are sent (per service) and the variables used in test cases.</p>
      </div>
      <CodebaseSetup firstRun={codebaseMissing} />
      <div className="callout info">
        Requests can be sent to: <strong>{allowedHostsText(info?.allowedHosts)}</strong>{info?.allowedHosts.includes('*') ? '' : ' (set by the administrator via STS_ALLOWED_HOSTS)'}.
      </div>
      <div className="toolbar wrap">
        <button type="button" className="btn secondary" onClick={add}>+ New environment</button>
        <span className="spacer" />
        <button type="button" className="btn primary" disabled={!dirty} onClick={() => void save()}>Save environments</button>
      </div>
      {draft.length === 0 ? (
        <Empty>No environments yet. Without one, each service’s default endpoint from the project is used.</Empty>
      ) : (
        <div className="split">
          <Card title="Environments" id="env-list-title">
            <ul className="plain nav-list">
              {draft.map((e) => (
                <li key={e.id}>
                  <button type="button" className={`tree-item ${env?.id === e.id ? 'selected' : ''}`} aria-current={env?.id === e.id ? 'true' : undefined} onClick={() => setSelectedId(e.id)}>{e.name}</button>
                  {e.isDefault && <Badge tone="good">★ Default</Badge>}
                </li>
              ))}
            </ul>
          </Card>
          {env && (
            <Card title={`Edit: ${env.name}`} id="env-edit-title" actions={
              <>
                {env.isDefault ? <Badge tone="good">★ Default environment</Badge> : <button type="button" className="btn small secondary" onClick={() => void makeDefault()}>★ Set as default</button>}
                <button type="button" className="btn small danger-outline" onClick={() => void remove()}>Delete</button>
              </>
            }>
              <Help>The <strong>default</strong> environment is pre-selected on the Run tests and Run workflow pages (you can also make one the default there).</Help>
              <div className="field">
                <label htmlFor="env-name">Name</label>
                <input id="env-name" value={env.name} onChange={(e) => update({ name: e.target.value })} />
              </div>
              <fieldset className="group">
                <legend>Endpoint per service</legend>
                {services.length === 0 && <p className="muted">Import services first.</p>}
                {services.map((s) => (
                  <div className="field" key={s.id}>
                    <label htmlFor={`ep-${s.id}`}>{serviceLabel(s)}</label>
                    <input id={`ep-${s.id}`} type="url" placeholder={s.endpoints[0] ?? 'https://host/base-path'} value={env.endpoints[s.id] ?? ''} onChange={(e) => update({ endpoints: { ...env.endpoints, [s.id]: e.target.value } })} />
                  </div>
                ))}
              </fieldset>
              <fieldset className="group">
                <legend>Variables</legend>
                <Help>Use variables in bodies, headers and paths as {'${name}'}. For secrets, enter <code>env:NAME</code> — the value is read from the server’s environment variable NAME, never shown, and masked in reports.</Help>
                {vars.map(([k, v], i) => (
                  <div className="row" key={i}>
                    <input aria-label={`Variable ${i + 1} name`} placeholder="name" value={k} onChange={(e) => setVars(vars.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
                    <input aria-label={`Variable ${i + 1} value`} placeholder="value or env:NAME" value={v} onChange={(e) => setVars(vars.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
                    <button type="button" className="icon-btn" aria-label={`Remove variable ${k || i + 1}`} onClick={() => setVars(vars.filter((_, j) => j !== i))}>×</button>
                  </div>
                ))}
                <button type="button" className="btn small secondary" onClick={() => setVars([...vars, [`var${vars.length + 1}`, '']])}>+ Add variable</button>
              </fieldset>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
