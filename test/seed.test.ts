import { test, mock } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MarketSpec, canonicalize, deadlineIssue, temporalIssue } from "../lib/spec";
import { templateSpec } from "../lib/templates";
import { assertFreshSet, buildSeedPlan, dryRun, estimateCost, parseArgs, summaryTable, withSeedLock } from "../scripts/seed";

const NOW = 1_800_000_000;
const opts = { btcThreshold: 100_000 };

test("plan: every item passes MarketSpec, temporalIssue and deadlineIssue at 390s+", () => {
  const plan = buildSeedPlan(NOW, opts);
  assert.equal(plan.length, 7);
  assert.equal(new Set(plan.map((p) => p.key)).size, plan.length);
  for (const it of plan) {
    assert.ok(MarketSpec.safeParse(it.spec).success, it.key);
    assert.equal(temporalIssue(it.spec), null, it.key);
    assert.equal(deadlineIssue(it.spec.deadline, NOW), null, it.key);
    assert.ok(it.spec.deadline - NOW >= 390, it.key);
    assert.ok(it.spec.deadline - NOW <= 30 * 86400, it.key);
  }
});

test("plan: template items equal templateSpec output; one LLM item with no template", () => {
  const plan = buildSeedPlan(NOW, opts);
  const llm = plan.filter((p) => p.kind === "llm");
  assert.equal(llm.length, 1);
  assert.equal(llm[0].spec.template, undefined);
  for (const it of plan.filter((p) => p.kind !== "llm")) {
    assert.ok(it.spec.template, it.key);
    assert.equal(canonicalize(it.spec), canonicalize(templateSpec(it.spec.template!, it.spec.deadline)), it.key);
  }
});

test("plan: btc threshold option is used by the short price market", () => {
  const a = buildSeedPlan(NOW, { btcThreshold: 123_400 }).find((p) => p.key === "btc-short")!;
  assert.equal((a.spec.template as any).threshold, 123_400);
});

test("--count limits the plan", () => {
  assert.equal(buildSeedPlan(NOW, { ...opts, count: 3 }).length, 3);
});

test("estimateCost math", () => {
  const plan = buildSeedPlan(NOW, opts);
  const c = estimateCost(plan);
  assert.equal(c.usdc, 7 * 50);
  assert.equal(c.sol, 7 * 0.05 + (7 * 5000) / 1e9);
  assert.equal(c.geminiCalls, 6); // 3 resolve attempts x (1 call + 1 retry)
  assert.deepEqual(estimateCost(plan.filter((p) => p.kind !== "llm")), { usdc: 300, sol: 6 * 0.05 + (6 * 5000) / 1e9, geminiCalls: 0 });
});

const OFF = "--server-auto-resolve-off";

test("parseArgs: default is dry-run", () => {
  assert.deepEqual(parseArgs([], false), { mode: "dry-run", yes: false, faucet: false, newSet: false, serverAutoResolveOff: false });
});

test("parseArgs: flags", () => {
  const a = parseArgs(["--execute", "--yes", "--count", "3", "--btc-threshold", "99000.5", "--faucet", "--new-set"], false);
  assert.deepEqual(a, { mode: "execute", yes: true, count: 3, btcThreshold: 99000.5, faucet: true, newSet: true, serverAutoResolveOff: false });
  assert.equal(parseArgs(["--resolve-only", OFF, "--yes"], false).mode, "resolve-only");
});

test("parseArgs: --resolve-only refuses without --server-auto-resolve-off", () => {
  assert.throws(() => parseArgs(["--resolve-only", "--yes"], false), /--server-auto-resolve-off.*AUTO_RESOLVE=0/s);
  assert.equal(parseArgs(["--resolve-only", "--yes", OFF], false).serverAutoResolveOff, true);
});

test("parseArgs: --new-set requires --execute", () => {
  assert.throws(() => parseArgs(["--new-set"], false), /--execute/);
});

test("assertFreshSet: execute refuses when seed-run lists markets unless --new-set", () => {
  assert.throws(() => assertFreshSet(2, false), /--new-set/);
  assert.doesNotThrow(() => assertFreshSet(0, false));
  assert.doesNotThrow(() => assertFreshSet(2, true));
});

test("withSeedLock: second holder is refused, lock is removed afterwards even on error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perps-seedlock-"));
  const lock = path.join(dir, "seed.lock");
  await withSeedLock(dir, async () => {
    assert.ok(fs.existsSync(lock));
    await assert.rejects(withSeedLock(dir, async () => {}), /seed\.lock/);
    assert.ok(fs.existsSync(lock)); // the refused run must not delete the holder's lock
  });
  assert.ok(!fs.existsSync(lock));
  await assert.rejects(withSeedLock(dir, async () => { throw new Error("boom"); }), /boom/);
  assert.ok(!fs.existsSync(lock));
});

test("parseArgs: --execute / --resolve-only without --yes refuse under a non-TTY, prompt allowed on a TTY", () => {
  assert.throws(() => parseArgs(["--execute"], false), /--yes/);
  assert.throws(() => parseArgs(["--resolve-only", OFF], false), /--yes/);
  assert.equal(parseArgs(["--execute"], true).yes, false);
});

test("parseArgs: rejects bad input", () => {
  assert.throws(() => parseArgs(["--execute", "--resolve-only", "--yes"], false), /one of/);
  assert.throws(() => parseArgs(["--count", "0"], false), /--count/);
  assert.throws(() => parseArgs(["--count"], false), /--count/);
  assert.throws(() => parseArgs(["--bogus"], false), /unknown/);
  assert.throws(() => parseArgs(["--faucet"], false), /--execute/);
});

test("summaryTable: id, kind, deadline ISO, sig, explorer link, page path", () => {
  const t = summaryTable([{ id: 12, kind: "price", deadline: 1_800_000_000, sig: "SIG123" }, { id: 13, kind: "llm", deadline: 1_800_000_060 }]);
  assert.match(t, /12/);
  assert.match(t, /2027-01-15T08:00:00\.000Z/);
  assert.match(t, /https:\/\/explorer\.solana\.com\/tx\/SIG123\?cluster=devnet/);
  assert.match(t, /\/m\/12/);
  assert.match(t, /\/m\/13/);
  assert.doesNotMatch(t.split("\n").at(-1)!, /explorer/);
});

test("dry-run makes no network calls", () => {
  const f = mock.method(globalThis, "fetch", async () => new Response("{}"));
  const h = mock.method(https, "request", () => { throw new Error("network"); });
  const p = mock.method(http, "request", () => { throw new Error("network"); });
  try {
    const lines: string[] = [];
    dryRun(buildSeedPlan(NOW, opts), (s) => lines.push(s));
    const out = lines.join("\n");
    assert.match(out, /dry-run/i);
    assert.match(out, /0\.350035 SOL/);
    assert.match(out, /350 mUSDC/);
    assert.equal(f.mock.callCount(), 0);
    assert.equal(h.mock.callCount(), 0);
    assert.equal(p.mock.callCount(), 0);
  } finally {
    mock.restoreAll();
  }
});
