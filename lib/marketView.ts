import { readAudit, type AuditEntry } from "./audit";
import { autoConfig, autoStatus, type AutoConfig } from "./autoResolve";
import { fetchMarketState } from "./pmamm";
import { LlmVerdictSchema } from "./resolver";
import { isAllowedSourceHost } from "./sources";
import { getMarket, getSpec, type MarketRecord } from "./store";
import type { MarketView } from "./types";

const CHAIN_TTL_MS = 10_000;

type Deps = {
  getMarket?: (id: number) => MarketRecord | null;
  getSpec?: (hash: string) => string | null;
  readAudit?: () => AuditEntry[];
  fetchChain?: (pda: string) => Promise<NonNullable<MarketView["chain"]>>;
  now?: () => number;
  cfg?: AutoConfig;
  isAllowed?: (url: string) => boolean;
};

const chainCache = new Map<number, { at: number; value: NonNullable<MarketView["chain"]> }>();

export function resetMarketViewCache() {
  chainCache.clear();
}

function parseMeasured(raw: string): MarketView["audit"][number]["measured"] {
  try {
    const m = JSON.parse(raw);
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
}

// Throws "spec missing" when the record exists but its spec file does not.
export async function getMarketView(id: number, deps: Deps = {}): Promise<MarketView | null> {
  const now = deps.now ?? Date.now;
  const record = (deps.getMarket ?? getMarket)(id);
  if (!record) return null;
  const specJson = (deps.getSpec ?? getSpec)(record.specHash);
  if (!specJson) throw new Error("spec missing");
  const spec = JSON.parse(specJson);

  let chain: MarketView["chain"] = null;
  const hit = chainCache.get(id);
  if (hit && now() - hit.at < CHAIN_TTL_MS) chain = hit.value;
  else {
    try {
      chain = await (deps.fetchChain ?? fetchMarketState)(record.marketPda);
      chainCache.set(id, { at: now(), value: chain });
    } catch {}
  }

  let audit: MarketView["audit"] = [];
  try {
    audit = (deps.readAudit ?? readAudit)().filter((e) => e.marketId === id).map((e) => {
      let quote: string | null = null;
      try {
        const p = LlmVerdictSchema.safeParse(JSON.parse(e.rawOutput));
        if (p.success) quote = p.data.quote;
      } catch {}
      const { kind, verdict, snapshotHash, txSig, fetchedAt, entryHash, error, model } = e;
      const measured = model === "deterministic" ? parseMeasured(e.rawOutput) : null;
      return { kind, verdict, quote, snapshotHash, txSig, fetchedAt, entryHash, ...(error ? { error } : {}), model, measured };
    });
  } catch {}

  return { record, spec, chain, auto: autoStatus(record, spec, deps.cfg ?? autoConfig(), deps.isAllowed ?? isAllowedSourceHost), audit };
}
