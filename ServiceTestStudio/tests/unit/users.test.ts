/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = mkdtempSync(path.join(os.tmpdir(), 'sts-users-'));
// Must be set before the server config is imported.
process.env.STS_DATA_DIR = dataDir;
process.env.STS_SOURCE_ROOTS = path.join(here, '..', 'fixtures', 'src');
process.env.STS_ADMIN_PASSWORD = 'first-Login-417';

const { createApp } = await import('../../server/app.ts');
const { ensureDefaultAdmin } = await import('../../server/lib/auth.ts');
const { closeDatabase } = await import('../../server/lib/db.ts');
const { runAs, DEFAULT_CLASS_PATTERNS } = await import('../../server/lib/context.ts');
const { generate } = await import('../../server/lib/generator.ts');
const { parseSoapUiProject } = await import('../../server/lib/soapui.ts');

/** Minimal cookie-keeping API client for one user. */
class Client {
  cookie = '';
  actAs?: string;
  readonly base: string;
  constructor(base: string) {
    this.base = base;
  }
  async call(method: string, url: string, body?: unknown): Promise<{ status: number; data: any }> {
    const headers: Record<string, string> = { 'X-STS-Request': '1', 'Content-Type': 'application/json' };
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.actAs) headers['X-STS-Act-As'] = this.actAs;
    const res = await fetch(this.base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : undefined };
  }
  async login(username: string, password: string) {
    return this.call('POST', '/api/auth/login', { username, password });
  }
}

