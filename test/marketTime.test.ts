import { test } from "node:test";
import assert from "node:assert/strict";
import { statusLine } from "../lib/marketTime";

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
