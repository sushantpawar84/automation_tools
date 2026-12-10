/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppInfo, Environment, Project, Service, TestCase } from '../../shared/types.ts';
import { api } from './api.ts';
import type { SaveHandle } from './fileSave.ts';

export type Page = 'home' | 'projects' | 'services' | 'testcases' | 'generate' | 'run' | 'workflows' | 'runworkflow' | 'reports' | 'environments' | 'account' | 'admin';

export interface ServiceRef extends Service {
  projectName: string;
}

export interface WorkingSet {
  serviceId?: string;
  fileName?: string;
  revision?: string;
  /** File on the user's computer chosen with "Save as"; Save writes there as well as to the studio library. */
  handle?: SaveHandle;
  cases: TestCase[];
  dirty: boolean;
}

export interface Notice {
  id: number;
  kind: 'success' | 'info' | 'warning' | 'error';
  text: string;
}

export interface DialogOption {
  value: string;
  label: string;
  variant?: 'primary' | 'danger' | 'secondary';
}

interface DialogRequest {
  title: string;
  message: ReactNode;
  options: DialogOption[];
  input?: { label: string; value: string };
  resolve: (value: string | null) => void;
}

interface AppState {
  page: Page;
  routeParam?: string;
  navigate: (page: Page, param?: string) => void;
  info?: AppInfo;
  reloadInfo: () => Promise<void>;
  /** True once the server reports that no codebase directory is linked; every page except Home and Environments is locked. */
  codebaseMissing: boolean;
  projects: Project[];
  services: ServiceRef[];
  reloadProjects: () => Promise<void>;
  environments: Environment[];
  reloadEnvironments: () => Promise<void>;
  working: WorkingSet;
  setWorking: (w: WorkingSet | ((prev: WorkingSet) => WorkingSet)) => void;
  updateCases: (fn: (cases: TestCase[]) => TestCase[]) => void;
  notices: Notice[];
  notify: (kind: Notice['kind'], text: string) => void;
  dismiss: (id: number) => void;
  dialog?: DialogRequest;
  choose: (title: string, message: ReactNode, options: DialogOption[]) => Promise<string | null>;
  confirm: (title: string, message: ReactNode, confirmLabel?: string, danger?: boolean) => Promise<boolean>;
  prompt: (title: string, message: ReactNode, label: string, defaultValue: string, confirmLabel?: string) => Promise<string | null>;
  closeDialog: (value: string | null) => void;
}

const Ctx = createContext<AppState | null>(null);

const PAGES: Page[] = ['home', 'projects', 'services', 'testcases', 'generate', 'run', 'workflows', 'runworkflow', 'reports', 'environments', 'account', 'admin'];

function parseHash(): { page: Page; param?: string } {
  const [p, param] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { page: PAGES.includes(p as Page) ? (p as Page) : 'home', param: param ? decodeURIComponent(param) : undefined };
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState(parseHash);
  const [info, setInfo] = useState<AppInfo>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [working, setWorkingState] = useState<WorkingSet>({ cases: [], dirty: false });
  const [notices, setNotices] = useState<Notice[]>([]);
  const [dialog, setDialog] = useState<DialogRequest>();
  const noticeId = useRef(0);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!working.dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [working.dirty]);

  const notify = useCallback((kind: Notice['kind'], text: string) => {
    const id = ++noticeId.current;
    setNotices((n) => [...n.slice(-4), { id, kind, text }]);
    // Errors and warnings stay until dismissed so they are not missed.
    if (kind === 'success' || kind === 'info') setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 6000);
  }, []);
  const dismiss = useCallback((id: number) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  const reloadProjects = useCallback(async () => {
    try {
      setProjects(await api.get<Project[]>('/api/projects'));
    } catch (e) {
      notify('error', (e as Error).message);
    }
  }, [notify]);
  const reloadEnvironments = useCallback(async () => {
    try {
      setEnvironments(await api.get<Environment[]>('/api/environments'));
    } catch (e) {
      notify('error', (e as Error).message);
    }
  }, [notify]);

  const reloadInfo = useCallback(async () => {
    try {
      setInfo(await api.get<AppInfo>('/api/info'));
    } catch {
      // The pages report connection problems themselves.
    }
  }, []);

  useEffect(() => {
    void reloadProjects();
    void reloadEnvironments();
    void reloadInfo();
  }, [reloadProjects, reloadEnvironments, reloadInfo]);

  const navigate = useCallback((page: Page, param?: string) => {
    window.location.hash = `/${page}${param ? `/${encodeURIComponent(param)}` : ''}`;
    window.scrollTo(0, 0);
  }, []);

  const choose = useCallback(
    (title: string, message: ReactNode, options: DialogOption[]) => new Promise<string | null>((resolve) => setDialog({ title, message, options, resolve })),
    [],
  );
  const confirm = useCallback(
    async (title: string, message: ReactNode, confirmLabel = 'Confirm', danger = false) =>
      (await choose(title, message, [
        { value: 'cancel', label: 'Cancel', variant: 'secondary' },
        { value: 'ok', label: confirmLabel, variant: danger ? 'danger' : 'primary' },
      ])) === 'ok',
    [choose],
  );
  const prompt = useCallback(
    (title: string, message: ReactNode, label: string, defaultValue: string, confirmLabel = 'OK') =>
      new Promise<string | null>((resolve) =>
        setDialog({
          title,
          message,
          input: { label, value: defaultValue },
          options: [
            { value: 'cancel', label: 'Cancel', variant: 'secondary' },
            { value: 'ok', label: confirmLabel, variant: 'primary' },
          ],
          resolve,
        }),
      ),
    [],
  );
  const closeDialog = useCallback((value: string | null) => {
    setDialog((d) => {
      d?.resolve(value);
      return undefined;
    });
  }, []);

  const services = useMemo<ServiceRef[]>(() => projects.flatMap((p) => p.services.map((s) => ({ ...s, projectName: p.name }))), [projects]);
  const setWorking = useCallback((w: WorkingSet | ((prev: WorkingSet) => WorkingSet)) => setWorkingState(w), []);
  const updateCases = useCallback((fn: (cases: TestCase[]) => TestCase[]) => setWorkingState((w) => ({ ...w, cases: fn(w.cases), dirty: true })), []);

  const value: AppState = {
    page: route.page,
    routeParam: route.param,
    navigate,
    info,
    reloadInfo,
    codebaseMissing: info?.codebase.configured === false,
    projects,
    services,
    reloadProjects,
    environments,
    reloadEnvironments,
    working,
    setWorking,
    updateCases,
    notices,
    notify,
    dismiss,
    dialog,
    choose,
    confirm,
    prompt,
    closeDialog,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside AppStateProvider');
  return ctx;
}

export function serviceLabel(s: ServiceRef | undefined): string {
  return s ? `${s.name} — ${s.projectName} (${s.protocol})` : 'Unknown service';
}

/** Human-readable outbound host policy. */
export function allowedHostsText(allowed: string[] | undefined): string {
  if (!allowed) return '…';
  if (allowed.includes('*')) return 'all hosts and IP addresses';
  return allowed.length ? allowed.join(', ') : 'none configured';
}

/** Pages that stay available before a codebase directory is linked. */
export const OPEN_WITHOUT_CODEBASE: Page[] = ['home', 'environments', 'account', 'admin'];
