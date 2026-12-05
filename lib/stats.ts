import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, USDC_MINT } from "./constants";
import { getClient } from "./pmamm";
import type { SwapDir } from "./quote";

export type ParsedSwap = { sig: string; wallet: string; dir: SwapDir; usdcMicro: number; blockTime: number | null };
export type MarketStats = {
  uniqueWallets: number;
  wallets: string[]; // sorted, creator excluded
  trades: number;
  volumeMicro: number;
  feesMicro: number;
  byWallet: { wallet: string; trades: number; volumeMicro: number }[]; // creator excluded, volume descending
  recent: { sig: string; wallet: string; dir: SwapDir; usdcMicro: number; blockTime: number | null }[];
  truncated: boolean;
  scanned: number;
  cachedAt: number;
};

export function aggregateStats(txs: ParsedSwap[], creator: string): Omit<MarketStats, "truncated" | "scanned" | "cachedAt"> {
  const volumeMicro = txs.reduce((a, t) => a + t.usdcMicro, 0);
  const wallets = [...new Set(txs.map((t) => t.wallet).filter((w) => w !== creator))].sort();
  const per = new Map<string, { wallet: string; trades: number; volumeMicro: number }>();
  for (const t of txs) {
    if (t.wallet === creator) continue;
    const e = per.get(t.wallet) ?? { wallet: t.wallet, trades: 0, volumeMicro: 0 };
    e.trades++;
    e.volumeMicro += t.usdcMicro;
    per.set(t.wallet, e);
  }
  return {
    uniqueWallets: wallets.length,
    wallets,
    trades: txs.length,
    volumeMicro,
    feesMicro: Math.round(volumeMicro * 0.02), // approx: 2% of the wallet's USDC leg (SWAP_FEE_BPS)
    byWallet: [...per.values()].sort((a, b) => b.volumeMicro - a.volumeMicro),
    recent: [...txs].sort((a, b) => (b.blockTime ?? -1) - (a.blockTime ?? -1)).slice(0, 10),
  };
}

type Decode = (data: Uint8Array) => { name: string; data: any } | null;

export function parseSwapTx(tx: any, decode: Decode, usdcMint: PublicKey): ParsedSwap | null {
  if (!tx || tx.meta?.err) return null;
  const msg = tx.transaction.message;
  const keys: PublicKey[] = msg.staticAccountKeys ?? msg.accountKeys;
  const ixs: any[] = msg.compiledInstructions ?? msg.instructions;
  const wallet = keys[0].toBase58(); // keys[0] is the fee payer: the signer for both real and burner wallets
  let dir: SwapDir | null = null;
  for (const ix of ixs) {
    if (!keys[ix.programIdIndex].equals(PROGRAM_ID)) continue;
    const d = decode(typeof ix.data === "string" ? bs58.decode(ix.data) : ix.data);
    if (d?.name === "swap") dir = Object.keys(d.data.direction)[0] as SwapDir;
  }
  if (!dir) return null;
  const mint = usdcMint.toBase58();
  const sum = (bs: any[] | null | undefined) =>
    (bs ?? []).filter((b) => b.owner === wallet && b.mint === mint).reduce((a: bigint, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
  const delta = sum(tx.meta?.postTokenBalances) - sum(tx.meta?.preTokenBalances);
  if (delta === 0n) return null;
  return { sig: tx.transaction.signatures[0], wallet, dir, usdcMicro: Number(delta < 0n ? -delta : delta), blockTime: tx.blockTime ?? null };
}

const sigCache = new Map<string, ParsedSwap | null>();
const pdaCache = new Map<string, { at: number; creator: string; stats: MarketStats }>();
const inflight = new Map<string, Promise<MarketStats>>();
export const capCache = (m: Map<unknown, unknown>, max = 5000) => void (m.size > max && m.clear());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function scan(marketPda: string, creator: string): Promise<MarketStats> {
  const { connection, program } = getClient();
  capCache(sigCache);
  const decode: Decode = (data) => (program.coder.instruction as any).decode(Buffer.from(data));
  const sigs = await connection.getSignaturesForAddress(new PublicKey(marketPda), { limit: 100 });
  const ok = sigs.filter((s) => s.err == null).map((s) => s.signature);
  const local = new Map<string, ParsedSwap | null>(); // sigCache may be cleared by another scan mid-flight
  for (const s of ok) if (sigCache.has(s)) local.set(s, sigCache.get(s) ?? null);
  for (let i = 0; i < ok.length; i += 5) {
    if (i) await sleep(300);
    await Promise.all(
      ok.slice(i, i + 5).filter((s) => !local.has(s)).map(async (s) => {
        const tx = await connection.getTransaction(s, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        if (tx) {
          const p = parseSwapTx(tx, decode, USDC_MINT);
          local.set(s, p);
          sigCache.set(s, p);
        }
      }),
    );
  }
  const parsed = ok.map((s) => local.get(s)).filter((p): p is ParsedSwap => !!p);
  return { ...aggregateStats(parsed, creator), truncated: sigs.length === 100, scanned: ok.length, cachedAt: Date.now() };
}

export function getMarketStats(marketPda: string, creator: string): Promise<MarketStats> {
  const hit = pdaCache.get(marketPda);
  if (hit && hit.creator === creator && Date.now() - hit.at < 60_000) return Promise.resolve(hit.stats);
  const key = `${marketPda}:${creator}`;
  let p = inflight.get(key);
  if (!p) {
    p = scan(marketPda, creator)
      .then((stats) => (pdaCache.set(marketPda, { at: Date.now(), creator, stats }), stats))
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}
