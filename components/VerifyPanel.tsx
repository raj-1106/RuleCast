"use client";
import { useState } from "react";
import { verifyChainAsync } from "@/lib/canonical";
import { snapshotText } from "@/lib/snapshotText";
import { checkAnchor, checkSnapshot, checkSpec, compareViewToLog, highlight, latestVerdict, marketEntriesFromLog, measuredFromEntry, nameSuffix, quoteFromEntry, type Anchor, type LogEntry } from "@/lib/verify";
import type { MarketView } from "@/lib/types";

type Res = "Pass" | "Fail" | "Not available";
type Excerpt = { before: string; match: string; after: string; truncated: boolean };
type Row = { res: Res | "Checking..."; detail?: React.ReactNode; excerpt?: Excerpt };
const LABELS = ["Snapshot bytes match the audit hash", "Spec file matches the spec hash", "Stored name suffix", "Audit chain intact, this market's entries present", "Quote found in the snapshot", "Audit head anchored on Solana"];
const CTX = 300;
const FULL_CAP = 200_000;
const wrap = { overflowWrap: "anywhere" as const };
const UNVERIFIED = "Not available: audit log failed verification";

export default function VerifyPanel({ view }: { view: MarketView }) {
  const { record, audit } = view;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [verified, setVerified] = useState<LogEntry | null>(null);
  const [running, setRunning] = useState(false);
  const [full, setFull] = useState(false);
  if (!(record.status === "held" || record.status === "resolved")) return null;
  const suffix = nameSuffix(record.specHash);

  async function run() {
    setRunning(true);
    setFull(false);
    setVerified(null);
    const out: Row[] = LABELS.map(() => ({ res: "Checking..." }));
    const set = (i: number, r: Row) => {
      out[i] = r;
      setRows([...out]);
    };
    setRows([...out]);

    // Rows 0, 3 and 4 use the verdict entry from the hash-chained log, never the server's view.
    const chain = (async (): Promise<{ le: LogEntry | null; ok: boolean; lines: string[] }> => {
      try {
        const r = await fetch("/api/audit/raw");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const lines = (await r.text()).split("\n").filter((l) => l.trim());
        const v = await verifyChainAsync(lines);
        if (!v.ok) {
          set(3, { res: "Fail", detail: `Chain broken at line ${v.line}: ${v.reason}.` });
          return { le: null, ok: false, lines };
        }
        const mine = marketEntriesFromLog(lines, record.marketId);
        const cmp = compareViewToLog(audit.map((a) => a.entryHash), mine.map((m) => m.entryHash));
        const reason = mine.length === 0
          ? "No entries for this market in the log."
          : cmp.notInLog.length ? `${cmp.notInLog.length} entries shown by the server are not in the log.`
          : cmp.notInView.length ? `${cmp.notInView.length} log entries for this market are hidden by the server.` : "";
        set(3, reason
          ? { res: "Fail", detail: reason }
          : { res: "Pass", detail: `${lines.length} entries re-hashed; ${mine.length} belong to market #${record.marketId}, all matching what the page shows.` });
        const le = latestVerdict(mine);
        setVerified(le);
        return { le, ok: true, lines };
      } catch (x) {
        set(3, { res: "Not available", detail: `Couldn't fetch the audit log (${x instanceof Error ? x.message : "error"}).` });
        return { le: null, ok: false, lines: [] };
      }
    })();

    // Resolves to the authenticated bytes, or the reason row 4 can't use them.
    const snap = (async (): Promise<Uint8Array | string> => {
      const { le, ok: verified } = await chain;
      if (!le) {
        set(0, verified ? { res: "Fail", detail: "The log has no verdict entry for this market." } : { res: "Not available", detail: UNVERIFIED });
        return verified ? "Not available: the log has no verdict entry for this market" : UNVERIFIED;
      }
      if (!le.snapshotHash) {
        set(0, { res: "Not available", detail: "The latest verdict entry recorded no snapshot." });
        return "Not available: the latest verdict entry recorded no snapshot";
      }
      try {
        const r = await fetch(`/api/snapshots/${le.snapshotHash}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const bytes = new Uint8Array(await r.arrayBuffer());
        const ok = await checkSnapshot(bytes, le.snapshotHash);
        set(0, { res: ok ? "Pass" : "Fail", detail: `${bytes.length.toLocaleString()} bytes fetched and hashed in your browser.` });
        return ok ? bytes : "Not available: snapshot failed the hash check";
      } catch (x) {
        set(0, { res: "Not available", detail: `Couldn't fetch the snapshot (${x instanceof Error ? x.message : "error"}).` });
        return "Not available: couldn't fetch the snapshot";
      }
    })();

    // The spec hash comes from the verified log's verdict entry, not the server's record.
    const spec = (async () => {
      const { le } = await chain;
      const specHash = le?.specHash;
      if (!specHash) return set(1, { res: "Not available", detail: le ? "The latest verdict entry recorded no spec hash." : UNVERIFIED });
      try {
        const r = await fetch(`/specs/${specHash}.json`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const ok = await checkSpec(await r.text(), specHash);
        set(1, { res: ok ? "Pass" : "Fail", detail: <span className="mono">{specHash}</span> });
      } catch (x) {
        set(1, { res: "Not available", detail: `Couldn't fetch the spec file (${x instanceof Error ? x.message : "error"}).` });
      }
    })();

    const nameOk = record.name ? record.name.endsWith(suffix) : null;
    set(2, {
      res: nameOk == null ? "Not available" : nameOk ? "Pass" : "Fail",
      detail: (
        <>
          The server-stored name should end with <span className="mono">{suffix}</span>. This reads our database, not the chain.
          {record.name && <> Stored name: <span className="mono">{record.name}</span></>}
        </>
      ),
    });

    const quote = (async () => {
      const { le } = await chain;
      const src = await snap;
      if (!le) return set(4, { res: "Not available", detail: typeof src === "string" ? src : UNVERIFIED });
      const m = measuredFromEntry(le);
      if (m) {
        set(4, { res: "Not available", detail: <>Template market, no quote. Measured value: {String(m.value)} {m.op} {String(m.threshold)} → {le.verdict}{m.reason ? ` (${m.reason})` : ""}</> });
        return;
      }
      if (typeof src === "string") return set(4, { res: "Not available", detail: src });
      const q = quoteFromEntry(le);
      if (!q) return set(4, { res: "Not available", detail: "The audit entry has no quote." });
      const h = highlight(snapshotText(src), q);
      if (!h) return set(4, { res: "Fail", detail: "The quote does not appear in the snapshot text." });
      const truncated = h.before.length > FULL_CAP / 2 || h.after.length > FULL_CAP / 2;
      set(4, { res: "Pass", excerpt: { before: h.before.slice(-FULL_CAP / 2), match: h.match, after: h.after.slice(0, FULL_CAP / 2), truncated } });
    })();

    const anchor = (async () => {
      const { ok, lines } = await chain;
      if (!ok) return set(5, { res: "Not available", detail: UNVERIFIED });
      try {
        const r = await fetch("/api/audit/anchors");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const anchors: Anchor[] = (await r.json()).anchors ?? [];
        const c = checkAnchor(lines, anchors);
        if (c.status === "none") return set(5, { res: "Not available", detail: "Not available: no on-chain anchor yet (anchoring is optional)" });
        if (c.status === "fail" || !c.anchor) return set(5, { res: "Fail", detail: c.anchor ? `The log entry ${c.anchor.entryCount} does not match the head recorded on Solana.` : "The log is shorter than the newest on-chain anchor." });
        const sig = c.anchor.signature;
        set(5, {
          res: "Pass",
          detail: (
            <>
              Log entry {c.anchor.entryCount} matches the head recorded in Solana tx <span className="mono">{sig.slice(0, 8)}…</span>{" "}
              <a href={`https://explorer.solana.com/tx/${sig}?cluster=devnet`} target="_blank" rel="noopener noreferrer">View on Solana Explorer<span className="sr-only"> (opens in new tab)</span></a>.
              {" "}Open it and confirm the memo reads <span className="mono">rulecast:audit:v1:{c.anchor.headHash}</span>
            </>
          ),
        });
      } catch (x) {
        set(5, { res: "Not available", detail: `Couldn't fetch the anchors (${x instanceof Error ? x.message : "error"}).` });
      }
    })();

    await Promise.all([snap, spec, chain, quote, anchor]);
    setRunning(false);
  }

  function excerpt(x: Excerpt) {
    const { before, match, after, truncated } = x;
    return (
      <>
        <p className="verify-excerpt" tabIndex={0}>
          {full ? before : (before.length > CTX ? "…" : "") + before.slice(-CTX)}
          <mark>{match}</mark>
          {full ? after : after.slice(0, CTX) + (after.length > CTX ? "…" : "")}
        </p>
        <button className="link-btn" onClick={() => setFull((f) => !f)} aria-expanded={full}>{full ? "Show excerpt only" : "Show full text"}</button>
        {full && truncated && <span> (truncated; download the snapshot for the full file)</span>}
      </>
    );
  }

  return (
    <section className="slip verify-panel" aria-labelledby="verify-h">
      <h2 id="verify-h">Verify it yourself</h2>
      <p>Your browser re-checks the resolver&apos;s work from the raw files. The audit log is checked for internal consistency and, when anchored, against a hash recorded on Solana.</p>
      <p>
        <button className="btn btn--secondary" onClick={run} disabled={running} aria-busy={running}>{running ? "Checking..." : rows ? "Run checks again" : "Run checks"}</button>
      </p>
      {rows && (
        <ol className="verify-list">
          {rows.map((r, i) => (
            <li key={i}>
              <b>{LABELS[i]}</b>: <span aria-live="polite" className={r.res === "Pass" ? "verify--ok" : r.res === "Fail" ? "verify--bad" : "muted"}>{r.res === "Pass" ? "✓ Pass" : r.res === "Fail" ? "✕ Fail" : r.res}</span>
              {(r.detail || r.excerpt) && <div className="muted" style={wrap}>{r.excerpt ? excerpt(r.excerpt) : r.detail}</div>}
            </li>
          ))}
        </ol>
      )}
      <p className="muted" style={wrap}>
        Or verify offline from the repo: <code>node node_modules/tsx/dist/cli.mjs scripts/verify-audit.ts --anchor</code> (optional first argument: path to an audit log file).
      </p>
      <p className="muted">
        {verified?.snapshotHash && <><a href={`/api/snapshots/${verified.snapshotHash}`} download>Download snapshot</a> · </>}<a href={`/specs/${verified?.specHash ?? record.specHash}.json`} target="_blank" rel="noopener noreferrer">Spec JSON<span className="sr-only"> (opens in new tab)</span></a> · <a href="/api/audit/raw" target="_blank" rel="noopener noreferrer">Audit log<span className="sr-only"> (opens in new tab)</span></a>
      </p>
    </section>
  );
}
