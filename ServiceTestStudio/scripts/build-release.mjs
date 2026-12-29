// Builds the two Windows x64 release packages of Service Test Studio for one version:
//   dist/STS_<version>_windows_x64_standalone.zip  one Start-STS.bat starts the studio on this computer
//   dist/STS_<version>_windows_x64_server.zip      web-server deployment (console or auto-start task)
// Both contain the Node.js runtime, the server bundled and minified into app/*.mjs (no TypeScript sources,
// no node_modules) and the built UI. Run `npm run build` first.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';
import { serverFiles, standaloneFiles } from './release-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2];
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '')) {
  throw new Error('Usage: node scripts/build-release.mjs <major.minor.patch>. Supply a unique release version.');
}
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows x64 packages on Windows x64.');

const PACKAGES = { standalone: standaloneFiles, server: serverFiles };
const archiveOf = (kind) => path.join(root, 'dist', `STS_${version}_windows_x64_${kind}.zip`);
for (const kind of Object.keys(PACKAGES)) {
  try {
    await stat(archiveOf(kind));
    throw new Error(`Release already exists: ${archiveOf(kind)}. Choose a new version.`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
await stat(path.join(root, 'dist', 'index.html'));

const temp = await mkdtemp(path.join(os.tmpdir(), 'sts-release-'));
const created = [];
try {
  // ---- Bundle the server: one minified ES module per entry point.
  const bundled = path.join(temp, 'app');
  const packageJson = path.join(root, 'package.json');
  const notices = new Map();
  for (const [entry, file] of [['server/index.ts', 'sts.mjs'], ['server/reset-admin.ts', 'reset-admin.mjs']]) {
    const result = await build({
      input: path.join(root, entry),
      cwd: root,
      platform: 'node',
      logLevel: 'warn',
      write: true,
      output: { file: path.join(bundled, file), format: 'esm', minify: true, codeSplitting: false, comments: false },
      plugins: [{
        name: 'sts-release-version',
        // The packaged server reports the release version, not the version in the source package.json.
        load: (id) => (path.resolve(id) === packageJson ? JSON.stringify({ version }) : null),
      }],
    });
    for (const id of result.output[0].moduleIds) {
      const match = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id);
      if (match) notices.set(match[1], true);
    }
  }
  // Minification strips license comments, so the licenses of the bundled packages are shipped next to the bundle.
  const sections = [];
  for (const dir of [...notices.keys()].sort()) {
    const info = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const licenseFile = (await readdir(dir)).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    const text = licenseFile ? await readFile(path.join(dir, licenseFile), 'utf8') : `License: ${info.license ?? 'see package'}`;
    sections.push(`${info.name}@${info.version} (${info.license ?? 'unknown'})\n${'-'.repeat(72)}\n${text.trim()}\n`);
  }
  await writeFile(path.join(bundled, 'THIRD-PARTY-NOTICES.txt'), `Third-party software bundled in app/*.mjs\n\n${sections.join('\n')}`);

  const nodeLicense = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`, { signal: AbortSignal.timeout(30_000) });
  if (!nodeLicense.ok) throw new Error(`Cannot obtain the bundled Node.js license: HTTP ${nodeLicense.status}`);
  const nodeLicenseText = await nodeLicense.text();
  if (!nodeLicenseText.includes('Permission is hereby granted')) throw new Error('Unexpected Node.js license response; refusing to package.');

  // ---- Assemble and zip each package. Only allow-listed inputs: never databases, credentials or test output.
  for (const [kind, files] of Object.entries(PACKAGES)) {
    const stage = path.join(temp, kind);
    const app = path.join(stage, 'ServiceTestStudio');
    await cp(bundled, path.join(app, 'app'), { recursive: true });
    await mkdir(path.join(app, 'dist'), { recursive: true });
    for (const name of ['index.html', 'assets']) await cp(path.join(root, 'dist', name), path.join(app, 'dist', name), { recursive: true });
    await mkdir(path.join(app, 'runtime'));
    await copyFile(process.execPath, path.join(app, 'runtime', 'node.exe'));
    await writeFile(path.join(app, 'runtime', 'LICENSE'), nodeLicenseText);
    await copyFile(path.join(root, 'LICENSE'), path.join(app, 'LICENSE'));
    await writeFile(path.join(app, 'VERSION.txt'), `${version}\n`);
    await writeFile(path.join(app, 'release.json'), `${JSON.stringify({ version, package: kind, platform: 'windows', arch: process.arch, node: process.version }, null, 2)}\n`);
    for (const [name, content] of Object.entries(files(version))) {
      await mkdir(path.dirname(path.join(app, name)), { recursive: true });
      await writeFile(path.join(app, name), content);
    }
    const archive = archiveOf(kind);
    created.push(archive);
    // Windows PowerShell otherwise targets legacy .NET ZIP entry names, which break Linux verification.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference = 'Stop'
      [System.AppContext]::SetSwitch('Switch.System.IO.Compression.ZipFile.UseBackslash', $false)
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [System.IO.Compression.ZipFile]::CreateFromDirectory($env:STS_PACKAGE_INPUT, $env:STS_PACKAGE_OUTPUT, [System.IO.Compression.CompressionLevel]::Optimal, $true)`],
    { stdio: 'inherit', env: { ...process.env, STS_PACKAGE_INPUT: app, STS_PACKAGE_OUTPUT: archive } });
    if ((await stat(archive)).size >= 95 * 1024 * 1024) throw new Error(`${path.basename(archive)} exceeds the 95 MiB publishing limit.`);
    const digest = createHash('sha256').update(await readFile(archive)).digest('hex');
    await writeFile(`${archive}.sha256`, `${digest}  ${path.basename(archive)}\n`);
    console.log(`Built ${archive}`);
  }
} catch (error) {
  for (const archive of created) {
    await rm(archive, { force: true });
    await rm(`${archive}.sha256`, { force: true });
  }
  throw error;
} finally {
  await rm(temp, { recursive: true, force: true });
}
