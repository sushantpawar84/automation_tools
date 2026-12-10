/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { ClassPatterns, CodebaseScanStatus } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { useApp } from '../state.tsx';
import { Badge, Card } from './ui.tsx';

const POLL_MS = 400;
const DEFAULT_PATTERNS: ClassPatterns = { soapPrefix: '', soapSuffix: 'Processor', restPrefix: '', restSuffix: 'Controller' };

/** "about 1 min 20 s left" style duration. */
function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/** Links the folder that holds the services' source code. Shown on first start and on the Environments page. */
export function CodebaseSetup({ firstRun = false }: { firstRun?: boolean }) {
  const { info, reloadInfo, notify, confirm } = useApp();
  const uid = useId();
  const codebase = info?.codebase;
  const linked = codebase?.source === 'settings';
  const [directory, setDirectory] = useState(codebase?.source === 'settings' ? (codebase.directory ?? '') : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [scan, setScan] = useState<CodebaseScanStatus>();
  const [patterns, setPatterns] = useState<ClassPatterns>(info?.classPatterns ?? DEFAULT_PATTERNS);
  const [patternsBusy, setPatternsBusy] = useState(false);
  const jobId = useRef<string>(undefined);
  const mounted = useRef(true);
  const savedPatterns = info?.classPatterns;
  const patternsDirty = !!savedPatterns && JSON.stringify(patterns) !== JSON.stringify(savedPatterns);

  useEffect(() => {
    if (codebase?.source === 'settings') setDirectory(codebase.directory ?? '');
  }, [codebase?.source, codebase?.directory]);

  useEffect(() => {
    if (savedPatterns) setPatterns(savedPatterns);
  }, [savedPatterns]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setScan(undefined);
    try {
      const { id } = await api.post<{ id: string }>('/api/settings/codebase/scan', { directory, classPatterns: patterns });
      jobId.current = id;
      let s: CodebaseScanStatus;
      for (;;) {
        s = await api.get<CodebaseScanStatus>(`/api/settings/codebase/scan/${encodeURIComponent(id)}`);
        if (!mounted.current || jobId.current !== id) return;
        setScan(s);
        if (s.state !== 'running') break;
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      if (s.state === 'failed') setError(s.error);
      else if (s.state === 'cancelled') notify('info', 'Folder check cancelled. The codebase directory was not changed.');
      else if (s.result) {
        await reloadInfo();
        const r = s.result;
        notify('success', `Codebase directory linked: ${r.directory} (${r.javaFiles >= 100_000 ? '100,000+' : r.javaFiles.toLocaleString()} Java files, checked in ${formatDuration(s.elapsedMs)}).${firstRun ? ' All tabs are now available.' : ''}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      if (mounted.current) {
        setBusy(false);
        setScan(undefined);
      }
    }
  };

  const cancel = () => {
    if (jobId.current) void api.post(`/api/settings/codebase/scan/${encodeURIComponent(jobId.current)}/cancel`).catch(() => undefined);
  };

  const savePatterns = async () => {
    setPatternsBusy(true);
    setError(undefined);
    try {
      await api.put('/api/settings/class-patterns', patterns);
      await reloadInfo();
      notify('success', 'Class naming saved. Generate from code now looks for these class names.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPatternsBusy(false);
    }
  };

  const patternField = (key: keyof ClassPatterns, label: string, placeholder: string) => (
    <div className="field">
      <label htmlFor={`${uid}-${key}`}>{label}</label>
      <input id={`${uid}-${key}`} value={patterns[key]} placeholder={placeholder} disabled={busy || patternsBusy} spellCheck={false} onChange={(e) => setPatterns({ ...patterns, [key]: e.target.value.trim() })} />
    </div>
  );

  const delink = async () => {
    const ok = await confirm(
      'Delink codebase directory?',
      <>
        <p><code className="break">{codebase?.directory}</code> will no longer be used.</p>
        <p>Until you link a directory again, Generate from code cannot be used and all tabs except Get started and Environments are disabled. Projects, test cases, workflows, environments and reports are kept.</p>
      </>,
      'Delink',
      true,
    );
    if (!ok) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.del('/api/settings/codebase');
      await reloadInfo();
      setDirectory('');
      notify('success', 'Codebase directory delinked. Enter a new directory to link it.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={firstRun ? 'Set up your codebase directory' : 'Codebase directory'} id={`${uid}-title`}>
      {firstRun ? (
        <p>
          Before you start, tell the studio where the services’ source code lives and how the service classes are named. It is used to generate test cases from code and to find classes.
          The other tabs are enabled once the directory is linked. You can change both later on the <strong>Environments</strong> page. These settings are yours alone; other users link their own code.
        </p>
      ) : (
        <p className="muted">The folder that holds the services’ Java source code. <em>Generate from code</em> scans it, and relative folders in <em>Find the class</em> are resolved against it.</p>
      )}
      {codebase && (
        <p>
          Current: {codebase.configured ? <code className="break">{codebase.directory}</code> : <Badge tone="warn">Not linked</Badge>}
          {codebase.source === 'environment' && <small className="muted"> (preset by the administrator via STS_SOURCE_ROOTS; a directory saved here takes precedence)</small>}
        </p>
      )}
      <form onSubmit={(e) => void save(e)}>
        <div className="field">
          <label htmlFor={`${uid}-dir`}>Codebase directory</label>
          <input id={`${uid}-dir`} required value={directory} disabled={linked || busy} onChange={(e) => setDirectory(e.target.value)} placeholder="e.g. C:\repos\my-service" aria-describedby={`${uid}-hint`} autoFocus={firstRun} />
          <small id={`${uid}-hint`}>
            {linked
              ? 'This directory is linked. To use a different one, delink it first; the field is then cleared and enabled.'
              : 'Full path of the folder on the server machine (quotes from “Copy as path” are fine). It must contain .java files; sub-folders are scanned too.'}
          </small>
        </div>
        <fieldset className="group">
          <legend>Service class naming</legend>
          <p className="muted" id={`${uid}-patterns-hint`}>
            How the classes that implement your services are named. <em>Generate from code</em> uses this to find the entry class of each operation.
            A SOAP operation <code>GetBalance</code> is looked up as <code className="break">{patterns.soapPrefix}GetBalance{patterns.soapSuffix}</code>; REST handlers are searched in classes named <code className="break">{patterns.restPrefix}…{patterns.restSuffix}</code>.
          </p>
          <div className="grid-2 tight">
            {patternField('soapPrefix', 'SOAP class prefix', 'none')}
            {patternField('soapSuffix', 'SOAP class suffix', 'e.g. Processor')}
            {patternField('restPrefix', 'REST class prefix', 'none')}
            {patternField('restSuffix', 'REST class suffix', 'e.g. Controller')}
          </div>
          {codebase?.configured && (
            <div className="actions start">
              <button type="button" className="btn secondary" disabled={!patternsDirty || patternsBusy} onClick={() => void savePatterns()}>Save class naming</button>
            </div>
          )}
        </fieldset>
        <div className="actions start">
          {linked ? (
            <button type="button" className="btn danger-outline" disabled={busy} onClick={() => void delink()}>Delink codebase directory</button>
          ) : (
            <button type="submit" className="btn primary" disabled={busy || !directory.trim()}>Link codebase directory</button>
          )}
          {busy && !linked && <button type="button" className="btn secondary" onClick={cancel}>Cancel</button>}
        </div>
      </form>
      {busy && !linked && (
        <div className="progress-wrap scan-progress">
          <label htmlFor={`${uid}-progress`}>Checking the folder for Java sources… {scan ? `${Math.round(scan.percent)}% done` : 'starting'}</label>
          <progress id={`${uid}-progress`} max={100} value={scan?.percent ?? 0} aria-describedby={`${uid}-progress-detail`} />
          <p id={`${uid}-progress-detail`} className="muted scan-detail" aria-live="polite">
            {scan ? (
              <>
                <span>{Math.round(scan.percent)}% completed · {100 - Math.round(scan.percent)}% left</span>
                <span>{scan.folders.toLocaleString()} folders checked · {scan.javaFiles.toLocaleString()} Java files found</span>
                <span>Elapsed {formatDuration(scan.elapsedMs)} · {scan.etaMs !== undefined ? `estimated ${formatDuration(scan.etaMs)} left` : 'estimating time left…'}</span>
              </>
            ) : (
              <span>Starting…</span>
            )}
          </p>
        </div>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
    </Card>
  );
}
