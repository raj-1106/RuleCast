import { Keypair, type PublicKey, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";

export const BURNER_KEY = "rulecast.burner.v1";
export const FAUCET_API = "https://pm-amm-devnet.vercel.app/api/faucet";
/** About 0.003 SOL for a first trade plus ~0.002 SOL per new token account. */
export const MIN_BURNER_LAMPORTS = 6_000_000;

export type AnchorSigner = {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
};

/** Invalid or unreadable storage yields null. */
export function loadBurner(s: Pick<Storage, "getItem">): Keypair | null {
  try {
    const v = s.getItem(BURNER_KEY);
    return v ? Keypair.fromSecretKey(bs58.decode(v)) : null;
  } catch {
    return null;
  }
}

export function createBurner(s: Pick<Storage, "setItem">): Keypair {
  const kp = Keypair.generate();
  s.setItem(BURNER_KEY, exportSecret(kp));
  return kp;
}

export function forgetBurner(s: Pick<Storage, "removeItem">): void {
  s.removeItem(BURNER_KEY);
}

export function exportSecret(kp: Keypair): string {
  return bs58.encode(kp.secretKey);
}

export function keypairSigner(kp: Keypair): AnchorSigner {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if ("version" in tx) (tx as VersionedTransaction).sign([kp]);
    else (tx as Transaction).partialSign(kp);
    return tx;
  };
  return {
    publicKey: kp.publicKey,
    signTransaction: async (tx) => sign(tx),
    signAllTransactions: async (txs) => txs.map(sign),
  };
}

export type FaucetResult =
  | { ok: true; signature: string; amount: number; sol: number; solSkipped?: string }
  | { ok: false; status: number; retryAfterSec?: number; error: string };

/** Called straight from the browser (a server proxy would share one IP and trip the per-IP caps). Never throws. */
export async function requestFaucet(wallet: string, f: typeof fetch = fetch): Promise<FaucetResult> {
  try {
    const r = await f(FAUCET_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, role: "player" }) });
    const j: any = await r.json().catch(() => ({}));
    if (r.ok && j?.ok !== false) return { ok: true, signature: j.signature, amount: j.amount, sol: j.sol, ...(j.solSkipped ? { solSkipped: j.solSkipped } : {}) };
    const ra = Number(r.headers.get("retry-after"));
    return { ok: false, status: r.status, ...(r.headers.get("retry-after") && Number.isFinite(ra) ? { retryAfterSec: ra } : {}), error: String(j?.error ?? `Faucet returned ${r.status}`) };
  } catch (e: any) {
    return { ok: false, status: 0, error: String(e?.message ?? "Network error") };
  }
}

export type FundState = "ready" | "needs-usdc" | "low-sol";

export function fundState(b: { lamports: number; usdcMicro: bigint }, needUsdcMicro: bigint): FundState {
  if (b.lamports < MIN_BURNER_LAMPORTS) return "low-sol";
  return b.usdcMicro < needUsdcMicro ? "needs-usdc" : "ready";
}
