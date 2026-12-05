import { test } from "node:test";
import assert from "node:assert/strict";
import { heldExplanation, statusLine } from "../lib/marketTime";

const base = { resolvedSide: null, deadline: 10_000 } as const;

test("open before deadline gives the countdown", () => {
  assert.equal(statusLine({ ...base, status: "open", now: 10_000 - 90_000 }), "Closes in 1d 1h 0m");
  assert.equal(statusLine({ ...base, status: "open", now: 10_000 - 125 }), "Closes in 2m 5s");
});

test("open/held after deadline await resolution", () => {
  for (const status of ["open", "held"] as const) assert.equal(statusLine({ ...base, status, now: 10_000 }), "Deadline passed. Awaiting resolution.");
});

test("resolved never says Awaiting", () => {
  const a = statusLine({ status: "resolved", resolvedSide: "NO", deadline: 10_000, now: 99_999 });
  assert.equal(a, "Resolved NO");
  const b = statusLine({ status: "resolved", resolvedSide: "NO", deadline: 10_000, now: 99_999, resolvedAt: 20_000 });
  assert.equal(b, `Resolved NO on ${new Date(20_000 * 1000).toLocaleDateString()}`);
  assert.equal(statusLine({ status: "resolved", resolvedSide: null, deadline: 10_000, now: 5 }), "Resolved");
  for (const s of [a, b]) assert.doesNotMatch(s, /Awaiting/);
});

const auto = (o: Partial<{ enabled: boolean; nextAttemptAt: number | null; attempts: number; maxAttempts: number }> = {}) =>
  ({ enabled: true, nextAttemptAt: 10_080, lastAttemptAt: null, attempts: 0, maxAttempts: 2, deterministic: true, ...o });

test("auto: open, waiting for the next attempt", () => {
  assert.equal(statusLine({ ...base, status: "open", now: 10_000, auto: auto() }), "Auto-resolving in 1m 20s · attempt 1 of 2");
  assert.equal(statusLine({ ...base, status: "open", now: 10_000, auto: auto({ attempts: 1, nextAttemptAt: 10_000 + 3700 }) }), "Auto-resolving in 1h 1m · attempt 2 of 2");
});

test("auto: open, next attempt due", () => {
  assert.equal(statusLine({ ...base, status: "open", now: 10_080, auto: auto() }), "Auto-resolving now…");
  assert.equal(statusLine({ ...base, status: "open", now: 10_500, auto: auto() }), "Auto-resolving now…");
});

test("auto: held and retrying", () => {
  assert.equal(statusLine({ ...base, status: "held", now: 10_000, auto: auto({ attempts: 1, nextAttemptAt: 10_220 }) }), "Under review. Retrying in 3m 40s (attempt 2 of 2)");
});

test("auto: disabled or exhausted falls back to the operator", () => {
  const manual = "Deadline passed. Awaiting manual review by the operator.";
  for (const status of ["open", "held"] as const) {
    assert.equal(statusLine({ ...base, status, now: 10_000, auto: auto({ enabled: false }) }), manual);
    assert.equal(statusLine({ ...base, status, now: 10_000, auto: auto({ attempts: 2, nextAttemptAt: null }) }), manual);
  }
});

test("auto does not change the countdown or the resolved line", () => {
  assert.equal(statusLine({ ...base, status: "open", now: 10_000 - 125, auto: auto() }), "Closes in 2m 5s");
  assert.equal(statusLine({ status: "resolved", resolvedSide: "YES", deadline: 10_000, now: 99_999, auto: auto() }), "Resolved YES");
});

test("heldExplanation gates auto retry and manual attempt", () => {
  const a = { enabled: true, attempts: 1, maxAttempts: 3 };
  assert.equal(heldExplanation({ auto: a, resolveAttempts: 1 }).kind, "auto");
  assert.equal(heldExplanation({ auto: { ...a, enabled: false }, resolveAttempts: 1 }).kind, "manual");
  assert.equal(heldExplanation({ auto: { ...a, attempts: 3 }, resolveAttempts: 2 }).kind, "manual");
  assert.equal(heldExplanation({ resolveAttempts: 0 }).kind, "manual");
  assert.equal(heldExplanation({ auto: a, resolveAttempts: 3 }).kind, "exhausted");
});
