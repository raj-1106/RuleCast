import { test } from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { i80f48ToNumber, toRaw } from "@pm-amm/sdk/math";
import { poolView } from "../lib/pool";
import { MAX_DEPOSIT_USDC, MIN_DEPOSIT_USDC, depositArg, depositError, lpSharePct, previewDeposit } from "../lib/liquidity";

const i80 = (v: number) => new BN(v).shln(48);
const now = 1_000_000;
const m: any = {
  startTs: new BN(now - 3600),
  endTs: new BN(now + 3600),
  lastAccrualTs: new BN(now),
  lZero: i80(1000),
  reserveYes: i80(40000),
  reserveNo: i80(50000),
  totalLpShares: i80(2000),
};

test("poolView: decay is sqrt(remaining/total) and price in (0,1)", () => {
  const v = poolView(m, now, 10_000_000);
  assert.ok(Math.abs(v.lEffPct - 70.71) < 0.05, String(v.lEffPct));
  assert.ok(Math.abs(v.lEff - 1000 * Math.sqrt(3600)) < 1e-6);
  assert.equal(v.lZero, 1000);
  assert.ok(v.price > 0 && v.price < 1);
  assert.equal(v.totalShares, 2000);
  assert.ok(v.impactPct > 0 && v.impactPct < 100, String(v.impactPct));
});

test("poolView: after the deadline L_eff is floored, decay near 0 and nothing throws", () => {
  const v = poolView(m, now + 100_000, 10_000_000);
  assert.ok(v.lEffPct < 3 && v.lEff > 0);
});

test("Q64.64 conversion: raw = value * 2^48 round-trips through the SDK converter", () => {
  assert.equal(i80f48ToNumber(i80(1234)), 1234);
  assert.equal(i80f48ToNumber(new BN(1).shln(47)), 0.5);
});

test("lpSharePct is an exact ratio, independent of the fixed-point scale", () => {
  assert.equal(lpSharePct(i80(500), i80(2000)), 25);
  assert.equal(lpSharePct(new BN(500), new BN(2000)), 25);
  assert.equal(lpSharePct(new BN(0), new BN(2000)), 0);
  assert.equal(lpSharePct(new BN(1), new BN(0)), 0);
});

test("depositArg: exact micro-USDC through SDK toRaw (floor of a float) for every cent-ish value", () => {
  for (let micro = 1; micro <= 200_000; micro++) assert.equal(toRaw(depositArg(micro), 6), micro, String(micro));
  assert.equal(toRaw(depositArg(290_000), 6), 290_000); // 0.29 * 1e6 floors to 289999 without the correction
  assert.equal(toRaw(depositArg(1_000_000_000), 6), 1_000_000_000);
});

test("depositError validation", () => {
  const ok = { amount: "5", balanceMicro: 10_000_000n, nowSec: 10, endTs: 100, status: "open", resolved: false };
  assert.equal(depositError(ok), null);
  assert.match(depositError({ ...ok, amount: "" })!, /amount/i);
  assert.match(depositError({ ...ok, amount: "0" })!, /amount/i);
  assert.match(depositError({ ...ok, amount: "abc" })!, /amount/i);
  assert.match(depositError({ ...ok, amount: "1.1234567" })!, /amount/i);
  assert.match(depositError({ ...ok, amount: String(MIN_DEPOSIT_USDC / 2) })!, /at least/i);
  assert.match(depositError({ ...ok, amount: String(MAX_DEPOSIT_USDC + 1), balanceMicro: 10n ** 12n })!, /at most/i);
  assert.match(depositError({ ...ok, amount: "20" })!, /balance/i);
  assert.match(depositError({ ...ok, balanceMicro: null })!, /balance/i);
  assert.match(depositError({ ...ok, nowSec: 100 })!, /deadline/i);
  assert.match(depositError({ ...ok, status: "held" })!, /closed|paused/i);
  assert.match(depositError({ ...ok, resolved: true })!, /resolved/i);
});

test("previewDeposit: more USDC gives a bigger pool share, bounded 0..100", () => {
  const a = previewDeposit(m, now, 10_000_000);
  const b = previewDeposit(m, now, 100_000_000);
  assert.ok(a.poolSharePct > 0 && b.poolSharePct > a.poolSharePct && b.poolSharePct < 100);
});
