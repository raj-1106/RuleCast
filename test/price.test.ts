import { test } from "node:test";
import assert from "node:assert/strict";
import { getCoinPrice, resetPriceCache } from "../lib/price";

const body = (o: unknown) => ({ body: Buffer.from(JSON.stringify(o)) });

test("price: one fetch within 60s (cached), refetch after", async () => {
  resetPriceCache();
  let t = 1_000_000, calls = 0;
  const deps = { now: () => t, fetch: async (u: string) => { calls++; assert.match(u, /ids=bitcoin&vs_currencies=usd/); return body({ bitcoin: { usd: 100 + calls } }); } };
  assert.deepEqual(await getCoinPrice("bitcoin", deps), { coin: "bitcoin", usd: 101, fetchedAt: 1_000_000 });
  t += 59_000;
  assert.equal((await getCoinPrice("bitcoin", deps)).usd, 101);
  assert.equal(calls, 1);
  t += 2_000;
  const r = await getCoinPrice("bitcoin", deps);
  assert.deepEqual([calls, r.usd, r.fetchedAt], [2, 102, 1_061_000]);
});

test("price: cache is per coin and concurrent calls share one fetch", async () => {
  resetPriceCache();
  let calls = 0;
  const deps = { now: () => 5, fetch: async (u: string) => { calls++; await new Promise((r) => setTimeout(r, 10)); return body({ [u.includes("solana") ? "solana" : "ethereum"]: { usd: 7 } }); } };
  const [a, b] = await Promise.all([getCoinPrice("ethereum", deps), getCoinPrice("ethereum", deps)]);
  assert.equal(a.usd, b.usd);
  assert.equal(calls, 1);
  await getCoinPrice("solana", deps);
  assert.equal(calls, 2);
});

test("price: invalid body throws and is not cached", async () => {
  resetPriceCache();
  let t = 1;
  for (const b of [{ body: Buffer.from("nope") }, body({}), body({ bitcoin: { usd: "1" } }), body({ bitcoin: { usd: null } })]) {
    await assert.rejects(getCoinPrice("bitcoin", { now: () => t, fetch: async () => b }));
    t += 31_000;
  }
  assert.equal((await getCoinPrice("bitcoin", { now: () => t, fetch: async () => body({ bitcoin: { usd: 3 } }) })).usd, 3);
});

test("price: failure is negative-cached for 30s, then refetched", async () => {
  resetPriceCache();
  let t = 0, calls = 0;
  const deps = { now: () => t, fetch: async () => { calls++; if (calls === 1) throw new Error("429"); return body({ bitcoin: { usd: 9 } }); } };
  await assert.rejects(getCoinPrice("bitcoin", deps), /429/);
  t = 10_000;
  await assert.rejects(getCoinPrice("bitcoin", deps), /429/);
  assert.equal(calls, 1);
  t = 31_000;
  assert.equal((await getCoinPrice("bitcoin", deps)).usd, 9);
  assert.equal(calls, 2);
});
