/* Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE. */
export class ApiError extends Error {
  readonly status: number;
  readonly details?: { reason?: string };
  constructor(message: string, status: number, details?: { reason?: string }) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const ACT_AS_KEY = 'sts-act-as';
let actAs: string | undefined = sessionStorage.getItem(ACT_AS_KEY) ?? undefined;

/** User an administrator works for; sent with every request and kept for the browser tab's lifetime. */
export function setActAs(userId: string | undefined): void {
  actAs = userId;
  if (userId) sessionStorage.setItem(ACT_AS_KEY, userId);
  else sessionStorage.removeItem(ACT_AS_KEY);
}
export const getActAs = () => actAs;

/** Fired when the server reports that the session ended or the password must be changed. */
export const AUTH_EVENT = 'sts-auth-required';

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-STS-Request'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (actAs) headers['X-STS-Act-As'] = actAs;
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal });
  } catch (err) {
    if (isAbort(err)) throw err;
    throw new ApiError('Could not reach the Service Test Studio server. Check that it is running.', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string; details?: { reason?: string } };
  signal?.throwIfAborted();
  if (!res.ok) {
    const reason = data.details?.reason;
    if (!url.startsWith('/api/auth/') && (reason === 'unauthenticated' || reason === 'passwordChange' || reason === 'actAsMissing')) {
      window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: reason }));
    }
    throw new ApiError(data.error ?? `Request failed (HTTP ${res.status}).`, res.status, data.details);
  }
  return data as T;
}

/** True for the error thrown when a request is cancelled with an AbortController. */
export const isAbort = (err: unknown) => (err as Error | undefined)?.name === 'AbortError';

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown, signal?: AbortSignal) => request<T>('POST', url, body ?? {}, signal),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: (url: string) => request<void>('DELETE', url),
};

export function readFileText(file: File): Promise<string> {
  return file.text();
}

export function downloadText(fileName: string, content: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const newId = () => crypto.randomUUID().slice(0, 8);
