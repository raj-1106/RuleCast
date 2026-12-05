import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_MAX_ATTEMPTS, BACKOFF_LLM_SEC, BACKOFF_TEMPLATE_SEC, autoConfig, autoStatus, createAutoResolver, nextAttemptAt,
  type AutoConfig, type AutoDeps,
} from "../lib/autoResolve";
import type { MarketRecord } from "../lib/store";

const D = 1_000_000;
const rec = (id: number, o: Partial<MarketRecord> = {}): MarketRecord => ({
  marketId: id, marketPda: `p${id}`, specHash: `h${id}`, name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z", ...o,
});
const cfg = (o: Partial<AutoConfig> = {}): AutoConfig => ({ enabled: true, maxLlmPerHour: 20, startDelaySec: 30, intervalSec: 60, llmAvailable: true, ...o });
const LLM_SPEC = { sourceUrl: "https://example.com/a", deadline: D };
const TPL_SPEC = { sourceUrl: "https://example.com/a", deadline: D, template: { kind: "release", owner: "a", repo: "b", tag: "v1" } };

test("env defaults and overrides", () => {
  assert.deepEqual(autoConfig({}), { enabled: true, maxLlmPerHour: 20, startDelaySec: 30, intervalSec: 60, llmAvailable: false });
  const c = autoConfig({ AUTO_RESOLVE: "0", AUTO_RESOLVE_MAX_PER_HOUR: "0", AUTO_RESOLVE_START_DELAY_SEC: "5", GEMINI_API_KEY: "k" } as any);
  assert.deepEqual(c, { enabled: false, maxLlmPerHour: 0, startDelaySec: 5, intervalSec: 60, llmAvailable: true });
  assert.equal(autoConfig({ AUTO_RESOLVE: "1" } as any).enabled, true);
  assert.equal(autoConfig({ AUTO_RESOLVE_MAX_PER_HOUR: "abc" } as any).maxLlmPerHour, 20);
});

test("nextAttemptAt: deadline, backoff, stops at the auto cap", () => {
  assert.equal(AUTO_MAX_ATTEMPTS, 2);
  assert.equal(nextAttemptAt({ status: "open" }, D, false), D);
  assert.equal(nextAttemptAt({ status: "open", resolveAttempts: 0 }, D, true), D);
  assert.equal(nextAttemptAt({ status: "held", resolveAttempts: 1, lastAttemptAt: D + 5 }, D, false), D + 5 + BACKOFF_LLM_SEC);
  assert.equal(nextAttemptAt({ status: "held", resolveAttempts: 1, lastAttemptAt: D + 5 }, D, true), D + 5 + BACKOFF_TEMPLATE_SEC);
  assert.equal(nextAttemptAt({ status: "held", resolveAttempts: 1 }, D, false), D + 600); // no lastAttemptAt
  assert.equal(nextAttemptAt({ status: "held", resolveAttempts: 1, lastAttemptAt: 5 }, D, true), D + 60); // never before deadline
  assert.equal(nextAttemptAt({ status: "held", resolveAttempts: 2, lastAttemptAt: D }, D, false), null);
  assert.equal(nextAttemptAt({ status: "resolved", resolveAttempts: 0 }, D, false), null);
});

test("autoStatus fields", () => {
  const ok = () => true;
  const r = rec(1, { status: "held", resolveAttempts: 1, lastAttemptAt: D + 10 });
  assert.deepEqual(autoStatus(r, LLM_SPEC, cfg(), ok), {
    enabled: true, nextAttemptAt: D + 10 + 600, lastAttemptAt: D + 10, attempts: 1, maxAttempts: 2, deterministic: false,
  });
  assert.deepEqual(autoStatus(rec(2), TPL_SPEC, cfg({ llmAvailable: false }), ok), {
    enabled: true, nextAttemptAt: D, lastAttemptAt: null, attempts: 0, maxAttempts: 2, deterministic: true,
  });
  assert.equal(autoStatus(rec(3), LLM_SPEC, cfg({ llmAvailable: false }), ok).enabled, false);
  assert.equal(autoStatus(rec(3), LLM_SPEC, cfg({ enabled: false }), ok).enabled, false);
  assert.equal(autoStatus(rec(3), LLM_SPEC, cfg(), () => false).enabled, false);
  const done = autoStatus(rec(4, { status: "resolved" }), LLM_SPEC, cfg(), ok);
  assert.equal(done.enabled, false);
  assert.equal(done.nextAttemptAt, null);
});

function harness(records: MarketRecord[], specs: Record<string, any>, c: AutoConfig, o: Partial<AutoDeps> = {}) {
  let now = D;
  const calls: number[] = [];
  const deps: AutoDeps = {
    nowSec: () => now,
    list: () => records,
    readSpec: (h) => specs[h] ?? null,
    resolve: async (id) => { calls.push(id); },
    isAllowed: () => true,
    ...o,
  };
  return { r: createAutoResolver(c, deps), calls, set: (n: number) => (now = n) };
}

test("not due before the deadline; due at the deadline", async () => {
  const h = harness([rec(1)], { h1: LLM_SPEC }, cfg());
  h.set(D - 1);
  assert.deepEqual(await h.r.tick(), { attempted: [] });
  h.set(D);
  assert.deepEqual(await h.r.tick(), { attempted: [1] });
});

test("backoff: LLM waits 600s after the last attempt, templates 60s", async () => {
  const records = [rec(1, { status: "held", resolveAttempts: 1, lastAttemptAt: D + 100 }), rec(2, { status: "held", resolveAttempts: 1, lastAttemptAt: D + 100 })];
  const h = harness(records, { h1: LLM_SPEC, h2: TPL_SPEC }, cfg());
  h.set(D + 159);
  assert.deepEqual((await h.r.tick()).attempted, []);
  h.set(D + 160);
  assert.deepEqual((await h.r.tick()).attempted, [2]);
  h.set(D + 699);
  assert.deepEqual((await h.r.tick()).attempted, [2]);
  h.set(D + 700);
  assert.deepEqual((await h.r.tick()).attempted, [1, 2]);
});

