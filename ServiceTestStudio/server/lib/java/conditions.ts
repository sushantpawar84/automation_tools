/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { maskJava, splitTopLevel, stripParens } from './source.ts';

export type ConstraintKind =
  | 'null'
  | 'notNull'
  | 'empty'
  | 'notEmpty'
  | 'length'
  | 'equals'
  | 'notEquals'
  | 'startsWith'
  | 'notStartsWith'
  | 'contains'
  | 'notContains'
  | 'charAt'
  | 'compare'
  | 'bool'
  | 'pattern'
  | 'notPattern'
  | 'digitsOnly'
  | 'nonDigit';

export interface FieldConstraint {
  field: string;
  kind: ConstraintKind;
  op?: '==' | '!=' | '>' | '<' | '>=' | '<=';
  value?: string;
  index?: number;
  description: string;
}

export interface ConditionAnalysis {
  constraints: FieldConstraint[];
  /** Parts of the condition that depend on something other than the request (backend data, configuration, …). */
  opaque: string[];
}

export interface ConditionContext {
  fieldOf: (expr: string) => string | undefined;
  constValue: (expr: string) => string | undefined;
}

type Op = '==' | '!=' | '>' | '<' | '>=' | '<=';
const NEGATE: Record<Op, Op> = { '==': '!=', '!=': '==', '>': '<=', '<': '>=', '>=': '<', '<=': '>' };
const FLIP: Record<Op, Op> = { '==': '==', '!=': '!=', '>': '<', '<': '>', '>=': '<=', '<=': '>=' };
const OP_TEXT: Record<Op, string> = { '==': '=', '!=': '≠', '>': '>', '<': '<', '>=': '≥', '<=': '≤' };

const label = (f: string) => f.replace(/^\?/, 'query ').replace(/^#/, 'header ').replace(/^\{(.*)\}$/, 'path $1') || 'request';

function literal(expr: string, ctx: ConditionContext): string | undefined {
  const e = stripParens(expr);
  const s = e.match(/^"((?:[^"\\]|\\.)*)"$/);
  if (s) return s[1];
  const c = e.match(/^'(.)'$/);
  if (c) return c[1];
  if (/^-?\d+(\.\d+)?[LlDdFf]?$/.test(e)) return e.replace(/[LlDdFf]$/, '');
  if (e === 'true' || e === 'false') return e;
  if (/^[A-Za-z_][\w.]*$/.test(e) && /[A-Z_]{2,}/.test(e.split('.').pop()!)) return ctx.constValue(e);
  return undefined;
}

/** Field reached through an expression, using variable bindings and getter chains ("rq.getAddress().getZip()" → "Address/Zip"). */
export function fieldOfExpr(expr: string, bindings: Map<string, string>): string | undefined {
  let e = stripParens(expr);
  for (let guard = 0; guard < 10; guard++) {
    const before = e;
    e = e.replace(/^\(\s*[\w.<>[\]]+\s*\)\s*/, '');
    const wrap = e.match(/^(?:String\.valueOf|Integer\.parseInt|Integer\.valueOf|Long\.parseLong|Long\.valueOf|Double\.parseDouble|Double\.valueOf|new\s+BigDecimal|Boolean\.parseBoolean|Boolean\.valueOf|StringUtils\.trim|StringUtils\.trimToEmpty|StringUtils\.trimToNull)\s*\((.*)\)$/s);
    if (wrap) e = wrap[1].trim();
    e = e.replace(/\.(trim|toUpperCase|toLowerCase|toString|intValue|longValue|doubleValue|strip)\(\s*\)$/, '');
    e = stripParens(e);
    if (e === before) break;
  }
  if (bindings.has(e)) return bindings.get(e);
  const param = e.match(/\.(getParameter|getHeader)\(\s*"([^"]+)"\s*\)$/);
  if (param) return param[1] === 'getHeader' ? `#${param[2]}` : `?${param[2]}`;
  const getter = e.match(/^(.*)\.(?:get|is)([A-Z][\w$]*)\(\s*\)$/s);
  if (getter) {
    const base = fieldOfExpr(getter[1], bindings);
    if (base !== undefined && !base.startsWith('?') && !base.startsWith('#')) return base ? `${base}/${getter[2]}` : getter[2];
  }
  const prop = e.match(/^(.*)\.([a-z][\w$]*)$/s);
  if (prop && !/\(/.test(prop[2])) {
    const base = fieldOfExpr(prop[1], bindings);
    if (base !== undefined && !base.startsWith('?') && !base.startsWith('#')) {
      const name = prop[2][0].toUpperCase() + prop[2].slice(1);
      return base ? `${base}/${name}` : name;
    }
  }
  return undefined;
}

function topOperator(expr: string): { op: string; index: number } | undefined {
  const masked = maskJava(expr);
  let depth = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    if (depth !== 0) continue;
    const two = masked.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=') return { op: two, index: i };
    if ((c === '>' || c === '<') && masked[i + 1] !== '=' && masked[i - 1] !== '-' && masked[i + 1] !== '>' && masked[i - 1] !== '<') {
      return { op: c, index: i };
    }
  }
  return undefined;
}

