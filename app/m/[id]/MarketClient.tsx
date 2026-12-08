"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { explorerTx } from "@/lib/constants";
import { sha256Hex } from "@/lib/canonical";
import { heldExplanation, statusLine } from "@/lib/marketTime";
import type { MarketView } from "@/lib/types";
import type { AnchorRecord } from "@/lib/anchor";
import { ExtLink, StatusPill, short, splitName } from "@/components/shared";
import StatsPanel from "@/components/StatsPanel";
import TradePanel from "@/components/TradePanel";
import PoolPanel from "@/components/PoolPanel";
import LiquidityPanel from "@/components/LiquidityPanel";
import ResolvePanel from "@/components/ResolvePanel";
import VerifyPanel from "@/components/VerifyPanel";
import ShareButton from "@/components/ShareButton";

type Verify = { s: "idle" | "checking" | "err" } | { s: "ok" | "bad"; computed: string };

export default function MarketClient({ marketId, initial }: { marketId: number; initial?: MarketView }) {
  const [view, setView] = useState<MarketView | null>(initial ?? null);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [statsKey, setStatsKey] = useState(0);
  const [ver, setVer] = useState<Verify>({ s: "idle" });
  const [resolveNote, setResolveNote] = useState<{ side: "yes" | "no"; txSig: string | null } | null>(null);
  const [anchor, setAnchor] = useState<AnchorRecord | null>(null);
  const [mounted, setMounted] = useState(false);
  const noteFocused = useRef(false);

  const load = useCallback(() => {
    setErr("");
    fetch(`/api/markets/${marketId}`)
      .then(async (r) => (r.ok ? setView(await r.json()) : setErr(r.status === 404 ? "Market not found." : "Couldn't load this market.")))
      .catch(() => setErr("Couldn't load this market."));
  }, [marketId]);
  useEffect(() => {
    if (!initial) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  useEffect(() => {
    let live = true;
    fetch("/api/audit/anchors")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { anchors: AnchorRecord[] }) => {
        const mine = d.anchors.filter((a) => a.marketId === marketId).sort((a, b) => a.at.localeCompare(b.at));
        if (live) setAnchor(mine[mine.length - 1] ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [marketId]);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const resolvedNow = view?.record.status === "resolved";
  const polling = !!view && view.record.status !== "resolved" && !!view.auto?.enabled && now >= view.spec.deadline;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [polling, load]);
  useEffect(() => {
    if (resolveNote && resolvedNow && !noteFocused.current) {
      noteFocused.current = true;
      document.getElementById("res-h")?.focus();
    }
  }, [resolveNote, resolvedNow]);

  if (err && !view)
    return (
      <div className="empty">
        <h1>{err}</h1>
        <p><Link href="/markets" className="btn btn--primary">Back to markets</Link> <button className="btn btn--secondary" onClick={load}>Retry</button></p>
      </div>
    );
  if (!view)
    return (
      <div aria-busy="true">
        <div className="skeleton" style={{ height: 64, marginBottom: 24 }} />
        <div className="skeleton" style={{ height: 160 }} />
      </div>
    );

  const { record, spec, chain, audit } = view;
  const price = chain?.price ?? null;
  const yes = price == null ? null : Math.round(price * 100);
  const { title } = splitName(record.name);
  const host = (() => {
    try {
      return new URL(spec.sourceUrl).hostname;
    } catch {
      return spec.sourceUrl;
    }
  })();
  const verdictEntry = [...audit].reverse().find((e) => e.kind === "verdict");
  const held = heldExplanation({ auto: view.auto, resolveAttempts: record.resolveAttempts ?? 0 });
  const txEntry = [...audit].reverse().find((e) => e.kind === "tx" && e.txSig);

  async function verify() {
    setVer({ s: "checking" });
    try {
      const r = await fetch(`/specs/${record.specHash}.json`);
      if (!r.ok) throw new Error();
      const computed = await sha256Hex(await r.text());
      setVer({ s: computed === record.specHash && record.name.endsWith(`|${record.specHash.slice(0, 12)}`) ? "ok" : "bad", computed });
    } catch {
      setVer({ s: "err" });
    }
  }

  return (
    <>
      {!chain && (
        <div className="alert alert--warn" role="alert">
          <span className="alert__title">Couldn&apos;t read the chain.</span>
          Prices and trade limits may be out of date. <button className="link-btn" onClick={load}>Retry</button>
        </div>
      )}
      <div className="market-grid">
        <header className="market-head">
          <Link href="/markets" className="back-link">← Markets</Link>
          <div><StatusPill status={record.status} verdict={record.verdict} /></div>
          <h1>{spec.question || title}</h1>
          <p className="muted" aria-live="off" suppressHydrationWarning>
            <time suppressHydrationWarning dateTime={new Date(spec.deadline * 1000).toISOString()}>{statusLine({ status: record.status, resolvedSide: record.verdict ?? null, deadline: spec.deadline, now, auto: view.auto, resolvedAt: verdictEntry ? Math.floor(Date.parse(verdictEntry.fetchedAt) / 1000) || null : null })}</time>{" "}
            {record.status === "resolved" ? `(deadline was ${new Date(spec.deadline * 1000).toLocaleString()})` : `(${new Date(spec.deadline * 1000).toLocaleString()}, your time)`}
          </p>
          {view.auto && view.auto.attempts > 0 && record.status !== "resolved" && (
            <p className="muted">
              Last attempt {view.auto.lastAttemptAt ? <time suppressHydrationWarning dateTime={new Date(view.auto.lastAttemptAt * 1000).toISOString()}>{new Date(view.auto.lastAttemptAt * 1000).toLocaleTimeString()}</time> : "--"} · attempts used: {view.auto.attempts} (up to {view.auto.maxAttempts} automatic, 3 in total)
            </p>
          )}
          <p className="muted mono">#{record.marketId} · {record.specHash.slice(0, 12)}</p>
        </header>

        <section className="prob" aria-label="Probability">
          {record.status === "resolved" && record.verdict ? (
            <>
              <div className="prob__num">{record.verdict}</div>
              <p className="prob__caption">Resolved {record.verdict}. Winners can claim.</p>
            </>
          ) : (
            <>
              <div className="prob__num">{yes ?? "--"}{yes != null && <small>%</small>}</div>
              <p className="prob__caption">{yes == null ? "Price unavailable right now." : "chance YES, implied by the pm-AMM price"}</p>
            </>
          )}
          {yes != null && record.status !== "resolved" && (
            <>
              <div className="prob__bar" role="img" aria-label={`YES ${yes} cents, NO ${100 - yes} cents`}><div className="prob__yes" style={{ width: `${yes}%` }} /></div>
              <div className="prob__labels"><span>YES {price!.toFixed(2)} USDC</span><span>NO {(1 - price!).toFixed(2)} USDC</span></div>
            </>
          )}
        </section>

        <TradePanel view={view} onTraded={() => (load(), setStatsKey((k) => k + 1))} />

        <PoolPanel view={view} refreshKey={statsKey} />

        {record.status === "open" && <LiquidityPanel view={view} onDeposited={() => (load(), setStatsKey((k) => k + 1))} />}

        <section className="slip rules" aria-labelledby="rules-h">
          <h2 id="rules-h">Rules</h2>
          <div className="criteria criteria--yes"><b>Resolves YES if</b><p>{spec.resolvesYesIf}</p></div>
          <div className="criteria criteria--no"><b>Resolves NO if</b><p>{spec.resolvesNoIf}</p></div>
          <hr />
          <dl>
            <dt>Source</dt><dd><ExtLink href={spec.sourceUrl} title={spec.sourceUrl}>{host}</ExtLink></dd>
            <dt>Spec</dt><dd><a href={`/specs/${record.specHash}.json`} target="_blank" rel="noopener noreferrer">/specs/{short(record.specHash, 6)}.json<span className="sr-only"> (opens in new tab)</span></a></dd>
            <dt>Spec hash (sha256)</dt><dd><span className="hash">{record.specHash}</span></dd>
          </dl>
          <p style={{ marginTop: "var(--s-3)" }}>
            <button className="btn btn--secondary" onClick={verify} disabled={ver.s === "checking"} aria-busy={ver.s === "checking"}>{ver.s === "checking" ? "Checking..." : "Verify spec hash"}</button>
          </p>
          <div className={`verify ${ver.s === "ok" ? "verify--ok" : ver.s === "bad" || ver.s === "err" ? "verify--bad" : ""}`} role="status">
            {ver.s === "ok" && `✓ Match. The spec file hashes to ${short(ver.computed, 6)} (sha256), same as the hash in the market name.`}
            {ver.s === "bad" && (<>✕ Mismatch. Do not trust this spec.<span className="hash">computed {ver.computed}</span><span className="hash">expected {record.specHash}</span></>)}
            {ver.s === "err" && "✕ Couldn't fetch the spec file. Try again."}
          </div>
          <p className="muted">Runs in your browser: fetches the spec file, hashes it, compares to the hash in the market name.</p>
          {anchor && record.status === "open" && (
            <p className="muted">
              <span className="verify--ok">✓ Audit head anchored on Solana.</span> <ExtLink href={explorerTx(anchor.signature)}><span className="mono">{short(anchor.signature, 6)}</span></ExtLink>{" "}
              {anchor.entryCount} entries · <time dateTime={anchor.at}>{new Date(anchor.at).toLocaleString()}</time>. Proves the log head existed at that time, not that the verdict was correct.
            </p>
          )}
        </section>

        {(record.status === "open" || record.status === "held") && mounted && now >= spec.deadline && (
          <ResolvePanel
            marketId={marketId}
            attempts={record.resolveAttempts ?? 0}
            onResolved={(r) => (setResolveNote(r), load())}
            onReload={load}
          />
        )}

        {record.status !== "open" && (
          <section className={`slip resolution resolution--${record.verdict?.toLowerCase() ?? "held"}`} aria-labelledby="res-h">
            <h2 id="res-h" tabIndex={-1}>Resolution</h2>
            {resolveNote && record.status === "resolved" && (
              <p role="status">
                {resolveNote.txSig
                  ? <>Resolved {resolveNote.side.toUpperCase()}. <ExtLink href={explorerTx(resolveNote.txSig)}><span className="mono">{short(resolveNote.txSig, 6)}</span></ExtLink></>
                  : `Resolved ${resolveNote.side.toUpperCase()}. The transaction signature isn't available; the chain shows this market as resolved.`}
              </p>
            )}
            {record.status === "held" ? (
              <>
                <p>Resolver returned HOLD / UNCLEAR. Market is held; no payout yet.</p>
                <p className="muted">
                  The resolver could not confirm a verdict from the source.{" "}
                  {held.kind === "auto" && <>It retries automatically{view.auto?.nextAttemptAt && view.auto.attempts < view.auto.maxAttempts ? <>{" "}at <time suppressHydrationWarning dateTime={new Date(view.auto.nextAttemptAt * 1000).toISOString()}>{new Date(view.auto.nextAttemptAt * 1000).toLocaleTimeString()}</time></> : ""}. If automatic attempts run out, the operator can run one final manual attempt.</>}
                  {held.kind === "manual" && "Automatic attempts are used up or not available for this market. The operator can run a final manual attempt (up to 3 attempts in total)."}
                  {held.kind === "exhausted" && "All resolution attempts are used; the market stays under review."}
                  {" "}Funds stay in the pool until resolution.
                </p>
              </>
            ) : (
              <p><StatusPill status="resolved" verdict={record.verdict} /></p>
            )}
            {verdictEntry?.quote && <blockquote>{verdictEntry.quote}<footer className="muted">{host}</footer></blockquote>}
            <dl>
              {verdictEntry && <><dt>Snapshot hash</dt><dd><span className="mono">{verdictEntry.snapshotHash}</span><div className="muted">SHA-256 of the raw bytes the resolver fetched.</div></dd></>}
              {(record.resolveSig || txEntry?.txSig) && <><dt>Resolve tx</dt><dd><ExtLink href={explorerTx((record.resolveSig ?? txEntry!.txSig)!)}><span className="mono">{short((record.resolveSig ?? txEntry!.txSig)!, 6)}</span></ExtLink></dd></>}
              {verdictEntry && <><dt>Audit entry</dt><dd><Link href={`/audit#${verdictEntry.entryHash}`}>View in audit log</Link> <span className="mono">{short(verdictEntry.entryHash, 6)}</span></dd></>}
            </dl>
            {anchor && (
              <p className="muted" style={{ marginTop: "var(--s-3)" }}>
                <span className="verify--ok">✓ Audit head anchored on Solana.</span> <ExtLink href={explorerTx(anchor.signature)}><span className="mono">{short(anchor.signature, 6)}</span></ExtLink>{" "}
                {anchor.entryCount} entries · <time dateTime={anchor.at}>{new Date(anchor.at).toLocaleString()}</time>. Proves the log head existed at that time, not that the verdict was correct.
              </p>
            )}
            <p className="muted" style={{ marginTop: "var(--s-3)" }}>The resolver is centralized. You can check its decision in the audit log; see the note at the bottom of every page.</p>
          </section>
        )}

        <VerifyPanel view={view} />

        <StatsPanel marketId={marketId} refreshKey={statsKey} />

        <ShareButton question={spec.question || title} status={record.status} />
      </div>
    </>
  );
}
