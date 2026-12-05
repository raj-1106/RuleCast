import { test } from "node:test";
import assert from "node:assert/strict";
import { shareText, xIntentUrl } from "../lib/share";

test("xIntentUrl encodes text and url", () => {
  const u = xIntentUrl("Will A & B > C?\nline 2 #tag 100%", "https://x.test/m/1?a=1&b=2");
  assert.equal(
    u,
    "https://x.com/intent/post?text=Will%20A%20%26%20B%20%3E%20C%3F%0Aline%202%20%23tag%20100%25&url=https%3A%2F%2Fx.test%2Fm%2F1%3Fa%3D1%26b%3D2",
  );
  const p = new URL(u).searchParams;
  assert.equal(p.get("text"), "Will A & B > C?\nline 2 #tag 100%");
  assert.equal(p.get("url"), "https://x.test/m/1?a=1&b=2");
});

test("shareText short question is kept whole with status", () => {
  assert.equal(shareText("Will it rain?", "Open"), "Will it rain? · Open");
});

test("shareText stays within 280 with a 23-char URL", () => {
  const t = shareText("x".repeat(1000), "Resolved YES");
  assert.ok(t.length + 1 + 23 <= 280);
  assert.ok(t.includes("…"));
  assert.ok(t.endsWith(" · Resolved YES"));
});

test("shareText does not truncate at the exact limit", () => {
  const status = "Open";
  const q = "y".repeat(280 - 23 - 1 - " · Open".length);
  const t = shareText(q, status);
  assert.equal(t.length + 24, 280);
  assert.ok(!t.includes("…"));
  assert.ok(shareText(q + "y", status).includes("…"));
});

test("shareText does not split a surrogate pair", () => {
  const t = shareText("😀".repeat(400), "Open");
  assert.ok(!/[\uD800-\uDBFF]…/.test(t));
});
