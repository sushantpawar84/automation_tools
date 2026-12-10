/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Outcome } from '../../../shared/types.ts';
import { OUTCOME_LABELS } from '../../../shared/summary.ts';
import { useApp } from '../state.tsx';

export function Dialog() {
  const { dialog, closeDialog } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const [inputValue, setInputValue] = useState('');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (dialog && !el.open) el.showModal();
    if (!dialog && el.open) el.close();
    if (dialog?.input) setInputValue(dialog.input.value);
  }, [dialog]);
  const finish = (value: string) => {
    if (dialog?.input) closeDialog(value === 'ok' ? inputValue.trim() || null : null);
    else closeDialog(value);
  };
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); closeDialog(null); }}>
      {dialog && (
        <form method="dialog" onSubmit={(e) => { e.preventDefault(); finish('ok'); }}>
          <h2 id="dialog-title">{dialog.title}</h2>
          <div className="dialog-body">{dialog.message}</div>
          {dialog.input && (
            <div className="field">
              <label htmlFor="dialog-input">{dialog.input.label}</label>
              <input id="dialog-input" autoFocus value={inputValue} onChange={(e) => setInputValue(e.target.value)} />
            </div>
          )}
          <div className="actions">
            {dialog.options.map((o) => (
              <button key={o.value} type={o.value === 'ok' && dialog.input ? 'submit' : 'button'} className={`btn ${o.variant ?? 'secondary'}`} onClick={o.value === 'ok' && dialog.input ? undefined : () => finish(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        </form>
      )}
    </dialog>
  );
}

export function Notices({ inDialog = false }: { inDialog?: boolean }) {
  const { notices, dismiss } = useApp();
  return (
    <div className={`notices${inDialog ? ' in-dialog' : ' page-notices'}`}>
      <div role="status" aria-live="polite" className="sr-only-container">
        {notices.filter((n) => n.kind !== 'error').map((n) => (
          <div key={n.id} className={`notice ${n.kind}`}>
            <span className="notice-icon" aria-hidden="true">{n.kind === 'success' ? '✓' : n.kind === 'warning' ? '!' : 'i'}</span>
            <span>{n.text}</span>
            <button type="button" className="icon-btn" aria-label="Dismiss message" onClick={() => dismiss(n.id)}>×</button>
          </div>
        ))}
      </div>
      <div role="alert">
        {notices.filter((n) => n.kind === 'error').map((n) => (
          <div key={n.id} className="notice error">
            <span className="notice-icon" aria-hidden="true">✕</span>
            <span><strong>Error: </strong>{n.text}</span>
            <button type="button" className="icon-btn" aria-label="Dismiss error" onClick={() => dismiss(n.id)}>×</button>
          </div>
        ))}
      </div>
    </div>
  );
}

const OUTCOME_ICONS: Record<Outcome, string> = { passed: '✓', failed: '✕', error: '!', skipped: '⤼', blocked: '⊘', cancelled: '■', notRun: '○' };

export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  return (
    <span className={`badge o-${outcome}`}>
      <span aria-hidden="true">{OUTCOME_ICONS[outcome]} </span>
      {OUTCOME_LABELS[outcome]}
    </span>
  );
}

export function Badge({ tone, children }: { tone: 'neutral' | 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={`badge t-${tone}`}>{children}</span>;
}

export function Help({ summary = 'What is this?', children }: { summary?: string; children: ReactNode }) {
  return (
    <details className="help">
      <summary>{summary}</summary>
      <div>{children}</div>
    </details>
  );
}

export function Card({ title, actions, children, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card" aria-labelledby={id}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2 id={id}>{title}</h2>}
          {actions && <div className="toolbar">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Scrollable container for wide content (code, tables) so the page itself never scrolls horizontally. */
export function ScrollRegion({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`scroll-region ${className}`} role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function Code({ label, children }: { label: string; children: string }) {
  return (
    <ScrollRegion label={label} className="code">
      <pre>{children || '(empty)'}</pre>
    </ScrollRegion>
  );
}
