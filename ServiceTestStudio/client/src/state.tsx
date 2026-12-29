/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppInfo, Environment, Project, Service, TestCase, TestDataFile, Workflow } from '../../shared/types.ts';
import { numberTestCases, numberWorkflowSteps, WORKFLOW_ID } from '../../shared/ids.ts';
import { api, newId } from './api.ts';
import type { FileHandle } from './fileSave.ts';
import { createIdAllocator } from './ids.ts';
import { syncWorkflowLibrary } from './workflowLibrary.ts';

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
  /** Test data uploaded on the Run tests page, per test-case set (see testDataKey); kept until removed or sign-out. */
  testData?: Record<string, TestDataFile>;
  /** Workflows opened or saved in this session, newest first. */
  workflows?: LibraryWorkflow[];
}

/** A workflow as last opened from or saved to a file in this session. */
export interface LibraryWorkflow {
  id: string;
  name: string;
  fileName?: string;
  workflow: Workflow;
  savedAt: string;
}

/** Key of the test data of a test-case set: its Studio Library item, or its service while it is not in the library. */
export const testDataKey = (w: Pick<WorkingSet, 'libraryId' | 'serviceId'>) => (w.libraryId ? `lib:${w.libraryId}` : `svc:${w.serviceId ?? ''}`);

export const LIBRARY_PREFIX = 'sts.library.';

const worthKeeping = (w: WorkingSet) => w.cases.length > 0 || !!w.fileName || w.dirty || !!w.libraryId;

function loadLibrary(key: string): StudioLibrary {
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as StudioLibrary) : undefined;
    if (parsed && typeof parsed === 'object' && parsed.sets && typeof parsed.sets === 'object')
      return { ...parsed, items: Array.isArray(parsed.items) ? parsed.items : [], testData: parsed.testData && typeof parsed.testData === 'object' ? parsed.testData : {}, workflows: Array.isArray(parsed.workflows) ? parsed.workflows : [] };
  } catch {
    // Unreadable storage starts an empty library.
  }
  return { sets: {}, items: [], testData: {}, workflows: [] };
}

