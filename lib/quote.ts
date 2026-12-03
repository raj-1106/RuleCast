import type { MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves, estimateSwapOutput, capitalPhi, phi } from "@pm-amm/sdk/math";

export const SWAP_FEE_BPS = 200;

export type SwapDir = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";
export type PoolState = { x: number; y: number; lEff: number; price: number };

export function poolState(m: MarketAccount, nowSec: number): PoolState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - nowSec, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

// Sell-side curve (USDC out for `shares` in), from https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts.
// estimateSwapOutput is buy-only (USDC in, shares out). The program clamps the sell-side z to +-5.9.
const Z_CLAMP = 5.9;
const base = (u: number) => u * capitalPhi(u) + phi(u);
const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
function sellGross(s: PoolState, dir: "yesToUsdc" | "noToUsdc", shares: number): number {
  const { x, y, lEff: L } = s;
  let g: number;
  if (dir === "yesToUsdc") g = y - L * base(clampZ((y - x - shares) / L));
  else {
    const z = clampZ((y - x + shares) / L);
    g = x - L * (base(z) - z);
  }
  return Math.max(Math.floor(g), 0);
}
const sellNet = (gross: number) => gross - Math.floor((gross * SWAP_FEE_BPS) / 1e4);

export function minOutput(s: PoolState, dir: SwapDir, amountInMicro: number, slippageBps: number): number {
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 5000) throw new Error("slippageBps must be 1..5000");
  const keep = 1 - slippageBps / 1e4;
  const fee = 1 - SWAP_FEE_BPS / 1e4;
  if (dir === "usdcToYes" || dir === "usdcToNo") {
    const side = dir === "usdcToYes" ? "yes" : "no";
    return Math.floor(estimateSwapOutput(s.x, s.y, s.lEff, amountInMicro * fee, side).output * keep);
  }
  return Math.floor(sellNet(sellGross(s, dir, amountInMicro)) * keep);
}

export function quote(
  s: PoolState,
  dir: SwapDir,
  amountInMicro: number,
  slippageBps: number,
): { expectedOut: number; feeMicro: number; minOut: number; avgPrice: number } {
  if (!Number.isInteger(amountInMicro) || amountInMicro < 1) throw new Error("amount too small");
  const fee = 1 - SWAP_FEE_BPS / 1e4;
  const buy = dir === "usdcToYes" || dir === "usdcToNo";
  const side = dir === "usdcToYes" || dir === "yesToUsdc" ? "yes" : "no";
  let expectedOut: number, feeMicro: number;
  if (buy) {
    feeMicro = Math.round((amountInMicro * SWAP_FEE_BPS) / 1e4);
    expectedOut = Math.floor(estimateSwapOutput(s.x, s.y, s.lEff, amountInMicro * fee, side).output);
  } else {
    const gross = sellGross(s, dir as "yesToUsdc" | "noToUsdc", amountInMicro);
    expectedOut = sellNet(gross);
    feeMicro = gross - expectedOut;
  }
  const minOut = minOutput(s, dir, amountInMicro, slippageBps);
  if (minOut < 1 || expectedOut < 1) throw new Error("amount too small");
  return { expectedOut, feeMicro, minOut, avgPrice: buy ? amountInMicro / expectedOut : expectedOut / amountInMicro };
}
