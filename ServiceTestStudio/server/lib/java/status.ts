/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { promises as fs } from 'node:fs';
import { parseBody, type JavaFile, type Stmt } from './parse.ts';
import type { ClassRef, JavaProject } from './project.ts';
import { maskJava } from './source.ts';

const HTTP_NAMES: Record<string, string> = {
  OK: '200', CREATED: '201', ACCEPTED: '202', NO_CONTENT: '204', MOVED_PERMANENTLY: '301', FOUND: '302', NOT_MODIFIED: '304',
  BAD_REQUEST: '400', UNAUTHORIZED: '401', PAYMENT_REQUIRED: '402', FORBIDDEN: '403', NOT_FOUND: '404', METHOD_NOT_ALLOWED: '405',
  NOT_ACCEPTABLE: '406', REQUEST_TIMEOUT: '408', CONFLICT: '409', GONE: '410', PRECONDITION_FAILED: '412', UNSUPPORTED_MEDIA_TYPE: '415',
  UNPROCESSABLE_ENTITY: '422', TOO_MANY_REQUESTS: '429', INTERNAL_SERVER_ERROR: '500', NOT_IMPLEMENTED: '501', BAD_GATEWAY: '502',
  SERVICE_UNAVAILABLE: '503', GATEWAY_TIMEOUT: '504',
};

/** Maps "HttpStatus.BAD_REQUEST", "SC_BAD_REQUEST" or "400" to a numeric HTTP status. */
export function httpCode(token: string): string | undefined {
  const t = token.trim().split('.').pop()!.replace(/^SC_/, '');
  if (/^\d{3}$/.test(t)) return t;
  return HTTP_NAMES[t];
}

function intLiteral(init?: string): string | undefined {
  const m = init?.trim().match(/^\(?\s*(-?\d+)\s*\)?\s*$/);
  return m?.[1];
}

/**
 * Resolves the response status code produced by a status constant. When the codebase uses the
 * status-mapper pattern this follows CEBEAN_* → StatusMapper.getStatus(int) switch → StatusWrapper.* → numeric code.
 */
export class StatusResolver {
  private readonly project: JavaProject;
  private mapping?: Map<string, { code: string; via: string }>;
  private wrapperRef?: ClassRef;
  private mapperDefault?: string;
  private beanConstants?: ClassRef;

  constructor(project: JavaProject) {
    this.project = project;
  }

  private async init(): Promise<Map<string, { code: string; via: string }>> {
    if (this.mapping) return this.mapping;
    const mapping = new Map<string, { code: string; via: string }>();
    for (const file of this.project.filesNamed('StatusMapper')) {
      const f = await this.project.file(file);
      const cls = f?.classes.find((c) => c.name === 'StatusMapper');
      const method = cls?.methods.find((m) => m.name === 'getStatus' && m.params.length === 1 && /int/.test(m.params[0].type));
      if (!f || !cls || !method || method.bodyStart < 0) continue;
      const wrapper = await this.project.resolveType('StatusWrapper', f);
      if (!wrapper) continue;
      this.wrapperRef = wrapper;
      const sw = findSwitch(parseBody(f.src, method.bodyStart + 1, method.bodyEnd));
      for (const g of sw?.groups ?? []) {
        const text = stmtText(g.body);
        const target = text.match(/StatusWrapper\s*\.\s*getInstance\(\s*StatusWrapper\s*\.\s*([A-Z][A-Z0-9_]*)/)?.[1];
        if (!target) continue;
        const code = intLiteral(wrapper.cls.fields.get(target)?.init);
        if (!code) continue;
        for (const label of g.labels) {
          if (label === 'default') this.mapperDefault = code;
          else mapping.set(label.split('.').pop()!, { code, via: `StatusMapper → StatusWrapper.${target}` });
        }
      }
      if (mapping.size) break;
    }
    this.beanConstants = await this.project.resolveType('CEBeanConstants');
    this.mapping = mapping;
    return mapping;
  }

  /**
   * Response status code for a constant reference like "CEBeanConstants.CEBEAN_ERROR_INVALID_PHONE", "StatusWrapper.INFO_SUCCESS"
   * or a string code such as "ResponseStatus.USR_0001" (resolved through `from`'s imports).
   */
  async codeFor(constantRef: string, from?: JavaFile): Promise<{ code?: string; via?: string; label?: string }> {
    const mapping = await this.init();
    const name = constantRef.split('.').pop()!.trim();
    if (/^\d+$/.test(name)) return { code: name, via: 'literal' };
    const owner = constantRef.match(/^([A-Z]\w*)\s*\.\s*[A-Z][A-Z0-9_]*$/)?.[1];
    if (owner === 'ResponseStatus') return this.stringCode(owner, name, from);
    if (/StatusWrapper\s*\.\s*/.test(constantRef) && this.wrapperRef) {
      const code = intLiteral(this.wrapperRef.cls.fields.get(name)?.init);
      if (code) return { code, via: `StatusWrapper.${name}` };
    }
    const m = mapping.get(name);
    if (m) return m;
    if (mapping.size && this.mapperDefault && /^CEBEAN_/.test(name)) return { code: this.mapperDefault, via: 'StatusMapper default' };
    const raw = intLiteral(this.beanConstants?.cls.fields.get(name)?.init);
    return raw ? { code: raw, via: 'CEBeanConstants value' } : {};
  }

  /**
   * String status codes, e.g. `ResponseStatus.USR_0001 = "USR-0001"`. The meaning (SUCCESS, VAL_ERR, …) is read from a
   * registration like `RES_STATUS.put(USR_0001, getStatus(USR_0001, INFO, SUCCESS))` in the same class.
   */
  private async stringCode(owner: string, name: string, from?: JavaFile): Promise<{ code?: string; via?: string; label?: string }> {
    const ref = await this.project.resolveType(owner, from);
    const code = ref?.cls.fields.get(name)?.init?.trim().match(/^"([^"]*)"$/)?.[1];
    if (!ref || code === undefined) return {};
    const meaning = ref.file.src.text.match(new RegExp(`\\(\\s*${name}\\s*,\\s*[A-Za-z_]\\w*\\s*,\\s*([A-Za-z_]\\w*)\\s*\\)`))?.[1];
    return { code, via: `${owner}.${name}`, label: meaning };
  }
}

