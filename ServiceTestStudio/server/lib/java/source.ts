/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
/**
 * Low-level helpers for scanning Java source without a full compiler.
 * The "masked" text has comments replaced by spaces and string/char literal contents replaced by
 * underscores (quotes kept) so brace/paren matching and keyword search are not confused by them.
 * Offsets and line numbers are identical between the original and masked text.
 */
export interface Source {
  file: string;
  text: string;
  masked: string;
  lineStarts: number[];
}

export function maskJava(text: string): string {
  const out = text.split('');
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') out[i++] = ' ';
    } else if (c === '/' && d === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] !== '\n' && text[i] !== '\r') out[i] = ' ';
        i++;
      }
      if (i < n) {
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 2;
      }
    } else if (c === '"' && text.startsWith('"""', i)) {
      i += 3;
      while (i < n && !text.startsWith('"""', i)) {
        if (text[i] !== '\n' && text[i] !== '\r') out[i] = '_';
        i++;
      }
      i += 3;
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && text[i] !== c && text[i] !== '\n') {
        if (text[i] === '\\') {
          out[i] = '_';
          i++;
        }
        out[i] = '_';
        i++;
      }
      i++;
    } else i++;
  }
  return out.join('');
}

export function makeSource(file: string, text: string): Source {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  return { file, text, masked: maskJava(text), lineStarts };
}

/** 1-based line number of an offset. */
export function lineAt(src: Source, pos: number): number {
  let lo = 0;
  let hi = src.lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (src.lineStarts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export function lineText(src: Source, line: number): string {
  const start = src.lineStarts[line - 1] ?? 0;
  const end = src.lineStarts[line] ?? src.text.length;
  return src.text.slice(start, end).trim();
}

const OPEN: Record<string, string> = { '(': ')', '{': '}', '[': ']' };

/** Offset of the bracket matching the one at `pos` (or -1). Works on masked text. */
export function matchBracket(masked: string, pos: number): number {
  const open = masked[pos];
  const close = OPEN[open];
  if (!close) return -1;
  let depth = 0;
  for (let i = pos; i < masked.length; i++) {
    const c = masked[i];
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

export function skipWs(masked: string, pos: number, end = masked.length): number {
  while (pos < end && /\s/.test(masked[pos])) pos++;
  return pos;
}

/** Offset of the first `stop` char at nesting depth 0 between pos and end, or end. */
export function findTopLevel(masked: string, pos: number, end: number, stops: string): number {
  let depth = 0;
  for (let i = pos; i < end; i++) {
    const c = masked[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (depth === 0 && stops.includes(c)) return i;
    if (depth < 0) return i;
  }
  return end;
}

/** Splits an expression on a separator at nesting depth 0. */
export function splitTopLevel(original: string, sep: string): string[] {
  const masked = maskJava(original);
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (depth === 0 && masked.startsWith(sep, i)) {
      parts.push(original.slice(last, i));
      last = i + sep.length;
      i += sep.length - 1;
    }
  }
  parts.push(original.slice(last));
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** Removes redundant outer parentheses. */
export function stripParens(expr: string): string {
  let e = expr.trim();
  while (e.startsWith('(') && matchBracket(maskJava(e), 0) === e.length - 1) e = e.slice(1, -1).trim();
  return e;
}

export const JAVA_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'try', 'catch', 'finally', 'throw', 'throws', 'return', 'new',
  'synchronized', 'class', 'interface', 'enum', 'extends', 'implements', 'super', 'this', 'instanceof', 'break', 'continue',
  'public', 'private', 'protected', 'static', 'final', 'abstract', 'native', 'transient', 'volatile', 'assert', 'import', 'package',
]);
