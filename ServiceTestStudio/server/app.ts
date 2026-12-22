/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Environment, Run, SessionInfo, TestCase, TestDataFile, UserInfo } from '../shared/types.ts';
import { readTestData, testCasesTarget, testDataFields, testDataValues } from '../shared/testData.ts';
import { config } from './config.ts';
import { PolicyError } from './lib/http.ts';
import {
  AuthError,
  changePassword,
  createUser,
  deleteProjectOf,
  deleteUser,
  getUser,
  listAllProjects,
  listUsers,
  login,
  logout,
  renameProject,
  requireAdmin,
  savePatterns,
  SESSION_COOKIE,
  sessionUser,
  updateUser,
  userContext,
  validatePatterns,
} from './lib/auth.ts';
import { cancelScan, codebaseInfo, delinkCodebase, requireCodebase, scanStatus, startCodebaseScan } from './lib/codebase.ts';
import { classPatterns, runAs, sourceRoots, workspaceRoot } from './lib/context.ts';
import { javaProject } from './lib/deepGenerator.ts';
import { generate, generateFromFile, searchClasses, sourceIndex } from './lib/generator.ts';
import { displayPath } from './lib/paths.ts';
import { buildSample } from './lib/sampleData.ts';
import { renderHtmlReport } from './lib/report.ts';
import { serviceFromRestUrl } from './lib/rest.ts';
import { cancelRun, envVariableAllowed, findCycles, getActiveRun, provideInput, startRun } from './lib/runner.ts';
import { parseSoapUiProject, previewOf } from './lib/soapui.ts';
import { ConflictError, environments, ForbiddenError, NotFoundError, projects, runs, ValidationError } from './lib/store.ts';
import { normalizeCases, validateTestCaseFile } from './lib/testCaseFile.ts';
import { checkTestData, planWorkflow, startWorkflowRun, validateWorkflow } from './lib/workflow.ts';
import { cancelSchedule, createSchedule, getSchedule, listSchedules, MAX_SCHEDULE_ITEMS, parseScheduleStart, type ScheduleEntry } from './lib/schedule.ts';
import { loadWsdl, previewWsdl, serviceFromWsdl } from './lib/wsdl.ts';
import { XmlSafetyError } from './lib/xml.ts';

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

let buildCache: { mtime: number; build?: string } | undefined;
/** File name of the UI's main script (it changes with every UI build), so open browser tabs can tell they are out of date. */
function uiBuild(): string | undefined {
  try {
    const file = path.join(config.distDir, 'index.html');
    const mtime = statSync(file).mtimeMs;
    if (buildCache?.mtime !== mtime) buildCache = { mtime, build: readFileSync(file, 'utf8').match(/assets\/(index-[\w-]+\.js)/)?.[1] };
    return buildCache.build;
  } catch {
    return undefined;
  }
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function setSessionCookie(req: Request, res: Response, token: string | undefined): void {
  const secure = config.secureCookies || req.secure ? '; Secure' : '';
  const value = token ? `${encodeURIComponent(token)}; Max-Age=${config.sessionHours * 3600}` : '; Max-Age=0';
  res.append('Set-Cookie', `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict${secure}`);
}

/** Logged-in user (`user`) and the user whose data the request works on (`owner`; differs while an admin acts for someone). */
interface AuthLocals {
  user: UserInfo;
  owner: UserInfo;
  token: string;
}
const auth = (res: Response) => res.locals as AuthLocals;

/** Warms the source indexes of a codebase in the background so the first generation request is fast. */
function warmIndexes(userId: string): void {
  const ctx = userContext(userId);
  runAs(ctx, () => {
    if (!codebaseInfo().configured) return;
    const roots = sourceRoots();
    void sourceIndex(roots, classPatterns()).catch(() => undefined);
    void javaProject(undefined, roots).init().catch(() => undefined);
  });
}

/** Signal that aborts when the client disconnects before the response is sent (e.g. the user pressed Stop). */
function clientGone(res: Response): AbortSignal {
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) ac.abort();
  });
  return ac.signal;
}

function requireString(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new ValidationError(`${name} is required.`);
  return v;
}

