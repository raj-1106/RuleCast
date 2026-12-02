// Read-only check (no SOL needed): list markets, read one price.
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
const conn = new Connection("https://api.devnet.solana.com", "confirmed");
const c = PmAmmClient.readOnly(conn, new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"), new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
(async () => {
  const all = await c.fetchAllMarkets(443);
  console.log("markets:", all.length);
  const { account: m } = all[0];
  console.log("keys:", Object.keys(m).join(","));
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(m.endTs.toNumber() - m.lastAccrualTs.toNumber(), 1));
  console.log("price@lastAccrual:", priceFromReserves(i80f48ToNumber(m.reserveYes), i80f48ToNumber(m.reserveNo), lEff), "resolved:", m.resolved, "winningSide:", m.winningSide, "endTs:", m.endTs.toString(), "nameBytes:", m.name.length);
  console.log("sendKeys:", Object.keys(c.send).join(","));
})().catch((e) => { console.error(String(e.message).split("\n")[0]); process.exit(1); });
