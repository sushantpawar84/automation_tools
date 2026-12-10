/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { Operation, Project, Service, WsdlPreview } from '../../shared/types.ts';
import { config } from '../config.ts';
import { safeFetch } from './http.ts';
import { attr, elements, kid, kids, localName, parseXml, root, type XNode } from './xml.ts';

const XSD_NS = 'http://www.w3.org/2001/XMLSchema';
const SOAP11_BINDING_NS = 'http://schemas.xmlsoap.org/wsdl/soap/';
const SOAP12_BINDING_NS = 'http://schemas.xmlsoap.org/wsdl/soap12/';
const SOAP11_ENV = 'http://schemas.xmlsoap.org/soap/envelope/';
const SOAP12_ENV = 'http://www.w3.org/2003/05/soap-envelope';
const MAX_DOCUMENTS = 20;
const MAX_TEMPLATE_DEPTH = 8;

type NsMap = Record<string, string>;

interface SchemaDoc {
  tns: string;
  ns: NsMap;
  qualified: boolean;
  node: XNode;
}

interface QName {
  ns: string;
  local: string;
}

interface WsdlModel {
  url: string;
  tns: string;
  messages: Map<string, { node: XNode; ns: NsMap }>;
  portTypes: Map<string, { node: XNode; ns: NsMap }>;
  bindings: Map<string, { node: XNode; ns: NsMap }>;
  services: Array<{ node: XNode; ns: NsMap }>;
  schemas: SchemaDoc[];
  warnings: string[];
}

function nsDecls(node: XNode, inherited: NsMap = {}): NsMap {
  const out: NsMap = { ...inherited };
  for (const [k, v] of Object.entries(node)) {
    if (k === '@_xmlns') out[''] = String(v);
    else if (k.startsWith('@_xmlns:')) out[k.slice(8)] = String(v);
  }
  return out;
}

function qname(value: string | undefined, ns: NsMap): QName | undefined {
  if (!value) return undefined;
  const i = value.indexOf(':');
  return i < 0 ? { ns: ns[''] ?? '', local: value } : { ns: ns[value.slice(0, i)] ?? '', local: value.slice(i + 1) };
}

const key = (q: QName) => `{${q.ns}}${q.local}`;

/** Namespace URI of a child element's qualified name. */
function nsOfElement(name: string, ns: NsMap): string {
  const i = name.indexOf(':');
  return i < 0 ? (ns[''] ?? '') : (ns[name.slice(0, i)] ?? '');
}

async function fetchXml(url: string, seen: Set<string>, warnings: string[]): Promise<XNode | undefined> {
  if (seen.has(url)) return undefined;
  if (seen.size >= MAX_DOCUMENTS) {
    warnings.push(`Document limit (${MAX_DOCUMENTS}) reached; "${url}" was not loaded.`);
    return undefined;
  }
  seen.add(url);
  const res = await safeFetch(url, { maxBytes: config.maxImportBytes });
  if (res.status !== 200) throw new Error(`Retrieving "${url}" returned HTTP ${res.status}.`);
  if (res.truncated) throw new Error(`"${url}" exceeds the size limit.`);
  return parseXml(res.body, config.maxImportBytes);
}

