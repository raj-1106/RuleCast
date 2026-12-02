import { test } from "node:test";
import assert from "node:assert/strict";
import { mockLlm, draftSpec } from "../lib/llm";

const valid = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com", deadline: 1900000000 };

test("valid draft", async () => {
  const s = await draftSpec("some text", mockLlm(JSON.stringify(valid)));
  assert.deepEqual(s, valid);
});

test("prompt contains pasted text", async () => {
  let seen = "";
  await draftSpec("PASTED-XYZ", mockLlm((p) => ((seen = p), JSON.stringify(valid))));
  assert.ok(seen.includes("PASTED-XYZ"));
});

test("missing sourceUrl throws", async () => {
  const { sourceUrl, ...rest } = valid;
  await assert.rejects(draftSpec("t", mockLlm(JSON.stringify(rest))));
});

test("non-JSON throws", async () => {
  await assert.rejects(draftSpec("t", mockLlm("not json")));
});

// --- Gemini client (all HTTP mocked, no live calls) ---
import { geminiLlm, getLlm, GEMINI_MODEL } from "../lib/llm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MarketSpec, canonicalize, hashSpec } from "../lib/spec";
import { saveMarket, saveSpec } from "../lib/store";
import { resolveById } from "../lib/resolver";

const reply = (text: string, status = 200) =>
  new Response(JSON.stringify(status === 200 ? { steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }] } : { error: "x" }), { status });
type Call = { url: string; init: RequestInit };
function fakeFetch(...responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[calls.length - 1];
    if (!r) throw new Error("unexpected extra call");
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { f, calls };
}
const KEY = "test-key-123";

test("gemini: request shape and output extraction", async () => {
  const { f, calls } = fakeFetch(reply('{"a":1}'));
  const llm = geminiLlm({ apiKey: KEY, model: "m1", fetch: f });
  assert.equal(llm.model, "m1");
  assert.equal(await llm.complete("hello", MarketSpec), '{"a":1}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  const h = calls[0].init.headers as Record<string, string>;
  assert.equal(h["x-goog-api-key"], KEY);
  const body = JSON.parse(calls[0].init.body as string);
  assert.equal(body.model, "m1");
  assert.equal(body.input, "hello");
  assert.equal(body.store, false);
  assert.deepEqual(body.response_format.mime_type, "application/json");
  assert.ok(body.response_format.schema.properties.sourceUrl);
  assert.equal(body.response_format.schema.$schema, undefined);
  assert.ok(!(calls[0].init.body as string).includes(KEY));
});

test("gemini: one retry on 503 then success", async () => {
  const { f, calls } = fakeFetch(reply("", 503), reply("ok"));
  assert.equal(await geminiLlm({ apiKey: KEY, model: "m", fetch: f }).complete("p"), "ok");
  assert.equal(calls.length, 2);
});

test("gemini: gives up after one retry, error has no key", async () => {
  const { f, calls } = fakeFetch(reply("", 429), reply("", 429), reply("late"));
  await assert.rejects(geminiLlm({ apiKey: KEY, model: "m", fetch: f }).complete("p"), (e: Error) => /429/.test(e.message) && !e.message.includes(KEY));
  assert.equal(calls.length, 2);
});

test("gemini: no retry on 400", async () => {
  const { f, calls } = fakeFetch(reply("", 400), reply("ok"));
  await assert.rejects(geminiLlm({ apiKey: KEY, model: "m", fetch: f }).complete("p"), /400/);
  assert.equal(calls.length, 1);
});

test("gemini: timeout aborts, retried once", async () => {
  let n = 0;
  const f = ((_u: string, init: RequestInit) => {
    n++;
    return new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason)));
  }) as unknown as typeof fetch;
  await assert.rejects(geminiLlm({ apiKey: KEY, model: "m", fetch: f, timeoutMs: 20 }).complete("p"));
  assert.equal(n, 2);
});

test("gemini: response without model_output text throws", async () => {
  const empty = () => new Response(JSON.stringify({ steps: [] }), { status: 200 });
  const { f } = fakeFetch(empty(), empty());
  await assert.rejects(geminiLlm({ apiKey: KEY, model: "m", fetch: f }).complete("p"), /no text/);
});

test("getLlm: mock without key, gemini with key", () => {
  const old = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  assert.equal(getLlm().model, "mock");
  process.env.GEMINI_API_KEY = KEY;
  assert.equal(getLlm().model, process.env.GEMINI_MODEL || GEMINI_MODEL);
  if (old === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = old;
});

test("draftSpec sends MarketSpec schema to gemini", async () => {
  const { f, calls } = fakeFetch(reply(JSON.stringify(valid)));
  assert.deepEqual(await draftSpec("t", geminiLlm({ apiKey: KEY, model: "m", fetch: f })), valid);
  assert.ok(JSON.parse(calls[0].init.body as string).response_format.schema.properties.deadline);
});

test("resolver: invalid gemini output leads to HOLD", async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-llm-"));
  const spec: MarketSpec = { question: "Q?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com/s", deadline: 10 };
  const h = hashSpec(spec);
  saveSpec(h, canonicalize(spec));
  saveMarket({ marketId: 900, marketPda: "pda900", specHash: h, name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" });
  const { f, calls } = fakeFetch(reply("not json"));
  const r = await resolveById(900, {
    fetchSource: async (u) => ({ body: Buffer.from("<p>Event happened.</p>"), finalUrl: u, fetchedAt: "t" }),
    llm: geminiLlm({ apiKey: KEY, model: "m", fetch: f }),
    resolveOnChain: async () => { throw new Error("must not be called"); },
    nowSec: () => 11,
    auditFile: path.join(process.env.DATA_DIR, "a.jsonl"),
  });
  assert.deepEqual(r.decision, { action: "HOLD", reason: "invalid LLM output" });
  const sent = JSON.parse(calls[0].init.body as string);
  assert.ok(sent.response_format.schema.properties.verdict && sent.response_format.schema.properties.confidence);
  assert.ok(sent.input.includes("<<<SOURCE_START>>>"));
});

test("mock default: draft is a valid spec and resolve is schema-valid (not invalid-output HOLD)", async () => {
  const old = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await draftSpec("t", getLlm());
    process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-llm-"));
    const spec: MarketSpec = { question: "Q2?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com/s", deadline: 10 };
    const h = hashSpec(spec);
    saveSpec(h, canonicalize(spec));
    saveMarket({ marketId: 901, marketPda: "pda901", specHash: h, name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" });
    const r = await resolveById(901, {
      fetchSource: async (u) => ({ body: Buffer.from("<p>The event happened.</p>"), finalUrl: u, fetchedAt: "t" }),
      llm: getLlm(),
      resolveOnChain: async () => "SIG",
      nowSec: () => 11,
      auditFile: path.join(process.env.DATA_DIR, "a.jsonl"),
    });
    assert.deepEqual(r, { decision: { action: "RESOLVE", side: "yes" }, txSig: "SIG" });
  } finally {
    if (old !== undefined) process.env.GEMINI_API_KEY = old;
  }
});
