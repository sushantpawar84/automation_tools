/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useMemo, useState } from 'react';
import type { Outcome, Run, RunListItem } from '../../../shared/types.ts';
import { formatPassRate, OUTCOME_LABELS, OUTCOME_ORDER } from '../../../shared/summary.ts';
import { api, getActAs } from '../api.ts';
import { OutcomeDonut, StackedBars, type StackRow } from '../components/charts.tsx';
import { Card, Code, Empty, Help, OutcomeBadge, ScrollRegion, Spinner } from '../components/ui.tsx';
import { useApp } from '../state.tsx';

const exportUrl = (id: string, format: 'html' | 'json') => {
  const actAs = getActAs();
  return `/api/runs/${encodeURIComponent(id)}/export?format=${format}${actAs ? `&actAs=${encodeURIComponent(actAs)}` : ''}`;
};

export function ReportsPage() {
  const { routeParam, navigate, notify } = useApp();
  const [list, setList] = useState<RunListItem[]>();
  const [run, setRun] = useState<Run>();

  useEffect(() => {
    api.get<RunListItem[]>('/api/runs').then(setList, (e: Error) => notify('error', e.message));
  }, [notify]);
  useEffect(() => {
    setRun(undefined);
    if (routeParam) api.get<Run>(`/api/runs/${encodeURIComponent(routeParam)}`).then(setRun, (e: Error) => notify('error', e.message));
  }, [routeParam, notify]);

  return (
    <>
      <div className="page-head">
        <h1>Reports</h1>
        <p className="lead">See the overall result of each run, drill into individual test cases and export the report.</p>
      </div>
      {list === undefined ? (
        <Spinner label="Loading runs…" />
      ) : list.length === 0 ? (
        <Empty>No runs yet. <button type="button" className="link-btn" onClick={() => navigate('run')}>Run some tests</button> to see reports here.</Empty>
      ) : (
        <>
          {routeParam && run && <RunDashboard run={run} />}
          {routeParam && !run && <Spinner label="Loading report…" />}
          <Card title="All runs" id="runs-title">
            {list.length > 1 && (
              <StackedBars title="Recent runs" rows={list.slice(0, 8).map((r) => ({ label: `${new Date(r.startedAt).toLocaleString()} (${formatPassRate(r.summary.passRate)})`, counts: pick(r.summary) }))} />
            )}
            <ScrollRegion label="Run history">
              <table className="table">
                <thead><tr><th>Started</th><th>Environment</th><th>Test-case file</th><th>Status</th><th>Passed</th><th>Failed</th><th>Errors</th><th>Pass rate</th><th><span className="sr-only">Open</span></th></tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className={r.id === routeParam ? 'current' : ''}>
                      <td>{new Date(r.startedAt).toLocaleString()}</td>
                      <td>{r.environmentName}</td>
                      <td>{r.testCaseFile}</td>
                      <td>{r.status}</td>
                      <td>{r.summary.passed}</td>
                      <td>{r.summary.failed}</td>
                      <td>{r.summary.error}</td>
                      <td>{formatPassRate(r.summary.passRate)}</td>
                      <td><button type="button" className="btn small secondary" onClick={() => navigate('reports', r.id)} aria-label={`Open report for run started ${new Date(r.startedAt).toLocaleString()}`}>Open</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          </Card>
        </>
      )}
    </>
  );
}

function pick(s: Run['summary']): Partial<Record<Outcome, number>> {
  return Object.fromEntries(OUTCOME_ORDER.map((o) => [o, s[o]]));
}

