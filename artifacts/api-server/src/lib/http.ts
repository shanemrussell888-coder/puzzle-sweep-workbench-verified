/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const UA = "PuzzleSweepWorkbench/1.0 (+public blockchain data only)";

export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": UA, ...(init.headers ?? {}) } });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new Error(`Timed out after ${timeoutMs / 1000}s`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** Fetch and read the whole body under one deadline (a stalled body must not hang a scan). */
async function fetchBody(url: string, timeoutMs = 12_000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": UA } });
    if (!r.ok) {
      r.body?.cancel().catch(() => {});
      throw new HttpError(r.status, `HTTP ${r.status}${r.status === 429 ? " (rate limited)" : ""}`);
    }
    return await r.text();
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new Error(`Timed out after ${timeoutMs / 1000}s`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export async function getJson<T>(url: string, timeoutMs?: number): Promise<T> {
  return JSON.parse(await fetchBody(url, timeoutMs)) as T;
}

export async function getText(url: string, timeoutMs?: number): Promise<string> {
  return (await fetchBody(url, timeoutMs)).trim();
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function timed<T>(fn: () => Promise<T>): Promise<{ value: T | null; error: string | null; ms: number }> {
  const start = Date.now();
  try {
    const value = await fn();
    return { value, error: null, ms: Date.now() - start };
  } catch (e) {
    return { value: null, error: errMsg(e), ms: Date.now() - start };
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run tasks with bounded concurrency. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return out;
}
