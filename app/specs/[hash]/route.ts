import { getSpec } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params;
  if (!/^[0-9a-f]{64}\.json$/.test(hash)) return new Response("not found", { status: 404 });
  const body = getSpec(hash.slice(0, 64));
  if (body === null) return new Response("not found", { status: 404 });
  return new Response(body, { headers: { "content-type": "application/json" } });
}
