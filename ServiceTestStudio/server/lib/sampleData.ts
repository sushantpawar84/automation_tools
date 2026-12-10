/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { FieldConstraint } from './java/conditions.ts';

export interface SampleNote {
  field: string;
  value: string;
  note: string;
}

export interface SampleResult {
  body: string;
  path?: string;
  headers: Record<string, string>;
  variables: string[];
  notes: SampleNote[];
  unapplied: string[];
}

/** Fields whose values identify a real user, session or secret: supplied per environment as ${variables}. */
const VARIABLE_FIELDS = /^(session\w*|\w*token|ssokey|sso\w*|authtoken|cookie|userid|username|loginid|login|personid|customerid|homeid|partnerid|sponsorid|fiid|ceid|subscriberid|password|passwd|pwd|pin|passphrase|secret|apikey)$/i;

const SAMPLES: Array<[RegExp, (len?: number) => string]> = [
  [/(type|kind|category|mode|channel)$/i, () => 'DEFAULT'],
  [/^rquid$|uuid|guid|requestid|correlationid/i, () => randomUUID()],
  [/e-?mail/i, () => 'test.user@example.com'],
  [/phone|mobile|cell|fax/i, () => '4155550123'],
  [/zip|postal/i, () => '94105'],
  [/state(code)?$/i, () => 'CA'],
  [/country/i, () => 'US'],
  [/city|town/i, () => 'San Francisco'],
  [/(addr|street|line)\d*$/i, () => '100 Main St'],
  [/first.?name|fname/i, () => 'Test'],
  [/last.?name|lname|surname/i, () => 'User'],
  [/name/i, () => 'Test User'],
  [/date|dob|birth|dt$/i, () => '2026-12-01'],
  [/time(stamp)?$/i, () => '2026-12-01T10:00:00'],
  [/amount|amt|balance|fee|price|limit/i, () => '10.00'],
  [/currency|curcode/i, () => 'USD'],
  [/routing|aba/i, () => '021000021'],
  [/account.?(num|no|number)|acctnum/i, () => '000123456789'],
  [/ssn|taxid|tin$/i, () => '123456789'],
  [/(count|qty|quantity|num|number|seq|index|size|page)$/i, () => '1'],
  [/(id|key|code)$/i, () => '1001'],
  [/flag|enabled|active|indicator|^is[A-Z]|^has[A-Z]/, () => 'true'],
  [/type|kind|category|mode|channel/i, () => 'DEFAULT'],
  [/url|uri|link/i, () => 'https://example.com/test'],
  [/ip(address)?$/i, () => '192.0.2.10'],
  [/desc|description|comment|memo|note|message|reason/i, () => 'Sample test data'],
];

