// Verifies a Windows release package the way a user runs it: extract, start the package's .bat launcher with no
// Node.js on PATH, then check health, version, the UI, sign-in and the admin reset. Usage:
//   node scripts/test-release.mjs <STS_<version>_windows_x64_<standalone|server>.zip> <version>
// With STS_TEST_SERVICE=1 (CI runners, needs administrator rights) the server package's auto-start task is
// installed, checked and removed as well.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const archive = path.resolve(process.argv[2] ?? '');
const expectedVersion = process.argv[3];
const kind = /_windows_x64_(standalone|server)\.zip$/.exec(archive)?.[1];
if (!kind || !expectedVersion) throw new Error('Usage: node scripts/test-release.mjs <STS_<version>_windows_x64_<standalone|server>.zip> <expected-version>');

const LAUNCHERS = {
  standalone: ['Reset-Admin.bat', 'START-HERE.txt', 'Start-STS.bat'],
  server: ['Install-STS-Service.bat', 'Reset-Admin.bat', 'Restart-STS-Service.bat', 'START-HERE.txt', 'STS-Server-Settings.cmd', 'Start-STS-Server.bat', 'Uninstall-STS-Service.bat', 'tools'],
};
const START = { standalone: 'Start-STS.bat', server: 'Start-STS-Server.bat' };
const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
// No STS_* settings from the build machine, and no Node.js on PATH: the package must use its own runtime.
const cleanEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(STS_|NODE_OPTIONS$|PATH$)/i.test(key))),
  PATH: [system32, path.join(system32, 'WindowsPowerShell', 'v1.0')].join(';'),
});

async function freePort() {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => (error ? reject(error) : resolve())));
  return port;
}

async function waitHealthy(base, isAlive, output) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (!isAlive()) throw new Error(`The packaged server exited early:\n${output()}`);
    try {
      const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
      if (health.ok) return health.json();
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' && error.name !== 'TimeoutError') throw error;
    }
    await delay(200);
  }
  throw new Error(`The packaged server did not become healthy:\n${output()}`);
}

const login = (base, password) => fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-STS-Request': '1' },
  body: JSON.stringify({ username: 'admin', password }),
});

