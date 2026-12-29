/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useState } from 'react';
import { useApp } from '../state.tsx';

const THEMES = [
  ['neon-console', 'Neon Console'],
  ['soothing-breeze', 'Soothing Breeze'],
  ['retro-dotmatrix', 'Retro Dotmatrix Printer Style'],
  ['vibrant-eco-tamed', 'Vibrant Eco (Tamed)'],
  ['light-flash', 'Light Flash Theme'],
  ['beach-feel', 'Beach Feel'],
] as const;
const STORAGE_KEY = 'sts.theme';

export function ThemePicker() {
  const { notify } = useApp();
  const [theme, setTheme] = useState('neon-console');
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const selected = saved && THEMES.some(([id]) => id === saved) ? saved : 'neon-console';
      setTheme(selected);
      document.documentElement.dataset.theme = selected;
      if (saved && saved !== selected) {
        notify('info', 'Your saved theme is no longer available. Neon Console is selected; choose another theme in the header.');
        localStorage.setItem(STORAGE_KEY, selected);
      }
    } catch {
      notify('warning', 'The theme preference could not be restored. Allow browser storage to remember your theme.');
    }
  }, [notify]);

  return (
    <label className="theme-picker">
      <span>Theme</span>
      <select value={theme} onChange={(e) => {
        const value = e.target.value;
        setTheme(value);
        document.documentElement.dataset.theme = value;
        try {
          localStorage.setItem(STORAGE_KEY, value);
        } catch {
          notify('warning', 'The theme is applied, but could not be saved. Allow browser storage to keep it after reloading.');
        }
      }}>
        {THEMES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}
