/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef } from 'react';
import type { TestCase } from '../../../shared/types.ts';
import type { ServiceRef } from '../state.tsx';
import { CaseEditor } from './CaseEditor.tsx';
import { Badge, Notices } from './ui.tsx';

interface Props {
  tc: TestCase;
  index: number;
  allCases: TestCase[];
  service: ServiceRef;
  dirty: boolean;
  onChange: (tc: TestCase) => void;
  onNavigate: (id: string) => void;
  onClose: () => void;
}

/** Test-case details as a modal popup over the case list. Edits apply to the list immediately; the file is written by Save. */
export function CaseDialog({ tc, index, allCases, service, dirty, onChange, onNavigate, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  const prev = allCases[index - 1];
  const next = allCases[index + 1];

  return (
    <dialog
      ref={ref}
      className="dialog case-dialog"
      aria-labelledby="case-dialog-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      // The dialog has no padding, so a click on the element itself is a click on the backdrop.
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <header className="case-dialog-head">
        <div className="case-dialog-title">
          <h2 id="case-dialog-title">Edit test case</h2>
          <span className="muted">
            Case {index + 1} of {allCases.length}{tc.testCaseId && <> · <code className="tc-id" title="Test-case id">{tc.testCaseId}</code></>} · <strong className="accent-text">{tc.name || '(unnamed)'}</strong>
          </span>
          {dirty && <Badge tone="warn">● Unsaved changes</Badge>}
        </div>
        <div className="case-dialog-actions">
          <button type="button" className="btn small secondary" disabled={!prev} onClick={() => prev && onNavigate(prev.id)}><span aria-hidden="true">‹ </span>Previous case</button>
          <button type="button" className="btn small secondary" disabled={!next} onClick={() => next && onNavigate(next.id)}>Next case<span aria-hidden="true"> ›</span></button>
          <button type="button" className="dialog-close" onClick={onClose} aria-label="Close" title="Close (Esc)" autoFocus>✕</button>
        </div>
      </header>
      <div className="case-dialog-body">
        <Notices inDialog />
        <CaseEditor key={tc.id} tc={tc} service={service} allCases={allCases} onChange={onChange} />
      </div>
      <footer className="case-dialog-foot">
        <span className="muted">Changes apply to the list right away. Click <strong>Save</strong> on the page to write them to the test-case file.</span>
        <button type="button" className="btn primary" onClick={onClose}>Done</button>
      </footer>
    </dialog>
  );
}
