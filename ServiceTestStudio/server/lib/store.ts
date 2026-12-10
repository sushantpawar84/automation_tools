/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createHash } from 'node:crypto';
import type { Environment, Project, Run, RunListItem, TestCaseFile, TestCaseFileInfo, Workflow } from '../../shared/types.ts';
import { currentUserId } from './context.ts';
import { sql } from './db.ts';

export class NotFoundError extends Error {}
export class ConflictError extends Error {
  readonly details?: unknown;
  constructor(message: string, details?: unknown) {
    super(message);
    this.details = details;
  }
}
export class ValidationError extends Error {}
export class ForbiddenError extends Error {}

/** Test-case file names are restricted so they stay readable and portable when exported. */
export function safeFileName(name: string): string {
  const trimmed = name.trim().replace(/\.json$/i, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(trimmed) || trimmed.includes('..')) {
    throw new ValidationError('File names may contain letters, digits, spaces, "_", "-" and "." (max 80 characters).');
  }
  return trimmed;
}

const revisionOf = (content: string) => createHash('sha256').update(content).digest('hex').slice(0, 16);
const now = () => new Date().toISOString();

// Every query below is scoped to the user of the current request (see context.ts), so users never see each other's data.

// ---- Projects -------------------------------------------------------------

interface StoredProject {
  project: Project;
  contentHash?: string;
}

export const projects = {
  async list(): Promise<StoredProject[]> {
    const rows = sql('SELECT data, content_hash FROM projects WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(currentUserId()) as Array<{ data: string; content_hash: string | null }>;
    return rows.map((r) => ({ project: JSON.parse(r.data) as Project, contentHash: r.content_hash ?? undefined }));
  },
  async findByHash(contentHash: string): Promise<Project | undefined> {
    const row = sql('SELECT data FROM projects WHERE user_id = ? AND content_hash = ? LIMIT 1').get(currentUserId(), contentHash) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Project) : undefined;
  },
  async get(id: string): Promise<Project> {
    const row = sql('SELECT data FROM projects WHERE user_id = ? AND id = ?').get(currentUserId(), id) as { data: string } | undefined;
    if (!row) throw new NotFoundError('Project not found.');
    return JSON.parse(row.data) as Project;
  },
  async save(project: Project, contentHash?: string): Promise<void> {
    sql(
      `INSERT INTO projects (user_id, id, name, content_hash, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, content_hash = excluded.content_hash, data = excluded.data, updated_at = excluded.updated_at`,
    ).run(currentUserId(), project.id, project.name, contentHash ?? null, JSON.stringify(project), now());
  },
  async remove(id: string): Promise<void> {
    sql('DELETE FROM projects WHERE user_id = ? AND id = ?').run(currentUserId(), id);
  },
  async findService(serviceId: string) {
    for (const { project } of await this.list()) {
      const service = project.services.find((s) => s.id === serviceId);
      if (service) return { project, service };
    }
    throw new NotFoundError(`Service "${serviceId}" was not found.`);
  },
};

// ---- Test-case files ------------------------------------------------------

interface FileRow {
  name: string;
  service_id: string;
  service_name: string | null;
  case_count: number;
  saved_at: string | null;
  revision: string;
}

