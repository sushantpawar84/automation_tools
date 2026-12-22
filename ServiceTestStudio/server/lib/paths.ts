/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { promises as fs, realpathSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { currentContext, sourceRoots, workspaceRoot } from './context.ts';
import { ValidationError } from './store.ts';

/** The real location of a path (symbolic links and junctions resolved); the path itself when it does not exist yet. */
function real(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

/**
 * Resolves a folder/file typed by the user for searching or analysing code. It must lie inside the user's own
 * codebase directory (or the administrator's STS_SOURCE_ROOTS preset), so no other folder of the server can be read.
 * Relative paths are resolved against the workspace folder. Surrounding quotes (Windows "Copy as path") are removed.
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
  const roots = sourceRoots();
  const target = real(resolved);
  if (!roots.some((r) => isInside(target, real(r)))) {
    throw new ValidationError(`"${raw}" is outside your codebase directory${roots.length ? ` (${roots.join(', ')})` : ''}. Only folders and files inside it can be searched or analysed; change the codebase directory on the Environments page to use another one.`);
  }
  return resolved;
}

/**
 * Folders a user may link as codebase directory. Non-administrators (and administrators when STS_RESTRICT_FOLDERS=1)
 * are limited to STS_CODEBASE_ROOTS, STS_WORKSPACE_ROOT and STS_SOURCE_ROOTS; STS_RESTRICT_FOLDERS=0 lifts the limit.
 */
export function assertAllowedFolder(resolved: string, raw = resolved): void {
  if (!config.restrictFolders) return;
  if (currentContext()?.requesterIsAdmin && !config.restrictFoldersForAdmins) return;
  const allowed = [...config.codebaseRoots, config.baseWorkspaceRoot, ...config.envSourceRoots];
  const target = real(resolved);
  if (!allowed.some((r) => isInside(target, real(r)))) {
    throw new ValidationError(`"${raw}" is not inside a folder the administrator allows for codebases (${allowed.join(', ')}). Ask an administrator to add its parent folder to STS_CODEBASE_ROOTS.`);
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
