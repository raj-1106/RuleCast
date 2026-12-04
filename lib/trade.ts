export const FAUCET_URL = "https://pm-amm-devnet.vercel.app";

const BLOCKHASH_RE = /blockhash not found|block height exceeded|blockhash.*expired/i;

export function isBlockhashError(e: any): boolean {
  return BLOCKHASH_RE.test(`${e?.message ?? ""}\n${e?.transactionMessage ?? ""}`);
}

/** One retry (fresh blockhash is fetched by the provider on each call) for stale/unknown blockhash errors. */
export async function withBlockhashRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isBlockhashError(e)) throw e;
    return fn();
  }
}

/** null when the balance covers the spend; otherwise the user-facing message. */
export function usdcShortfall(balanceMicro: bigint, needMicro: bigint): string | null {
  if (balanceMicro >= needMicro) return null;
  const f = (v: bigint) => (Number(v) / 1e6).toFixed(2);
  return `You need devnet mock USDC from the pm-AMM faucet (mint 3WQ8...MEWZ), not Circle USDC: ${FAUCET_URL} (have ${f(balanceMicro)}, need ${f(needMicro)}).`;
}

export type ClaimState = "disconnected" | "loading" | "claimable" | "none" | "unknown";

/** winningMicro: undefined = not read yet, null/0n = no winning shares (missing ATA counts as none). */
export function claimState(o: { connected: boolean; winningMicro: bigint | null | undefined; failed: boolean }): ClaimState {
  if (!o.connected) return "disconnected";
  if (o.failed) return "unknown";
  if (o.winningMicro === undefined) return "loading";
  return o.winningMicro ? "claimable" : "none";
}

/** The server's stored verdict wins; chain.winningSide (1 = YES, 2 = NO, unverified encoding) is the fallback. */
export function winningSide(verdict: "YES" | "NO" | null | undefined, chainWinningSide: number | null | undefined): "YES" | "NO" | null {
  if (verdict) return verdict;
  return chainWinningSide === 1 ? "YES" : chainWinningSide === 2 ? "NO" : null;
}

/** True only when the error message itself says the user declined; program logs are ignored. */
export function isUserRejection(e: any): boolean {
  try {
    return /user rejected|rejected the request|request rejected|user denied|declined|cancell?ed by user/i.test(String(e?.message ?? e ?? ""));
  } catch {
    return false;
  }
}