export async function loadWsdl(url: string): Promise<WsdlModel> {
  const seen = new Set<string>();
  const model: WsdlModel = {
    url,
    tns: '',
    messages: new Map(),
    portTypes: new Map(),
    bindings: new Map(),
    services: [],
    schemas: [],
    warnings: [],
  };

  const loadSchema = async (schemaNode: XNode, inherited: NsMap, baseUrl: string) => {
    const ns = nsDecls(schemaNode, inherited);
    model.schemas.push({ tns: attr(schemaNode, 'targetNamespace') ?? '', ns, qualified: attr(schemaNode, 'elementFormDefault') === 'qualified', node: schemaNode });
    for (const imp of [...kids(schemaNode, 'import'), ...kids(schemaNode, 'include')]) {
      const loc = attr(imp, 'schemaLocation');
      if (!loc) continue;
      const target = new URL(loc, baseUrl).toString();
      try {
        const doc = await fetchXml(target, seen, model.warnings);
        const r = doc && root(doc);
        if (r && localName(r.name) === 'schema') await loadSchema(r.node, {}, target);
      } catch (err) {
        model.warnings.push(`Schema "${target}" could not be loaded: ${(err as Error).message}. Templates may be incomplete.`);
      }
    }
  };

  const loadDefinitions = async (docUrl: string, isRoot: boolean) => {
    const doc = await fetchXml(docUrl, seen, model.warnings);
    if (!doc) return;
    const r = root(doc);
    if (!r || localName(r.name) !== 'definitions') {
      if (r && localName(r.name) === 'description') throw new Error('WSDL 2.0 documents are not supported.');
      throw new Error(`"${docUrl}" is not a WSDL 1.1 document.`);
    }
    const defs = r.node;
    const ns = nsDecls(defs);
    const tns = attr(defs, 'targetNamespace') ?? '';
    if (isRoot) model.tns = tns;
    for (const imp of kids(defs, 'import')) {
      const loc = attr(imp, 'location');
      if (!loc) continue;
      const target = new URL(loc, docUrl).toString();
      try {
        await loadDefinitions(target, false);
      } catch (err) {
        model.warnings.push(`Imported WSDL "${target}" could not be loaded: ${(err as Error).message}`);
      }
    }
    for (const types of kids(defs, 'types')) {
      for (const el of elements(types)) {
        if (localName(el.name) === 'schema') await loadSchema(el.node, ns, docUrl);
      }
    }
    const add = (map: Map<string, { node: XNode; ns: NsMap }>, tag: string) => {
      for (const n of kids(defs, tag)) map.set(key({ ns: tns, local: attr(n, 'name') ?? '' }), { node: n, ns });
    };
    add(model.messages, 'message');
    add(model.portTypes, 'portType');
    add(model.bindings, 'binding');
    for (const s of kids(defs, 'service')) model.services.push({ node: s, ns });
  };

  await loadDefinitions(url, true);
  if (model.services.length === 0) model.warnings.push('The WSDL defines no services.');
  return model;
}

function bindingInfo(model: WsdlModel, bindingQ: QName | undefined) {
  const b = bindingQ && model.bindings.get(key(bindingQ));
  if (!b) return undefined;
  let soapVersion: '1.1' | '1.2' | undefined;
  for (const el of elements(b.node)) {
    if (localName(el.name) !== 'binding') continue;
    const uri = nsOfElement(el.name, nsDecls(el.node, b.ns));
    if (uri === SOAP11_BINDING_NS) soapVersion = '1.1';
    else if (uri === SOAP12_BINDING_NS) soapVersion = '1.2';
  }
  return { binding: b, soapVersion };
}

export function previewWsdl(model: WsdlModel): WsdlPreview {
  const services: WsdlPreview['services'] = model.services.map(({ node, ns }) => ({
    name: attr(node, 'name') ?? 'Service',
    ports: kids(node, 'port').flatMap((port) => {
      const bq = qname(attr(port, 'binding'), ns);
      const info = bindingInfo(model, bq);
      if (!info || !info.soapVersion) return [];
      return [{
        name: attr(port, 'name') ?? 'Port',
        binding: bq?.local ?? '',
        soapVersion: info.soapVersion,
        endpoint: attr(kid(port, 'address'), 'location') ?? '',
        operations: kids(info.binding.node, 'operation').map((o) => attr(o, 'name') ?? ''),
      }];
    }),
  }));
  const warnings = [...model.warnings];
  if (services.every((s) => s.ports.length === 0)) warnings.push('No SOAP 1.1 or 1.2 ports were found.');
  return { url: model.url, targetNamespace: model.tns, services, warnings };
}

// ---- Template generation ---------------------------------------------------

class TemplateBuilder {
  private prefixes = new Map<string, string>();
  private readonly schemas: SchemaDoc[];
  private readonly warnings: Set<string>;
  constructor(schemas: SchemaDoc[], warnings: Set<string>) {
    this.schemas = schemas;
    this.warnings = warnings;
  }

  prefixFor(ns: string): string {
    if (!ns) return '';
    let p = this.prefixes.get(ns);
    if (!p) {
      p = this.prefixes.size === 0 ? 'ser' : `ns${this.prefixes.size}`;
      this.prefixes.set(ns, p);
    }
    return p;
  }

  declarations(): string {
    return [...this.prefixes].map(([ns, p]) => ` xmlns:${p}="${ns}"`).join('');
  }