/** Concatenated source text of a statement list (for pattern searches). */
export function stmtText(stmts: Stmt[]): string {
  const parts: string[] = [];
  for (const s of stmts) {
    if (s.k === 'expr') parts.push(s.text);
    else if (s.k === 'return' || s.k === 'throw') parts.push(`${s.k} ${s.expr}`);
    else if (s.k === 'if') parts.push(s.cond, stmtText(s.then), stmtText(s.else ?? []));
    else if (s.k === 'block' || s.k === 'loop') parts.push(stmtText(s.body));
    else if (s.k === 'try') parts.push(stmtText(s.body), ...s.catches.map((c) => stmtText(c.body)), stmtText(s.fin ?? []));
    else if (s.k === 'switch') parts.push(s.expr, ...s.groups.map((g) => stmtText(g.body)));
  }
  return parts.join(' ');
}

function findSwitch(stmts: Stmt[]): Extract<Stmt, { k: 'switch' }> | undefined {
  for (const s of stmts) {
    if (s.k === 'switch') return s;
    const nested =
      s.k === 'if' ? findSwitch([...s.then, ...(s.else ?? [])]) : s.k === 'try' ? findSwitch(s.body) : s.k === 'block' || s.k === 'loop' ? findSwitch(s.body) : undefined;
    if (nested) return nested;
  }
  return undefined;
}

/** Maps exception types to the HTTP status set by Spring exception handlers/resolvers (REST services). */
export class ExceptionHttpResolver {
  private readonly project: JavaProject;
  private handlers?: Array<{ file: string; text: string; masked: string }>;
  private cache = new Map<string, { code?: string; via?: string }>();

  constructor(project: JavaProject) {
    this.project = project;
  }

  private async loadHandlers() {
    if (this.handlers) return this.handlers;
    const out: Array<{ file: string; text: string; masked: string }> = [];
    for (const name of this.project.allNames()) {
      if (!/Exception\w*(Handler|hander|Resolver|Advice)$|ControllerAdvice/.test(name)) continue;
      for (const file of this.project.filesNamed(name)) {
        try {
          const text = await fs.readFile(file, 'utf8');
          out.push({ file, text, masked: maskJava(text) });
        } catch {
          // ignore unreadable handler
        }
      }
    }
    this.handlers = out;
    return out;
  }

  async statusFor(exceptionType: string): Promise<{ code?: string; via?: string }> {
    const simple = exceptionType.split('.').pop()!;
    const cached = this.cache.get(simple);
    if (cached) return cached;
    let result: { code?: string; via?: string } = {};
    const exRef = await this.project.resolveType(simple);
    const ann = exRef?.file.src.masked.match(/@ResponseStatus\s*\(\s*(?:value\s*=\s*|code\s*=\s*)?(HttpStatus\.\w+)/);
    if (ann) result = { code: httpCode(ann[1]), via: `@ResponseStatus on ${simple}` };
    if (!result.code) {
      for (const h of await this.loadHandlers()) {
        const at = h.masked.search(new RegExp(`(instanceof\\s+${simple}\\b|ExceptionHandler\\s*\\([^)]*\\b${simple}\\.class)`));
        if (at < 0) continue;
        const window = h.masked.slice(at, at + 2500);
        const status = window.match(/setStatus\(\s*([\w.]+)\s*\)|ResponseEntity[^;]*?(HttpStatus\.\w+)|@ResponseStatus\s*\(\s*(?:value\s*=\s*)?(HttpStatus\.\w+)/);
        const token = status?.[1] ?? status?.[2] ?? status?.[3];
        if (token) {
          let code = httpCode(token);
          if (!code && /\./.test(token) && exRef) code = intLiteral(exRef.cls.fields.get(token.split('.').pop()!)?.init);
          if (code) {
            result = { code, via: `${h.file.split(/[\\/]/).pop()}` };
            break;
          }
        }
        result = { code: '200', via: `${h.file.split(/[\\/]/).pop()} (handler writes an error body without changing the HTTP status)` };
        break;
      }
    }
    this.cache.set(simple, result);
    return result;
  }
}
