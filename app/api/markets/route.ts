import { handleCreate } from "@/lib/createMarket";
import { createMarket, getPrice, serverFunds } from "@/lib/pmamm";
import { listMarkets } from "@/lib/store";

export const runtime = "nodejs";

export async function POST(req: Request) {
  return handleCreate(req, { createMarket, serverFunds, nowSec: () => Math.floor(Date.now() / 1000) });
}

export async function GET() {
  const markets = await Promise.all(
    listMarkets().map(async (m) => ({ ...m, price: m.status === "open" ? await getPrice(m.marketPda).catch(() => null) : null })),
  );
  return Response.json(markets);
}
