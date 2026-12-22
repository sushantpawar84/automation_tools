/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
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
  const literal = host.replace(/^\[|\]$/g, '');
  if (isIP(literal)) assertAddressAllowed(literal, host, hostPort, allowedHosts);
  return url;
}

// Addresses that reach the studio's own machine or cloud metadata services; private networks are optional (see below).
const ALWAYS_BLOCKED = new BlockList();
ALWAYS_BLOCKED.addSubnet('0.0.0.0', 8, 'ipv4');
ALWAYS_BLOCKED.addSubnet('127.0.0.0', 8, 'ipv4');
ALWAYS_BLOCKED.addSubnet('169.254.0.0', 16, 'ipv4');
ALWAYS_BLOCKED.addSubnet('224.0.0.0', 4, 'ipv4');
ALWAYS_BLOCKED.addSubnet('240.0.0.0', 4, 'ipv4');
ALWAYS_BLOCKED.addAddress('::', 'ipv6');
ALWAYS_BLOCKED.addAddress('::1', 'ipv6');
ALWAYS_BLOCKED.addSubnet('fe80::', 10, 'ipv6');
ALWAYS_BLOCKED.addSubnet('ff00::', 8, 'ipv6');
const PRIVATE = new BlockList();
PRIVATE.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');

/** Why an address may not be contacted, or undefined. IPv4-mapped IPv6 addresses are checked as IPv4. */
export function blockedAddress(ip: string, blockPrivate = config.blockPrivateNetworks): string | undefined {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1] ?? ip;
  const type = isIP(mapped) === 6 ? 'ipv6' : 'ipv4';
  if (ALWAYS_BLOCKED.check(mapped, type)) return 'a loopback, link-local (e.g. cloud metadata), unspecified or multicast address';
  if (blockPrivate && PRIVATE.check(mapped, type)) return 'a private network address (STS_BLOCK_PRIVATE_NETWORKS is on)';
  return undefined;
}

/** Hosts listed by name (not via `*`) in STS_ALLOWED_HOSTS may use any address, e.g. a mock service on 127.0.0.1. */
const listedExplicitly = (host: string, hostPort: string, allowedHosts: string[]) => allowedHosts.some((e) => e !== '*' && !e.startsWith('*.') && (e === host || e === hostPort));

function assertAddressAllowed(ip: string, host: string, hostPort: string, allowedHosts: string[]): void {
  if (listedExplicitly(host, hostPort, allowedHosts)) return;
  const why = blockedAddress(ip);
  if (why) throw new PolicyError(`Host "${hostPort}" resolves to ${ip}, ${why}, which the studio does not contact. An administrator can allow this exact host via STS_ALLOWED_HOSTS.`);
}

/** DNS lookup for outgoing requests: every resolved address is checked, and the connection uses a checked address (no DNS rebinding). */
function guardedLookup(host: string, hostPort: string, allowedHosts: string[]) {
  return (hostname: string, options: LookupOptions, callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '', 0);
      try {
        for (const a of addresses) assertAddressAllowed(a.address, host, hostPort, allowedHosts);
      } catch (e) {
        return callback(e as NodeJS.ErrnoException, '', 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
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

/** Fetch with allowlist and address checks on every redirect hop, a timeout and a response size cap. TLS verification is never disabled. */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<FetchResult> {
  const maxBytes = opts.maxBytes ?? config.maxResponseBytes;
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? config.requestTimeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let url = checkUrl(rawUrl);
  let method = (opts.method ?? 'GET').toUpperCase();
  let body = opts.body;
  for (let hop = 0; ; hop++) {
    const res = await send(url, method, opts.headers ?? {}, method === 'GET' || method === 'HEAD' ? undefined : body, signal, maxBytes);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= (opts.maxRedirects ?? 3)) throw new PolicyError('Too many redirects.');
      url = checkUrl(new URL(location, url).toString());
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    return { status: res.status, headers: res.headers, body: res.text, truncated: res.truncated, finalUrl: url.toString() };
  }
}

/** One HTTP(S) request without following redirects; the connection only goes to addresses that pass the checks. */
function send(url: URL, method: string, headers: Record<string, string>, body: string | undefined, signal: AbortSignal, maxBytes: number): Promise<{ status: number; headers: Record<string, string>; text: string; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError(signal));
    const host = url.hostname.toLowerCase();
    const hostPort = url.port ? `${host}:${url.port}` : host;
    const payload = body === undefined ? undefined : Buffer.from(body, 'utf8');
    const outHeaders: Record<string, string> = { ...headers };
    if (payload && !Object.keys(outHeaders).some((k) => k.toLowerCase() === 'content-length')) outHeaders['Content-Length'] = String(payload.length);
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method, headers: outHeaders, lookup: guardedLookup(host, hostPort, config.allowedHosts), signal }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : v;
      const finish = () => resolve({ status: res.statusCode ?? 0, headers: out, text: Buffer.concat(chunks).toString('utf8'), truncated });
      res.on('data', (chunk: Buffer) => {
        if (truncated) return;
        if (size + chunk.length > maxBytes) {
          chunks.push(chunk.subarray(0, maxBytes - size));
          truncated = true;
          res.destroy();
          finish();
          return;
        }
        chunks.push(chunk);
        size += chunk.length;
      });
      res.on('end', () => !truncated && finish());
      res.on('error', (e) => !truncated && reject(signal.aborted ? abortError(signal) : e));
    });
    req.on('error', (e) => reject(signal.aborted ? abortError(signal) : e));
    if (payload) req.write(payload);
    req.end();
  });
}

/** The abort reason, so a timeout keeps its TimeoutError name for the run report. */
const abortError = (signal: AbortSignal) => (signal.reason instanceof Error ? signal.reason : new Error('The request was aborted.'));
