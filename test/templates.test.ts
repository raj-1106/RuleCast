import { test } from "node:test";
import assert from "node:assert/strict";
import { Template, templateSourceUrl, templateSpec, evaluateTemplate, isTemplateDeterministic } from "../lib/templates";
import { MarketSpec, temporalIssue } from "../lib/spec";

process.env.ALLOWED_SOURCE_HOSTS = "api.coingecko.com,api.github.com";

const DL = 1900000000;
const ISO = new Date(DL * 1000).toISOString();
const price: Template = { kind: "price", coin: "bitcoin", vs: "usd", threshold: 100000 };
const stars: Template = { kind: "stars", owner: "vercel", repo: "next.js", threshold: 150000 };
const release: Template = { kind: "release", owner: "vercel", repo: "next.js", tag: "v16.0.0" };
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
const res = (status: number, body: unknown, finalUrl = "https://api.github.com/repos/a/b") => ({ status, body: bytes(body), finalUrl });

test("schema validates and rejects", () => {
  assert.ok(Template.safeParse(price).success);
  assert.ok(!Template.safeParse({ ...price, coin: "dogecoin" }).success);
  assert.ok(!Template.safeParse({ ...price, threshold: 0 }).success);
  assert.ok(!Template.safeParse({ ...price, extra: 1 }).success);
  assert.ok(!Template.safeParse({ ...stars, threshold: 1.5 }).success);
  assert.ok(!Template.safeParse({ ...stars, repo: ".." }).success);
  assert.ok(!Template.safeParse({ ...stars, repo: "." }).success);
  assert.ok(!Template.safeParse({ ...stars, owner: "-bad" }).success);
  assert.ok(!Template.safeParse({ ...release, tag: ".hidden" }).success);
  assert.ok(!Template.safeParse({ ...release, tag: "a/b" }).success);
});

test("source urls", () => {
  assert.equal(templateSourceUrl(price), "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd");
  assert.equal(templateSourceUrl(stars), "https://api.github.com/repos/vercel/next.js");
  assert.equal(templateSourceUrl(release), "https://api.github.com/repos/vercel/next.js/releases/tags/v16.0.0");
});

test("templateSpec text is exact", () => {
  const p = templateSpec(price, DL);
  assert.equal(p.question, `BTC at or above $100,000 on CoinGecko as of the deadline (checked when resolved after ${ISO})?`);
  assert.equal(p.resolvesYesIf, "The CoinGecko simple/price value for bitcoin in usd, fetched by the resolver after the deadline, is >= 100000.");
  assert.equal(p.resolvesNoIf, "The CoinGecko simple/price value for bitcoin in usd, fetched by the resolver after the deadline, is < 100000.");
  assert.equal(p.deadline, DL);
  assert.deepEqual(p.template, price);
  const s = templateSpec(stars, DL);
  assert.equal(s.question, `vercel/next.js at 150,000+ GitHub stars as of the deadline (checked when resolved after ${ISO})?`);
  assert.equal(s.resolvesYesIf, "stargazers_count at https://api.github.com/repos/vercel/next.js, fetched after the deadline, is >= 150000.");
  assert.ok(s.resolvesNoIf.endsWith("is < 150000."));
  const r = templateSpec(release, DL);
  assert.equal(r.question, `vercel/next.js release v16.0.0 published as of the deadline (checked when resolved after ${ISO})?`);
  assert.equal(r.resolvesYesIf, `${r.sourceUrl}, fetched after the deadline, returns a non-draft release with tag_name v16.0.0.`);
  assert.equal(r.resolvesNoIf, `${r.sourceUrl}, fetched after the deadline, returns 404 Not Found.`);
  assert.equal(templateSpec({ ...price, coin: "ethereum", threshold: 1234567.5 }, DL).question.slice(0, 22), "ETH at or above $1,234");
});

test("templateSpec output passes MarketSpec and temporalIssue, long values included", () => {
  const long: Template[] = [
    price,
    { kind: "stars", owner: "o".repeat(20), repo: "r".repeat(30), threshold: 1_000_000_000 },
    { kind: "release", owner: "o".repeat(15), repo: "r".repeat(25), tag: "t".repeat(40) },
  ];
  for (const t of long) {
    const s = templateSpec(t, DL);
    assert.ok(s.question.length <= 200);
    assert.equal(temporalIssue(s), null);
    assert.deepEqual(MarketSpec.parse(s).template, t);
  }
});

test("templateSpec throws when the question would exceed 200 chars", () => {
  assert.throws(() => templateSpec({ kind: "stars", owner: "o".repeat(39), repo: "r".repeat(100), threshold: 1 }, DL), /200/);
  assert.throws(() => templateSpec({ kind: "release", owner: "o".repeat(39), repo: "r".repeat(100), tag: "t".repeat(64) }, DL), /200/);
});

test("evaluate price", () => {
  const ok = (v: number) => evaluateTemplate(price, res(200, { bitcoin: { usd: v } }));
  assert.deepEqual(ok(100000), { outcome: "YES", m: { value: 100000, threshold: 100000, op: ">=" } });
  assert.equal(ok(99999.9).outcome, "NO");
  for (const r of [res(429, { bitcoin: { usd: 1 } }), res(200, "<html>"), res(200, {}), res(200, { bitcoin: { usd: "5" } }), res(200, { bitcoin: { usd: null } })]) {
    const e = evaluateTemplate(price, r);
    assert.equal(e.outcome, "HOLD");
    assert.equal(e.m.value, null);
    assert.ok(e.m.reason);
  }
});

test("evaluate stars", () => {
  assert.equal(evaluateTemplate(stars, res(200, { stargazers_count: 150000 })).outcome, "YES");
  assert.equal(evaluateTemplate(stars, res(200, { stargazers_count: 149999 })).outcome, "NO");
  assert.equal(evaluateTemplate(stars, res(200, { stargazers_count: "x" })).outcome, "HOLD");
  assert.equal(evaluateTemplate(stars, res(403, { stargazers_count: 999999 })).outcome, "HOLD");
  assert.equal(evaluateTemplate(stars, res(200, "nope")).outcome, "HOLD");
});

test("evaluate release", () => {
  assert.equal(evaluateTemplate(release, res(200, { tag_name: "v16.0.0" })).outcome, "YES");
  assert.equal(evaluateTemplate(release, res(200, { tag_name: "v16.0.0", prerelease: true })).outcome, "YES");
  assert.equal(evaluateTemplate(release, res(200, { tag_name: "v16.0.0", draft: true })).outcome, "HOLD");
  assert.equal(evaluateTemplate(release, res(200, { tag_name: "v15" })).outcome, "HOLD");
  const nf = evaluateTemplate(release, res(404, { message: "Not Found" }));
  assert.equal(nf.outcome, "NO");
  assert.equal(nf.m.op, "exists");
  assert.equal(evaluateTemplate(release, res(404, { message: "Not Found" }, "https://evil.example/x")).outcome, "HOLD");
  assert.equal(evaluateTemplate(release, res(404, { message: "Other" })).outcome, "HOLD");
  assert.equal(evaluateTemplate(release, res(404, "<html>Not Found")).outcome, "HOLD");
  assert.equal(evaluateTemplate(release, res(500, {})).outcome, "HOLD");
});

test("isTemplateDeterministic", () => {
  assert.equal(isTemplateDeterministic({ template: price }), true);
  assert.equal(isTemplateDeterministic({}), false);
  assert.equal(isTemplateDeterministic({ template: { kind: "price" } }), false);
});
