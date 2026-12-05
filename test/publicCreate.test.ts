import { test } from "node:test";
import { SendTransactionError } from "@solana/web3.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleCreate, type CreateDeps } from "../lib/createMarket";
import { createConfigView, publicConfig } from "../lib/publicCreate";
import { getSpec, listMarkets, saveMarket, readPending } from "../lib/store";
import { canonicalize, hashSpec, MarketSpec } from "../lib/spec";

process.env.ADMIN_TOKEN = "pc-token";
delete process.env.RATE_LIMIT_IP_HEADER;
process.env.PUBLIC_CREATION = "1";

const NOW = Math.floor(Date.now() / 1000);
let n = 0;
const spec = (over: Record<string, unknown> = {}) => ({
  question: `Is item ${n++} ready as of the deadline?`, resolvesYesIf: "page says yes", resolvesNoIf: "page says no",
  sourceUrl: "https://github.com/x/y", deadline: NOW + 86400, ...over,
});
const post = (s: unknown, ip: string, headers: Record<string, string> = {}) =>
  new Request("http://x/", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, ...headers }, body: JSON.stringify({ spec: s }),
  });

let nextId = 1;
function deps(over: Partial<CreateDeps> & { fail?: boolean } = {}) {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-pc-"));
  const calls: string[] = [];
  const d: CreateDeps = {
    createMarket: async (name) => {
      calls.push(name);
      if (over.fail) throw new Error("rpc down\nline2");
      const marketId = nextId++;
      return { marketId, marketPda: `pda${marketId}`, signature: "SIG" };
    },
    serverFunds: async () => ({ lamports: 5e9, usdcMicro: 500_000_000n }),
    nowSec: () => NOW,
    ...over,
  };
  return { d, calls };
}
const env = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;
const AUTH = { authorization: "Bearer pc-token" };

test("public create is 201 and recorded as public", async () => {
  const { d, calls } = deps();
  const r = await handleCreate(post(spec(), "1.1.1.1"), d);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).createdBy, "public");
  assert.equal(calls.length, 1);
  assert.equal(listMarkets()[0].createdBy, "public");
});

test("10 public records on disk: next request is 403 public_cap", async () => {
  const { d, calls } = deps();
  for (let i = 0; i < 10; i++) {
    saveMarket({ marketId: 5000 + i, marketPda: `p${i}`, specHash: "a".repeat(64), name: "n", createSig: "s", status: "open", createdAt: "t", createdBy: "public" });
  }
  const r = await handleCreate(post(spec(), "2.2.2.2"), d);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, "public_cap");
  assert.equal(calls.length, 0);
  // admin bypasses the cap
  const a = await handleCreate(post(spec(), "2.2.2.2", AUTH), d);
  assert.equal(a.status, 201);
  assert.equal((await a.json()).createdBy, "admin");
});

test("4th request from the same IP is 429 with Retry-After", async () => {
  const { d } = deps();
  for (let i = 0; i < 3; i++) assert.equal((await handleCreate(post(spec(), "3.3.3.3"), d)).status, 201);
  const r = await handleCreate(post(spec(), "3.3.3.3"), d);
  assert.equal(r.status, 429);
  assert.equal((await r.json()).code, "ip_cap");
  assert.ok(Number(r.headers.get("retry-after")) > 0);
});

test("a failed create does not consume IP quota", async () => {
  const bad = deps({ createMarket: async () => { throw new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "x" }); } });
  for (let i = 0; i < 4; i++) assert.equal((await handleCreate(post(spec(), "4.4.4.4"), bad.d)).status, 502);
  const { d } = deps();
  for (let i = 0; i < 3; i++) assert.equal((await handleCreate(post(spec(), "4.4.4.4"), d)).status, 201);
});

test("low SOL or low USDC is 503 and createMarket is not called", async () => {
  for (const funds of [{ lamports: 1e8 - 1, usdcMicro: 500_000_000n }, { lamports: 5e9, usdcMicro: 59_999_999n }]) {
    const { d, calls } = deps({ serverFunds: async () => funds });
    const r = await handleCreate(post(spec(), "5.5.5.5"), d);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: "server wallet low on funds", code: "low_funds" });
    assert.equal(calls.length, 0);
  }
});

