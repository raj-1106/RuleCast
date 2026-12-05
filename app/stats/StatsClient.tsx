"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { GlobalStats } from "@/lib/globalStats";
import { short, usdc } from "@/components/shared";

const n = (v: number) => v.toLocaleString();
const mk = (c: number) => `${c} ${c === 1 ? "market" : "markets"}`;

function Stat({ label, value, unit }: { label: string; value?: string | null; unit?: string }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className="stat__value" suppressHydrationWarning>{value ?? "--"}</div>
      {unit && <div className="stat__unit">{unit}</div>}
    </div>
  );
}

export default function Stats({ initial }: { initial?: GlobalStats }) {
  const [s, setS] = useState<GlobalStats | null>(initial ?? null);
  const [loading, setLoading] = useState(!initial);
  const [failed, setFailed] = useState(false);
  const [refreshed, setRefreshed] = useState(false);

  const load = useCallback((manual = false) => {
    setLoading(true);
    setFailed(false);
    setRefreshed(false);
    fetch("/api/stats")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: GlobalStats) => (setS(d), setRefreshed(manual)))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!initial) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const empty = !!s && !failed && s.trades === 0;
  const unreadable = empty && s.failedMarkets > 0;

  return (
    <>
      <h1 style={{ fontSize: "var(--fs-2xl)", marginBottom: "var(--s-3)" }}>Stats</h1>
      <p>Activity across RuleCast markets on Solana devnet. Mock USDC, no real funds.</p>

      {failed ? (
        <div className="alert alert--error" role="alert">
          <span className="alert__title">Couldn&apos;t load stats.</span>
          The stats service didn&apos;t respond. This does not affect your markets or funds.{" "}
          <button className="btn btn--secondary" onClick={() => load(true)}>Try again</button>
        </div>
      ) : (
        <>
          {s && s.failedMarkets > 0 && (
            <div className="alert alert--warn" role="status">{mk(s.failedMarkets)} couldn&apos;t be read, so totals may be low.</div>
          )}
          {empty ? (
            <div className="empty">
              {unreadable ? (
                <p>Couldn&apos;t read trades from the chain right now. Totals may be missing; try again shortly.</p>
              ) : (
                <>
                  <h2>No trades yet</h2>
                  <p>Nobody has traded on devnet yet. Be the first.</p>
                </>
              )}
              <Link href="/markets" className="btn btn--primary">Browse markets</Link>
            </div>
          ) : (
            <section aria-labelledby="hl-h" aria-busy={loading && !s}>
              <h2 id="hl-h" className="sr-only">Headline numbers</h2>
              <div className="stats">
                <Stat label="Unique wallets" value={s && n(s.uniqueWallets)} unit="excl. market creator" />
                <Stat label="Trades" value={s && n(s.trades)} />
                <Stat label="Volume" value={s && usdc(s.volumeMicro)} unit="mUSDC" />
                <Stat label="Fees (approx.)" value={s && `≈ ${usdc(s.feesMicro)}`} unit="mUSDC, approx." />
              </div>
            </section>
          )}

          <section aria-labelledby="mk-h" aria-busy={loading && !s}>
            <h2 id="mk-h">Markets</h2>
            <div className="stats">
              <Stat label="Total" value={s && n(s.markets.total)} />
              <Stat label="Open" value={s && n(s.markets.open)} />
              <Stat label="Held" value={s && n(s.markets.held)} unit="Under review" />
              <Stat label="Resolved" value={s && n(s.markets.resolved)} />
            </div>
          </section>

          {s && s.leaders.length > 0 && (
            <section aria-labelledby="lb-h">
              <h2 id="lb-h">Leaderboard</h2>
              <div className="table-wrap">
                <table className="table">
                  <caption className="muted">Top traders, recent activity (newest 30 markets, last 100 signatures each), devnet</caption>
                  <thead>
                    <tr>
                      <th scope="col">Wallet</th>
                      <th scope="col">Trades</th>
                      <th scope="col">Volume (mUSDC)</th>
                      <th scope="col">Markets</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.leaders.slice(0, 10).map((l) => (
                      <tr key={l.wallet}>
                        <th scope="row" className="mono" title={l.wallet}>{short(l.wallet)}</th>
                        <td>{n(l.trades)}</td>
                        <td>{usdc(l.volumeMicro)}</td>
                        <td>{n(l.markets)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <div className="note note--flush">
            <ul className="muted">
              <li>Devnet, mock USDC (mUSDC). No real funds.</li>
              {s && (
                <>
                  <li>Fees ≈ 2% of the USDC leg (approximate).</li>
                  <li>
                    Counts use each market&apos;s last 100 signatures.
                    {s.truncatedMarkets > 0 && ` ${mk(s.truncatedMarkets)} hit that limit, so ${s.truncatedMarkets === 1 ? "its counts are a lower bound" : "their counts are lower bounds"}.`}
                  </li>
                  <li>Unique wallets exclude the market creator.</li>
                  {s.markets.total > s.markets.scanned && <li>Newest {s.markets.scanned} markets scanned ({s.markets.total} total).</li>}
                </>
              )}
            </ul>
            {s && (
              <p className="muted">
                Updated <time suppressHydrationWarning dateTime={new Date(s.cachedAt).toISOString()}>{new Date(s.cachedAt).toLocaleTimeString()}</time>{" "}
                <button className="link-btn" onClick={() => load(true)} disabled={loading}>Refresh</button>
                <span role="status" className="sr-only">{refreshed ? "Updated just now" : ""}</span>
              </p>
            )}
          </div>
          <p><Link href="/markets">Browse markets</Link></p>
        </>
      )}
    </>
  );
}