export const testCaseFiles = {
  async list(serviceId?: string): Promise<TestCaseFileInfo[]> {
    const cols = 'SELECT name, service_id, service_name, case_count, saved_at, revision FROM testcase_files WHERE user_id = ?';
    const rows = (serviceId ? sql(`${cols} AND service_id = ? ORDER BY name`).all(currentUserId(), serviceId) : sql(`${cols} ORDER BY name`).all(currentUserId())) as unknown as FileRow[];
    return rows.map((r) => ({ name: r.name, serviceId: r.service_id, serviceName: r.service_name ?? '', caseCount: r.case_count, savedAt: r.saved_at ?? undefined, revision: r.revision }));
  },
  async get(name: string): Promise<{ file: TestCaseFile; revision: string }> {
    const row = sql('SELECT content, revision FROM testcase_files WHERE user_id = ? AND name = ?').get(currentUserId(), safeFileName(name)) as { content: string; revision: string } | undefined;
    if (!row) throw new NotFoundError(`Test-case file "${name}" was not found.`);
    return { file: JSON.parse(row.content) as TestCaseFile, revision: row.revision };
  },
  /**
   * Saves a file. When baseRevision is given, the write is rejected if the stored file changed since it was loaded.
   * When createOnly is set, an existing file is never overwritten unless overwrite is explicitly requested.
   */
  async save(name: string, data: TestCaseFile, opts: { baseRevision?: string; createOnly?: boolean; overwrite?: boolean }): Promise<string> {
    const safe = safeFileName(name);
    const userId = currentUserId();
    const existing = sql('SELECT name, revision FROM testcase_files WHERE user_id = ? AND name = ?').get(userId, safe) as { name: string; revision: string } | undefined;
    if (existing && !opts.overwrite) {
      if (opts.createOnly) throw new ConflictError(`A test-case file named "${safe}" already exists.`, { reason: 'exists' });
      if (opts.baseRevision && existing.revision !== opts.baseRevision) {
        throw new ConflictError(`"${safe}" was changed by someone else since you opened it.`, { reason: 'modified' });
      }
    }
    const savedAt = now();
    const content = JSON.stringify({ ...data, name: safe, savedAt }, null, 2);
    const revision = revisionOf(content);
    // Names are case-insensitive: an overwrite keeps the stored spelling, like a Windows file would.
    sql(
      `INSERT INTO testcase_files (user_id, name, service_id, service_name, case_count, saved_at, revision, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, name) DO UPDATE SET service_id = excluded.service_id, service_name = excluded.service_name, case_count = excluded.case_count,
         saved_at = excluded.saved_at, revision = excluded.revision, content = excluded.content`,
    ).run(userId, existing?.name ?? safe, data.serviceId, data.serviceName ?? null, data.cases.length, savedAt, revision, content);
    return revision;
  },
};

// ---- Environments ---------------------------------------------------------

export const environments = {
  async list(): Promise<Environment[]> {
    const row = sql('SELECT data FROM environments WHERE user_id = ?').get(currentUserId()) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Environment[]) : [];
  },
  async saveAll(envs: Environment[]): Promise<void> {
    sql('INSERT INTO environments (user_id, data) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data').run(currentUserId(), JSON.stringify(envs));
  },
};

// ---- Workflows ------------------------------------------------------------

export const workflows = {
  async list(): Promise<Workflow[]> {
    const rows = sql('SELECT data FROM workflows WHERE user_id = ? ORDER BY name').all(currentUserId()) as Array<{ data: string }>;
    return rows.map((r) => JSON.parse(r.data) as Workflow).sort((a, b) => a.name.localeCompare(b.name));
  },
  async get(id: string): Promise<Workflow> {
    const row = sql('SELECT data FROM workflows WHERE user_id = ? AND id = ?').get(currentUserId(), id) as { data: string } | undefined;
    if (!row) throw new NotFoundError('Workflow not found.');
    return JSON.parse(row.data) as Workflow;
  },
  async save(w: Workflow): Promise<void> {
    sql('INSERT INTO workflows (user_id, id, name, data) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, data = excluded.data').run(currentUserId(), w.id, w.name, JSON.stringify(w));
  },
  async remove(id: string): Promise<void> {
    sql('DELETE FROM workflows WHERE user_id = ? AND id = ?').run(currentUserId(), id);
  },
};

// ---- Runs -----------------------------------------------------------------

export const runs = {
  async list(): Promise<RunListItem[]> {
    const rows = sql('SELECT item FROM runs WHERE user_id = ? ORDER BY started_at DESC').all(currentUserId()) as Array<{ item: string }>;
    return rows.map((r) => JSON.parse(r.item) as RunListItem);
  },
  async get(id: string): Promise<Run> {
    const row = sql('SELECT data FROM runs WHERE user_id = ? AND id = ?').get(currentUserId(), id) as { data: string } | undefined;
    if (!row) throw new NotFoundError('Run not found.');
    return JSON.parse(row.data) as Run;
  },
  /** Runs finish after the request that started them, so the owner is passed explicitly. */
  async save(run: Run, ownerId: string): Promise<void> {
    const { id, status, startedAt, environmentName, testCaseFile, summary } = run;
    const item: RunListItem = { id, status, startedAt, environmentName, testCaseFile, summary };
    sql('INSERT INTO runs (id, user_id, started_at, item, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET item = excluded.item, data = excluded.data').run(
      id,
      ownerId,
      startedAt,
      JSON.stringify(item),
      JSON.stringify(run),
    );
  },
};
