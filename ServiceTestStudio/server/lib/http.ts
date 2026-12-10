/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { config } from '../config.ts';

export class PolicyError extends Error {}

/** True when `host` (or `host:port`) matches an allow-list entry: `*` (any host), `*.example.com` (the domain and its sub-domains), `host` or `host:port`. */
export function hostAllowed(host: string, hostPort: string, allowedHosts: string[]): boolean {
  return allowedHosts.some((entry) => {
    const e = entry.trim().toLowerCase();
    if (e === '*') return true;
    if (e.startsWith('*.')) {
      const domain = e.slice(2);
      const h = domain.includes(':') ? hostPort : host;
      return h === domain || h.endsWith(`.${domain}`);
    }
    return e === hostPort || e === host;
  });
}

/** Validates a target URL against the administrator-configured allowlist. */
export function checkUrl(raw: string, allowedHosts: string[] = config.allowedHosts): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PolicyError(`"${raw}" is not a valid absolute URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PolicyError(`Protocol ${url.protocol} is not allowed; use http or https.`);
  }
  if (url.username || url.password) {
    throw new PolicyError('Credentials embedded in URLs are not allowed; use environment variables instead.');
  }
  const host = url.hostname.toLowerCase();
  const hostPort = url.port ? `${host}:${url.port}` : host;
  if (!hostAllowed(host, hostPort, allowedHosts)) {
    throw new PolicyError(
      `Host "${hostPort}" is not in the allowed host list. An administrator can add it via STS_ALLOWED_HOSTS.`,
    );
  }
  return url;
}

export interface FetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
  finalUrl: string;
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

/** Fetch with allowlist enforcement on every redirect hop, a timeout and a response size cap. TLS verification is never disabled. */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<FetchResult> {
  const maxBytes = opts.maxBytes ?? config.maxResponseBytes;
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? config.requestTimeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let url = checkUrl(rawUrl);
  let method = (opts.method ?? 'GET').toUpperCase();
  let body = opts.body;
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, { method, headers: opts.headers, body: method === 'GET' || method === 'HEAD' ? undefined : body, redirect: 'manual', signal });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      if (hop >= (opts.maxRedirects ?? 3)) throw new PolicyError('Too many redirects.');
      url = checkUrl(new URL(location, url).toString());
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    const { text, truncated } = await readLimited(res, maxBytes);
    return { status: res.status, headers, body: text, truncated, finalUrl: url.toString() };
  }
}

async function readLimited(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}
