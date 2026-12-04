import { test } from "node:test";
import assert from "node:assert/strict";
import { rewriteTemporal, temporalIssue, type MarketSpec } from "../lib/spec";
import { TIME_RULE, buildPrompt } from "../lib/resolver";

const base = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n" };

test("temporalIssue flags each pattern and reports the field", () => {
  const cases = ["by the deadline", "before deadline", "Prior To The Deadline", "until the deadline", "at any point", "AT ANY TIME", "at some point"];
  for (const c of cases) {
    for (const field of ["question", "resolvesYesIf", "resolvesNoIf"] as const) {
      const t = temporalIssue({ ...base, [field]: `Did it happen ${c}?` });
      assert.equal(t?.field, field, `${field}: ${c}`);
      assert.equal(t?.message, `Rules are checked against one page fetched after the deadline. Replace "${c}" with "as of the deadline".`);
    }
  }
});

test("temporalIssue passes 'as of the deadline' and lookalike words", () => {
  assert.equal(temporalIssue({ ...base, question: "Is BTC above 100k as of the deadline?" }), null);
  assert.equal(temporalIssue({ ...base, question: "Whatever, however it goes", resolvesYesIf: "when checked after the deadline" }), null);
});

test("buildPrompt includes ISO deadline, fetch time and TIME_RULE", () => {
  const spec: MarketSpec = { ...base, sourceUrl: "https://example.com/s", deadline: 1_800_000_000 };
  const p = buildPrompt(spec, "page", "2027-01-15T09:00:00Z");
  assert.ok(p.includes(`Deadline: ${new Date(1_800_000_000 * 1000).toISOString()} (unix seconds 1800000000)`));
  assert.ok(p.includes("Source fetched at: 2027-01-15T09:00:00Z"));
  assert.ok(p.includes(TIME_RULE));
  assert.match(TIME_RULE, /UNCLEAR/);
});

test("rewriteTemporal rewrites each phrase case-insensitively in every field and keeps the rest", () => {
  for (const c of ["by the deadline", "before the deadline", "prior to the deadline", "by deadline", "before deadline", "prior to deadline", "BY THE DEADLINE"]) {
    const out = rewriteTemporal({ question: `Will X ship ${c}?`, resolvesYesIf: `Yes ${c} and y`, resolvesNoIf: `n ${c}` });
    assert.deepEqual(out, { question: "Will X ship as of the deadline?", resolvesYesIf: "Yes as of the deadline and y", resolvesNoIf: "n as of the deadline" }, c);
  }
});

test("rewriteTemporal leaves 'until the deadline' alone so temporalIssue rejects it", () => {
  for (const c of ["until the deadline", "until deadline"]) {
    const s = { ...base, question: `Will X stay up ${c}?` };
    assert.deepEqual(rewriteTemporal(s), s);
    assert.equal(temporalIssue(rewriteTemporal(s))?.field, "question");
  }
});

test("rewriteTemporal leaves 'at any point' and clean text alone", () => {
  const s = { ...base, question: "Is it live at any point or at some point?", resolvesYesIf: "as of the deadline" };
  assert.deepEqual(rewriteTemporal(s), s);
  assert.ok(temporalIssue(rewriteTemporal(s)));
});