export function sampleValue(field: string): string {
  const leaf = field.split('/').pop()!.replace(/^[?#{]|}$/g, '');
  for (const [re, gen] of SAMPLES) if (re.test(leaf)) return gen();
  return `sample${leaf.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`;
}

/** Keeps values that look like enumerations/flags from the original example (likely valid codes). */
function keepOriginal(value: string): boolean {
  return /^(true|false|Y|N|YES|NO|[A-Z][A-Z0-9_]{0,15})$/.test(value.trim());
}

const leafName = (f: string) => f.split('/').pop()!.replace(/^[?#{]|}$/g, '');

// ---- XML -------------------------------------------------------------------

const XML_LEAF = /<((?:[\w.-]+:)?([\w.-]+))(\s[^<>]*?)?(?:\/>|>([^<]*)<\/\1>)/g;

function fillXml(body: string, notes: SampleNote[], variables: Set<string>): string {
  return body.replace(XML_LEAF, (m, qname: string, local: string, attrs: string | undefined, value: string | undefined) => {
    if (/^(Envelope|Header|Body)$/.test(local)) return m;
    const v = (value ?? '').trim();
    let next: string;
    if (VARIABLE_FIELDS.test(local)) {
      next = `\${${local}}`;
      variables.add(local);
      notes.push({ field: local, value: next, note: 'Environment-specific value (set it in Environments)' });
    } else if (v && v !== '?' && keepOriginal(v)) {
      next = v;
    } else {
      next = sampleValue(local);
      notes.push({ field: local, value: next, note: v && v !== '?' ? 'Replaced with synthetic sample data' : 'Generated sample value' });
    }
    return `<${qname}${attrs ?? ''}>${escapeXml(next)}</${qname}>`;
  });
}

function escapeXml(s: string): string {
  return s.startsWith('${') ? s : s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!);
}

function findXmlLeaf(body: string, field: string): RegExpExecArray | undefined {
  const name = leafName(field).toLowerCase();
  XML_LEAF.lastIndex = 0;
  for (let m = XML_LEAF.exec(body); m; m = XML_LEAF.exec(body)) if (m[2].toLowerCase() === name) return m;
  return undefined;
}

function setXml(body: string, field: string, value: string | null): string | undefined {
  const m = findXmlLeaf(body, field);
  if (!m) return undefined;
  const replacement = value === null ? '' : `<${m[1]}${m[3] ?? ''}>${escapeXml(value)}</${m[1]}>`;
  let out = body.slice(0, m.index) + replacement + body.slice(m.index + m[0].length);
  if (value === null) out = out.replace(/\n[ \t]*\n/g, '\n');
  return out;
}

function getXml(body: string, field: string): string | undefined {
  const m = findXmlLeaf(body, field);
  return m ? (m[4] ?? '') : undefined;
}

// ---- JSON ------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function fillJson(value: Json, path: string, notes: SampleNote[], variables: Set<string>): Json {
  if (Array.isArray(value)) return value.map((v, i) => fillJson(v, `${path}[${i}]`, notes, variables));
  if (value && typeof value === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== null && typeof v === 'object') out[k] = fillJson(v, k, notes, variables);
      else if (VARIABLE_FIELDS.test(k)) {
        out[k] = `\${${k}}`;
        variables.add(k);
        notes.push({ field: k, value: `\${${k}}`, note: 'Environment-specific value (set it in Environments)' });
      } else if (typeof v === 'boolean' || (typeof v === 'string' && keepOriginal(v))) out[k] = v;
      else if (typeof v === 'number') out[k] = v;
      else {
        out[k] = sampleValue(k);
        notes.push({ field: k, value: String(out[k]), note: 'Generated sample value' });
      }
    }
    return out;
  }
  return value;
}

function jsonParent(root: Json, field: string, create: boolean): { obj: Record<string, Json>; key: string } | undefined {
  const parts = field.split('/');
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    const k = Object.keys(cur).find((x) => x.toLowerCase() === parts[i].toLowerCase());
    if (!k) {
      if (!create) return undefined;
      (cur as Record<string, Json>)[lowerFirst(parts[i])] = {};
    }
    cur = (cur as Record<string, Json>)[k ?? lowerFirst(parts[i])];
  }
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
  const leaf = parts[parts.length - 1];
  const key = Object.keys(cur).find((x) => x.toLowerCase() === leaf.toLowerCase()) ?? (create ? lowerFirst(leaf) : undefined);
  return key ? { obj: cur as Record<string, Json>, key } : undefined;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// ---- constraint values -----------------------------------------------------