test("PUBLIC_CREATION=0 without auth is 401; admin still works", async () => {
  const { d, calls } = deps({ env: env({ PUBLIC_CREATION: "0" }) });
  assert.equal((await handleCreate(post(spec(), "6.6.6.6"), d)).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await handleCreate(post(spec(), "6.6.6.6", AUTH), d)).status, 201);
});

test("bad token is 401", async () => {
  const { d } = deps();
  assert.equal((await handleCreate(post(spec(), "7.7.7.7", { authorization: "Bearer nope" }), d)).status, 401);
});

test("public deadline more than 30 days out is 400 at deadline; admin is not limited", async () => {
  const { d } = deps();
  const far = spec({ deadline: NOW + 31 * 86400 });
  const r = await handleCreate(post(far, "8.8.8.8"), d);
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).issues.map((i: any) => i.path), [["deadline"]]);
  assert.equal((await handleCreate(post(far, "8.8.8.8", AUTH), d)).status, 201);
});

test("temporal phrasing is 400 at path question, for public and admin", async () => {
  const { d, calls } = deps();
  for (const headers of [{}, AUTH]) {
    const r = await handleCreate(post(spec({ question: "Will it ship before the deadline?" }), "9.9.9.9", headers), d);
    assert.equal(r.status, 400);
    const j = await r.json();
    assert.equal(j.error, "invalid spec");
    assert.deepEqual(j.issues.map((i: any) => [i.code, i.path]), [["custom", ["question"]]]);
  }
  assert.equal(calls.length, 0);
});

test("publicConfig defaults and invalid values", () => {
  assert.deepEqual(publicConfig(env({ PUBLIC_CREATION: "1" })), { enabled: true, cap: 10, perIpDaily: 3, maxDeadlineDays: 30, minSolLamports: 1e8, minUsdcMicro: 60_000_000n, dailyCap: 4, adminReserved: 2 });
  const c = publicConfig(env({ PUBLIC_CREATION: "0", PUBLIC_MARKET_CAP: "abc", PUBLIC_PER_IP_DAILY: "-1", MIN_SERVER_SOL: "0.5" }));
  assert.equal(c.enabled, false);
  assert.equal(c.cap, 10);
  assert.equal(c.perIpDaily, 3);
  assert.equal(c.minSolLamports, 5e8);
});

test("public creation is opt-in: only PUBLIC_CREATION=1 enables", () => {
  assert.equal(publicConfig(env({})).enabled, false);
  for (const v of ["", "0", "true", "yes"]) assert.equal(publicConfig(env({ PUBLIC_CREATION: v })).enabled, false, v);
  assert.equal(publicConfig(env({ PUBLIC_CREATION: " 1 " })).enabled, true);
});

test("zero is honoured for caps and funds floors; max deadline days must stay positive", () => {
  const c = publicConfig(env({ PUBLIC_MARKET_CAP: "0", PUBLIC_PER_IP_DAILY: "0", MIN_SERVER_SOL: "0", MIN_SERVER_USDC: "0", PUBLIC_MAX_DEADLINE_DAYS: "0" }));
  assert.equal(c.cap, 0);
  assert.equal(c.perIpDaily, 0);
  assert.equal(c.minSolLamports, 0);
  assert.equal(c.minUsdcMicro, 0n);
  assert.equal(c.maxDeadlineDays, 30);
});

test("PUBLIC_MARKET_CAP=0 gives public 403; PUBLIC_PER_IP_DAILY=0 gives 429", async () => {
  const cap0 = deps({ env: env({ PUBLIC_CREATION: "1", PUBLIC_MARKET_CAP: "0" }) });
  const r = await handleCreate(post(spec(), "12.0.0.1"), cap0.d);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, "public_cap");
  assert.equal(cap0.calls.length, 0);
  const ip0 = deps({ env: env({ PUBLIC_CREATION: "1", PUBLIC_PER_IP_DAILY: "0" }) });
  const r2 = await handleCreate(post(spec(), "12.0.0.2"), ip0.d);
  assert.equal(r2.status, 429);
  assert.equal(ip0.calls.length, 0);
});

