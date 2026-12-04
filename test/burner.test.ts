import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { Keypair, MessageV0, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { BURNER_KEY, FAUCET_API, MIN_BURNER_LAMPORTS, createBurner, exportSecret, forgetBurner, fundState, keypairSigner, loadBurner, requestFaucet } from "../lib/burner";

function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

test("create/load/export/forget round-trip", () => {
  const s = fakeStorage();
  assert.equal(loadBurner(s), null);
  const kp = createBurner(s);
  assert.equal(BURNER_KEY, "rulecast.burner.v1");
  assert.ok(s.m.has(BURNER_KEY));
  assert.equal(loadBurner(s)!.publicKey.toBase58(), kp.publicKey.toBase58());
  assert.equal(s.m.get(BURNER_KEY), exportSecret(kp));
  forgetBurner(s);
  assert.equal(loadBurner(s), null);
});

test("loadBurner returns null for garbage", () => {
  assert.equal(loadBurner(fakeStorage({ [BURNER_KEY]: "not-base58-!!" })), null);
  assert.equal(loadBurner(fakeStorage({ [BURNER_KEY]: "3mJr7AoUXx2Wqd" })), null);
  assert.equal(loadBurner(fakeStorage({ [BURNER_KEY]: "" })), null);
  assert.equal(loadBurner({ getItem: () => { throw new Error("blocked"); } }), null);
});

const ED_SPKI = Buffer.from("302a300506032b6570032100", "hex");
const edVerify = (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array) => verify(null, msg, createPublicKey({ key: Buffer.concat([ED_SPKI, pub]), format: "der", type: "spki" }), sig);

test("keypairSigner signs legacy and v0 transactions", async () => {
  const kp = Keypair.generate();
  const signer = keypairSigner(kp);
  assert.equal(signer.publicKey.toBase58(), kp.publicKey.toBase58());
  const ix = SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 });
  const blockhash = Keypair.generate().publicKey.toBase58();

  const legacy = new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight: 1 }).add(ix);
  const l = await signer.signTransaction(legacy);
  assert.ok(l.verifySignatures());

  const v0 = new VersionedTransaction(MessageV0.compile({ payerKey: kp.publicKey, instructions: [ix], recentBlockhash: blockhash }));
  const v = await signer.signTransaction(v0);
  const sig = v.signatures[0];
  assert.ok(sig.some((b) => b !== 0));
  assert.ok(edVerify(kp.publicKey.toBytes(), v.message.serialize(), sig));

  const all = await signer.signAllTransactions([new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight: 1 }).add(ix)]);
  assert.ok(all[0].verifySignatures());
});

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

test("requestFaucet maps 200, 429 Retry-After, 500 and thrown fetch", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const ok = (async (url: any, init: any) => ((seen = { url, init }), res(200, { ok: true, signature: "sig", amount: 1000, sol: 0.02 }))) as typeof fetch;
  assert.deepEqual(await requestFaucet("W1", ok), { ok: true, signature: "sig", amount: 1000, sol: 0.02 });
  assert.equal(seen!.url, FAUCET_API);
  assert.equal(seen!.init.method, "POST");
  assert.equal((seen!.init.headers as Record<string, string>)["content-type"] ?? (seen!.init.headers as Record<string, string>)["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(seen!.init.body as string), { wallet: "W1", role: "player" });

  const skipped = (async () => res(200, { ok: true, signature: "s", amount: 1, sol: 0, solSkipped: "reserve" })) as typeof fetch;
  assert.equal(((await requestFaucet("W1", skipped)) as any).solSkipped, "reserve");

  const rl = (async () => res(429, { ok: false, error: "slow down" }, { "Retry-After": "1800" })) as typeof fetch;
  assert.deepEqual(await requestFaucet("W1", rl), { ok: false, status: 429, retryAfterSec: 1800, error: "slow down" });
  const rl2 = (async () => res(429, { error: "slow" })) as typeof fetch;
  const r2 = (await requestFaucet("W1", rl2)) as any;
  assert.equal(r2.status, 429);
  assert.equal(r2.retryAfterSec, undefined);

  const e500 = (async () => res(500, { error: "boom" })) as typeof fetch;
  assert.deepEqual(await requestFaucet("W1", e500), { ok: false, status: 500, error: "boom" });
  const html = (async () => new Response("<html>", { status: 503 })) as typeof fetch;
  const r3 = await requestFaucet("W1", html);
  assert.equal(r3.ok, false);
  assert.equal((r3 as any).status, 503);

  const thrown = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  const r4 = await requestFaucet("W1", thrown);
  assert.equal(r4.ok, false);
  assert.equal((r4 as any).status, 0);
  assert.match((r4 as any).error, /Failed to fetch/);
});

test("fundState boundaries, low-sol first", () => {
  assert.equal(MIN_BURNER_LAMPORTS, 6_000_000);
  const need = 10_000_000n;
  assert.equal(fundState({ lamports: MIN_BURNER_LAMPORTS - 1, usdcMicro: need }, need), "low-sol");
  assert.equal(fundState({ lamports: MIN_BURNER_LAMPORTS - 1, usdcMicro: 0n }, need), "low-sol");
  assert.equal(fundState({ lamports: MIN_BURNER_LAMPORTS, usdcMicro: need - 1n }, need), "needs-usdc");
  assert.equal(fundState({ lamports: MIN_BURNER_LAMPORTS, usdcMicro: need }, need), "ready");
  assert.equal(fundState({ lamports: MIN_BURNER_LAMPORTS, usdcMicro: 0n }, 0n), "ready");
});
