// Phase 0 pm-AMM SDK spike. DEVNET ONLY. Throwaway keys live in .env, never printed.
// Run: npm run spike
import "dotenv/config";
import fs from "fs";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, mapAnchorError } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves, estimateSwapOutput } from "@pm-amm/sdk/math";

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mock USDC
if (!RPC.includes("devnet")) throw new Error("refusing: RPC_URL must be devnet");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (k: string, v: unknown) => console.log(`${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);

async function retry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    console.log(`[retry] ${label}: ${String(e?.message ?? e).split("\n")[0]}`);
    await sleep(3000);
    return await fn();
  }
}

function loadKey(envName: string): Keypair {
  const v = process.env[envName];
  if (v) return Keypair.fromSecretKey(bs58.decode(v));
  const kp = Keypair.generate();
  fs.appendFileSync(".env", `${fs.existsSync(".env") ? "\n" : ""}${envName}=${bs58.encode(kp.secretKey)}\n`);
  return kp;
}

async function usdcBal(conn: Connection, owner: PublicKey) {
  try {
    return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, owner))).value.uiAmount);
  } catch {
    return 0;
  }
}

async function faucet(conn: Connection, w: PublicKey) {
  const res = await fetch(`${APP}/api/faucet`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: w.toBase58() }),
  });
  const body: any = await res.json().catch(() => ({}));
  log(`faucet ${w.toBase58().slice(0, 6)} status`, `${res.status} retry-after=${res.headers.get("retry-after")} body=${JSON.stringify(body)}`);
  if (!res.ok) throw new Error(`faucet ${res.status}: ${body.error}`);
  await conn.confirmTransaction(body.signature, "confirmed");
  return body;
}

function state(m: any) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

function clientFor(conn: Connection, kp: Keypair) {
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

async function tokBal(conn: Connection, mint: PublicKey, owner: PublicKey) {
  try {
    return (await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner))).value.amount;
  } catch {
    return "0";
  }
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp1 = loadKey("DEVNET_SECRET_KEY");
  const kp2 = loadKey("DEVNET_SECRET_KEY_2");
  process.env.DEVNET_SECRET_KEY ??= bs58.encode(kp1.secretKey);
  log("creator pubkey", kp1.publicKey.toBase58());
  log("trader2 pubkey", kp2.publicKey.toBase58());

  // --- funding
  for (const kp of [kp1, kp2]) {
    if ((await usdcBal(conn, kp.publicKey)) < 100) await retry("faucet", () => faucet(conn, kp.publicKey));
  }
  let sol1 = await conn.getBalance(kp1.publicKey);
  log("SOL creator", sol1 / LAMPORTS_PER_SOL);
  if (sol1 < 0.15 * LAMPORTS_PER_SOL) {
    console.log("BLOCKED: creator needs >= 0.15 devnet SOL (faucet did not drip enough). Fund creator pubkey above at https://faucet.solana.com");
    return;
  }
  if ((await conn.getBalance(kp2.publicKey)) < 0.02 * LAMPORTS_PER_SOL) {
    const tx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: kp1.publicKey, toPubkey: kp2.publicKey, lamports: 0.03 * LAMPORTS_PER_SOL }),
    );
    log("tx SOL creator->trader2", await retry("sol transfer", () => new AnchorProvider(conn, new Wallet(kp1), {}).sendAndConfirm(tx)));
  }
  log("mUSDC creator", await usdcBal(conn, kp1.publicKey));
  log("mUSDC trader2", await usdcBal(conn, kp2.publicKey));

  const c1 = clientFor(conn, kp1);
  const c2 = clientFor(conn, kp2);

  // --- A6: byte vs char limit. 40 x "e-acute" = 40 chars, 80 UTF-8 bytes -> expect InvalidName if bytes
  const name80 = "é".repeat(40);
  try {
    await c1.send.createMarket({ name: name80, durationSecs: 300 });
    log("A6 80-byte/40-char name", "ACCEPTED (limit is NOT bytes)");
  } catch (e: any) {
    log("A6 80-byte/40-char name", `rejected: ${JSON.stringify(mapAnchorError(e))} | ${String(e.message).split("\n")[0]}`);
  }

  // --- A2: create (64-byte name made of 32 two-byte chars: boundary accepted?)
  const name64 = "é".repeat(32);
  log("name64 bytes", Buffer.byteLength(name64));
  const created = await retry("createMarket", () =>
    c1.send.createMarket({ name: name64, durationSecs: 330, initialPriceBps: 5000, depositUsdc: 50 }),
  );
  log("A2 createMarket returned", created);
  log("A2 createMarket typeof", Object.fromEntries(Object.entries(created).map(([k, v]) => [k, typeof v])));
  const market = new PublicKey(created.marketPda);

  let m: any = await c1.fetchMarket(market);
  log("market raw fields", {
    authority: m.authority.toBase58(), marketId: m.marketId.toString(), startTs: m.startTs.toString(), endTs: m.endTs.toString(),
    lZero: m.lZero.toString(), reserveYes: m.reserveYes.toString(), reserveNo: m.reserveNo.toString(),
    resolved: m.resolved, winningSide: m.winningSide, initialPriceBps: m.initialPriceBps,
  });
  log("durationSecs actual", m.endTs.toNumber() - m.startTs.toNumber());
  const s0 = state(m);
  log("price YES after create (0..1)", s0.price);
  log("collateral vault balance raw (6dp)", (await conn.getTokenAccountBalance(m.vault)).value.amount);
  log("mUSDC creator after create", await usdcBal(conn, kp1.publicKey));

  // --- A3: trading
  const quote = (s: ReturnType<typeof state>, usdcRaw: number, side: "yes" | "no") =>
    Math.floor(estimateSwapOutput(s.x, s.y, s.lEff, usdcRaw * 0.98, side).output * 0.97);
  const sigs: Record<string, string> = { create: created.signature };

  sigs.buyYes_creator = await retry("buy yes", () => c1.send.swap(market, "usdcToYes", 5_000_000, quote(state(m), 5_000_000, "yes")));
  m = await c1.fetchMarket(market);
  log("price after creator buys 5 YES-USDC", state(m).price);
  log("A3 swap return typeof", typeof sigs.buyYes_creator);

  sigs.buyNo_trader2 = await retry("buy no", () => c2.send.swap(market, "usdcToNo", 8_000_000, quote(state(m), 8_000_000, "no")));
  m = await c1.fetchMarket(market);
  log("price after trader2 buys 8 NO-USDC", state(m).price);
  const yes1 = await tokBal(conn, c1.yesMint(market), kp1.publicKey);
  const no2 = await tokBal(conn, c1.noMint(market), kp2.publicKey);
  log("creator YES raw", yes1);
  log("trader2 NO raw", no2);

  // sell: sell 1 YES token (1_000_000 raw) back to USDC; minOut 0 (spike only)
  const usdcBefore = await usdcBal(conn, kp1.publicKey);
  sigs.sellYes_creator = await retry("sell yes", () => c1.send.swap(market, "yesToUsdc", 1_000_000, 0));
  log("A3 sell YES: mUSDC delta creator", (await usdcBal(conn, kp1.publicKey)) - usdcBefore);
  m = await c1.fetchMarket(market);
  log("price after creator sells 1 YES", state(m).price);

  // --- A4: early resolve
  try {
    await c1.send.resolveMarket(market, "yes");
    log("A4 early resolve", "SUCCEEDED (can resolve before end!)");
  } catch (e: any) {
    log("A4 early resolve", `rejected: ${JSON.stringify(mapAnchorError(e))} | ${String(e.message).split("\n")[0]}`);
  }
  // non-creator resolve attempt (after expiry later); here also try early as trader2
  try {
    await c2.send.resolveMarket(market, "no");
    log("A1b non-creator resolve", "SUCCEEDED (!)");
  } catch (e: any) {
    log("A1b non-creator resolve", `rejected: ${JSON.stringify(mapAnchorError(e))}`);
  }

  // --- wait for expiry then resolve YES
  const endTs = m.endTs.toNumber();
  while (Date.now() / 1000 < endTs + 5) await sleep(5000);
  let resolved = false;
  for (let i = 0; i < 6 && !resolved; i++) {
    try {
      sigs.resolve = await c1.send.resolveMarket(market, "yes");
      resolved = true;
    } catch (e: any) {
      console.log(`[resolve retry] ${JSON.stringify(mapAnchorError(e))} ${String(e.message).split("\n")[0]}`);
      await sleep(5000);
    }
  }
  m = await c1.fetchMarket(market);
  log("resolved / winningSide", `${m.resolved} / ${m.winningSide}`);

  // --- claim
  const u1 = await usdcBal(conn, kp1.publicKey);
  sigs.claim_creator = await retry("claim creator", () => c1.send.claimWinnings(market));
  log("claim creator mUSDC delta", (await usdcBal(conn, kp1.publicKey)) - u1);
  const u2 = await usdcBal(conn, kp2.publicKey);
  try {
    sigs.claim_trader2_loser = await c2.send.claimWinnings(market);
    log("claim trader2 (holds only NO, loser) delta", (await usdcBal(conn, kp2.publicKey)) - u2);
  } catch (e: any) {
    log("claim trader2 (loser)", `rejected: ${JSON.stringify(mapAnchorError(e))} | ${String(e.message).split("\n")[0]}`);
  }

  log("TX SIGNATURES (devnet)", sigs);
  log("market page", `${APP}/market/${created.marketId}`);
}

main().catch((e) => {
  console.error("FAILED:", String(e?.message ?? e).split("\n").slice(0, 6).join("\n"), JSON.stringify(mapAnchorError(e)));
  process.exit(1);
});