test("stops at 2 attempts and skips resolved markets", async () => {
  const h = harness([rec(1, { status: "held", resolveAttempts: 2, lastAttemptAt: D }), rec(2, { status: "resolved" })], { h1: LLM_SPEC, h2: LLM_SPEC }, cfg());
  h.set(D + 100_000);
  assert.deepEqual(await h.r.tick(), { attempted: [] });
});

test("non-allowlisted source and unreadable spec are skipped; resolve not called", async () => {
  const h = harness([rec(1), rec(2)], { h1: LLM_SPEC }, cfg(), { isAllowed: () => false });
  assert.deepEqual(await h.r.tick(), { attempted: [] });
  assert.deepEqual(h.calls, []);
});

test("LLM market skipped without an LLM; template still runs", async () => {
  const h = harness([rec(1), rec(2)], { h1: LLM_SPEC, h2: TPL_SPEC }, cfg({ llmAvailable: false }));
  assert.deepEqual((await h.r.tick()).attempted, [2]);
});

test("hourly cap blocks the 21st LLM market, templates pass, window rolls", async () => {
  const records = [...Array.from({ length: 21 }, (_, i) => rec(i + 1)), rec(100)];
  const specs: Record<string, any> = { h100: TPL_SPEC };
  for (let i = 1; i <= 21; i++) specs[`h${i}`] = LLM_SPEC;
  const h = harness(records, specs, cfg());
  const first = (await h.r.tick()).attempted;
  assert.equal(first.length, 21); // 20 LLM + 1 template
  assert.ok(first.includes(100));
  assert.ok(!first.includes(21));
  for (const r of records) if (first.includes(r.marketId)) r.status = "resolved"; // harness does not persist
  h.set(D + 3601);
  assert.ok((await h.r.tick()).attempted.includes(21));
});

test("cap of 0 blocks every LLM market", async () => {
  const h = harness([rec(1), rec(2)], { h1: LLM_SPEC, h2: TPL_SPEC }, cfg({ maxLlmPerHour: 0 }));
  assert.deepEqual((await h.r.tick()).attempted, [2]);
});

test("oldest deadline first, sequential", async () => {
  const order: number[] = [];
  let active = 0, maxActive = 0;
  const h = harness([rec(1), rec(2), rec(3)], { h1: { ...LLM_SPEC, deadline: D - 10 }, h2: { ...LLM_SPEC, deadline: D - 30 }, h3: { ...LLM_SPEC, deadline: D - 20 } }, cfg(), {
    resolve: async (id) => { active++; maxActive = Math.max(maxActive, active); order.push(id); await new Promise((r) => setImmediate(r)); active--; },
  });
  await h.r.tick();
  assert.deepEqual(order, [2, 3, 1]);
  assert.equal(maxActive, 1);
});

test("a throwing resolve does not reject and the next market still runs", async () => {
  const logs: string[] = [];
  const h = harness([rec(1), rec(2)], { h1: LLM_SPEC, h2: LLM_SPEC }, cfg(), {
    log: (s) => logs.push(s),
    resolve: async (id) => { if (id === 1) throw new Error("boom"); },
  });
  assert.deepEqual((await h.r.tick()).attempted, [1, 2]);
  assert.ok(logs.some((l) => l.includes("boom")));
});

test("a throwing list or readSpec never rejects", async () => {
  const bad = harness([rec(1)], {}, cfg(), { list: () => { throw new Error("x"); } });
  assert.deepEqual(await bad.r.tick(), { attempted: [] });
  const bad2 = harness([rec(1), rec(2)], { h2: LLM_SPEC }, cfg(), { readSpec: (h) => { if (h === "h1") throw new Error("x"); return LLM_SPEC; } });
  assert.deepEqual((await bad2.r.tick()).attempted, [2]);
});

test("ticks do not overlap", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const h = harness([rec(1)], { h1: LLM_SPEC }, cfg(), { resolve: async (id) => { h.calls.push(id); await gate; } });
  const a = h.r.tick();
  assert.deepEqual(await h.r.tick(), { attempted: [] }); // second tick while the first is running
  release();
  assert.deepEqual((await a).attempted, [1]);
  assert.deepEqual(h.calls, [1]);
});

test("AUTO_RESOLVE=0: tick attempts nothing", async () => {
  const h = harness([rec(1)], { h1: LLM_SPEC }, autoConfig({ AUTO_RESOLVE: "0", GEMINI_API_KEY: "k" } as any));
  assert.deepEqual(await h.r.tick(), { attempted: [] });
});

test("skip log summarizes a ZodError by issue paths and messages, not just '['", async () => {
  const { StoredSpec } = await import("../lib/spec");
  const logs: string[] = [];
  const h = harness([rec(1)], {}, cfg(), {
    log: (s) => logs.push(s),
    readSpec: () => StoredSpec.parse({ question: "", sourceUrl: "nope", deadline: 1 }),
  });
  await h.r.tick();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^auto-resolve: skip market 1: /);
  assert.match(logs[0], /question: /);
  assert.match(logs[0], /sourceUrl: /);
  assert.ok(!logs[0].endsWith(": ["));
  assert.ok(!logs[0].includes("\n"));
});

test("a forged template is not deterministic", () => {
  assert.equal(autoStatus(rec(5), { ...TPL_SPEC, template: { kind: "release", owner: "a" } }, cfg({ llmAvailable: false }), () => true).deterministic, false);
});
