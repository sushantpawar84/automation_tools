/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
/** Minimal typing for the File System Access API (Chrome/Edge); not part of TypeScript's DOM library. */
export interface SaveHandle {
  name: string;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

type Picker = (options: { suggestedName?: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<SaveHandle>;

export const canPickLocation = () => typeof (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker === 'function';

/** Opens the browser's native "Save as" dialog; resolves undefined when the user cancels. */
export async function pickSaveLocation(suggestedName: string): Promise<SaveHandle | undefined> {
  const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (!picker) return undefined;
  try {
    return await picker({ suggestedName: `${suggestedName}.json`, types: [{ description: 'Test-case file', accept: { 'application/json': ['.json'] } }] });
  } catch (err) {
    if ((err as Error).name === 'AbortError') return undefined;
    throw err;
  }
}

export async function writeToHandle(handle: SaveHandle, content: string): Promise<void> {
  const w = await handle.createWritable();
  await w.write(content);
  await w.close();
}

/** Library file name derived from a chosen file name ("My tests.json" → "My tests"). */
export function libraryNameFrom(fileName: string): string {
  const base = fileName.replace(/\.json$/i, '').replace(/[^A-Za-z0-9 _.-]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[^A-Za-z0-9]+/, '').slice(0, 80).trim();
  return base || 'test-cases';
}
