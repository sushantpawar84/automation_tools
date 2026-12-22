/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

interface Shot {
  file: string;
  label: string;
}

interface Entry {
  title: string;
  status: TestResult['status'];
  durationMs: number;
  error?: string;
  shots: Shot[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const STATUS: Record<TestResult['status'], string> = { passed: 'Passed', failed: 'Failed', timedOut: 'Timed out', skipped: 'Skipped', interrupted: 'Interrupted' };

/**
 * Writes a UI screenshot report (one page, every test in order with its screenshots) when screenshots are switched on
 * (STS_E2E_SCREENSHOTS=1, set by `run_e2e.ps1 -Headed`). Screenshots are the PNG attachments of each test.
 */
export default class ScreenshotReporter implements Reporter {
  private readonly dir = path.resolve(process.env.STS_E2E_SCREENSHOT_DIR ?? 'e2e-screenshot-report');
  private readonly enabled = process.env.STS_E2E_SCREENSHOTS === '1';
  private readonly title = process.env.STS_E2E_REPORT_TITLE || 'UI E2E screenshot report';
  private readonly entries: Entry[] = [];
  private started = new Date();

  onBegin(): void {
    if (!this.enabled) return;
    this.started = new Date();
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(path.join(this.dir, 'shots'), { recursive: true });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (!this.enabled) return;
    const n = this.entries.length + 1;
    const shots: Shot[] = [];
    result.attachments
      .filter((a) => a.contentType === 'image/png' && (a.body || a.path))
      .forEach((a, i) => {
        const file = `shots/${String(n).padStart(3, '0')}-${String(i + 1).padStart(2, '0')}.png`;
        if (a.body) writeFileSync(path.join(this.dir, file), a.body);
        else copyFileSync(a.path!, path.join(this.dir, file));
        shots.push({ file, label: a.name === 'screenshot' ? 'Screen at the failure' : a.name });
      });
    this.entries.push({ title: test.title, status: result.status, durationMs: result.duration, error: result.error?.message?.split('\n')[0], shots });
  }

  onEnd(result: FullResult): void {
    if (!this.enabled) return;
    const count = (s: TestResult['status']) => this.entries.filter((e) => e.status === s).length;
    const shots = this.entries.reduce((n, e) => n + e.shots.length, 0);
    const rows = this.entries
      .map((e, i) => `
  <section class="test ${e.status}" id="t${i + 1}">
    <h2><span class="badge ${e.status}">${STATUS[e.status]}</span> ${i + 1}. ${esc(e.title)} <small>${(e.durationMs / 1000).toFixed(1)} s</small></h2>
    ${e.error ? `<p class="error">${esc(e.error)}</p>` : ''}
    <div class="shots">${e.shots.map((s) => `<figure><a href="${s.file}" target="_blank" rel="noopener"><img src="${s.file}" alt="${esc(`${e.title}: ${s.label}`)}" loading="lazy"></a><figcaption>${esc(s.label)}</figcaption></figure>`).join('') || '<p class="muted">No screenshots.</p>'}</div>
  </section>`)
      .join('');
    const toc = this.entries.map((e, i) => `<li class="${e.status}"><a href="#t${i + 1}">${i + 1}. ${esc(e.title)}</a> — ${STATUS[e.status]}</li>`).join('');
    writeFileSync(
      path.join(this.dir, 'index.html'),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Service Test Studio — ${esc(this.title)}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;margin:24px;background:#f6f7fb;color:#1c1f2a}h1{margin:0 0 4px}
.summary{margin:8px 0 18px}.summary b{margin-right:14px}.muted{color:#667}
.test{background:#fff;border:1px solid #dde;border-left:6px solid #2e9d5b;border-radius:10px;padding:12px 16px;margin:14px 0}
.test.failed,.test.timedOut,.test.interrupted{border-left-color:#c62f3c}.test.skipped{border-left-color:#999}
h2{font-size:1.05rem;margin:0 0 8px}h2 small{color:#667;font-weight:normal}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.8rem;color:#fff;background:#2e9d5b}
.badge.failed,.badge.timedOut,.badge.interrupted{background:#c62f3c}.badge.skipped{background:#888}
.error{color:#c62f3c;font-family:Consolas,monospace;font-size:.85rem}
.shots{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;width:340px}
img{width:100%;border:1px solid #ccd;border-radius:6px}figcaption{font-size:.85rem;color:#445;margin-top:4px}
ol.toc{columns:2;font-size:.9rem}ol.toc li.failed a{color:#c62f3c}
</style></head><body>
<h1>Service Test Studio — ${esc(this.title)}</h1>
<p class="muted">Run started ${esc(this.started.toLocaleString())} · overall result: <b>${esc(result.status)}</b> · ${shots} screenshot(s). Click a screenshot to open it full size.</p>
<p class="summary"><b>${this.entries.length} test(s)</b><b>✓ ${count('passed')} passed</b><b>✗ ${count('failed') + count('timedOut') + count('interrupted')} failed</b><b>${count('skipped')} skipped</b></p>
<ol class="toc">${toc}</ol>${rows}
</body></html>`,
    );
    console.log(`UI screenshot report: ${path.join(this.dir, 'index.html')}`);
  }
}
