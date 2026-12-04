import "dotenv/config";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { TokenAccountNotFoundError, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, type MarketAccount } from "@pm-amm/sdk";
import { PROGRAM_ID, USDC_MINT, DEVNET_RPC } from "./constants";
import { poolState, minOutput, type SwapDir, type PoolState } from "./quote";

export { poolState, minOutput, type SwapDir, type PoolState };

export function assertDevnet(rpc: string): void {
  let host = "";
  try { host = new URL(rpc).hostname; } catch {}
  if (host !== "api.devnet.solana.com") throw new Error("refusing: RPC_URL must be devnet");
}

let client: PmAmmClient | undefined;
export function getClient(): PmAmmClient {
  if (client) return client;
  const rpc = process.env.RPC_URL || DEVNET_RPC;
  assertDevnet(rpc);
  const key = process.env.DEVNET_SECRET_KEY;
  if (!key) throw new Error("DEVNET_SECRET_KEY not set");
  const provider = new AnchorProvider(new Connection(rpc, "confirmed"), new Wallet(Keypair.fromSecretKey(bs58.decode(key))), {
    commitment: "confirmed",
  });
  return (client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT));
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

// Server wallet SOL plus its USDC_MINT ATA balance (0 if the ATA does not exist).
export async function serverFunds(): Promise<{ lamports: number; usdcMicro: bigint }> {
  const c = getClient();
  const owner = c.walletPubkey();
  const lamports = await c.connection.getBalance(owner);
  const usdcMicro = await getAccount(c.connection, getAssociatedTokenAddressSync(USDC_MINT, owner))
    .then((a) => a.amount)
    .catch((e) => {
      if (e instanceof TokenAccountNotFoundError) return 0n;
      throw e;
    });
  return { lamports, usdcMicro };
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

export async function fetchMarketState(
  marketPda: string,
): Promise<{ price: number; endTs: number; resolved: boolean; winningSide: number; authority: string }> {
  const m = await fetchMarket(marketPda);
  return {
    price: poolState(m, Math.floor(Date.now() / 1000)).price,
    endTs: m.endTs.toNumber(),
    resolved: m.resolved,
    winningSide: m.winningSide,
    authority: m.authority.toBase58(),
  };
}
