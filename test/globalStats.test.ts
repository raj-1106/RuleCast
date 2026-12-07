import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { aggregateGlobal, getGlobalStats, peekGlobalStats, resetGlobalStatsCache, MAX_SCANNED_MARKETS } from "../lib/globalStats";
import type { MarketStats } from "../lib/stats";
import type { MarketRecord } from "../lib/store";

beforeEach(() => resetGlobalStatsCache());

const rec = (id: number, status: MarketRecord["status"] = "open"): MarketRecord => ({
  marketId: id, marketPda: `pda${id}`, specHash: "h", name: `m${id}`, createSig: "s", status, createdAt: "2026-01-01T00:00:00Z",
});
const st = (wallets: string[], trades: number, volumeMicro: number, truncated = false): MarketStats => ({
  uniqueWallets: wallets.length, wallets, trades, volumeMicro, feesMicro: Math.round(volumeMicro * 0.02), recent: [], byWallet: [], truncated, scanned: trades, cachedAt: 0,
});

test("aggregateGlobal unions wallets, sums, counts statuses/null/truncated", () => {
  const records = [rec(1, "open"), rec(2, "held"), rec(3, "resolved"), rec(4, "resolved")];
  const g = aggregateGlobal(records, [st(["A", "B"], 2, 1_000_000), st(["B", "C"], 3, 2_000_000, true), null]);
  assert.deepEqual(g.markets, { total: 4, open: 1, held: 1, resolved: 2, scanned: 3 });
  assert.equal(g.uniqueWallets, 3); // B shared, counted once
  assert.equal(g.trades, 5);
  assert.equal(g.volumeMicro, 3_000_000);
  assert.equal(g.feesMicro, 60_000);
  assert.equal(g.truncatedMarkets, 1);
  assert.equal(g.failedMarkets, 1);
  assert.equal(g.feesApprox, true);
  assert.equal(g.network, "devnet");
  assert.equal(g.unit, "mUSDC");
});

test("getGlobalStats passes creator, caches 60s, scans newest 30 only", async () => {
  const records = Array.from({ length: 35 }, (_, i) => rec(i + 1));
  const calls: string[] = [];
  let t = 10_000_000;
  const deps = {
    list: () => records,
    creator: "CREATOR",
    now: () => t,
    stats: async (pda: string, creator: string) => {
      calls.push(`${pda}:${creator}`);
      return st(["W" + (calls.length % 2)], 1, 100);
    },
  };
  const g = await getGlobalStats(deps);
  assert.equal(calls.length, MAX_SCANNED_MARKETS);
  assert.equal(calls[0], "pda35:CREATOR");
  assert.ok(!calls.some((c) => c.startsWith("pda5:")));
  assert.equal(g.markets.total, 35);
  assert.equal(g.markets.scanned, 30);
  assert.equal(g.uniqueWallets, 2);
  assert.equal(g.cachedAt, t);
  t += 59_000;
  await getGlobalStats(deps);
  assert.equal(calls.length, 30);
});

test("getGlobalStats serves a stale value immediately and refreshes once in the background", async () => {
  let t = 10_000_000;
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const deps = {
    list: () => [rec(1)],
    creator: "C",
    now: () => t,
    stats: async () => {
      calls++;
      if (calls > 1) await gate; // the refresh blocks until released
      return st(["W"], calls, 100);
    },
  };
  const first = await getGlobalStats(deps);
  assert.equal(first.trades, 1);
  t += 61_000;
  const stale = await getGlobalStats(deps); // would hang on gate if it awaited the refresh
  assert.equal(stale.trades, 1);
  assert.equal(stale.cachedAt, first.cachedAt);
  const again = await getGlobalStats(deps);
  assert.equal(again.trades, 1);
  assert.equal(calls, 2); // one initial scan + exactly one refresh
  release();
  await new Promise((r) => setImmediate(r));
  const fresh = await getGlobalStats(deps);
  assert.equal(fresh.trades, 2);
  assert.equal(fresh.cachedAt, t);
  assert.equal(calls, 2);
});

test("getGlobalStats counts a throwing market as failed", async () => {
  const g = await getGlobalStats({
    list: () => [rec(1), rec(2)],
    creator: "C",
    now: () => 99_000_000,
    stats: async (pda) => {
      if (pda === "pda1") throw new Error("rpc");
      return st(["W"], 1, 10);
    },
  });
  assert.equal(g.failedMarkets, 1);
  assert.equal(g.trades, 1);
});

test("getGlobalStats with an invalid secret key and no markets does not throw", async () => {
  const prev = process.env.DEVNET_SECRET_KEY;
  process.env.DEVNET_SECRET_KEY = "";
  try {
    const g = await getGlobalStats({ list: () => [], now: () => 200_000_000 });
    assert.equal(g.markets.total, 0);
    assert.equal(g.failedMarkets, 0);
  } finally {
    if (prev === undefined) delete process.env.DEVNET_SECRET_KEY;
    else process.env.DEVNET_SECRET_KEY = prev;
  }
});

