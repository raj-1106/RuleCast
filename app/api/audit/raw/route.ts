import fs from "node:fs";
import { auditFile } from "@/lib/audit";

export const runtime = "nodejs";

export async function GET() {
  let body = "";
  try {
    body = fs.readFileSync(auditFile(), "utf8");
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