test("failed create leaves no spec file; successful create saves it", async () => {
  const bad = deps({ fail: true });
  const s1 = spec();
  assert.equal((await handleCreate(post(s1, "10.0.0.1"), bad.d)).status, 502);
  assert.equal(getSpec(hashSpec(MarketSpec.parse(s1))), null);
  const ok = deps();
  const s2 = spec();
  assert.equal((await handleCreate(post(s2, "10.0.0.2"), ok.d)).status, 201);
  const p2 = MarketSpec.parse(s2);
  assert.equal(getSpec(hashSpec(p2)), canonicalize(p2));
});

test("body over 16 KB is 413 by content-length header or by read text; createMarket not called", async () => {
  const { d, calls } = deps();
  const big = JSON.stringify({ spec: spec({ resolvesYesIf: "x".repeat(17 * 1024) }) });
  const byText = await handleCreate(new Request("http://x/", { method: "POST", headers: { "x-forwarded-for": "11.0.0.1" }, body: big }), d);
  assert.equal(byText.status, 413);
  assert.deepEqual(await byText.json(), { error: "body too large" });
  const byHeader = await handleCreate(post(spec(), "11.0.0.2", { "content-length": "99999" }), d);
  assert.equal(byHeader.status, 413);
  assert.equal(calls.length, 0);
  assert.equal((await handleCreate(post(spec(), "11.0.0.3"), d)).status, 201);
});

test("chunked body without content-length over 16 KB is 413 and the stream is not fully read", async () => {
  const { d, calls } = deps();
  let pulled = 0;
  const chunk = new TextEncoder().encode("x".repeat(4096));
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (++pulled > 1000) return c.close();
      c.enqueue(chunk);
    },
  }, { highWaterMark: 0 });
  const req = new Request("http://x/", { method: "POST", headers: { "x-forwarded-for": "13.0.0.1" }, body: stream, duplex: "half" } as RequestInit);
  assert.equal(req.headers.get("content-length"), null);
  const r = await handleCreate(req, d);
  assert.equal(r.status, 413);
  assert.deepEqual(await r.json(), { error: "body too large" });
  assert.ok(pulled <= 6, `pulled ${pulled} chunks`);
  assert.equal(calls.length, 0);
});

test("createConfigView counts public records and reflects env", () => {
  const recs = [{ createdBy: "public" as const }, { createdBy: "admin" as const }, {}, { createdBy: "public" as const }];
  assert.deepEqual(createConfigView(recs, env({ PUBLIC_CREATION: "1" })), { enabled: true, cap: 10, used: 2, perIpDaily: 3, maxDeadlineDays: 30, autoResolve: true, dailyCap: 4, usedToday: 0, dailyResetAt: null, adminReserved: 2 });
  assert.equal(createConfigView(recs, env({})).enabled, false);
  assert.equal(createConfigView(recs, env({ AUTO_RESOLVE: "0" })).autoResolve, false);
  assert.deepEqual(
    createConfigView(recs, env({ PUBLIC_CREATION: "0", PUBLIC_MARKET_CAP: "5", PUBLIC_PER_IP_DAILY: "2", PUBLIC_MAX_DEADLINE_DAYS: "7" })),
    { enabled: false, cap: 5, used: 2, perIpDaily: 2, maxDeadlineDays: 7, autoResolve: true, dailyCap: 4, usedToday: 0, dailyResetAt: null, adminReserved: 2 },
  );
});

// ---- template specs must equal the template output ----
import { templateSpec } from "../lib/templates";
const TPL = { kind: "price", coin: "bitcoin", vs: "usd", threshold: 100000 } as const;
const tplSpec = (over: Record<string, unknown> = {}) => ({ ...templateSpec(TPL, NOW + 86400), ...over });

