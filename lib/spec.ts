import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical";

export { canonicalJson, buildName } from "./canonical";

// z.httpUrl() restricts the protocol to http/https (checked against zod 4.6.7 types).
export const MarketSpec = z.strictObject({
  question: z.string().trim().min(1).max(200).refine((q) => q.isWellFormed(), "lone surrogate"),
  resolvesYesIf: z.string().min(1),
  resolvesNoIf: z.string().min(1),
  sourceUrl: z.httpUrl(),
  deadline: z.number().int().positive(),
});
export type MarketSpec = z.infer<typeof MarketSpec>;

export function canonicalize(spec: MarketSpec): string {
  return canonicalJson(spec);
}

export function hashSpec(spec: MarketSpec): string {
  return createHash("sha256").update(canonicalize(spec), "utf8").digest("hex");
}
