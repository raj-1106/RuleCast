import { test } from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { assertDevnet, poolState, minOutput, createMarket } from "../lib/pmamm";

// i80f48 raw = value * 2^48 (value is an integer here)
const i80 = (v: number) => new BN(v).shln(48);
const now = 1_000_000;
const fake: any = {
  endTs: new BN(now + 3600),
  lastAccrualTs: new BN(now - 10),
  lZero: i80(1000),
  reserveYes: i80(40000),
  reserveNo: i80(50000),
};

test("assertDevnet rejects mainnet", () => {
  assert.throws(() => assertDevnet("https://api.mainnet-beta.solana.com"));
  assertDevnet("https://api.devnet.solana.com");
});

test("poolState price in (0,1)", () => {
  const s = poolState(fake, now);
  assert.ok(s.price > 0 && s.price < 1, String(s.price));
  assert.ok(s.x > 0 && s.y > 0 && s.lEff > 0);
});

test("minOutput below unslipped estimate, monotonic, rejects bad bps", () => {
  const s = poolState(fake, now);
  const a = minOutput(s, "usdcToYes", 5_000_000, 100);
  const b = minOutput(s, "usdcToYes", 5_000_000, 500);
  assert.ok(a > 0 && b < a);
  assert.ok(minOutput(s, "usdcToNo", 5_000_000, 100) > 0);
  assert.throws(() => minOutput(s, "usdcToYes", 5_000_000, 0));
  assert.throws(() => minOutput(s, "usdcToYes", 5_000_000, 5001));
});

test("createMarket rejects <330s without RPC", async () => {
  await assert.rejects(createMarket("n", 1000 + 329, 1000), /330/);
});

test("assertDevnet only trusts the hostname", () => {
  assert.throws(() => assertDevnet("https://mainnet.example/?x=devnet"));
  assert.throws(() => assertDevnet("https://api.mainnet-beta.solana.com"));
  assert.throws(() => assertDevnet("not a url devnet"));
  assertDevnet("https://api.devnet.solana.com");
});

test("assertDevnet requires exactly api.devnet.solana.com", () => {
  assert.throws(() => assertDevnet("https://devnet.example.com"));
  assert.throws(() => assertDevnet("http://localhost:8899"));
  assert.throws(() => assertDevnet("https://evil.api.devnet.solana.com"));
  assertDevnet("https://api.devnet.solana.com");
});