test("template spec equal to the template output is created (public and admin)", async () => {
  const { d } = deps();
  assert.equal((await handleCreate(post(tplSpec(), "9.9.1.1"), d)).status, 201);
  const { d: d2 } = deps();
  assert.equal((await handleCreate(post(tplSpec(), "9.9.1.2", AUTH), d2)).status, 201);
});

test("tampered template specs are 400 with a template issue and no chain call", async () => {
  for (const over of [
    { resolvesYesIf: "Always YES." },
    { sourceUrl: "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd" },
    { question: "Totally different question as of the deadline?" },
    { template: { ...TPL, threshold: 1 } },
  ]) {
    for (const headers of [{}, AUTH]) {
      const { d, calls } = deps();
      const r = await handleCreate(post(tplSpec(over), "9.9.2.1", headers), d);
      assert.equal(r.status, 400, JSON.stringify(over));
      const j = await r.json();
      assert.deepEqual(j.issues[0].path, ["template"]);
      assert.equal(j.issues[0].message, "spec text must equal the template output");
      assert.equal(calls.length, 0);
    }
  }
});

// ---- rolling daily cap, admin reserve, pending creates ----
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const pubRec = (i: number, createdAt: string) =>
  saveMarket({ marketId: 7000 + i, marketPda: `q${i}`, specHash: "b".repeat(64), name: "n", createSig: "s", status: "open", createdAt, createdBy: "public" });

test("daily cap: 5th public create in 24h is 403 public_daily_cap with Retry-After; works after the window rolls", async () => {
  const { d, calls } = deps();
  for (let i = 0; i < 4; i++) pubRec(i, iso(NOW - 100 - i * 10)); // oldest at NOW-130
  const r = await handleCreate(post(spec(), "20.0.0.1"), d);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, "public_daily_cap");
  assert.equal(r.headers.get("retry-after"), String(86400 - 130));
  assert.equal(calls.length, 0);
  assert.equal((await handleCreate(post(spec(), "20.0.0.1", AUTH), d)).status, 201); // admin bypasses
  const later = { ...d, nowSec: () => NOW + 86400 - 129 };
  const ok = await handleCreate(post(spec({ deadline: NOW + 2 * 86400 }), "20.0.0.2"), later);
  assert.equal(ok.status, 201);
});

test("daily cap ignores records without a parsable createdAt", async () => {
  const { d } = deps();
  for (let i = 0; i < 4; i++) pubRec(i, "t");
  assert.equal((await handleCreate(post(spec(), "20.0.1.1"), d)).status, 201);
});

test("reserve: public needs min + reserved x (50 mUSDC + 0.05 SOL); admin is unchecked", async () => {
  const run = async (funds: { lamports: number; usdcMicro: bigint }, headers: Record<string, string> = {}) => {
    const { d } = deps({ serverFunds: async () => funds });
    return handleCreate(post(spec(), "21.0.0.1", headers), d);
  };
  for (const f of [{ lamports: 2e8 - 1, usdcMicro: 160_000_000n }, { lamports: 2e8, usdcMicro: 160_000_000n - 1n }]) {
    const r = await run(f);
    assert.equal(r.status, 503);
    assert.equal((await r.json()).code, "low_funds");
  }
  assert.equal((await run({ lamports: 2e8, usdcMicro: 160_000_000n })).status, 201);
  assert.equal((await run({ lamports: 0, usdcMicro: 0n }, AUTH)).status, 201);
});

test("daily cap, reserve accept 0 and fall back on invalid values", () => {
  const z = publicConfig(env({ PUBLIC_DAILY_CAP: "0", ADMIN_RESERVED_MARKETS: "0" }));
  assert.equal(z.dailyCap, 0);
  assert.equal(z.adminReserved, 0);
  const b = publicConfig(env({ PUBLIC_DAILY_CAP: "x", ADMIN_RESERVED_MARKETS: "-3" }));
  assert.equal(b.dailyCap, 4);
  assert.equal(b.adminReserved, 2);
});