function RunDashboard({ run }: { run: Run }) {
  const [filter, setFilter] = useState<Outcome | 'all'>('all');
  const [search, setSearch] = useState('');
  const [showTable, setShowTable] = useState(false);
  const s = run.summary;
  const byService: StackRow[] = useMemo(() => {
    const m = new Map<string, Partial<Record<Outcome, number>>>();
    for (const r of run.results) {
      const c = m.get(r.serviceName) ?? {};
      c[r.outcome] = (c[r.outcome] ?? 0) + 1;
      m.set(r.serviceName, c);
    }
    return [...m].map(([label, counts]) => ({ label, counts }));
  }, [run]);
  const rows = run.results.filter((r) => (filter === 'all' || r.outcome === filter) && (!search || r.name.toLowerCase().includes(search.toLowerCase())));

  return (
    <>
      <Card title="Overall result" id="overall-title" actions={
        <>
          <a className="btn small secondary" href={exportUrl(run.id, 'html')} download>Export HTML</a>
          <a className="btn small secondary" href={exportUrl(run.id, 'json')} download>Export JSON</a>
        </>
      }>
        <p className="muted">
          Run {run.id} · {run.environmentName} · {run.testCaseFile}{run.unsavedSnapshot ? ' (unsaved snapshot)' : ''} · {new Date(run.startedAt).toLocaleString()} · policy: {run.failurePolicy === 'stop' ? 'stop on failure' : 'continue'} · {run.status}
          {run.runtimeVariables?.length ? ` · run-time values: ${run.runtimeVariables.join(', ')}` : ''}
        </p>
        <div className="dashboard">
          <OutcomeDonut summary={s} />
          <div>
            <div className="stats" role="group" aria-label="Run totals">
              <div className="stat"><span className="stat-value">{s.selected}</span><span className="stat-label">Selected</span></div>
              <div className="stat"><span className="stat-value">{s.executed}</span><span className="stat-label">Executed</span></div>
              <div className="stat good"><span className="stat-value">{s.passed}</span><span className="stat-label">Passed</span></div>
              <div className="stat bad"><span className="stat-value">{s.failed + s.error}</span><span className="stat-label">Failed / errors</span></div>
              <div className="stat"><span className="stat-value" data-testid="pass-rate">{formatPassRate(s.passRate)}</span><span className="stat-label">Pass rate</span></div>
              <div className="stat"><span className="stat-value">{(s.durationMs / 1000).toFixed(1)}s</span><span className="stat-label">Duration</span></div>
            </div>
            <Help summary="How are these counted?">
              Every selected case has exactly one outcome. <em>Executed</em> means a request was sent. Pass rate = passed ÷ executed (N/A when nothing was executed). Skipped (disabled), blocked (draft, missing prerequisite or problem) and not-run cases are not part of the pass rate.
            </Help>
            <h3>By service</h3>
            <StackedBars title="Outcomes by service" rows={byService} />
          </div>
        </div>
        <button type="button" className="btn small secondary" aria-expanded={showTable} onClick={() => setShowTable((x) => !x)}>{showTable ? 'Hide' : 'Show'} chart data as a table</button>
        {showTable && (
          <table className="table compact" aria-label="Outcome counts">
            <thead><tr><th>Outcome</th><th>Count</th></tr></thead>
            <tbody>{OUTCOME_ORDER.map((o) => <tr key={o}><td>{OUTCOME_LABELS[o]}</td><td>{s[o]}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      <Card title="Test case results" id="results-title">
        <div className="filters">
          <div className="field inline">
            <label htmlFor="res-filter">Outcome</label>
            <select id="res-filter" value={filter} onChange={(e) => setFilter(e.target.value as Outcome | 'all')}>
              <option value="all">All</option>
              {OUTCOME_ORDER.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]} ({s[o]})</option>)}
            </select>
          </div>
          <div className="field inline">
            <label htmlFor="res-search">Search</label>
            <input id="res-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        {rows.length === 0 ? <Empty>No results match the filter.</Empty> : (
          <ul className="results">
            {rows.map((r) => (
              <li key={r.caseId}>
                <details>
                  <summary>
                    <span className="case-num">{r.order}</span>
                    <OutcomeBadge outcome={r.outcome} />
                    <span className="result-name">{r.name}</span>
                    {r.durationMs !== undefined && <small className="muted">{r.durationMs} ms</small>}
                  </summary>
                  <div className="result-detail">
                    <dl className="kv">
                      <dt>Operation</dt><dd>{r.operationName} ({r.serviceName})</dd>
                      {r.reason && (<><dt>Reason</dt><dd>{r.reason}</dd></>)}
                      {r.correlationId && (<><dt>Correlation ID</dt><dd><code>{r.correlationId}</code></dd></>)}
                    </dl>
                    {r.assertions.length > 0 && (
                      <>
                        <h4>Assertions</h4>
                        <ul className="assertions">{r.assertions.map((a) => <li key={a.assertionId} className={a.passed ? 'ok-text' : 'error-text'}>{a.passed ? '✓' : '✕'} {a.type}: {a.message}</li>)}</ul>
                      </>
                    )}
                    {r.request && (
                      <>
                        <h4>Request</h4>
                        <Code label="Request">{`${r.request.method} ${r.request.url}\n${Object.entries(r.request.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${r.request.body}`}</Code>
                      </>
                    )}
                    {r.response && (
                      <>
                        <h4>Response (HTTP {r.response.status}{r.response.truncated ? ', truncated' : ''})</h4>
                        <Code label="Response">{r.response.body}</Code>
                      </>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
