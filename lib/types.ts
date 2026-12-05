import type { MarketSpec } from "./spec";
import type { MarketRecord } from "./store";
import type { Measurement } from "./templates";

export type { MarketRecord, MarketSpec };
export type { MarketStats, ParsedSwap } from "./stats";

export type AutoStatus = { enabled: boolean; nextAttemptAt: number | null; lastAttemptAt: number | null; attempts: number; maxAttempts: number; deterministic: boolean };

export type MarketView = {
  record: MarketRecord;
  spec: MarketSpec;
  chain: { price: number; endTs: number; resolved: boolean; winningSide: number; authority: string } | null;
  auto?: AutoStatus;
  audit: {
    kind: "verdict" | "tx";
    verdict: string;
    quote: string | null;
    snapshotHash: string;
    txSig: string | null;
    fetchedAt: string;
    entryHash: string;
    error?: string;
    model?: string;
    measured?: Measurement | null;
  }[];
};
