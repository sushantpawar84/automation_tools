/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { AdminProject, ClassPatterns, Role, UserInfo, UserSummary } from '../../shared/types.ts';
import { config } from '../config.ts';
import { DEFAULT_CLASS_PATTERNS, type UserContext } from './context.ts';
import { sql, transaction } from './db.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './store.ts';

export class AuthError extends Error {}

export const DEFAULT_ADMIN = { username: 'admin', password: 'admin' };
const MIN_PASSWORD = 8;

// ---- Password hashing (scrypt runs on the libuv thread pool, so logins never block other requests) ----

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const scrypt = (pw: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(pw, salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { ...SCRYPT, N: Number(n) });
  return timingSafeEqual(key, expected);
}

function checkNewPassword(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) throw new ValidationError(`The password must be at least ${MIN_PASSWORD} characters long.`);
  if (pw.length > 200) throw new ValidationError('The password is too long.');
  return pw;
}

// ---- Users ------------------------------------------------------------------

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: Role;
  must_change_password: number;
  created_at: string;
  updated_at: string;
}

const toInfo = (r: UserRow): UserInfo => ({ id: r.id, username: r.username, displayName: r.display_name || r.username, role: r.role, mustChangePassword: r.must_change_password === 1 });
const now = () => new Date().toISOString();

function userRow(id: string): UserRow | undefined {
  return sql('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function getUser(id: string): UserInfo | undefined {
  const r = userRow(id);
  return r && toInfo(r);
}

function checkUsername(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._@-]{1,63}$/.test(name)) throw new ValidationError('User names are 2–64 characters: letters, digits, ".", "_", "-" or "@".');
  return name;
}

function checkRole(v: unknown): Role {
  if (v !== 'admin' && v !== 'user') throw new ValidationError('The role must be "admin" or "user".');
  return v;
}

