import { draftSpec, getLlm } from "@/lib/llm";
import { hashSpec } from "@/lib/spec";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.text !== "string" || !body.text.trim()) {
    return Response.json({ error: "text required" }, { status: 400 });
  }
  try {
    const spec = await draftSpec(body.text, getLlm());
    return Response.json({ spec, specHash: hashSpec(spec) });
  } catch (e: any) {
    return Response.json({ error: `invalid draft: ${String(e?.message ?? e).slice(0, 300)}` }, { status: 400 });
  }
}
