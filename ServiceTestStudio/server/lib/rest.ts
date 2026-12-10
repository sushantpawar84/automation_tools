/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { randomUUID } from 'node:crypto';
import type { Operation, Project, Service } from '../../shared/types.ts';
import { ValidationError } from './store.ts';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

export interface RestImport {
  url: string;
  methods: string[];
  serviceName?: string;
  projectName?: string;
  body?: string;
}

/** Splits "https://host:port/path/{id}?q=1" into its endpoint and resource path without encoding {placeholders}. */
export function splitRestUrl(input: string): { endpoint: string; path: string } {
  const raw = input.trim();
  const m = raw.match(/^(https?:\/\/[^/?#\s]+)([^#\s]*)$/i);
  if (!m) throw new ValidationError('Enter a full http:// or https:// URL, e.g. https://host/api/accounts/{accountId}.');
  let endpoint: string;
  try {
    const u = new URL(m[1]);
    if (u.username || u.password) throw new ValidationError('Credentials must not be embedded in the URL; use environment variables instead.');
    endpoint = `${u.protocol}//${u.host}`;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError(`"${raw}" is not a valid URL.`);
  }
  const path = m[2] && m[2] !== '/' ? (m[2].startsWith('/') ? m[2] : `/${m[2]}`) : '/';
  return { endpoint, path };
}

/** Creates a REST service with one operation per HTTP method for the given resource URL. */
export function serviceFromRestUrl(req: RestImport): Project {
  const { endpoint, path } = splitRestUrl(req.url);
  const methods = [...new Set(req.methods.map((x) => String(x).toUpperCase()))].filter((x) => METHODS.includes(x));
  if (methods.length === 0) throw new ValidationError('Select at least one HTTP method.');
  const projectId = randomUUID().slice(0, 8);
  const serviceId = `${projectId}-s1`;
  const resource = path.split('?')[0];
  const lastSegment = resource.split('/').filter((s) => s && !/^\{.*\}$/.test(s)).pop() ?? 'root';
  const serviceName = (req.serviceName?.trim() || `${new URL(endpoint).hostname}${resource === '/' ? '' : resource}`).slice(0, 120);
  const body = typeof req.body === 'string' && req.body.trim() ? req.body.slice(0, 1_000_000) : '{\n}';
  const operations: Operation[] = methods.map((method) => ({
    id: `${serviceId}/${method}-${lastSegment}`,
    name: `${method} ${resource}`,
    method,
    path,
    requests: [{ name: 'Request template', body: WITH_BODY.has(method) ? body : '', mediaType: WITH_BODY.has(method) ? 'application/json' : undefined, endpoint }],
  }));
  const service: Service = { id: serviceId, projectId, name: serviceName, protocol: 'REST', endpoints: [endpoint], operations };
  return {
    id: projectId,
    name: (req.projectName?.trim() || serviceName).slice(0, 120),
    source: 'rest',
    importedAt: new Date().toISOString(),
    services: [service],
    importedTestCases: [],
    warnings: [],
  };
}
