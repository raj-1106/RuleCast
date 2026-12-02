"use client";
import { useEffect, useState } from "react";
import { explorerAddr, explorerTx } from "@/lib/constants";
import type { MarketStats } from "@/lib/types";
import { ExtLink, short, usdc } from "./shared";

const dirText = { usdcToYes: "Buy YES", usdcToNo: "Buy NO", yesToUsdc: "Sell YES", noToUsdc: "Sell NO", yesToNo: "Swap YES to NO", noToYes: "Swap NO to YES" } as const;

export default function StatsPanel({ marketId, refreshKey }: { marketId: number; refreshKey: number }) {
  const [s, setS] = useState<MarketStats | null>(null);
  const [err, setErr] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetch(`/api/markets/${marketId}/stats`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: MarketStats) => live && (setS(d), setErr(false)))
      .catch(() => live && setErr(true))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [marketId, refreshKey, tick]);

  const v = (n: string | number | undefined) => (s ? n : "--");
  return (
    <section aria-labelledby="stats-h" aria-busy={loading}>
      <p className="eyebrow">On-chain, devnet</p>
      <h2 id="stats-h">Market stats</h2>
      {err && (
        <div className="alert alert--warn" role="alert">
          On-chain stats unavailable (devnet RPC is rate-limited). Try again shortly.
          <div><button className="link-btn" onClick={() => setTick(tick + 1)} disabled={loading}>Try again</button></div>
        </div>
      )}
      <div className="stats">
        <div className="stat"><div className="stat__label">Traders</div><div className="stat__value">{v(s?.uniqueWallets)}</div><div className="stat__unit">traders other than the creator</div></div>
        <div className="stat"><div className="stat__label">Trades</div><div className="stat__value">{v(s?.trades)}</div></div>
        <div className="stat"><div className="stat__label">Volume</div><div className="stat__value">{s ? usdc(s.volumeMicro) : "--"}</div><div className="stat__unit">USDC</div></div>
        <div className="stat"><div className="stat__label">Fees</div><div className="stat__value">{s ? usdc(s.feesMicro) : "--"}</div><div className="stat__unit">Fees (2% of USDC leg, est.)</div></div>
      </div>
      {s && (
        <p className="stats__note">
          {s.truncated ? `Based on the last ${s.scanned} transactions; older activity is not counted.` : `Based on all ${s.scanned} transactions.`} Updated <time dateTime={new Date(s.cachedAt).toISOString()}>{new Date(s.cachedAt).toLocaleTimeString()}</time>.
        </p>
      )}
      {s && s.recent.length === 0 && <p className="empty">No trades yet. Be the first. <a href="#trade">Place a trade</a></p>}
      {s && s.recent.length > 0 && (
        <ol className="trades" aria-label="Recent trades">
          {s.recent.slice(0, 10).map((t) => (
            <li key={t.sig} className="trade-row">
              <strong>{dirText[t.dir]}</strong>
              <span className="num">{usdc(t.usdcMicro)} USDC</span>
              <ExtLink href={explorerAddr(t.wallet)}><span className="mono">{short(t.wallet)}</span></ExtLink>
              {t.blockTime && <time dateTime={new Date(t.blockTime * 1000).toISOString()}>{new Date(t.blockTime * 1000).toLocaleString()}</time>}
              <ExtLink href={explorerTx(t.sig)}>Tx</ExtLink>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
