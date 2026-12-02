// Devnet create -> wait -> resolve cycle via lib. DEVNET ONLY. Run: npm run devnet-cycle
import { MarketSpec, buildName, canonicalize, hashSpec } from "../lib/spec";
import { createMarket, getClient, resolve } from "../lib/pmamm";
import { saveMarket, saveSpec, updateMarket } from "../lib/store";
import { PublicKey } from "@solana/web3.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const now = Math.floor(Date.now() / 1000);
  const spec = MarketSpec.parse({
    question: "Devnet cycle test: will this resolve YES?",
    resolvesYesIf: "Always resolves YES in this test.",
    resolvesNoIf: "Never in this test.",
    sourceUrl: "https://example.com/",
    deadline: now + 340,
  });
  const specHash = hashSpec(spec);
  saveSpec(specHash, canonicalize(spec));
  const name = buildName(spec.question, specHash);
  const created = await createMarket(name, spec.deadline, now);
  saveMarket({ marketId: created.marketId, marketPda: created.marketPda, specHash, name, createSig: created.signature, status: "open", createdAt: new Date().toISOString() });

  const m = await getClient().fetchMarket(new PublicKey(created.marketPda));
  if (!m) throw new Error("market not found after create");
  const endTs = m.endTs.toNumber();
  while (Date.now() / 1000 < endTs + 5) await sleep(5000);

  let resolveSig: string | undefined;
  for (let i = 0; i < 6 && !resolveSig; i++) {
    try {
      resolveSig = await resolve(created.marketPda, "yes");
    } catch (e: any) {
      console.log(`[resolve retry] ${String(e?.message ?? e).split("\n")[0]}`);
      await sleep(5000);
    }
  }
  if (!resolveSig) throw new Error("resolve failed after retries");
  updateMarket(created.marketId, { status: "resolved", verdict: "YES", resolveSig });

  console.log(`create sig: ${created.signature}`);
  console.log(`resolve sig: ${resolveSig}`);
  console.log(`marketId: ${created.marketId}`);
  console.log(`spec: /specs/${specHash}.json`);
}

main().catch((e) => {
  console.error("FAILED:", String(e?.message ?? e).split("\n").slice(0, 6).join("\n"));
  process.exit(1);
});
