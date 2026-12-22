/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClassPatterns } from '../../shared/types.ts';
import { config } from '../config.ts';

export const DEFAULT_CLASS_PATTERNS: ClassPatterns = { soapPrefix: '', soapSuffix: 'Processor', restPrefix: '', restSuffix: 'Controller' };

/** The user whose data a request works on (the logged-in user, or the user an administrator acts for). */
export interface UserContext {
  userId: string;
  codebaseDir?: string;
  patterns: ClassPatterns;
  /** True when the signed-in user (not the user acted for) is an administrator. */
  requesterIsAdmin?: boolean;
}

const storage = new AsyncLocalStorage<UserContext>();

export function runAs<T>(ctx: UserContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentContext(): UserContext | undefined {
  return storage.getStore();
}

export function currentUserId(): string {
  const ctx = storage.getStore();
  if (!ctx) throw new Error('No user is associated with this operation.');
  return ctx.userId;
}

/** Source folders scanned by generation: the user's codebase directory, else the administrator preset (STS_SOURCE_ROOTS). */
export function sourceRoots(): string[] {
  const dir = storage.getStore()?.codebaseDir;
  return dir ? [dir] : config.envSourceRoots;
}

/** Base for relative paths typed in the UI (the codebase directory once linked). */
export function workspaceRoot(): string {
  return storage.getStore()?.codebaseDir ?? config.baseWorkspaceRoot;
}

export function classPatterns(): ClassPatterns {
  return storage.getStore()?.patterns ?? DEFAULT_CLASS_PATTERNS;
}
