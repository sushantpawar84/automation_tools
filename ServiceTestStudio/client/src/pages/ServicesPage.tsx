/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useMemo, useState } from 'react';
import type { Project } from '../../../shared/types.ts';
import { LoadServiceForm } from '../components/LoadService.tsx';
import { Badge, Card, Code, Empty, Help } from '../components/ui.tsx';
import { serviceLabel, useApp } from '../state.tsx';
import { newCaseFor, useWorkingSetActions } from '../workingSet.ts';

export function ServicesPage() {
  const { services, navigate, notify } = useApp();
  const { addCases } = useWorkingSetActions();
  const [query, setQuery] = useState('');
  const [protocol, setProtocol] = useState<'all' | 'SOAP' | 'REST'>('all');
  const [selected, setSelected] = useState<{ serviceId: string; opId: string }>();
  const [reqIndex, setReqIndex] = useState(0);
  const [loaderOpen, setLoaderOpen] = useState(false);

  const onLoaded = (p: Project) => {
    setLoaderOpen(false);
    setQuery('');
    setProtocol('all');
    const s = p.services[0];
    if (s?.operations[0]) {
      setSelected({ serviceId: s.id, opId: s.operations[0].id });
      setReqIndex(0);
    }
  };

  const loader = (
    <Card title="Load a service" id="load-service-title" actions={services.length > 0 ? <button type="button" className="btn small secondary" onClick={() => setLoaderOpen(false)}>Close</button> : undefined}>
      <p className="muted">Load a service directly: a SOAP service from its WSDL URL, or a REST resource from its URL. The new service appears in the list below.</p>
      <LoadServiceForm onCreated={onLoaded} />
    </Card>
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return services
      .filter((s) => protocol === 'all' || s.protocol === protocol)
      .map((s) => ({ s, ops: s.operations.filter((o) => !q || o.name.toLowerCase().includes(q) || (o.path ?? '').toLowerCase().includes(q) || s.name.toLowerCase().includes(q)) }))
      .filter((x) => x.ops.length > 0 || (!q && x.s.operations.length === 0));
  }, [services, query, protocol]);

  const svc = services.find((s) => s.id === selected?.serviceId);
  const op = svc?.operations.find((o) => o.id === selected?.opId);
  const req = op?.requests[reqIndex];

  const createCase = async () => {
    if (!svc || !op) return;
    if (await addCases(svc.id, [newCaseFor(svc, op, reqIndex)])) {
      notify('success', `Added a draft test case for ${op.name}. Review it and mark it ready.`);
      navigate('testcases');
    }
  };

  if (services.length === 0) {
    return (
      <>
        <div className="page-head"><h1>Services</h1></div>
        <Empty>
          No services yet. Load one below from a WSDL or REST URL, or <button type="button" className="link-btn" onClick={() => navigate('projects')}>import a SoapUI project</button>.
        </Empty>
        {loader}
      </>
    );
  }

  return (
    <>
      <div className="page-head">
        <h1>Services</h1>
        <p className="lead">Browse imported SOAP operations and REST resources. Select one to see its example requests.</p>
      </div>
      <div className="toolbar wrap">
        <span className="spacer" />
        <button type="button" className="btn primary" aria-expanded={loaderOpen} onClick={() => setLoaderOpen((o) => !o)}>+ Load service from URL</button>
      </div>
      {loaderOpen && loader}
      <div className="filters">
        <div className="field inline">
          <label htmlFor="svc-search">Search operations</label>
          <input id="svc-search" type="search" placeholder="Name or path…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="field inline">
          <label htmlFor="svc-protocol">Protocol</label>
          <select id="svc-protocol" value={protocol} onChange={(e) => setProtocol(e.target.value as typeof protocol)}>
            <option value="all">All</option>
            <option value="SOAP">SOAP</option>
            <option value="REST">REST</option>
          </select>
        </div>
      </div>
      <div className="split">
        <nav className="tree card" aria-label="Services and operations">
          {filtered.length === 0 && <Empty>No operations match your search.</Empty>}
          {filtered.map(({ s, ops }) => (
            <details key={s.id} open={filtered.length <= 3 || !!query}>
              <summary>
                <Badge tone={s.protocol === 'SOAP' ? 'info' : 'neutral'}>{s.protocol}</Badge> <span className="tree-service">{s.name}</span>
                <small className="muted"> {s.projectName} · {s.operations.length} ops</small>
              </summary>
              <ul>
                {ops.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      className={`tree-item ${selected?.opId === o.id ? 'selected' : ''}`}
                      aria-current={selected?.opId === o.id ? 'true' : undefined}
                      onClick={() => {
                        setSelected({ serviceId: s.id, opId: o.id });
                        setReqIndex(0);
                      }}
                    >
                      {o.method && <span className={`method m-${o.method}`}>{o.method}</span>} {o.name}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </nav>
        <div>
          {!op || !svc ? (
            <Card>
              <Empty>Select an operation on the left to see its details.</Empty>
              <Help>SOAP operations come from the WSDL binding; REST operations are a resource path plus an HTTP method. Example requests are saved requests from SoapUI — they are not test cases until you create one.</Help>
            </Card>
          ) : (
            <Card title={op.name} id="op-title" actions={<button type="button" className="btn primary" onClick={() => void createCase()}>Create test case from this request</button>}>
              <dl className="kv">
                <dt>Service</dt><dd>{serviceLabel(svc)}</dd>
                {svc.protocol === 'SOAP' ? (
                  <>
                    <dt>SOAP version</dt><dd>{svc.soapVersion}</dd>
                    <dt>SOAP action</dt><dd>{op.soapAction || '(empty)'}</dd>
                  </>
                ) : (
                  <>
                    <dt>Method</dt><dd>{op.method}</dd>
                    <dt>Path</dt><dd><code>{op.path}</code></dd>
                  </>
                )}
                <dt>Endpoint(s)</dt><dd className="break">{svc.endpoints.join(', ') || req?.endpoint || '(none — set one in Environments)'}</dd>
                {svc.wsdlUrl && (<><dt>WSDL</dt><dd className="break">{svc.wsdlUrl}</dd></>)}
              </dl>
              <h3>Example requests ({op.requests.length})</h3>
              {op.requests.length === 0 ? (
                <Empty>This operation has no saved example requests.</Empty>
              ) : (
                <>
                  <div className="field inline">
                    <label htmlFor="req-select">Example</label>
                    <select id="req-select" value={reqIndex} onChange={(e) => setReqIndex(Number(e.target.value))}>
                      {op.requests.map((r, i) => <option key={i} value={i}>{r.name}</option>)}
                    </select>
                  </div>
                  <Code label={`Example request body for ${op.name}`}>{req?.body ?? ''}</Code>
                </>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
