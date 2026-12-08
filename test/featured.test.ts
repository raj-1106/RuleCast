import { test } from "node:test";
import assert from "node:assert/strict";
import { pickFeatured } from "../lib/featured";
import type { MarketRecord } from "../lib/store";

const rec = (id: number, status: MarketRecord["status"], createdBy: MarketRecord["createdBy"] = "admin"): MarketRecord => ({
  marketId: id, marketPda: `p${id}`, specHash: `h${id}`, name: "n", createSig: "s", status, createdAt: "2026-01-01T00:00:00Z", createdBy,
});
const spec = (q: string, yes = "page says yes") => JSON.stringify({ question: q, resolvesYesIf: yes, resolvesNoIf: "page says no", sourceUrl: "https://example.com/a", deadline: 5 });
const pick = (records: MarketRecord[], specs: Record<string, string>) => pickFeatured({ list: () => records, getSpec: (h) => specs[h] ?? null });

test("prefers the most recently resolved market", () => {
  const f = pick([rec(1, "resolved"), rec(2, "resolved"), rec(3, "open")], { h1: spec("A?"), h2: spec("B?"), h3: spec("C?") });
  assert.equal(f?.record.marketId, 2);
  assert.equal(f?.spec.question, "B?");
});

test("a resolved market with 'before the deadline' is skipped", () => {
  const f = pick([rec(1, "resolved"), rec(2, "resolved")], { h1: spec("A?"), h2: spec("B?", "it ships before the deadline") });
  assert.equal(f?.record.marketId, 1);
});

test("falls back to the newest open market that passes", () => {
  const f = pick(
    [rec(1, "resolved"), rec(2, "open"), rec(3, "open"), rec(4, "held")],
    { h1: spec("A?", "at any point"), h2: spec("B?"), h3: spec("C? by the deadline"), h4: spec("D?") },
  );
  assert.equal(f?.record.marketId, 2);
});

test("only markets explicitly created by admin are featured (public and legacy are skipped)", () => {
  const f = pick(
    [rec(1, "resolved"), rec(2, "resolved", "public"), { ...rec(3, "resolved"), createdBy: undefined }],
    { h1: spec("A?"), h2: spec("B?"), h3: spec("C?") },
  );
  assert.equal(f?.record.marketId, 1);
});

test("null when nothing qualifies; unreadable specs are skipped", () => {
  assert.equal(pick([], {}), null);
  assert.equal(pick([rec(1, "resolved"), rec(2, "open")], { h1: "not json" }), null);
});
