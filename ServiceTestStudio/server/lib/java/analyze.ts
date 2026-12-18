/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { analyzeCondition, fieldOfExpr, type FieldConstraint } from './conditions.ts';
import { baseType, extractCalls, type Call, type MethodDecl, type Stmt } from './parse.ts';
import type { ClassRef, JavaProject } from './project.ts';
import { lineAt, lineText, stripParens } from './source.ts';
import { httpCode, type ExceptionHttpResolver, type StatusResolver } from './status.ts';

export interface Frame {
  className: string;
  method: string;
  file: string;
  line: number;
}

export interface PathCond {
  text: string;
  truth: boolean;
  file: string;
  line: number;
  snippet: string;
  frame: string;
  constraints: FieldConstraint[];
  opaque: string[];
}

export type Effect =
  /** `label` is the code's meaning when declared next to it (e.g. SUCCESS for ResponseStatus.USR_0001). */
  | { k: 'status'; constant: string; code?: string; via?: string; label?: string; file: string; line: number; snippet: string }
  | { k: 'fault'; exception: string; httpStatus?: string; via?: string; file: string; line: number; snippet: string }
  | { k: 'http'; status: string; file: string; line: number; snippet: string }
  | { k: 'return'; value: string; file: string; line: number; snippet: string }
  | { k: 'continue' };

export interface AnalyzedCase {
  conds: PathCond[];
  effect: Effect;
  frames: Frame[];
  kind: 'branch' | 'case' | 'catch' | 'validation' | 'default';
  depth: number;
}

export interface AnalysisStats {
  methods: number;
  files: number;
  decisions: number;
  maxDepthReached: number;
  depthLimitHits: number;
  unresolved: string[];
  truncated: boolean;
}

export interface AnalysisResult {
  cases: AnalyzedCase[];
  stats: AnalysisStats;
  entry: Frame;
}

export interface AnalysisOptions {
  maxDepth: number;
  maxMethods: number;
  maxCases: number;
  protocol: 'SOAP' | 'REST';
  /** Aborts the analysis (e.g. when the user stops generation). */
  signal?: AbortSignal;
}

interface CatchFrame {
  types: string[];
  name: string;
  body: Stmt[];
  ctx: Ctx;
  cont: Stmt[][];
}

interface Ctx {
  ref: ClassRef;
  method: MethodDecl;
  frames: Frame[];
  conds: PathCond[];
  bindings: Map<string, string>;
  types: Map<string, string>;
  literals: Map<string, string>;
  /** Local variables assigned from a method call (var → call expression), to explain and follow conditions on them. */
  origins: Map<string, string>;
  catches: CatchFrame[];
  depth: number;
}

