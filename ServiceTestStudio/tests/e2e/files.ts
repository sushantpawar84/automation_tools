/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import type { Page } from '@playwright/test';

/**
 * Replaces the browser's native Open/Save dialogs (File System Access API) with in-memory files, so tests can
 * "save to a location" and "open from a location" without OS dialogs. State lives in the page and is lost on reload.
 */
export async function installFilePickers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Handle = { name: string; createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }>; getFile(): Promise<File> };
    const w = window as unknown as {
      __stsFiles: Record<string, string>;
      __stsOpenQueue: Array<{ name: string; text: string }>;
      __stsSaveAs?: string;
      __stsCancelNext?: boolean;
      showSaveFilePicker: (o: { suggestedName?: string }) => Promise<Handle>;
      showOpenFilePicker: () => Promise<Handle[]>;
    };
    w.__stsFiles = {};
    w.__stsOpenQueue = [];
    const handle = (name: string): Handle => ({
      name,
      createWritable: async () => {
        let buf = '';
        return { write: async (d: string) => void (buf += d), close: async () => void (w.__stsFiles[name] = buf) };
      },
      getFile: async () => new File([w.__stsFiles[name] ?? ''], name, { type: 'application/json' }),
    });
    const cancelled = () => {
      if (!w.__stsCancelNext) return false;
      w.__stsCancelNext = false;
      return true;
    };
    w.showSaveFilePicker = async ({ suggestedName }) => {
      if (cancelled()) throw new DOMException('The user aborted a request.', 'AbortError');
      const name = w.__stsSaveAs ?? suggestedName ?? 'file.json';
      w.__stsSaveAs = undefined;
      return handle(name);
    };
    w.showOpenFilePicker = async () => {
      const f = w.__stsOpenQueue.shift();
      if (!f || cancelled()) throw new DOMException('The user aborted a request.', 'AbortError');
      w.__stsFiles[f.name] = f.text;
      return [handle(f.name)];
    };
  });
}

/** The next "Open…" dialog returns this file. */
export async function queueOpen(page: Page, name: string, content: unknown): Promise<void> {
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
  await page.evaluate(([n, t]) => (window as unknown as { __stsOpenQueue: Array<{ name: string; text: string }> }).__stsOpenQueue.push({ name: n, text: t }), [name, text] as const);
}

/** The next "Save" dialog picks this file name (instead of the suggested one). */
export async function saveNextAs(page: Page, name: string): Promise<void> {
  await page.evaluate((n) => void ((window as unknown as { __stsSaveAs?: string }).__stsSaveAs = n), name);
}

/** The next Open/Save dialog is cancelled by the user. */
export async function cancelNextPicker(page: Page): Promise<void> {
  await page.evaluate(() => void ((window as unknown as { __stsCancelNext?: boolean }).__stsCancelNext = true));
}

/** Content of a file written through the Save dialog (parsed as JSON), or undefined. */
export async function savedFile<T = unknown>(page: Page, name: string): Promise<T | undefined> {
  const text = await page.evaluate((n) => (window as unknown as { __stsFiles: Record<string, string> }).__stsFiles[n], name);
  return text === undefined ? undefined : (JSON.parse(text) as T);
}

export async function savedNames(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys((window as unknown as { __stsFiles: Record<string, string> }).__stsFiles));
}