test("getGlobalStats with an invalid secret key counts scanned markets as failed", async () => {
  const prev = process.env.DEVNET_SECRET_KEY;
  process.env.DEVNET_SECRET_KEY = "not-a-key";
  try {
    const g = await getGlobalStats({
      list: () => [rec(1), rec(2)],
      now: () => 300_000_000,
      stats: async () => { throw new Error("must not be called"); },
    });
    assert.equal(g.failedMarkets, 2);
    assert.equal(g.markets.scanned, 2);
  } finally {
    if (prev === undefined) delete process.env.DEVNET_SECRET_KEY;
    else process.env.DEVNET_SECRET_KEY = prev;
  }
});

test("getGlobalStats keeps the good cache when a background refresh fails every market", async () => {
  let t = 10_000_000;
  let fail = false;
  const deps = {
    list: () => [rec(1), rec(2)],
    creator: "C",
    now: () => t,
    stats: async () => {
      if (fail) throw new Error("rpc down");
      return st(["W"], 3, 100);
    },
  };
  const good = await getGlobalStats(deps);
  assert.equal(good.trades, 6);
  fail = true;
  t += 61_000;
  await getGlobalStats(deps); // serves stale, triggers the failing refresh
  await new Promise((r) => setImmediate(r));
  t += 61_000;
  const after = await getGlobalStats(deps);
  assert.equal(after.trades, 6);
  assert.equal(after.failedMarkets, 0); // served from each market's last good scan
});

test("aggregateGlobal leaders merge wallets across markets, top 10 by volume", () => {
  const withBy = (by: { wallet: string; trades: number; volumeMicro: number }[]): MarketStats => ({ ...st([], 0, 0), byWallet: by });
  const g = aggregateGlobal([rec(1), rec(2)], [
    withBy([{ wallet: "A", trades: 2, volumeMicro: 100 }, { wallet: "B", trades: 1, volumeMicro: 500 }]),
    withBy([{ wallet: "A", trades: 3, volumeMicro: 450 }]),
    null,
  ]);
  assert.deepEqual(g.leaders, [
    { wallet: "A", trades: 5, volumeMicro: 550, markets: 2 },
    { wallet: "B", trades: 1, volumeMicro: 500, markets: 1 },
  ]);
  const many = withBy(Array.from({ length: 15 }, (_, i) => ({ wallet: `w${i}`, trades: 1, volumeMicro: i + 1 })));
  const top = aggregateGlobal([rec(1)], [many]).leaders;
  assert.equal(top.length, 10);
  assert.equal(top[0].wallet, "w14");
});

test("peekGlobalStats returns null and starts one background refresh, then the cached value, never awaiting a scan", async () => {
  let t = 10_000_000;
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const deps = { list: () => [rec(1)], creator: "C", now: () => t, stats: async () => { calls++; await gate; return st(["W"], calls, 100); } };
  assert.equal(peekGlobalStats(deps), null); // would hang if it awaited the scan
  assert.equal(peekGlobalStats(deps), null);
  assert.equal(calls, 1); // single in flight
  release();
  await getGlobalStats(deps); // joins the in-flight refresh
  assert.equal(peekGlobalStats(deps)?.trades, 1);
  assert.equal(calls, 1); // fresh: no new scan
  t += 61_000;
  assert.equal(peekGlobalStats(deps)?.trades, 1); // stale value served at once
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2); // and one refresh started
});

test("peekGlobalStats swallows refresh errors", async () => {
  const deps = { list: () => [rec(1)], creator: "C", now: () => 1, stats: async () => { throw new Error("rpc"); } };
  assert.equal(peekGlobalStats(deps), null);
  await new Promise((r) => setImmediate(r));
  assert.equal(peekGlobalStats(deps), null);
});

test("a market that fails on refresh keeps its last good stats instead of dropping its trades", async () => {
  let t = 99_000_000;
  let fail = false;
  const deps = {
    list: () => [rec(1), rec(2)],
    creator: "C",
    now: () => t,
    stats: async (pda: string) => {
      if (fail && pda === "pda1") throw new Error("rpc");
      return st(["W"], 4, 10);
    },
  };
  assert.equal((await getGlobalStats(deps)).trades, 8);
  fail = true;
  t += 120_000; // past the TTL, so a refresh runs
  await getGlobalStats(deps); // returns stale value and starts refresh
  await new Promise((r) => setTimeout(r, 20));
  const after = await getGlobalStats(deps);
  assert.equal(after.trades, 8);
  assert.equal(after.failedMarkets, 0);
});
