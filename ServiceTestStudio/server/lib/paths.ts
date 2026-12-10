/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { workspaceRoot } from './context.ts';
import { ValidationError } from './store.ts';

/**
 * Resolves a folder/file typed by the user.
 * - Full paths (e.g. C:\repos\my-service\src) are accepted, so the studio can be installed outside the code repository.
 *   Administrators can set STS_RESTRICT_FOLDERS=true to limit them to the workspace folder.
 * - Relative paths are resolved against the workspace folder and may not climb out of it.
 * Surrounding quotes (as produced by Windows "Copy as path") are removed.
 */
export function resolveUserPath(input: string): string {
  const raw = input.trim().replace(/^["']|["']$/g, '').trim();
  if (!raw) throw new ValidationError('A path is required.');
  if (raw.includes('\0')) throw new ValidationError('Invalid path.');
  const absolute = path.isAbsolute(raw);
  const base = workspaceRoot();
  const resolved = path.resolve(base, raw);
  if (!absolute && !isInside(resolved, base)) {
    throw new ValidationError(`"${raw}" is outside the workspace folder (${base}). Enter a full path instead, e.g. C:\\path\\to\\project\\src.`);
  }
  assertAllowedFolder(resolved, raw);
  return resolved;
}

/** Enforces STS_RESTRICT_FOLDERS. */
export function assertAllowedFolder(resolved: string, raw = resolved): void {
  if (config.restrictFolders && !isInside(resolved, config.baseWorkspaceRoot)) {
    throw new ValidationError(`"${raw}" is outside the workspace folder (${config.baseWorkspaceRoot}); full paths elsewhere are disabled by the administrator.`);
  }
}

/** Path shown to users: relative to the workspace folder when inside it, otherwise the full path. */
export function displayPath(file: string): string {
  const r = path.relative(workspaceRoot(), file);
  return (r.startsWith('..') || path.isAbsolute(r) ? path.resolve(file) : r).split(path.sep).join('/');
}

/** True when `file` lies inside `dir`. */
export function isInside(file: string, dir: string): boolean {
  const r = path.relative(dir, file);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

/**
 * Source root of a Java file, derived from its package declaration
 * (…/src/com/acme/Foo.java with "package com.acme;" → …/src). Undefined when it cannot be derived.
 */
export async function sourceRootOf(file: string): Promise<string | undefined> {
  let head: string;
  try {
    const fh = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(16_384);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      head = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
  } catch {
    return undefined;
  }
  const pkg = head.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').match(/\bpackage\s+([\w.]+)\s*;/)?.[1];
  const dir = path.dirname(file);
  if (!pkg) return dir;
  const parts = pkg.split('.');
  const dirParts = dir.split(path.sep);
  const tail = dirParts.slice(-parts.length);
  if (tail.length !== parts.length || tail.some((p, i) => p !== parts[i])) return dir;
  return dirParts.slice(0, -parts.length).join(path.sep) || dir;
}
