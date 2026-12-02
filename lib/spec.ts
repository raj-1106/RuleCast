import { createHash } from "node:crypto";
import { z } from "zod";

// z.httpUrl() restricts the protocol to http/https (checked against zod 4.6.7 types).
export const MarketSpec = z.strictObject({
  question: z.string().trim().min(1).max(200).refine((q) => q.isWellFormed(), "lone surrogate"),
  resolvesYesIf: z.string().min(1),
  resolvesNoIf: z.string().min(1),
  sourceUrl: z.httpUrl(),
  deadline: z.number().int().positive(),
});
export type MarketSpec = z.infer<typeof MarketSpec>;

export function canonicalJson(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.normalize("NFC"));
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).map((k) => k.normalize("NFC")).sort();
    const src = new Map(Object.keys(o).map((k) => [k.normalize("NFC"), o[k]]));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(src.get(k))}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

export function canonicalize(spec: MarketSpec): string {
  return canonicalJson(spec);
}

export function hashSpec(spec: MarketSpec): string {
  return createHash("sha256").update(canonicalize(spec), "utf8").digest("hex");
}

// On-chain name limit is 64 bytes: "<question>|<12 hex>" -> question gets 51 bytes.
export function buildName(question: string, hash: string): string {
  if (!question.isWellFormed()) throw new Error("question contains a lone surrogate");
  const suffix = `|${hash.slice(0, 12)}`;
  const max = 64 - Buffer.byteLength(suffix);
  let out = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(question)) {
    if (Buffer.byteLength(out + segment) > max) break;
    out += segment;
  }
  return out.trimEnd() + suffix;
}
