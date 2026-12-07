import type { MarketAccount } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber } from "@pm-amm/sdk/math";
import { SWAP_FEE_BPS, poolState } from "./quote";

export type PoolView = {
  x: number; // YES reserve, micro-units, accrual-adjusted like poolState
  y: number; // NO reserve
  price: number;
  lZero: number;
  lEff: number;
  lEffPct: number; // L_eff now as % of L_eff at market start
  totalShares: number; // SDK i80f48 scale; use ratios, not the raw number
  impactPct: number; // price move from buying YES with the sample amount
};

export function poolView(m: MarketAccount, nowSec: number, sampleMicro: number): PoolView {
  const s = poolState(m, nowSec);
  const lZero = i80f48ToNumber(m.lZero);
  const lStart = lZero * Math.sqrt(Math.max(m.endTs.toNumber() - m.startTs.toNumber(), 1));
  const est = estimateSwapOutput(s.x, s.y, s.lEff, sampleMicro * (1 - SWAP_FEE_BPS / 1e4), "yes");
  return { x: s.x, y: s.y, price: s.price, lZero, lEff: s.lEff, lEffPct: (s.lEff / lStart) * 100, totalShares: i80f48ToNumber(m.totalLpShares), impactPct: Math.abs(est.priceImpact) * 100 };
}
