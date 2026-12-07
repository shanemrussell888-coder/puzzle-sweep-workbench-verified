import type { RequestHandler } from "express";

type Bucket = { count: number; resetAt: number };
type Options = {
  name: string;
  limit: number;
  windowMs: number;
  maxClients?: number;
  now?: () => number;
};

/**
 * Small process-local fixed-window limiter for expensive public endpoints.
 * Client identity comes only from the TCP peer address. Forwarded headers are
 * deliberately ignored until the proxy's trusted-IP behavior is explicitly configured.
 */
export function createRequestRateLimiter({
  name,
  limit,
  windowMs,
  maxClients = 4096,
  now = Date.now,
}: Options): RequestHandler {
  const buckets = new Map<string, Bucket>();
  const overflowKey = "__rate_limit_capacity__";
  let requests = 0;
  let lastPruneAt = 0;

  return (req, res, next) => {
    const current = now();
    requests++;
    if (requests % 256 === 0 || (buckets.size >= maxClients && current - lastPruneAt >= windowMs)) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= current) buckets.delete(key);
      }
      lastPruneAt = current;
    }

    const peer = req.socket.remoteAddress || "unknown";
    let key = peer;
    let bucket = buckets.get(key);
    if (!bucket && buckets.size >= maxClients) {
      key = overflowKey;
      bucket = buckets.get(key);
    }
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + windowMs };
      buckets.set(key, bucket);
    }

    const remaining = Math.max(0, limit - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - current) / 1000));
    res.setHeader("RateLimit-Policy", `${limit};w=${Math.ceil(windowMs / 1000)}`);
    res.setHeader("RateLimit-Limit", String(limit));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(resetSeconds));
    if (bucket.count >= limit) {
      res.setHeader("Retry-After", String(resetSeconds));
      res.status(429).json({ error: `Too many requests for ${name}. Try again shortly.`, code: "RATE_LIMITED" });
      return;
    }
    bucket.count++;
    res.setHeader("RateLimit-Remaining", String(Math.max(0, limit - bucket.count)));
    next();
  };
}
