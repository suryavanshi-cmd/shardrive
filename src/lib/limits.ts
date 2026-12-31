import { AppError } from "./errors";

const buckets = new Map<string, { count: number; reset: number }>();

// Per-instance limiter: a cheap first barrier, not a global guarantee.
export function rateLimit(key: string, max: number, windowMs = 60_000) {
  const now = Date.now();
  if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  if (++bucket.count > max) throw new AppError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
}

export function clientIp(request: Request) {
  const forwarded =
    request.headers
      .get("x-forwarded-for")
      ?.split(",")
      .map((ip) => ip.trim()) ?? [];
  return (process.env.K_SERVICE ? forwarded.at(-1) : forwarded[0]) ?? "local";
}
