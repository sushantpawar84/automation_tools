/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppInfo, Environment, Project, Service, TestCase, Workflow } from '../../shared/types.ts';
import { api, newId } from './api.ts';
import type { FileHandle } from './fileSave.ts';

export type Page = 'home' | 'projects' | 'services' | 'testcases' | 'generate' | 'run' | 'workflows' | 'runworkflow' | 'reports' | 'environments' | 'account' | 'admin';

export interface ServiceRef extends Service {
  projectName: string;
}

export interface WorkingSet {
  serviceId?: string;
  /** Name of the file on the user's computer the cases were opened from or saved to. */
  fileName?: string;
  /** That file, when the browser can write back to it (Save then needs no dialog). */
  handle?: FileHandle;
  cases: TestCase[];
  /** Cases as last opened or saved; "Discard changes" returns to them. */
  baseline?: TestCase[];
  dirty: boolean;
  /** Studio Library item these cases were saved to or opened from. */
  libraryId?: string;
}

/** A named set of test cases saved in the Studio Library for this session. */
export interface LibraryItem {
  id: string;
  name: string;
  serviceId: string;
  cases: TestCase[];
  savedAt: string;
}

/** The workflow being edited or run; it lives only in this browser tab until saved to a file. */
export interface OpenWorkflow {
  workflow: Workflow;
  /** JSON of the workflow as last opened or saved ('' when never saved). */
  saved: string;
  fileName?: string;
  handle?: FileHandle;
}

export const workflowDirty = (o: OpenWorkflow | undefined) => !!o && JSON.stringify(o.workflow) !== o.saved;

/**
 * Session state of the test cases, kept in the browser tab's session storage (never on the server) and cleared on
 * sign-out:
 * - `sets`: the open test cases of every service worked on, so switching services or reloading never loses them;
 * - `items`: the Studio Library — named test-case sets saved with "Save in Studio Library" (and every opened or
 *   imported file), which workflows can use. Clicking Save still writes the cases to a file on the user's computer.
 */
export interface StudioLibrary {
  current?: string;
  sets: Record<string, WorkingSet>;
  items: LibraryItem[];
}

export const LIBRARY_PREFIX = 'sts.library.';

const worthKeeping = (w: WorkingSet) => w.cases.length > 0 || !!w.fileName || w.dirty || !!w.libraryId;

function loadLibrary(key: string): StudioLibrary {
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as StudioLibrary) : undefined;
    if (parsed && typeof parsed === 'object' && parsed.sets && typeof parsed.sets === 'object') return { ...parsed, items: Array.isArray(parsed.items) ? parsed.items : [] };
  } catch {
    // Unreadable storage starts an empty library.
  }
  return { sets: {}, items: [] };
}

function storeLibrary(key: string, lib: StudioLibrary): void {
  // File handles cannot be stored; after a reload Save asks for the location again.
  const sets = Object.fromEntries(Object.entries(lib.sets).filter(([, w]) => worthKeeping(w)).map(([id, w]) => [id, { ...w, handle: undefined }]));
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ current: lib.current, sets, items: lib.items }));
  } catch {
    // Storage full or disabled: the library still works in memory for this page.
  }
}

