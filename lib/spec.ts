import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical";
import { isAllowedSourceHost } from "./sources";
import { Template } from "./templates";

export { canonicalJson, buildName } from "./canonical";

// z.httpUrl() restricts the protocol to http/https (checked against zod 4.6.7 types).
// Stored specs are parsed without the allowlist so old markets stay readable; the resolver checks the host itself.
export const StoredSpec = z.strictObject({
  question: z.string().trim().min(1).max(200).refine((q) => q.isWellFormed(), "lone surrogate"),
  resolvesYesIf: z.string().min(1),
  resolvesNoIf: z.string().min(1),
  sourceUrl: z.httpUrl(),
  deadline: z.number().int().positive(),
  template: Template.optional(),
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

export type TemporalIssue = { field: "question" | "resolvesYesIf" | "resolvesNoIf"; message: string };

// The resolver reads one page fetched after the deadline, so rules about "before the deadline" or "at any point" are unanswerable.
const TEMPORAL = /\b(?:(?:by|before|prior to|until)\s+(?:the\s+)?deadline|at\s+any\s+(?:point|time)|at\s+some\s+point)\b/i;

export function temporalIssue(spec: Pick<MarketSpec, "question" | "resolvesYesIf" | "resolvesNoIf">): TemporalIssue | null {
  for (const field of ["question", "resolvesYesIf", "resolvesNoIf"] as const) {
    const m = TEMPORAL.exec(spec[field]);
    if (m) {
      return { field, message: `Rules are checked against one page fetched after the deadline. Replace "${m[0]}" with "as of the deadline".` };
    }
  }
  return null;
}

const REWRITABLE = /\b(?:by|before|prior to)\s+(?:the\s+)?deadline\b/gi;

// Draft-only: "at any point" style phrases change meaning, so they are left for temporalIssue to reject.
export function rewriteTemporal<T extends Pick<MarketSpec, "question" | "resolvesYesIf" | "resolvesNoIf">>(spec: T): T {
  return {
    ...spec,
    question: spec.question.replace(REWRITABLE, "as of the deadline"),
    resolvesYesIf: spec.resolvesYesIf.replace(REWRITABLE, "as of the deadline"),
    resolvesNoIf: spec.resolvesNoIf.replace(REWRITABLE, "as of the deadline"),
  };
}

export function canonicalize(spec: MarketSpec): string {
  // canonicalJson keeps undefined keys; drop them so legacy specs hash as before
  return canonicalJson(Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined)));
}

export function hashSpec(spec: MarketSpec): string {
  return createHash("sha256").update(canonicalize(spec), "utf8").digest("hex");
}