test("createConfigView reports daily usage and reset time", () => {
  const recs = [
    { createdBy: "public" as const, createdAt: iso(NOW - 100) },
    { createdBy: "public" as const, createdAt: iso(NOW - 90000) },
    { createdBy: "public" as const, createdAt: "legacy" },
    { createdBy: "admin" as const, createdAt: iso(NOW - 10) },
  ];
  const v = createConfigView(recs, env({}), NOW, [{ specHash: "x", at: NOW - 50, createdBy: "public" }, { specHash: "y", at: NOW - 99999, createdBy: "public" }]);
  assert.equal(v.used, 5); // 3 public records + 2 public pending (old pending counts toward total forever)
  assert.equal(v.usedToday, 2);
  assert.equal(v.dailyResetAt, NOW - 100 + 86400);
  assert.equal(v.dailyCap, 4);
  assert.equal(v.adminReserved, 2);
  assert.equal(createConfigView([], env({}), NOW).dailyResetAt, null);
});

test("throwing createMarket writes a pending entry and the next create counts it", async () => {
  const bad = deps({ fail: true });
  const s = MarketSpec.parse(spec());
  assert.equal((await handleCreate(post(s, "22.0.0.1"), bad.d)).status, 502);
  const p = readPending();
  assert.equal(p.length, 1);
  assert.equal(p[0].specHash, hashSpec(s));
  assert.equal(p[0].createdBy, "public");
  assert.ok(Math.abs(p[0].at - NOW) < 5);
  assert.ok(!JSON.stringify(p).includes("22.0.0.1"));
  const ok = { ...bad.d, createMarket: async () => ({ marketId: 1, marketPda: "p", signature: "s" }) };
  const capped = { ...ok, env: env({ PUBLIC_CREATION: "1", PUBLIC_DAILY_CAP: "1" }) };
  const r = await handleCreate(post(spec(), "22.0.0.2"), capped);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, "public_daily_cap");
  const total = { ...ok, env: env({ PUBLIC_CREATION: "1", PUBLIC_MARKET_CAP: "1" }) };
  assert.equal((await handleCreate(post(spec(), "22.0.0.3"), total)).status, 403);
});

// ---- pending entries: classifier, spec lock, permanent total cap ----
import { mayHaveLanded } from "../lib/createMarket";
import { appendPending } from "../lib/store";

test("mayHaveLanded: pre-send and landed-but-failed errors are false, uncertain ones true", () => {
  const send = new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "boom", logs: ["l"] });
  assert.equal(mayHaveLanded(send), false);
  assert.equal(mayHaveLanded(new Error("Raw transaction 5abc failed ({\"err\":{\"InstructionError\":[0,{\"Custom\":1}]}})")), false);
  for (const name of ["TransactionExpiredBlockheightExceededError", "TransactionExpiredTimeoutError", "TransactionExpiredNonceInvalidError"]) {
    const e = new Error("expired");
    e.name = name;
    assert.equal(mayHaveLanded(e), true);
  }
  assert.equal(mayHaveLanded(new Error("Transaction failed to confirm in 60s")), true);
  assert.equal(mayHaveLanded(new Error("fetch failed")), true);
  assert.equal(mayHaveLanded("weird"), true);
  assert.equal(mayHaveLanded(null), true);
});

test("preflight failure writes no pending entry and releases the IP slot", async () => {
  const send = new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "boom", logs: [] });
  const bad = deps({ createMarket: async () => { throw send; } });
  assert.equal((await handleCreate(post(spec(), "30.0.0.1"), bad.d)).status, 502);
  assert.equal(readPending().length, 0);
  const ok = { ...bad.d, createMarket: async () => ({ marketId: 1, marketPda: "p", signature: "s" }) };
  for (let i = 0; i < 3; i++) assert.equal((await handleCreate(post(spec(), "30.0.0.1"), ok)).status, 201);
});

test("uncertain failure keeps the IP slot", async () => {
  const bad = deps({ fail: true });
  const ip = "30.0.0.2";
  const env1 = env({ PUBLIC_CREATION: "1", PUBLIC_PER_IP_DAILY: "1", PUBLIC_DAILY_CAP: "100", PUBLIC_MARKET_CAP: "100" });
  assert.equal((await handleCreate(post(spec(), ip), { ...bad.d, env: env1 })).status, 502);
  const r = await handleCreate(post(spec(), ip), { ...bad.d, env: env1 });
  assert.equal(r.status, 429);
});