function digitCheck(expr: string): boolean {
  if (/Character\.isDigit|isNumeric|\\d|\[0-9\]/.test(expr)) return true;
  return /charAt/.test(expr) && ((/\b48\b/.test(expr) && /\b57\b/.test(expr)) || (/'0'/.test(expr) && /'9'/.test(expr)));
}

/** Converts a boolean Java condition (assumed to evaluate to `truth`) into request-field constraints. */
export function analyzeCondition(cond: string, truth: boolean, ctx: ConditionContext): ConditionAnalysis {
  const out: ConditionAnalysis = { constraints: [], opaque: [] };
  visit(cond, truth, ctx, out, 0);
  return out;
}

function visit(cond: string, truth: boolean, ctx: ConditionContext, out: ConditionAnalysis, depth: number): void {
  if (depth > 12) return;
  const e = stripParens(cond);
  if (!e) return;
  const ors = splitTopLevel(e, '||');
  if (ors.length > 1) {
    if (truth) visit(ors[0], true, ctx, out, depth + 1);
    else ors.forEach((o) => visit(o, false, ctx, out, depth + 1));
    return;
  }
  const ands = splitTopLevel(e, '&&');
  if (ands.length > 1) {
    // Character-class checks such as `c >= 48 && c <= 57` describe "is a digit".
    if (digitCheck(e)) {
      const field = fieldFromCharAt(e, ctx);
      if (field !== undefined) {
        out.constraints.push(truth ? { field, kind: 'digitsOnly', description: `${label(field)} contains only digits` } : { field, kind: 'nonDigit', description: `${label(field)} contains a non-digit character` });
        return;
      }
    }
    if (truth) ands.forEach((a) => visit(a, true, ctx, out, depth + 1));
    else {
      const mappable = ands.find((a) => analyzeCondition(a, false, ctx).constraints.length > 0) ?? ands[0];
      visit(mappable, false, ctx, out, depth + 1);
    }
    return;
  }
  // `!` binds to the single remaining term.
  if (e.startsWith('!') && !e.startsWith('!=')) return visit(e.slice(1), !truth, ctx, out, depth + 1);
  atom(e, truth, ctx, out);
}

