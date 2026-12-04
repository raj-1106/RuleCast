import { readAnchors } from "@/lib/anchor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ anchors: readAnchors() });
}
