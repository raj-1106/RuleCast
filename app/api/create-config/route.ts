import { createConfigView } from "@/lib/publicCreate";
import { listMarkets, readPending } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(createConfigView(listMarkets(), process.env, Math.floor(Date.now() / 1000), readPending()));
}
