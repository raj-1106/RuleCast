import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleCreate, type CreateDeps } from "../lib/createMarket";
import { createConfigView, publicConfig } from "../lib/publicCreate";
import { getSpec, listMarkets, saveMarket } from "../lib/store";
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
  const bad = deps({ fail: true });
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
  assert.deepEqual(publicConfig(env({ PUBLIC_CREATION: "1" })), { enabled: true, cap: 10, perIpDaily: 3, maxDeadlineDays: 30, minSolLamports: 1e8, minUsdcMicro: 60_000_000n });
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
  assert.deepEqual(createConfigView(recs, env({ PUBLIC_CREATION: "1" })), { enabled: true, cap: 10, used: 2, perIpDaily: 3, maxDeadlineDays: 30 });
  assert.equal(createConfigView(recs, env({})).enabled, false);
  assert.deepEqual(
    createConfigView(recs, env({ PUBLIC_CREATION: "0", PUBLIC_MARKET_CAP: "5", PUBLIC_PER_IP_DAILY: "2", PUBLIC_MAX_DEADLINE_DAYS: "7" })),
    { enabled: false, cap: 5, used: 2, perIpDaily: 2, maxDeadlineDays: 7 },
  );
});
