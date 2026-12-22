/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { formatId, highestId, type IdPrefix } from '../../shared/ids.ts';

/**
 * Hands out readable ids (TC001, WF001, …) for one user. The last number used is kept in the browser's local storage
 * (it survives sign-out, unlike the Studio Library), and ids already in use are never handed out again.
 */
export function createIdAllocator(scope: string) {
  const key = `sts.ids.${scope}`;
  const read = (): Partial<Record<IdPrefix, number>> => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? '{}') as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<IdPrefix, number>>) : {};
    } catch {
      return {};
    }
  };
  return (prefix: IdPrefix, taken: Iterable<string | undefined> = []): string => {
    const counters = read();
    const n = Math.max(Number(counters[prefix]) || 0, highestId(taken, prefix)) + 1;
    try {
      window.localStorage.setItem(key, JSON.stringify({ ...counters, [prefix]: n }));
    } catch {
      // Storage disabled: ids stay unique among the cases open in this tab.
    }
    return formatId(prefix, n);
  };
}
