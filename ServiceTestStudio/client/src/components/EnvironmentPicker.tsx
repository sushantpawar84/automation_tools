/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useRef, type ReactNode } from 'react';
import { useApp } from '../state.tsx';
import { Badge } from './ui.tsx';

interface Props {
  id: string;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  children?: ReactNode;
}

/**
 * The environment of a run, pre-selected with the default environment (or the first one) until the user chooses;
 * "★ Make default" makes the chosen environment the default for later runs.
 */
export function EnvironmentPicker({ id, value, onChange, disabled, children }: Props) {
  const { environments, defaultEnvironmentId, setDefaultEnvironment } = useApp();
  const chosen = useRef(false);
  const preferred = defaultEnvironmentId ?? environments[0]?.id ?? '';
  useEffect(() => {
    if (!chosen.current && value !== preferred) onChange(preferred);
  }, [preferred, value, onChange]);
  const isDefault = !!value && value === defaultEnvironmentId;

  return (
    <div className="field">
      <label htmlFor={id}>Environment</label>
      <div className="env-picker">
        <select id={id} value={value} disabled={disabled} onChange={(e) => { chosen.current = true; onChange(e.target.value); }}>
          <option value="">Service default endpoints</option>
          {environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {isDefault ? (
          <Badge tone="good">★ Default</Badge>
        ) : (
          value && <button type="button" className="btn small secondary" disabled={disabled} onClick={() => void setDefaultEnvironment(value)} title="Pre-select this one on the run pages from now on">★ Make default</button>
        )}
      </div>
      {children}
    </div>
  );
}
