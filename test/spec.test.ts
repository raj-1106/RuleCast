import { test } from "node:test";
import assert from "node:assert/strict";
import { MarketSpec, canonicalize, hashSpec, buildName } from "../lib/spec";

process.env.ALLOWED_SOURCE_HOSTS = "example.com";

const base = {
  question: "Will it rain?",
  resolvesYesIf: "Rain recorded",
  resolvesNoIf: "No rain recorded",
  sourceUrl: "https://example.com/weather",
  deadline: 1900000000,
};

test("hash stable under key reorder", () => {
  const a = MarketSpec.parse(base);
  const b = MarketSpec.parse({ deadline: base.deadline, sourceUrl: base.sourceUrl, resolvesNoIf: base.resolvesNoIf, resolvesYesIf: base.resolvesYesIf, question: base.question });
  assert.equal(canonicalize(a), canonicalize(b));
  assert.equal(hashSpec(a), hashSpec(b));
  assert.match(hashSpec(a), /^[0-9a-f]{64}$/);
});

test("hash changes on one-char change", () => {
  assert.notEqual(hashSpec(MarketSpec.parse(base)), hashSpec(MarketSpec.parse({ ...base, question: "Will it rain!" })));
});

test("rejects unknown key, missing sourceUrl, missing deadline, ftp/file", () => {
  assert.throws(() => MarketSpec.parse({ ...base, extra: 1 }));
  const { sourceUrl, ...noUrl } = base;
  assert.throws(() => MarketSpec.parse(noUrl));
  const { deadline, ...noDl } = base;
  assert.throws(() => MarketSpec.parse(noDl));
  assert.throws(() => MarketSpec.parse({ ...base, sourceUrl: "ftp://example.com/x" }));
  assert.throws(() => MarketSpec.parse({ ...base, sourceUrl: "file:///etc/passwd" }));
});

const H = "a".repeat(64);
function check(q: string) {
  const n = buildName(q, H);
  assert.ok(Buffer.byteLength(n) <= 64, `bytes ${Buffer.byteLength(n)}`);
  assert.ok(n.endsWith("|" + H.slice(0, 12)));
  assert.equal(Buffer.from(n, "utf8").toString("utf8"), n);
  assert.ok(!n.includes("�"));
  return n.slice(0, -13);
}

test("buildName limits", () => {
  check("x".repeat(200));
  check("é".repeat(40));
  check("😀".repeat(30));
  assert.equal(check("Short?"), "Short?");
});

test("buildName never splits graphemes", () => {
  const fam = "👨‍👩‍👧‍👦"; // 25 bytes
  const flag = "🇺🇸"; // 8 bytes
  for (const unit of [fam, flag]) {
    for (let pad = 0; pad < 30; pad++) {
      const kept = check("a".repeat(pad) + unit + unit);
      const rest = kept.slice(pad);
      assert.ok(rest === "" || rest === unit || rest === unit + unit, JSON.stringify(rest));
    }
  }
});

test("lone surrogates are rejected in question and buildName", () => {
  const base = { question: "abc\uD83D", resolvesYesIf: "y", resolvesNoIf: "n", sourceUrl: "https://example.com", deadline: 1 };
  assert.equal(MarketSpec.safeParse(base).success, false);
  assert.equal(MarketSpec.safeParse({ ...base, question: "abc\uDE00" }).success, false);
  assert.equal(MarketSpec.safeParse({ ...base, question: "ok \u{1F600}" }).success, true);
  assert.throws(() => buildName("abc\uD83D", "0".repeat(64)));
});

import { StoredSpec } from "../lib/spec";
import { z } from "zod";

test("MarketSpec enforces the source host allowlist (env read at call time)", () => {
  const off = { ...base, sourceUrl: "https://evil.test/x" };
  assert.equal(MarketSpec.safeParse(off).success, false);
  const r = MarketSpec.safeParse(off);
  assert.ok(!r.success && r.error.issues.some((i) => i.message === "source host not allowed"));
  assert.ok(MarketSpec.safeParse(base).success);
  process.env.ALLOWED_SOURCE_HOSTS = "evil.test";
  try {
    assert.ok(MarketSpec.safeParse(off).success);
    assert.equal(MarketSpec.safeParse(base).success, false);
  } finally {
    process.env.ALLOWED_SOURCE_HOSTS = "example.com";
  }
});

test("StoredSpec accepts any http(s) host, still rejects other protocols", () => {
  assert.ok(StoredSpec.safeParse({ ...base, sourceUrl: "https://evil.test/x" }).success);
  assert.equal(StoredSpec.safeParse({ ...base, sourceUrl: "ftp://example.com/x" }).success, false);
});

test("z.toJSONSchema works with the allowlist refine", () => {
  const s = z.toJSONSchema(MarketSpec) as any;
  assert.ok(s.properties.sourceUrl && s.properties.deadline);
});

// Hash computed from the code before the template field existed.
test("legacy spec hashes identically after the template field was added", () => {
  const legacy = { question: "Will X happen?", resolvesYesIf: "Yes if é", resolvesNoIf: "No otherwise", sourceUrl: "https://example.com/a", deadline: 1900000000 };
  const parsed = MarketSpec.parse(legacy);
  assert.equal(hashSpec(parsed), "d69a51977d25bc488735de067e929200f307086460045146fb3db5781b4223dd");
  assert.ok(!canonicalize(parsed).includes("template"));
});

test("template spec round-trips and changes the hash", () => {
  const template = { kind: "stars", owner: "vercel", repo: "next.js", threshold: 5 } as const;
  const a = MarketSpec.parse({ ...base, template });
  assert.deepEqual(MarketSpec.parse(JSON.parse(canonicalize(a))), a);
  assert.deepEqual(a.template, template);
  assert.notEqual(hashSpec(a), hashSpec(MarketSpec.parse(base)));
  assert.throws(() => MarketSpec.parse({ ...base, template: { kind: "price" } }));
});

test("explicit undefined template does not change the hash", () => {
  const a = MarketSpec.parse(base);
  assert.equal(hashSpec({ ...a, template: undefined }), hashSpec(a));
});