describe('Users, roles and per-user data', () => {
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base: string;
  let admin: Client;
  let alice: Client;
  let bob: Client;
  let aliceId: string;
  let bobId: string;

  before(async () => {
    await ensureDefaultAdmin();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    admin = new Client(base);
    alice = new Client(base);
    bob = new Client(base);
  });

  after(() => {
    server.close();
    closeDatabase();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('requires sign-in and forces the default admin to replace the one-time password', async () => {
    assert.equal((await admin.call('GET', '/api/projects')).status, 401);
    assert.equal((await admin.login('admin', 'wrong-password')).status, 401);
    const first = await admin.login('admin', 'first-Login-417');
    assert.equal(first.status, 200);
    assert.equal(first.data.user.mustChangePassword, true);
    const blocked = await admin.call('GET', '/api/projects');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.details.reason, 'passwordChange');
    assert.equal((await admin.call('POST', '/api/auth/password', { currentPassword: 'first-Login-417', newPassword: 'short' })).status, 400);
    const changed = await admin.call('POST', '/api/auth/password', { currentPassword: 'first-Login-417', newPassword: 'Studio-Key-41' });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.user.mustChangePassword, false);
    assert.equal((await admin.call('GET', '/api/projects')).status, 200);
    assert.equal((await new Client(base).login('admin', 'first-Login-417')).status, 401, 'the default password works only once');
  });

  it('lets the admin create users, who must set their own password at first sign-in', async () => {
    const a = await admin.call('POST', '/api/admin/users', { username: 'alice', role: 'user', password: 'temp-pass-1' });
    const b = await admin.call('POST', '/api/admin/users', { username: 'bob', role: 'user', password: 'temp-pass-2' });
    assert.equal(a.status, 201);
    assert.equal((await admin.call('POST', '/api/admin/users', { username: 'ALICE', role: 'user', password: 'temp-pass-3' })).status, 409);
    aliceId = a.data.id;
    bobId = b.data.id;
    await alice.login('alice', 'temp-pass-1');
    await alice.call('POST', '/api/auth/password', { currentPassword: 'temp-pass-1', newPassword: 'Garden-Path-17' });
    await bob.login('bob', 'temp-pass-2');
    await bob.call('POST', '/api/auth/password', { currentPassword: 'temp-pass-2', newPassword: 'River-Stone-23' });
    assert.equal((await bob.call('GET', '/api/admin/users')).status, 403, 'users cannot manage users');
  });

  it("keeps each user's projects and environments private; services of other users cannot be used", async () => {
    const p = await alice.call('POST', '/api/rest/import', { url: 'http://127.0.0.1:4010/api/accounts/{id}', methods: ['GET'], projectName: 'Alice REST' });
    assert.equal(p.status, 201);
    const serviceId = p.data.services[0].id;
    await alice.call('PUT', '/api/environments', [{ id: 'e1', name: 'QA', endpoints: {}, variables: {} }]);

    assert.equal((await alice.call('GET', '/api/projects')).data.length, 1);
    assert.deepEqual((await bob.call('GET', '/api/projects')).data, []);
    assert.equal((await bob.call('GET', `/api/projects/${p.data.id}`)).status, 404);
    assert.deepEqual((await bob.call('GET', '/api/environments')).data, []);
    assert.equal((await bob.call('DELETE', `/api/projects/${p.data.id}`)).status, 204);
    assert.equal((await alice.call('GET', '/api/projects')).data.length, 1, "deleting another user's project id has no effect");
    // Test cases are files on the user's computer; validating one needs a service of your own.
    const content = JSON.stringify({ schemaVersion: 1, name: 'alice-cases', serviceId, serviceName: 'svc', cases: [] });
    assert.equal((await alice.call('POST', '/api/testcases/validate', { serviceId, content })).status, 200);
    assert.equal((await bob.call('POST', '/api/testcases/validate', { serviceId, content })).status, 404);
  });

  it('lets only administrators act on behalf of another user', async () => {
    bob.actAs = aliceId;
    assert.equal((await bob.call('GET', '/api/projects')).status, 403);
    bob.actAs = undefined;

    admin.actAs = aliceId;
    const me = await admin.call('GET', '/api/auth/me');
    assert.equal(me.data.actingAs.username, 'alice');
    const list = await admin.call('GET', '/api/projects');
    assert.equal(list.data[0].name, 'Alice REST');
    await admin.call('POST', '/api/rest/import', { url: 'http://127.0.0.1:4010/api/users', methods: ['GET'], projectName: 'Added by admin' });
    admin.actAs = undefined;
    assert.equal((await alice.call('GET', '/api/projects')).data.length, 2, 'work done on behalf of alice belongs to alice');
    assert.deepEqual((await admin.call('GET', '/api/projects')).data, [], "the admin's own data is separate");

    const all = await admin.call('GET', '/api/admin/projects');
    assert.deepEqual(all.data.map((x: { ownerName: string }) => x.ownerName), ['alice', 'alice']);
    const target = all.data.find((x: { name: string }) => x.name === 'Added by admin');
    assert.equal((await admin.call('PUT', `/api/admin/projects/${aliceId}/${target.id}`, { name: 'Renamed by admin' })).status, 204);
    assert.ok((await alice.call('GET', '/api/projects')).data.some((x: { name: string }) => x.name === 'Renamed by admin'));
    assert.equal((await admin.call('DELETE', `/api/admin/projects/${aliceId}/${target.id}`)).status, 204);
    assert.equal((await alice.call('GET', '/api/projects')).data.length, 1);
  });

  it('protects the last administrator and changes roles', async () => {
    const adminId = (await admin.call('GET', '/api/auth/me')).data.user.id;
    assert.equal((await admin.call('PUT', `/api/admin/users/${adminId}`, { role: 'user' })).status, 400);
    assert.equal((await admin.call('DELETE', `/api/admin/users/${adminId}`)).status, 400);
    const promoted = await admin.call('PUT', `/api/admin/users/${bobId}`, { role: 'admin' });
    assert.equal(promoted.data.role, 'admin');
    assert.equal((await bob.call('GET', '/api/admin/users')).status, 200, 'the new role applies to the existing session');
    await admin.call('PUT', `/api/admin/users/${bobId}`, { role: 'user' });
  });

  it('signs a user out when the admin resets the password, and deleting a user removes their data', async () => {
    await admin.call('PUT', `/api/admin/users/${bobId}`, { password: 'reset-pass-1' });
    assert.equal((await bob.call('GET', '/api/projects')).status, 401);
    assert.equal((await bob.login('bob', 'reset-pass-1')).data.user.mustChangePassword, true);
    assert.equal((await admin.call('DELETE', `/api/admin/users/${aliceId}`)).status, 204);
    assert.equal((await alice.call('GET', '/api/projects')).status, 401);
    assert.deepEqual((await admin.call('GET', '/api/admin/projects')).data, []);
  });

  it('stores the codebase class naming per user and validates it', async () => {
    const saved = await admin.call('PUT', '/api/settings/class-patterns', { soapPrefix: '', soapSuffix: 'Handler', restPrefix: '', restSuffix: 'Resource' });
    assert.equal(saved.status, 200);
    assert.equal((await admin.call('GET', '/api/info')).data.classPatterns.soapSuffix, 'Handler');
    assert.equal((await admin.call('PUT', '/api/settings/class-patterns', { soapSuffix: 'Bad Name' })).status, 400);
    assert.equal((await admin.call('PUT', '/api/settings/class-patterns', { restPrefix: '', restSuffix: '' })).status, 400);
  });
});

describe('Class naming patterns in generation', () => {
  const xml = readFileSync(path.join(here, '..', 'fixtures', 'sample-soapui-project.xml'), 'utf8');
  const [soap] = parseSoapUiProject(xml, 'sample.xml', 15e6).project.services;
  const opId = soap.operations.find((o) => o.name === 'GetBalance')!.id;

  it('finds the SOAP entry class from the configured prefix and suffix', async () => {
    const ctx = (patterns: typeof DEFAULT_CLASS_PATTERNS) => ({ userId: 'u', patterns });
    const [found] = await runAs(ctx(DEFAULT_CLASS_PATTERNS), () => generate(soap, [opId], { maxDepth: 2 }));
    assert.equal(found.state, 'generated');
    assert.match(found.file ?? '', /GetBalanceProcessor\.java$/);
    const [missing] = await runAs(ctx({ ...DEFAULT_CLASS_PATTERNS, soapPrefix: 'Ws', soapSuffix: 'Handler' }), () => generate(soap, [opId], { maxDepth: 2 }));
    assert.equal(missing.state, 'unmapped');
    assert.match(missing.message ?? '', /No WsGetBalanceHandler\.java was found/);
  });
});
