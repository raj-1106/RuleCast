import { requireAdmin } from "@/lib/admin";
import { MarketSpec, buildName, deadlineIssue, canonicalize, hashSpec } from "@/lib/spec";
import { createMarket, getPrice } from "@/lib/pmamm";
import { findMarketBySpec, listMarkets, saveMarket, saveSpec } from "@/lib/store";

export const runtime = "nodejs";

const creating = new Set<string>();

export async function POST(req: Request) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  const parsed = MarketSpec.safeParse(body?.spec);
  if (!parsed.success) return Response.json({ error: "invalid spec", issues: parsed.error.issues }, { status: 400 });
  const spec = parsed.data;
  const now = Math.floor(Date.now() / 1000);
  const issue = deadlineIssue(spec.deadline, now);
  if (issue) return Response.json({ error: "invalid spec", issues: [{ code: "custom", path: ["deadline"], message: issue }] }, { status: 400 });
  const specHash = hashSpec(spec);
  if (findMarketBySpec(specHash)) return Response.json({ error: "market already exists for spec" }, { status: 409 });
  if (creating.has(specHash)) return Response.json({ error: "market creation already in progress for spec" }, { status: 409 });
  creating.add(specHash);
  try {
    saveSpec(specHash, canonicalize(spec));
    const name = buildName(spec.question, specHash);
    const { marketId, marketPda, signature } = await createMarket(name, spec.deadline, now);
    saveMarket({ marketId, marketPda, specHash, name, createSig: signature, status: "open", createdAt: new Date().toISOString() });
    return Response.json({ marketId, marketPda, specHash, name, signature, specUrl: `/specs/${specHash}.json` }, { status: 201 });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).split("\n")[0] }, { status: 502 });
  } finally {
    creating.delete(specHash);
  }
}

export async function GET() {
  const markets = await Promise.all(
    listMarkets().map(async (m) => ({ ...m, price: m.status === "open" ? await getPrice(m.marketPda).catch(() => null) : null })),
  );
  return Response.json(markets);
}
