/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Environment, Project, Run, RunListItem } from '../../shared/types.ts';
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
