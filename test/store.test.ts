import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as store from "../lib/store";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-store-"));

const H = "b".repeat(64);
const rec = { marketId: 7, marketPda: "pda", specHash: H, name: "n", createSig: "sig", status: "open" as const, createdAt: "2026-01-01T00:00:00Z" };

test("spec round trip exact bytes", () => {
  assert.equal(store.getSpec(H), null);
  store.saveSpec(H, '{"a":"é"}');
  assert.equal(fs.readFileSync(path.join(store.dataDir(), "specs", `${H}.json`), "utf8"), '{"a":"é"}');
  assert.equal(store.getSpec(H), '{"a":"é"}');
});

test("market round trip, merge, list, findBySpec", () => {
  assert.equal(store.getMarket(7), null);
  store.saveMarket(rec);
  assert.deepEqual(store.getMarket(7), rec);
  const u = store.updateMarket(7, { status: "resolved", verdict: "YES", resolveSig: "rs" });
  assert.equal(u.name, "n");
  assert.equal(u.status, "resolved");
  assert.deepEqual(store.getMarket(7), u);
  assert.equal(store.listMarkets().length, 1);
  assert.equal(store.findMarketBySpec(H)?.marketId, 7);
  assert.equal(store.findMarketBySpec("c".repeat(64)), null);
});

test("snapshot hash", () => {
  const body = Buffer.from("hello");
  const h = store.saveSnapshot(body);
  assert.equal(h, crypto.createHash("sha256").update(body).digest("hex"));
  assert.deepEqual(fs.readFileSync(path.join(store.dataDir(), "snapshots", h)), body);
});

test("bad hash throws", () => {
  assert.throws(() => store.saveSpec("../x", "{}"));
  assert.throws(() => store.getSpec("zz"));
  assert.throws(() => store.findMarketBySpec("../../etc"));
});

test("listMarkets skips corrupt or invalid files with a warning that names the file but not the content", async (t) => {
  const dir = path.join(store.dataDir(), "markets");
  fs.writeFileSync(path.join(dir, "901.json"), "{not json SECRETCONTENT");
  fs.writeFileSync(path.join(dir, "902.json"), JSON.stringify({ x: 1 }));
  const warn = t.mock.method(console, "warn", () => {});
  const list = store.listMarkets();
  assert.deepEqual(list.map((m) => m.marketId), [7]);
  const msgs = warn.mock.calls.map((c) => c.arguments.join(" "));
  assert.equal(msgs.length, 2);
  assert.ok(msgs.some((m) => m.includes("901.json")));
  assert.ok(msgs.some((m) => m.includes("902.json")));
  assert.ok(!msgs.some((m) => m.includes("SECRETCONTENT")));
  assert.equal(store.findMarketBySpec(H)?.marketId, 7);
});
