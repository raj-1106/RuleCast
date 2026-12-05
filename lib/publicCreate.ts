import { autoConfig } from "./autoResolve";
import type { PendingCreate } from "./store";

export type PublicConfig = {
  enabled: boolean;
  cap: number;
  perIpDaily: number;
  maxDeadlineDays: number;
  minSolLamports: number;
  minUsdcMicro: bigint;
  dailyCap: number;
  adminReserved: number;
};

const num = (v: string | undefined, def: number): number => {
  const n = v?.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : def;
};

// Cost per public market: a 50 mUSDC deposit (createMarket depositUsdc) plus about 0.04-0.05 SOL from the server wallet
// (rent and fees). The defaults keep a floor of funds for the next admin action once the cap is reached.
export function publicConfig(env: NodeJS.ProcessEnv = process.env): PublicConfig {
  return {
    enabled: env.PUBLIC_CREATION?.trim() === "1",
    cap: Math.floor(num(env.PUBLIC_MARKET_CAP, 10)),
    perIpDaily: Math.floor(num(env.PUBLIC_PER_IP_DAILY, 3)),
    maxDeadlineDays: num(env.PUBLIC_MAX_DEADLINE_DAYS, 30) || 30,
    minSolLamports: Math.round(num(env.MIN_SERVER_SOL, 0.1) * 1e9),
    minUsdcMicro: BigInt(Math.round(num(env.MIN_SERVER_USDC, 60) * 1e6)),
    dailyCap: Math.floor(num(env.PUBLIC_DAILY_CAP, 4)),
    adminReserved: Math.floor(num(env.ADMIN_RESERVED_MARKETS, 2)),
  };
}

const DAY_SEC = 86400;

// Public markets created in the last 24h: records with a parsable createdAt plus pending (possibly orphaned) creates.
export function publicWindow(
  records: { createdBy?: string; createdAt?: string }[], pending: PendingCreate[], nowSec: number,
): { count: number; oldest: number | null } {
  const ts = [
    ...records.filter((r) => r.createdBy === "public").map((r) => Date.parse(r.createdAt ?? "") / 1000),
    ...pending.filter((p) => p.createdBy === "public").map((p) => p.at),
  ].filter((t) => Number.isFinite(t) && nowSec - t < DAY_SEC);
  return { count: ts.length, oldest: ts.length ? Math.min(...ts) : null };
}

export function createConfigView(
  records: { createdBy?: string; createdAt?: string }[], env: NodeJS.ProcessEnv = process.env,
  nowSec = Math.floor(Date.now() / 1000), pending: PendingCreate[] = [],
) {
  const { enabled, cap, perIpDaily, maxDeadlineDays, dailyCap, adminReserved } = publicConfig(env);
  const w = publicWindow(records, pending, nowSec);
  const used = records.filter((r) => r.createdBy === "public").length + pending.filter((p) => p.createdBy === "public").length;
  return {
    enabled, cap, used, perIpDaily, maxDeadlineDays, autoResolve: autoConfig(env).enabled,
    dailyCap, usedToday: w.count, dailyResetAt: w.oldest === null ? null : Math.floor(w.oldest) + DAY_SEC, adminReserved,
  };
}

const DAY_MS = 24 * 3600 * 1000;
const slots = new Map<string, number[]>();

// In-memory rolling 24h window per IP (per server process). release() undoes this call when the create fails.
export function ipAllow(
  ip: string, perDay: number, now = Date.now(),
): { ok: true; release(): void } | { ok: false; retryAfterSec: number } {
  if (slots.size > 10_000) slots.clear();
  const live = (slots.get(ip) ?? []).filter((t) => now - t < DAY_MS);
  if (live.length >= perDay) {
    slots.set(ip, live);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((live[0] + DAY_MS - now) / 1000)) };
  }
  live.push(now);
  slots.set(ip, live);
  return {
    ok: true,
    release() {
      const cur = slots.get(ip);
      const i = cur ? cur.indexOf(now) : -1;
      if (cur && i >= 0) cur.splice(i, 1);
    },
  };
}
