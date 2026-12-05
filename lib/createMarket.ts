import { requireAdmin } from "./admin";
import { MarketSpec, buildName, canonicalize, deadlineIssue, hashSpec, temporalIssue } from "./spec";
import { appendPending, findMarketBySpec, listMarkets, readPending, saveMarket, saveSpec } from "./store";
import { clientIp } from "./ratelimit";
import { ipAllow, publicConfig, publicWindow } from "./publicCreate";
import { templateSpec } from "./templates";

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

// True when a thrown error leaves it possible that the create tx landed on chain. Based on what
// @anchor-lang/core provider.sendAndConfirm and @solana/web3.js throw:
// - SendTransactionError (simulation/preflight/send rejected, or Anchor's rewrap of a ConfirmError with logs): no market.
// - Anchor ConfirmError ("Raw transaction <sig> failed (...)": landed with status.err): no market.
// - TransactionExpired* and "Transaction failed to confirm in 60s": outcome unknown, may have landed.
// - anything else (RPC/network failure, possibly after send): unknown, assume it may have landed.
export function mayHaveLanded(e: unknown): boolean {
  const x = e as { name?: unknown; message?: unknown; transactionMessage?: unknown; getLogs?: unknown } | null;
  const name = typeof x?.name === "string" ? x.name : "";
  const message = typeof x?.message === "string" ? x.message : "";
  if (name.startsWith("TransactionExpired")) return true;
  if (typeof x?.getLogs === "function" || "transactionMessage" in Object(x)) return false;
  if (/^Raw transaction \S+ failed \(/.test(message)) return false;
  return true;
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
  if (spec.template) {
    let same = false;
    try {
      same = canonicalize(templateSpec(spec.template, spec.deadline)) === canonicalize(spec);
    } catch {}
    if (!same) return bad("template", "spec text must equal the template output");
  }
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
  const pending = readPending();
  if (pending.some((p) => p.specHash === specHash && (p.marketId !== undefined || now - p.at < 86400))) {
    return Response.json({ error: "a create for this spec may still be landing; check again later" }, { status: 409 });
  }
  let release = () => {};
  if (!admin) {
    const records = listMarkets();
    const publicCount = records.filter((m) => m.createdBy === "public").length + pending.filter((p) => p.createdBy === "public").length + publicInFlight;
    if (publicCount >= cfg.cap) return Response.json({ error: "public market cap reached", code: "public_cap" }, { status: 403 });
    const win = publicWindow(records, pending, now);
    if (win.count + publicInFlight >= cfg.dailyCap) {
      const retry = win.oldest === null ? 3600 : Math.max(1, Math.ceil(win.oldest + 86400 - now));
      return Response.json({ error: "public daily cap reached", code: "public_daily_cap" }, { status: 403, headers: { "Retry-After": String(retry) } });
    }
    const ip = ipAllow(clientIp(req), cfg.perIpDaily);
    if (!ip.ok) {
      return Response.json({ error: "too many markets from this IP", code: "ip_cap" }, { status: 429, headers: { "Retry-After": String(ip.retryAfterSec) } });
    }
    release = ip.release;
    publicInFlight++;
  }
  creating.add(specHash);
  let keepSlot = false;
  try {
    if (!admin) {
      const f = await deps.serverFunds();
      const reserve = cfg.adminReserved;
      if (f.lamports < cfg.minSolLamports + reserve * 0.05e9 || f.usdcMicro < cfg.minUsdcMicro + BigInt(reserve) * 50_000_000n) {
        release();
        return Response.json({ error: "server wallet low on funds", code: "low_funds" }, { status: 503 });
      }
    }
    const name = buildName(spec.question, specHash);
    const createdBy = admin ? "admin" : "public";
    let created;
    try {
      created = await deps.createMarket(name, spec.deadline, now);
    } catch (e) {
      // Record only when the tx may have landed; pre-send and failed-on-chain errors cost nothing.
      if (mayHaveLanded(e)) {
        keepSlot = true;
        console.error(`createMarket threw; possible orphan specHash=${specHash} by=${createdBy}`);
        try {
          appendPending({ specHash, at: now, createdBy });
        } catch {
          console.error(`pending write failed: ${specHash}`);
        }
      }
      throw e;
    }
    const { marketId, marketPda, signature } = created;
    try {
      saveSpec(specHash, canonicalize(spec));
      saveMarket({ marketId, marketPda, specHash, name, createSig: signature, status: "open", createdAt: new Date().toISOString(), createdBy });
    } catch (e) {
      // The market exists on chain but is not recorded: keep its cost counted.
      keepSlot = true;
      console.error(`market ${marketId} landed but could not be saved; specHash=${specHash}`);
      try {
        appendPending({ specHash, at: now, createdBy, marketId, signature });
      } catch {
        console.error(`pending write failed: ${specHash}`);
      }
      throw e;
    }
    return Response.json({ marketId, marketPda, specHash, name, signature, specUrl: `/specs/${specHash}.json`, createdBy }, { status: 201 });
  } catch (e: any) {
    if (!keepSlot) release();
    return Response.json({ error: String(e?.message ?? e).split("\n")[0] }, { status: 502 });
  } finally {
    creating.delete(specHash);
    if (!admin) publicInFlight--;
  }
}
