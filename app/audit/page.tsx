"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { GENESIS, verifyChainAsync } from "@/lib/canonical";
import { explorerTx } from "@/lib/constants";
import type { AnchorRecord } from "@/lib/anchor";
import { ExtLink, short } from "@/components/shared";

type Entry = {
  kind: "verdict" | "tx";
  marketId: number;
  snapshotHash: string;
  fetchedAt: string;
  model: string;
  verdict: "YES" | "NO" | "UNCLEAR" | "HOLD";
  txSig: string | null;
  error?: string;
  prevEntryHash: string;
  entryHash: string;
};
type Result = { state: "idle" | "running" } | { state: "ok"; n: number; last: string } | { state: "bad"; line: number; reason: string } | { state: "err" };

const PAGE = 50;
const label = { YES: "YES", NO: "NO", HOLD: "Held: resolver deferred", UNCLEAR: "Unclear: no payout" };
const cls = (e: Entry) => (e.kind === "tx" ? "" : e.verdict === "YES" ? "entry--yes" : e.verdict === "NO" ? "entry--no" : "entry--hold");

function Hash({ h }: { h: string }) {
  const [full, setFull] = useState(false);
  if (h === GENESIS) return <>genesis</>;
  return (
    <>
      <span className="mono">{full ? h : `${h.slice(0, 12)}...`}</span>{" "}
      <button className="link-btn" style={{ minHeight: 0 }} onClick={() => setFull(!full)}>{full ? "Hide" : "Show full"}</button>
    </>
  );
}

export default function Audit() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [anchors, setAnchors] = useState<AnchorRecord[]>([]);
  const [res, setRes] = useState<Result>({ state: "idle" });

  const load = useCallback(() => {
    setLoadErr(false);
    setEntries(null);
    fetch("/api/audit")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Entry[]) => setEntries(d))
      .catch(() => setLoadErr(true));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    fetch("/api/audit/anchors")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { anchors: AnchorRecord[] }) => setAnchors([...d.anchors].sort((a, b) => b.at.localeCompare(a.at))))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (entries && location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }, [entries]);

  async function verify() {
    setRes({ state: "running" });
    try {
      const r = await fetch("/api/audit/raw");
      if (!r.ok) throw new Error();
      const lines = (await r.text()).split("\n").filter(Boolean);
      const v = await verifyChainAsync(lines);
      if (!v.ok) return setRes({ state: "bad", line: v.line, reason: v.reason });
      setRes({ state: "ok", n: lines.length, last: lines.length ? JSON.parse(lines[lines.length - 1]).entryHash : "" });
    } catch {
      setRes({ state: "err" });
    }
  }

  const list = entries ? [...entries].reverse() : [];
  const brokenHash = res.state === "bad" && entries ? entries[res.line - 1]?.entryHash : undefined;

  return (
    <>
      <h1 style={{ fontSize: "var(--fs-2xl)", marginBottom: "var(--s-3)" }}>Audit log</h1>
      <p>Every resolver decision and every transaction it sent, chained by hash.</p>
      <div className="verify-bar">
        <button className="btn btn--primary" onClick={verify} disabled={res.state === "running"} aria-busy={res.state === "running"}>
          {res.state === "running" ? "Verifying..." : "Verify chain"}
        </button>
        <div className="verify" role="status">
          {res.state === "ok" && <span className="verify--ok">✓ All {res.n} entries link correctly.{res.n > 0 && <> Latest entry hash <span className="mono">{short(res.last, 6)}</span>; compare it with other copies of this log.</>}</span>}
          {res.state === "bad" && (
            <span className="verify--bad">
              ✕ Chain broken at line {res.line}: {res.reason}.{" "}
              {brokenHash && <a href={`#${brokenHash}`}>Go to entry</a>}
            </span>
          )}
          {res.state === "err" && <span className="verify--bad">✕ Couldn&apos;t fetch the raw log. Try again.</span>}
        </div>
        <p className="muted" style={{ marginTop: "var(--s-3)", maxWidth: "var(--read)" }}>
          Checks, in your browser, that each entry&apos;s hash matches its content and links to the previous one. It proves the log was not edited after the fact relative to its own hashes (and to any copy you saved earlier); it does not prove the resolver&apos;s verdict was correct.
        </p>
      </div>

      {anchors.length > 0 && (
        <section aria-labelledby="anch-h">
          <h2 id="anch-h">Anchored heads</h2>
          <p className="muted">Audit head hashes written to Solana in a memo transaction.</p>
          <ul className="trades">
            {anchors.map((a) => (
              <li key={a.signature} className="trade-row">
                <span><Hash h={a.headHash} /></span>
                <span>{a.entryCount} entries</span>
                <time dateTime={a.at}>{new Date(a.at).toLocaleString()}</time>
                <Link href={`/m/${a.marketId}`}>Market #{a.marketId}</Link>
                <ExtLink href={explorerTx(a.signature)}>View transaction</ExtLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {loadErr ? (
        <div className="alert alert--error" role="alert">
          <span className="alert__title">Couldn&apos;t load the audit log.</span>
          <button className="btn btn--secondary" onClick={load}>Try again</button>
        </div>
      ) : !entries ? (
        <div className="skeleton" style={{ height: 120 }} aria-busy="true" />
      ) : list.length === 0 ? (
        <p>No entries yet.</p>
      ) : (
        <>
          <ol className="timeline">
            {list.slice(0, shown).map((e) => (
              <li key={e.entryHash} id={e.entryHash} className={`card entry ${cls(e)}${e.entryHash === brokenHash ? " entry--broken" : ""}`}>
                <span className="entry__dot" aria-hidden />
                <span className="entry__kind">{e.kind === "tx" ? "Transaction" : "Verdict"}</span>
                {e.kind === "verdict" && <span className="entry__verdict">{label[e.verdict]}</span>}
                {e.entryHash === brokenHash && <strong className="entry__error"> Chain breaks here</strong>}
                {e.error && <p className="entry__error">Error: {e.error}</p>}
                <dl className="entry__meta">
                  <dt>Market</dt><dd><Link href={`/m/${e.marketId}`}>#{e.marketId}</Link></dd>
                  <dt>Fetched at</dt><dd><time dateTime={e.fetchedAt}>{new Date(e.fetchedAt).toLocaleString()}</time></dd>
                  <dt>Model</dt><dd>{e.model}</dd>
                  <dt>Snapshot hash</dt><dd><Hash h={e.snapshotHash} /></dd>
                  <dt>Tx</dt><dd>{e.txSig ? <ExtLink href={explorerTx(e.txSig)}><span className="mono">{short(e.txSig, 6)}</span></ExtLink> : "none"}</dd>
                  <dt>Entry hash</dt><dd><Hash h={e.entryHash} /></dd>
                  <dt>Previous hash</dt><dd><Hash h={e.prevEntryHash} /></dd>
                </dl>
              </li>
            ))}
          </ol>
          {shown < list.length && <button className="btn btn--secondary" onClick={() => setShown(shown + PAGE)}>Show more ({list.length - shown} older)</button>}
          <p className="muted">Verification always runs on the full log, not only the entries shown.</p>
        </>
      )}
    </>
  );
}
