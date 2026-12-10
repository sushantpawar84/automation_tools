/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { findTopLevel, lineAt, matchBracket, maskJava, skipWs, splitTopLevel, type Source } from './source.ts';

export interface Param {
  type: string;
  name: string;
  annotations: string;
}

export interface MethodDecl {
  name: string;
  params: Param[];
  returnType: string;
  /** Offsets of the body braces in the file (bodyStart is the '{'). -1 when abstract. */
  bodyStart: number;
  bodyEnd: number;
  line: number;
  annotations: string;
  className: string;
}

export interface FieldDecl {
  type: string;
  name: string;
  init?: string;
  isConstant: boolean;
  line: number;
}

export interface ClassDecl {
  name: string;
  kind: 'class' | 'interface' | 'enum';
  extends?: string;
  implements: string[];
  methods: MethodDecl[];
  fields: Map<string, FieldDecl>;
  outer?: string;
}

export interface JavaFile {
  src: Source;
  pkg: string;
  imports: string[];
  classes: ClassDecl[];
}

const MODIFIERS = /\b(public|private|protected|static|final|abstract|synchronized|native|transient|volatile|default|strictfp)\b/g;

function stripAnnotations(s: string): { text: string; annotations: string } {
  const anns: string[] = [];
  let out = '';
  const masked = maskJava(s);
  for (let i = 0; i < s.length; i++) {
    if (masked[i] === '@' && /[A-Za-z]/.test(masked[i + 1] ?? '') && !s.startsWith('@interface', i)) {
      let j = i + 1;
      while (j < s.length && /[\w.]/.test(masked[j])) j++;
      let k = skipWs(masked, j);
      if (masked[k] === '(') {
        const close = matchBracket(masked, k);
        k = close < 0 ? s.length : close + 1;
      } else k = j;
      anns.push(s.slice(i, k));
      i = k - 1;
      continue;
    }
    out += s[i];
  }
  return { text: out, annotations: anns.join(' ') };
}

/** Removes generic arguments and array suffixes: "List<Foo>[]" → "List". */
export function baseType(t: string): string {
  let depth = 0;
  let out = '';
  for (const c of t) {
    if (c === '<') depth++;
    else if (c === '>') depth--;
    else if (depth === 0) out += c;
  }
  return out.replace(/\[\]|\.\.\./g, '').trim();
}

function parseParams(text: string): Param[] {
  if (!text.trim()) return [];
  return splitTopLevel(text, ',').map((p) => {
    const { text: t, annotations } = stripAnnotations(p);
    const clean = t.replace(/\bfinal\b/g, '').trim();
    const m = clean.match(/^(.*?)\s*\b([A-Za-z_$][\w$]*)\s*(\[\])?$/s);
    return { type: (m?.[1] ?? clean).replace(/\s+/g, ' ').trim(), name: m?.[2] ?? clean, annotations };
  });
}

