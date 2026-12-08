import { temporalIssue, type MarketSpec } from "./spec";
import { getSpec, listMarkets, type MarketRecord } from "./store";

type Deps = { list?: () => MarketRecord[]; getSpec?: (hash: string) => string | null };

// Most recent resolved market whose rules pass temporalIssue, else the newest open one that does.
// Only markets explicitly created by admin are eligible, so a public or legacy market can't take the hero slot.
export function pickFeatured(deps: Deps = {}): { record: MarketRecord; spec: MarketSpec } | null {
  const read = deps.getSpec ?? getSpec;
  const records = [...(deps.list ?? listMarkets)()].filter((r) => r.createdBy === "admin").sort((a, b) => b.marketId - a.marketId);
  for (const status of ["resolved", "open"] as const) {
    for (const record of records.filter((r) => r.status === status)) {
      try {
        const json = read(record.specHash);
        if (!json) continue;
        const spec: MarketSpec = JSON.parse(json);
        if (!temporalIssue(spec)) return { record, spec };
      } catch {}
    }
  }
  return null;
}
