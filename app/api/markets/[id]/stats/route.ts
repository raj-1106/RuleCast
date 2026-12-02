import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { fetchMarketState } from "@/lib/pmamm";
import { getMarketStats } from "@/lib/stats";
import { getMarket } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const marketId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(marketId) || marketId < 1) return Response.json({ error: "invalid id" }, { status: 400 });
  const record = getMarket(marketId);
  if (!record) return Response.json({ error: "not found" }, { status: 404 });
  try {
    let creator: string;
    try {
      creator = (await fetchMarketState(record.marketPda)).authority;
    } catch {
      creator = Keypair.fromSecretKey(bs58.decode(process.env.DEVNET_SECRET_KEY ?? "")).publicKey.toBase58();
    }
    return Response.json(await getMarketStats(record.marketPda, creator));
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).split("\n")[0] }, { status: 502 });
  }
}