const adminCount = () => (sql("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as { n: number }).n;

/** Creates the default administrator (one-time password, must be changed at first login) when there are no users. */
export async function ensureDefaultAdmin(): Promise<boolean> {
  const { n } = sql('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n > 0) return false;
  const ts = now();
  sql('INSERT INTO users (id, username, display_name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run(
    randomUUID(),
    DEFAULT_ADMIN.username,
    'Administrator',
    await hashPassword(DEFAULT_ADMIN.password),
    'admin',
    ts,
    ts,
  );
  return true;
}

/** Resets (or recreates) the default administrator with the one-time default password. */
export async function resetDefaultAdmin(): Promise<void> {
  const hash = await hashPassword(DEFAULT_ADMIN.password);
  const existing = sql('SELECT id FROM users WHERE username = ?').get(DEFAULT_ADMIN.username) as { id: string } | undefined;
  const ts = now();
  if (existing) {
    sql("UPDATE users SET password_hash = ?, role = 'admin', must_change_password = 1, updated_at = ? WHERE id = ?").run(hash, ts, existing.id);
    sql('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
  } else {
    sql("INSERT INTO users (id, username, display_name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?, ?, 'Administrator', ?, 'admin', 1, ?, ?)").run(randomUUID(), DEFAULT_ADMIN.username, hash, ts, ts);
  }
}

export function listUsers(): UserSummary[] {
  const rows = sql(
    `SELECT u.*,
      (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects,
      (SELECT COUNT(*) FROM testcase_files t WHERE t.user_id = u.id) AS files,
      (SELECT COUNT(*) FROM workflows w WHERE w.user_id = u.id) AS workflows,
      (SELECT COUNT(*) FROM runs r WHERE r.user_id = u.id) AS runs
     FROM users u ORDER BY u.username COLLATE NOCASE`,
  ).all() as unknown as Array<UserRow & { projects: number; files: number; workflows: number; runs: number }>;
  return rows.map((r) => ({ ...toInfo(r), createdAt: r.created_at, updatedAt: r.updated_at, projects: r.projects, testCaseFiles: r.files, workflows: r.workflows, runs: r.runs }));
}

export async function createUser(input: { username?: unknown; displayName?: unknown; role?: unknown; password?: unknown }): Promise<UserInfo> {
  const username = checkUsername(input.username);
  const role = checkRole(input.role ?? 'user');
  const hash = await hashPassword(checkNewPassword(input.password));
  if (sql('SELECT 1 FROM users WHERE username = ?').get(username)) throw new ConflictError(`A user named "${username}" already exists.`);
  const id = randomUUID();
  const ts = now();
  // The temporary password set by the administrator must be replaced at first login.
  sql('INSERT INTO users (id, username, display_name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run(
    id,
    username,
    typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 100) : '',
    hash,
    role,
    ts,
    ts,
  );
  return getUser(id)!;
}

export async function updateUser(actorId: string, id: string, input: { username?: unknown; displayName?: unknown; role?: unknown; password?: unknown }): Promise<UserInfo> {
  const row = userRow(id);
  if (!row) throw new NotFoundError('User not found.');
  const username = input.username === undefined ? row.username : checkUsername(input.username);
  const role = input.role === undefined ? row.role : checkRole(input.role);
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim().slice(0, 100) : row.display_name;
  if (row.role === 'admin' && role !== 'admin') {
    if (id === actorId) throw new ValidationError('You cannot remove your own administrator role.');
    if (adminCount() <= 1) throw new ValidationError('At least one administrator is required.');
  }
  const clash = sql('SELECT id FROM users WHERE username = ? AND id <> ?').get(username, id);
  if (clash) throw new ConflictError(`A user named "${username}" already exists.`);
  const hash = input.password === undefined || input.password === '' ? undefined : await hashPassword(checkNewPassword(input.password));
  transaction(() => {
    sql('UPDATE users SET username = ?, display_name = ?, role = ?, updated_at = ? WHERE id = ?').run(username, displayName, role, now(), id);
    if (hash) {
      // A password reset by the administrator is temporary and signs the user out everywhere.
      sql('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hash, id);
      sql('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
  });
  return getUser(id)!;
}

export function deleteUser(actorId: string, id: string): void {
  const row = userRow(id);
  if (!row) throw new NotFoundError('User not found.');
  if (id === actorId) throw new ValidationError('You cannot delete your own account.');
  if (row.role === 'admin' && adminCount() <= 1) throw new ValidationError('At least one administrator is required.');
  // Sessions, settings, projects, test cases, workflows, environments and runs are removed by ON DELETE CASCADE.
  sql('DELETE FROM users WHERE id = ?').run(id);
}

// ---- Sessions -------------------------------------------------------------

export const SESSION_COOKIE = 'sts_session';
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const sessionMs = () => config.sessionHours * 3_600_000;

/** Failed logins per user name; after 5 failures further attempts are refused for a minute. */
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

export async function login(usernameInput: unknown, password: unknown): Promise<{ token: string; user: UserInfo }> {
  const username = typeof usernameInput === 'string' ? usernameInput.trim() : '';
  if (!username || typeof password !== 'string' || !password) throw new AuthError('Enter your user name and password.');
  const key = username.toLowerCase();
  const f = failures.get(key);
  if (f && f.count >= MAX_FAILURES && f.until > Date.now()) throw new AuthError('Too many failed sign-in attempts. Wait a minute and try again.');
  const row = sql('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  // Verify against a dummy hash for unknown users so response times do not reveal which user names exist.
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash()));
  if (!row || !ok) {
    const count = (f && f.until > Date.now() ? f.count : 0) + 1;
    failures.set(key, { count, until: Date.now() + LOCK_MS });
    throw new AuthError('The user name or password is incorrect.');
  }
  failures.delete(key);
  const token = randomBytes(32).toString('base64url');
  const ts = Date.now();
  sql('DELETE FROM sessions WHERE expires_at < ?').run(ts);
  sql('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash(token), row.id, ts, ts + sessionMs());
  return { token, user: toInfo(row) };
}

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString('hex')));

export function logout(token: string): void {
  sql('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/** User of a session token, extending the session (sliding expiry) when it is past half its lifetime. */
export function sessionUser(token: string): UserInfo | undefined {
  const h = tokenHash(token);
  const row = sql('SELECT u.*, s.expires_at AS expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(h) as (UserRow & { expires: number }) | undefined;
  if (!row) return undefined;
  const ts = Date.now();
  if (row.expires < ts) {
    sql('DELETE FROM sessions WHERE token_hash = ?').run(h);
    return undefined;
  }
  if (row.expires - ts < sessionMs() / 2) sql('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(ts + sessionMs(), h);
  return toInfo(row);
}

export async function changePassword(userId: string, currentToken: string, current: unknown, next: unknown): Promise<UserInfo> {
  const row = userRow(userId);
  if (!row) throw new NotFoundError('User not found.');
  if (typeof current !== 'string' || !(await verifyPassword(current, row.password_hash))) throw new ValidationError('The current password is incorrect.');
  const pw = checkNewPassword(next);
  if (pw === current) throw new ValidationError('The new password must differ from the current one.');
  const hash = await hashPassword(pw);
  transaction(() => {
    sql('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, now(), userId);
    // Sign out the user's other sessions.
    sql('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, tokenHash(currentToken));
  });
  return getUser(userId)!;
}

// ---- Per-user settings: codebase directory and class naming --------------

interface SettingsRow {
  codebase_dir: string | null;
  soap_prefix: string;
  soap_suffix: string;
  rest_prefix: string;
  rest_suffix: string;
}

export function userContext(userId: string): UserContext {
  const r = sql('SELECT codebase_dir, soap_prefix, soap_suffix, rest_prefix, rest_suffix FROM user_settings WHERE user_id = ?').get(userId) as SettingsRow | undefined;
  if (!r) return { userId, patterns: { ...DEFAULT_CLASS_PATTERNS } };
  return { userId, codebaseDir: r.codebase_dir ?? undefined, patterns: { soapPrefix: r.soap_prefix, soapSuffix: r.soap_suffix, restPrefix: r.rest_prefix, restSuffix: r.rest_suffix } };
}

const PATTERN = /^[A-Za-z0-9_$]{0,60}$/;

export function validatePatterns(input: unknown): ClassPatterns {
  const o = (input ?? {}) as Record<string, unknown>;
  const pick = (k: keyof ClassPatterns, label: string) => {
    const v = o[k] === undefined ? DEFAULT_CLASS_PATTERNS[k] : o[k];
    if (typeof v !== 'string' || !PATTERN.test(v.trim())) throw new ValidationError(`${label} may only contain letters, digits, "_" and "$" (max 60).`);
    return v.trim();
  };
  const p = { soapPrefix: pick('soapPrefix', 'SOAP class prefix'), soapSuffix: pick('soapSuffix', 'SOAP class suffix'), restPrefix: pick('restPrefix', 'REST class prefix'), restSuffix: pick('restSuffix', 'REST class suffix') };
  if (!p.restPrefix && !p.restSuffix) throw new ValidationError('Enter a prefix or a suffix for REST classes (e.g. "Controller"), so the handlers can be found.');
  return p;
}

function ensureSettings(userId: string): void {
  sql('INSERT INTO user_settings (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING').run(userId);
}

export function saveCodebaseDir(userId: string, dir: string | undefined): void {
  ensureSettings(userId);
  sql('UPDATE user_settings SET codebase_dir = ? WHERE user_id = ?').run(dir ?? null, userId);
}

export function savePatterns(userId: string, p: ClassPatterns): void {
  ensureSettings(userId);
  sql('UPDATE user_settings SET soap_prefix = ?, soap_suffix = ?, rest_prefix = ?, rest_suffix = ? WHERE user_id = ?').run(p.soapPrefix, p.soapSuffix, p.restPrefix, p.restSuffix, userId);
}

// ---- Administration of every user's projects -----------------------------

export function listAllProjects(): AdminProject[] {
  const rows = sql('SELECT p.user_id, u.username, p.id, p.name, p.data, p.updated_at FROM projects p JOIN users u ON u.id = p.user_id ORDER BY u.username COLLATE NOCASE, p.name COLLATE NOCASE').all() as Array<{
    user_id: string;
    username: string;
    id: string;
    name: string;
    data: string;
    updated_at: string;
  }>;
  return rows.map((r) => {
    const services = (JSON.parse(r.data) as { services: Array<{ operations: unknown[] }> }).services;
    return { ownerId: r.user_id, ownerName: r.username, id: r.id, name: r.name, services: services.length, operations: services.reduce((n, s) => n + s.operations.length, 0), updatedAt: r.updated_at };
  });
}

export function renameProject(ownerId: string, id: string, name: unknown): void {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n || n.length > 200) throw new ValidationError('Enter a project name (max 200 characters).');
  const row = sql('SELECT data FROM projects WHERE user_id = ? AND id = ?').get(ownerId, id) as { data: string } | undefined;
  if (!row) throw new NotFoundError('Project not found.');
  const project = { ...(JSON.parse(row.data) as object), name: n };
  sql('UPDATE projects SET name = ?, data = ?, updated_at = ? WHERE user_id = ? AND id = ?').run(n, JSON.stringify(project), now(), ownerId, id);
}

export function deleteProjectOf(ownerId: string, id: string): void {
  const r = sql('DELETE FROM projects WHERE user_id = ? AND id = ?').run(ownerId, id);
  if (r.changes === 0) throw new NotFoundError('Project not found.');
}

export function requireAdmin(user: UserInfo): void {
  if (user.role !== 'admin') throw new ForbiddenError('Only administrators can do this.');
}
