/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AUTH_STATE = path.join(root, '.e2e-data', 'auth-state.json');
export const E2E_ADMIN_PASSWORD = 'e2e-admin-pass';

/**
 * Runs after the web servers start (the studio clears .e2e-data on start-up, so the default admin is fresh).
 * Signs in with the one-time default password, replaces it, and stores the session for every test.
 */
export default async function globalSetup(): Promise<void> {
  const base = `http://127.0.0.1:${process.env.STS_E2E_PORT ?? '4174'}`;
  const call = async (url: string, body: unknown, cookie?: string) => {
    const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-STS-Request': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${url} failed: HTTP ${res.status} ${await res.text()}`);
    return res;
  };
  const login = await call('/api/auth/login', { username: 'admin', password: 'admin' });
  const token = login.headers.get('set-cookie')!.split(';')[0].split('=')[1];
  await call('/api/auth/password', { currentPassword: 'admin', newPassword: E2E_ADMIN_PASSWORD }, `sts_session=${token}`);
  mkdirSync(path.dirname(AUTH_STATE), { recursive: true });
  const state = {
    cookies: [{ name: 'sts_session', value: token, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Strict' }],
    origins: [],
  };
  writeFileSync(AUTH_STATE, JSON.stringify(state, null, 2));
}
