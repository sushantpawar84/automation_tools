/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ClassMatch, ClassPatterns, ClassSearch, ClassSearchResult, GenerationOptions, GenerationResult, Operation, Service } from '../../shared/types.ts';
import { classPatterns, sourceRoots } from './context.ts';
import { DEFAULT_DEEP_OPTIONS, deepGenerate, type DeepOptions } from './deepGenerator.ts';
import { displayPath, isInside, resolveUserPath } from './paths.ts';
import { ValidationError } from './store.ts';

interface SourceIndex {
  /** SOAP entry classes by lower-case class name. */
  processors: Map<string, string[]>;
  controllers: string[];
}

/** Indexes per (roots, naming patterns), shared by users with the same codebase; least recently used are evicted. */
const indexCache = new Map<string, { roots: string[]; index: Promise<SourceIndex> }>();
const MAX_INDEXES = 8;
const SKIP_DIRS = new Set(['node_modules', '.svn', '.git', 'build', 'dist', 'target', 'classes', 'bin', 'out']);
const MAX_SCANNED_FILES = 60_000;
const MAX_FILE_BYTES = 8_000_000;
const MAX_MATCHES = 25;

const lc = (s: string) => s.toLowerCase();
const matchesPattern = (base: string, prefix: string, suffix: string) => base.length > prefix.length + suffix.length && lc(base).startsWith(lc(prefix)) && lc(base).endsWith(lc(suffix));
/** Expected SOAP entry class for an operation, e.g. GetBalance → GetBalanceProcessor. */
export const soapClassName = (operation: string, p: ClassPatterns = classPatterns()) => `${p.soapPrefix}${operation}${p.soapSuffix}`;

async function walk(dir: string, onFile: (file: string) => boolean | void, depth = 0): Promise<boolean> {
  if (depth > 25) return true;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return true;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !(await walk(path.join(dir, e.name), onFile, depth + 1))) return false;
    } else if (e.isFile() && e.name.endsWith('.java')) {
      if (onFile(path.join(dir, e.name)) === false) return false;
    }
  }
  return true;
}

async function buildIndex(roots: string[], p: ClassPatterns): Promise<SourceIndex> {
  const processors = new Map<string, string[]>();
  const controllers: string[] = [];
  for (const r of roots) {
    await walk(r, (file) => {
      const base = path.basename(file, '.java');
      if (matchesPattern(base, p.soapPrefix, p.soapSuffix)) {
        const k = lc(base);
        processors.set(k, [...(processors.get(k) ?? []), file]);
      }
      if (matchesPattern(base, p.restPrefix, p.restSuffix)) controllers.push(file);
    });
  }
  return { processors, controllers };
}

export function sourceIndex(roots = sourceRoots(), patterns = classPatterns()): Promise<SourceIndex> {
  const key = `${roots.join('|')}#${patterns.soapPrefix}/${patterns.soapSuffix}/${patterns.restPrefix}/${patterns.restSuffix}`;
  let entry = indexCache.get(key);
  if (entry) indexCache.delete(key);
  else {
    entry = { roots, index: buildIndex(roots, patterns) };
    entry.index.catch(() => indexCache.delete(key));
    if (indexCache.size >= MAX_INDEXES) indexCache.delete(indexCache.keys().next().value!);
  }
  indexCache.set(key, entry);
  return entry.index;
}

/** Drops cached indexes whose roots overlap `dir` (after a codebase directory is linked again). */
export function invalidateSourceIndex(dir: string): void {
  for (const [key, e] of indexCache) if (e.roots.some((r) => isInside(r, dir) || isInside(dir, r))) indexCache.delete(key);
}

const rel = displayPath;
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

export function deepOptions(o?: GenerationOptions, signal?: AbortSignal): DeepOptions {
  const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
  return { maxDepth: clamp(o?.maxDepth, 1, 15, DEFAULT_DEEP_OPTIONS.maxDepth), maxCases: clamp(o?.maxCases, 1, 300, DEFAULT_DEEP_OPTIONS.maxCases), maxMethods: DEFAULT_DEEP_OPTIONS.maxMethods, signal };
}

function snippetLines(snippets: string[] | undefined): string[] {
  return (snippets ?? []).flatMap((s) => s.split(/\r?\n/)).map(norm).filter(Boolean);
}

// ---- REST handler lookup ---------------------------------------------------

interface Mapping {
  file: string;
  line: number;
  paths: string[];
  method: string;
}

