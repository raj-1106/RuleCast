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
