import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical";
import { isAllowedSourceHost } from "./sources";

export { canonicalJson, buildName } from "./canonical";

// z.httpUrl() restricts the protocol to http/https (checked against zod 4.6.7 types).
// Stored specs are parsed without the allowlist so old markets stay readable; the resolver checks the host itself.
export const StoredSpec = z.strictObject({
  question: z.string().trim().min(1).max(200).refine((q) => q.isWellFormed(), "lone surrogate"),
  resolvesYesIf: z.string().min(1),
  resolvesNoIf: z.string().min(1),
  sourceUrl: z.httpUrl(),
  deadline: z.number().int().positive(),
});

// New specs must use an allowed source host (env read at call time).
export const MarketSpec = StoredSpec.extend({
  sourceUrl: z.httpUrl().refine((u) => isAllowedSourceHost(u), "source host not allowed"),
});
export type MarketSpec = z.infer<typeof MarketSpec>;

// Matches the 330s minimum market duration in createMarket plus a 30s margin (and the UI's 6-minute minimum).
export const MIN_DEADLINE_LEAD_SEC = 360;

// New specs only: stored specs are not checked, they are past their creation time by design.
export function deadlineIssue(deadline: number, nowSec: number): string | null {
  return deadline >= nowSec + MIN_DEADLINE_LEAD_SEC
    ? null
    : `deadline must be a future unix timestamp at least ${MIN_DEADLINE_LEAD_SEC}s from now (now is ${nowSec})`;
}

export function canonicalize(spec: MarketSpec): string {
  return canonicalJson(spec);
}

export function hashSpec(spec: MarketSpec): string {
  return createHash("sha256").update(canonicalize(spec), "utf8").digest("hex");
}