const normalizePath = (p: string) =>
  p
    .replace(/\{([^}:]+)(:[^}]*)?\}/g, '{}')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();

function mappingsIn(file: string, lines: string[]): Mapping[] {
  const out: Mapping[] = [];
  lines.forEach((l, i) => {
    if (/^\s*(\/\/|\*)/.test(l)) return;
    const m = l.match(/@(Request|Get|Post|Put|Delete|Patch)Mapping\s*\((.*)\)/);
    if (!m) return;
    const values = [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    if (values.length === 0) return;
    const method = m[1] === 'Request' ? (m[2].match(/RequestMethod\.(\w+)/)?.[1] ?? 'GET') : m[1].toUpperCase();
    out.push({ file, line: i, paths: values.map(normalizePath), method });
  });
  return out;
}

async function controllerMappings(index: SourceIndex): Promise<Mapping[]> {
  const out: Mapping[] = [];
  for (const file of index.controllers) out.push(...mappingsIn(file, (await fs.readFile(file, 'utf8')).split(/\r?\n/)));
  return out;
}

function bestMappings(op: Operation, mappings: Mapping[]) {
  const resource = normalizePath(op.path ?? '');
  const method = (op.method ?? 'GET').toUpperCase();
  const matches = mappings
    .filter((m) => m.method === method)
    .flatMap((m) => m.paths.filter((p) => p && (resource === p || resource.endsWith(`/${p}`))).map((p) => ({ m, len: p.length })))
    .sort((x, y) => y.len - x.len);
  return matches.filter((x) => x.len === matches[0]?.len);
}

// ---- generation ------------------------------------------------------------

export async function generate(service: Service, operationIds: string[], options?: GenerationOptions, signal?: AbortSignal): Promise<GenerationResult[]> {
  const opts = deepOptions(options, signal);
  const index = await sourceIndex();
  const mappings = service.protocol === 'REST' ? await controllerMappings(index) : [];
  const out: GenerationResult[] = [];
  for (const id of operationIds) {
    signal?.throwIfAborted();
    const op = service.operations.find((o) => o.id === id);
    if (!op) continue;
    try {
      if (service.protocol === 'REST') {
        const best = bestMappings(op, mappings);
        if (!best.length) {
          out.push({ operationId: op.id, operationName: op.name, state: 'unmapped', message: `No controller mapping for ${op.method ?? 'GET'} ${op.path} was found. Use “Find the class” to point to the right controller, or check the REST class prefix/suffix on the Environments page.`, candidates: [] });
          continue;
        }
        const { m } = best[0];
        const notes = best.length > 1 ? [`${best.length} controller mappings match this path; ${rel(m.file)}:${m.line + 1} was used.`] : [];
        out.push(await deepGenerate(service, op, m.file, { anchorLine: m.line + 1 }, opts, notes));
      } else {
        const expected = soapClassName(op.name);
        const files = index.processors.get(lc(expected)) ?? [];
        if (files.length === 0) {
          out.push({ operationId: op.id, operationName: op.name, state: 'unmapped', message: `No ${expected}.java was found. Use “Find the class” to search by folder, class name or code snippet, or check the SOAP class prefix/suffix on the Environments page.`, candidates: [] });
          continue;
        }
        const file = files.find((f) => /webservice/i.test(f)) ?? files[0];
        const notes = files.length > 1 ? [`${files.length} classes named ${path.basename(file)} exist; ${rel(file)} was used.`] : [];
        out.push(await deepGenerate(service, op, file, {}, opts, notes));
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      out.push({ operationId: op.id, operationName: op.name, state: 'failed', message: (err as Error).message, candidates: [] });
    }
  }
  return out;
}

/** Generates for one operation from a class the user selected (optionally focusing on the method containing a snippet). */
export async function generateFromFile(service: Service, operationId: string, fileInput: string, snippets: string[] = [], options?: GenerationOptions, signal?: AbortSignal): Promise<GenerationResult> {
  const op = service.operations.find((o) => o.id === operationId);
  if (!op) throw new ValidationError('Operation not found in this service.');
  const file = resolveUserPath(fileInput);
  if (!file.endsWith('.java')) throw new ValidationError('Only .java files can be analysed.');
  const stat = await fs.stat(file).catch(() => undefined);
  if (!stat?.isFile()) throw new ValidationError(`File "${fileInput}" was not found.`);
  if (stat.size > MAX_FILE_BYTES) throw new ValidationError('The file is too large to analyse.');
  const opts = deepOptions(options, signal);
  const note = `Class chosen manually: ${rel(file)}. Confirm it implements ${service.protocol === 'REST' ? `${op.method ?? 'GET'} ${op.path}` : op.name}.`;
  if (service.protocol === 'REST') {
    const best = bestMappings(op, mappingsIn(file, (await fs.readFile(file, 'utf8')).split(/\r?\n/)));
    if (best.length) return deepGenerate(service, op, file, { anchorLine: best[0].m.line + 1 }, opts, [note]);
    if (!snippets.length) {
      return { operationId: op.id, operationName: op.name, state: 'noEvidence', message: `${rel(file)} has no mapping for ${op.method ?? 'GET'} ${op.path}. Add a code snippet from the handler method to locate it.`, candidates: [], file: rel(file) };
    }
  }
  return deepGenerate(service, op, file, {}, opts, [note], snippets);
}

/** Finds .java classes by folder, class-name fragment, exact class name and/or code snippets (all given criteria must match). */
export async function searchClasses(criteria: ClassSearch, signal?: AbortSignal): Promise<ClassSearchResult> {
  const rawFragments = (criteria.nameFragment ?? '').trim().split(/[\s,]+/).filter(Boolean);
  const fragments = rawFragments.map((f) => f.toLowerCase());
  const className = (criteria.className ?? '').trim().replace(/\.java$/i, '').toLowerCase();
  const snippets = snippetLines(criteria.snippets);
  if (!fragments.length && !className && !snippets.length) throw new ValidationError('Enter a class name, part of a class name or a code snippet to search for.');
  if (snippets.some((s) => s.length < 3)) throw new ValidationError('Code snippets must be at least 3 characters long.');

  let roots: string[];
  if (criteria.folder?.trim()) {
    const dir = resolveUserPath(criteria.folder);
    const st = await fs.stat(dir).catch(() => undefined);
    if (!st?.isDirectory()) throw new ValidationError(`Folder "${criteria.folder}" was not found.`);
    roots = [dir];
  } else roots = sourceRoots();

  const candidates: string[] = [];
  let scanned = 0;
  let truncated = false;
  for (const r of roots) {
    const complete = await walk(r, (file) => {
      if (signal?.aborted) return false;
      if (++scanned > MAX_SCANNED_FILES) {
        truncated = true;
        return false;
      }
      const base = path.basename(file, '.java').toLowerCase();
      if (className && base !== className) return;
      if (fragments.some((f) => !base.includes(f))) return;
      candidates.push(file);
    });
    if (!complete) break;
  }
  signal?.throwIfAborted();

  const patterns = classPatterns();
  const matches: ClassMatch[] = [];
  for (const file of candidates) {
    signal?.throwIfAborted();
    const reasons: string[] = [];
    let score = 0;
    const base = path.basename(file, '.java');
    if (className) {
      reasons.push('Exact class name');
      score += 100;
    }
    if (fragments.length) {
      reasons.push(`Name contains “${rawFragments.join('”, “')}”`);
      score += 40;
    }
    if (matchesPattern(base, patterns.soapPrefix, patterns.soapSuffix) || matchesPattern(base, patterns.restPrefix, patterns.restSuffix)) score += 5;
    const lines: ClassMatch['lines'] = [];
    if (snippets.length) {
      const st = await fs.stat(file).catch(() => undefined);
      if (!st || st.size > MAX_FILE_BYTES) continue;
      const text = (await fs.readFile(file, 'utf8')).split(/\r?\n/);
      const normalized = text.map(norm);
      let all = true;
      for (const s of snippets) {
        const idx = normalized.findIndex((l) => l.includes(s));
        if (idx < 0) {
          all = false;
          break;
        }
        lines.push({ line: idx + 1, text: text[idx].trim().slice(0, 200) });
      }
      if (!all) continue;
      reasons.push(`Contains ${snippets.length} code snippet(s)`);
      score += 30 * snippets.length;
    }
    matches.push({ file: rel(file), className: base, score, reasons, lines });
  }
  matches.sort((x, y) => y.score - x.score || x.file.localeCompare(y.file));
  return { matches: matches.slice(0, MAX_MATCHES), total: matches.length, scanned: Math.min(scanned, MAX_SCANNED_FILES), truncated, searchedIn: roots.map(rel) };
}
