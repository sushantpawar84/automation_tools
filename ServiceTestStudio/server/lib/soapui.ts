/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { createHash, randomUUID } from 'node:crypto';
import type { ImportedSoapUiTestCase, ImportedTestStep, Operation, Project, ProjectPreview, Service } from '../../shared/types.ts';
import { attr, kid, kids, localName, parseXml, root, text, type XNode } from './xml.ts';

export interface ParsedProject {
  project: Project;
  contentHash: string;
  unsupported: string[];
}

const SUPPORTED_STEP_TYPES = new Set(['request', 'restrequest']);

export function contentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** Parses a SoapUI project XML without executing scripts or contacting any endpoint. */
export function parseSoapUiProject(content: string, fileName: string, maxBytes: number): ParsedProject {
  const doc = parseXml(content, maxBytes);
  const top = root(doc);
  if (!top || localName(top.name) !== 'soapui-project') {
    throw new Error('Not a SoapUI project: the root element must be soapui-project.');
  }
  const p = top.node;
  const projectId = randomUUID().slice(0, 8);
  const warnings: string[] = [];
  const unsupported: string[] = [];
  const services: Service[] = [];
  const usedNames = new Map<string, number>();

  kids(p, 'interface').forEach((iface, index) => {
    const type = attr(iface, 'type');
    const baseName = attr(iface, 'name') ?? `Interface ${index + 1}`;
    const seen = (usedNames.get(baseName) ?? 0) + 1;
    usedNames.set(baseName, seen);
    const name = seen > 1 ? `${baseName} [${seen}]` : baseName;
    const serviceId = `${projectId}-s${index + 1}`;
    const endpoints = kids(kid(iface, 'endpoints'), 'endpoint').map((e) => text(e)).filter(Boolean);
    if (type === 'wsdl') {
      services.push({
        id: serviceId,
        projectId,
        name,
        protocol: 'SOAP',
        soapVersion: attr(iface, 'soapVersion') === '1_2' ? '1.2' : '1.1',
        endpoints,
        wsdlUrl: attr(iface, 'definition'),
        operations: parseSoapOperations(iface, serviceId),
      });
    } else if (type === 'rest') {
      services.push({
        id: serviceId,
        projectId,
        name,
        protocol: 'REST',
        endpoints,
        wsdlUrl: undefined,
        operations: parseRestResources(iface, serviceId),
      });
    } else {
      unsupported.push(`Interface "${baseName}" has unsupported type "${type ?? 'unknown'}" and was not imported.`);
    }
  });

  if (services.length === 0) warnings.push('No SOAP or REST interfaces were found in this project.');

  const importedTestCases = parseTestSuites(p, services, unsupported);
  if (importedTestCases.length === 0) {
    warnings.push('The project contains no SoapUI test cases. Named requests are imported as request examples, not as test cases.');
  }

  const project: Project = {
    id: projectId,
    name: attr(p, 'name') ?? fileName.replace(/\.xml$/i, ''),
    source: 'soapui',
    soapUiVersion: attr(p, 'soapui-version'),
    fileName,
    importedAt: new Date().toISOString(),
    services,
    importedTestCases,
    warnings: [...warnings, ...unsupported],
  };
  return { project, contentHash: contentHash(content), unsupported };
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}~${n}`;
  used.add(id);
  return id;
}

function parseSoapOperations(iface: XNode, serviceId: string): Operation[] {
  const used = new Set<string>();
  return kids(iface, 'operation').map((op) => {
    const name = attr(op, 'name') ?? 'Operation';
    const action = attr(op, 'action');
    return {
      id: uniqueId(`${serviceId}/${name}`, used),
      name,
      soapAction: action ? action : undefined,
      requests: kids(op, 'call').map((call) => ({
        name: attr(call, 'name') ?? 'Request',
        body: text(kid(call, 'request')),
        mediaType: 'text/xml',
        endpoint: text(kid(call, 'endpoint')) || undefined,
      })),
    };
  });
}

function joinPath(parent: string, child: string): string {
  if (!parent) return child;
  return `${parent.replace(/\/+$/, '')}/${child.replace(/^\/+/, '')}`;
}

function parseRestResources(iface: XNode, serviceId: string): Operation[] {
  const used = new Set<string>();
  const out: Operation[] = [];
  const walk = (resource: XNode, parentPath: string) => {
    const path = joinPath(parentPath, attr(resource, 'path') ?? '');
    const resourceName = attr(resource, 'name') ?? path;
    for (const method of kids(resource, 'method')) {
      const httpMethod = (attr(method, 'method') ?? 'GET').toUpperCase();
      out.push({
        id: uniqueId(`${serviceId}/${httpMethod} ${path}`, used),
        name: `${resourceName} (${httpMethod})`,
        method: httpMethod,
        path,
        restMethodName: attr(method, 'name'),
        requests: kids(method, 'request').map((req) => ({
          name: attr(req, 'name') ?? 'Request',
          body: text(kid(req, 'request')),
          mediaType: attr(req, 'mediaType'),
          endpoint: text(kid(req, 'endpoint')) || undefined,
        })),
      });
    }
    for (const child of kids(resource, 'resource')) walk(child, path);
  };
  for (const resource of kids(iface, 'resource')) walk(resource, '');
  return out;
}

function parseTestSuites(p: XNode, services: Service[], unsupported: string[]): ImportedSoapUiTestCase[] {
  const out: ImportedSoapUiTestCase[] = [];
  for (const suite of kids(p, 'testSuite')) {
    const suiteName = attr(suite, 'name') ?? 'Suite';
    for (const tc of kids(suite, 'testCase')) {
      const caseName = attr(tc, 'name') ?? 'Test case';
      const steps: ImportedTestStep[] = kids(tc, 'testStep').map((step) => {
        const type = attr(step, 'type') ?? 'unknown';
        const name = attr(step, 'name') ?? type;
        if (!SUPPORTED_STEP_TYPES.has(type)) {
          const reason = `Step type "${type}" is not supported; it is listed but will not be executed.`;
          unsupported.push(`${suiteName} / ${caseName} / ${name}: ${reason}`);
          return { name, type, supported: false, reason };
        }
        return mapStep(step, type, name, services);
      });
      out.push({ suite: suiteName, name: caseName, disabled: attr(tc, 'disabled') === 'true', steps });
    }
  }
  return out;
}

function mapStep(step: XNode, type: string, name: string, services: Service[]): ImportedTestStep {
  const cfg = kid(step, 'config');
  if (type === 'request') {
    const ifaceName = text(kid(cfg, 'interface'));
    const opName = text(kid(cfg, 'operation'));
    const svc = services.find((s) => s.protocol === 'SOAP' && (s.name === ifaceName || s.name.startsWith(`${ifaceName} [`)));
    const op = svc?.operations.find((o) => o.name === opName);
    const body = text(kid(kid(cfg, 'request'), 'request'));
    return op
      ? { name, type, supported: true, operationId: op.id, body }
      : { name, type, supported: false, body, reason: `Operation "${ifaceName}/${opName}" was not found in the project.` };
  }
  const serviceName = attr(cfg, 'service') ?? '';
  const resourcePath = attr(cfg, 'resourcePath') ?? '';
  const methodName = attr(cfg, 'methodName') ?? '';
  const restReq = kid(cfg, 'restRequest');
  const body = text(kid(restReq, 'request'));
  const svc = services.find((s) => s.protocol === 'REST' && (s.name === serviceName || s.name.startsWith(`${serviceName} [`)));
  const candidates = svc?.operations.filter((o) => o.path === resourcePath) ?? [];
  const op = candidates.find((o) => methodName !== '' && o.restMethodName === methodName) ?? (candidates.length === 1 ? candidates[0] : undefined);
  return op
    ? { name, type, supported: true, operationId: op.id, body }
    : {
        name,
        type,
        supported: false,
        body,
        reason: `REST resource "${resourcePath}" (${methodName || 'unknown method'}) could not be matched to a single operation.`,
      };
}

export function previewOf(parsed: ParsedProject, duplicateOf?: string): ProjectPreview {
  const { project, unsupported } = parsed;
  const ops = project.services.flatMap((s) => s.operations);
  return {
    name: project.name,
    soapUiVersion: project.soapUiVersion,
    serviceCount: project.services.length,
    soapServices: project.services.filter((s) => s.protocol === 'SOAP').length,
    restServices: project.services.filter((s) => s.protocol === 'REST').length,
    operationCount: ops.length,
    requestExampleCount: ops.reduce((n, o) => n + o.requests.length, 0),
    testCaseCount: project.importedTestCases.length,
    unsupportedCount: unsupported.length,
    warnings: project.warnings,
    duplicateOf,
    services: project.services.map((s) => ({ name: s.name, protocol: s.protocol, operations: s.operations.length })),
  };
}
