import { createHash, timingSafeEqual } from "node:crypto";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

// Fail closed: no ADMIN_TOKEN configured means no admin access.
export function requireAdmin(req: Request): Response | null {
  const token = process.env.ADMIN_TOKEN?.trim();
  if (!token) return Response.json({ error: "admin token not configured" }, { status: 503 });
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "");
  if (!m || !timingSafeEqual(sha256(m[1]), sha256(token))) return Response.json({ error: "admin only" }, { status: 401 });
  return null;
}
