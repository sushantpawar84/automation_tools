/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useMemo, useState, type ReactNode } from 'react';
import { testDataTemplate, validateTestData, type TestDataTarget } from '../../../shared/testData.ts';
import type { TestDataFile } from '../../../shared/types.ts';
import { openFromLocation, parseJsonFile, saveToLocation } from '../fileSave.ts';
import { useApp } from '../state.tsx';
import { Badge, Help } from './ui.tsx';

interface Props {
  /** What the data must map onto (cases by step and id, variables). */
  target: TestDataTarget;
  data?: TestDataFile;
  onChange: (data: TestDataFile | undefined) => void;
  /** Used for the template's file name. */
  templateName: string;
  help: ReactNode;
  idPrefix: string;
}

/**
 * Download a test-data template for the target, upload a filled-in file and see whether it maps onto the
 * target. Uploaded data that does not match is rejected with every mapping problem listed.
 */
export function TestDataPanel({ target, data, onChange, templateName, help, idPrefix }: Props) {
  const { notify } = useApp();
  const [errors, setErrors] = useState<string[]>([]);
  const [rejected, setRejected] = useState<string>();
  // Attached data is re-checked whenever the cases change (e.g. a case was removed after the upload).
  const stale = useMemo(() => (data ? validateTestData(data, target, data.fileName).errors : []), [data, target]);
  const empty = target.entries.length === 0;

  const download = async () => {
    try {
      const res = await saveToLocation('testdata', `${templateName} test data`, JSON.stringify(testDataTemplate(target), null, 2));
      if (res) notify('success', `Test-data template saved to “${res.name}”. Fill in the values and upload it.`);
    } catch (e) {
      notify('error', `Could not save the template: ${(e as Error).message}`);
    }
  };

  const upload = async () => {
    let picked: Awaited<ReturnType<typeof openFromLocation>>;
    try {
      picked = await openFromLocation('testdata');
    } catch (e) {
      return notify('error', `Could not open the file: ${(e as Error).message}`);
    }
    if (!picked) return;
    let result: ReturnType<typeof validateTestData>;
    try {
      result = validateTestData(parseJsonFile(picked.text, picked.name), target, picked.name);
    } catch (e) {
      result = { errors: [(e as Error).message] };
    }
    if (!result.data) {
      setErrors(result.errors);
      setRejected(picked.name);
      notify('error', `“${picked.name}” does not match ${target.type === 'workflow' ? `the workflow “${target.name}”` : 'these test cases'} (${result.errors.length} problem(s)). Nothing was applied.`);
      return;
    }
    setErrors([]);
    setRejected(undefined);
    onChange(result.data);
    const fields = result.data.cases.reduce((n, c) => n + Object.keys(c.fields).length, 0);
    notify('success', `Test data “${picked.name}” mapped: ${result.data.cases.length} case(s), ${fields} field value(s), ${Object.keys(result.data.variables).length} variable(s).`);
  };

  return (
    <section className="test-data" aria-labelledby={`${idPrefix}-td-title`}>
      <h3 id={`${idPrefix}-td-title`}>Test data</h3>
      <Help>{help}</Help>
      <p className="td-status" aria-live="polite">
        {data ? (
          <>
            <span>Test data: <strong>{data.fileName ?? 'uploaded file'}</strong> · {data.cases.length} case(s), {Object.keys(data.variables).length} variable(s)</span>
            {stale.length ? <Badge tone="bad">does not match any more</Badge> : <Badge tone="good">✓ Mapped</Badge>}
          </>
        ) : (
          <span className="muted">No test data — requests are sent as saved.</span>
        )}
      </p>
      <div className="toolbar wrap">
        <button type="button" className="btn small secondary" disabled={empty} onClick={() => void download()}>⬇ Download template</button>
        <button type="button" className="btn small secondary" disabled={empty} onClick={() => void upload()}>⬆ Upload test data…</button>
        {data && <button type="button" className="btn small danger-outline" onClick={() => { onChange(undefined); setErrors([]); }}>Remove test data</button>}
      </div>
      {errors.length > 0 && (
        <div className="callout warn" role="alert">
          <strong>“{rejected}” does not match {target.type === 'workflow' ? `the workflow “${target.name}”` : 'these test cases'}</strong>
          <ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
          Download the template again, fill in the values and upload it.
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