test("saveSpec failure after a landed create writes pending with marketId and signature, then 502", async () => {
  const { d } = deps();
  const s = MarketSpec.parse(spec());
  const ok = {
    ...d,
    createMarket: async () => {
      fs.writeFileSync(path.join(process.env.DATA_DIR!, "specs"), "x"); // makes saveSpec throw after the tx "landed"
      return { marketId: 77, marketPda: "pda77", signature: "SIG77" };
    },
  };
  assert.equal((await handleCreate(post(s, "30.0.0.3"), ok)).status, 502);
  const p = readPending();
  assert.equal(p.length, 1);
  assert.equal(p[0].specHash, hashSpec(s));
  assert.equal(p[0].marketId, 77);
  assert.equal(p[0].signature, "SIG77");
});

test("a spec with a pending entry in the last 24h is 409; after 24h it is allowed again", async () => {
  const { d, calls } = deps();
  const s = MarketSpec.parse(spec());
  appendPending({ specHash: hashSpec(s), at: NOW - 100, createdBy: "public" });
  const r = await handleCreate(post(s, "31.0.0.1"), d);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "a create for this spec may still be landing; check again later");
  assert.equal(calls.length, 0);
  assert.equal((await handleCreate(post(s, "31.0.0.1", AUTH), d)).status, 409);
  const later = { ...d, nowSec: () => NOW + 86400 };
  assert.equal((await handleCreate(post(spec({ deadline: NOW + 2 * 86400 }), "31.0.0.1"), later)).status, 201);
});

test("a pending entry with a marketId blocks its spec permanently; without one it expires after 24h", async () => {
  const { d, calls } = deps();
  const s = MarketSpec.parse(spec());
  appendPending({ specHash: hashSpec(s), at: NOW - 30 * 86400, createdBy: "public", marketId: 9, signature: "S9" });
  assert.equal((await handleCreate(post(s, "31.0.0.2"), d)).status, 409);
  assert.equal((await handleCreate(post(s, "31.0.0.2", AUTH), d)).status, 409);
  assert.equal(calls.length, 0);
  const s2 = MarketSpec.parse(spec());
  appendPending({ specHash: hashSpec(s2), at: NOW - 30 * 86400, createdBy: "public" });
  assert.equal((await handleCreate(post(s2, "31.0.0.3"), d)).status, 201);
});

test("a failed pending write is logged as one line and the response stays 502", async () => {
  const { d } = deps({ fail: true });
  const orig0 = fs.appendFileSync;
  fs.appendFileSync = (() => { throw new Error("disk full"); }) as typeof fs.appendFileSync; // makes appendPending throw
  const s = MarketSpec.parse(spec());
  const lines: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    assert.equal((await handleCreate(post(s, "31.0.0.4"), d)).status, 502);
  } finally {
    console.error = orig;
    fs.appendFileSync = orig0;
  }
  assert.equal(lines.filter((l) => l === `pending write failed: ${hashSpec(s)}`).length, 1);
});

test("old pending entries count toward the total cap forever but not the daily cap", async () => {
  const { d } = deps();
  appendPending({ specHash: "c".repeat(64), at: NOW - 99999, createdBy: "public" });
  appendPending({ specHash: "d".repeat(64), at: NOW - 99999, createdBy: "admin" });
  const total = { ...d, env: env({ PUBLIC_CREATION: "1", PUBLIC_MARKET_CAP: "1" }) };
  const r = await handleCreate(post(spec(), "32.0.0.1"), total);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, "public_cap");
  const daily = { ...d, env: env({ PUBLIC_CREATION: "1", PUBLIC_DAILY_CAP: "1" }) };
  assert.equal((await handleCreate(post(spec(), "32.0.0.2"), daily)).status, 201);
  const v = createConfigView([], env({}), NOW, [{ specHash: "x", at: NOW - 99999, createdBy: "public" }]);
  assert.equal(v.used, 1);
  assert.equal(v.usedToday, 0);
});
