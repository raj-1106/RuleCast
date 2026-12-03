import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp, rateLimit } from "../lib/ratelimit";

test("6th request in a window is limited", () => {
  for (let i = 0; i < 5; i++) assert.equal(rateLimit("a", 1000), true);
  assert.equal(rateLimit("a", 1000), false);
});

test("window resets after 60s", () => {
  for (let i = 0; i < 5; i++) rateLimit("b", 0);
  assert.equal(rateLimit("b", 59_999), false);
  assert.equal(rateLimit("b", 60_000), true);
});

test("keys are independent", () => {
  for (let i = 0; i < 5; i++) rateLimit("c", 0);
  assert.equal(rateLimit("c", 0), false);
  assert.equal(rateLimit("d", 0), true);
});

const req = (headers: Record<string, string> = {}) => new Request("http://x/", { headers });
function withHeaderEnv<T>(v: string | undefined, fn: () => T): T {
  const old = process.env.RATE_LIMIT_IP_HEADER;
  if (v === undefined) delete process.env.RATE_LIMIT_IP_HEADER; else process.env.RATE_LIMIT_IP_HEADER = v;
  try {
    return fn();
  } finally {
    if (old === undefined) delete process.env.RATE_LIMIT_IP_HEADER; else process.env.RATE_LIMIT_IP_HEADER = old;
  }
}

test("clientIp unset: rightmost x-forwarded-for entry, else unknown", () =>
  withHeaderEnv(undefined, () => {
    assert.equal(clientIp(req({ "x-forwarded-for": " 1.2.3.4 , 5.6.7.8" })), "5.6.7.8");
    assert.equal(clientIp(req()), "unknown");
  }));

test("clientIp unset: spoofed leading x-forwarded-for entry does not change the bucket", () =>
  withHeaderEnv(undefined, () => {
    const a = clientIp(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }));
    const b = clientIp(req({ "x-forwarded-for": "7.7.7.7, 8.8.8.8, 203.0.113.7" }));
    assert.equal(a, "203.0.113.7");
    assert.equal(b, a);
  }));

test("clientIp: configured header is used, x-forwarded-for ignored", () =>
  withHeaderEnv("CF-Connecting-IP", () => {
    assert.equal(clientIp(req({ "cf-connecting-ip": " 198.51.100.4 ", "x-forwarded-for": "1.1.1.1, 2.2.2.2" })), "198.51.100.4");
    assert.equal(clientIp(req({ "cf-connecting-ip": "2001:db8::1, 9.9.9.9" })), "2001:db8::1");
    assert.equal(clientIp(req({ "x-forwarded-for": "1.1.1.1" })), "unknown");
  }));

test("clientIp: malformed configured header value falls back to unknown", () =>
  withHeaderEnv("x-real-ip", () => {
    for (const v of ["not-an-ip", "999.1.1.1", "1.2.3.4:80x", "<script>"]) assert.equal(clientIp(req({ "x-real-ip": v, "x-forwarded-for": "1.1.1.1" })), "unknown", v);
  }));
