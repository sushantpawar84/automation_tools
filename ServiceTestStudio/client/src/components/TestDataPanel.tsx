/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useMemo, useState, type ReactNode } from 'react';
import { dataCases, readTestData, testDataTemplate, validateTestData, type TestDataCheck, type TestDataTarget } from '../../../shared/testData.ts';
import type { TestDataFile } from '../../../shared/types.ts';
import { openFromLocation, parseJsonFile, saveToLocation } from '../fileSave.ts';
import { useApp } from '../state.tsx';
import { Badge, Help } from './ui.tsx';

interface Props {
  /** What the data must map onto (cases by test-case id, workflow id). */
  target: TestDataTarget;
  data?: TestDataFile;
  onChange: (data: TestDataFile | undefined) => void;
  /** Used for the template's file name. */
  templateName: string;
  help: ReactNode;
  idPrefix: string;
}

const STATUS: Record<TestDataCheck['report'][number]['status'], { tone: 'good' | 'bad' | 'neutral'; text: string }> = {
  ok: { tone: 'good', text: '✓ OK' },
  error: { tone: 'bad', text: '✗ Problem' },
  noData: { tone: 'neutral', text: 'No data — saved values' },
  unknown: { tone: 'bad', text: '✗ Unknown id' },
  random: { tone: 'neutral', text: 'Random data — no test data' },
  skipped: { tone: 'neutral', text: 'Skipped — not run' },
};

/**
 * Test data for test cases or a workflow: shows which values each test case takes (data layout), downloads a filled-in
 * template, pre-verifies a data file without applying it, and uploads data. Data that does not map is never applied;
 * every problem is listed with its test-case id.
 */
