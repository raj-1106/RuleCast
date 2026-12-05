import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getMarketView, resetMarketViewCache } from "../lib/marketView";
import type { MarketRecord } from "../lib/store";
import type { AuditEntry } from "../lib/audit";

const D = 1_000_000;
const record: MarketRecord = { marketId: 7, marketPda: "pda7", specHash: "h7", name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" };
const spec = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com/a", deadline: D };
const chain = { price: 0.5, endTs: D, resolved: false, winningSide: 0, authority: "A" };
const entry = (o: Partial<AuditEntry>): AuditEntry => ({
  kind: "verdict", marketId: 7, specHash: "h7", sourceUrl: "u", snapshotHash: "sh", fetchedAt: "t", model: "gemini", promptHash: "p",
  rawOutput: "", verdict: "HOLD", txSig: null, prevEntryHash: "0", entryHash: "e", ...o,
});
const cfg = { enabled: true, maxLlmPerHour: 20, startDelaySec: 30, intervalSec: 60, llmAvailable: true };

function deps(o: Record<string, unknown> = {}) {
  const c = { chain: 0 };
  return {
    c,
    d: {
      getMarket: (id: number) => (id === 7 ? record : null),
      getSpec: () => JSON.stringify(spec),
      readAudit: () => [] as AuditEntry[],
      fetchChain: async () => { c.chain++; return chain; },
      now: () => 1000,
      cfg,
      isAllowed: () => true,
      ...o,
    },
  };
}

beforeEach(() => resetMarketViewCache());

test("null for unknown market; throws when the spec is missing", async () => {
  assert.equal(await getMarketView(8, deps().d), null);
  await assert.rejects(getMarketView(7, deps({ getSpec: () => null }).d), /spec missing/);
});

test("view carries record, spec, chain and auto", async () => {
  const v = await getMarketView(7, deps().d);
  assert.deepEqual(v?.record, record);
  assert.deepEqual(v?.spec, spec);
  assert.deepEqual(v?.chain, chain);
  assert.deepEqual(v?.auto, { enabled: true, nextAttemptAt: D, lastAttemptAt: null, attempts: 0, maxAttempts: 2, deterministic: false });
});

test("chain read is cached 10s per id, failure gives null and is not cached", async () => {
  let t = 1000;
  const { c, d } = deps({ now: () => t });
  await getMarketView(7, d);
  t += 9_999;
  await getMarketView(7, d);
  assert.equal(c.chain, 1);
  t += 2;
  await getMarketView(7, d);
  assert.equal(c.chain, 2);

  resetMarketViewCache();
  let fail = true;
  const f = deps({ fetchChain: async () => { if (fail) throw new Error("rpc"); return chain; } });
  assert.equal((await getMarketView(7, f.d))?.chain, null);
  fail = false;
  assert.deepEqual((await getMarketView(7, f.d))?.chain, chain);
});

test("audit items: quote, model, measured (deterministic only)", async () => {
  const m = { value: 12, threshold: 10, op: ">=" };
  const audit = [
    entry({ model: "deterministic", rawOutput: JSON.stringify(m), verdict: "YES", entryHash: "e1" }),
    entry({ rawOutput: JSON.stringify({ verdict: "YES", quote: "the quote", confidence: 0.9 }), entryHash: "e2" }),
    entry({ model: "deterministic", rawOutput: "not json", entryHash: "e3", error: "x" }),
    entry({ marketId: 9, entryHash: "other" }),
  ];
  const v = await getMarketView(7, deps({ readAudit: () => audit }).d);
  assert.equal(v?.audit.length, 3);
  assert.deepEqual(v?.audit[0], { kind: "verdict", verdict: "YES", quote: null, snapshotHash: "sh", txSig: null, fetchedAt: "t", entryHash: "e1", model: "deterministic", measured: m });
  assert.equal(v?.audit[1].model, "gemini");
  assert.equal(v?.audit[1].quote, "the quote");
  assert.equal(v?.audit[1].measured, null);
  assert.equal(v?.audit[2].measured, null);
  assert.equal(v?.audit[2].error, "x");
});

test("audit read failure gives an empty list", async () => {
  const v = await getMarketView(7, deps({ readAudit: () => { throw new Error("io"); } }).d);
  assert.deepEqual(v?.audit, []);
});
