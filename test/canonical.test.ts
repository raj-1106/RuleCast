import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendAudit, verifyChain } from "../lib/audit";
import { verifyChainAsync, sha256Hex, canonicalJson, buildName, GENESIS } from "../lib/canonical";
import { MarketSpec, canonicalize, hashSpec, buildName as specBuildName } from "../lib/spec";

process.env.ALLOWED_SOURCE_HOSTS = "example.com";

const base = {
  kind: "verdict" as const, marketId: 1, specHash: "a".repeat(64), sourceUrl: "https://example.com", snapshotHash: "b".repeat(64),
  fetchedAt: "2026-01-01T00:00:00Z", model: "mock", promptHash: "c".repeat(64), rawOutput: "{}", verdict: "YES" as const, txSig: null,
};

function chain(): string[] {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "perps-canon-")), "audit.jsonl");
  for (let i = 0; i < 3; i++) appendAudit({ ...base, marketId: i + 1 }, file);
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
}

test("verifyChainAsync matches verifyChain", async () => {
  const good = chain();
  const edited = [...good];
  edited[1] = edited[1].replace('"verdict":"YES"', '"verdict":"NO"');
  const cases: string[][] = [
    good,
    edited,
    [good[0], good[2]],
    [good[1], good[0], good[2]],
    [good[0], "{not json", good[2]],
    [good[0], "null"],
    [],
  ];
  for (const c of cases) assert.deepEqual(await verifyChainAsync(c), verifyChain(c));
  assert.equal((await verifyChainAsync(good)).ok, true);
  assert.equal((await verifyChainAsync(edited)).ok, false);
  assert.equal(JSON.parse(good[0]).prevEntryHash, GENESIS);
});

test("sha256Hex(canonicalize) equals hashSpec incl. NFC and emoji", async () => {
  for (const question of ["Will it rain?", "Café \u{1F600}\u{1F468}‍\u{1F469}‍\u{1F467} open?"]) {
    const spec = MarketSpec.parse({ question, resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com/x", deadline: 1900000000 });
    assert.equal(await sha256Hex(canonicalize(spec)), hashSpec(spec));
  }
  assert.equal(canonicalJson({ b: 1, a: ["é"] }), '{"a":["é"],"b":1}');
});

test("buildName stays within 64 bytes and spec re-export is the same function", () => {
  assert.equal(specBuildName, buildName);
  const h = "f".repeat(64);
  assert.equal(buildName("Will it rain?", h), "Will it rain?|ffffffffffff");
  const n = buildName("\u{1F600}".repeat(40), h);
  assert.ok(new TextEncoder().encode(n).length <= 64);
  assert.ok(n.endsWith("|ffffffffffff"));
});