  private findTop(kind: 'element' | 'complexType' | 'simpleType', q: QName): { node: XNode; schema: SchemaDoc } | undefined {
    for (const schema of this.schemas) {
      if (schema.tns !== q.ns) continue;
      const node = kids(schema.node, kind).find((n) => attr(n, 'name') === q.local);
      if (node) return { node, schema };
    }
    return undefined;
  }

  topElement(q: QName, indent: string): string {
    const found = this.findTop('element', q);
    if (!found) {
      this.warnings.add(`Element ${key(q)} was not found in the loaded schemas; a placeholder was used.`);
      return `${indent}<${this.qualify(q.ns, q.local)}>?</${this.qualify(q.ns, q.local)}>`;
    }
    return this.element(found.node, found.schema, true, indent, 0, new Set());
  }

  private qualify(ns: string, local: string): string {
    const p = this.prefixFor(ns);
    return p ? `${p}:${local}` : local;
  }

  private element(node: XNode, schema: SchemaDoc, topLevel: boolean, indent: string, depth: number, stack: Set<string>): string {
    const ref = qname(attr(node, 'ref'), schema.ns);
    if (ref) {
      const target = this.findTop('element', ref);
      if (!target) return `${indent}<!-- unresolved element reference ${ref.local} -->`;
      return this.annotate(node, this.element(target.node, target.schema, true, indent, depth, stack), indent);
    }
    const name = attr(node, 'name') ?? 'element';
    const tag = topLevel || schema.qualified ? this.qualify(schema.tns, name) : name;
    let inner: string | undefined;
    const typeQ = qname(attr(node, 'type'), schema.ns);
    const inline = kid(node, 'complexType');
    if (depth >= MAX_TEMPLATE_DEPTH) inner = undefined;
    else if (inline) inner = this.complex(inline, schema, indent + '  ', depth, stack);
    else if (typeQ && typeQ.ns !== XSD_NS) {
      const ct = this.findTop('complexType', typeQ);
      const k = key(typeQ);
      if (ct && !stack.has(k)) {
        stack.add(k);
        inner = this.complex(ct.node, ct.schema, indent + '  ', depth, stack);
        stack.delete(k);
      }
    }
    const body = inner === undefined ? `${indent}<${tag}>?</${tag}>` : inner === '' ? `${indent}<${tag}/>` : `${indent}<${tag}>\n${inner}\n${indent}</${tag}>`;
    return topLevel ? body : this.annotate(node, body, indent);
  }

  private annotate(node: XNode, body: string, indent: string): string {
    const min = attr(node, 'minOccurs');
    const max = attr(node, 'maxOccurs');
    const notes: string[] = [];
    if (min === '0') notes.push(max && max !== '1' ? 'Zero or more repetitions:' : 'Optional:');
    else if (max && max !== '1') notes.push('1 or more repetitions:');
    return notes.length ? `${indent}<!--${notes.join(' ')}-->\n${body}` : body;
  }

  private complex(ct: XNode, schema: SchemaDoc, indent: string, depth: number, stack: Set<string>): string {
    const parts: string[] = [];
    const content = kid(ct, 'complexContent');
    const ext = content && (kid(content, 'extension') ?? kid(content, 'restriction'));
    if (ext) {
      const base = qname(attr(ext, 'base'), schema.ns);
      const baseType = base && base.ns !== XSD_NS ? this.findTop('complexType', base) : undefined;
      if (baseType && !stack.has(key(base!))) {
        stack.add(key(base!));
        const inherited = this.complex(baseType.node, baseType.schema, indent, depth, stack);
        stack.delete(key(base!));
        if (inherited) parts.push(inherited);
      }
      const own = this.particles(ext, schema, indent, depth, stack);
      if (own) parts.push(own);
    } else {
      const own = this.particles(ct, schema, indent, depth, stack);
      if (own) parts.push(own);
    }
    return parts.join('\n');
  }

  private particles(node: XNode, schema: SchemaDoc, indent: string, depth: number, stack: Set<string>): string {
    const out: string[] = [];
    for (const group of [...kids(node, 'sequence'), ...kids(node, 'all'), ...kids(node, 'choice')]) {
      const isChoice = kids(node, 'choice').includes(group);
      if (isChoice) out.push(`${indent}<!--You have a CHOICE of the next items at this level-->`);
      for (const el of elements(group)) {
        const ln = localName(el.name);
        if (ln === 'element') out.push(this.element(el.node, schema, false, indent, depth + 1, stack));
        else if (ln === 'sequence' || ln === 'choice' || ln === 'all') {
          const nested = this.particles({ [el.name]: [el.node] }, schema, indent, depth, stack);
          if (nested) out.push(nested);
        } else if (ln === 'any') out.push(`${indent}<!--You may enter ANY elements at this point-->`);
      }
    }
    return out.join('\n');
  }
}

