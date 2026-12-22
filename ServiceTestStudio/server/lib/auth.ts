/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { AdminProject, ClassPatterns, Role, UserInfo, UserSummary } from '../../shared/types.ts';
import { config } from '../config.ts';
import { DEFAULT_CLASS_PATTERNS, type UserContext } from './context.ts';
import { sql, transaction } from './db.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './store.ts';

export class AuthError extends Error {}

export const DEFAULT_ADMIN = { username: 'admin' };
const MIN_PASSWORD = 10;

/**
 * One-time password of the default administrator: STS_ADMIN_PASSWORD when set (e.g. for automated setups), otherwise a
 * random password. It must be changed at the first sign-in.
 */
export function initialAdminPassword(): string {
  const preset = process.env.STS_ADMIN_PASSWORD;
  if (preset && preset.length >= 8) return preset;
  return randomBytes(12).toString('base64url');
}

/** Common or easily guessed passwords that are refused regardless of length. */
const WEAK = /^(password|passw0rd|admin|administrator|welcome|letmein|qwerty|abc123|123456|changeme|service.?test|studio)[\d!@#$%.]*$/i;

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

function checkNewPassword(pw: unknown, username?: string): string {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) throw new ValidationError(`The password must be at least ${MIN_PASSWORD} characters long.`);
  if (pw.length > 200) throw new ValidationError('The password is too long.');
  if (WEAK.test(pw) || /^(.)\1+$/.test(pw) || /^(0123456789|1234567890|abcdefghij)/i.test(pw)) throw new ValidationError('This password is too easy to guess. Use a longer phrase or mix words, digits and symbols.');
  if (username && pw.toLowerCase().includes(username.toLowerCase())) throw new ValidationError('The password must not contain the user name.');
  if (new Set(pw).size < 4) throw new ValidationError('The password must use at least 4 different characters.');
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

/**
 * Creates the default administrator when there are no users; returns its one-time password (to be shown once on the
 * server console), or undefined when users exist.
 */
export async function ensureDefaultAdmin(): Promise<string | undefined> {
  const { n } = sql('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n > 0) return undefined;
  const password = initialAdminPassword();
  const ts = now();
  sql('INSERT INTO users (id, username, display_name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').run(
    randomUUID(),
    DEFAULT_ADMIN.username,
    'Administrator',
    await hashPassword(password),
    'admin',
    ts,
    ts,
  );
  return password;
}

/** Resets (or recreates) the default administrator with a new one-time password, which is returned. */
export async function resetDefaultAdmin(): Promise<string> {
  const password = initialAdminPassword();
  const hash = await hashPassword(password);
  const existing = sql('SELECT id FROM users WHERE username = ?').get(DEFAULT_ADMIN.username) as { id: string } | undefined;
  const ts = now();
  if (existing) {
    sql("UPDATE users SET password_hash = ?, role = 'admin', must_change_password = 1, updated_at = ? WHERE id = ?").run(hash, ts, existing.id);
    sql('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
  } else {
    sql("INSERT INTO users (id, username, display_name, password_hash, role, must_change_password, created_at, updated_at) VALUES (?, ?, 'Administrator', ?, 'admin', 1, ?, ?)").run(randomUUID(), DEFAULT_ADMIN.username, hash, ts, ts);
  }
  return password;
}

export function listUsers(): UserSummary[] {
  const rows = sql(
    `SELECT u.*,
      (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects,
      (SELECT COUNT(*) FROM runs r WHERE r.user_id = u.id) AS runs
     FROM users u ORDER BY u.username COLLATE NOCASE`,
  ).all() as unknown as Array<UserRow & { projects: number; runs: number }>;
  return rows.map((r) => ({ ...toInfo(r), createdAt: r.created_at, updatedAt: r.updated_at, projects: r.projects, runs: r.runs }));
}

export async function createUser(input: { username?: unknown; displayName?: unknown; role?: unknown; password?: unknown }): Promise<UserInfo> {
  const username = checkUsername(input.username);
  const role = checkRole(input.role ?? 'user');
  const hash = await hashPassword(checkNewPassword(input.password, username));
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
  const hash = input.password === undefined || input.password === '' ? undefined : await hashPassword(checkNewPassword(input.password, username));
  transaction(() => {
    sql('UPDATE users SET username = ?, display_name = ?, role = ?, updated_at = ? WHERE id = ?').run(username, displayName, role, now(), id);
    if (hash) {
      // A password reset by the administrator is temporary, signs the user out everywhere and lifts a sign-in lock.
      sql('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hash, id);
      sql('DELETE FROM sessions WHERE user_id = ?').run(id);
      sql('DELETE FROM login_failures WHERE key = ?').run(`user:${username.toLowerCase()}`);
    }
  });
  return getUser(id)!;
}

export function deleteUser(actorId: string, id: string): void {
  const row = userRow(id);
  if (!row) throw new NotFoundError('User not found.');
  if (id === actorId) throw new ValidationError('You cannot delete your own account.');
  if (row.role === 'admin' && adminCount() <= 1) throw new ValidationError('At least one administrator is required.');
  // Sessions, settings, projects, environments and runs are removed by ON DELETE CASCADE.
  sql('DELETE FROM users WHERE id = ?').run(id);
}

// ---- Sessions -------------------------------------------------------------

export const SESSION_COOKIE = 'sts_session';
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const sessionMs = () => config.sessionHours * 3_600_000;

/**
 * Failed sign-ins are counted per user name and per client address and kept in the database (they survive restarts).
 * After 5 failures for a user name, or 20 from one address, sign-in is refused for a while; every further failure
 * doubles the wait, up to an hour. Counters are forgotten 24 hours after the last failure.
 */
const USER_LIMIT = 5;
const IP_LIMIT = 20;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 3_600_000;
const FORGET_MS = 24 * 3_600_000;

function failureState(key: string, ts: number): { count: number; lockedUntil: number } {
  const r = sql('SELECT count, locked_until, last_at FROM login_failures WHERE key = ?').get(key) as { count: number; locked_until: number; last_at: number } | undefined;
  if (!r || ts - r.last_at > FORGET_MS) return { count: 0, lockedUntil: 0 };
  return { count: r.count, lockedUntil: r.locked_until };
}

function recordFailure(key: string, limit: number, ts: number): void {
  const { count } = failureState(key, ts);
  const n = count + 1;
  const lockedUntil = n >= limit ? ts + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (n - limit)) : 0;
  sql('INSERT INTO login_failures (key, count, locked_until, last_at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until, last_at = excluded.last_at').run(key, n, lockedUntil, ts);
}

const waitText = (ms: number) => (ms > 90_000 ? `${Math.ceil(ms / 60_000)} minutes` : 'a minute');

export async function login(usernameInput: unknown, password: unknown, clientIp = 'unknown'): Promise<{ token: string; user: UserInfo }> {
  const username = typeof usernameInput === 'string' ? usernameInput.trim() : '';
  if (!username || typeof password !== 'string' || !password) throw new AuthError('Enter your user name and password.');
  if (password.length > 200) throw new AuthError('The user name or password is incorrect.');
  const userKey = `user:${username.toLowerCase()}`;
  const ipKey = `ip:${clientIp}`;
  const ts = Date.now();
  const locked = Math.max(failureState(userKey, ts).lockedUntil, failureState(ipKey, ts).lockedUntil);
  if (locked > ts) throw new AuthError(`Too many failed sign-in attempts. Wait ${waitText(locked - ts)} and try again, or ask an administrator.`);
  const row = sql('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  // Verify against a dummy hash for unknown users so response times do not reveal which user names exist.
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash()));
  if (!row || !ok) {
    recordFailure(userKey, USER_LIMIT, ts);
    recordFailure(ipKey, IP_LIMIT, ts);
    console.warn(`Failed sign-in for "${username.slice(0, 64)}" from ${clientIp}.`);
    throw new AuthError('The user name or password is incorrect.');
  }
  sql('DELETE FROM login_failures WHERE key = ?').run(userKey);
  return { token: createSession(row.id), user: toInfo(row) };
}

/** A new session for the user; returns its token (only its hash is stored). */
function createSession(userId: string): string {
  const token = randomBytes(32).toString('base64url');
  const ts = Date.now();
  sql('DELETE FROM sessions WHERE expires_at < ? OR created_at < ?').run(ts, ts - config.sessionMaxHours * 3_600_000);
  sql('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(tokenHash(token), userId, ts, ts + sessionMs());
  return token;
}

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString('hex')));

export function logout(token: string): void {
  sql('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/** User of a session token, extending the session (sliding expiry) when it is past half its lifetime; a session never outlives STS_SESSION_MAX_HOURS. */
export function sessionUser(token: string): UserInfo | undefined {
  const h = tokenHash(token);
  const row = sql('SELECT u.*, s.expires_at AS expires, s.created_at AS started FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(h) as (UserRow & { expires: number; started: number }) | undefined;
  if (!row) return undefined;
  const ts = Date.now();
  const hardEnd = row.started + config.sessionMaxHours * 3_600_000;
  if (row.expires < ts || hardEnd < ts) {
    sql('DELETE FROM sessions WHERE token_hash = ?').run(h);
    return undefined;
  }
  if (row.expires - ts < sessionMs() / 2) sql('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Math.min(ts + sessionMs(), hardEnd), h);
  return toInfo(row);
}

/** Changes the password, ends every session of the user and returns a fresh session token (no session survives the change). */
export async function changePassword(userId: string, current: unknown, next: unknown): Promise<{ user: UserInfo; token: string }> {
  const row = userRow(userId);
  if (!row) throw new NotFoundError('User not found.');
  if (typeof current !== 'string' || !(await verifyPassword(current, row.password_hash))) throw new ValidationError('The current password is incorrect.');
  const pw = checkNewPassword(next, row.username);
  if (pw === current) throw new ValidationError('The new password must differ from the current one.');
  const hash = await hashPassword(pw);
  let token = '';
  transaction(() => {
    sql('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, now(), userId);
    sql('DELETE FROM sessions WHERE user_id = ?').run(userId);
    token = createSession(userId);
  });
  return { user: getUser(userId)!, token };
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