/** Removes the Studio Library of every user (on sign-out), or of every user except `keepUserId` (on sign-in). */
export function clearStudioLibrary(keepUserId?: string): void {
  try {
    const keys = Array.from({ length: window.sessionStorage.length }, (_, i) => window.sessionStorage.key(i) ?? '');
    for (const k of keys) if (k.startsWith(LIBRARY_PREFIX) && (!keepUserId || !k.startsWith(`${LIBRARY_PREFIX}${keepUserId}:`))) window.sessionStorage.removeItem(k);
  } catch {
    // Nothing stored.
  }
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
  /** Session state of the test cases: open cases per service and the Studio Library (see StudioLibrary). */
  library: StudioLibrary;
  /** Makes `serviceId` the open service, restoring its open cases. */
  selectService: (serviceId: string) => void;
  /** Saves cases under a name in the Studio Library (replacing an item of the same service and name); returns its id. */
  saveToLibrary: (entry: { name: string; serviceId: string; cases: TestCase[] }) => string;
  /** Opens a Studio Library item as the open cases of its service. */
  openLibraryItem: (id: string) => void;
  removeLibraryItem: (id: string) => void;
  /** Number of services whose open cases have changes not saved to a file. */
  unsavedCount: number;
  openWorkflow?: OpenWorkflow;
  setOpenWorkflow: (w: OpenWorkflow | undefined | ((prev: OpenWorkflow | undefined) => OpenWorkflow | undefined)) => void;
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

export function AppStateProvider({ libraryKey, children }: { libraryKey: string; children: ReactNode }) {
  const [route, setRoute] = useState(parseHash);
  const [info, setInfo] = useState<AppInfo>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [library, setLibrary] = useState<StudioLibrary>(() => loadLibrary(libraryKey));
  const [openWorkflow, setOpenWorkflow] = useState<OpenWorkflow>();
  const [notices, setNotices] = useState<Notice[]>([]);
  const [dialog, setDialog] = useState<DialogRequest>();
  const noticeId = useRef(0);

  useEffect(() => storeLibrary(libraryKey, library), [libraryKey, library]);
  const working = useMemo<WorkingSet>(
    () => (library.current ? library.sets[library.current] ?? { serviceId: library.current, cases: [], dirty: false } : { cases: [], dirty: false }),
    [library],
  );
  const unsavedCount = useMemo(() => Object.values(library.sets).filter((w) => w.dirty).length, [library]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const unsaved = unsavedCount > 0 || workflowDirty(openWorkflow);
  useEffect(() => {
    if (!unsaved) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [unsaved]);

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
  /** Updates the open working set; when it names another service, that service becomes the open one (others stay in the library). */
  const setWorking = useCallback(
    (w: WorkingSet | ((prev: WorkingSet) => WorkingSet)) =>
      setLibrary((lib) => {
        const prev = lib.current ? lib.sets[lib.current] ?? { serviceId: lib.current, cases: [], dirty: false } : { cases: [], dirty: false };
        const next = typeof w === 'function' ? w(prev) : w;
        const id = next.serviceId ?? lib.current;
        if (!id) return lib;
        return { ...lib, current: id, sets: { ...lib.sets, [id]: { ...next, serviceId: id } } };
      }),
    [],
  );
  const updateCases = useCallback((fn: (cases: TestCase[]) => TestCase[]) => setWorking((w) => ({ ...w, cases: fn(w.cases), dirty: true })), [setWorking]);
  const selectService = useCallback((serviceId: string) => setLibrary((lib) => (lib.current === serviceId ? lib : { ...lib, current: serviceId })), []);
  const saveToLibrary = useCallback((entry: { name: string; serviceId: string; cases: TestCase[] }): string => {
    const name = entry.name.trim();
    const existing = library.items.find((i) => i.serviceId === entry.serviceId && i.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id ?? newId();
    setLibrary((lib) => {
      const item: LibraryItem = { id, name, serviceId: entry.serviceId, cases: entry.cases, savedAt: new Date().toISOString() };
      const items = lib.items.some((i) => i.id === id) ? lib.items.map((i) => (i.id === id ? item : i)) : [...lib.items, item];
      const set = lib.sets[entry.serviceId];
      return { ...lib, items, sets: set ? { ...lib.sets, [entry.serviceId]: { ...set, libraryId: id } } : lib.sets };
    });
    return id;
  }, [library.items]);
  const openLibraryItem = useCallback(
    (id: string) =>
      setLibrary((lib) => {
        const item = lib.items.find((i) => i.id === id);
        if (!item) return lib;
        return { ...lib, current: item.serviceId, sets: { ...lib.sets, [item.serviceId]: { serviceId: item.serviceId, cases: item.cases, baseline: item.cases, dirty: false, libraryId: id } } };
      }),
    [],
  );
  const removeLibraryItem = useCallback(
    (id: string) =>
      setLibrary((lib) => ({
        ...lib,
        items: lib.items.filter((i) => i.id !== id),
        sets: Object.fromEntries(Object.entries(lib.sets).map(([k, w]) => [k, w.libraryId === id ? { ...w, libraryId: undefined } : w])),
      })),
    [],
  );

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
    library,
    selectService,
    saveToLibrary,
    openLibraryItem,
    removeLibraryItem,
    unsavedCount,
    openWorkflow,
    setOpenWorkflow,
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
