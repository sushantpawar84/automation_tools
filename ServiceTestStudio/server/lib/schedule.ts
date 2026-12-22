/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { Environment, Run, Schedule, ScheduleItem, ScheduleStart, TestDataFile, Workflow } from '../../shared/types.ts';
import { currentContext, currentUserId, runAs, type UserContext } from './context.ts';
import { cancelRun, waitForRun } from './runner.ts';
import { NotFoundError, ValidationError } from './store.ts';
import { startWorkflowRun } from './workflow.ts';

export const MAX_SCHEDULE_ITEMS = 50;
/** Furthest a start time may be in the future. */
const MAX_AHEAD_MS = 31 * 24 * 3600_000;
/** Finished schedules kept per user (in memory). */
const KEEP_FINISHED = 30;
/** Schedules waiting or running per user. */
const MAX_OPEN = 10;

/** A validated workflow of a new schedule. */
export interface ScheduleEntry {
  workflow: Workflow;
  testData?: TestDataFile;
  environment?: Environment;
  failurePolicy: 'stop' | 'continue';
  /** The open workflow with unsaved changes (the report says so). */
  unsaved?: boolean;
  start: ScheduleStart;
  at?: string;
}

interface Held {
  schedule: Schedule;
  ownerId: string;
  controller: AbortController;
  /** Called when the schedule is cancelled while a workflow runs. */
  stopCurrent?: () => void;
  /** The run in progress (live object), for progress and run-time questions. */
  current?: Run;
}

const held = new Map<string, Held>();

/** The schedule with the live state of the running workflow. */
function view(h: Held): Schedule {
  const run = h.current;
  if (!run) return h.schedule;
  return {
    ...h.schedule,
    items: h.schedule.items.map((it) => (it.state === 'running' && it.runId === run.id
      ? { ...it, progress: { done: run.results.filter((r) => r.outcome !== 'notRun' || r.reason).length, total: run.results.length }, ...(run.pendingInput ? { pendingInput: run.pendingInput } : {}) }
      : it)),
  };
}

/** Checks the start of item `i`: the first starts now or at a time; later ones after the previous or at a time. */
export function parseScheduleStart(start: unknown, at: unknown, i: number): { start: ScheduleStart; at?: string } {
  if (start !== 'at') return { start: 'afterPrevious' };
  const t = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) throw new ValidationError('choose the date and time it should start.');
  const now = Date.now();
  if (t < now - 60_000) throw new ValidationError(`its start time ${new Date(t).toLocaleString()} is in the past. Choose a later time${i === 0 ? ' or “Now”' : ' or “Right after the previous”'}.`);
  if (t > now + MAX_AHEAD_MS) throw new ValidationError('its start time is more than 31 days ahead.');
  return { start: 'at', at: new Date(t).toISOString() };
}

const mine = () => {
  const user = currentUserId();
  return [...held.values()].filter((h) => h.ownerId === user);
};

export function listSchedules(): Schedule[] {
  return mine()
    .map(view)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getSchedule(id: string): Schedule {
  const h = held.get(id);
  if (!h || h.ownerId !== currentUserId()) throw new NotFoundError('Schedule not found. Schedules are kept until the studio restarts.');
  return view(h);
}

export function cancelSchedule(id: string): Schedule {
  const h = held.get(id);
  if (!h || h.ownerId !== currentUserId()) throw new NotFoundError('Schedule not found.');
  if (h.schedule.status === 'scheduled' || h.schedule.status === 'running') {
    h.controller.abort();
    h.stopCurrent?.();
  }
  return h.schedule;
}

/** Waits until `at` (or returns false when the schedule is cancelled first). */
function sleepUntil(at: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const step = () => {
      const left = at - Date.now();
      if (left <= 0) return finish(true);
      // Long waits are split so timers never overflow and clock changes are noticed.
      timer = setTimeout(step, Math.min(left, 60_000));
    };
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onAbort = () => finish(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    signal.addEventListener('abort', onAbort);
    step();
  });
}

function prune(ownerId: string): void {
  const finished = [...held.values()].filter((h) => h.ownerId === ownerId && (h.schedule.status === 'completed' || h.schedule.status === 'cancelled'));
  finished.sort((a, b) => b.schedule.createdAt.localeCompare(a.schedule.createdAt));
  for (const h of finished.slice(KEEP_FINISHED)) held.delete(h.schedule.id);
}

