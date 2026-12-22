/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { XMLParser } from 'fast-xml-parser';

export type XNode = Record<string, unknown>;

export class XmlSafetyError extends Error {}

const MAX_DEPTH = 200;

/**
 * Parses untrusted XML. DTDs are rejected outright so external entities and entity
 * expansion cannot be used; CDATA sections are ignored for this check because they
 * legitimately contain cached WSDL/request text.
 */
export function parseXml(xml: string, maxBytes: number): XNode {
  if (Buffer.byteLength(xml, 'utf8') > maxBytes) {
    throw new XmlSafetyError(`File exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB import limit.`);
  }
  // Scanned in document order like a parser: a comment or CDATA section ends at its first terminator, so neither can
  // be used to hide a DTD from this check (e.g. a "<![CDATA[" inside a comment).
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!(?:DOCTYPE|ENTITY)/gi)) {
    if (!m[0].startsWith('<!--') && !m[0].startsWith('<![')) throw new XmlSafetyError('Documents containing a DTD or entity declarations are not accepted.');
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    removeNSPrefix: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: false,
    isArray: (_name, _path, _leaf, isAttribute) => !isAttribute,
  });
  let doc: XNode;
  try {
    doc = parser.parse(xml, true) as XNode;
  } catch (err) {
    throw new XmlSafetyError(`Invalid XML: ${(err as Error).message}`);
  }
  checkDepth(doc, 0);
  return doc;
}

function checkDepth(node: unknown, depth: number): void {
  if (depth > MAX_DEPTH) throw new XmlSafetyError('XML nesting is too deep.');
  if (Array.isArray(node)) node.forEach((n) => checkDepth(n, depth));
  else if (node && typeof node === 'object') {
    for (const v of Object.values(node)) if (typeof v === 'object') checkDepth(v, depth + 1);
  }
}

export const localName = (name: string): string => (name.includes(':') ? name.slice(name.indexOf(':') + 1) : name);
export const prefixOf = (name: string): string => (name.includes(':') ? name.slice(0, name.indexOf(':')) : '');

/** Child elements with the given local name, regardless of namespace prefix. */
export function kids(node: unknown, name: string): XNode[] {
  const out: XNode[] = [];
  if (!node || typeof node !== 'object' || Array.isArray(node)) return out;
  for (const [key, value] of Object.entries(node as XNode)) {
    if (key.startsWith('@_') || key === '#text' || localName(key) !== name) continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      out.push(typeof v === 'object' && v !== null ? (v as XNode) : { '#text': String(v) });
    }
  }
  return out;
}

export function kid(node: unknown, name: string): XNode | undefined {
  return kids(node, name)[0];
}

/** Child elements with their qualified (prefixed) names. */
export function elements(node: unknown): Array<{ name: string; node: XNode }> {
  const out: Array<{ name: string; node: XNode }> = [];
  if (!node || typeof node !== 'object' || Array.isArray(node)) return out;
  for (const [key, value] of Object.entries(node as XNode)) {
    if (key.startsWith('@_') || key === '#text') continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      out.push({ name: key, node: typeof v === 'object' && v !== null ? (v as XNode) : { '#text': String(v) } });
    }
  }
  return out;
}

export function text(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  const t = (node as XNode)['#text'];
  return t === undefined ? '' : text(t);
}

export function attr(node: unknown, name: string): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const v = (node as XNode)[`@_${name}`];
  return v === undefined ? undefined : String(v);
}

/** Attribute by local name, ignoring any namespace prefix (e.g. xsi:type matches "type" only when unprefixed is absent). */
export function attrLocal(node: unknown, name: string): string | undefined {
  if (!node || typeof node !== 'object') return undefined;
  for (const [k, v] of Object.entries(node as XNode)) {
    if (k.startsWith('@_') && localName(k.slice(2)) === name) return String(v);
  }
  return undefined;
}

/** First root element of a parsed document. */
export function root(doc: XNode): { name: string; node: XNode } | undefined {
  return elements(doc).find((e) => !e.name.startsWith('?'));
}

/** Finds the first descendant element with a given local name (depth-first). */
export function findDescendant(node: unknown, name: string, depth = 0): XNode | undefined {
  if (depth > MAX_DEPTH) return undefined;
  for (const el of elements(node)) {
    if (localName(el.name) === name) return el.node;
    const found = findDescendant(el.node, name, depth + 1);
    if (found) return found;
  }
  return undefined;
}

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}