/** A value satisfying all constraints on one field (or null to omit it). */
function valueFor(field: string, cs: FieldConstraint[], base: string | undefined): { value: string | null; unapplied: string[] } {
  const unapplied: string[] = [];
  if (cs.some((c) => c.kind === 'null')) return { value: null, unapplied };
  if (cs.some((c) => c.kind === 'empty')) return { value: '', unapplied };
  let v = base && base !== '?' && !base.startsWith('${') ? base : sampleValue(field);
  const digits = /^\d+$/.test(v) || cs.some((c) => c.kind === 'digitsOnly');
  const fill = (n: number) => (digits ? '4155550123456789012345'.repeat(4).slice(0, n) : 'abcdefghijklmnopqrstuvwxyz'.repeat(4).slice(0, n));
  for (const c of cs) {
    switch (c.kind) {
      case 'notNull':
      case 'notEmpty':
        if (!v) v = sampleValue(field);
        break;
      case 'equals':
        if (c.value !== undefined) v = c.value.split('|')[0];
        else unapplied.push(c.description);
        break;
      case 'notEquals':
        if (c.value !== undefined && c.value.split('|').includes(v)) v = `${v}X`;
        break;
      case 'length': {
        const n = Number(c.value);
        if (!Number.isFinite(n)) {
          unapplied.push(c.description);
          break;
        }
        const target = c.op === '==' ? n : c.op === '!=' ? n + 1 : c.op === '>' ? n + 1 : c.op === '>=' ? n : c.op === '<' ? Math.max(0, n - 1) : Math.max(0, n);
        v = v.length >= target ? v.slice(0, target) : v + fill(target - v.length);
        break;
      }
      case 'charAt':
        if (c.index !== undefined && c.value !== undefined) {
          const ch = c.op === '==' ? c.value : c.value === '0' ? '5' : '0';
          const arr = v.padEnd(c.index + 1, digits ? '5' : 'a').split('');
          arr[c.index] = ch;
          v = arr.join('');
        }
        break;
      case 'startsWith':
        if (c.value !== undefined) v = c.value + v.slice(c.value.length);
        break;
      case 'notStartsWith':
        if (c.value !== undefined && v.startsWith(c.value)) v = (digits ? '5' : 'z') + v.slice(1);
        break;
      case 'contains':
        if (c.value !== undefined && !v.includes(c.value)) v += c.value;
        break;
      case 'notContains':
        if (c.value !== undefined) v = v.split(c.value).join('');
        break;
      case 'compare': {
        const n = Number(c.value);
        if (!Number.isFinite(n)) {
          unapplied.push(c.description);
          break;
        }
        const step = /\./.test(c.value ?? '') ? 0.01 : 1;
        const target = c.op === '>' ? n + step : c.op === '>=' ? n : c.op === '<' ? n - step : c.op === '<=' ? n : c.op === '==' ? n : n + step;
        v = String(step === 1 ? Math.round(target) : target.toFixed(2));
        break;
      }
      case 'bool':
        v = c.value ?? 'true';
        break;
      case 'digitsOnly':
        if (!/^\d+$/.test(v)) v = fill(Math.max(v.length, 1));
        break;
      case 'nonDigit':
        v = v.length >= 2 ? `${v.slice(0, -2)}ab` : 'ab';
        break;
      case 'pattern':
      case 'notPattern':
        unapplied.push(`${c.description} (regular expression: adjust the value manually)`);
        break;
      default:
        unapplied.push(c.description);
    }
  }
  return { value: v, unapplied };
}

/** True when constraints on the same field cannot all hold (e.g. "missing" and "provided"). */
export function contradictory(cs: FieldConstraint[]): boolean {
  const byField = new Map<string, FieldConstraint[]>();
  for (const c of cs) byField.set(c.field, [...(byField.get(c.field) ?? []), c]);
  for (const list of byField.values()) {
    const kinds = new Set(list.map((c) => c.kind));
    if ((kinds.has('null') || kinds.has('empty')) && (kinds.has('notNull') || kinds.has('notEmpty') || kinds.has('length') || kinds.has('equals') || kinds.has('charAt') || kinds.has('digitsOnly') || kinds.has('nonDigit'))) return true;
    if (kinds.has('digitsOnly') && kinds.has('nonDigit')) return true;
    const eq = list.filter((c) => c.kind === 'equals').map((c) => c.value);
    if (new Set(eq).size > 1) return true;
    const lens = list.filter((c) => c.kind === 'length');
    const exact = lens.filter((c) => c.op === '==').map((c) => c.value);
    if (new Set(exact).size > 1) return true;
    if (exact.length && lens.some((c) => c.op === '!=' && c.value === exact[0])) return true;
    const ne = list.filter((c) => c.kind === 'notEquals').flatMap((c) => (c.value ?? '').split('|'));
    if (eq.some((v) => v !== undefined && ne.includes(v))) return true;
  }
  return false;
}

/**
 * Fills the request with synthetic sample data, then applies the field constraints of a test case
 * (omit, blank, exact length, equals, boundary, …) so the request drives the intended branch.
 */
