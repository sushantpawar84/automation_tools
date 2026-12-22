/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
/**
 * Leaf fields of a request body (XML elements without child elements, or JSON primitives), addressed by a readable
 * path such as "GetBalance/AccountId" or "transfer.amount". Used for test-data files, random data and run-time input.
 */

export interface RequestField {
  path: string;
  value: string;
  kind: 'xml' | 'json';
  /** JSON value type (JSON bodies only; null counts as text). */
  jsonType?: 'number' | 'boolean' | 'text';
}

const WRAPPERS = new Set(['Envelope', 'Body']);
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/?[A-Za-z_][^>]*>/g;

const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const escapeXml = (s: string) => s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!);

interface XmlLeaf {
  path: string;
  start: number;
  end: number;
  raw: string;
}

function xmlLeaves(body: string): XmlLeaf[] {
  const stack: Array<{ name: string; contentStart: number; hasChild: boolean }> = [];
  const leaves: Array<{ names: string[]; start: number; end: number }> = [];
  for (const m of body.matchAll(TOKEN)) {
    const tok = m[0];
    const at = m.index ?? 0;
    if (!tok.startsWith('<') || tok.startsWith('<!') || tok.startsWith('<?')) continue;
    if (tok.startsWith('</')) {
      const top = stack.pop();
      if (!top) return [];
      if (!top.hasChild) leaves.push({ names: [...stack.map((s) => s.name), top.name], start: top.contentStart, end: at });
      continue;
    }
    const name = tok.slice(1).match(/^[^\s/>]+/)?.[0].split(':').pop() ?? '';
    if (stack.length) stack[stack.length - 1].hasChild = true;
    if (!tok.endsWith('/>')) stack.push({ name, contentStart: at + tok.length, hasChild: false });
  }
  if (stack.length) return [];
  const paths = leaves.map((l) => l.names.filter((n, i) => !(WRAPPERS.has(n) && i < 2)).join('/'));
  const counts = new Map<string, number>();
  for (const p of paths) counts.set(p, (counts.get(p) ?? 0) + 1);
  const seen = new Map<string, number>();
  return leaves.map((l, i) => {
    const p = paths[i];
    const n = (seen.get(p) ?? 0) + 1;
    seen.set(p, n);
    return { path: (counts.get(p) ?? 0) > 1 ? `${p}[${n}]` : p, start: l.start, end: l.end, raw: body.slice(l.start, l.end) };
  });
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function jsonLeaves(value: Json, prefix: string, out: Array<{ path: string; value: Json }>): void {
  if (Array.isArray(value)) value.forEach((v, i) => jsonLeaves(v, `${prefix}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) jsonLeaves(v, prefix ? `${prefix}.${k}` : k, out);
  else if (prefix) out.push({ path: prefix, value });
}

function parseJson(body: string): Json | undefined {
  const t = body.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return undefined;
  try {
    return JSON.parse(t) as Json;
  } catch {
    return undefined;
  }
}

/** Every leaf field of the body; empty for bodies that are neither well-formed XML nor JSON. */
export function listFields(body: string): RequestField[] {
  const json = parseJson(body);
  if (json !== undefined) {
    const out: Array<{ path: string; value: Json }> = [];
    jsonLeaves(json, '', out);
    return out.map((l) => ({ path: l.path, value: l.value === null ? '' : String(l.value), kind: 'json', jsonType: typeof l.value === 'number' ? 'number' : typeof l.value === 'boolean' ? 'boolean' : 'text' }));
  }
  if (!body.trim().startsWith('<')) return [];
  return xmlLeaves(body).map((l) => ({ path: l.path, value: l.raw.includes('<![CDATA[') ? l.raw : unescapeXml(l.raw), kind: 'xml' }));
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function setJson(root: Json, path: string, value: string): boolean {
  const keys = path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let cur: Json = root;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const key: string | number = k.startsWith('[') ? Number(k.slice(1, -1)) : k;
    if (cur === null || typeof cur !== 'object') return false;
    // Only the object's own fields: never walk into or overwrite inherited properties (prototype pollution).
    if (typeof key === 'string' && FORBIDDEN_KEYS.has(key)) return false;
    const container = cur as Record<string | number, Json>;
    if (!Object.hasOwn(container, key)) return false;
    if (i === keys.length - 1) {
      const old = container[key];
      if (old !== null && typeof old === 'object') return false;
      container[key] = typeof old === 'number' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : typeof old === 'boolean' && /^(true|false)$/.test(value) ? value === 'true' : value;
      return true;
    }
    cur = container[key];
  }
  return false;
}

/** Writes values into the body by field path. Paths that do not exist are returned in `unknown`. */
export function applyFields(body: string, values: Record<string, string>): { body: string; unknown: string[] } {
  const entries = Object.entries(values);
  if (!entries.length) return { body, unknown: [] };
  const json = parseJson(body);
  if (json !== undefined) {
    const unknown = entries.filter(([p, v]) => !setJson(json, p, v)).map(([p]) => p);
    return { body: JSON.stringify(json, null, 2), unknown };
  }
  const leaves = xmlLeaves(body);
  const byPath = new Map(leaves.map((l) => [l.path, l]));
  const unknown = entries.filter(([p]) => !byPath.has(p)).map(([p]) => p);
  let out = body;
  for (const l of [...leaves].sort((a, b) => b.start - a.start)) {
    if (!Object.hasOwn(values, l.path)) continue;
    const v = values[l.path];
    out = out.slice(0, l.start) + (v.startsWith('<![CDATA[') ? v : escapeXml(v)) + out.slice(l.end);
  }
  return { body: out, unknown };
}

const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)];
const DIGITS = '0123456789';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';

/** A random value shaped like `value`: digits stay digits, letters keep their case, dates stay dates, flags and variables are kept. */
export function randomLike(value: string): string {
  const v = value.trim();
  if (/\$\{[^}]+\}/.test(v) || /^(true|false)$/i.test(v) || v.startsWith('<![CDATA[')) return value;
  if (v === '' || v === '?') return Array.from({ length: 8 }, () => pick(UPPER + DIGITS)).join('');
  const date = v.match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/);
  if (date) {
    const d = new Date(Date.UTC(2020, 0, 1) + Math.floor(Math.random() * 3650) * 86_400_000);
    return `${d.toISOString().slice(0, 10)}${date[4]}`;
  }
  const email = v.match(/^[^@\s]+@([^@\s]+)$/);
  if (email) return `user${Array.from({ length: 6 }, () => pick(DIGITS)).join('')}@${email[1]}`;
  return [...v]
    .map((c, i) => {
      if (/\d/.test(c)) return i === 0 && v.length > 1 && /^-?\d/.test(v) ? pick('123456789') : pick(DIGITS);
      if (/[A-Z]/.test(c)) return pick(UPPER);
      if (/[a-z]/.test(c)) return pick(LOWER);
      return c;
    })
    .join('');
}

/** Replaces every leaf value with random data of the same shape (see randomLike). */
export function randomizeBody(body: string): string {
  const fields = listFields(body);
  if (!fields.length) return body;
  return applyFields(body, Object.fromEntries(fields.map((f) => [f.path, randomLike(f.value)]))).body;
}
