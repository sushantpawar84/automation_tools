import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const archive = path.resolve(process.argv[2] ?? '');
const expectedVersion = process.argv[3];
if (!archive.endsWith('.zip') || !expectedVersion) {
  throw new Error('Usage: node scripts/test-release.mjs <archive.zip> <expected-version>');
}

test('portable release runs offline with its bundled runtime, serves the UI and authenticates', { timeout: 180_000 }, async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'STS extracted package '));
  let child;
  let exited;
  let output = '';
  try {
    const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
    assert.equal(await readFile(`${archive}.sha256`, 'utf8'), `${digest}  ${path.basename(archive)}\n`);
    if (process.platform === 'win32') {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [System.IO.Compression.ZipFile]::OpenRead($env:STS_PACKAGE_INPUT)
        try {
          foreach ($entry in $zip.Entries) {
            if ($entry.FullName.Contains([char]92)) { throw 'ZIP entries must use forward slashes for Linux publishing.' }
          }
          if (-not $zip.GetEntry('ServiceTestStudio/VERSION.txt')) { throw 'ZIP is missing the release version.' }
        } finally { $zip.Dispose() }
        [System.IO.Compression.ZipFile]::ExtractToDirectory($env:STS_PACKAGE_INPUT, $env:STS_PACKAGE_OUTPUT)`],
      { timeout: 120_000, env: { ...process.env, STS_PACKAGE_INPUT: archive, STS_PACKAGE_OUTPUT: temp } });
    } else {
      execFileSync('unzip', ['-q', archive, '-d', temp]);
    }
    const app = path.join(temp, 'ServiceTestStudio');
    const platform = process.platform === 'win32' ? 'windows' : 'macos';
    assert.deepEqual(JSON.parse(await readFile(path.join(app, 'release.json'), 'utf8')), {
      version: expectedVersion, platform, arch: process.arch, node: process.version,
    });
    assert.equal((await readFile(path.join(app, 'VERSION.txt'), 'utf8')).trim(), expectedVersion);
    assert.deepEqual((await readdir(app)).sort(), [
      'LICENSE', 'SETUP.md', 'START-HERE.txt', platform === 'windows' ? 'Start-STS.cmd' : 'Start-STS.command',
      'VERSION.txt', 'dist', 'node_modules', 'package-lock.json', 'package.json', 'release.json', 'runtime', 'server', 'shared',
    ].sort());
    assert.deepEqual((await readdir(path.join(app, 'dist'))).sort(), ['assets', 'index.html']);
    await assert.rejects(access(path.join(app, 'node_modules', 'typescript')), { code: 'ENOENT' });
    assert.match(await readFile(path.join(app, 'runtime', 'LICENSE'), 'utf8'), /Permission is hereby granted/);
    const listener = net.createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const port = listener.address().port;
    await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(STS_|NODE_OPTIONS$)/i.test(key)));
    child = spawn(path.join(app, 'runtime', platform === 'windows' ? 'node.exe' : 'node'), ['server/index.ts'], {
      cwd: app,
      env: { ...env, PATH: '', STS_HOST: '127.0.0.1', STS_PORT: String(port), STS_ADMIN_PASSWORD: 'release-first-Login-57' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    exited = new Promise((resolve) => child.once('close', resolve));
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    let spawnError;
    child.on('error', (error) => { spawnError = error; });
    const base = `http://127.0.0.1:${port}`;
    let health;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Packaged server exited early:\n${output}`);
      try {
        health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
        break;
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED' && error.name !== 'TimeoutError') throw error;
        await delay(100);
      }
    }
    assert.ok(health?.ok, `Packaged server did not become healthy:\n${output}`);
    const info = await health.json();
    assert.equal(info.version, expectedVersion);
    assert.equal(info.ok, true);
    assert.ok(info.build);
    const page = await fetch(base);
    assert.equal(page.status, 200);
    const html = await page.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
    assert.ok(assets.length >= 2, 'Built HTML must reference JavaScript and CSS');
    for (const [, asset] of assets) {
      const response = await fetch(`${base}${asset}`);
      assert.equal(response.status, 200);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-STS-Request': '1' },
      body: JSON.stringify({ username: 'admin', password: 'release-first-Login-57' }),
    });
    assert.equal(login.status, 200, await login.text());
    assert.ok(login.headers.get('set-cookie'));
    await access(path.join(app, 'data', 'sts.db'));
  } finally {
    if (child && child.exitCode === null) child.kill();
    if (exited) await exited;
    await rm(temp, { recursive: true, force: true });
  }
});
