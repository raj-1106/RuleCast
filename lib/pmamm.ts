import "dotenv/config";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, SWAP_FEE_BPS, type MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves, estimateSwapOutput } from "@pm-amm/sdk/math";

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mock USDC

export type SwapDir = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc";
export type PoolState = { x: number; y: number; lEff: number; price: number };

export function assertDevnet(rpc: string): void {
  let host = "";
  try { host = new URL(rpc).hostname; } catch {}
  if (!host.includes("devnet")) throw new Error("refusing: RPC_URL must be devnet");
}

let client: PmAmmClient | undefined;
export function getClient(): PmAmmClient {
  if (client) return client;
  const rpc = process.env.RPC_URL || "https://api.devnet.solana.com";
  assertDevnet(rpc);
  const key = process.env.DEVNET_SECRET_KEY;
  if (!key) throw new Error("DEVNET_SECRET_KEY not set");
  const provider = new AnchorProvider(new Connection(rpc, "confirmed"), new Wallet(Keypair.fromSecretKey(bs58.decode(key))), {
    commitment: "confirmed",
  });
  return (client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT));
}

export function poolState(m: MarketAccount, nowSec: number): PoolState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - nowSec, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

export function minOutput(s: PoolState, dir: SwapDir, amountInMicro: number, slippageBps: number): number {
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 5000) throw new Error("slippageBps must be 1..5000");
  const keep = 1 - slippageBps / 1e4;
  const fee = 1 - SWAP_FEE_BPS / 1e4;
  if (dir === "usdcToYes" || dir === "usdcToNo") {
    const side = dir === "usdcToYes" ? "yes" : "no";
    return Math.floor(estimateSwapOutput(s.x, s.y, s.lEff, amountInMicro * fee, side).output * keep);
  }
  // TODO: sell-side fee/side param unverified on devnet
  const side = dir === "yesToUsdc" ? "yes" : "no";
  return Math.floor(estimateSwapOutput(s.x, s.y, s.lEff, amountInMicro, side).output * fee * keep);
}

export async function createMarket(
  name: string,
  deadline: number,
  nowSec: number,
): Promise<{ marketId: number; marketPda: string; signature: string }> {
  const durationSecs = deadline - nowSec;
  if (durationSecs < 330) throw new Error(`deadline must be at least 330s ahead (got ${durationSecs}s)`);
  return getClient().send.createMarket({ name, durationSecs, initialPriceBps: 5000, depositUsdc: 50 });
}

async function fetchMarket(marketPda: string): Promise<MarketAccount> {
  const m = await getClient().fetchMarket(new PublicKey(marketPda));
  if (!m) throw new Error(`market not found: ${marketPda}`);
  return m;
}

export async function getPrice(marketPda: string): Promise<number> {
  return poolState(await fetchMarket(marketPda), Math.floor(Date.now() / 1000)).price;
}

export async function swap(marketPda: string, dir: SwapDir, amountInMicro: number, slippageBps: number): Promise<string> {
  const m = await fetchMarket(marketPda);
  const min = minOutput(poolState(m, Math.floor(Date.now() / 1000)), dir, amountInMicro, slippageBps);
  return getClient().send.swap(new PublicKey(marketPda), dir, amountInMicro, min);
}

export async function resolve(marketPda: string, side: "yes" | "no"): Promise<string> {
  return getClient().send.resolveMarket(new PublicKey(marketPda), side);
}

export async function claim(marketPda: string): Promise<string> {
  return getClient().send.claimWinnings(new PublicKey(marketPda));
}