export function buildSample(body: string, constraints: FieldConstraint[], opts: { path?: string; headers?: Record<string, string> } = {}): SampleResult {
  const notes: SampleNote[] = [];
  const variables = new Set<string>();
  const unapplied: string[] = [];
  const headers = { ...(opts.headers ?? {}) };
  let path = opts.path;
  const trimmed = body.trim();
  const isJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  const isXml = trimmed.startsWith('<');
  let json: Json | undefined;
  let xml = body;
  if (isJson) {
    try {
      json = fillJson(JSON.parse(trimmed) as Json, '', notes, variables);
    } catch {
      json = undefined;
    }
  } else if (isXml) xml = fillXml(body, notes, variables);
  for (const m of (path ?? '').matchAll(/\{([^}]+)\}/g)) variables.add(m[1]);

  const byField = new Map<string, FieldConstraint[]>();
  for (const c of constraints) byField.set(c.field, [...(byField.get(c.field) ?? []), c]);
  for (const [field, cs] of byField) {
    if (field.startsWith('{')) {
      const name = field.slice(1, -1);
      const { value, unapplied: u } = valueFor(name, cs, undefined);
      unapplied.push(...u);
      path = (path ?? '').replace(`{${name}}`, encodeURIComponent(value ?? ''));
      notes.push({ field: `path ${name}`, value: value ?? '(empty)', note: cs.map((c) => c.description).join('; ') });
      variables.delete(name);
      continue;
    }
    if (field.startsWith('?')) {
      const name = field.slice(1);
      const { value, unapplied: u } = valueFor(name, cs, undefined);
      unapplied.push(...u);
      const [p, q] = (path ?? '').split('?');
      const params = new URLSearchParams(q ?? '');
      if (value === null) params.delete(name);
      else params.set(name, value);
      const qs = params.toString();
      path = qs ? `${p}?${qs}` : p;
      notes.push({ field: `query ${name}`, value: value ?? '(omitted)', note: cs.map((c) => c.description).join('; ') });
      continue;
    }
    if (field.startsWith('#')) {
      const name = field.slice(1);
      const { value, unapplied: u } = valueFor(name, cs, headers[name]);
      unapplied.push(...u);
      if (value === null) delete headers[name];
      else headers[name] = value;
      notes.push({ field: `header ${name}`, value: value ?? '(omitted)', note: cs.map((c) => c.description).join('; ') });
      continue;
    }
    if (json !== undefined) {
      const loc = jsonParent(json, field, true);
      if (!loc) {
        unapplied.push(`${cs.map((c) => c.description).join('; ')} (field not found in the request)`);
        continue;
      }
      const { value, unapplied: u } = valueFor(field, cs, typeof loc.obj[loc.key] === 'string' ? (loc.obj[loc.key] as string) : undefined);
      unapplied.push(...u);
      if (value === null) delete loc.obj[loc.key];
      else loc.obj[loc.key] = value;
      notes.push({ field, value: value ?? '(omitted)', note: cs.map((c) => c.description).join('; ') });
    } else if (isXml) {
      const { value, unapplied: u } = valueFor(field, cs, getXml(xml, field));
      unapplied.push(...u);
      const next = setXml(xml, field, value);
      if (next === undefined) {
        unapplied.push(`${cs.map((c) => c.description).join('; ')} (element <${leafName(field)}> not found in the request)`);
        continue;
      }
      xml = next;
      notes.push({ field, value: value ?? '(element removed)', note: cs.map((c) => c.description).join('; ') });
    } else unapplied.push(cs.map((c) => c.description).join('; '));
  }
  const out = json !== undefined ? JSON.stringify(json, null, 2) : xml;
  // Constraint notes replace generic notes for the same field.
  const constrained = new Set(constraints.map((c) => leafName(c.field).toLowerCase()));
  const finalNotes = notes.filter((n) => !(constrained.has(n.field.toLowerCase()) && /sample/i.test(n.note)));
  return { body: out, path, headers, variables: [...variables], notes: finalNotes, unapplied };
}