function parseSignature(header: string, className: string): { name: string; returnType: string; params: Param[]; annotations: string } | undefined {
  const { text, annotations } = stripAnnotations(header);
  const masked = maskJava(text);
  const open = masked.indexOf('(');
  if (open < 0) return undefined;
  const close = matchBracket(masked, open);
  if (close < 0) return undefined;
  const before = text.slice(0, open).replace(MODIFIERS, ' ').replace(/<[^()]*>\s*(?=[\w$]+\s*$)/, ' ').trim();
  const m = before.match(/^(.*?)\s*\b([A-Za-z_$][\w$]*)$/s);
  if (!m) return undefined;
  const name = m[2];
  if (['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'new'].includes(name)) return undefined;
  const returnType = name === className ? '' : m[1].replace(/\s+/g, ' ').trim();
  if (!returnType && name !== className) return undefined;
  // Parameters are read from the original header so parameter annotations (@PathVariable, @RequestBody, …) are kept.
  const origMasked = maskJava(header);
  const at = [...origMasked.matchAll(new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\s*\\(`, 'g'))].pop();
  let paramText = text.slice(open + 1, close);
  if (at) {
    const po = (at.index ?? 0) + at[0].length - 1;
    const pc = matchBracket(origMasked, po);
    if (pc > po) paramText = header.slice(po + 1, pc);
  }
  return { name, returnType, params: parseParams(paramText), annotations };
}

function parseFields(segment: string, line: number, out: Map<string, FieldDecl>): void {
  const { text } = stripAnnotations(segment);
  const isConstant = /\bstatic\b/.test(text) && /\bfinal\b/.test(text);
  const clean = text.replace(MODIFIERS, ' ').trim();
  const parts = splitTopLevel(clean, ',');
  if (!parts.length) return;
  const first = parts[0];
  const eq = first.indexOf('=');
  const left = (eq >= 0 ? first.slice(0, eq) : first).trim();
  const m = left.match(/^(.*?)\s+([A-Za-z_$][\w$]*)(\s*\[\])?$/s);
  if (!m) return;
  const type = m[1].replace(/\s+/g, ' ').trim();
  const add = (decl: string) => {
    const i = decl.indexOf('=');
    const name = (i >= 0 ? decl.slice(0, i) : decl).trim().split(/\s+/).pop()!.replace(/\[\]$/, '');
    if (/^[A-Za-z_$][\w$]*$/.test(name)) out.set(name, { type, name, init: i >= 0 ? decl.slice(i + 1).trim() : undefined, isConstant, line });
  };
  add(`${m[2]}${eq >= 0 ? first.slice(eq) : ''}`);
  for (const p of parts.slice(1)) add(p);
}

function parseClassBody(src: Source, cls: ClassDecl, from: number, to: number, out: ClassDecl[]): void {
  const { masked, text } = src;
  let pos = from;
  if (cls.kind === 'enum') {
    const semi = findTopLevel(masked, from, to, ';');
    pos = semi < to ? semi + 1 : to;
  }
  while (pos < to) {
    pos = skipWs(masked, pos, to);
    if (pos >= to) break;
    let depth = 0;
    let i = pos;
    let handled = false;
    for (; i < to; i++) {
      const c = masked[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0 && c === ';') {
        const seg = text.slice(pos, i);
        const segMasked = maskJava(stripAnnotations(seg).text);
        const paren = segMasked.indexOf('(');
        const eqi = segMasked.indexOf('=');
        if (paren >= 0 && (eqi < 0 || paren < eqi)) {
          const sig = parseSignature(seg, cls.name);
          if (sig) cls.methods.push({ ...sig, bodyStart: -1, bodyEnd: -1, line: lineAt(src, pos), className: cls.name });
        } else if (seg.trim()) parseFields(seg, lineAt(src, pos), cls.fields);
        pos = i + 1;
        handled = true;
        break;
      } else if (depth === 0 && c === '{') {
        const header = text.slice(pos, i);
        const headerMasked = masked.slice(pos, i);
        const headerNoAnn = maskJava(stripAnnotations(header).text);
        const close = matchBracket(masked, i);
        const end = close < 0 ? to : close;
        const typeDecl = headerMasked.match(/\b(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/);
        if (/=/.test(headerNoAnn.replace(/==|!=|<=|>=/g, ''))) {
          // Field initializer containing a block (array initializer / anonymous class): continue to the ';'.
          i = end;
          continue;
        }
        if (typeDecl && !/\(/.test(headerMasked.slice(0, typeDecl.index))) {
          const inner = declareClass(src, header, headerMasked, typeDecl, cls.name);
          out.push(inner);
          parseClassBody(src, inner, i + 1, end, out);
        } else if (headerMasked.includes('(')) {
          const sig = parseSignature(header, cls.name);
          if (sig) cls.methods.push({ ...sig, bodyStart: i, bodyEnd: end, line: lineAt(src, pos), className: cls.name });
        }
        pos = end + 1;
        handled = true;
        break;
      }
    }
    if (!handled) break;
  }
}

function declareClass(_src: Source, header: string, headerMasked: string, m: RegExpMatchArray, outer?: string): ClassDecl {
  const rest = header.slice((m.index ?? 0) + m[0].length);
  const restMasked = headerMasked.slice((m.index ?? 0) + m[0].length);
  const ext = restMasked.match(/\bextends\s+([\w.$<>,\s]+?)(?=\bimplements\b|$)/);
  const impl = restMasked.match(/\bimplements\s+([\w.$<>,\s]+)$/);
  const list = (s?: string) => (s ? splitTopLevel(s.replace(/<[^<>]*>/g, ''), ',').map((x) => baseType(x).split('.').pop()!) : []);
  const kind = m[1] === 'interface' ? 'interface' : m[1] === 'enum' ? 'enum' : 'class';
  const extendsList = ext ? list(rest.slice(ext.index, (ext.index ?? 0) + ext[0].length).replace(/^\s*extends/, '')) : [];
  return {
    name: m[2],
    kind,
    extends: kind === 'interface' ? undefined : extendsList[0],
    implements: kind === 'interface' ? extendsList : list(impl?.[1]),
    methods: [],
    fields: new Map(),
    outer,
  };
}

export function parseJavaFile(src: Source): JavaFile {
  const { masked, text } = src;
  const pkg = masked.match(/\bpackage\s+([\w.]+)\s*;/)?.[1] ?? '';
  const imports = [...masked.matchAll(/\bimport\s+(?:static\s+)?([\w.*]+)\s*;/g)].map((m) => m[1]);
  const classes: ClassDecl[] = [];
  const re = /\b(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g;
  let depth = 0;
  let scanned = 0;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    for (; scanned < m.index; scanned++) {
      if (masked[scanned] === '{') depth++;
      else if (masked[scanned] === '}') depth--;
    }
    if (depth !== 0) continue;
    const brace = masked.indexOf('{', m.index);
    if (brace < 0) break;
    const lineStart = masked.lastIndexOf('\n', m.index) + 1;
    const cls = declareClass(src, text.slice(lineStart, brace), masked.slice(lineStart, brace), masked.slice(lineStart, brace).match(/\b(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/)!);
    const close = matchBracket(masked, brace);
    const end = close < 0 ? masked.length : close;
    classes.push(cls);
    parseClassBody(src, cls, brace + 1, end, classes);
    re.lastIndex = end;
    scanned = end + 1;
  }
  return { src, pkg, imports, classes };
}

// ---- Statements ------------------------------------------------------------

export type Stmt =
  | { k: 'if'; cond: string; pos: number; then: Stmt[]; else?: Stmt[]; elsePos?: number }
  | { k: 'switch'; expr: string; pos: number; groups: Array<{ labels: string[]; pos: number; body: Stmt[] }> }
  | { k: 'loop'; header: string; pos: number; body: Stmt[] }
  | { k: 'try'; pos: number; resources?: string; body: Stmt[]; catches: Array<{ types: string[]; name: string; pos: number; body: Stmt[] }>; fin?: Stmt[] }
  | { k: 'throw'; expr: string; pos: number }
  | { k: 'return'; expr: string; pos: number }
  | { k: 'expr'; text: string; pos: number }
  | { k: 'block'; body: Stmt[]; pos: number }
  | { k: 'jump'; pos: number; what: 'break' | 'continue' };

const KW = /^(if|for|while|do|switch|try|throw|return|synchronized|break|continue|else)\b/;

export function parseBody(src: Source, start: number, end: number): Stmt[] {
  const out: Stmt[] = [];
  let pos = start;
  let guard = 0;
  while (pos < end && guard++ < 100_000) {
    pos = skipWs(src.masked, pos, end);
    if (pos >= end) break;
    const [stmt, next] = parseStatement(src, pos, end);
    if (stmt) out.push(stmt);
    pos = next > pos ? next : pos + 1;
  }
  return out;
}

function stmtOrBlock(src: Source, pos: number, end: number): [Stmt[], number] {
  pos = skipWs(src.masked, pos, end);
  const [s, next] = parseStatement(src, pos, end);
  if (!s) return [[], next];
  return [s.k === 'block' ? s.body : [s], next];
}

function parenAt(src: Source, pos: number, end: number): [string, number] {
  const p = skipWs(src.masked, pos, end);
  if (src.masked[p] !== '(') return ['', p];
  const close = matchBracket(src.masked, p);
  if (close < 0) return ['', end];
  return [src.text.slice(p + 1, close).trim(), close + 1];
}

function parseStatement(src: Source, pos: number, end: number): [Stmt | null, number] {
  const { masked, text } = src;
  if (masked[pos] === ';') return [null, pos + 1];
  if (masked[pos] === '{') {
    const close = matchBracket(masked, pos);
    const e = close < 0 ? end : close;
    return [{ k: 'block', pos, body: parseBody(src, pos + 1, e) }, e + 1];
  }
  const head = masked.slice(pos, pos + 14);
  const kw = head.match(KW)?.[1];
  if (kw === 'if') {
    const [cond, afterCond] = parenAt(src, pos + 2, end);
    const [thenBody, afterThen] = stmtOrBlock(src, afterCond, end);
    const p = skipWs(masked, afterThen, end);
    if (/^else\b/.test(masked.slice(p, p + 5))) {
      const [elseBody, afterElse] = stmtOrBlock(src, p + 4, end);
      return [{ k: 'if', cond, pos, then: thenBody, else: elseBody, elsePos: p }, afterElse];
    }
    return [{ k: 'if', cond, pos, then: thenBody }, afterThen];
  }
  if (kw === 'for' || kw === 'while') {
    const [header, after] = parenAt(src, pos + kw.length, end);
    const [body, next] = stmtOrBlock(src, after, end);
    return [{ k: 'loop', header: `${kw} (${header})`, pos, body }, next];
  }
  if (kw === 'do') {
    const [body, after] = stmtOrBlock(src, pos + 2, end);
    const w = skipWs(masked, after, end);
    const [header, afterHeader] = parenAt(src, w + 5, end);
    const semi = findTopLevel(masked, afterHeader, end, ';');
    return [{ k: 'loop', header: `do … while (${header})`, pos, body }, semi + 1];
  }
  if (kw === 'synchronized') {
    const [, after] = parenAt(src, pos + 12, end);
    const [body, next] = stmtOrBlock(src, after, end);
    return [{ k: 'block', pos, body }, next];
  }
  if (kw === 'switch') {
    const [expr, after] = parenAt(src, pos + 6, end);
    const b = skipWs(masked, after, end);
    if (masked[b] !== '{') return [null, after];
    const close = matchBracket(masked, b);
    const e = close < 0 ? end : close;
    return [{ k: 'switch', expr, pos, groups: parseSwitchBody(src, b + 1, e) }, e + 1];
  }
  if (kw === 'try') {
    let p = skipWs(masked, pos + 3, end);
    let resources: string | undefined;
    if (masked[p] === '(') [resources, p] = parenAt(src, p, end);
    const [body, afterBody] = stmtOrBlock(src, p, end);
    const catches: Array<{ types: string[]; name: string; pos: number; body: Stmt[] }> = [];
    p = skipWs(masked, afterBody, end);
    while (/^catch\b/.test(masked.slice(p, p + 6))) {
      const [decl, afterDecl] = parenAt(src, p + 5, end);
      const clean = decl.replace(/\bfinal\b/g, '').trim();
      const name = clean.split(/\s+/).pop() ?? 'e';
      const types = clean.slice(0, clean.length - name.length).split('|').map((t) => t.trim().split('.').pop()!).filter(Boolean);
      const [cbody, afterCatch] = stmtOrBlock(src, afterDecl, end);
      catches.push({ types, name, pos: p, body: cbody });
      p = skipWs(masked, afterCatch, end);
    }
    let fin: Stmt[] | undefined;
    if (/^finally\b/.test(masked.slice(p, p + 8))) {
      const [fbody, afterFin] = stmtOrBlock(src, p + 7, end);
      fin = fbody;
      p = afterFin;
    }
    return [{ k: 'try', pos, resources, body, catches, fin }, p];
  }
  if (kw === 'break' || kw === 'continue') {
    const semi = findTopLevel(masked, pos, end, ';');
    return [{ k: 'jump', pos, what: kw }, semi + 1];
  }
  if (kw === 'throw' || kw === 'return') {
    const semi = findTopLevel(masked, pos, end, ';');
    return [{ k: kw, expr: text.slice(pos + kw.length, semi).trim(), pos }, semi + 1];
  }
  if (kw === 'else') return [null, pos + 4];
  // Local class declarations are skipped entirely.
  const local = masked.slice(pos, pos + 120).match(/^(?:final\s+|abstract\s+|static\s+)*(class|interface|enum|record)\s+\w+/);
  if (local) {
    const brace = masked.indexOf('{', pos);
    const close = brace < 0 ? -1 : matchBracket(masked, brace);
    return [null, close < 0 ? end : close + 1];
  }
  // Labeled statement "label:" (but not "a ? b : c" or "::").
  const label = masked.slice(pos, pos + 60).match(/^[A-Za-z_$][\w$]*\s*:(?!:)/);
  if (label && !/^(default|case)\b/.test(label[0])) return [null, pos + label[0].length];
  const semi = findTopLevel(masked, pos, end, ';');
  return [{ k: 'expr', text: text.slice(pos, semi).trim(), pos }, semi + 1];
}

function parseSwitchBody(src: Source, start: number, end: number): Array<{ labels: string[]; pos: number; body: Stmt[] }> {
  const { masked, text } = src;
  const groups: Array<{ labels: string[]; pos: number; body: Stmt[] }> = [];
  let pos = start;
  let current: { labels: string[]; pos: number; body: Stmt[] } | undefined;
  let guard = 0;
  while (pos < end && guard++ < 50_000) {
    pos = skipWs(masked, pos, end);
    if (pos >= end) break;
    const lab = masked.slice(pos, pos + 8).match(/^(case|default)\b/);
    if (lab) {
      // Label ends at ':' (classic) or '->' (arrow form), at depth 0, ignoring '::'.
      let i = pos + lab[1].length;
      let depth = 0;
      let arrow = false;
      for (; i < end; i++) {
        const c = masked[i];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (depth === 0 && c === ':' && masked[i + 1] !== ':' && masked[i - 1] !== ':') break;
        else if (depth === 0 && c === '-' && masked[i + 1] === '>') {
          arrow = true;
          break;
        }
      }
      const labelText = lab[1] === 'default' ? 'default' : text.slice(pos + 4, i).trim();
      const labels = lab[1] === 'default' ? ['default'] : splitTopLevel(labelText, ',');
      if (current && current.body.length === 0 && !arrow) current.labels.push(...labels);
      else {
        current = { labels, pos, body: [] };
        groups.push(current);
      }
      pos = i + (arrow ? 2 : 1);
      if (arrow) {
        const [body, next] = stmtOrBlock(src, pos, end);
        current.body.push(...body);
        current = undefined;
        pos = next;
      }
      continue;
    }
    const [stmt, next] = parseStatement(src, pos, end);
    if (stmt) {
      if (!current) {
        current = { labels: ['default'], pos, body: [] };
        groups.push(current);
      }
      current.body.push(stmt);
    }
    pos = next > pos ? next : pos + 1;
  }
  return groups;
}

// ---- Calls -----------------------------------------------------------------

export interface Call {
  receiver?: string;
  name: string;
  args: string[];
  isNew: boolean;
  offset: number;
}

const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'super', 'this', 'throw', 'assert']);

function matchBack(masked: string, close: number): number {
  const open = masked[close] === ')' ? '(' : masked[close] === ']' ? '[' : '';
  if (!open) return -1;
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (masked[i] === masked[close]) depth++;
    else if (masked[i] === open && --depth === 0) return i;
  }
  return -1;
}

/** Method/constructor calls in an expression, outermost receiver chains preserved (e.g. "a.b().c" → receiver "a.b()" for c). */
export function extractCalls(expr: string): Call[] {
  const masked = maskJava(expr);
  const calls: Call[] = [];
  const re = /([A-Za-z_$][\w$]*)\s*\(/g;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    const name = m[1];
    if (NOT_CALLS.has(name)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchBracket(masked, open);
    const args = close < 0 ? [] : splitTopLevel(expr.slice(open + 1, close), ',');
    let j = m.index - 1;
    while (j >= 0 && /\s/.test(masked[j])) j--;
    const isNew = masked.slice(Math.max(0, j - 2), j + 1) === 'new';
    let receiver: string | undefined;
    if (!isNew && masked[j] === '.') {
      let k = j - 1;
      for (;;) {
        while (k >= 0 && /\s/.test(masked[k])) k--;
        if (k >= 0 && (masked[k] === ')' || masked[k] === ']')) {
          const o = matchBack(masked, k);
          if (o < 0) break;
          k = o - 1;
          while (k >= 0 && /\s/.test(masked[k])) k--;
          if (k >= 0 && !/[\w$]/.test(masked[k])) {
            // Parenthesised expression or cast: stop at the paren.
            break;
          }
        }
        while (k >= 0 && /[\w$]/.test(masked[k])) k--;
        let p = k;
        while (p >= 0 && /\s/.test(masked[p])) p--;
        if (p >= 0 && masked[p] === '.') {
          k = p - 1;
          continue;
        }
        break;
      }
      receiver = expr.slice(k + 1, j).trim();
    }
    calls.push({ receiver: receiver || undefined, name, args, isNew, offset: m.index });
  }
  return calls;
}
