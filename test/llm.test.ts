import { test } from "node:test";
import assert from "node:assert/strict";
import { mockLlm, draftSpec } from "../lib/llm";
import { temporalIssue } from "../lib/spec";

process.env.ALLOWED_SOURCE_HOSTS = "example.com";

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

test("draft prompt has injected current time and future-deadline instruction", async () => {
  let seen = "";
  const now = 1_800_000_000;
  await draftSpec("t", mockLlm((p) => ((seen = p), JSON.stringify({ ...valid, deadline: now + 86400 }))), () => now);
  assert.ok(seen.includes(`${now}`));
  assert.ok(seen.includes(new Date(now * 1000).toISOString()));
  assert.match(seen, /deadline must be a future unix timestamp/);
});

test("draft with past or too-soon deadline is rejected", async () => {
  const now = 1_800_000_000;
  for (const d of [now - 1, now, now + 359]) {
    await assert.rejects(draftSpec("t", mockLlm(JSON.stringify({ ...valid, deadline: d })), () => now), /deadline must be a future unix timestamp/, String(d));
  }
  assert.deepEqual(await draftSpec("t", mockLlm(JSON.stringify({ ...valid, deadline: now + 360 })), () => now), { ...valid, deadline: now + 360 });
});

test("draft with 'before the deadline' is rewritten to 'as of the deadline'", async () => {
  const s = await draftSpec("t", mockLlm(JSON.stringify({ ...valid, question: "Will X happen before the deadline?", resolvesNoIf: "n by deadline" })));
  assert.equal(s.question, "Will X happen as of the deadline?");
  assert.equal(s.resolvesNoIf, "n as of the deadline");
});

test("draft that becomes too long after rewriting throws a clean Error, not a ZodError", async () => {
  const question = "x".repeat(188) + " by deadline"; // 200 chars, 207 after rewrite
  await assert.rejects(
    draftSpec("t", mockLlm(JSON.stringify({ ...valid, question }))),
    (e: Error) => e.constructor === Error && e.message === "Draft question too long after rewriting; shorten it.",
  );
});

test("draft with 'at any point' is still rejected", async () => {
  await assert.rejects(
    draftSpec("t", mockLlm(JSON.stringify({ ...valid, question: "Will X happen at any point?" }))),
    /Replace "at any point" with "as of the deadline"/,
  );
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

test("draftSpec does not offer Gemini the template field and drops one it returns anyway", async () => {
  const { f, calls } = fakeFetch(reply(JSON.stringify({ ...valid, template: { kind: "none" } })));
  assert.deepEqual(await draftSpec("t", geminiLlm({ apiKey: KEY, model: "m", fetch: f })), valid);
  assert.equal(JSON.parse(calls[0].init.body as string).response_format.schema.properties.template, undefined);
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

test("resolver: explicit YES double resolves", async () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-llm-"));
  const spec: MarketSpec = { question: "Q2?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com/s", deadline: 10 };
  const h = hashSpec(spec);
  saveSpec(h, canonicalize(spec));
  saveMarket({ marketId: 901, marketPda: "pda901", specHash: h, name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" });
  const quote = "The event happened on Monday.";
  const r = await resolveById(901, {
    fetchSource: async (u) => ({ body: Buffer.from(`<p>${quote}</p>`), finalUrl: u, fetchedAt: "t" }),
    llm: mockLlm(JSON.stringify({ verdict: "YES", quote, confidence: 0.9 })),
    resolveOnChain: async () => "SIG",
    nowSec: () => 11,
    auditFile: path.join(process.env.DATA_DIR, "a.jsonl"),
  });
  assert.deepEqual(r, { decision: { action: "RESOLVE", side: "yes" }, txSig: "SIG" });
});

// Run with the offline mock and the default allowlist; restore env afterwards.
async function withMock<T>(fn: () => Promise<T>): Promise<T> {
  const old = { k: process.env.GEMINI_API_KEY, h: process.env.ALLOWED_SOURCE_HOSTS };
  delete process.env.GEMINI_API_KEY;
  delete process.env.ALLOWED_SOURCE_HOSTS;
  try {
    return await fn();
  } finally {
    if (old.k !== undefined) process.env.GEMINI_API_KEY = old.k;
    if (old.h !== undefined) process.env.ALLOWED_SOURCE_HOSTS = old.h;
  }
}

test("mock default: draft is a valid spec on an allowed host", () =>
  withMock(async () => {
    const s = await draftSpec("t", getLlm());
    assert.equal(new URL(s.sourceUrl).hostname, "github.com");
    assert.equal(temporalIssue(s), null);
  }));

test("mock default: resolve is schema-valid and yields HOLD, never a verdict", () =>
  withMock(async () => {
    process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "perps-llm-"));
    const spec: MarketSpec = { question: "Q3?", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://github.com/s", deadline: 10 };
    const h = hashSpec(spec);
    saveSpec(h, canonicalize(spec));
    saveMarket({ marketId: 902, marketPda: "pda902", specHash: h, name: "n", createSig: "s", status: "open", createdAt: "2026-01-01T00:00:00Z" });
    const r = await resolveById(902, {
      fetchSource: async (u) => ({ body: Buffer.from("<p>The event happened on Monday.</p>"), finalUrl: u, fetchedAt: "t" }),
      llm: getLlm(),
      resolveOnChain: async () => { throw new Error("must not be called"); },
      nowSec: () => 11,
      auditFile: path.join(process.env.DATA_DIR, "a.jsonl"),
    });
    assert.deepEqual(r, { decision: { action: "HOLD", reason: "LLM verdict unclear" }, txSig: null });
  }));

test("draft prompt lists allowed hosts and warns about X/Twitter", () =>
  withMock(async () => {
    let seen = "";
    await draftSpec("t", mockLlm((p) => ((seen = p), JSON.stringify({ ...valid, sourceUrl: "https://github.com/x" }))));
    assert.ok(seen.includes("hermes.pyth.network"));
    assert.ok(seen.includes("X/Twitter"));
  }));
