import { isIP } from "node:net";

const LIMIT = 5;
const WINDOW_MS = 60_000;
const hits = new Map<string, { start: number; n: number }>();

// Fixed window, in-memory (per server process).
export function rateLimit(key: string, now = Date.now()): boolean {
  if (hits.size > 10_000) hits.clear();
  const h = hits.get(key);
  if (!h || now - h.start >= WINDOW_MS) {
    hits.set(key, { start: now, n: 1 });
    return true;
  }
  return ++h.n <= LIMIT;
}

// The first x-forwarded-for entry is client-supplied and spoofable. RATE_LIMIT_IP_HEADER names a header the host
// sets itself (e.g. cf-connecting-ip, fly-client-ip, x-vercel-forwarded-for, x-real-ip). Unset: use the rightmost
// x-forwarded-for entry, the one appended by the nearest proxy.
export function clientIp(req: Request): string {
  const name = process.env.RATE_LIMIT_IP_HEADER?.trim();
  if (name) {
    const v = req.headers.get(name)?.split(",")[0].trim();
    return v && isIP(v) ? v : "unknown";
  }
  return req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}
