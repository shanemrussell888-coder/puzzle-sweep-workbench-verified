import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { createRequestRateLimiter } from "./request-rate-limit";

function invoke(limiter: ReturnType<typeof createRequestRateLimiter>, ip: string, forwardedFor?: string) {
  const headers = new Map<string, string>();
  const res = {
    setHeader: (name: string, value: string) => headers.set(name, value),
    statusCode: 200,
    status(code: number) { this.statusCode = code; return this; },
    body: null as unknown,
    json(body: unknown) { this.body = body; return this; },
  };
  let continued = false;
  const req = { socket: { remoteAddress: ip }, headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {} } as unknown as Request;
  limiter(req, res as unknown as Response, () => { continued = true; });
  return { headers, res, continued };
}

describe("public API request rate limits", () => {
  it("returns 429 with a retry delay after the configured budget, then resets", () => {
    let time = 1_000;
    const limiter = createRequestRateLimiter({ name: "fees", limit: 2, windowMs: 60_000, now: () => time });
    expect(invoke(limiter, "198.51.100.10").continued).toBe(true);
    expect(invoke(limiter, "198.51.100.10").continued).toBe(true);
    const blocked = invoke(limiter, "198.51.100.10");
    expect(blocked.continued).toBe(false);
    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.res.body).toMatchObject({ code: "RATE_LIMITED" });
    expect(blocked.headers.get("Retry-After")).toBe("60");
    time += 60_001;
    expect(invoke(limiter, "198.51.100.10").continued).toBe(true);
  });

  it("does not trust caller-supplied forwarded IP headers", () => {
    const limiter = createRequestRateLimiter({ name: "address", limit: 1, windowMs: 60_000 });
    expect(invoke(limiter, "192.0.2.1", "203.0.113.1").continued).toBe(true);
    expect(invoke(limiter, "192.0.2.1", "203.0.113.2").res.statusCode).toBe(429);
  });

  it("bounds per-client memory and groups excess client identities", () => {
    const limiter = createRequestRateLimiter({ name: "sources", limit: 1, windowMs: 60_000, maxClients: 1, now: vi.fn(() => 10_000) });
    expect(invoke(limiter, "198.51.100.1").continued).toBe(true);
    expect(invoke(limiter, "198.51.100.2").continued).toBe(true);
    expect(invoke(limiter, "198.51.100.3").res.statusCode).toBe(429);
  });
});
