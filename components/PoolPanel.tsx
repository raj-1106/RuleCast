"use client";
import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import { PROGRAM_ID, USDC_MINT } from "@/lib/constants";
import { poolView } from "@/lib/pool";
import type { MarketView } from "@/lib/types";

const SAMPLE_MICRO = 10_000_000;
const n = (v: number, dp = 2) => v.toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });

export default function PoolPanel({ view, refreshKey }: { view: MarketView; refreshKey: number }) {
  const { connection } = useConnection();
  const [m, setM] = useState<MarketAccount | null>(null);
  const [err, setErr] = useState(false);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    let live = true;
    setErr(false);
    import("@pm-amm/sdk")
      .then(({ PmAmmClient }) => PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT).fetchMarket(new PublicKey(view.record.marketPda)))
      .then((a) => live && (a ? setM(a) : setErr(true)))
      .catch(() => live && setErr(true));
    return () => {
      live = false;
    };
  }, [connection, view.record.marketPda, refreshKey, tick]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000);
    return () => clearInterval(t);
  }, []);

  const v = m ? poolView(m, now, SAMPLE_MICRO) : null;
  return (
    <section className="slip" aria-labelledby="pool-h" aria-busy={!m && !err}>
      <h2 id="pool-h">Pool <small className="muted">Mock USDC, devnet</small></h2>
      {err && (
        <div className="alert alert--warn" role="alert">
          Couldn&apos;t read the pool (devnet RPC may be rate-limited). <button className="link-btn" onClick={() => setTick(tick + 1)}>Try again</button>
        </div>
      )}
      {!m && !err && <div className="skeleton" style={{ height: 120 }} />}
      {v && (
        <>
          <dl className="ledger">
            <div className="ledger__row"><dt>YES reserve</dt><dd>{n(v.x / 1e6)} YES</dd></div>
            <div className="ledger__row"><dt>NO reserve</dt><dd>{n(v.y / 1e6)} NO</dd></div>
            <div className="ledger__row"><dt>Implied YES price</dt><dd>{n(v.price, 4)} USDC</dd></div>
            <div className="ledger__row"><dt>Effective liquidity now</dt><dd>{n(v.lEff / 1e6)} USDC</dd></div>
            <div className="ledger__row"><dt>Share of starting liquidity</dt><dd>{n(v.lEffPct, 1)}%</dd></div>
            <div className="ledger__row"><dt>Total LP shares</dt><dd>{n(v.totalShares / 1e6)}</dd></div>
            <div className="ledger__row"><dt>Price impact of a {n(SAMPLE_MICRO / 1e6, 0)} USDC YES buy</dt><dd>{n(v.impactPct)}%</dd></div>
          </dl>
          <p className="muted">Effective liquidity shrinks as the deadline nears (it scales with the square root of time left), so the same trade moves the price more later. Reserves and liquidity are shown in 6-decimal units divided by 1,000,000. Read from the chain; the impact figure is an estimate that includes the 2% fee.</p>
        </>
      )}
    </section>
  );
}
