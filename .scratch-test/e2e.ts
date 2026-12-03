import "dotenv/config";
import fs from "node:fs";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
(async () => {
process.env.DATA_DIR = "/mnt/r/Blockchain/RuleCast/.scratch-test/data-e2e";
process.env.GEMINI_API_KEY = "";
const { PROGRAM_ID, USDC_MINT, DEVNET_RPC } = await import("../lib/constants");
const pm = await import("../lib/pmamm");
const { MarketSpec, canonicalize, hashSpec } = await import("../lib/spec");
const { buildName } = await import("../lib/canonical");
const store = await import("../lib/store");
const { resolveById } = await import("../lib/resolver");
const { mockLlm } = await import("../lib/llm");
const { poolState, minOutput } = await import("../lib/quote");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (k: string, v: unknown) => console.log(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
const conn = new Connection(DEVNET_RPC, "confirmed");
const server = pm.getClient().provider.wallet.publicKey;
const serverClient = pm.getClient();
const kp = Keypair.generate();
const mk = (k: Keypair) => PmAmmClient.fromProvider(new AnchorProvider(conn, new Wallet(k), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
const tc = mk(kp);
const sigs: Record<string, string> = {};
const usdc = async (o: PublicKey) => { try { return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, o))).value.amount); } catch { return 0; } };
const tok = async (mint: PublicKey, o: PublicKey) => { try { return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, o))).value.amount); } catch { return 0; } };

log("throwaway pubkey", kp.publicKey.toBase58());
log("server SOL", (await conn.getBalance(server)) / 1e9);
log("server USDC raw", await usdc(server));

// fund: 0.05 SOL + 30 USDC
{
  const srcAta = getAssociatedTokenAddressSync(USDC_MINT, server);
  const dstAta = getAssociatedTokenAddressSync(USDC_MINT, kp.publicKey);
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: server, toPubkey: kp.publicKey, lamports: 50_000_000 }),
    createAssociatedTokenAccountIdempotentInstruction(server, dstAta, kp.publicKey, USDC_MINT),
    createTransferInstruction(srcAta, dstAta, server, 30_000_000),
  );
  sigs.fund = await serverClient.provider.sendAndConfirm!(tx);
  log("fund tx", sigs.fund);
}

// create market via lib
const now = Math.floor(Date.now() / 1000);
const spec = MarketSpec.parse({
  question: `scratch e2e ${now}`, resolvesYesIf: "Source says shipped", resolvesNoIf: "Source says not shipped",
  sourceUrl: "https://github.com/example/e2e", deadline: now + 345,
});
const specHash = hashSpec(spec);
store.saveSpec(specHash, canonicalize(spec));
const name = buildName(spec.question, specHash);
const c = await pm.createMarket(name, spec.deadline, now);
sigs.create = c.signature;
store.saveMarket({ marketId: c.marketId, marketPda: c.marketPda, specHash, name, createSig: c.signature, status: "open", createdAt: new Date().toISOString() });
log("created", c);
const pda = new PublicKey(c.marketPda);
const state = async () => poolState((await tc.fetchMarket(pda))!, Math.floor(Date.now() / 1000));
const yesMint = tc.yesMint(pda), noMint = tc.noMint(pda);

const buy = async (dir: "usdcToYes" | "usdcToNo", amt: number) => {
  const s = await state();
  return tc.send.swap(pda, dir, amt, minOutput(s, dir, amt, 300));
};
sigs.buyYes = await buy("usdcToYes", 5_000_000);
log("buyYes", sigs.buyYes);
sigs.buyNo = await buy("usdcToNo", 4_000_000);
log("buyNo", sigs.buyNo);
log("YES/NO raw", [await tok(yesMint, kp.publicKey), await tok(noMint, kp.publicKey)]);
const sell = async (dir: "yesToUsdc" | "noToUsdc", amt: number) => {
  const s = await state();
  return tc.send.swap(pda, dir, amt, minOutput(s, dir, amt, 300));
};
sigs.sellYes = await sell("yesToUsdc", 1_000_000);
log("sellYes", sigs.sellYes);
sigs.sellNo = await sell("noToUsdc", 1_000_000);
log("sellNo", sigs.sellNo);
log("YES/NO raw after sells", [await tok(yesMint, kp.publicKey), await tok(noMint, kp.publicKey)]);

