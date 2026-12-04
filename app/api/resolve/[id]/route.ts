import { requireAdmin } from "@/lib/admin";
import { anchorAuditHead } from "@/lib/anchor";
import { getLlm } from "@/lib/llm";
import { fetchMarketState, resolve } from "@/lib/pmamm";
import { ResolveError, resolveById } from "@/lib/resolver";
import { safeFetch } from "@/lib/safefetch";
import { isAllowedSourceHost } from "@/lib/sources";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const { id } = await params;
  const marketId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(marketId) || marketId < 1) return Response.json({ error: "invalid id" }, { status: 400 });
  try {
    const result = await resolveById(marketId, {
      fetchSource: (u) => safeFetch(u, { allowHost: isAllowedSourceHost }),
      llm: getLlm(),
      resolveOnChain: resolve,
      readState: async (pda) => {
        const { resolved, winningSide } = await fetchMarketState(pda);
        return { resolved, winningSide };
      },
      nowSec: () => Math.floor(Date.now() / 1000),
    });
    void anchorAuditHead({ marketId }).catch(() => {}); // off unless ANCHOR_AUDIT=1; never affects the response
    return Response.json(result);
  } catch (e: any) {
    if (e instanceof ResolveError) return Response.json({ error: e.message }, { status: e.code === "NOT_FOUND" ? 404 : 409 });
    return Response.json({ error: String(e?.message ?? e).split("\n")[0] }, { status: 502 });
  }
}
