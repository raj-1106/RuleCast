import { test } from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { SWAP_FEE_BPS as SDK_FEE } from "@pm-amm/sdk";
import { SWAP_FEE_BPS, poolState, minOutput, quote, type SwapDir } from "../lib/quote";

const i80 = (v: number) => new BN(v).shln(48);
const now = 1_000_000;
const fake: any = {
  endTs: new BN(now + 3600),
  lastAccrualTs: new BN(now - 10),
  lZero: i80(1000),
  reserveYes: i80(40000),
  reserveNo: i80(50000),
};
const s = poolState(fake, now);
const dirs: SwapDir[] = ["usdcToYes", "usdcToNo", "yesToUsdc", "noToUsdc"];

test("SWAP_FEE_BPS matches SDK", () => assert.equal(SWAP_FEE_BPS, SDK_FEE));

test("quote minOut equals minOutput for all dirs", () => {
  for (const d of dirs) assert.equal(quote(s, d, 5_000_000, 100).minOut, minOutput(s, d, 5_000_000, 100));
});

test("fee is 2% of the USDC leg", () => {
  const b = quote(s, "usdcToYes", 5_000_000, 100);
  assert.equal(b.feeMicro, 100_000);
  assert.ok(b.expectedOut > 0 && b.minOut <= b.expectedOut);
  assert.ok(Math.abs(b.avgPrice - 5_000_000 / b.expectedOut) < 1e-12);
  const sl = quote(s, "noToUsdc", 5_000_000, 100);
  assert.ok(Math.abs(sl.feeMicro / (sl.feeMicro + sl.expectedOut) - 0.02) < 1e-4);
  assert.ok(Math.abs(sl.avgPrice - sl.expectedOut / 5_000_000) < 1e-12);
});

test("tiny or invalid amounts throw, minOut never 0", () => {
  const even = { x: 0.3989 * 1e8, y: 0.3989 * 1e8, lEff: 1e8, price: 0.5 }; // valid invariant at p=0.5
  for (const d of ["yesToUsdc", "noToUsdc"] as const) assert.throws(() => quote(even, d, 1, 100), /amount too small/);
  assert.throws(() => quote(s, "usdcToYes", 0, 100), /amount too small/);
  assert.throws(() => quote(s, "usdcToYes", 1.5, 100), /amount too small/);
  for (const d of dirs) assert.ok(quote(s, d, 1_000_000, 5000).minOut >= 1);
});
