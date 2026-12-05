import { getCoinPrice, type Coin } from "@/lib/price";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COINS = ["bitcoin", "ethereum", "solana"];

export async function GET(req: Request) {
  const coin = new URL(req.url).searchParams.get("coin") ?? "";
  if (!COINS.includes(coin)) return Response.json({ error: "invalid coin" }, { status: 400 });
  try {
    return Response.json(await getCoinPrice(coin as Coin), { headers: { "Cache-Control": "public, max-age=60" } });
  } catch {
    return Response.json({ error: "price unavailable" }, { status: 502 });
  }
}