export function TestDataPanel({ target, data, onChange, templateName, help, idPrefix }: Props) {
  const { notify } = useApp();
  const [errors, setErrors] = useState<string[]>([]);
  const [rejected, setRejected] = useState<string>();
  const [check, setCheck] = useState<{ name: string; result: TestDataCheck; input: unknown }>();
  const [layoutOpen, setLayoutOpen] = useState(false);
  // Attached data is re-checked whenever the cases change (e.g. a case was removed after the upload).
  const stale = useMemo(() => (data ? validateTestData(data, target, data.fileName).errors : []), [data, target]);
  const layout = useMemo(() => dataCases(target), [target]);
  const empty = target.entries.length === 0;
  const whose = target.type === 'workflow' ? `the workflow ${target.id ?? ''} “${target.name}”` : 'these test cases';

  const download = async () => {
    try {
      const res = await saveToLocation('testdata', `${templateName} test data`, JSON.stringify(testDataTemplate(target), null, 2));
      if (res) notify('success', `Test-data template saved to “${res.name}”. Fill in a value for every variable and upload it.`);
    } catch (e) {
      notify('error', `Could not save the template: ${(e as Error).message}`);
    }
  };

  /** Lets the user pick a data file and checks it against the target. */
  const pickAndRead = async (): Promise<{ name: string; result: TestDataCheck; input: unknown } | undefined> => {
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('testdata');
    } catch (e) {
      notify('error', `Could not open the file: ${(e as Error).message}`);
      return undefined;
    }
    if (!picked) return undefined;
    try {
      const input = parseJsonFile(picked.text, picked.name);
      return { name: picked.name, input, result: readTestData(input, target, picked.name) };
    } catch (e) {
      return { name: picked.name, input: undefined, result: { errors: [(e as Error).message], warnings: [], report: [] } };
    }
  };

  const apply = (name: string, d: TestDataFile, warnings: string[]) => {
    setErrors([]);
    setRejected(undefined);
    onChange(d);
    const values = d.cases.reduce((n, c) => n + Object.keys(c.fields).length + Object.keys(c.values ?? {}).length, 0);
    notify(warnings.length ? 'warning' : 'success', `Test data “${name}” mapped: ${d.cases.length} case(s), ${values} variable value(s).${warnings.length ? ` ${warnings.join(' ')}` : ''}`);
  };

  const upload = async () => {
    const r = await pickAndRead();
    if (!r) return;
    setCheck(undefined);
    if (!r.result.data) {
      setErrors(r.result.errors);
      setRejected(r.name);
      notify('error', `“${r.name}” does not match ${whose} (${r.result.errors.length} problem(s)). Nothing was applied.`);
      return;
    }
    apply(r.name, r.result.data, r.result.warnings);
  };

  const verify = async () => {
    const r = await pickAndRead();
    if (!r) return;
    setErrors([]);
    setRejected(undefined);
    setCheck(r);
  };

  return (
    <section className="test-data" aria-labelledby={`${idPrefix}-td-title`}>
      <h3 id={`${idPrefix}-td-title`}>Test data</h3>
      {target.type === 'workflow' && target.id && (
        <p className="td-key">Workflow id: <code className="tc-id">{target.id}</code> — write this workflow's data under <code>{`"${target.id}"`}</code> in the test-data file.</p>
      )}
      <Help>{help}</Help>
      <p className="td-status" aria-live="polite">
        {data ? (
          <>
            <span>Test data: <strong>{data.fileName ?? 'uploaded file'}</strong> · {data.cases.length} case(s)</span>
            {stale.length ? <Badge tone="bad">does not match any more</Badge> : <Badge tone="good">✓ Mapped</Badge>}
          </>
        ) : (
          <span className="muted">No test data — requests are sent as saved.</span>
        )}
      </p>
      {!empty && (
        <details className="td-layout" onToggle={(e) => setLayoutOpen(e.currentTarget.open)}>
          <summary>Data layout — the {'${variables}'} each test case takes, in order ({layout.cases.length} test case(s))</summary>
          {layoutOpen && <div className="table-scroll">
            <table className="table compact" aria-label="Data layout">
              <thead>
                <tr><th scope="col">Test-case id</th><th scope="col">Test case</th>{target.type === 'workflow' && <th scope="col">Step</th>}<th scope="col">Variables (values in this order)</th></tr>
              </thead>
              <tbody>
                {layout.cases.map((c) => (
                  <tr key={c.testCaseId}>
                    <td><code>{c.testCaseId}</code></td>
                    <td>{c.tc.name}</td>
                    {target.type === 'workflow' && <td>{c.steps.join(', ')}</td>}
                    <td>
                      {c.need === 'random' ? <span className="muted">Random data — leave this test case out of the file</span> : c.variables.length === 0 ? <span className="muted">no {'${variables}'}: use []</span> : (
                        <ol className="td-vars">
                          {c.variables.map((v) => <li key={v.name}><code>{`\${${v.name}}`}</code>{v.type === 'number' && <span className="muted"> (number)</span>}</li>)}
                        </ol>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
          {layoutOpen && target.passed.length > 0 && (
            <p className="muted">Passed from another test case (its request or response), so never given in test data or asked for at run time: {target.passed.map((n) => <code key={n}>{`\${${n}} `}</code>)}</p>
          )}
          {layoutOpen && target.entries.some((e) => e.passed?.some((n) => !target.passed.includes(n))) && (
            <p className="muted">Step-specific mappings fill only their destination test case. Other occurrences still need their own values; test data is applied only where the value is not mapped.</p>
          )}
          {layout.conflicts.length > 0 && <div className="callout warn" role="alert"><ul>{layout.conflicts.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
        </details>
      )}
      <div className="toolbar wrap">
        <button type="button" className="btn small secondary" disabled={empty} onClick={() => void download()}>⬇ Download template</button>
        <button type="button" className="btn small secondary" disabled={empty} onClick={() => void verify()}>✓ Verify data file…</button>
        <button type="button" className="btn small secondary" disabled={empty} onClick={() => void upload()}>⬆ Upload test data…</button>
        {data && <button type="button" className="btn small danger-outline" onClick={() => { onChange(undefined); setErrors([]); }}>Remove test data</button>}
      </div>
      {check && (
        <div className={`callout ${check.result.data ? 'ok' : 'warn'} td-check`} role="region" aria-label="Data check">
          <strong>
            Data check of “{check.name}”: {check.result.data ? `✓ ready — the data fits ${whose}.` : `✗ ${check.result.errors.length} problem(s) — fix them before uploading.`}
          </strong>
          {check.result.report.length > 0 && (
            <div className="table-scroll">
              <table className="table compact" aria-label="Data check per test case">
                <thead><tr><th scope="col">Test-case id</th><th scope="col">Test case</th><th scope="col">Values</th><th scope="col">Result</th></tr></thead>
                <tbody>
                  {check.result.report.map((r) => (
                    <tr key={r.testCaseId}>
                      <td><code>{r.testCaseId}</code></td>
                      <td>{r.name}</td>
                      <td>{r.status === 'unknown' ? r.values : r.status === 'random' || r.status === 'skipped' ? '—' : r.status === 'noData' ? `— of ${r.expected}` : `${r.values} of ${r.expected}`}</td>
                      <td><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {check.result.errors.length > 0 && <ul className="td-errors">{check.result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {check.result.warnings.length > 0 && <ul className="muted">{check.result.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          <div className="toolbar">
            {check.result.data && <button type="button" className="btn small primary" onClick={() => { apply(check.name, check.result.data!, check.result.warnings); setCheck(undefined); }}>Use this data</button>}
            <button type="button" className="btn small secondary" onClick={() => setCheck(undefined)}>Close check</button>
          </div>
        </div>
      )}
      {errors.length > 0 && (
        <div className="callout warn" role="alert">
          <strong>“{rejected}” does not match {whose}</strong>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          Fix the data (see the data layout for the values each test case takes) and upload it again.
        </div>
      )}
      {data && stale.length > 0 && (
        <div className="callout warn" role="alert">
          <strong>The attached test data no longer matches</strong>
          <ul>{stale.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
