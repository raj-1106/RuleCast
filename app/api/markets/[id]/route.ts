import { readAudit } from "@/lib/audit";
import { fetchMarketState } from "@/lib/pmamm";
import { LlmVerdictSchema } from "@/lib/resolver";
import { getMarket, getSpec } from "@/lib/store";
import type { MarketView } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const marketId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(marketId) || marketId < 1) return Response.json({ error: "invalid id" }, { status: 400 });
  const record = getMarket(marketId);
  if (!record) return Response.json({ error: "not found" }, { status: 404 });
  const specJson = getSpec(record.specHash);
  if (!specJson) return Response.json({ error: "spec missing" }, { status: 500 });
  let chain: MarketView["chain"] = null;
  try {
    chain = await fetchMarketState(record.marketPda);
  } catch {}
  let audit: MarketView["audit"] = [];
  try {
    audit = readAudit().filter((e) => e.marketId === marketId).map((e) => {
      let quote: string | null = null;
      try {
        const p = LlmVerdictSchema.safeParse(JSON.parse(e.rawOutput));
        if (p.success) quote = p.data.quote;
      } catch {}
      const { kind, verdict, snapshotHash, txSig, fetchedAt, entryHash, error } = e;
      return { kind, verdict, quote, snapshotHash, txSig, fetchedAt, entryHash, ...(error ? { error } : {}) };
    });
  } catch {}
  const view: MarketView = { record, spec: JSON.parse(specJson), chain, audit };
  return Response.json(view);
}
