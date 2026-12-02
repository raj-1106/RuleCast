import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlockhashError, usdcShortfall, withBlockhashRetry, FAUCET_URL } from "../lib/trade";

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
