/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { downloadText } from './api.ts';

/**
 * Test cases, workflows and test data are always saved to, and opened from, a location on the user's computer.
 * Chrome/Edge show native Open/Save dialogs (File System Access API); other browsers download the file and use a file input.
 */

/** Minimal typing for the File System Access API; not part of TypeScript's DOM library. */
export interface FileHandle {
  name: string;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  getFile?(): Promise<File>;
}

export type FileKind = 'testcases' | 'workflow' | 'testdata';

const TYPES: Record<FileKind, { description: string; accept: Record<string, string[]> }> = {
  testcases: { description: 'Test-case file', accept: { 'application/json': ['.json'] } },
  workflow: { description: 'Workflow file', accept: { 'application/json': ['.json'] } },
  testdata: { description: 'Test-data file', accept: { 'application/json': ['.json'] } },
};

type SavePicker = (options: { suggestedName?: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<FileHandle>;
type OpenPicker = (options: { multiple?: boolean; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<FileHandle[]>;
const w = () => window as unknown as { showSaveFilePicker?: SavePicker; showOpenFilePicker?: OpenPicker };

export const canPickLocation = () => typeof w().showSaveFilePicker === 'function';

const isAbort = (err: unknown) => (err as Error | undefined)?.name === 'AbortError';

/** "My tests.json" → "My tests" */
export const displayName = (fileName: string) => fileName.replace(/\.json$/i, '');

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'file';

export async function writeToHandle(handle: FileHandle, content: string): Promise<void> {
  const out = await handle.createWritable();
  await out.write(content);
  await out.close();
}

/**
 * Saves `content` to a location the user picks (or downloads it when the browser cannot show a Save dialog).
 * Resolves undefined when the user cancels.
 */
export async function saveToLocation(kind: FileKind, suggestedName: string, content: string): Promise<{ name: string; handle?: FileHandle } | undefined> {
  const picker = w().showSaveFilePicker;
  if (!picker) {
    const name = `${safeName(suggestedName)}.json`;
    downloadText(name, content);
    return { name };
  }
  let handle: FileHandle;
  try {
    handle = await picker({ suggestedName: `${safeName(suggestedName)}.json`, types: [TYPES[kind]] });
  } catch (err) {
    if (isAbort(err)) return undefined;
    throw err;
  }
  await writeToHandle(handle, content);
  return { name: handle.name, handle };
}

/** Lets the user choose a file to open; resolves undefined when cancelled. The handle (when available) allows saving back to the same file. */
export async function openFromLocation(kind: FileKind): Promise<{ name: string; text: string; handle?: FileHandle } | undefined> {
  const picker = w().showOpenFilePicker;
  if (picker) {
    let handles: FileHandle[];
    try {
      handles = await picker({ multiple: false, types: [TYPES[kind]] });
    } catch (err) {
      if (isAbort(err)) return undefined;
      throw err;
    }
    const handle = handles[0];
    const file = handle?.getFile ? await handle.getFile() : undefined;
    if (!handle || !file) return undefined;
    return { name: handle.name, text: await file.text(), handle };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : undefined);
    });
    input.addEventListener('cancel', () => resolve(undefined));
    input.click();
  });
}

/** Parses JSON from an opened file with a readable error. */
export function parseJsonFile(text: string, name: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`“${name}” is not a valid JSON file.`);
  }
}
