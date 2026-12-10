/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { baseType, parseBody, parseJavaFile, type ClassDecl, type JavaFile, type MethodDecl, type Stmt } from './parse.ts';
import { makeSource } from './source.ts';

export interface ClassRef {
  file: JavaFile;
  cls: ClassDecl;
}

const SKIP_DIRS = new Set(['node_modules', '.svn', '.git', 'build', 'dist', 'target', 'classes', 'bin', 'out']);
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const FILE_CACHE_LIMIT = 400;

async function walk(dir: string, onFile: (file: string) => void, depth = 0): Promise<void> {
  if (depth > 30) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name), onFile, depth + 1);
    } else if (e.isFile() && e.name.endsWith('.java')) onFile(path.join(dir, e.name));
  }
}

/** Lazily parsed view of all Java sources under a set of roots. */
export class JavaProject {
  readonly roots: string[];
  private byName = new Map<string, string[]>();
  private cache = new Map<string, JavaFile | null>();
  private bodies = new Map<string, Stmt[]>();
  private implementorIndex?: Map<string, string[]>;
  private ready?: Promise<void>;

  constructor(roots: string[]) {
    this.roots = roots;
  }

  init(): Promise<void> {
    this.ready ??= (async () => {
      for (const r of this.roots) {
        await walk(r, (file) => {
          const name = path.basename(file, '.java');
          const list = this.byName.get(name);
          if (list) list.push(file);
          else this.byName.set(name, [file]);
        });
      }
    })();
    return this.ready;
  }

  filesNamed(simple: string): string[] {
    return this.byName.get(simple) ?? [];
  }

  allNames(): IterableIterator<string> {
    return this.byName.keys();
  }

  get fileCount(): number {
    let n = 0;
    for (const l of this.byName.values()) n += l.length;
    return n;
  }

  async file(p: string): Promise<JavaFile | undefined> {
    if (this.cache.has(p)) {
      const v = this.cache.get(p)!;
      this.cache.delete(p);
      this.cache.set(p, v);
      return v ?? undefined;
    }
    let parsed: JavaFile | null = null;
    try {
      const st = await fs.stat(p);
      if (st.size <= MAX_FILE_BYTES) parsed = parseJavaFile(makeSource(p, await fs.readFile(p, 'utf8')));
    } catch {
      parsed = null;
    }
    this.cache.set(p, parsed);
    if (this.cache.size > FILE_CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
      for (const k of this.bodies.keys()) if (k.startsWith(`${oldest}#`)) this.bodies.delete(k);
    }
    return parsed ?? undefined;
  }

  body(file: JavaFile, m: MethodDecl): Stmt[] {
    if (m.bodyStart < 0) return [];
    const key = `${file.src.file}#${m.bodyStart}`;
    let b = this.bodies.get(key);
    if (!b) {
      b = parseBody(file.src, m.bodyStart + 1, m.bodyEnd);
      this.bodies.set(key, b);
    }
    return b;
  }

  /** Resolves a type name used in `ctx` to its declaration, using inner classes, imports, the same package and wildcard imports. */
  async resolveType(typeName: string, ctx?: JavaFile): Promise<ClassRef | undefined> {
    const t = baseType(typeName);
    if (!t || /^(int|long|short|byte|char|boolean|double|float|void|var|String|Object|Integer|Long|Boolean|Double|Float|Short|Byte|Character)$/.test(t)) return undefined;
    const parts = t.split('.');
    const simple = parts[parts.length - 1];
    if (ctx) {
      const inner = ctx.classes.find((c) => c.name === simple);
      if (inner) return { file: ctx, cls: inner };
    }
    // Inner class of another type ("Outer.Inner").
    if (parts.length >= 2 && /^[A-Z]/.test(parts[parts.length - 2])) {
      const outer = await this.resolveType(parts.slice(0, -1).join('.'), ctx);
      const inner = outer?.file.classes.find((c) => c.name === simple);
      if (inner && outer) return { file: outer.file, cls: inner };
    }
    const candidates = this.filesNamed(simple);
    if (candidates.length === 0) return undefined;
    const fqn = parts.length > 1 && /^[a-z]/.test(parts[0]) ? t : undefined;
    const preferred: string[] = [];
    if (fqn) preferred.push(fqn.slice(0, fqn.lastIndexOf('.')));
    if (ctx) {
      for (const imp of ctx.imports) if (imp.endsWith(`.${simple}`)) preferred.push(imp.slice(0, -simple.length - 1));
      preferred.push(ctx.pkg);
      for (const imp of ctx.imports) if (imp.endsWith('.*')) preferred.push(imp.slice(0, -2));
    }
    for (const pkg of preferred) {
      const dirHint = pkg.split('.').join(path.sep);
      const hit = candidates.find((c) => path.dirname(c).endsWith(dirHint));
      if (hit) {
        const f = await this.file(hit);
        const cls = f?.classes.find((c) => c.name === simple);
        if (f && cls) return { file: f, cls };
      }
    }
    const pickFrom = candidates.length === 1 || !ctx ? candidates[0] : closestTo(candidates, path.dirname(ctx.src.file));
    {
      const f = await this.file(pickFrom);
      const cls = f?.classes.find((c) => c.name === simple);
      if (f && cls) return { file: f, cls };
    }
    return undefined;
  }

