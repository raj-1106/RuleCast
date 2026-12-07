import type { BN } from "@anchor-lang/core";
import type { MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { i80f48ToNumber, simulateLpDeposit } from "@pm-amm/sdk/math";
import { poolState } from "./quote";

export const MIN_DEPOSIT_USDC = 1; // app-side floor; the program's own minimum is not documented
export const MAX_DEPOSIT_USDC = 1000;

/** Share of the pool as a percent; an exact BigInt ratio, so the fixed-point scale cancels. */
export function lpSharePct(shares: BN, total: BN): number {
  const t = BigInt(total.toString());
  return t > 0n ? Number((BigInt(shares.toString()) * 10_000n) / t) / 100 : 0;
}

/** send.depositLiquidity floors human * 1e6, so 0.29 would become 289999; the half-micro offset makes it exact. */
export const depositArg = (micro: number) => (micro + 0.5) / 1e6;

export function depositError(o: { amount: string; balanceMicro: bigint | null; nowSec: number; endTs: number; status: string; resolved: boolean }): string | null {
  if (o.resolved) return "This market is resolved; liquidity can no longer be added.";
  if (o.status === "held") return "Deposits are paused while the resolver reviews evidence.";
  if (o.nowSec >= o.endTs) return "The deadline has passed; deposits are closed.";
  if (!/^\d*\.?\d{0,6}$/.test(o.amount) || !(parseFloat(o.amount) > 0)) return "Enter an amount in USDC (up to 6 decimals).";
  const micro = Math.round(parseFloat(o.amount) * 1e6);
  if (micro < MIN_DEPOSIT_USDC * 1e6) return `Deposit at least ${MIN_DEPOSIT_USDC} USDC.`;
  if (micro > MAX_DEPOSIT_USDC * 1e6) return `Deposit at most ${MAX_DEPOSIT_USDC} USDC at a time.`;
  if (o.balanceMicro === null) return "Couldn't read your USDC balance.";
  if (BigInt(micro) > o.balanceMicro) return "Amount is more than your mock USDC balance.";
  return null;
}

export function previewDeposit(m: MarketAccount, nowSec: number, micro: number): { poolSharePct: number } {
  const s = poolState(m, nowSec);
  const r = simulateLpDeposit(micro, s.price, s.lEff, i80f48ToNumber(m.totalLpShares), Math.max(m.endTs.toNumber() - nowSec, 0), i80f48ToNumber(m.lZero));
  return { poolSharePct: r.poolSharePct };
}

/** Wrapper over send.depositLiquidity; `client` comes from the active burner/wallet signer. */
export const depositLiquidity = (client: PmAmmClient, marketPda: string, micro: number): Promise<string> =>
  client.send.depositLiquidity(new PublicKey(marketPda), depositArg(micro));
