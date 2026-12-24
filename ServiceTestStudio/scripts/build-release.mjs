import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2];
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '')) {
  throw new Error('Usage: node scripts/build-release.mjs <major.minor.patch>. Supply a unique release version.');
}
if (!['win32', 'darwin'].includes(process.platform) || !['x64', 'arm64'].includes(process.arch)) {
  throw new Error('Build on Windows or macOS using a matching x64/arm64 Node.js runtime.');
}
const platform = process.platform === 'win32' ? 'windows' : 'macos';
const filename = `STS_${version}_${platform}_${process.arch}.zip`;
const archive = path.join(root, 'dist', filename);
try {
  await stat(archive);
  throw new Error(`Release already exists: ${archive}. Choose a new version.`);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
await stat(path.join(root, 'dist', 'index.html'));
const temp = await mkdtemp(path.join(os.tmpdir(), 'sts-release-'));
const app = path.join(temp, 'ServiceTestStudio');
try {
  await mkdir(app);
  // Allowlist inputs: never distribute local databases, credentials or test output.
  for (const name of ['server', 'shared', 'LICENSE', 'SETUP.md', 'package.json', 'package-lock.json']) {
    await cp(path.join(root, name), path.join(app, name), { recursive: true });
  }
  await mkdir(path.join(app, 'dist'));
  for (const name of ['index.html', 'assets']) {
    await cp(path.join(root, 'dist', name), path.join(app, 'dist', name), { recursive: true });
  }
  const npmArgs = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/', '--replace-registry-host=always'];
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `npm ${npmArgs.join(' ')}`], { cwd: app, stdio: 'inherit' });
  } else {
    execFileSync('npm', npmArgs, { cwd: app, stdio: 'inherit' });
  }
  const manifest = JSON.parse(await readFile(path.join(app, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(app, 'package-lock.json'), 'utf8'));
  manifest.version = lock.version = lock.packages[''].version = version;
  await writeFile(path.join(app, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(path.join(app, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  await mkdir(path.join(app, 'runtime'));
  const binary = process.platform === 'win32' ? 'node.exe' : 'node';
  await copyFile(process.execPath, path.join(app, 'runtime', binary));
  await chmod(path.join(app, 'runtime', binary), 0o755);
  const license = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!license.ok) throw new Error(`Cannot obtain the bundled Node.js license: HTTP ${license.status}`);
  const licenseText = await license.text();
  if (!licenseText.includes('Permission is hereby granted')) throw new Error('Unexpected Node.js license response; refusing to package.');
  await writeFile(path.join(app, 'runtime', 'LICENSE'), licenseText);
  await writeFile(path.join(app, 'VERSION.txt'), `${version}\n`);
  await writeFile(path.join(app, 'release.json'), `${JSON.stringify({
    version, platform, arch: process.arch, node: process.version,
  }, null, 2)}\n`);
  const launcher = process.platform === 'win32' ? 'Start-STS.cmd' : 'Start-STS.command';
  const command = process.platform === 'win32'
    ? '@echo off\r\ncd /d "%~dp0"\r\necho Open http://127.0.0.1:4173 in your browser (or your STS_PORT).\r\n"runtime\\node.exe" "server\\index.ts"\r\nif errorlevel 1 pause\r\n'
    : '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\necho "Open http://127.0.0.1:4173 in your browser (or your STS_PORT)."\nexec ./runtime/node server/index.ts\n';
  await writeFile(path.join(app, launcher), command);
  await chmod(path.join(app, launcher), 0o755);
  await writeFile(path.join(app, 'START-HERE.txt'), [
    `Service Test Studio ${version} - ${platform} ${process.arch}`,
    '',
    `Extract the entire ZIP to a writable folder, then open ${launcher}.`,
    'Node.js and production dependencies are included. No npm install or build is needed.',
    'Open http://127.0.0.1:4173 in your browser. Keep the terminal open; Ctrl+C stops STS.',
    'Sign in as admin using the one-time password printed in the terminal.',
    'The first launch creates data/sts.db. Do not share this database or overwrite it when updating.',
    'To update: stop STS, extract the new version separately, then copy your data folder or set STS_DATA_DIR.',
    'Existing STS_* environment variables are supported. See SETUP.md for configuration.',
    'The default server listens on all interfaces. Set STS_HOST=127.0.0.1 for local-only access.',
    'These packages are unsigned. On macOS approve the downloaded launcher/runtime in Privacy & Security only if you trust the source.',
    'If executable permissions were lost, run: chmod +x Start-STS.command runtime/node',
    '',
  ].join('\n'));
  if (process.platform === 'win32') {
    // Windows PowerShell otherwise targets legacy .NET ZIP entry names, which break Linux verification.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference = 'Stop'
      [System.AppContext]::SetSwitch('Switch.System.IO.Compression.ZipFile.UseBackslash', $false)
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [System.IO.Compression.ZipFile]::CreateFromDirectory($env:STS_PACKAGE_INPUT, $env:STS_PACKAGE_OUTPUT, [System.IO.Compression.CompressionLevel]::Optimal, $true)`],
    { stdio: 'inherit', env: { ...process.env, STS_PACKAGE_INPUT: app, STS_PACKAGE_OUTPUT: archive } });
  } else {
    execFileSync('zip', ['-qr', archive, 'ServiceTestStudio'], { cwd: temp, stdio: 'inherit' });
  }
  if ((await stat(archive)).size >= 95 * 1024 * 1024) {
    throw new Error('Archive exceeds the 95 MiB publishing limit. Reduce package size before publishing to GitHub.');
  }
  const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
  await writeFile(`${archive}.sha256`, `${digest}  ${filename}\n`);
  console.log(`Built ${archive}`);
} catch (error) {
  await rm(archive, { force: true });
  await rm(`${archive}.sha256`, { force: true });
  throw error;
} finally {
  await rm(temp, { recursive: true, force: true });
}
