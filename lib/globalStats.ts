import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { getMarketStats, type MarketStats } from "./stats";
import { listMarkets, type MarketRecord } from "./store";

export type GlobalStats = {
  network: "devnet";
  unit: "mUSDC";
  markets: { total: number; open: number; held: number; resolved: number; scanned: number };
  uniqueWallets: number;
  trades: number;
  volumeMicro: number;
  feesMicro: number;
  feesApprox: true;
  leaders: { wallet: string; trades: number; volumeMicro: number; markets: number }[];
  truncatedMarkets: number;
  failedMarkets: number;
  cachedAt: number;
};

export const MAX_SCANNED_MARKETS = 30;
const TTL_MS = 60_000;

export function aggregateGlobal(records: MarketRecord[], per: (MarketStats | null)[]): Omit<GlobalStats, "cachedAt"> {
  const ok = per.filter((s): s is MarketStats => !!s);
  const count = (st: MarketRecord["status"]) => records.filter((r) => r.status === st).length;
  const lead = new Map<string, { wallet: string; trades: number; volumeMicro: number; markets: number }>();
  for (const w of ok.flatMap((s) => s.byWallet)) {
    const e = lead.get(w.wallet) ?? { wallet: w.wallet, trades: 0, volumeMicro: 0, markets: 0 };
    e.trades += w.trades;
    e.volumeMicro += w.volumeMicro;
    e.markets++;
    lead.set(w.wallet, e);
  }
  return {
    network: "devnet",
    unit: "mUSDC",
    markets: { total: records.length, open: count("open"), held: count("held"), resolved: count("resolved"), scanned: per.length },
    uniqueWallets: new Set(ok.flatMap((s) => s.wallets)).size,
    trades: ok.reduce((a, s) => a + s.trades, 0),
    volumeMicro: ok.reduce((a, s) => a + s.volumeMicro, 0),
    feesMicro: ok.reduce((a, s) => a + s.feesMicro, 0),
    feesApprox: true,
    leaders: [...lead.values()].sort((a, b) => b.volumeMicro - a.volumeMicro).slice(0, 10),
    truncatedMarkets: ok.filter((s) => s.truncated).length,
    failedMarkets: per.length - ok.length,
  };
}

type Deps = {
  list?: () => MarketRecord[];
  stats?: (pda: string, creator: string) => Promise<MarketStats>;
  creator?: string;
  now?: () => number;
};

let cache: { at: number; value: GlobalStats } | undefined;
let inflight: Promise<GlobalStats> | undefined;
// last successful per-market scan, so one flaky RPC call does not drop that market from the totals
const lastGood = new Map<string, MarketStats>();

async function compute(deps: Deps, now: () => number): Promise<GlobalStats> {
  const records = (deps.list ?? listMarkets)();
  const stats = deps.stats ?? getMarketStats;
  const newest = [...records].sort((a, b) => b.marketId - a.marketId).slice(0, MAX_SCANNED_MARKETS);
  const per: (MarketStats | null)[] = [];
  // all markets are created by the server wallet; derived only when there is something to scan
  let creator = deps.creator;
  if (!creator && newest.length) {
    try {
      creator = Keypair.fromSecretKey(bs58.decode(process.env.DEVNET_SECRET_KEY ?? "")).publicKey.toBase58();
    } catch {}
  }
  for (const r of newest) {
    try {
      if (!creator) throw new Error("no creator");
      const s = await stats(r.marketPda, creator);
      lastGood.set(r.marketPda, s);
      per.push(s);
    } catch {
      per.push(lastGood.get(r.marketPda) ?? null);
    }
  }
  return { ...aggregateGlobal(records, per), cachedAt: now() };
}

export function resetGlobalStatsCache() {
  cache = undefined;
  lastGood.clear();
}

// Stale-while-revalidate: a cached value older than the TTL is returned at once while one background refresh runs.
export function getGlobalStats(deps: Deps = {}): Promise<GlobalStats> {
  const now = deps.now ?? Date.now;
  const refresh = () =>
    (inflight ??= compute(deps, now)
      .then((value) => {
        // a refresh where every scanned market failed must not replace a good cached value with zeros
        if (value.markets.scanned > 0 && value.failedMarkets === value.markets.scanned) {
          if (cache) throw new Error("all market scans failed");
          return value; // nothing good to keep: serve it uncached so the next call retries
        }
        return (cache = { at: now(), value }), value;
      })
      .finally(() => (inflight = undefined)));
  if (cache && now() - cache.at < TTL_MS) return Promise.resolve(cache.value);
  if (cache) {
    refresh().catch(() => {});
    return Promise.resolve(cache.value);
  }
  return refresh();
}

// Never awaits a scan: returns the cached value (possibly stale) or null, starting a background refresh when it is missing or stale.
export function peekGlobalStats(deps: Deps = {}): GlobalStats | null {
  const now = deps.now ?? Date.now;
  if (!cache || now() - cache.at >= TTL_MS) getGlobalStats(deps).catch(() => {});
  return cache?.value ?? null;
}
