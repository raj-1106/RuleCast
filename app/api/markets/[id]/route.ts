import { getMarketView } from "@/lib/marketView";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const marketId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(marketId) || marketId < 1) return Response.json({ error: "invalid id" }, { status: 400 });
  try {
    const view = await getMarketView(marketId);
    if (!view) return Response.json({ error: "not found" }, { status: 404 });
    return Response.json(view);
  } catch (e) {
    if (e instanceof Error && e.message === "spec missing") return Response.json({ error: "spec missing" }, { status: 500 });
    throw e;
  }
}
