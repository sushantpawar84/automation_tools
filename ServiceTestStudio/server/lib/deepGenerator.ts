/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { Assertion, Evidence, GenerationResult, Operation, Service, TestCase } from '../../shared/types.ts';
import { sourceRoots } from './context.ts';
import { DeepAnalyzer, effectKey, type AnalyzedCase, type Effect } from './java/analyze.ts';
import type { FieldConstraint } from './java/conditions.ts';
import type { MethodDecl } from './java/parse.ts';
import { projectFor, type ClassRef } from './java/project.ts';
import { lineAt } from './java/source.ts';
import { ExceptionHttpResolver, StatusResolver } from './java/status.ts';
import { displayPath, isInside, sourceRootOf } from './paths.ts';
import { buildSample, contradictory } from './sampleData.ts';

export interface DeepOptions {
  maxDepth: number;
  maxCases: number;
  maxMethods: number;
  signal?: AbortSignal;
}

export const DEFAULT_DEEP_OPTIONS: DeepOptions = { maxDepth: 8, maxCases: 60, maxMethods: 200 };

const rel = displayPath;
const newId = () => randomUUID().slice(0, 8);
const assertion = (type: Assertion['type'], expected?: string, p?: string): Assertion => ({ id: newId(), type, expected, path: p });

/** Index over the user's source roots (or `baseRoots`), plus `extraRoot` when it is not already covered by them. */
export function javaProject(extraRoot?: string, baseRoots = sourceRoots()) {
  const roots = extraRoot && !baseRoots.some((r) => isInside(extraRoot, r)) ? [...baseRoots, extraRoot] : baseRoots;
  return projectFor(roots);
}

const resolvers = new WeakMap<object, { status: StatusResolver; exceptions: ExceptionHttpResolver }>();
function getResolvers(project: ReturnType<typeof javaProject>) {
  let r = resolvers.get(project);
  if (!r) {
    r = { status: new StatusResolver(project), exceptions: new ExceptionHttpResolver(project) };
    resolvers.set(project, r);
  }
  return r;
}

/** Picks the entry method: the one containing `anchorLine`, else a `process*` method taking the request, else the first public method. */
function pickEntry(ref: ClassRef, op: Operation, anchorLine?: number): MethodDecl | undefined {
  const withBody = ref.cls.methods.filter((m) => m.bodyStart >= 0);
  if (anchorLine !== undefined) {
    const containing = withBody.find((m) => m.line <= anchorLine && lineAt(ref.file.src, m.bodyEnd) >= anchorLine);
    if (containing) return containing;
    const after = withBody.filter((m) => m.line >= anchorLine).sort((a, b) => a.line - b.line)[0];
    if (after) return after;
  }
  const opName = op.name.replace(/\s*\(.*\)$/, '').toLowerCase();
  const process = withBody.filter((m) => /^process/i.test(m.name));
  return (
    process.find((m) => m.params.some((p) => p.type.toLowerCase().includes(opName))) ??
    process.find((m) => m.params.length >= 1) ??
    withBody.find((m) => m.name.toLowerCase() === opName) ??
    withBody.find((m) => /public/.test(ref.file.src.text.slice(ref.file.src.lineStarts[m.line - 1] ?? 0, m.bodyStart)))
  );
}

/** Request bindings for the entry method's parameters. */
function rootBindings(method: MethodDecl, protocol: 'SOAP' | 'REST'): Map<string, string> {
  const b = new Map<string, string>();
  for (const p of method.params) {
    const ann = p.annotations;
    if (protocol === 'REST') {
      const named = ann.match(/@\w+\s*\(\s*(?:value\s*=\s*|name\s*=\s*)?"([^"]+)"/)?.[1] ?? p.name;
      if (/@RequestBody/.test(ann)) b.set(p.name, '');
      else if (/@RequestParam/.test(ann)) b.set(p.name, `?${named}`);
      else if (/@PathVariable/.test(ann)) b.set(p.name, `{${named}}`);
      else if (/@RequestHeader/.test(ann)) b.set(p.name, `#${named}`);
    } else if (!/RequestContext|HttpServlet|Session|Context$|^(int|long|boolean|String)$/.test(p.type) && !b.size) b.set(p.name, '');
  }
  return b;
}

function effectLabel(e: Effect): string {
  switch (e.k) {
    case 'status':
      return `${e.label ?? e.constant.replace(/^CEBEAN_(ERROR_|INFO_)?/, '')}${e.code !== undefined ? ` (StatusCode ${e.code})` : ''}`;
    case 'fault':
      return `${e.exception}${e.httpStatus ? ` → HTTP ${e.httpStatus}` : ' (fault)'}`;
    case 'http':
      return `HTTP ${e.status}`;
    default:
      return 'normal response';
  }
}