function storeLibrary(key: string, lib: StudioLibrary): void {
  // File handles cannot be stored; after a reload Save asks for the location again.
  const sets = Object.fromEntries(Object.entries(lib.sets).filter(([, w]) => worthKeeping(w)).map(([id, w]) => [id, { ...w, handle: undefined }]));
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ current: lib.current, sets, items: lib.items, testData: lib.testData, workflows: lib.workflows }));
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
  /** Test data kept for a test-case set (key from testDataKey); undefined removes it. */
  setTestData: (key: string, data: TestDataFile | undefined) => void;
  /** Adds or updates a workflow in the session's workflow list (after it was opened or saved). */
  rememberWorkflow: (w: Workflow, fileName?: string) => void;
  removeLibraryWorkflow: (id: string) => void;
  /** The environment pre-selected on the run pages. */
  defaultEnvironmentId?: string;
  /** Makes an environment the default (or clears the default with ''); saved for the user right away. */
  setDefaultEnvironment: (id: string) => Promise<void>;
  openWorkflow?: OpenWorkflow;
  /** Sets the open workflow; it gets a workflow id (WF001, …) and its cases unique test-case ids when they lack them. */
  setOpenWorkflow: (w: OpenWorkflow | undefined | ((prev: OpenWorkflow | undefined) => OpenWorkflow | undefined)) => void;
  /** Gives cases without a unique test-case id (TC001, …) a new one that no other open case uses. */
  numberCases: (cases: TestCase[]) => TestCase[];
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
  const [openWorkflow, setOpenWorkflowRaw] = useState<OpenWorkflow>();
  const [notices, setNotices] = useState<Notice[]>([]);
  const [dialog, setDialog] = useState<DialogRequest>();
  const noticeId = useRef(0);
  const allocate = useMemo(() => createIdAllocator(libraryKey.slice(LIBRARY_PREFIX.length)), [libraryKey]);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const openWorkflowRef = useRef(openWorkflow);
  openWorkflowRef.current = openWorkflow;

  /** Test-case ids used anywhere in the Studio Library and the open workflow. */
  const usedCaseIds = useCallback((lib: StudioLibrary): string[] => [
    ...Object.values(lib.sets).flatMap((w) => w.cases.map((c) => c.testCaseId ?? '')),
    ...lib.items.flatMap((i) => i.cases.map((c) => c.testCaseId ?? '')),
    ...(openWorkflowRef.current?.workflow.steps.flatMap((s) => s.cases.map((c) => c.testCaseId ?? '')) ?? []),
  ], []);
  const numberIn = useCallback((lib: StudioLibrary, cases: TestCase[]) => {
    const taken = [...usedCaseIds(lib), ...cases.map((c) => c.testCaseId ?? '')];
    return numberTestCases(cases, () => {
      const id = allocate('TC', taken);
      taken.push(id);
      return id;
    });
  }, [allocate, usedCaseIds]);
  const numberCases = useCallback((cases: TestCase[]) => numberIn(libraryRef.current, cases), [numberIn]);

  const setOpenWorkflow = useCallback(
    (w: OpenWorkflow | undefined | ((prev: OpenWorkflow | undefined) => OpenWorkflow | undefined)) =>
      setOpenWorkflowRaw((prev) => {
        const next = typeof w === 'function' ? w(prev) : w;
        if (!next) return next;
        const wf = syncWorkflowLibrary(next.workflow, libraryRef.current.items).workflow;
        const taken = [...usedCaseIds(libraryRef.current), ...wf.steps.flatMap((s) => s.cases.map((c) => c.testCaseId ?? ''))];
        const steps = numberWorkflowSteps(wf.steps, () => {
          const id = allocate('TC', taken);
          taken.push(id);
          return id;
        });
        const id = WORKFLOW_ID.test(wf.id) ? wf.id : allocate('WF', [prev?.workflow.id]);
        if (steps === wf.steps && id === wf.id && wf === next.workflow) return next;
        const fixed = { ...wf, id, steps };
        // A workflow that was just opened or created stays "saved": the ids are written with the next save.
        return { ...next, workflow: fixed, saved: wf === next.workflow && next.saved === JSON.stringify(wf) ? JSON.stringify(fixed) : next.saved };
      }),
    [allocate, usedCaseIds],
  );

  useEffect(() => storeLibrary(libraryKey, library), [libraryKey, library]);
  useEffect(() => {
    setOpenWorkflow((current) => current);
  }, [library.items, setOpenWorkflow]);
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
        let next = typeof w === 'function' ? w(prev) : w;
        const id = next.serviceId ?? lib.current;
        if (!id) return lib;
        const cases = numberIn(lib, next.cases);
        if (cases !== next.cases) {
          const assigned = new Map(cases.map((c) => [c.id, c.testCaseId]));
          const baseline = next.baseline === next.cases ? cases : next.baseline?.map((b) => (b.testCaseId ? b : { ...b, testCaseId: assigned.get(b.id) }));
          next = { ...next, cases, baseline };
        }
        return { ...lib, current: id, sets: { ...lib.sets, [id]: { ...next, serviceId: id } } };
      }),
    [numberIn],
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
        testData: Object.fromEntries(Object.entries(lib.testData ?? {}).filter(([k]) => k !== `lib:${id}`)),
      })),
    [],
  );
  const setTestData = useCallback(
    (key: string, data: TestDataFile | undefined) =>
      setLibrary((lib) => {
        const testData = { ...(lib.testData ?? {}) };
        if (data) testData[key] = data;
        else delete testData[key];
        return { ...lib, testData };
      }),
    [],
  );
  const rememberWorkflow = useCallback(
    (w: Workflow, fileName?: string) =>
      setLibrary((lib) => {
        const entry: LibraryWorkflow = { id: w.id, name: w.name, fileName, workflow: w, savedAt: new Date().toISOString() };
        return { ...lib, workflows: [entry, ...(lib.workflows ?? []).filter((x) => x.id !== w.id)] };
      }),
    [],
  );
  const removeLibraryWorkflow = useCallback((id: string) => setLibrary((lib) => ({ ...lib, workflows: (lib.workflows ?? []).filter((x) => x.id !== id) })), []);
  const defaultEnvironmentId = environments.find((e) => e.isDefault)?.id;
  // A workflow opened from or saved to a file is listed in the session's saved workflows (as saved). Only a new open
  // or save adds it, so a workflow the user removed from the list stays removed even while it is open.
  const listedVersion = useRef('');
  useEffect(() => {
    if (!openWorkflow?.fileName || !openWorkflow.saved || workflowDirty(openWorkflow)) return;
    const version = `${openWorkflow.fileName}\n${openWorkflow.saved}`;
    if (version === listedVersion.current) return;
    listedVersion.current = version;
    const w = JSON.parse(openWorkflow.saved) as Workflow;
    if (!w.id) return;
    const known = libraryRef.current.workflows?.find((x) => x.id === w.id);
    if (known && known.fileName === openWorkflow.fileName && JSON.stringify(known.workflow) === openWorkflow.saved) return;
    rememberWorkflow(w, openWorkflow.fileName);
  }, [openWorkflow, rememberWorkflow]);
  const setDefaultEnvironment = useCallback(
    async (id: string) => {
      try {
        setEnvironments(await api.put<Environment[]>('/api/environments/default', { id }));
        const name = environments.find((e) => e.id === id)?.name;
        notify('success', id ? `“${name ?? id}” is now the default environment.` : 'No environment is the default any more.');
      } catch (e) {
        notify('error', (e as Error).message);
      }
    },
    [environments, notify],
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
    setTestData,
    rememberWorkflow,
    removeLibraryWorkflow,
    defaultEnvironmentId,
    setDefaultEnvironment,
    openWorkflow,
    setOpenWorkflow,
    numberCases,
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