  /** Methods named `name` in a class or its superclasses (closest first), preferring a matching argument count. */
  async findMethods(ref: ClassRef, name: string, argc: number): Promise<Array<{ ref: ClassRef; method: MethodDecl }>> {
    const out: Array<{ ref: ClassRef; method: MethodDecl }> = [];
    let cur: ClassRef | undefined = ref;
    for (let level = 0; cur && level < 8; level++) {
      const ms = cur.cls.methods.filter((m) => m.name === name);
      const exact = ms.filter((m) => m.params.length === argc || (m.params.some((p) => p.type.includes('...')) && argc >= m.params.length - 1));
      const pick = exact.length ? exact : ms;
      for (const m of pick) out.push({ ref: cur, method: m });
      if (out.length) break;
      const parent: string | undefined = cur.cls.extends ?? (cur.cls.kind === 'interface' ? cur.cls.implements[0] : undefined);
      cur = parent ? await this.resolveType(parent, cur.file) : undefined;
    }
    return out;
  }

  /** Field (including inherited) by name. */
  async findField(ref: ClassRef, name: string): Promise<{ ref: ClassRef; type: string; init?: string } | undefined> {
    let cur: ClassRef | undefined = ref;
    for (let level = 0; cur && level < 8; level++) {
      const f = cur.cls.fields.get(name);
      if (f) return { ref: cur, type: f.type, init: f.init };
      cur = cur.cls.extends ? await this.resolveType(cur.cls.extends, cur.file) : undefined;
    }
    return undefined;
  }

  /** Concrete classes for an interface/abstract type: EJB bean naming conventions first, then classes declaring `implements`. */
  async implementations(ref: ClassRef, limit = 3): Promise<ClassRef[]> {
    const out: ClassRef[] = [];
    const seen = new Set<string>();
    const add = (r?: ClassRef) => {
      if (!r || r.cls.kind === 'interface') return;
      const k = `${r.file.src.file}#${r.cls.name}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(r);
    };
    const base = ref.cls.name.replace(/(Remote|Local|Home|Interface|Intf|If)$/, '');
    for (const n of [`${base}Bean`, `${base}EJB`, `${base}Impl`, `${base}BeanImpl`, `${base}ServiceImpl`, `Default${base}`]) {
      if (out.length >= limit) break;
      add(await this.resolveType(n, ref.file));
    }
    if (out.length === 0) {
      const index = await this.buildImplementorIndex();
      for (const p of (index.get(ref.cls.name) ?? []).slice(0, limit * 3)) {
        const f = await this.file(p);
        for (const c of f?.classes ?? []) if (c.implements.includes(ref.cls.name) || c.extends === ref.cls.name) add({ file: f!, cls: c });
        if (out.length >= limit) break;
      }
    }
    return out.slice(0, limit);
  }

  private async buildImplementorIndex(): Promise<Map<string, string[]>> {
    if (this.implementorIndex) return this.implementorIndex;
    const index = new Map<string, string[]>();
    const files = [...this.byName.values()].flat();
    const re = /\b(?:implements|extends)\s+([\w.,<>\s]+?)\s*\{/g;
    for (let i = 0; i < files.length; i += 64) {
      await Promise.all(
        files.slice(i, i + 64).map(async (f) => {
          try {
            const text = await fs.readFile(f, 'utf8');
            for (const m of text.matchAll(re)) {
              for (const n of m[1].replace(/<[^<>]*>/g, '').split(/[\s,]+/)) {
                const simple = n.split('.').pop()!;
                if (!/^[A-Z]\w*$/.test(simple) || simple === 'implements' || simple === 'extends') continue;
                const l = index.get(simple);
                if (l) l.push(f);
                else index.set(simple, [f]);
              }
            }
          } catch {
            // unreadable file: ignore
          }
        }),
      );
    }
    this.implementorIndex = index;
    return index;
  }
}

/** Candidate sharing the longest directory prefix with `dir` (ambiguous simple names). */
function closestTo(candidates: string[], dir: string): string {
  let best = candidates[0];
  let bestLen = -1;
  for (const c of candidates) {
    const a = path.dirname(c).split(path.sep);
    const b = dir.split(path.sep);
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    if (n > bestLen) {
      bestLen = n;
      best = c;
    }
  }
  return best;
}

/** Parsed source indexes shared by every user linked to the same folders; the least recently used are evicted. */
const projects = new Map<string, JavaProject>();
const MAX_PROJECTS = 8;

/** Drops cached indexes whose roots overlap `dir` (after a codebase directory is linked again). */
export function dropProjectsUnder(dir: string): void {
  const inside = (a: string, b: string) => {
    const r = path.relative(b, a);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  for (const [key, p] of projects) if (p.roots.some((r) => inside(r, dir) || inside(dir, r))) projects.delete(key);
}

export function projectFor(roots: string[]): JavaProject {
  const key = roots.join('|');
  let p = projects.get(key);
  if (p) projects.delete(key);
  else {
    p = new JavaProject(roots);
    if (projects.size >= MAX_PROJECTS) projects.delete(projects.keys().next().value!);
  }
  projects.set(key, p);
  return p;
}