type Observable = Extract<Effect, { k: 'status' | 'fault' | 'http' }>;

function observable(e: Effect | undefined): e is Observable {
  return !!e && (e.k === 'status' || e.k === 'fault' || e.k === 'http');
}

function isSuccess(e: Effect): e is Extract<Effect, { k: 'status' }> {
  return e.k === 'status' && (e.label !== undefined ? /^(INFO_)?SUCCESS$/i.test(e.label) : /SUCCESS/.test(e.constant));
}

function assertionsFor(e: Effect, protocol: 'SOAP' | 'REST', happy?: Effect): { assertions: Assertion[]; note?: string } {
  const target: Observable | undefined = observable(e) ? e : observable(happy) ? happy : undefined;
  if (protocol === 'SOAP') {
    if (!target) return { assertions: [assertion('statusCode', '200'), assertion('soapFaultAbsent')], note: 'No explicit outcome was found for this path; the normal response is expected.' };
    if (target.k === 'fault') return { assertions: [assertion('soapFaultPresent')] };
    if (target.k === 'status') {
      return target.code !== undefined
        ? { assertions: [assertion('soapFaultAbsent'), assertion('xmlElementEquals', target.code, 'StatusCode')], note: target === e ? undefined : `Expected to continue to the normal outcome (${effectLabel(target)}).` }
        : { assertions: [assertion('statusCode', '200'), assertion('soapFaultAbsent'), assertion('contains', target.constant.replace(/^CEBEAN_(ERROR_|INFO_)?/, ''))], note: `The numeric status code for ${target.constant} could not be resolved; confirm the response content.` };
    }
    return { assertions: [assertion('statusCode', target.status)] };
  }
  if (!target) return { assertions: [assertion('statusCode', '200')], note: 'No explicit outcome was found for this path; the normal response is expected.' };
  if (target.k === 'fault') return { assertions: [assertion('statusCode', target.httpStatus ?? '')], note: target.httpStatus ? undefined : `The HTTP status for ${target.exception} could not be resolved; enter it before running.` };
  if (target.k === 'status') return { assertions: [assertion('statusCode', '200'), ...(target.code !== undefined ? [assertion('contains', target.code)] : [])] };
  return { assertions: [assertion('statusCode', target.status)] };
}

interface Group {
  rep: AnalyzedCase;
  constraints: FieldConstraint[];
  sources: AnalyzedCase[];
}

function score(g: Group): number {
  const c = g.rep;
  let s = 0;
  if (observable(c.effect)) s += 100;
  if (g.constraints.length) s += 50;
  if (c.effect.k === 'status' && c.effect.code !== undefined) s += 20;
  if (c.kind === 'validation') s += 15;
  if (c.kind === 'catch') s -= 25;
  s -= c.depth * 3;
  s -= c.conds.reduce((n, x) => n + x.opaque.length, 0) * 4;
  return s;
}

function titleFor(g: Group): string {
  const c = g.rep;
  if (g.constraints.length) return [...new Set(g.constraints.map((k) => k.description))].slice(0, 3).join(', ');
  if (c.kind === 'catch') {
    const types = [...new Set(g.sources.map((s) => s.conds[s.conds.length - 1]?.text.replace(/ is thrown.*$/, '')))].slice(0, 2).join(' / ');
    return `${types} raised during processing`;
  }
  const last = c.conds.filter((x) => !/returns (true|false)$/.test(x.text)).pop();
  if (!last) return 'default path';
  const t = last.text.replace(/\s+/g, ' ').slice(0, 70);
  return last.truth ? `when ${t}` : `when not (${t})`;
}

