import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export type MarketRecord = {
  marketId: number;
  marketPda: string;
  specHash: string;
  name: string;
  createSig: string;
  status: "open" | "held" | "resolved";
  verdict?: "YES" | "NO";
  resolveSig?: string;
  resolveAttempts?: number;
  lastAttemptAt?: number; // unix seconds
  createdAt: string; // ISO 8601
  createdBy?: "admin" | "public"; // absent = legacy admin
};

export function dataDir(): string {
  return process.env.DATA_DIR ?? "data";
}

function hashPath(sub: string, hash: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("invalid hash");
  return path.join(/*turbopackIgnore: true*/ dataDir(), sub, hash);
}

function write(file: string, body: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function read(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (e: any) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export function saveSpec(hash: string, canonical: string): void {
  write(`${hashPath("specs", hash)}.json`, canonical);
}

export function getSpec(hash: string): string | null {
  return read(`${hashPath("specs", hash)}.json`);
}

const marketFile = (id: number) => path.join(dataDir(), "markets", `${Number(id)}.json`);

export function saveMarket(r: MarketRecord): void {
  write(marketFile(r.marketId), JSON.stringify(r));
}

export function getMarket(id: number): MarketRecord | null {
  const s = read(marketFile(id));
  return s ? JSON.parse(s) : null;
}

export function updateMarket(id: number, patch: Partial<MarketRecord>): MarketRecord {
  const cur = getMarket(id);
  if (!cur) throw new Error(`market ${id} not found`);
  const next = { ...cur, ...patch, marketId: cur.marketId };
  saveMarket(next);
  return next;
}

export function listMarkets(): MarketRecord[] {
  const dir = path.join(dataDir(), "markets");
  if (!fs.existsSync(dir)) return [];
  const out: MarketRecord[] = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (typeof r?.marketId !== "number" || typeof r.marketPda !== "string" || typeof r.specHash !== "string") throw new Error("invalid record");
      out.push(r);
    } catch {
      console.warn(`skipping unreadable market file ${f}`);
    }
  }
  return out;
}

export function findMarketBySpec(hash: string): MarketRecord | null {
  hashPath("specs", hash);
  return listMarkets().find((m) => m.specHash === hash) ?? null;
}

export function getSnapshot(hash: string): Buffer | null {
  try {
    return fs.readFileSync(hashPath("snapshots", hash));
  } catch (e: any) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export function saveSnapshot(body: Buffer): string {
  const hash = createHash("sha256").update(body).digest("hex");
  write(hashPath("snapshots", hash), body);
  return hash;
}

// A create whose chain call threw: the tx may still have landed. No IP is stored.
export type PendingCreate = { specHash: string; marketId?: number; signature?: string; at: number; createdBy: "admin" | "public" };

const pendingFile = () => path.join(/*turbopackIgnore: true*/ dataDir(), "pending-creates.jsonl");

export function appendPending(p: PendingCreate): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.appendFileSync(pendingFile(), JSON.stringify(p) + "\n");
}

export function readPending(): PendingCreate[] {
  const text = read(pendingFile());
  const out: PendingCreate[] = [];
  for (const l of (text ?? "").split("\n").filter(Boolean)) {
    try {
      const p = JSON.parse(l);
      if (typeof p?.specHash === "string" && Number.isFinite(p.at)) out.push(p);
    } catch {}
  }
  return out;
}
