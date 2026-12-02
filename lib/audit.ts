import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { canonicalJson } from "./spec";
import { dataDir } from "./store";

export type AuditEntry = {
  kind: "verdict" | "tx";
  marketId: number;
  specHash: string;
  sourceUrl: string;
  snapshotHash: string;
  fetchedAt: string;
  model: string;
  promptHash: string;
  rawOutput: string;
  verdict: "YES" | "NO" | "UNCLEAR" | "HOLD";
  txSig: string | null;
  error?: string;
  prevEntryHash: string;
  entryHash: string;
};

const GENESIS = "0".repeat(64);

export function auditFile(): string {
  return path.join(/*turbopackIgnore: true*/ dataDir(), "audit.jsonl");
}

const hashEntry = (e: Omit<AuditEntry, "entryHash">) => createHash("sha256").update(canonicalJson(e), "utf8").digest("hex");

function lines(file: string): string[] {
  try {
    return fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch (e: any) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

export function readAudit(file = auditFile()): AuditEntry[] {
  return lines(file).map((l) => JSON.parse(l));
}

export function appendAudit(e: Omit<AuditEntry, "prevEntryHash" | "entryHash">, file = auditFile()): AuditEntry {
  const last = lines(file).at(-1);
  const prevEntryHash = last ? (JSON.parse(last) as AuditEntry).entryHash : GENESIS;
  const body = { ...e, prevEntryHash };
  const entry: AuditEntry = { ...body, entryHash: hashEntry(body) };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
  return entry;
}

export function verifyChain(ls: string[]): { ok: true } | { ok: false; line: number; reason: string } {
  let prev = GENESIS;
  for (let i = 0; i < ls.length; i++) {
    let e: AuditEntry;
    try {
      e = JSON.parse(ls[i]);
    } catch {
      return { ok: false, line: i + 1, reason: "invalid JSON" };
    }
    if (!e || typeof e !== "object") return { ok: false, line: i + 1, reason: "invalid JSON" };
    const { entryHash, ...rest } = e;
    if (hashEntry(rest) !== entryHash) return { ok: false, line: i + 1, reason: "entryHash mismatch" };
    if (e.prevEntryHash !== prev) return { ok: false, line: i + 1, reason: "prevEntryHash mismatch" };
    prev = entryHash;
  }
  return { ok: true };
}