async function environmentFor(envId: unknown): Promise<Environment | undefined> {
  if (envId === undefined || envId === null || envId === '') return undefined;
  const environment = (await environments.list()).find((e) => e.id === envId);
  if (!environment) throw new ValidationError('The selected environment no longer exists.');
  return environment;
}

/** Service URL chosen on the Run page (optional); must be an absolute http(s) URL. */
function parseServiceUrl(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const text = typeof value === 'string' ? value.trim() : '';
  let ok = false;
  try {
    ok = text.length <= 2000 && ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    ok = false;
  }
  if (!ok) throw new ValidationError(`The service URL "${String(value).slice(0, 200)}" is not valid. Enter a full http:// or https:// address, for example https://qa.example.com/services.`);
  return text;
}

function parseRuntimeVariables(rv: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (rv === undefined) return out;
  if (!rv || typeof rv !== 'object' || Array.isArray(rv)) throw new ValidationError('Run-time variables must be an object of name/value pairs.');
  const entries = Object.entries(rv as Record<string, unknown>);
  if (entries.length > 200) throw new ValidationError('Too many run-time variables.');
  for (const [k, v] of entries) {
    if (!/^[A-Za-z_][\w.-]{0,99}$/.test(k)) throw new ValidationError(`Invalid variable name "${k}".`);
    if (typeof v !== 'string' || v.length > 100_000) throw new ValidationError(`Variable "${k}" must be text.`);
    out[k] = v;
  }
  return out;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          // Over plain HTTP from another machine this would rewrite script/style URLs to https and break the page.
          upgradeInsecureRequests: config.secureCookies ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // CSRF protection: state-changing API calls must be same-origin JSON requests carrying a custom header.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.get('origin');
    const host = req.get('host');
    let sameOrigin = true;
    if (origin !== undefined) {
      try {
        sameOrigin = origin !== 'null' && !!host && new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
    }
    if (req.get('x-sts-request') !== '1' || !sameOrigin) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    next();
  });
  app.use('/api', express.json({ limit: config.maxImportBytes + 1024 * 1024, strict: true, type: 'application/json' }));
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const api = express.Router();

  // ---- Public: health check and sign-in
  api.get('/health', (_req, res) => res.json({ ok: true, version: config.version, build: uiBuild() }));
  api.post('/auth/login', h(async (req, res) => {
    const { token, user } = await login(req.body?.username, req.body?.password, req.ip ?? req.socket.remoteAddress ?? 'unknown');
    setSessionCookie(req, res, token);
    warmIndexes(user.id);
    res.json({ user } satisfies SessionInfo);
  }));
  api.post('/auth/logout', h(async (req, res) => {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) logout(token);
    setSessionCookie(req, res, undefined);
    res.status(204).end();
  }));

  // ---- Everything below requires a signed-in user
  api.use((req, res, next) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = token ? sessionUser(token) : undefined;
    if (!token || !user) {
      res.status(401).json({ error: 'Please sign in.', details: { reason: 'unauthenticated' } });
      return;
    }
    let owner = user;
    // Plain download links cannot send headers, so GET requests may name the user in the query string instead.
    const actAs = req.get('x-sts-act-as') ?? (req.method === 'GET' && typeof req.query.actAs === 'string' ? req.query.actAs : undefined);
    if (actAs && actAs !== user.id) {
      if (user.role !== 'admin') {
        res.status(403).json({ error: 'Only administrators can work on behalf of other users.' });
        return;
      }
      const target = getUser(actAs);
      if (!target) {
        res.status(404).json({ error: 'The user you are acting for no longer exists.', details: { reason: 'actAsMissing' } });
        return;
      }
      owner = target;
    }
    // A one-time or reset password must be replaced before anything else can be done.
    if (user.mustChangePassword && !/^\/auth\/(me|password)$/.test(req.path)) {
      res.status(403).json({ error: 'Change your password to continue.', details: { reason: 'passwordChange' } });
      return;
    }
    Object.assign(res.locals, { user, owner, token } satisfies AuthLocals);
    runAs({ ...userContext(owner.id), requesterIsAdmin: user.role === 'admin' }, next);
  });

  api.get('/auth/me', h(async (_req, res) => {
    const { user, owner } = auth(res);
    res.json({ user, actingAs: owner.id !== user.id ? owner : undefined } satisfies SessionInfo);
  }));
  api.post('/auth/password', h(async (req, res) => {
    const { user } = auth(res);
    // Every session of the user ends; this browser continues with a new session token.
    const changed = await changePassword(user.id, req.body?.currentPassword, req.body?.newPassword);
    setSessionCookie(req, res, changed.token);
    res.json({ user: changed.user } satisfies SessionInfo);
  }));

  // ---- Administration (administrators only)
  const admin = express.Router();
  admin.use((_req, res, next) => {
    requireAdmin(auth(res).user);
    next();
  });
  admin.get('/users', h(async (_req, res) => res.json(listUsers())));
  admin.post('/users', h(async (req, res) => res.status(201).json(await createUser(req.body ?? {}))));
  admin.put('/users/:id', h(async (req, res) => res.json(await updateUser(auth(res).user.id, String(req.params.id), req.body ?? {}))));
  admin.delete('/users/:id', h(async (req, res) => {
    deleteUser(auth(res).user.id, String(req.params.id));
    res.status(204).end();
  }));
  admin.get('/projects', h(async (_req, res) => res.json(listAllProjects())));
  admin.put('/projects/:ownerId/:id', h(async (req, res) => {
    renameProject(String(req.params.ownerId), String(req.params.id), req.body?.name);
    res.status(204).end();
  }));
  admin.delete('/projects/:ownerId/:id', h(async (req, res) => {
    deleteProjectOf(String(req.params.ownerId), String(req.params.id));
    res.status(204).end();
  }));
  api.use('/admin', admin);

  api.get('/info', h(async (_req, res) =>
    res.json({ allowedHosts: config.allowedHosts, sourceRoots: sourceRoots().map(displayPath), workspaceRoot: workspaceRoot(), codebase: codebaseInfo(), classPatterns: classPatterns(), version: config.version }),
  ));

  // ---- Codebase directory (checked in the background; poll for progress) and class naming
  api.post('/settings/codebase/scan', h(async (req, res) => {
    const patterns = req.body?.classPatterns === undefined ? undefined : validatePatterns(req.body.classPatterns);
    const ownerId = auth(res).owner.id;
    const job = await startCodebaseScan(requireString(req.body?.directory, 'Codebase directory'), patterns, () => warmIndexes(ownerId));
    res.status(202).json(job);
  }));
  api.get('/settings/codebase/scan/:id', h(async (req, res) => res.json(scanStatus(String(req.params.id)))));
  api.post('/settings/codebase/scan/:id/cancel', h(async (req, res) => res.json({ cancelled: cancelScan(String(req.params.id)) })));
  api.delete('/settings/codebase', h(async (_req, res) => res.json(await delinkCodebase())));
  api.put('/settings/class-patterns', h(async (req, res) => {
    const patterns = validatePatterns(req.body);
    const ownerId = auth(res).owner.id;
    savePatterns(ownerId, patterns);
    warmIndexes(ownerId);
    res.json(patterns);
  }));

  // ---- Projects
  api.get('/projects', h(async (_req, res) => res.json((await projects.list()).map((p) => p.project).sort((a, b) => a.name.localeCompare(b.name)))));
  api.get('/projects/:id', h(async (req, res) => res.json(await projects.get(String(req.params.id)))));
  api.delete('/projects/:id', h(async (req, res) => {
    await projects.remove(String(req.params.id));
    res.status(204).end();
  }));
  api.post('/projects/preview', h(async (req, res) => {
    const content = requireString(req.body?.content, 'content');
    const parsed = parseSoapUiProject(content, String(req.body?.fileName ?? 'project.xml'), config.maxImportBytes);
    const dup = await projects.findByHash(parsed.contentHash);
    res.json(previewOf(parsed, dup?.name));
  }));
  api.post('/projects', h(async (req, res) => {
    const content = requireString(req.body?.content, 'content');
    const parsed = parseSoapUiProject(content, String(req.body?.fileName ?? 'project.xml'), config.maxImportBytes);
    const dup = await projects.findByHash(parsed.contentHash);
    if (dup && req.body?.allowDuplicate !== true) throw new ConflictError(`This project was already imported as "${dup.name}".`, { reason: 'duplicate' });
    if (dup) parsed.project.name = `${parsed.project.name} (copy)`;
    await projects.save(parsed.project, parsed.contentHash);
    res.status(201).json(parsed.project);
  }));
  api.get('/projects/:id/soapui-cases', h(async (req, res) => {
    const project = await projects.get(String(req.params.id));
    const serviceId = String(req.query.serviceId ?? '');
    const cases: TestCase[] = [];
    const unsupported: string[] = [];
    for (const tc of project.importedTestCases) {
      let previous: string | undefined;
      for (const step of tc.steps) {
        const label = `${tc.suite} / ${tc.name} / ${step.name}`;
        if (!step.supported || !step.operationId) {
          unsupported.push(`${label}: ${step.reason ?? 'unsupported'}`);
          continue;
        }
        const svc = project.services.find((s) => s.operations.some((o) => o.id === step.operationId));
        if (!svc || svc.id !== serviceId) continue;
        const op = svc.operations.find((o) => o.id === step.operationId)!;
        const id = `${tc.name}-${step.name}`.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) + '-' + Math.random().toString(36).slice(2, 6);
        cases.push({
          id,
          name: label,
          description: 'Imported from a SoapUI test step. SoapUI assertions are not imported; add assertions and mark ready.',
          serviceId,
          operationId: op.id,
          enabled: !tc.disabled,
          status: 'draft',
          method: op.method,
          path: op.path,
          headers: {},
          body: step.body ?? '',
          assertions: [],
          extract: [],
          dependsOn: previous ? [previous] : [],
          tags: ['soapui-import'],
        });
        previous = id;
      }
    }
    res.json({ cases, unsupported });
  }));

  // ---- WSDL
  api.post('/wsdl/preview', h(async (req, res) => res.json(previewWsdl(await loadWsdl(requireString(req.body?.url, 'WSDL URL'))))));
  api.post('/wsdl/import', h(async (req, res) => {
    const model = await loadWsdl(requireString(req.body?.url, 'WSDL URL'));
    const { project } = serviceFromWsdl(model, requireString(req.body?.serviceName, 'serviceName'), requireString(req.body?.portName, 'portName'), String(req.body?.projectName ?? ''));
    await projects.save(project);
    res.status(201).json(project);
  }));

  // ---- REST service from a URL
  api.post('/rest/import', h(async (req, res) => {
    const b = req.body ?? {};
    const project = serviceFromRestUrl({
      url: requireString(b.url, 'REST URL'),
      methods: Array.isArray(b.methods) ? (b.methods as unknown[]).map(String) : [],
      serviceName: typeof b.serviceName === 'string' ? b.serviceName : undefined,
      projectName: typeof b.projectName === 'string' ? b.projectName : undefined,
      body: typeof b.body === 'string' ? b.body : undefined,
    });
    await projects.save(project);
    res.status(201).json(project);
  }));

  // ---- Test-case files (saved and opened on the user's computer; the studio only validates them)
  api.post('/testcases/validate', h(async (req, res) => {
    const serviceId = requireString(req.body?.serviceId, 'serviceId');
    let data: unknown;
    try {
      data = JSON.parse(requireString(req.body?.content, 'content'));
    } catch {
      throw new ValidationError('The file is not valid JSON.');
    }
    const file = validateTestCaseFile(data);
    const { service } = await projects.findService(serviceId);
    const opIds = new Set(service.operations.map((o) => o.id));
    const opNames = new Map(service.operations.map((o) => [o.name, o.id]));
    const issues: string[] = [];
    if (file.serviceId !== serviceId) issues.push(`The file was created for service "${file.serviceName ?? file.serviceId}"; operations are matched by name.`);
    const cases = file.cases.map((c) => {
      let operationId = c.operationId;
      if (!opIds.has(operationId)) {
        const byName = opNames.get(operationId.split('/').slice(1).join('/')) ?? opNames.get(operationId);
        if (byName) operationId = byName;
        else issues.push(`"${c.name}": operation "${c.operationId}" does not exist in this service; the case is imported as a draft and must be remapped.`);
      }
      return { ...c, serviceId, operationId, status: opIds.has(operationId) ? c.status : 'draft' } as TestCase;
    });
    const cycles = findCycles(cases);
    if (cycles.size) issues.push(`Dependency cycle between: ${[...cycles].join(', ')}.`);
    res.json({ cases, issues });
  }));

  // ---- Generation
  api.post('/generate', h(async (req, res) => {
    requireCodebase();
    const { service } = await projects.findService(requireString(req.body?.serviceId, 'serviceId'));
    const ids = Array.isArray(req.body?.operationIds) ? (req.body.operationIds as unknown[]).map(String) : [];
    if (ids.length === 0) throw new ValidationError('Select at least one operation.');
    res.json(await generate(service, ids, req.body?.options, clientGone(res)));
  }));
  api.post('/sample-data', h(async (req, res) => {
    const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 2_000_000) : '';
    const sample = buildSample(body, [], { path: typeof req.body?.path === 'string' ? req.body.path : undefined, headers: {} });
    res.json({ body: sample.body, path: sample.path, variables: sample.variables, notes: sample.notes });
  }));
  api.post('/generate/search', h(async (req, res) => {
    requireCodebase();
    const b = req.body ?? {};
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
    const snippets = Array.isArray(b.snippets) ? (b.snippets as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 10).map((s) => s.slice(0, 500)) : [];
    res.json(await searchClasses({ folder: str(b.folder, 400), nameFragment: str(b.nameFragment, 200), className: str(b.className, 200), snippets }, clientGone(res)));
  }));
  api.post('/generate/from-file', h(async (req, res) => {
    requireCodebase();
    const { service } = await projects.findService(requireString(req.body?.serviceId, 'serviceId'));
    const snippets = Array.isArray(req.body?.snippets) ? (req.body.snippets as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 10) : [];
    res.json(await generateFromFile(service, requireString(req.body?.operationId, 'operationId'), requireString(req.body?.file, 'file'), snippets, req.body?.options, clientGone(res)));
  }));

  // ---- Environments
  api.get('/environments', h(async (_req, res) => res.json(await environments.list())));
  api.put('/environments/default', h(async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const list = await environments.list();
    if (id && !list.some((e) => e.id === id)) throw new ValidationError('That environment does not exist any more. Reload the page and choose another one.');
    const next = list.map(({ isDefault: _d, ...e }) => (e.id === id ? { ...e, isDefault: true } : e));
    await environments.saveAll(next);
    res.json(next);
  }));
  api.put('/environments', h(async (req, res) => {
    const list = req.body as Environment[];
    if (!Array.isArray(list)) throw new ValidationError('A list of environments is required.');
    const names = new Set<string>();
    let hasDefault = false;
    for (const e of list) {
      if (!e || typeof e.id !== 'string' || typeof e.name !== 'string' || !e.name.trim()) throw new ValidationError('Every environment needs a name.');
      if (names.has(e.name.trim().toLowerCase())) throw new ValidationError(`Duplicate environment name "${e.name}".`);
      names.add(e.name.trim().toLowerCase());
      e.endpoints ??= {};
      e.variables ??= {};
      // At most one default environment.
      if (e.isDefault === true && !hasDefault) hasDefault = true;
      else delete e.isDefault;
      for (const [k, v] of Object.entries(e.variables)) {
        if (!/^[A-Za-z_][\w.-]*$/.test(k)) throw new ValidationError(`Invalid variable name "${k}".`);
        if (typeof v !== 'string') throw new ValidationError(`Variable "${k}" must be text.`);
        if (v.startsWith('env:') && !envVariableAllowed(v.slice(4))) {
          throw new ValidationError(`Variable "${k}" in “${e.name}”: the server variable ${v.slice(4)} may not be read. An administrator can allow it with STS_ENV_VARIABLES${config.envVariables.length ? ` (allowed now: ${config.envVariables.join(', ')})` : ' (none is allowed now)'}.`);
        }
      }
    }
    await environments.saveAll(list);
    res.json(list);
  }));

  // ---- Workflows (saved and opened on the user's computer; every request carries the workflow itself)
  api.post('/workflows/validate', h(async (req, res) => res.json(validateWorkflow(req.body?.workflow))));
  api.post('/workflows/plan', h(async (req, res) => {
    const workflow = validateWorkflow(req.body?.workflow);
    const testData = req.body?.testData ? checkTestData(workflow, req.body.testData, typeof req.body.testData.fileName === 'string' ? req.body.testData.fileName : undefined) : workflow.testData;
    const { services: _services, ...plan } = await planWorkflow(workflow, testData);
    res.json(plan);
  }));
  api.post('/workflows/run', h(async (req, res) => {
    const workflow = validateWorkflow(req.body?.workflow);
    const testData = req.body?.testData ? checkTestData(workflow, req.body.testData, typeof req.body.testData.fileName === 'string' ? req.body.testData.fileName : undefined) : workflow.testData;
    const run = await startWorkflowRun({
      workflow,
      testData,
      environment: await environmentFor(req.body?.environmentId),
      runtimeVariables: parseRuntimeVariables(req.body?.runtimeVariables),
      failurePolicy: req.body?.failurePolicy === 'stop' ? 'stop' : 'continue',
      unsaved: req.body?.unsaved === true,
    });
    res.status(202).json({ id: run.id });
  }));

  // ---- Schedules: several workflows run one after another by the server, optionally from a given time
  api.get('/schedules', h(async (_req, res) => res.json(listSchedules())));
  api.get('/schedules/:id', h(async (req, res) => res.json(getSchedule(String(req.params.id)))));
  api.post('/schedules/:id/cancel', h(async (req, res) => res.json(cancelSchedule(String(req.params.id)))));
  api.post('/schedules', h(async (req, res) => {
    const body = req.body as { name?: unknown; stopOnFailure?: unknown; runtimeVariables?: unknown; items?: unknown } | undefined;
    if (!Array.isArray(body?.items) || body.items.length === 0) throw new ValidationError('Add at least one workflow to run.');
    if (body.items.length > MAX_SCHEDULE_ITEMS) throw new ValidationError(`A schedule can run at most ${MAX_SCHEDULE_ITEMS} workflows.`);
    const envs = await environments.list();
    const problems: string[] = [];
    const items: ScheduleEntry[] = [];
    for (const [i, raw] of (body.items as Array<Record<string, unknown>>).entries()) {
      const where = `Workflow ${i + 1}`;
      try {
        if (!raw || typeof raw !== 'object') throw new ValidationError('is missing.');
        const workflow = validateWorkflow(raw.workflow);
        const td = raw.testData as { fileName?: unknown } | undefined;
        const testData = td ? checkTestData(workflow, td, typeof td.fileName === 'string' ? td.fileName : undefined) : workflow.testData;
        const plan = await planWorkflow(workflow, testData);
        if (plan.errors.length) throw new ValidationError(plan.errors.join(' '));
        const envId = typeof raw.environmentId === 'string' ? raw.environmentId : '';
        const environment = envId ? envs.find((e) => e.id === envId) : undefined;
        if (envId && !environment) throw new ValidationError('its environment no longer exists.');
        const start = parseScheduleStart(raw.start, raw.at, i);
        items.push({ workflow, testData, environment, failurePolicy: raw.failurePolicy === 'continue' ? 'continue' : 'stop', unsaved: raw.unsaved === true, ...start });
      } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        const name = (raw?.workflow as { name?: unknown } | undefined)?.name;
        problems.push(`${where}${typeof name === 'string' ? ` (“${name.slice(0, 80)}”)` : ''}: ${e.message}`);
      }
    }
    if (problems.length) throw new ValidationError(`The schedule cannot be created: ${problems.join(' ')}`);
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : `Schedule of ${items.length} workflow(s)`;
    res.status(201).json(createSchedule({ name, stopOnFailure: body.stopOnFailure === true, runtimeVariables: parseRuntimeVariables(body.runtimeVariables), items }));
  }));

  // ---- Runs
  api.get('/runs', h(async (_req, res) => res.json(await runs.list())));
  api.post('/runs', h(async (req, res) => {
    const cases = req.body?.cases as TestCase[];
    if (!Array.isArray(cases) || cases.length === 0) throw new ValidationError('Select at least one test case to run.');
    const services = await Promise.all([...new Set(cases.map((c) => c.serviceId))].map(async (id) => (await projects.findService(id)).service));
    const environment = await environmentFor(req.body?.environmentId);
    const testCaseFile = String(req.body?.testCaseFile ?? '(unsaved)');
    let testData: TestDataFile | undefined;
    if (req.body?.testData) {
      const checked = readTestData(req.body.testData, testCasesTarget(testCaseFile, normalizeCases(cases)), typeof req.body.testData.fileName === 'string' ? req.body.testData.fileName : undefined);
      if (!checked.data) throw new ValidationError(`The test data does not match these test cases: ${checked.errors.join(' ')}`);
      testData = checked.data;
    }
    const runtimeVariables = { ...(testData?.variables ?? {}), ...parseRuntimeVariables(req.body?.runtimeVariables) };
    const endpoint = parseServiceUrl(req.body?.endpoint);
    const run = startRun({
      cases,
      services,
      environment,
      runtimeVariables,
      endpointOverrides: endpoint ? Object.fromEntries(services.map((s) => [s.id, endpoint])) : undefined,
      options: testData ? cases.map((c) => ({ data: 'asIs', skip: false, fields: testDataFields(testData, c.id), variables: testDataValues(testData, c.id) })) : undefined,
      failurePolicy: req.body?.failurePolicy === 'stop' ? 'stop' : 'continue',
      testCaseFile,
      unsavedSnapshot: req.body?.unsavedSnapshot === true,
      testDataName: testData ? (testData.fileName ?? 'test data') : undefined,
    });
    res.status(202).json({ id: run.id });
  }));
  api.get('/runs/:id', h(async (req, res) => res.json(getActiveRun(String(req.params.id)) ?? (await runs.get(String(req.params.id))))));
  api.post('/runs/:id/cancel', h(async (req, res) => res.json({ cancelled: cancelRun(String(req.params.id)) })));
  api.post('/runs/:id/input', h(async (req, res) => {
    let values: Record<string, string> | null = null;
    if (req.body?.skip !== true) {
      const v = req.body?.values;
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ValidationError('Enter the field values, or skip the case.');
      values = Object.create(null) as Record<string, string>;
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (/(^|[.[\]])(__proto__|constructor|prototype)([.[\]]|$)/.test(k)) throw new ValidationError(`“${k.slice(0, 80)}” is not a field of this request.`);
        if (typeof x !== 'string' || x.length > 1_000_000) throw new ValidationError(`The value of “${k}” must be text.`);
        values[k] = x;
      }
    }
    if (!provideInput(String(req.params.id), values)) throw new ConflictError('The run is not waiting for data.');
    res.json({ accepted: true });
  }));
  api.get('/runs/:id/export', h(async (req, res) => {
    const run: Run = getActiveRun(String(req.params.id)) ?? (await runs.get(String(req.params.id)));
    const format = req.query.format === 'html' ? 'html' : 'json';
    res.attachment(`test-run-${run.id}.${format}`);
    if (format === 'html') res.type('html').send(renderHtmlReport(run));
    else res.type('json').send(JSON.stringify(run, null, 2));
  }));

  app.use('/api', api);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (existsSync(config.distDir)) {
    app.use(express.static(config.distDir, { index: 'index.html' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(config.distDir, 'index.html')));
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    // The client disconnected (e.g. pressed Stop); there is nobody to answer.
    if (err.name === 'AbortError' || res.headersSent || res.destroyed) return;
    let status = 500;
    let details: unknown;
    if (err instanceof ValidationError || err instanceof XmlSafetyError || (err as { type?: string }).type === 'entity.parse.failed') status = 400;
    else if (err instanceof PolicyError || err instanceof ForbiddenError) status = 403;
    else if (err instanceof AuthError) status = 401;
    else if (err instanceof NotFoundError) status = 404;
    else if (err instanceof ConflictError) {
      status = 409;
      details = err.details;
    } else if ((err as { type?: string }).type === 'entity.too.large') status = 413;
    else if (/not a SoapUI project|not a WSDL|not supported|Retrieving|was not found|does not use/i.test(err.message)) status = 400;
    if (status === 500) console.error(err);
    // Client errors are shown to the user; they are capped so they cannot carry large parts of a fetched document.
    const message = err.message.length > 1500 ? `${err.message.slice(0, 1500)}…` : err.message;
    res.status(status).json({ error: status === 500 ? 'Unexpected server error. See the server log for details.' : message, details });
  });
  return app;
}
