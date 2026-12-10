/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ClassPatterns, CodebaseInfo, CodebaseScanStatus } from '../../shared/types.ts';
import { config } from '../config.ts';
import { saveCodebaseDir, savePatterns } from './auth.ts';
import { currentContext, currentUserId } from './context.ts';
import { invalidateSourceIndex } from './generator.ts';
import { dropProjectsUnder } from './java/project.ts';
import { assertAllowedFolder } from './paths.ts';
import { NotFoundError, ValidationError } from './store.ts';

const SKIP_DIRS = new Set(['node_modules', '.svn', '.git', 'build', 'dist', 'target', 'classes', 'bin', 'out']);
const MAX_COUNT = 100_000;

/** Codebase of the current user: their linked directory, else the administrator preset STS_SOURCE_ROOTS. */
export function codebaseInfo(dir = currentContext()?.codebaseDir): CodebaseInfo {
  if (dir) return { configured: true, directory: dir, source: 'settings' };
  if (config.envSourceRoots.length) return { configured: true, directory: config.envSourceRoots.join('; '), source: 'environment' };
  return { configured: false, source: 'none' };
}

export function requireCodebase(): void {
  if (!codebaseInfo().configured) throw new ValidationError('No codebase directory is linked. Set it on the Environments page first.');
}

interface ScanJob {
  id: string;
  ownerId: string;
  directory: string;
  startedAt: number;
  finishedAt?: number;
  /** Completed share of the folder tree (0..1); each folder's share is split evenly among its sub-folders. */
  fraction: number;
  folders: number;
  javaFiles: number;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  error?: string;
  result?: CodebaseInfo & { javaFiles: number };
  cancelled: boolean;
}

const jobs = new Map<string, ScanJob>();
const JOB_TTL_MS = 10 * 60_000;

async function scanTree(dir: string, share: number, depth: number, job: ScanJob): Promise<void> {
  if (job.cancelled) return;
  let entries: import('node:fs').Dirent[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // Unreadable folders count as done.
  }
  const subdirs: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) subdirs.push(path.join(dir, e.name));
    } else if (e.isFile() && e.name.endsWith('.java')) job.javaFiles++;
  }
  job.folders++;
  if (subdirs.length === 0 || depth >= 30) {
    job.fraction += share;
    return;
  }
  const childShare = share / subdirs.length;
  for (const s of subdirs) {
    if (job.cancelled) return;
    if (job.javaFiles >= MAX_COUNT) {
      job.fraction += childShare;
      continue;
    }
    await scanTree(s, childShare, depth + 1, job);
  }
}

async function runScan(job: ScanJob): Promise<void> {
  try {
    await scanTree(job.directory, 1, 0, job);
    if (job.cancelled) {
      job.state = 'cancelled';
      return;
    }
    job.fraction = 1;
    if (job.javaFiles === 0) throw new ValidationError(`No Java source files (.java) were found under "${job.directory}". Choose the folder that contains the service source code.`);
    saveCodebaseDir(job.ownerId, job.directory);
    // Re-linking a folder refreshes its indexes, so code changed since the last link is picked up.
    invalidateSourceIndex(job.directory);
    dropProjectsUnder(job.directory);
    job.result = { ...codebaseInfo(job.directory), javaFiles: job.javaFiles };
    job.state = 'done';
  } catch (err) {
    job.state = 'failed';
    job.error = (err as Error).message;
  } finally {
    job.finishedAt = Date.now();
  }
}

/**
 * Validates the folder and starts checking it for Java sources in the background; poll scanStatus for progress.
 * The class naming patterns, when given, are saved straight away.
 */
export async function startCodebaseScan(input: string, patterns: ClassPatterns | undefined, onDone?: (dir: string) => void): Promise<{ id: string }> {
  const ownerId = currentUserId();
  const raw = input.trim().replace(/^["']|["']$/g, '').trim();
  if (!raw) throw new ValidationError('Enter the codebase directory.');
  if (raw.includes('\0')) throw new ValidationError('Invalid path.');
  const dir = path.resolve(config.baseWorkspaceRoot, raw);
  assertAllowedFolder(dir, raw);
  const st = await fs.stat(dir).catch(() => undefined);
  if (!st?.isDirectory()) throw new ValidationError(`Folder "${raw}" was not found.`);
  if (patterns) savePatterns(ownerId, patterns);
  const now = Date.now();
  for (const [id, j] of jobs) {
    if (j.state === 'running' && j.ownerId === ownerId) j.cancelled = true;
    else if (j.state !== 'running' && now - (j.finishedAt ?? now) > JOB_TTL_MS) jobs.delete(id);
  }
  const job: ScanJob = { id: randomUUID(), ownerId, directory: dir, startedAt: now, fraction: 0, folders: 0, javaFiles: 0, state: 'running', cancelled: false };
  jobs.set(job.id, job);
  void runScan(job).then(() => {
    if (job.state === 'done') onDone?.(job.directory);
  });
  return { id: job.id };
}

function ownJob(id: string): ScanJob {
  const job = jobs.get(id);
  if (!job || job.ownerId !== currentUserId()) throw new NotFoundError('This folder check is no longer available. Start it again.');
  return job;
}

export function scanStatus(id: string): CodebaseScanStatus {
  const job = ownJob(id);
  const elapsedMs = (job.finishedAt ?? Date.now()) - job.startedAt;
  const fraction = Math.min(1, job.fraction);
  // An estimate needs a little progress and time to be meaningful.
  const etaMs = job.state === 'running' && fraction >= 0.02 && elapsedMs >= 1000 ? Math.round((elapsedMs / fraction) * (1 - fraction)) : undefined;
  return {
    id: job.id,
    directory: job.directory,
    state: job.state,
    percent: Math.floor(fraction * 1000) / 10,
    folders: job.folders,
    javaFiles: job.javaFiles,
    elapsedMs,
    etaMs,
    error: job.error,
    result: job.result,
  };
}

export function cancelScan(id: string): boolean {
  const job = ownJob(id);
  if (job.state !== 'running') return false;
  job.cancelled = true;
  return true;
}
/** Removes the user's linked codebase directory (falls back to STS_SOURCE_ROOTS, if any) and stops their running folder checks. */
export async function delinkCodebase(): Promise<CodebaseInfo> {
  const ownerId = currentUserId();
  for (const j of jobs.values()) if (j.state === 'running' && j.ownerId === ownerId) j.cancelled = true;
  saveCodebaseDir(ownerId, undefined);
  return codebaseInfo(undefined);
}
