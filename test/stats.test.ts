import { test } from "node:test";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import { aggregateStats, capCache, parseSwapTx, type ParsedSwap } from "../lib/stats";
import { PROGRAM_ID, USDC_MINT } from "../lib/constants";

const sw = (sig: string, wallet: string, usdcMicro: number, blockTime: number | null, dir: ParsedSwap["dir"] = "usdcToYes"): ParsedSwap => ({ sig, wallet, dir, usdcMicro, blockTime });

test("aggregateStats excludes creator from uniqueWallets, dedups, sums", () => {
  const txs = [sw("a", "C", 1_000_000, 10), sw("b", "W1", 2_000_000, 20), sw("c", "W1", 500_000, 30, "yesToUsdc"), sw("d", "W2", 100_000, 40)];
  const s = aggregateStats(txs, "C");
  assert.equal(s.uniqueWallets, 2);
  assert.deepEqual(s.wallets, ["W1", "W2"]);
  assert.equal(s.trades, 4);
  assert.equal(s.volumeMicro, 3_600_000);
  assert.equal(s.feesMicro, 72_000);
});

test("recent is newest 10 by blockTime, nulls last", () => {
  const txs = Array.from({ length: 12 }, (_, i) => sw(`s${i}`, "W", 1, i + 1));
  txs.push(sw("nil", "W", 1, null));
  const s = aggregateStats(txs, "C");
  assert.equal(s.recent.length, 10);
  assert.deepEqual(s.recent.map((r) => r.blockTime), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  assert.deepEqual(aggregateStats([], "C"), { uniqueWallets: 0, wallets: [], trades: 0, volumeMicro: 0, feesMicro: 0, recent: [], byWallet: [] });
});

const payer = PublicKey.unique();
const bal = (owner: string, mint: string, amount: string) => ({ accountIndex: 1, mint, owner, uiTokenAmount: { amount } });
const decode = (data: Uint8Array) =>
  data[0] === 1 ? { name: "swap", data: { direction: { usdcToNo: {} }, amountIn: 1, minOutput: 1 } }
  : data[0] === 2 ? { name: "swap", data: { direction: { yesToUsdc: {} } } }
  : { name: "deposit_liquidity", data: {} };
const tx = (o: { err?: any; first: number; pre?: any[]; post?: any[]; program?: PublicKey } = { first: 1 }): any => ({
  slot: 1,
  blockTime: 1234,
  transaction: {
    signatures: ["sigX"],
    message: {
      staticAccountKeys: [payer, o.program ?? PROGRAM_ID],
      compiledInstructions: [{ programIdIndex: 1, accountKeyIndexes: [], data: Uint8Array.of(o.first) }],
    },
  },
  meta: { err: o.err ?? null, preTokenBalances: o.pre ?? [], postTokenBalances: o.post ?? [] },
});
const w = payer.toBase58();
const m = USDC_MINT.toBase58();

test("parseSwapTx computes wallet USDC delta and direction", () => {
  const buy = parseSwapTx(tx({ first: 1, pre: [bal(w, m, "5000000"), bal("other", m, "9")], post: [bal(w, m, "3000000"), bal("other", m, "99")] }), decode, USDC_MINT);
  assert.deepEqual(buy, { sig: "sigX", wallet: w, dir: "usdcToNo", usdcMicro: 2_000_000, blockTime: 1234 });
  const sell = parseSwapTx(tx({ first: 2, pre: [bal(w, m, "1000000")], post: [bal(w, m, "3500000")] }), decode, USDC_MINT);
  assert.equal(sell?.dir, "yesToUsdc");
  assert.equal(sell?.usdcMicro, 2_500_000);
});

test("parseSwapTx skips failed, non-swap, other-program, and zero-delta", () => {
  const pre = [bal(w, m, "5")], post = [bal(w, m, "1")];
  assert.equal(parseSwapTx(tx({ first: 1, err: { InstructionError: [0, 1] }, pre, post }), decode, USDC_MINT), null);
  assert.equal(parseSwapTx(tx({ first: 3, pre, post }), decode, USDC_MINT), null);
  assert.equal(parseSwapTx(tx({ first: 1, pre, post, program: PublicKey.unique() }), decode, USDC_MINT), null);
  assert.equal(parseSwapTx(tx({ first: 1, pre, post: pre }), decode, USDC_MINT), null);
});

test("capCache clears a map only once it exceeds the max", () => {
  const m = new Map<string, number>();
  for (let i = 0; i < 5000; i++) m.set(String(i), i);
  capCache(m);
  assert.equal(m.size, 5000);
  m.set("x", 1);
  capCache(m);
  assert.equal(m.size, 0);
});

test("byWallet sums per wallet, excludes creator, sorted by volume desc", () => {
  const txs = [sw("a", "C", 9_000_000, 1), sw("b", "W1", 1_000_000, 2), sw("c", "W2", 5_000_000, 3), sw("d", "W1", 2_000_000, 4)];
  assert.deepEqual(aggregateStats(txs, "C").byWallet, [
    { wallet: "W2", trades: 1, volumeMicro: 5_000_000 },
    { wallet: "W1", trades: 2, volumeMicro: 3_000_000 },
  ]);
});
