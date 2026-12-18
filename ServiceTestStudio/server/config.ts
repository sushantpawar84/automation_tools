/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function list(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined) return fallback;
  return value.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const envSourceRoots = list(process.env.STS_SOURCE_ROOTS, []).map((r) => path.resolve(projectRoot, r));
const baseWorkspaceRoot = path.resolve(projectRoot, process.env.STS_WORKSPACE_ROOT ?? '..');

/**
 * Settings are taken from environment variables. Outbound requests may go to any host unless an administrator
 * restricts them with STS_ALLOWED_HOSTS.
 * Each user links their own codebase directory in the UI (stored in the database, see lib/context.ts);
 * STS_SOURCE_ROOTS is an optional administrator preset used until a user links one.
 */
export const config = {
  projectRoot,
  port: int(process.env.STS_PORT, 4173),
  /** `0.0.0.0` accepts connections from other machines; set STS_HOST=127.0.0.1 to restrict to this machine. */
  host: process.env.STS_HOST ?? '0.0.0.0',
  dataDir: path.resolve(projectRoot, process.env.STS_DATA_DIR ?? 'data'),
  distDir: path.resolve(projectRoot, 'dist'),
  /** Hosts the studio may call; `*` (the default) allows every domain and IP address. */
  allowedHosts: list(process.env.STS_ALLOWED_HOSTS, ['*']).map((h) => h.toLowerCase()),
  envSourceRoots,
  /** Folder that STS_RESTRICT_FOLDERS limits paths to, and the base for relative paths while no codebase is linked. */
  baseWorkspaceRoot,
  restrictFolders: /^(1|true|yes)$/i.test(process.env.STS_RESTRICT_FOLDERS ?? ''),
  requestTimeoutMs: int(process.env.STS_REQUEST_TIMEOUT_MS, 30_000),
  maxResponseBytes: int(process.env.STS_MAX_RESPONSE_BYTES, 5 * 1024 * 1024),
  maxImportBytes: int(process.env.STS_MAX_IMPORT_BYTES, 15 * 1024 * 1024),
  /** Idle time after which a login session expires. */
  sessionHours: int(process.env.STS_SESSION_HOURS, 12),
  /** Set when the studio is served over HTTPS (e.g. behind a TLS proxy) so the session cookie is marked Secure. */
  secureCookies: /^(1|true|yes)$/i.test(process.env.STS_SECURE_COOKIES ?? ''),
  version: '0.2.0',
};
