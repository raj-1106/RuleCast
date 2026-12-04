import { requireAdmin } from "./admin";
import { MarketSpec, buildName, canonicalize, deadlineIssue, hashSpec, temporalIssue } from "./spec";
import { findMarketBySpec, listMarkets, saveMarket, saveSpec } from "./store";
import { clientIp } from "./ratelimit";
import { ipAllow, publicConfig } from "./publicCreate";

export type CreateDeps = {
  createMarket: typeof import("./pmamm").createMarket;
  serverFunds: () => Promise<{ lamports: number; usdcMicro: bigint }>;
  nowSec: () => number;
  env?: NodeJS.ProcessEnv;
};

const creating = new Set<string>();
let publicInFlight = 0;

const MAX_BODY_BYTES = 16 * 1024;
const tooLarge = () => Response.json({ error: "body too large" }, { status: 413 });

// Reads req.body chunk by chunk and stops as soon as the cap is exceeded. Returns null when too large.
async function readCapped(req: Request): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  } catch {
    return "";
  }
  return Buffer.concat(parts).toString("utf8");
}

const bad = (path: string, message: string) =>
  Response.json({ error: "invalid spec", issues: [{ code: "custom", path: [path], message }] }, { status: 400 });

export async function handleCreate(req: Request, deps: CreateDeps): Promise<Response> {
  const cfg = publicConfig(deps.env);
  let admin = false;
  if (req.headers.has("authorization") || !cfg.enabled) {
    const denied = requireAdmin(req);
    if (denied) return denied;
    admin = true;
  }
  if (Number(req.headers.get("content-length")) > MAX_BODY_BYTES) return tooLarge();
  const text = await readCapped(req);
  if (text === null) return tooLarge();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const parsed = MarketSpec.safeParse(body?.spec);
  if (!parsed.success) return Response.json({ error: "invalid spec", issues: parsed.error.issues }, { status: 400 });
  const spec = parsed.data;
  const now = deps.nowSec();
  const issue = deadlineIssue(spec.deadline, now);
  if (issue) return bad("deadline", issue);
  const t = temporalIssue(spec);
  if (t) return bad(t.field, t.message);
  if (!admin && spec.deadline > now + cfg.maxDeadlineDays * 86400) {
    return bad("deadline", `deadline must be within ${cfg.maxDeadlineDays} days from now`);
  }
  const specHash = hashSpec(spec);
  if (findMarketBySpec(specHash)) return Response.json({ error: "market already exists for spec" }, { status: 409 });
  if (creating.has(specHash)) return Response.json({ error: "market creation already in progress for spec" }, { status: 409 });
  let release = () => {};
  if (!admin) {
    const publicCount = listMarkets().filter((m) => m.createdBy === "public").length + publicInFlight;
    if (publicCount >= cfg.cap) return Response.json({ error: "public market cap reached", code: "public_cap" }, { status: 403 });
    const ip = ipAllow(clientIp(req), cfg.perIpDaily);
    if (!ip.ok) {
      return Response.json({ error: "too many markets from this IP", code: "ip_cap" }, { status: 429, headers: { "Retry-After": String(ip.retryAfterSec) } });
    }
    release = ip.release;
    publicInFlight++;
  }
  creating.add(specHash);
  try {
    if (!admin) {
      const f = await deps.serverFunds();
      if (f.lamports < cfg.minSolLamports || f.usdcMicro < cfg.minUsdcMicro) {
        release();
        return Response.json({ error: "server wallet low on funds", code: "low_funds" }, { status: 503 });
      }
    }
    const name = buildName(spec.question, specHash);
    const { marketId, marketPda, signature } = await deps.createMarket(name, spec.deadline, now);
    saveSpec(specHash, canonicalize(spec));
    const createdBy = admin ? "admin" : "public";
    saveMarket({ marketId, marketPda, specHash, name, createSig: signature, status: "open", createdAt: new Date().toISOString(), createdBy });
    return Response.json({ marketId, marketPda, specHash, name, signature, specUrl: `/specs/${specHash}.json`, createdBy }, { status: 201 });
  } catch (e: any) {
    release();
    return Response.json({ error: String(e?.message ?? e).split("\n")[0] }, { status: 502 });
  } finally {
    creating.delete(specHash);
    if (!admin) publicInFlight--;
  }
}