test(`${kind} package runs from its launcher with the bundled runtime only`, { timeout: 300_000 }, async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'STS extracted package '));
  let child;
  let exited;
  let output = '';
  try {
    const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
    assert.equal(await readFile(`${archive}.sha256`, 'utf8'), `${digest}  ${path.basename(archive)}\n`);
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $zip = [System.IO.Compression.ZipFile]::OpenRead($env:STS_PACKAGE_INPUT)
      try {
        foreach ($entry in $zip.Entries) {
          if ($entry.FullName.Contains([char]92)) { throw 'ZIP entries must use forward slashes for Linux publishing.' }
        }
      } finally { $zip.Dispose() }
      [System.IO.Compression.ZipFile]::ExtractToDirectory($env:STS_PACKAGE_INPUT, $env:STS_PACKAGE_OUTPUT)`],
    { timeout: 120_000, env: { ...process.env, STS_PACKAGE_INPUT: archive, STS_PACKAGE_OUTPUT: temp } });
    const app = path.join(temp, 'ServiceTestStudio');

    // Contents: the bundle, UI, runtime and launchers; no sources, dependencies or data.
    assert.deepEqual(JSON.parse(await readFile(path.join(app, 'release.json'), 'utf8')), {
      version: expectedVersion, package: kind, platform: 'windows', arch: 'x64', node: process.version,
    });
    assert.equal((await readFile(path.join(app, 'VERSION.txt'), 'utf8')).trim(), expectedVersion);
    assert.deepEqual((await readdir(app)).sort(), ['LICENSE', 'VERSION.txt', 'app', 'dist', 'release.json', 'runtime', ...LAUNCHERS[kind]].sort());
    assert.deepEqual((await readdir(path.join(app, 'app'))).sort(), ['THIRD-PARTY-NOTICES.txt', 'reset-admin.mjs', 'sts.mjs']);
    assert.deepEqual((await readdir(path.join(app, 'dist'))).sort(), ['assets', 'index.html']);
    assert.deepEqual((await readdir(path.join(app, 'runtime'))).sort(), ['LICENSE', 'node.exe']);
    const bundle = await readFile(path.join(app, 'app', 'sts.mjs'), 'utf8');
    // Multi-line string literals survive minification, so check for indented statements instead of counting lines.
    assert.doesNotMatch(bundle, /\n {2,}(const|let|function|return|import|export) /, 'The server bundle must be minified.');
    assert.ok(bundle.length / bundle.split('\n').length > 1000, 'The server bundle must be minified.');
    assert.doesNotMatch(bundle, /Licensed under the Apache License, Version 2\.0\. See LICENSE\./, 'Source comments must not be shipped.');
    assert.match(await readFile(path.join(app, 'app', 'THIRD-PARTY-NOTICES.txt'), 'utf8'), /express@/);
    assert.match(await readFile(path.join(app, 'runtime', 'LICENSE'), 'utf8'), /Permission is hereby granted/);

    // Start exactly as a user does: through the package's launcher.
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const env = { ...cleanEnv(), STS_HOST: '127.0.0.1', STS_PORT: String(port), STS_NO_BROWSER: '1', STS_ADMIN_PASSWORD: 'release-first-Login-57' };
    child = spawn(process.env.ComSpec ?? path.join(system32, 'cmd.exe'), ['/d', '/c', START[kind]], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
    exited = new Promise((resolve) => child.once('close', resolve));
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const info = await waitHealthy(base, () => child.exitCode === null, () => output);
    assert.equal(info.version, expectedVersion);
    assert.equal(info.ok, true);
    assert.ok(info.build);

    const page = await fetch(base);
    assert.equal(page.status, 200);
    const assets = [...(await page.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
    assert.ok(assets.length >= 2, 'The built HTML must reference JavaScript and CSS.');
    for (const [, asset] of assets) {
      const response = await fetch(`${base}${asset}`);
      assert.equal(response.status, 200);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    const first = await login(base, 'release-first-Login-57');
    assert.equal(first.status, 200, await first.text());
    assert.ok(first.headers.get('set-cookie'));
    await access(path.join(app, 'data', 'sts.db'));

    // The second bundle: Reset-Admin.bat sets a new one-time password.
    execFileSync(process.env.ComSpec ?? path.join(system32, 'cmd.exe'), ['/d', '/c', 'Reset-Admin.bat'], {
      cwd: app, env: { ...env, STS_ADMIN_PASSWORD: 'reset-Phrase-8841' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    });
    assert.equal((await login(base, 'reset-Phrase-8841')).status, 200);
  } finally {
    if (child && child.exitCode === null) execFileSync(path.join(system32, 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    if (exited) await exited;
    if (kind === 'server' && process.env.STS_TEST_SERVICE === '1') await testService(path.join(temp, 'ServiceTestStudio'));
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
});

/** Installs the auto-start task (administrator rights), checks that it serves on the default port, then removes it. */
async function testService(app) {
  const cmd = process.env.ComSpec ?? path.join(system32, 'cmd.exe');
  const run = (bat) => {
    const r = spawnSync(cmd, ['/d', '/c', bat], { cwd: app, env: { ...cleanEnv(), STS_NO_PAUSE: '1' }, encoding: 'utf8', timeout: 120_000 });
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    assert.equal(r.status, 0, `${bat} failed (exit code ${r.status}):\n${text}${r.error ? `\n${r.error.message}` : ''}`);
    return text;
  };
  let failure;
  try {
    const installed = run('Install-STS-Service.bat');
    assert.match(installed, /Installed and started 'Service Test Studio' on port 4173/, installed);
    const log = path.join(app, 'logs', 'sts-server.log');
    const info = await waitHealthy('http://127.0.0.1:4173', () => true, () => { try { return readFileSync(log, 'utf8'); } catch { return '(no logs\\sts-server.log yet)'; } });
    assert.equal(info.version, expectedVersion);
    assert.match(await readFile(log, 'utf8'), /Service Test Studio running/);
  } catch (error) {
    failure = error;
  }
  // Always remove the task, but report the first problem.
  try {
    const removed = run('Uninstall-STS-Service.bat');
    assert.match(removed, /Removed 'Service Test Studio'/, removed);
    await assert.rejects(fetch('http://127.0.0.1:4173/api/health', { signal: AbortSignal.timeout(2000) }));
  } catch (error) {
    failure ??= error;
  }
  if (failure) throw failure;
}