// slippage failure
{
  const before = { u: await usdc(kp.publicKey), y: await tok(yesMint, kp.publicKey) };
  const s = await state();
  const honest = minOutput(s, "usdcToYes", 2_000_000, 1);
  try {
    const sig = await tc.send.swap(pda, "usdcToYes", 2_000_000, honest * 3);
    log("SLIPPAGE", `UNEXPECTEDLY SUCCEEDED sig=${sig}`);
  } catch (e: any) {
    log("SLIPPAGE reverted", String(e?.message ?? e).split("\n").slice(0, 2).join(" | "));
  }
  const after = { u: await usdc(kp.publicKey), y: await tok(yesMint, kp.publicKey) };
  log("balances before/after slippage attempt", { before, after, unchanged: before.u === after.u && before.y === after.y });
}

// wait
const m0 = (await tc.fetchMarket(pda))!;
const endTs = m0.endTs.toNumber();
log("endTs", endTs);
log("pre-resolve raw", { resolved: m0.resolved, winningSide: m0.winningSide });
while (Date.now() / 1000 < endTs + 6) await sleep(5000);

const QUOTE = "The e2e feature has officially shipped to production";
const deps = (verdict: "YES" | "NO") => ({
  fetchSource: async (_u: string) => ({ body: Buffer.from(`<html><body><p>${QUOTE} today.</p></body></html>`), finalUrl: spec.sourceUrl, fetchedAt: new Date().toISOString() }),
  llm: mockLlm(JSON.stringify({ verdict, quote: QUOTE, confidence: 0.95 }), "test-double"),
  resolveOnChain: pm.resolve,
  nowSec: () => Math.floor(Date.now() / 1000),
  readState: async (p: string) => { const { resolved, winningSide } = await pm.fetchMarketState(p); return { resolved, winningSide }; },
});
let r: any;
for (let i = 0; i < 4; i++) {
  try { r = await resolveById(c.marketId, deps("YES")); break; } catch (e: any) { log("resolve attempt err", String(e?.message ?? e).split("\n")[0]); await sleep(5000); }
}
log("resolveById #1", r);
sigs.resolve = r?.txSig;
const st = await pm.fetchMarketState(c.marketPda);
log("RAW winningSide after YES resolve", { resolved: st.resolved, winningSide: st.winningSide, typeof: typeof st.winningSide });
log("store after #1", store.getMarket(c.marketId));

// reconciliation: reopen locally, LLM says NO, chain already resolved YES
store.updateMarket(c.marketId, { status: "open", verdict: undefined, resolveSig: undefined });
try {
  const r2 = await resolveById(c.marketId, deps("NO"));
  log("resolveById #2 (reopened, LLM NO)", r2);
} catch (e: any) { log("resolveById #2 THREW", String(e?.message ?? e).split("\n")[0]); }
log("store after #2", store.getMarket(c.marketId));

// claim
const u0 = await usdc(kp.publicKey);
sigs.claim = await tc.send.claimWinnings(pda);
const u1 = await usdc(kp.publicKey);
log("claim", sigs.claim);
log("claim USDC delta raw", u1 - u0);
log("YES/NO raw after claim", [await tok(yesMint, kp.publicKey), await tok(noMint, kp.publicKey)]);
log("SIGS", sigs);
log("audit file", process.env.DATA_DIR + "/audit");

})().catch((e) => { console.error("FAILED", String(e?.message ?? e).slice(0, 400)); process.exit(1); });
