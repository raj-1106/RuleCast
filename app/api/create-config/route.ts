import { createConfigView } from "@/lib/publicCreate";
import { listMarkets } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(createConfigView(listMarkets(), process.env));
}
