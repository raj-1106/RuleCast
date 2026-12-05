import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkSnapshot, checkSpec, nameSuffix, entriesForMarket, highlight, marketEntriesFromLog, latestVerdict, quoteFromEntry, measuredFromEntry, compareViewToLog, checkAnchor } from "../lib/verify";

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

test("checkSnapshot matches raw bytes, rejects tampering and wrong hash", async () => {
  const bytes = new Uint8Array([0, 255, 10, 60, 104, 49, 62, 0xc3, 0x28]);
  assert.equal(await checkSnapshot(bytes, sha(bytes)), true);
  assert.equal(await checkSnapshot(bytes, sha(bytes).toUpperCase()), true);
  const t = bytes.slice();
  t[0] = 1;
  assert.equal(await checkSnapshot(t, sha(bytes)), false);
  assert.equal(await checkSnapshot(bytes, "0".repeat(64)), false);
});

test("checkSpec hashes UTF-8 text", async () => {
  const text = '{"question":"Será ¿sí? 🚀"}';
  assert.equal(await checkSpec(text, sha(text)), true);
  assert.equal(await checkSpec(text + " ", sha(text)), false);
});

test("nameSuffix is pipe plus first 12 hex", () => {
  assert.equal(nameSuffix("abcdef0123456789".repeat(4)), "|abcdef012345");
});

test("entriesForMarket filters by marketId and skips junk lines", () => {
  const lines = [
    JSON.stringify({ marketId: 1, entryHash: "a" }),
    "not json",
    JSON.stringify({ marketId: 2, entryHash: "b" }),
    JSON.stringify({ marketId: 1, entryHash: "c" }),
    JSON.stringify({ marketId: 1 }),
    "null",
  ];
  assert.deepEqual(entriesForMarket(lines, 1), ["a", "c"]);
  assert.deepEqual(entriesForMarket(lines, 3), []);
  assert.deepEqual(entriesForMarket([], 1), []);
});

const llm = { kind: "verdict", marketId: 1, model: "m", snapshotHash: "s1", verdict: "YES", entryHash: "h1", rawOutput: JSON.stringify({ verdict: "YES", quote: "the quote", confidence: 0.9 }) };
const det = { kind: "verdict", marketId: 1, model: "deterministic", snapshotHash: "s2", verdict: "NO", entryHash: "h2", rawOutput: JSON.stringify({ value: 5, threshold: 9, op: ">=" }) };
const tx = { kind: "tx", marketId: 1, model: "m", snapshotHash: "", verdict: "YES", entryHash: "h3", rawOutput: "" };

test("marketEntriesFromLog returns parsed entries for the market only", () => {
  const lines = [JSON.stringify(llm), "junk", JSON.stringify({ ...llm, marketId: 2, entryHash: "x" }), JSON.stringify(tx)];
  assert.deepEqual(marketEntriesFromLog(lines, 1).map((e) => e.entryHash), ["h1", "h3"]);
  assert.deepEqual(marketEntriesFromLog(lines, 9), []);
});

test("latestVerdict picks the last verdict entry, skipping tx; null when none", () => {
  assert.equal(latestVerdict([llm, det, tx])?.entryHash, "h2");
  assert.equal(latestVerdict([llm, tx])?.entryHash, "h1");
  assert.equal(latestVerdict([tx]), null);
  assert.equal(latestVerdict([]), null);
});

test("quoteFromEntry reads the LLM quote; null for deterministic, junk, empty", () => {
  assert.equal(quoteFromEntry(llm), "the quote");
  assert.equal(quoteFromEntry(det), null);
  assert.equal(quoteFromEntry({ ...llm, rawOutput: "source host not allowed" }), null);
  assert.equal(quoteFromEntry({ ...llm, rawOutput: JSON.stringify({ quote: "" }) }), null);
  assert.equal(quoteFromEntry({ ...llm, rawOutput: JSON.stringify({ quote: 5 }) }), null);
});

test("measuredFromEntry reads deterministic rawOutput only", () => {
  assert.deepEqual(measuredFromEntry(det), { value: 5, threshold: 9, op: ">=" });
  assert.equal(measuredFromEntry(llm), null);
  assert.equal(measuredFromEntry({ ...det, rawOutput: "not json" }), null);
  assert.equal(measuredFromEntry({ ...det, rawOutput: "[1]" }), null);
});

test("compareViewToLog checks both directions", () => {
  assert.deepEqual(compareViewToLog(["a", "b"], ["b", "a"]), { ok: true, notInLog: [], notInView: [] });
  assert.deepEqual(compareViewToLog(["a", "z"], ["a"]), { ok: false, notInLog: ["z"], notInView: [] });
  assert.deepEqual(compareViewToLog(["a"], ["a", "q"]), { ok: false, notInLog: [], notInView: ["q"] });
  assert.equal(compareViewToLog([], []).ok, true);
});

const lg = ["e0", "e1", "e2"].map((entryHash) => JSON.stringify({ marketId: 1, entryHash }));
const anc = (entryCount: number, headHash: string, signature = "sig" + entryCount) => ({ headHash, entryCount, marketId: 1, signature, at: "t" });

test("checkAnchor: newest anchor within log length must match the entry at entryCount-1", () => {
  assert.deepEqual(checkAnchor(lg, []), { status: "none" });
  assert.deepEqual(checkAnchor(lg, [anc(2, "e1"), anc(1, "e0")]), { status: "pass", anchor: anc(2, "e1") });
  assert.deepEqual(checkAnchor(lg, [anc(1, "e0"), anc(3, "e2"), anc(9, "zz")]), { status: "pass", anchor: anc(3, "e2") });
  assert.equal(checkAnchor(lg, [anc(2, "e1"), anc(3, "rewritten")]).status, "fail");
  assert.equal(checkAnchor(lg, [anc(9, "zz")]).status, "fail"); // log shorter than anchored: truncated
  assert.equal(checkAnchor(lg, [anc(0, "e0")]).status, "fail");
});

test("highlight splits around the quote, tolerates whitespace, null when absent", () => {
  assert.deepEqual(highlight("alpha beta gamma", "beta"), { before: "alpha ", match: "beta", after: " gamma" });
  assert.deepEqual(highlight("alpha beta gamma", "  beta\n gamma "), { before: "alpha ", match: "beta gamma", after: "" });
  assert.equal(highlight("alpha beta", "delta"), null);
  assert.equal(highlight("alpha beta", "   "), null);
});
