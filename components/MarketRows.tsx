"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { MarketRecord } from "@/lib/types";
import { StatusPill, splitName } from "@/components/shared";

type Row = MarketRecord & { price: number | null };
const order = { open: 0, held: 1, resolved: 2 };

export default function MarketRows({ limit, compact }: { limit?: number; compact?: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState(false);
  const [tick, setTick] = useState(0);

  const retry = useCallback(() => {
    setErr(false);
    setRows(null);
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let live = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    fetch("/api/markets", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: unknown) => {
        if (!live) return;
        if (!Array.isArray(d)) throw new Error("bad body");
        setErr(false);
        setRows((d as Row[]).sort((a, b) => order[a.status] - order[b.status] || b.marketId - a.marketId));
      })
      .catch(() => {
        if (live) setErr(true);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [tick]);

  const body = err ? (
    <div className={compact ? "preview__state" : undefined}>
      <div className="alert alert--error" role="alert">
        <span className="alert__title">Couldn&apos;t load markets.</span>
        The devnet RPC may be rate-limited.
        <div><button className="btn btn--secondary" onClick={retry}>Try again</button></div>
      </div>
    </div>
  ) : rows && rows.length === 0 ? (
    <div className={compact ? "preview__state" : undefined}>
      <div className="slip empty">
        <p><strong>No markets yet.</strong></p>
        <p>Paste a tweet and open the first one.</p>
        <Link href="/new" className="btn btn--primary">Create a market</Link>
      </div>
    </div>
  ) : !rows ? (
    <>
      <ul className="market-list" aria-busy="true">
        {Array.from({ length: compact ? 3 : 4 }, (_, i) => (
          <li key={i} className="market-row">
            <div>
              <div className="skeleton" style={{ height: 20, width: "70%" }} />
              <div className="skeleton" style={{ height: 12, width: "35%", marginTop: 8 }} />
            </div>
          </li>
        ))}
      </ul>
    </>
  ) : (
    <ul className="market-list">
      {(limit ? rows.slice(0, limit) : rows).map((m) => {
        const { title, hash } = splitName(m.name);
        return (
          <li key={m.marketId} className="market-row">
            <div>
              <Link href={`/m/${m.marketId}`} className="market-row__title" title={title}>{title}</Link>
              <div className="market-row__hash">sha {hash}</div>
            </div>
            <div className="market-row__meta">
              <StatusPill status={m.status} verdict={m.verdict} />
              <span className="market-row__price">{m.status === "resolved" && m.verdict ? `Resolved ${m.verdict}` : m.price == null ? <span className="muted">No price yet</span> : `YES ${Math.round(m.price * 100)}%`}</span>
            </div>
            <div className={`market-row__bar${m.price == null || m.status === "resolved" ? " market-row__bar--none" : ""}`} aria-hidden>
              {m.price != null && m.status !== "resolved" && <span style={{ width: `${m.price * 100}%` }} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
  const shown = rows ? (limit ? Math.min(limit, rows.length) : rows.length) : 0;
  const status = err ? "" : !rows ? "Loading markets" : shown === 0 ? "No markets yet" : `${shown} ${shown === 1 ? "market" : "markets"} loaded`;
  return (
    <>
      <p className="sr-only" role="status">{status}</p>
      {body}
    </>
  );
}