const LOG_RECEIVER = /(^|\.)(log|logger|LOG|LOGGER|messageLog|mLog|logWrapper|EALLogWrapper|System\.out|System\.err)$|getMLog\(\)$/i;
const NOISE_CALLS = new Set(['println', 'printStackTrace', 'debug', 'info', 'warn', 'error', 'trace', 'isEnabled', 'isDebugEnabled', 'isInfoEnabled', 'equals', 'equalsIgnoreCase', 'hashCode', 'toString', 'trim', 'length', 'size', 'isEmpty', 'valueOf', 'append', 'add', 'put', 'get', 'contains', 'containsKey', 'format', 'parseInt', 'parseLong', 'substring', 'indexOf', 'startsWith', 'endsWith', 'charAt', 'toUpperCase', 'toLowerCase', 'split', 'replace', 'replaceAll', 'iterator', 'hasNext', 'next', 'close', 'remove', 'stream', 'map', 'collect', 'filter', 'lookup', 'narrow', 'create', 'getInstance', 'getAttribute', 'setAttribute', 'getSingleStatus', 'getStatus', 'getStatusDetail', 'writeObjToStream', 'getMLog', 'getProperty']);
/** Infrastructure whose internals are outcomes or plumbing, not business logic worth testing. */
const PLUMBING_RECEIVER = /(StatusMapper|StatusWrapper|ResponseUtil|CGlobal|CHomeStore|PortableRemoteObject|CCashEdgeProperty|messageLog|EALLog\w*|ServiceLogUtils|EAMLoggingUtils|WSException|WebServiceException)\b/;
const STATUS_CALL = /(getSingleStatus|getStatus|getInstance|setStatus\w*|addStatus|createStatus|buildStatus|setError\w*)\s*\(/;
const STATUS_CONST = /\b((?:[A-Z][\w]*\.)?(?:CEBEAN_[A-Z0-9_]+|StatusWrapper\s*\.\s*[A-Z][A-Z0-9_]+)|ResponseStatus\s*\.\s*[A-Z][A-Z0-9_]+)\b/;

export class DeepAnalyzer {
  private readonly project: JavaProject;
  private readonly status: StatusResolver;
  private readonly exceptions: ExceptionHttpResolver;
  private readonly opts: AnalysisOptions;
  private cases: AnalyzedCase[] = [];
  private seenCases = new Set<string>();
  private stack: string[] = [];
  private analysed = new Set<string>();
  private methodKeys = new Set<string>();
  private files = new Set<string>();
  private unresolved = new Map<string, number>();
  private decisions = 0;
  private maxDepthReached = 0;
  private depthLimitHits = 0;
  private truncated = false;
  private returnCollectors: Array<{ depth: number; baseConds: number }> = [];
  private passDepth = 1;
  private budgetHit = false;
  private totalMethods = 0;
  private depthLimitHitsThisPass = 0;
  /** Caller `if` statements whose boolean helper was expanded into concrete paths ("file:line"). */
  private propagatedAt = new Set<string>();
  private ticks = 0;
  internalDropped = 0;

  constructor(project: JavaProject, status: StatusResolver, exceptions: ExceptionHttpResolver, opts: AnalysisOptions) {
    this.project = project;
    this.status = status;
    this.exceptions = exceptions;
    this.opts = opts;
  }

  async analyse(ref: ClassRef, method: MethodDecl, rootBindings: Map<string, string>): Promise<AnalysisResult> {
    const entry: Frame = { className: ref.cls.name, method: method.name, file: ref.file.src.file, line: method.line };
    const key = `${ref.file.src.file}#${method.bodyStart}`;
    // Iterative deepening: every layer is fully analysed before the next, so the method budget is never
    // exhausted deep inside one call chain while shallower branches remain unexplored.
    for (let depth = 1; depth <= this.opts.maxDepth; depth++) {
      this.passDepth = depth;
      this.methodKeys = new Set([key]);
      this.analysed = new Set();
      this.stack = [key];
      this.budgetHit = false;
      const types = new Map(method.params.map((p) => [p.name, p.type] as [string, string]));
      const ctx: Ctx = { ref, method, frames: [entry], conds: [], bindings: new Map(rootBindings), types, literals: new Map(), origins: new Map(), catches: [], depth: 0 };
      this.files.add(ref.file.src.file);
      await this.walk(this.project.body(ref.file, method), ctx, []);
      this.totalMethods = Math.max(this.totalMethods, this.methodKeys.size);
      if (this.budgetHit) {
        this.truncated = true;
        break;
      }
      if (this.depthLimitHitsThisPass === 0) break;
      this.depthLimitHitsThisPass = 0;
    }
    const cases = this.cases.filter((c) => !(c.kind === 'branch' && this.propagatedAt.has(`${c.conds[c.conds.length - 1]?.file}:${c.conds[c.conds.length - 1]?.line}`)));
    return {
      cases,
      entry,
      stats: {
        methods: this.totalMethods,
        files: this.files.size,
        decisions: this.decisions,
        maxDepthReached: this.maxDepthReached,
        depthLimitHits: this.depthLimitHits,
        unresolved: [...this.unresolved.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k]) => k),
        truncated: this.truncated,
      },
    };
  }

  // ---- helpers ---------------------------------------------------------------

  private where(ctx: Ctx, pos: number) {
    const line = lineAt(ctx.ref.file.src, pos);
    return { file: ctx.ref.file.src.file, line, snippet: lineText(ctx.ref.file.src, line).slice(0, 220) };
  }

  private frameLabel(ctx: Ctx): string {
    return `${ctx.ref.cls.name}.${ctx.method.name}`;
  }

  private condCtx(ctx: Ctx) {
    return {
      fieldOf: (e: string) => fieldOfExpr(e, ctx.bindings),
      constValue: (e: string) => this.constValueSync(e, ctx),
    };
  }

  private constCache = new Map<string, string | undefined>();

  /** Resolves a constant from the current class (sync, best effort; other classes are pre-resolved via prefetchConstants). */
  private constValueSync(expr: string, ctx: Ctx): string | undefined {
    const name = expr.split('.').pop()!;
    if (!expr.includes('.')) {
      const f = ctx.ref.cls.fields.get(name);
      return f?.isConstant ? unquote(f.init) : undefined;
    }
    return this.constCache.get(expr);
  }

  private async prefetchConstants(text: string, ctx: Ctx): Promise<void> {
    for (const m of text.matchAll(/\b([A-Z][\w]*)\.([A-Z][A-Z0-9_]+)\b/g)) {
      const key = `${m[1]}.${m[2]}`;
      if (this.constCache.has(key)) continue;
      const ref = await this.project.resolveType(m[1], ctx.ref.file);
      const f = ref?.cls.fields.get(m[2]);
      this.constCache.set(key, f?.isConstant ? unquote(f.init) : undefined);
    }
  }

  private child(ctx: Ctx, cond?: PathCond): Ctx {
    return { ...ctx, conds: cond ? [...ctx.conds, cond] : ctx.conds, bindings: new Map(ctx.bindings), types: new Map(ctx.types), literals: new Map(ctx.literals), origins: new Map(ctx.origins) };
  }

  private emit(c: AnalyzedCase): void {
    const observable = c.effect.k === 'status' || c.effect.k === 'fault' || c.effect.k === 'http';
    const helperReturn = c.effect.k === 'return' && /^(true|false)$/.test(c.effect.value) && this.returnCollectors.length > 0;
    const constrained = c.conds.some((x) => x.constraints.length > 0);
    if (!observable && !helperReturn && !constrained && c.kind !== 'validation') {
      this.internalDropped++;
      return;
    }
    const key = `${c.conds.map((x) => `${x.file}:${x.line}:${x.truth}:${x.constraints.map((k) => k.description).join(',')}`).join('|')}=>${effectKey(c.effect)}`;
    if (this.seenCases.has(key)) return;
    this.seenCases.add(key);
    if (this.cases.length >= this.opts.maxCases * 25) {
      this.truncated = true;
      return;
    }
    this.cases.push(c);
  }

  private noteUnresolved(label: string) {
    this.unresolved.set(label, (this.unresolved.get(label) ?? 0) + 1);
  }

  // ---- statements -----------------------------------------------------------

  private async walk(stmts: Stmt[], ctx: Ctx, cont: Stmt[][]): Promise<void> {
    // Yield regularly so a disconnect (Stop button) is noticed even when every file is already cached.
    if (++this.ticks % 50 === 0) await new Promise((r) => setImmediate(r));
    this.opts.signal?.throwIfAborted();
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      const contHere = [stmts.slice(i + 1), ...cont];
      switch (s.k) {
        case 'expr':
          await this.prefetchConstants(s.text, ctx);
          this.track(s.text, ctx);
          for (const call of extractCalls(s.text)) await this.follow(call, ctx, contHere);
          break;
        case 'if':
          await this.decision(s, ctx, contHere);
          for (const v of assignedVars([...s.then, ...(s.else ?? [])])) ctx.literals.delete(v);
          break;
        case 'switch':
          await this.switchStmt(s, ctx, contHere);
          break;
        case 'loop': {
          const header = s.header.replace(/^\w+\s*\(|\)$/g, '');
          const each = header.match(/^(?:final\s+)?([\w.<>[\]]+)\s+(\w+)\s*:\s*(.+)$/);
          const loopCtx = this.child(ctx);
          if (each) loopCtx.types.set(each[2], each[1]);
          for (const call of extractCalls(s.header)) await this.follow(call, ctx, contHere);
          await this.walk(s.body, loopCtx, contHere);
          for (const v of assignedVars(s.body)) ctx.literals.delete(v);
          break;
        }
        case 'try': {
          if (s.resources) this.track(s.resources, ctx);
          const tryCtx = this.child(ctx);
          const frames: CatchFrame[] = s.catches.map((c) => ({ types: c.types, name: c.name, body: c.body, ctx, cont: contHere }));
          tryCtx.catches = [...ctx.catches, ...frames.slice().reverse()];
          await this.walk(s.body, tryCtx, [...(s.fin ? [s.fin] : []), ...contHere]);
          for (const c of s.catches) {
            const catchCtx = this.child(ctx);
            catchCtx.types.set(c.name, c.types[0] ?? 'Exception');
            const where = this.where(ctx, c.pos);
            const cond: PathCond = {
              text: `${c.types.join(' | ')} is thrown inside the try block`,
              truth: true,
              ...where,
              frame: this.frameLabel(ctx),
              constraints: [],
              opaque: [`${c.types.join(' | ')} raised (e.g. backend or data-access failure)`],
            };
            this.decisions++;
            const effect = await this.firstEffect(c.body, catchCtx, contHere, 0);
            if (effect.k !== 'continue') this.emit({ conds: [...ctx.conds, cond], effect, frames: ctx.frames, kind: 'catch', depth: ctx.depth });
            await this.walk(c.body, this.child(catchCtx, cond), contHere);
          }
          if (s.fin) await this.walk(s.fin, ctx, cont);
          for (const v of assignedVars(s.body)) ctx.literals.delete(v);
          break;
        }
        case 'block':
          await this.walk(s.body, ctx, contHere);
          break;
        case 'return':
        case 'throw':
          await this.prefetchConstants(s.expr, ctx);
          for (const call of extractCalls(s.expr)) await this.follow(call, ctx, contHere);
          if (s.k === 'return') this.collectFallthroughReturn(s.expr, ctx, s.pos);
          return;
        case 'jump':
          return;
      }
    }
  }

  /** Tracks declarations/assignments: types, field bindings and literal values. */
  private track(text: string, ctx: Ctx): void {
    const decl = text.match(/^(?:final\s+)?([A-Za-z_$][\w.$]*(?:<[^=;]*>)?(?:\[\])*)\s+([A-Za-z_$][\w$]*)\s*(?:=\s*([\s\S]+))?$/);
    const assign = text.match(/^([A-Za-z_$][\w$]*)\s*=(?!=)\s*([\s\S]+)$/);
    let name: string | undefined;
    let rhs: string | undefined;
    if (decl && !['return', 'throw', 'new', 'else'].includes(decl[1])) {
      ctx.types.set(decl[2], decl[1]);
      name = decl[2];
      rhs = decl[3];
    } else if (assign) {
      name = assign[1];
      rhs = assign[2];
    }
    if (!name) return;
    if (rhs === undefined) {
      ctx.bindings.delete(name);
      return;
    }
    const castType = rhs.match(/^\(\s*([A-Z][\w.<>]*)\s*\)/)?.[1];
    if (castType && !ctx.types.has(name)) ctx.types.set(name, castType);
    const newType = rhs.match(/^new\s+([A-Z][\w.<>]*)\s*\(/)?.[1];
    if (newType && (!ctx.types.get(name) || /^(Object|var)$/.test(ctx.types.get(name)!))) ctx.types.set(name, newType);
    const f = fieldOfExpr(rhs, ctx.bindings);
    if (f !== undefined) ctx.bindings.set(name, f);
    else ctx.bindings.delete(name);
    const lit = rhs.trim().match(/^(true|false|null|-?\d+|"[^"]*")$/)?.[1];
    if (lit !== undefined) ctx.literals.set(name, lit);
    else ctx.literals.delete(name);
    const r = stripParens(rhs.trim());
    if (/\)\s*$/.test(r) && !/^new\s/.test(r) && extractCalls(r).length) ctx.origins.set(name, r.replace(/\s+/g, ' ').slice(0, 160));
    else ctx.origins.delete(name);
  }

  // ---- decisions ------------------------------------------------------------

  private async decision(s: Extract<Stmt, { k: 'if' }>, ctx: Ctx, contHere: Stmt[][]): Promise<void> {
    // Logging guards are not business decisions.
    if (/\b(isEnabled|isDebugEnabled|isInfoEnabled|isTraceEnabled|isWarnEnabled|isLoggable)\s*\(/.test(s.cond)) {
      await this.walk(s.then, ctx, contHere);
      if (s.else) await this.walk(s.else, ctx, contHere);
      return;
    }
    this.decisions++;
    await this.prefetchConstants(s.cond, ctx);
    const where = this.where(ctx, s.pos);
    // A bare boolean variable assigned from a call ("ok = svc.check(x); if (!ok)") is treated like the call itself.
    const bare = stripParens(s.cond).match(/^(!\s*)?([A-Za-z_$][\w$]*)$/);
    const origin = bare ? ctx.origins.get(bare[2]) : undefined;
    const single = singleCall(s.cond) ?? (origin ? withNegation(singleCall(origin), !!bare?.[1]) : undefined);
    const displayCond = origin ? `${bare?.[1] ? '!' : ''}${origin}` : s.cond;
    const propagated = new Set<boolean>();

    if (single) {
      // Boolean helper used directly as the condition: follow its return paths to the deepest layer.
      const paths = await this.returnPaths(single.call, ctx, contHere);
      if (paths.length) this.propagatedAt.add(`${where.file}:${where.line}`);
      for (const p of paths) {
        const value = p.value === 'true';
        const callerTruth = single.negated ? !value : value;
        const body = callerTruth ? s.then : (s.else ?? []);
        const armCond: PathCond = {
          text: `${single.call.name}(…) returns ${p.value}`,
          truth: true,
          ...where,
          frame: this.frameLabel(ctx),
          constraints: [],
          opaque: [],
        };
        const effect = await this.firstEffect(body, this.child(ctx, armCond), contHere, 0);
        this.emit({ conds: [...ctx.conds, ...p.conds, armCond], effect, frames: ctx.frames, kind: 'validation', depth: ctx.depth + 1 });
        propagated.add(callerTruth);
      }
    } else {
      for (const call of extractCalls(s.cond)) await this.follow(call, ctx, contHere);
    }

    for (const truth of [true, false]) {
      const body = truth ? s.then : (s.else ?? []);
      const ca = analyzeCondition(s.cond, truth, this.condCtx(ctx));
      const cond: PathCond = {
        text: displayCond,
        truth,
        ...where,
        frame: this.frameLabel(ctx),
        constraints: ca.constraints,
        opaque: origin ? [`${truth ? '' : 'NOT '}${origin}`] : ca.opaque,
      };
      const armCtx = this.child(ctx, cond);
      if (!propagated.has(truth)) {
        const effect = await this.firstEffect(body, armCtx, contHere, 0);
        this.emit({ conds: armCtx.conds, effect, frames: ctx.frames, kind: 'branch', depth: ctx.depth });
      }
      await this.walk(body, armCtx, contHere);
    }
  }

  private async switchStmt(s: Extract<Stmt, { k: 'switch' }>, ctx: Ctx, contHere: Stmt[][]): Promise<void> {
    await this.prefetchConstants(s.expr, ctx);
    for (const call of extractCalls(s.expr)) await this.follow(call, ctx, contHere);
    const others = s.groups.flatMap((g) => g.labels).filter((l) => l !== 'default');
    for (const g of s.groups) {
      this.decisions++;
      const where = this.where(ctx, g.pos);
      const isDefault = g.labels.includes('default');
      const text = isDefault ? `${s.expr} is none of ${others.join(', ') || 'the listed values'}` : `${s.expr} == ${g.labels.join(' or ')}`;
      const constraints: FieldConstraint[] = [];
      const field = fieldOfExpr(s.expr, ctx.bindings);
      if (field !== undefined) {
        if (isDefault) constraints.push({ field, kind: 'notEquals', value: others.map((o) => this.constValueSync(o, ctx) ?? o.replace(/^"|"$/g, '')).join('|'), description: `${field} is not one of ${others.join(', ')}` });
        else {
          const v = this.constValueSync(g.labels[0], ctx) ?? g.labels[0].replace(/^"|"$/g, '');
          constraints.push({ field, kind: 'equals', value: v, description: `${field} = "${v}"` });
        }
      }
      const cond: PathCond = { text, truth: true, ...where, frame: this.frameLabel(ctx), constraints, opaque: field === undefined ? [text] : [] };
      const armCtx = this.child(ctx, cond);
      const effect = await this.firstEffect(g.body, armCtx, contHere, 0);
      this.emit({ conds: armCtx.conds, effect, frames: ctx.frames, kind: isDefault ? 'default' : 'case', depth: ctx.depth });
      await this.walk(g.body, armCtx, contHere);
    }
  }

  // ---- calls ----------------------------------------------------------------

  private async follow(call: Call, ctx: Ctx, _cont: Stmt[][], collectReturns = false): Promise<boolean> {
    if (call.isNew || NOISE_CALLS.has(call.name) || (call.receiver && (LOG_RECEIVER.test(call.receiver) || PLUMBING_RECEIVER.test(call.receiver)))) return false;
    if (this.methodKeys.size >= this.opts.maxMethods) {
      this.budgetHit = true;
      return false;
    }
    if (ctx.depth + 1 > this.passDepth) {
      if (this.passDepth >= this.opts.maxDepth) this.depthLimitHits++;
      this.depthLimitHitsThisPass++;
      return false;
    }
    const targets = await this.resolveCall(call, ctx);
    if (!targets.length) {
      if (call.receiver || !/^(get|set|is)[A-Z]/.test(call.name)) this.noteUnresolved(`${call.receiver ? `${call.receiver}.` : ''}${call.name}()`);
      return false;
    }
    let followed = false;
    for (const t of targets.slice(0, 2)) {
      if (t.method.bodyStart < 0) continue;
      const key = `${t.ref.file.src.file}#${t.method.bodyStart}`;
      if (this.stack.includes(key)) continue;
      const body = this.project.body(t.ref.file, t.method);
      // Plain accessors carry no decisions; skip them without spending the analysis budget.
      if (/^(get|set|is)[A-Z]/.test(t.method.name) && body.length <= 2 && body.every((s) => s.k === 'expr' || s.k === 'return')) continue;
      const bindings = new Map<string, string>();
      const literals = new Map<string, string>();
      t.method.params.forEach((p, i) => {
        const arg = call.args[i];
        if (arg === undefined) return;
        const f = fieldOfExpr(arg, ctx.bindings);
        if (f !== undefined) bindings.set(p.name, f);
        const lit = arg.trim().match(/^(true|false|null|-?\d+|"[^"]*")$/)?.[1] ?? ctx.literals.get(arg.trim());
        if (lit !== undefined) literals.set(p.name, lit);
      });
      // Re-analysing the same method with the same request bindings would only duplicate cases.
      const sig = `${key}|${[...bindings].map(([k, v]) => `${k}=${v}`).join(',')}|${collectReturns ? 'ret' : ''}`;
      if (this.analysed.has(sig)) continue;
      this.analysed.add(sig);
      this.methodKeys.add(key);
      this.files.add(t.ref.file.src.file);
      const frame: Frame = { className: t.ref.cls.name, method: t.method.name, file: t.ref.file.src.file, line: t.method.line };
      const calleeCtx: Ctx = {
        ref: t.ref,
        method: t.method,
        frames: [...ctx.frames, frame],
        conds: ctx.conds,
        bindings,
        types: new Map(t.method.params.map((p) => [p.name, p.type] as [string, string])),
        literals,
        origins: new Map(),
        catches: ctx.catches,
        depth: ctx.depth + 1,
      };
      this.maxDepthReached = Math.max(this.maxDepthReached, calleeCtx.depth);
      if (collectReturns) this.returnCollectors.push({ depth: calleeCtx.frames.length, baseConds: ctx.conds.length });
      this.stack.push(key);
      await this.walk(body, calleeCtx, []);
      this.stack.pop();
      if (collectReturns) this.returnCollectors.pop();
      followed = true;
    }
    return followed;
  }

  /** Return paths (with literal boolean values) of a helper called directly in a condition. */
  private async returnPaths(call: Call, ctx: Ctx, cont: Stmt[][]): Promise<Array<{ conds: PathCond[]; value: string }>> {
    const paths: Array<{ conds: PathCond[]; value: string }> = [];
    const before = this.cases.length;
    await this.follow(call, ctx, cont, true);    // Return-valued cases inside the helper become caller-level paths; other cases stay as they are.
    const fresh = this.cases.splice(before);
    const offset = ctx.conds.length;
    for (const c of fresh) {
      if (c.effect.k === 'return' && /^(true|false)$/.test(c.effect.value) && c.frames.length === ctx.frames.length + 1) {
        paths.push({ conds: c.conds.slice(offset), value: c.effect.value });
      } else this.cases.push(c);
    }
    return paths;
  }

  private collectFallthroughReturn(expr: string, ctx: Ctx, pos: number) {
    const top = this.returnCollectors[this.returnCollectors.length - 1];
    if (!top || top.depth !== ctx.frames.length || ctx.conds.length !== top.baseConds) return;
    const v = literalValue(expr, ctx);
    if (v === 'true' || v === 'false') {
      const where = this.where(ctx, pos);
      this.emit({ conds: [...ctx.conds], effect: { k: 'return', value: v, ...where }, frames: ctx.frames, kind: 'default', depth: ctx.depth });
    }
  }

  private async typeOf(expr: string, ctx: Ctx, guard = 0): Promise<{ type: string; ref?: ClassRef } | undefined> {
    if (guard > 6) return undefined;
    const e = stripParens(expr.trim());
    const cast = e.match(/^\(\s*([A-Z][\w.<>[\]]*)\s*\)\s*[\s\S]+$/);
    if (cast) return { type: cast[1] };
    if (e === 'this') return { type: ctx.ref.cls.name, ref: ctx.ref };
    const local = ctx.types.get(e);
    if (local) return { type: local };
    const thisField = e.match(/^this\.(\w+)$/)?.[1] ?? (/^[a-z_$][\w$]*$/.test(e) ? e : undefined);
    if (thisField) {
      const f = await this.project.findField(ctx.ref, thisField);
      if (f) return { type: f.type, ref: await this.project.resolveType(f.type, f.ref.file) };
      return undefined;
    }
    if (/^[A-Z][\w$]*(\.[A-Z][\w$]*)*$/.test(e)) return { type: e };
    if (/^[a-z][\w]*(\.[a-z][\w]*)+\.[A-Z]\w*$/.test(e)) return { type: e };
    const newE = e.match(/^new\s+([A-Z][\w.]*)\s*(<[^>]*>)?\s*\(/);
    if (newE) return { type: newE[1] };
    // Chained call: receiver.method(args)
    const calls = extractCalls(e);
    const last = calls.find((c) => e.trimEnd().endsWith(')') && e.lastIndexOf(c.name) === c.offset);
    if (last) {
      const targets = await this.resolveCall(last, ctx, guard + 1);
      const t = targets[0];
      if (t) {
        const rt = baseType(t.method.returnType);
        if (rt && rt !== 'void') return { type: rt, ref: await this.project.resolveType(rt, t.ref.file) };
      }
    }
    const fieldAccess = e.match(/^(.*)\.([a-z_$][\w$]*)$/);
    if (fieldAccess) {
      const owner = await this.typeOf(fieldAccess[1], ctx, guard + 1);
      const ownerRef = owner?.ref ?? (owner ? await this.project.resolveType(owner.type, ctx.ref.file) : undefined);
      if (ownerRef) {
        const f = await this.project.findField(ownerRef, fieldAccess[2]);
        if (f) return { type: f.type, ref: await this.project.resolveType(f.type, f.ref.file) };
      }
    }
    return undefined;
  }

  private async resolveCall(call: Call, ctx: Ctx, guard = 0): Promise<Array<{ ref: ClassRef; method: MethodDecl }>> {
    let owner: ClassRef | undefined;
    if (!call.receiver || call.receiver === 'this') owner = ctx.ref;
    else if (call.receiver === 'super') owner = ctx.ref.cls.extends ? await this.project.resolveType(ctx.ref.cls.extends, ctx.ref.file) : undefined;
    else {
      const t = await this.typeOf(call.receiver, ctx, guard);
      if (!t) return [];
      owner = t.ref ?? (await this.project.resolveType(t.type, ctx.ref.file));
    }
    if (!owner) return [];
    let found = await this.project.findMethods(owner, call.name, call.args.length);
    if (!found.length && owner === ctx.ref && ctx.ref.cls.outer) {
      const outer = await this.project.resolveType(ctx.ref.cls.outer, ctx.ref.file);
      if (outer) found = await this.project.findMethods(outer, call.name, call.args.length);
    }
    if (found.length && found.every((f) => f.method.bodyStart < 0)) {
      // Interface or abstract method: analyse the implementation(s), e.g. an EJB bean behind its remote interface.
      const impls = await this.project.implementations(found[0].ref);
      const out: Array<{ ref: ClassRef; method: MethodDecl }> = [];
      for (const impl of impls) out.push(...(await this.project.findMethods(impl, call.name, call.args.length)).filter((m) => m.method.bodyStart >= 0));
      return out;
    }
    return found;
  }

  // ---- effects --------------------------------------------------------------

  /** The first observable outcome when executing `stmts` and then the continuations. */
  private async firstEffect(stmts: Stmt[], ctx: Ctx, cont: Stmt[][], guard: number): Promise<Effect> {
    if (guard > 4) return { k: 'continue' };
    const literals = new Map(ctx.literals);
    const lists = [stmts, ...cont];
    let scanned = 0;
    // Set once we pass a conditional statement that may itself return/throw: a later `return` is then not certain.
    let uncertain = false;
    for (const list of lists) {
      for (const s of list) {
        if (++scanned > 400) return { k: 'continue' };
        if (s.k === 'expr') {
          const st = await this.statusEffect(s.text, ctx, s.pos);
          if (st) return st;
          const http = this.httpEffect(s.text, ctx, s.pos);
          if (http) return http;
          const assign = s.text.match(/^(?:[\w.<>[\]]+\s+)?([A-Za-z_$][\w$]*)\s*=(?!=)\s*(.+)$/s);
          if (assign) {
            const lit = assign[2].trim().match(/^(true|false|null|-?\d+|"[^"]*")$/)?.[1];
            if (lit !== undefined) literals.set(assign[1], lit);
            else literals.delete(assign[1]);
          }
        } else if (s.k === 'throw') {
          return this.throwEffect(s.expr, ctx, s.pos, guard);
        } else if (s.k === 'return') {
          const st = await this.statusEffect(s.expr, ctx, s.pos);
          if (st) return st;
          const http = this.httpEffect(s.expr, ctx, s.pos);
          if (http) return http;
          if (uncertain) return { k: 'continue' };
          const value = literalValue(s.expr, { ...ctx, literals });
          return { k: 'return', value: value ?? s.expr.slice(0, 120), ...this.where(ctx, s.pos) };
        } else if (s.k === 'jump') {
          return { k: 'continue' };
        } else if (s.k === 'block') {
          const inner = await this.firstEffect(s.body, { ...ctx, literals }, [], guard + 1);
          if (inner.k !== 'continue') return inner;
        } else if (s.k === 'try') {
          const inner = await this.firstEffect(s.body, { ...ctx, literals }, [], guard + 1);
          if (inner.k !== 'continue') return inner;
          for (const v of assignedVars([s])) literals.delete(v);
        } else {
          // if/switch/loop are conditional: their arms are separate cases, so scanning continues after them,
          // but any variable they may assign is no longer known.
          for (const v of assignedVars([s])) literals.delete(v);
          if (mayExit(s)) uncertain = true;
        }
      }
    }
    return { k: 'continue' };
  }

  private async statusEffect(text: string, ctx: Ctx, pos: number): Promise<Effect | undefined> {
    if (!STATUS_CALL.test(text) && !/status/i.test(text)) return undefined;
    const m = text.match(STATUS_CONST);
    if (!m) return undefined;
    const constant = m[1].replace(/\s+/g, '');
    const { code, via, label } = await this.status.codeFor(constant, ctx.ref.file);
    return { k: 'status', constant: constant.split('.').pop()!, code, via, label, ...this.where(ctx, pos) };
  }

  private httpEffect(text: string, ctx: Ctx, pos: number): Effect | undefined {
    if (this.opts.protocol !== 'REST') return undefined;
    const m = text.match(/(?:new\s+ResponseEntity|ResponseEntity\s*\.\s*status|setStatus)\s*[<(][\s\S]*?(HttpStatus\.\w+|HttpServletResponse\.SC_\w+|\b[1-5]\d\d\b)/);
    if (!m) return undefined;
    const status = httpCode(m[1]);
    return status ? { k: 'http', status, ...this.where(ctx, pos) } : undefined;
  }

  private async throwEffect(expr: string, ctx: Ctx, pos: number, guard: number): Promise<Effect> {
    const type =
      expr.match(/^new\s+([\w.]+)\s*\(/)?.[1]?.split('.').pop() ??
      expr.match(/^([A-Z][\w]*)\s*\.\s*\w+\s*\(/)?.[1] ??
      baseType(ctx.types.get(expr.trim()) ?? 'Exception').split('.').pop()!;
    for (let i = ctx.catches.length - 1; i >= 0; i--) {
      const c = ctx.catches[i];
      if (c.types.some((t) => t === type || /^(Exception|Throwable|RuntimeException)$/.test(t))) {
        const catchCtx: Ctx = { ...c.ctx, catches: ctx.catches.slice(0, i), types: new Map(c.ctx.types).set(c.name, type) };
        const effect = await this.firstEffect(c.body, catchCtx, c.cont, guard + 1);
        return effect.k === 'continue' ? { k: 'continue' } : effect;
      }
    }
    const where = this.where(ctx, pos);
    if (this.opts.protocol === 'REST') {
      const { code, via } = await this.exceptions.statusFor(type);
      return { k: 'fault', exception: type, httpStatus: code, via, ...where };
    }
    return { k: 'fault', exception: type, ...where };
  }
}

// ---- small utilities -------------------------------------------------------

function unquote(v?: string): string | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  const s = t.match(/^"((?:[^"\\]|\\.)*)"$/);
  if (s) return s[1];
  const c = t.match(/^'(.)'$/);
  if (c) return c[1];
  return /^-?\d+(\.\d+)?[LlDdFf]?$/.test(t) ? t.replace(/[LlDdFf]$/, '') : /^(true|false)$/.test(t) ? t : undefined;
}

function literalValue(expr: string, ctx: { literals: Map<string, string> }): string | undefined {
  const e = stripParens(expr.trim());
  if (/^(true|false|null|-?\d+|"[^"]*")$/.test(e)) return e;
  if (/^!\s*[A-Za-z_$][\w$]*$/.test(e)) {
    const v = ctx.literals.get(e.slice(1).trim());
    return v === 'true' ? 'false' : v === 'false' ? 'true' : undefined;
  }
  return ctx.literals.get(e);
}

function withNegation(s: { negated: boolean; call: Call } | undefined, negate: boolean): { negated: boolean; call: Call } | undefined {
  return s ? { negated: negate ? !s.negated : s.negated, call: s.call } : undefined;
}

function singleCall(cond: string): { negated: boolean; call: Call } | undefined {
  let e = stripParens(cond);
  let negated = false;
  const eqFalse = e.match(/^(.*?)\s*==\s*(true|false)$/s);
  if (eqFalse) {
    e = stripParens(eqFalse[1]);
    negated = eqFalse[2] === 'false';
  }
  while (e.startsWith('!')) {
    negated = !negated;
    e = stripParens(e.slice(1));
  }
  if (!e.endsWith(')')) return undefined;
  const calls = extractCalls(e);
  const outer = calls.find((c) => {
    const start = c.receiver ? e.indexOf(c.receiver) : e.indexOf(c.name);
    return start === 0;
  });
  if (!outer) return undefined;
  // The whole expression must be this one call (no trailing operators).
  const expected = `${outer.receiver ? `${outer.receiver}.` : ''}${outer.name}`;
  if (!e.replace(/\s+/g, '').startsWith(expected.replace(/\s+/g, ''))) return undefined;
  return /^(equals|equalsIgnoreCase|isEmpty|isBlank|startsWith|endsWith|contains|matches|containsKey|hasNext)$/.test(outer.name) ? undefined : { negated, call: outer };
}

/** True when a statement contains a return or throw (it can end the method on some path). */
function mayExit(s: Stmt): boolean {
  switch (s.k) {
    case 'return':
    case 'throw':
      return true;
    case 'if':
      return [...s.then, ...(s.else ?? [])].some(mayExit);
    case 'block':
    case 'loop':
      return s.body.some(mayExit);
    case 'switch':
      return s.groups.some((g) => g.body.some(mayExit));
    case 'try':
      return [...s.body, ...s.catches.flatMap((c) => c.body), ...(s.fin ?? [])].some(mayExit);
    default:
      return false;
  }
}

function assignedVars(stmts: Stmt[]): string[] {
  const out: string[] = [];
  const visit = (list: Stmt[]) => {
    for (const s of list) {
      if (s.k === 'expr') {
        const m = s.text.match(/^(?:[\w.<>[\]]+\s+)?([A-Za-z_$][\w$]*)\s*=(?!=)/);
        if (m) out.push(m[1]);
      } else if (s.k === 'if') visit([...s.then, ...(s.else ?? [])]);
      else if (s.k === 'block' || s.k === 'loop') visit(s.body);
      else if (s.k === 'try') {
        visit(s.body);
        s.catches.forEach((c) => visit(c.body));
      } else if (s.k === 'switch') s.groups.forEach((g) => visit(g.body));
    }
  };
  visit(stmts);
  return out;
}

export function effectKey(e: Effect): string {
  switch (e.k) {
    case 'status':
      return `status:${e.constant}`;
    case 'fault':
      return `fault:${e.exception}`;
    case 'http':
      return `http:${e.status}`;
    case 'return':
      return `return:${e.value}`;
    default:
      return 'continue';
  }
}
