import { llm } from "./common";
import fs from "node:fs";
import { fetchMarketState, resolve } from "../lib/pmamm";
import { resolveById } from "../lib/resolver";
import { safeFetch } from "../lib/safefetch";
async function main() {
  const m = JSON.parse(fs.readFileSync("/mnt/r/Blockchain/RuleCast/.scratch-gemini/market.json", "utf8"));
  const r = await resolveById(m.marketId, {
    fetchSource: (u) => safeFetch(u), llm: llm(), resolveOnChain: resolve,
    readState: async (pda) => { const { resolved, winningSide } = await fetchMarketState(pda); return { resolved, winningSide }; },
    nowSec: () => Math.floor(Date.now() / 1000),
  });
  console.log("RESOLVED", JSON.stringify(r));
}
main().catch((e) => { console.log("RESOLVE ERR:", String(e?.message ?? e).split("\n")[0]); process.exit(1); });
