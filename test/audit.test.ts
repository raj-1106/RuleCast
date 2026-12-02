import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendAudit, readAudit, verifyChain } from "../lib/audit";

const base = {
  kind: "verdict" as const, marketId: 1, specHash: "a".repeat(64), sourceUrl: "https://example.com", snapshotHash: "b".repeat(64),
  fetchedAt: "2026-01-01T00:00:00Z", model: "mock", promptHash: "c".repeat(64), rawOutput: "{}", verdict: "YES" as const, txSig: null,
};

function make() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "perps-audit-")), "sub", "audit.jsonl");
  for (let i = 0; i < 3; i++) appendAudit({ ...base, marketId: i + 1 }, file);
  return { file, lines: fs.readFileSync(file, "utf8").split("\n").filter(Boolean) };
}

test("3 appends verify", () => {
  const { file, lines } = make();
  assert.deepEqual(verifyChain(lines), { ok: true });
  assert.equal(readAudit(file).length, 3);
  assert.equal(readAudit(file)[0].prevEntryHash, "0".repeat(64));
});

test("edited field fails at that line", () => {
  const { lines } = make();
  lines[1] = lines[1].replace('"marketId":2', '"marketId":9');
  assert.deepEqual(verifyChain(lines), { ok: false, line: 2, reason: "entryHash mismatch" });
});

test("deleted line fails", () => {
  const { lines } = make();
  const r = verifyChain([lines[0], lines[2]]);
  assert.equal(r.ok, false);
});

test("swapped lines fail", () => {
  const { lines } = make();
  const r = verifyChain([lines[0], lines[2], lines[1]]);
  assert.equal(r.ok, false);
});
