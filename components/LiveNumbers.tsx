"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { GlobalStats } from "@/lib/globalStats";
import { usdc } from "@/components/shared";

export default function LiveNumbers({ initial }: { initial?: GlobalStats }) {
  const [s, setS] = useState<GlobalStats | null>(initial ?? null);
  useEffect(() => {
    let live = true;
    fetch("/api/stats")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: GlobalStats) => live && setS(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!s || !(s.trades > 0)) return null;
  return (
    <section aria-labelledby="live-num-h">
      <h2 id="live-num-h" className="sr-only">Devnet activity</h2>
      <div className="stats">
        <div className="stat"><div className="stat__label">Markets</div><div className="stat__value" suppressHydrationWarning>{s.markets.total.toLocaleString()}</div></div>
        <div className="stat"><div className="stat__label">Trades</div><div className="stat__value" suppressHydrationWarning>{s.trades.toLocaleString()}</div></div>
        <div className="stat"><div className="stat__label">Test wallets</div><div className="stat__value" suppressHydrationWarning>{s.uniqueWallets.toLocaleString()}</div></div>
        <div className="stat"><div className="stat__label">Volume</div><div className="stat__value" suppressHydrationWarning>{usdc(s.volumeMicro)}</div><div className="stat__unit">mUSDC</div></div>
      </div>
      <div className="section-head">
        <p className="stats__note">Devnet, mock USDC. Counts are approximate.</p>
        <Link href="/stats">See stats<span aria-hidden> →</span></Link>
      </div>
    </section>
  );
}
