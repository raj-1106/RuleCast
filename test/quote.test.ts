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

// Real devnet spike: selling 1 YES at price ~0.5303 paid 0.473331 mUSDC (2% fee on the USDC leg).
// Pool depth is not recorded; lEff 4.2e6 reproduces that price and payout.
test("sell quote is a USDC amount (regression: spike 1 YES at ~0.53 -> ~0.4733 USDC)", () => {
  const L = 4.2e6, z = 0.0760; // price = Phi(z) ~ 0.5303
  const base = (u: number) => u * 0.5 * (1 + erf(u / Math.SQRT2)) + Math.exp(-u * u / 2) / Math.sqrt(2 * Math.PI);
  const pool = { x: L * (base(z) - z), y: L * base(z), lEff: L, price: 0.5303 };
  const r = quote(pool, "yesToUsdc", 1_000_000, 100);
  assert.ok(Math.abs(r.expectedOut - 473_331) < 2_000, `expectedOut ${r.expectedOut}`);
  assert.ok(r.minOut > 0 && r.minOut <= r.expectedOut && r.minOut >= r.expectedOut * 0.98);
  assert.ok(Math.abs(r.feeMicro / (r.feeMicro + r.expectedOut) - 0.02) < 1e-4);
  assert.ok(Math.abs(r.avgPrice - r.expectedOut / 1_000_000) < 1e-12);
});

test("sell: NO side is symmetric and USDC-sized", () => {
  const sym = { x: 3e6, y: 3e6, lEff: 7.5e6, price: 0.5 };
  const a = quote(sym, "yesToUsdc", 1_000_000, 100).expectedOut;
  const b = quote(sym, "noToUsdc", 1_000_000, 100).expectedOut;
  assert.ok(Math.abs(a - b) <= 1 && a < 1_000_000 && a > 400_000);
});

function erf(v: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(v));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-v * v);
  return v >= 0 ? y : -y;
}
