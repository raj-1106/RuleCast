import { llm } from "./common";
import fs from "node:fs";
import { draftSpec } from "../lib/llm";
import { MarketSpec, hashSpec, canonicalize, buildName } from "../lib/spec";
import { createMarket } from "../lib/pmamm";
import { saveSpec, saveMarket } from "../lib/store";
async function main() {
  const text = "Bitcoin closes above $150k on Dec 31 2026? Pyth BTC/USD feed decides.";
  try {
    const s = await draftSpec(text, llm());
    console.log("DRAFT OK (MarketSpec passes):", JSON.stringify(s), "host=", new URL(s.sourceUrl).host);
  } catch (e: any) { console.log("DRAFT FAIL:", e?.message); process.exit(2); }
  const now = Math.floor(Date.now() / 1000);
  const spec = MarketSpec.parse({
    question: "Is the nodejs/node repository licensed under the MIT license?",
    resolvesYesIf: "The LICENSE file states Node.js is licensed under the MIT license.",
    resolvesNoIf: "The LICENSE file indicates a license other than MIT.",
    sourceUrl: "https://raw.githubusercontent.com/nodejs/node/main/LICENSE",
    deadline: now + 345,
  });
  const h = hashSpec(spec); saveSpec(h, canonicalize(spec));
  const name = buildName(spec.question, h);
  const r = await createMarket(name, spec.deadline, now);
  saveMarket({ marketId: r.marketId, marketPda: r.marketPda, specHash: h, name, createSig: r.signature, status: "open", createdAt: new Date().toISOString() });
  fs.writeFileSync("/mnt/r/Blockchain/RuleCast/.scratch-gemini/market.json", JSON.stringify({ ...r, deadline: spec.deadline }));
  console.log("CREATED", JSON.stringify({ ...r, deadline: spec.deadline }));
}
main();
