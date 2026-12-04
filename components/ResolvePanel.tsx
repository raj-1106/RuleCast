"use client";
import { useEffect, useRef, useState } from "react";
import { MAX_ATTEMPTS, mapResolveResponse, type ResolveUi } from "@/lib/resolveMessage";

const TOKEN_KEY = "rulecast.adminToken";
const TIMEOUT_MS = 120_000;

type Result = ResolveUi | { kind: "timeout" } | { kind: "network" };
type Step = "idle" | "confirm" | "pending" | "result";

export default function ResolvePanel({ marketId, attempts, onResolved, onReload }: {
  marketId: number;
  attempts: number;
  onResolved: (r: { side: "yes" | "no"; txSig: string | null }) => void;
  onReload: () => void;
}) {
  const [token, setToken] = useState("");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("idle");
  const [result, setResult] = useState<Result | null>(null);
  const [usedN, setUsedN] = useState(0); // attempt number the last request would have used
  const inFlight = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef<HTMLInputElement>(null);
  const resolveBtnRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLSpanElement>(null);
  const pendingRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const exhaustedRef = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false); // only focus "Resolve now" after the user cancels, not on mount

  useEffect(() => {
    if (typeof window !== "undefined") setToken(sessionStorage.getItem(TOKEN_KEY) ?? "");
    return () => abortRef.current?.abort();
  }, []);

  function saveToken(v: string) {
    setToken(v);
    if (v) sessionStorage.setItem(TOKEN_KEY, v);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  useEffect(() => {
    if (step === "confirm") confirmRef.current?.focus();
    else if (step === "pending") pendingRef.current?.focus();
    else if (step === "result") {
      if (result?.kind === "badToken") tokenRef.current?.focus();
      else if (result?.kind === "exhausted") exhaustedRef.current?.focus();
      else resultRef.current?.focus();
    } else if (cancelled.current) {
      cancelled.current = false;
      resolveBtnRef.current?.focus();
    }
  }, [step, result]);

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setUsedN(attempts + 1);
    setResult(null);
    setStep("pending");
    const ac = new AbortController();
    abortRef.current = ac;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, TIMEOUT_MS);
    let res: Result;
    try {
      const r = await fetch(`/api/resolve/${marketId}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: ac.signal });
      const body = await r.json().catch(() => undefined);
      if (ac.signal.aborted) throw new Error("aborted"); // aborted while reading the body: handled as timeout/unmount below
      res = mapResolveResponse(r.status, body);
    } catch {
      if (ac.signal.aborted && !timedOut) {
        inFlight.current = false; // unmounted
        return;
      }
      res = timedOut ? { kind: "timeout" } : { kind: "network" };
    } finally {
      clearTimeout(timer);
    }
    inFlight.current = false;
    setResult(res);
    setStep("result");
    if (res.kind === "resolved") onResolved({ side: res.side, txSig: res.txSig });
    else {
      setOpen(true);
      if (res.kind === "held") onReload();
    }
  }

  const pending = step === "pending";
  const exhausted = attempts >= MAX_ATTEMPTS || result?.kind === "exhausted";
  const canRetry = usedN < MAX_ATTEMPTS;
  const hasOwnRetry = step === "result" && (result?.kind === "network" || (result?.kind === "held" && canRetry));
  const showResolveBtn = !exhausted && step !== "confirm" && !hasOwnRetry && result?.kind !== "resolved";
  const reloadBtn = <button className="btn btn--secondary" onClick={onReload}>Reload market</button>;

  return (
    <section className="slip" aria-labelledby="resolve-h">
      <h2 id="resolve-h">Resolve</h2>
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} style={{ marginTop: "var(--s-2)" }}>
        <summary>Admin: resolve this market</summary>
        <div className="field">
          <label htmlFor="resolve-token" className="sr-only">Admin token</label>
          <input id="resolve-token" ref={tokenRef} className="input" type="password" autoComplete="off" value={token} onChange={(e) => saveToken(e.target.value)} />
          <span className="field__hint">Kept in this tab&apos;s session only.</span>
          {token && <button className="link-btn" onClick={() => saveToken("")}>Clear token</button>}
        </div>
        <p className="muted">Attempts used: <span className="num">{attempts}</span> of {MAX_ATTEMPTS}</p>

        {step === "confirm" && (
          <div className="alert alert--warn" role="group" aria-label="Confirm resolve">
            <span className="alert__title" tabIndex={-1} ref={confirmRef}>Resolve this market?</span>
            The resolver reads the source with its model and, if it decides YES or NO, sends a devnet transaction that can&apos;t be undone. This uses attempt {attempts + 1} of {MAX_ATTEMPTS}.
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-3)", marginTop: "var(--s-2)" }}>
              <button className="btn btn--primary" style={{ flex: "1 1 140px" }} onClick={submit}>Confirm</button>
              <button className="btn btn--secondary" style={{ flex: "1 1 140px" }} onClick={() => ((cancelled.current = true), setStep("idle"))}>Cancel</button>
            </div>
          </div>
        )}

        {pending && (
          <div ref={pendingRef} tabIndex={-1}>
            <p role="status" aria-live="polite">Resolving...</p>
            <p className="muted">This can take up to two minutes.</p>
          </div>
        )}

        {step === "result" && result && (
          <div ref={resultRef} tabIndex={-1}>
            {result.kind === "resolved" && (
              <div className="alert alert--ok" role="status"><span className="alert__title">Resolved {result.side.toUpperCase()}</span>Updating the market...<div>{reloadBtn}</div></div>
            )}
            {result.kind === "held" && (
              <div className="alert alert--warn" role="status">
                <span className="alert__title">Resolver held this market</span>
                Reason: {result.reason || "none given"}. Attempt {usedN} of {MAX_ATTEMPTS} used.
                {canRetry && <div><button className="btn btn--secondary" onClick={() => setStep("confirm")}>Retry</button></div>}
              </div>
            )}
            {result.kind === "badToken" && <div className="alert alert--error" role="alert"><span className="alert__title">Wrong admin token</span></div>}
            {result.kind === "notConfigured" && <div className="alert alert--error" role="alert"><span className="alert__title">Admin is not configured on this server</span></div>}
            {result.kind === "error" && (
              <div className="alert alert--error" role="alert">
                <span className="alert__title">Couldn&apos;t resolve</span>
                {result.message}
                {result.mayHaveUsedAttempt && <><br />A resolve may have used an attempt; reload to check.<div>{reloadBtn}</div></>}
              </div>
            )}
            {result.kind === "timeout" && (
              <div className="alert alert--warn" role="alert">
                No answer yet. Resolution may still be running on the server; reload before retrying.
                <div>{reloadBtn}</div>
              </div>
            )}
            {result.kind === "network" && (
              <div className="alert alert--error" role="alert">
                <span className="alert__title">Couldn&apos;t send the request.</span>
                If it was received, an attempt may already be used.
                <div><button className="btn btn--secondary" onClick={() => setStep("confirm")}>Retry</button></div>
              </div>
            )}
          </div>
        )}

        {exhausted && (
          <div className="alert alert--error" role="status" tabIndex={-1} ref={exhaustedRef}>
            <span className="alert__title">All {MAX_ATTEMPTS} resolve attempts used</span>
            This market can&apos;t be resolved from this page. Contact the operator.
          </div>
        )}
        {showResolveBtn && (
          <button ref={resolveBtnRef} className="btn btn--primary btn--block" onClick={() => setStep("confirm")} disabled={!token || pending} aria-busy={pending}>
            {pending ? "Resolving..." : "Resolve now"}
          </button>
        )}
      </details>
    </section>
  );
}
