import type { MarketSpec } from "./spec";
import type { MarketRecord } from "./store";

export type { MarketRecord, MarketSpec };
export type { MarketStats, ParsedSwap } from "./stats";

export type MarketView = {
  record: MarketRecord;
  spec: MarketSpec;
  chain: { price: number; endTs: number; resolved: boolean; winningSide: number; authority: string } | null;
  audit: {
    kind: "verdict" | "tx";
    verdict: string;
    quote: string | null;
    snapshotHash: string;
    txSig: string | null;
    fetchedAt: string;
    entryHash: string;
    error?: string;
  }[];
};