/** Starts a schedule: its workflows run one after another, each waiting for its start time when one is set. */
export function createSchedule(req: { name: string; stopOnFailure: boolean; runtimeVariables: Record<string, string>; items: ScheduleEntry[] }): Schedule {
  const ctx = currentContext();
  if (!ctx) throw new Error('No user is associated with this operation.');
  const ownerId = ctx.userId;
  if (mine().filter((h) => h.schedule.status === 'scheduled' || h.schedule.status === 'running').length >= MAX_OPEN) {
    throw new ValidationError(`You already have ${MAX_OPEN} schedules waiting or running. Cancel one or wait until one has finished.`);
  }
  const schedule: Schedule = {
    id: `sch-${randomUUID().slice(0, 8)}`,
    name: req.name,
    status: 'scheduled',
    createdAt: new Date().toISOString(),
    stopOnFailure: req.stopOnFailure,
    runtimeVariables: Object.keys(req.runtimeVariables),
    items: req.items.map((e): ScheduleItem => ({
      workflowId: e.workflow.id,
      workflowName: e.workflow.name,
      environmentName: e.environment?.name ?? 'Service default endpoints',
      failurePolicy: e.failurePolicy,
      start: e.start,
      ...(e.at ? { at: e.at } : {}),
      state: 'waiting',
    })),
  };
  const h: Held = { schedule, ownerId, controller: new AbortController() };
  held.set(schedule.id, h);
  prune(ownerId);
  void execute(h, req.items, req.runtimeVariables, ctx).catch((err) => {
    console.error(`Schedule ${schedule.id} failed:`, err);
    schedule.status = 'completed';
  });
  return schedule;
}

async function execute(h: Held, entries: ScheduleEntry[], runtimeVariables: Record<string, string>, ctx: UserContext): Promise<void> {
  const { schedule, controller } = h;
  const signal = controller.signal;
  let stopReason: string | undefined;
  for (const [i, entry] of entries.entries()) {
    const item = schedule.items[i];
    if (signal.aborted) {
      item.state = 'cancelled';
      item.reason = 'The schedule was cancelled.';
      continue;
    }
    if (stopReason) {
      item.state = 'skipped';
      item.reason = stopReason;
      continue;
    }
    if (entry.at && !(await sleepUntil(Date.parse(entry.at), signal))) {
      item.state = 'cancelled';
      item.reason = 'The schedule was cancelled before this workflow started.';
      continue;
    }
    schedule.status = 'running';
    item.state = 'running';
    item.startedAt = new Date().toISOString();
    try {
      const finished = await runAs(ctx, async () => {
        // Workflows started at a set time run unattended: nobody is there to enter data.
        const run = await startWorkflowRun({ ...entry, runtimeVariables, unsaved: entry.unsaved === true, unattended: entry.start === 'at' });
        item.runId = run.id;
        h.current = run;
        h.stopCurrent = () => runAs(ctx, () => cancelRun(run.id));
        if (signal.aborted) h.stopCurrent();
        return (await waitForRun(run.id)) ?? run;
      });
      h.stopCurrent = undefined;
      h.current = undefined;
      item.summary = finished.summary;
      item.finishedAt = new Date().toISOString();
      item.state = finished.status === 'cancelled' ? 'cancelled' : 'done';
      const bad = finished.summary.failed + finished.summary.error;
      if (item.state === 'cancelled') item.reason = 'Cancelled with the schedule.';
      else if (bad > 0) item.reason = `${bad} test case(s) failed or had errors.`;
      if (schedule.stopOnFailure && bad > 0) stopReason = `Not run: “${item.workflowName}” had ${bad} failed test case(s) and the schedule stops when a workflow fails.`;
    } catch (err) {
      h.stopCurrent = undefined;
      h.current = undefined;
      item.state = 'error';
      item.finishedAt = new Date().toISOString();
      item.reason = (err as Error).message;
      if (schedule.stopOnFailure) stopReason = `Not run: “${item.workflowName}” could not start and the schedule stops when a workflow fails.`;
    }
  }
  schedule.status = signal.aborted ? 'cancelled' : 'completed';
  schedule.finishedAt = new Date().toISOString();
  prune(h.ownerId);
}