/** Runs the deep analysis on an entry class and converts paths into evidence-linked draft test cases with sample data. */
export async function deepGenerate(
  service: Service,
  op: Operation,
  file: string,
  where: { anchorLine?: number },
  opts: DeepOptions,
  extraNotes: string[] = [],
  snippets: string[] = [],
): Promise<GenerationResult> {
  const base = { operationId: op.id, operationName: op.name, file: rel(file) };
  const project = javaProject(await sourceRootOf(file));
  await project.init();
  opts.signal?.throwIfAborted();
  const jf = await project.file(file);
  if (!jf || !jf.classes.length) return { ...base, state: 'failed', message: `${rel(file)} could not be parsed as Java.`, candidates: [] };
  let anchorLine = where.anchorLine;
  if (anchorLine === undefined && snippets.length) {
    const needle = snippets[0].replace(/\s+/g, ' ').trim().toLowerCase();
    const idx = jf.src.text.split(/\r?\n/).findIndex((l) => l.replace(/\s+/g, ' ').toLowerCase().includes(needle));
    if (idx >= 0) anchorLine = idx + 1;
  }
  let entry: { ref: ClassRef; method: MethodDecl } | undefined;
  for (const cls of jf.classes) {
    const ref = { file: jf, cls };
    const m = pickEntry(ref, op, anchorLine);
    if (m && (anchorLine === undefined || (m.line <= anchorLine + 40 && lineAt(jf.src, m.bodyEnd) >= anchorLine))) {
      entry = { ref, method: m };
      break;
    }
  }
  entry ??= (() => {
    const ref = { file: jf, cls: jf.classes[0] };
    const m = pickEntry(ref, op, anchorLine);
    return m ? { ref, method: m } : undefined;
  })();
  if (!entry) return { ...base, state: 'noEvidence', message: `No entry method was found in ${rel(file)}.`, candidates: [] };

  const { status, exceptions } = getResolvers(project);
  const analyzer = new DeepAnalyzer(project, status, exceptions, { ...opts, protocol: service.protocol });
  const started = Date.now();
  const result = await analyzer.analyse(entry.ref, entry.method, rootBindings(entry.method, service.protocol));

  const entryFile = entry.ref.file.src.file;
  const happy = result.cases
    .map((c) => ({ c, e: c.effect }))
    .filter((x): x is { c: AnalyzedCase; e: Extract<Effect, { k: 'status' }> } => isSuccess(x.e))
    .sort((a, b) => Number(a.e.file !== entryFile) - Number(b.e.file !== entryFile) || a.c.depth - b.c.depth || a.c.conds.length - b.c.conds.length)[0]?.e;
  // A success set by a nested processor (e.g. CEBEAN_INFO_SUCCESS → 0) is not what this operation returns when the
  // entry class reports its own success code (e.g. ResponseStatus.USR_0001); nested errors still pass through.
  const translated = new Map<AnalyzedCase, string>();
  const cases = result.cases.map((c) => {
    if (!happy || happy.file !== entryFile || !isSuccess(c.effect) || c.effect.file === entryFile || c.effect.code === happy.code) return c;
    const t: AnalyzedCase = { ...c, effect: happy };
    translated.set(t, `The nested ${effectLabel(c.effect)} at ${rel(c.effect.file)}:${c.effect.line} is reported by ${entry.ref.cls.name} as ${effectLabel(happy)}.`);
    return t;
  });

  // Keep paths with an observable outcome, or entry-level paths that constrain the request.
  const usable = cases.filter((c) => {
    if (c.effect.k === 'return' && c.frames.length > 1) return false;
    if (!observable(c.effect) && !(c.frames.length === 1 && c.conds.some((x) => x.constraints.length))) return false;
    return true;
  });
  const groups = new Map<string, Group>();
  let contradictions = 0;
  for (const c of usable) {
    const constraints = c.conds.flatMap((x) => x.constraints);
    if (contradictory(constraints)) {
      contradictions++;
      continue;
    }
    const constraintKey = [...new Set(constraints.map((k) => k.description))].sort().join('&');
    const lastOpaque = c.kind === 'catch' ? 'catch' : c.conds.filter((x) => !x.constraints.length).map((x) => `${x.file}:${x.line}:${x.truth}`).pop() ?? '';
    const key = `${effectKey(c.effect)}|${constraintKey}|${constraintKey ? '' : lastOpaque}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { rep: c, constraints, sources: [c] });
    else {
      g.sources.push(c);
      if (c.depth < g.rep.depth) g.rep = c;
    }
  }
  const ranked = [...groups.values()].sort((a, b) => score(b) - score(a));
  const selected = ranked.slice(0, Math.max(1, opts.maxCases - 1));

  const example = op.requests.find((r) => r.body.trim())?.body ?? '';
  const callLabel = (c: AnalyzedCase) => c.frames.map((f) => `${f.className}.${f.method}`);
  const statusNote = (e: Effect) => (e.k === 'status' && e.via ? [`${e.constant} → StatusCode ${e.code ?? '?'} (resolved via ${e.via}).`] : e.k === 'fault' && e.via ? [`HTTP status for ${e.exception} resolved via ${e.via}.`] : []);

  const toCase = (name: string, description: string, constraints: FieldConstraint[], effect: Effect, conds: AnalyzedCase['conds'], frames: string[], sources: AnalyzedCase[], tags: string[]): TestCase => {
    const sample = buildSample(example, constraints, { path: op.path });
    const { assertions, note } = assertionsFor(effect, service.protocol, happy);
    const preconditions = [...new Set(conds.flatMap((x) => x.opaque))].slice(0, 6).map((o) => `Requires backend/environment state: ${o}`);
    const extraSources = sources.length > 1 ? [`${sources.length} code paths lead to this outcome (e.g. ${[...new Set(sources.map((s) => s.conds[s.conds.length - 1]?.frame).filter(Boolean))].slice(0, 4).join(', ')}).`] : [];
    const evidence: Evidence[] = [
      ...conds.map((x) => ({ file: rel(x.file), line: x.line, snippet: x.snippet, note: `${x.truth ? 'Condition true' : 'Condition false'} in ${x.frame}${x.constraints.length ? ` → ${x.constraints.map((k) => k.description).join(', ')}` : ''}` })),
      ...(effect.k !== 'continue' && effect.k !== 'return' ? [{ file: rel(effect.file), line: effect.line, snippet: effect.snippet, note: `Outcome: ${effectLabel(effect)}` }] : []),
    ].slice(0, 12);
    const resolved = observable(effect) && (effect.k !== 'status' || effect.code !== undefined) && (effect.k !== 'fault' || service.protocol === 'SOAP' || !!effect.httpStatus);
    const confidence: 'high' | 'medium' | 'low' = resolved && preconditions.length === 0 && sample.unapplied.length === 0 ? 'high' : resolved && sample.unapplied.length === 0 ? 'medium' : 'low';
    return {
      id: newId(),
      name: `${op.name} – ${name}`.slice(0, 160),
      description,
      serviceId: service.id,
      operationId: op.id,
      enabled: true,
      status: 'draft',
      method: op.method,
      path: sample.path ?? op.path,
      headers: sample.headers,
      body: sample.body,
      assertions,
      extract: [],
      dependsOn: [],
      tags: ['generated', ...tags],
      evidence,
      generated: {
        confidence,
        assumptions: [...(note ? [note] : []), ...statusNote(effect), ...[...new Set(sources.map((s) => translated.get(s)).filter((t): t is string => !!t))].slice(0, 1), ...preconditions, ...sample.unapplied.map((u) => `Could not set automatically: ${u}`), ...extraSources, ...extraNotes],
        variables: sample.variables,
        sampleData: sample.notes,
        callPath: frames,
        conditions: conds.map((x) => (x.constraints.length ? x.constraints.map((k) => k.description).join(' and ') : `${x.truth ? '' : 'NOT '}${x.text.replace(/\s+/g, ' ')}`)),
      },
    };
  };

  const candidates: TestCase[] = [];
  candidates.push(
    toCase(
      `happy path${happy ? ` → ${effectLabel(happy)}` : ''}`,
      'Valid request with sample data; every validation passes and processing completes normally.',
      [],
      happy ?? { k: 'continue' },
      [],
      [`${entry.ref.cls.name}.${entry.method.name}`],
      [],
      ['positive', 'happy-path'],
    ),
  );
  for (const g of selected) {
    const c = g.rep;
    const outcome = effectLabel(c.effect);
    candidates.push(
      toCase(
        `${titleFor(g)} → ${outcome}`,
        `Path through ${callLabel(c).join(' → ')}: ${c.conds.length ? c.conds.map((x) => (x.constraints.length ? x.constraints.map((k) => k.description).join(' and ') : `${x.truth ? '' : 'NOT '}${x.text.replace(/\s+/g, ' ')}`)).join('; then ') : 'default path'}. Expected outcome: ${outcome}.`,
        g.constraints,
        c.effect,
        c.conds,
        callLabel(c),
        g.sources,
        [c.kind === 'catch' ? 'error-handling' : observable(c.effect) && /ERROR|FAULT|fault/.test(effectKey(c.effect)) ? 'negative' : 'branch', `depth-${c.depth}`],
      ),
    );
  }

  const s = result.stats;
  return {
    ...base,
    state: candidates.length > 1 ? 'generated' : 'noEvidence',
    message: `${candidates.length} case(s) from ${s.decisions} decision point(s) in ${s.methods} method(s) across ${s.files} file(s), ${s.maxDepthReached} layer(s) deep, starting at ${rel(file)}:${entry.method.line}.`,
    candidates,
    analysis: {
      entry: `${entry.ref.cls.name}.${entry.method.name}`,
      methods: s.methods,
      files: s.files,
      decisions: s.decisions,
      maxDepthReached: s.maxDepthReached,
      depthLimitHits: s.depthLimitHits,
      pathsFound: result.cases.length,
      pathsKept: selected.length + 1,
      pathsMerged: usable.length - groups.size - contradictions,
      internalDropped: analyzer.internalDropped,
      contradictions,
      truncated: s.truncated || ranked.length > selected.length,
      unresolved: s.unresolved,
      durationMs: Date.now() - started,
    },
  };
}
