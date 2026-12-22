/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { useApp, workflowDirty } from '../state.tsx';

/** File name of the UI script this tab is running (index-<hash>.js); absent in the development server. */
const loadedBuild = (): string | undefined =>
  [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map((s) => s.src.match(/assets\/(index-[\w-]+\.js)/)?.[1]).find(Boolean);

/**
 * A tab keeps running the UI it loaded until it is reloaded. When the studio has been updated in the meantime, this
 * banner asks the user to reload, so checks and messages are never those of an older version.
 */
export function UpdateBanner() {
  const { openWorkflow, unsavedCount } = useApp();
  const workflowUnsaved = workflowDirty(openWorkflow);
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    const mine = loadedBuild();
    if (!mine) return;
    const check = () =>
      void api.get<{ build?: string }>('/api/health').then((h) => setOutdated(!!h.build && h.build !== mine), () => undefined);
    check();
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, []);

  if (!outdated) return null;
  const unsaved = unsavedCount > 0 || workflowUnsaved;
  return (
    <div className="callout warn update-banner" role="alert">
      <strong>A new version of Service Test Studio is available.</strong>{' '}
      This page still runs the previous version, so checks and messages may be out of date. Reload the page to use the new version.
      {unsaved && <> Save your open test cases and workflow to a file first — unsaved workflow changes are lost on reload.</>}{' '}
      <button type="button" className="btn small primary" onClick={() => window.location.reload()}>Reload now</button>
    </div>
  );
}
