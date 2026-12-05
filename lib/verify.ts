import { sha256Hex } from "./canonical";
import { findQuote } from "./snapshotText";
import type { Measurement } from "./templates";

export async function checkSnapshot(bytes: Uint8Array, expectedHash: string): Promise<boolean> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  const hex = Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
  return hex === expectedHash.toLowerCase();
}

export async function checkSpec(text: string, specHash: string): Promise<boolean> {
  return (await sha256Hex(text)) === specHash.toLowerCase();
}

export const nameSuffix = (specHash: string): string => `|${specHash.slice(0, 12)}`;

/** entryHashes of audit lines belonging to this market; unparseable lines are skipped. */
export function entriesForMarket(lines: string[], marketId: number): string[] {
  const out: string[] = [];
  for (const l of lines) {
    try {
      const e = JSON.parse(l);
      if (e && e.marketId === marketId && typeof e.entryHash === "string") out.push(e.entryHash);
    } catch {}
  }
  return out;
}

export type LogEntry = {
  kind?: string;
  marketId: number;
  snapshotHash?: string;
  specHash?: string;
  model?: string;
  rawOutput?: string;
  verdict?: string;
  entryHash: string;
};

/** Parsed audit lines belonging to this market, in log order; unparseable lines are skipped. */
export function marketEntriesFromLog(lines: string[], marketId: number): LogEntry[] {
  const out: LogEntry[] = [];
  for (const l of lines) {
    try {
      const e = JSON.parse(l);
      if (e && e.marketId === marketId && typeof e.entryHash === "string") out.push(e);
    } catch {}
  }
  return out;
}

export function latestVerdict(entries: LogEntry[]): LogEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].kind === "verdict") return entries[i];
  return null;
}

function parseObject(raw: string | undefined): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw ?? "");
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** The LLM's quote, from rawOutput; null for deterministic entries or anything unparseable. */
export function quoteFromEntry(e: LogEntry): string | null {
  if (e.model === "deterministic") return null;
  const q = parseObject(e.rawOutput)?.quote;
  return typeof q === "string" && q ? q : null;
}

/** The template measurement, from rawOutput of a deterministic entry. */
export function measuredFromEntry(e: LogEntry): Measurement | null {
  return e.model === "deterministic" ? (parseObject(e.rawOutput) as Measurement | null) : null;
}

/** Both directions: view entries absent from the log, and log entries absent from the view. */
export function compareViewToLog(viewEntryHashes: string[], logEntryHashes: string[]): { ok: boolean; notInLog: string[]; notInView: string[] } {
  const log = new Set(logEntryHashes);
  const view = new Set(viewEntryHashes);
  const notInLog = viewEntryHashes.filter((h) => !log.has(h));
  const notInView = logEntryHashes.filter((h) => !view.has(h));
  return { ok: notInLog.length === 0 && notInView.length === 0, notInLog, notInView };
}

export type Anchor = { headHash: string; entryCount: number; marketId: number; signature: string; at: string | number };

/** Compare the newest anchor that fits inside the verified log with the log's own entry at that position. */
export function checkAnchor(lines: string[], anchors: Anchor[]): { status: "none" | "pass" | "fail"; anchor?: Anchor } {
  if (anchors.length === 0) return { status: "none" };
  const fits = anchors.filter((a) => Number.isInteger(a.entryCount) && a.entryCount <= lines.length);
  if (fits.length === 0) return { status: "fail" };
  const anchor = fits.reduce((a, b) => (b.entryCount > a.entryCount ? b : a));
  let hash: unknown;
  try {
    hash = anchor.entryCount >= 1 ? JSON.parse(lines[anchor.entryCount - 1])?.entryHash : undefined;
  } catch {}
  return { status: hash === anchor.headHash ? "pass" : "fail", anchor };
}

export function highlight(text: string, quote: string): { before: string; match: string; after: string } | null {
  const r = findQuote(text, quote);
  return r ? { before: text.slice(0, r.start), match: text.slice(r.start, r.end), after: text.slice(r.end) } : null;
}