function buildEnvelope(model: WsdlModel, bindingNode: { node: XNode; ns: NsMap }, opName: string, soapVersion: '1.1' | '1.2', warnings: Set<string>): string {
  const builder = new TemplateBuilder(model.schemas, warnings);
  const bindingType = qname(attr(bindingNode.node, 'type'), bindingNode.ns);
  const portType = bindingType && model.portTypes.get(key(bindingType));
  const ptOp = portType && kids(portType.node, 'operation').find((o) => attr(o, 'name') === opName);
  const inputMsgQ = ptOp && qname(attr(kid(ptOp, 'input'), 'message'), portType!.ns);
  const message = inputMsgQ && model.messages.get(key(inputMsgQ));
  const bodyLines: string[] = [];
  if (!message) {
    warnings.add(`Input message for operation "${opName}" could not be resolved.`);
    bodyLines.push('      <!-- request body could not be generated from the WSDL -->');
  } else {
    const parts = kids(message.node, 'part');
    const rpc = parts.some((p) => attr(p, 'type'));
    if (rpc) {
      const ns = model.tns;
      const wrapper = `${builder.prefixFor(ns)}:${opName}`;
      bodyLines.push(`      <${wrapper}>`);
      for (const p of parts) bodyLines.push(`         <${attr(p, 'name')}>?</${attr(p, 'name')}>`);
      bodyLines.push(`      </${wrapper}>`);
    } else {
      for (const p of parts) {
        const q = qname(attr(p, 'element'), message.ns);
        if (q) bodyLines.push(builder.topElement(q, '      '));
      }
    }
  }
  const envNs = soapVersion === '1.2' ? SOAP12_ENV : SOAP11_ENV;
  return `<soapenv:Envelope xmlns:soapenv="${envNs}"${builder.declarations()}>\n   <soapenv:Header/>\n   <soapenv:Body>\n${bodyLines.join('\n')}\n   </soapenv:Body>\n</soapenv:Envelope>`;
}

/** Creates a SOAP service (with generated, editable request templates) from a selected WSDL port. */
export function serviceFromWsdl(model: WsdlModel, serviceName: string, portName: string, projectName: string): { project: Project; warnings: string[] } {
  const svc = model.services.find((s) => attr(s.node, 'name') === serviceName);
  const port = svc && kids(svc.node, 'port').find((p) => attr(p, 'name') === portName);
  if (!svc || !port) throw new Error(`Port "${serviceName}/${portName}" was not found in the WSDL.`);
  const bq = qname(attr(port, 'binding'), svc.ns);
  const info = bindingInfo(model, bq);
  if (!info || !info.soapVersion) throw new Error('The selected port does not use a SOAP 1.1 or 1.2 binding.');
  const projectId = randomUUID().slice(0, 8);
  const serviceId = `${projectId}-s1`;
  const warnings = new Set<string>(model.warnings);
  const endpoint = attr(kid(port, 'address'), 'location') ?? '';
  const operations: Operation[] = kids(info.binding.node, 'operation').map((bop) => {
    const name = attr(bop, 'name') ?? 'Operation';
    const soapOp = kid(bop, 'operation');
    return {
      id: `${serviceId}/${name}`,
      name,
      soapAction: attr(soapOp, 'soapAction') || undefined,
      requests: [{ name: 'Generated template', body: buildEnvelope(model, info.binding, name, info.soapVersion!, warnings), mediaType: 'text/xml', endpoint }],
    };
  });
  const service: Service = {
    id: serviceId,
    projectId,
    name: `${portName} (${bq?.local ?? 'binding'})`,
    protocol: 'SOAP',
    soapVersion: info.soapVersion,
    endpoints: endpoint ? [endpoint] : [],
    wsdlUrl: model.url,
    operations,
  };
  const project: Project = {
    id: projectId,
    name: projectName || serviceName,
    source: 'wsdl',
    importedAt: new Date().toISOString(),
    services: [service],
    importedTestCases: [],
    warnings: [...warnings],
  };
  return { project, warnings: [...warnings] };
}