function fieldFromCharAt(e: string, ctx: ConditionContext): string | undefined {
  const m = e.match(/(?:^|[^\w$.])((?:\(\s*\w+\s*\)\s*)?[A-Za-z_$][\w$]*(?:\.\w+\(\s*\))*)\.charAt\(/);
  return m ? ctx.fieldOf(m[1]) : undefined;
}

function atom(e: string, truth: boolean, ctx: ConditionContext, out: ConditionAnalysis): void {
  const push = (c: FieldConstraint) => out.constraints.push(c);
  const opaque = (): void => {
    out.opaque.push(`${truth ? '' : 'NOT '}${e}`.slice(0, 220));
  };

  if (digitCheck(e) && /charAt|isDigit|isNumeric|matches/.test(e)) {
    const field = fieldFromCharAt(e, ctx) ?? ctx.fieldOf(e.replace(/^.*?\(\s*/, '').replace(/\).*$/, ''));
    if (field !== undefined) {
      push(truth ? { field, kind: 'digitsOnly', description: `${label(field)} contains only digits` } : { field, kind: 'nonDigit', description: `${label(field)} contains a non-digit character` });
      return;
    }
  }

  const call = e.match(/^(.*)\.(equals|equalsIgnoreCase|startsWith|endsWith|contains|matches)\((.*)\)$/s);
  if (call) {
    const [, left, fn, arg] = call;
    let field = ctx.fieldOf(left);
    let value = literal(arg, ctx);
    if (field === undefined) {
      field = ctx.fieldOf(arg);
      value = literal(left, ctx);
    }
    if (field !== undefined) {
      if (fn === 'equals' || fn === 'equalsIgnoreCase') {
        push({ field, kind: truth ? 'equals' : 'notEquals', value, description: `${label(field)} ${truth ? '=' : '≠'} ${value !== undefined ? `"${value}"` : arg}` });
      } else if (fn === 'startsWith') {
        push({ field, kind: truth ? 'startsWith' : 'notStartsWith', value, description: `${label(field)} ${truth ? 'starts' : 'does not start'} with "${value ?? arg}"` });
      } else if (fn === 'matches') {
        push({ field, kind: truth ? 'pattern' : 'notPattern', value, description: `${label(field)} ${truth ? 'matches' : 'does not match'} ${value ?? arg}` });
      } else {
        push({ field, kind: truth ? 'contains' : 'notContains', value, description: `${label(field)} ${truth ? 'contains' : 'does not contain'} "${value ?? arg}"` });
      }
      return;
    }
    return opaque();
  }

  const emptyCall = e.match(/^(?:[\w.]+\.)?(is(?:Blank|Empty|Null)\w*|isNotBlank|isNotEmpty|hasText|hasLength|isNullOrEmpty|isBlankOrNull)\((.*)\)$/s);
  if (emptyCall) {
    const field = ctx.fieldOf(emptyCall[2]);
    if (field !== undefined) {
      const positive = /^is(Blank|Empty|Null)|isNullOrEmpty|isBlankOrNull/.test(emptyCall[1]) && !/Not/.test(emptyCall[1]);
      const isEmpty = positive === truth;
      push({ field, kind: isEmpty ? 'empty' : 'notEmpty', description: `${label(field)} is ${isEmpty ? 'missing or blank' : 'provided'}` });
      return;
    }
    return opaque();
  }
  const selfEmpty = e.match(/^(.*)\.(isEmpty|isBlank)\(\s*\)$/s);
  if (selfEmpty) {
    const field = ctx.fieldOf(selfEmpty[1]);
    if (field !== undefined) {
      push({ field, kind: truth ? 'empty' : 'notEmpty', description: `${label(field)} is ${truth ? 'empty' : 'provided'}` });
      return;
    }
    return opaque();
  }

  const op = topOperator(e);
  if (op) {
    const left = e.slice(0, op.index).trim();
    const right = e.slice(op.index + op.op.length).trim();
    let o = op.op as Op;
    if (!truth) o = NEGATE[o];
    if (right === 'null' || left === 'null') {
      const field = ctx.fieldOf(right === 'null' ? left : right);
      if (field !== undefined && (o === '==' || o === '!=')) {
        push({ field, kind: o === '==' ? 'null' : 'notNull', description: `${label(field)} is ${o === '==' ? 'missing (null)' : 'provided'}` });
        return;
      }
      return opaque();
    }
    const sides: Array<[string, string, Op]> = [[left, right, o], [right, left, FLIP[o]]];
    for (const [a, b, oo] of sides) {
      const len = a.match(/^(.*)\.(length|size)\(\s*\)$/s) ?? a.match(/^(.*)\.length$/s);
      if (len) {
        const field = ctx.fieldOf(len[1]);
        const v = literal(b, ctx);
        if (field !== undefined && v !== undefined) {
          push({ field, kind: 'length', op: oo, value: v, description: `${label(field)} length ${OP_TEXT[oo]} ${v}` });
          return;
        }
      }
      const ch = a.match(/^(?:\(\s*\w+\s*\)\s*)?(.*)\.charAt\(\s*(\d+)\s*\)$/s);
      if (ch) {
        const field = ctx.fieldOf(ch[1]);
        const v = literal(b, ctx);
        if (field !== undefined && v !== undefined && (oo === '==' || oo === '!=')) {
          push({ field, kind: 'charAt', op: oo, index: Number(ch[2]), value: v, description: `${label(field)} character ${Number(ch[2]) + 1} ${OP_TEXT[oo]} '${v}'` });
          return;
        }
      }
      const field = ctx.fieldOf(a);
      const v = literal(b, ctx);
      if (field !== undefined && v !== undefined) {
        if (/^-?\d/.test(v) && !(oo === '==' || oo === '!=')) push({ field, kind: 'compare', op: oo, value: v, description: `${label(field)} ${OP_TEXT[oo]} ${v}` });
        else if (v === 'true' || v === 'false') push({ field, kind: 'bool', value: String((v === 'true') === (oo === '==')), description: `${label(field)} is ${(v === 'true') === (oo === '==')}` });
        else push({ field, kind: oo === '==' ? 'equals' : oo === '!=' ? 'notEquals' : 'compare', op: oo, value: v, description: `${label(field)} ${OP_TEXT[oo]} ${v}` });
        return;
      }
    }
    return opaque();
  }

  const field = ctx.fieldOf(e);
  if (field !== undefined) {
    push({ field, kind: 'bool', value: String(truth), description: `${label(field)} is ${truth}` });
    return;
  }
  opaque();
}

export function describeConstraints(c: FieldConstraint[]): string {
  return c.map((x) => x.description).join(' and ');
}
