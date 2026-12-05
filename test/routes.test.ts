import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { POST as marketsPost } from "../app/api/markets/route";
import { POST as resolvePost } from "../app/api/resolve/[id]/route";
import { POST as draftPost } from "../app/api/draft/route";
import { canonicalize, hashSpec } from "../lib/spec";
import { getMarket, saveMarket, saveSpec } from "../lib/store";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-routes-"));
delete process.env.GEMINI_API_KEY; // never reach a real LLM
process.env.ADMIN_TOKEN = "route-token";


const AUTH = { authorization: "Bearer route-token" };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

test("markets POST without auth is 401 when public creation is disabled", async () => {
  process.env.PUBLIC_CREATION = "0";
  try {
    assert.equal((await marketsPost(post({ spec: {} }))).status, 401);
  } finally {
    delete process.env.PUBLIC_CREATION;
  }
});

test("markets POST with auth and invalid spec is 400 before any chain call", async () => {
  const r = await marketsPost(post({ spec: { question: "" } }, AUTH));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, "invalid spec");
});

test("resolve POST without auth is 401", async () => {
  assert.equal((await resolvePost(post({}), ctx("1"))).status, 401);
});

test("resolve POST on a held market without admin token is 401 and does not consume an attempt", async () => {
  const spec = { question: "Held?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://github.com/x/y", deadline: 5 };
  const h = hashSpec(spec);
  saveSpec(h, canonicalize(spec));
  saveMarket({ marketId: 700, marketPda: "pda700", specHash: h, name: "n", createSig: "s", status: "held", createdAt: "2026-01-01T00:00:00Z" });
  assert.equal((await resolvePost(post({}), ctx("700"))).status, 401);
  assert.equal((await resolvePost(post({}, { authorization: "Bearer wrong" }), ctx("700"))).status, 401);
  assert.equal(getMarket(700)?.resolveAttempts, undefined);
});

test("resolve POST on a market past the attempt cap is 409", async () => {
  const spec = { question: "Capped?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://github.com/x/y", deadline: 5 };
  const h = hashSpec(spec);
  saveSpec(h, canonicalize(spec));
  saveMarket({ marketId: 701, marketPda: "pda701", specHash: h, name: "n", createSig: "s", status: "held", resolveAttempts: 3, createdAt: "2026-01-01T00:00:00Z" });
  const r = await resolvePost(post({}, AUTH), ctx("701"));
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /attempt/);
});

test("resolve POST with auth and bad id is 400", async () => {
  assert.equal((await resolvePost(post({}, AUTH), ctx("abc"))).status, 400);
});

test("resolve POST with ADMIN_TOKEN unset is 503", async () => {
  delete process.env.ADMIN_TOKEN;
  try {
    assert.equal((await resolvePost(post({}, AUTH), ctx("1"))).status, 503);
  } finally {
    process.env.ADMIN_TOKEN = "route-token";
  }
});

test("draft: 5 empty bodies are 400, the 6th is 429", async () => {
  delete process.env.RATE_LIMIT_IP_HEADER;
  const h = { "x-forwarded-for": "9.9.9.9" };
  for (let i = 0; i < 5; i++) assert.equal((await draftPost(post({}, h))).status, 400);
  const r = await draftPost(post({}, h));
  assert.equal(r.status, 429);
  assert.deepEqual(await r.json(), { error: "rate limited" });
});

test("draft: rotating a spoofed leading x-forwarded-for entry does not evade the limit", async () => {
  delete process.env.RATE_LIMIT_IP_HEADER;
  for (let i = 0; i < 5; i++) assert.equal((await draftPost(post({}, { "x-forwarded-for": `10.0.0.${i}, 203.0.113.50` }))).status, 400);
  assert.equal((await draftPost(post({}, { "x-forwarded-for": "10.0.0.99, 203.0.113.50" }))).status, 429);
});

const SPEC = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://github.com/x/y" };

test("markets POST: past deadline is a 400 deadline field error before any chain call", async () => {
  const now = Math.floor(Date.now() / 1000);
  for (const deadline of [now - 3600, now + 100]) {
    const r = await marketsPost(post({ spec: { ...SPEC, deadline } }, AUTH));
    assert.equal(r.status, 400);
    const j = await r.json();
    assert.equal(j.error, "invalid spec");
    assert.deepEqual(j.issues.map((i: any) => i.path), [["deadline"]]);
    assert.match(j.issues[0].message, /future/);
  }
});

test("markets GET: invalid id 400, unknown 404, missing spec 500", async () => {
  const { GET } = await import("../app/api/markets/[id]/route");
  const get = (id: string) => GET(new Request("http://x/"), ctx(id));
  assert.equal((await get("abc")).status, 400);
  assert.equal((await get("987654")).status, 404);
  saveMarket({ marketId: 701, marketPda: "pda701", specHash: "ab".repeat(32), name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" });
  const r = await get("701");
  assert.equal(r.status, 500);
  assert.equal((await r.json()).error, "spec missing");
});

test("snapshots GET: bad hash 400, missing 404, hit 200 with hardened headers", async () => {
  const { GET } = await import("../app/api/snapshots/[hash]/route");
  const { saveSnapshot } = await import("../lib/store");
  const get = (h: string) => GET(new Request("http://x/"), { params: Promise.resolve({ hash: h }) });
  assert.equal((await get("../etc/passwd")).status, 400);
  assert.equal((await get("ab".repeat(31))).status, 400);
  assert.equal((await get("AB".repeat(32))).status, 400);
  assert.equal((await get("ab".repeat(32))).status, 404);
  const hash = saveSnapshot(Buffer.from("<script>alert(1)</script>"));
  const r = await get(hash);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "<script>alert(1)</script>");
  assert.deepEqual(
    ["content-type", "x-content-type-options", "content-disposition", "content-security-policy", "cache-control"].map((h) => r.headers.get(h)),
    ["application/octet-stream", "nosniff", "attachment", "sandbox", "public, max-age=31536000, immutable"],
  );
});

test("price GET: invalid or missing coin is 400 without any fetch", async () => {
  const { GET } = await import("../app/api/price/route");
  for (const q of ["", "?coin=dogecoin", "?coin=__proto__"]) {
    const r = await GET(new Request(`http://x/api/price${q}`));
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: "invalid coin" });
  }
});
