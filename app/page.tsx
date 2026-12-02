"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { MarketRecord } from "@/lib/types";
import { ExtLink, StatusPill, splitName } from "@/components/shared";

type Row = MarketRecord & { price: number | null };
const order = { open: 0, held: 1, resolved: 2 };

const why = [
  { t: "Uniform LP losses", p: "pm-AMM is the AMM whose liquidity providers lose value at a uniform rate, whatever the price. Paradigm derived it for outcome tokens in November 2024." },
  { t: "Liquidity that withdraws over time", p: <>The dynamic form withdraws liquidity toward the deadline (<code className="mono">L_eff = L0·sqrt(T−t)</code>). On Predict, the withdrawn liquidity is released to LPs continuously.</> },
  { t: "2% fee on the USDC leg", p: "The swap fee is 2% on the USDC leg, split 50% protocol and 50% market creator." },
  { t: "YES↔NO swaps are free", p: "Swapping between YES and NO carries no fee." },
];

export default function Home() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(() => {
    setErr(false);
    setRows(null);
    fetch("/api/markets")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Row[]) => setRows(d.sort((a, b) => order[a.status] - order[b.status] || b.marketId - a.marketId)))
      .catch(() => setErr(true));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Prediction markets from any post</p>
          <h1>Any tweet becomes a tradable market in one click.</h1>
          <p>Paste a tweet or article. RuleCast drafts the rules, hashes them, and opens a market on Solana devnet.</p>
          <div className="hero__cta">
            <Link href="/new" className="btn btn--primary">Create a market</Link>
            <a href="#markets" className="btn btn--ghost">Browse markets</a>
          </div>
        </div>
        <div className="slip hero-slip" aria-hidden>
          <p>Will X happen by Friday?</p>
          <span className="mono muted">a3f9c10d2e44</span>
          <div className="prob__bar"><div className="prob__yes" style={{ width: "62%" }} /></div>
          <div className="prob__labels"><span>YES 62%</span><span>NO 38%</span></div>
        </div>
      </section>

      <section id="markets" aria-labelledby="markets-h">
        <h2 id="markets-h">Markets{rows ? ` (${rows.length})` : ""}</h2>
        {err ? (
          <div className="alert alert--error" role="alert">
            <span className="alert__title">Couldn&apos;t load markets.</span>
            The chain RPC may be rate-limited.
            <div><button className="btn btn--secondary" onClick={load}>Try again</button></div>
          </div>
        ) : rows && rows.length === 0 ? (
          <div className="slip empty">
            <p><strong>No markets yet.</strong></p>
            <p>Paste a tweet and open the first one.</p>
            <Link href="/new" className="btn btn--primary">Create a market</Link>
          </div>
        ) : (
          <ul className="market-list" aria-busy={!rows}>
            {!rows && [0, 1, 2, 3].map((i) => <li key={i} className="market-row"><div className="skeleton" style={{ height: 40 }} /></li>)}
            {rows?.map((m) => {
              const { title, hash } = splitName(m.name);
              return (
                <li key={m.marketId} className="market-row">
                  <div>
                    <Link href={`/m/${m.marketId}`} className="market-row__title">{title}</Link>
                    <div className="market-row__hash">sha {hash}</div>
                  </div>
                  <div className="market-row__meta">
                    <StatusPill status={m.status} verdict={m.verdict} />
                    <span className="market-row__price">{m.price == null ? <span className="muted">No price yet</span> : `YES ${Math.round(m.price * 100)}%`}</span>
                  </div>
                  <div className={`market-row__bar${m.price == null ? " market-row__bar--none" : ""}`} aria-hidden>
                    {m.price != null && <span style={{ width: `${m.price * 100}%` }} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="why-h">
        <p className="eyebrow">Under the hood</p>
        <h2 id="why-h">Why pm-AMM</h2>
        <div className="why">
          {why.map((w, i) => (
            <div key={w.t} className="why-item">
              <span className="mono">0{i + 1}</span>
              <h3>{w.t}</h3>
              <p>{w.p}</p>
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: "var(--s-4)" }}>
          Source: <ExtLink href="https://predict-pm-amm.dev/">Predict, a pm-AMM for prediction markets on Solana</ExtLink>, based on Moallemi &amp; Robinson,{" "}
          <ExtLink href="https://www.paradigm.xyz/writing/pm-amm">pm-AMM (Paradigm, Nov 2024)</ExtLink>.
        </p>
      </section>

      <div className="note">
        <p>
          Need devnet mock USDC? Use the faucet in the <ExtLink href="https://pm-amm-devnet.vercel.app">pm-AMM devnet app</ExtLink>.
        </p>
        <p>Your wallet must be set to devnet and needs a little devnet SOL for network fees.</p>
      </div>
    </>
  );
}
