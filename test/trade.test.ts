import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlockhashError, usdcShortfall, withBlockhashRetry, FAUCET_URL, claimState, winningSide, isUserRejection } from "../lib/trade";

test("isBlockhashError matches simulation and plain messages", () => {
  assert.ok(isBlockhashError(new Error("Simulation failed. Message: Transaction simulation failed: Blockhash not found. Logs: [].")));
  assert.ok(isBlockhashError({ message: "block height exceeded" }));
  assert.ok(isBlockhashError({ transactionMessage: "Blockhash not found" }));
  assert.ok(!isBlockhashError(new Error("custom program error: 0x1777")));
  assert.ok(!isBlockhashError(undefined));
});

test("usdcShortfall: ok when enough, message otherwise", () => {
  assert.equal(usdcShortfall(15_000_000n, 15_000_000n), null);
  assert.equal(usdcShortfall(20_000_000n, 15_000_000n), null);
  const zero = usdcShortfall(0n, 15_000_000n)!;
  assert.match(zero, /devnet mock USDC from the pm-AMM faucet/);
  assert.match(zero, /3WQ8\.\.\.MEWZ/);
  assert.match(zero, /not Circle USDC/);
  assert.ok(zero.includes(FAUCET_URL));
  assert.match(usdcShortfall(5_000_000n, 15_000_000n)!, /have 5\.00.*need 15\.00/);
});

test("withBlockhashRetry retries once on blockhash error only", async () => {
  let n = 0;
  const r = await withBlockhashRetry(async () => { if (++n === 1) throw new Error("Blockhash not found"); return "sig"; });
  assert.equal(r, "sig");
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(withBlockhashRetry(async () => { n++; throw new Error("Blockhash not found"); }), /Blockhash/);
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(withBlockhashRetry(async () => { n++; throw new Error("0x1777"); }), /1777/);
  assert.equal(n, 1);
});

test("claimState covers every branch", () => {
  const c = (connected: boolean, winningMicro: bigint | null | undefined, failed = false) => claimState({ connected, winningMicro, failed });
  assert.equal(c(false, 5n), "disconnected");
  assert.equal(c(false, undefined, true), "disconnected");
  assert.equal(c(true, 5n, true), "unknown");
  assert.equal(c(true, undefined), "loading");
  assert.equal(c(true, 0n), "none");
  assert.equal(c(true, null), "none");
  assert.equal(c(true, 1n), "claimable");
});

test("winningSide prefers the verdict, falls back to chain 1/2, else null", () => {
  assert.equal(winningSide("YES", 2), "YES");
  assert.equal(winningSide("NO", 1), "NO");
  assert.equal(winningSide(null, 1), "YES");
  assert.equal(winningSide(undefined, 2), "NO");
  assert.equal(winningSide(null, 0), null);
  assert.equal(winningSide(null, 3), null);
  assert.equal(winningSide(undefined, undefined), null);
});

test("isUserRejection checks the message only, not logs", () => {
  assert.ok(isUserRejection(new Error("User rejected the request.")));
  assert.ok(isUserRejection({ message: "Transaction cancelled by user" }));
  assert.ok(!isUserRejection({ message: "Simulation failed", logs: ["Program log: cancel order denied"] }));
  assert.ok(!isUserRejection(new Error("custom program error: 0x1771")));
  assert.ok(!isUserRejection(undefined));
});

test("isUserRejection does not treat RPC or node errors as cancellation", () => {
  assert.ok(!isUserRejection(new Error("403 access denied by RPC")));
  assert.ok(!isUserRejection(new Error("Node rejected transaction")));
  assert.ok(isUserRejection(new Error("User rejected the request.")));
  assert.ok(isUserRejection({ message: "Transaction cancelled by user" }));
  assert.ok(isUserRejection({ message: "Request declined" }));
});

test("isUserRejection never throws", () => {
  assert.equal(isUserRejection(Object.create(null)), false);
  assert.equal(isUserRejection({ message: Object.create(null) }), false);
  assert.equal(isUserRejection(null), false);
  assert.equal(isUserRejection(Symbol("x")), false);
});
