import { getGlobalStats } from "@/lib/globalStats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await getGlobalStats(), { headers: { "Cache-Control": "public, max-age=10" } });
  } catch {
    return Response.json({ error: "stats unavailable" }, { status: 502 });
  }
}
