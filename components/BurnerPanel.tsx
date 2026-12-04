"use client";
import { useEffect, useRef, useState } from "react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { MIN_BURNER_LAMPORTS } from "@/lib/burner";
import { ExtLink, short, usdc } from "./shared";
import { useActiveSigner } from "./BurnerProvider";

/** allowCreate=false (claim branch): a fresh burner cannot hold winning shares, so only an existing burner is shown. */
export default function BurnerPanel({ allowCreate = true }: { allowCreate?: boolean }) {
  const { kind, burner: b } = useActiveSigner();
  const { setVisible } = useWalletModal();
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const cancelRef = useRef<HTMLButtonElement>(null);
  const forgetRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirm) cancelRef.current?.focus();
  }, [confirm]);
  useEffect(() => {
    if (b.status !== "rate-limited") return;
    const t = setInterval(() => setNow(Date.now()), 30_000);
    setNow(Date.now());
    return () => clearInterval(t);
  }, [b.status]);

  if (kind === "wallet" || !b.enabled) return null;
  if (b.status === "none" && !b.blocked && !allowCreate) return null;

  const hasKey = b.address !== null;
  const lowSol = hasKey && b.lamports !== null && b.lamports < MIN_BURNER_LAMPORTS;
  const wait = b.retryAt ? b.retryAt - now : 0;
  const mins = Math.max(1, Math.ceil(wait / 60_000));
  const connect = <button type="button" className="link-btn" onClick={() => setVisible(true)}>or connect a wallet</button>;
  const status = b.status === "funding" ? "Creating a devnet wallet and requesting mock USDC from the faucet..." : note;

  async function copy(text: () => Promise<boolean>, ok: string, fail: string, secret = false) {
    const done = await text();
    setNote(done ? ok : fail);
    if (secret) setCopied(done);
  }
  const copyAddress = () => copy(async () => { try { await navigator.clipboard.writeText(b.address!); return true; } catch { return false; } }, "Address copied.", "Couldn't copy. Your browser blocked clipboard access.");
  const cancel = () => { setConfirm(false); setTimeout(() => forgetRef.current?.focus(), 0); };

  return (
    <div className="burner" role="group" aria-labelledby="burner-h">
      <div className="burner__head">
        <h3 id="burner-h">Devnet burner wallet</h3>
        <span className="status-pill status-pill--held">Devnet only</span>
      </div>
      <p className="burner__risk">Key stored in this browser&apos;s localStorage; anyone with access to this browser can read it. Devnet only, never send real funds.</p>
      <div id="burner-status" className="muted" aria-live="polite">{status}</div>

      {b.blocked && <p className="alert alert--error" role="alert"><span className="alert__title">Couldn&apos;t set up the burner</span> This browser blocks local storage, so a burner can&apos;t be saved. Connect a wallet instead.</p>}

      {!hasKey && !b.blocked && b.status !== "error" && (
        <>
          <p>No wallet connected. Try the market with a throwaway devnet wallet, funded with mock USDC.</p>
          <button type="button" className="btn btn--primary btn--block" onClick={() => b.create()}>Try it instantly</button>
        </>
      )}
      {b.status === "funding" && <button type="button" className="btn btn--primary btn--block" disabled aria-busy="true">Setting up your burner...</button>}

      {b.status === "rate-limited" && (
        <div className="alert alert--warn" role="status">
          <span className="alert__title">Faucet rate limited</span>
          <p>The faucet allows one claim per wallet per hour. {b.retryAt ? `Try again in ${mins} min.` : "Try again later."}</p>
          <button type="button" className="btn btn--secondary" disabled={wait > 0} aria-disabled={wait > 0} onClick={() => b.retry()}>{wait > 0 ? `Try again (${mins} min)` : "Try again"}</button>
        </div>
      )}

      {b.status === "error" && (
        <div className="alert alert--error" role="alert">
          <span className="alert__title">{b.error && hasKey && b.lamports === null ? "Couldn't read balances" : "Couldn't set up the burner"}</span>
          <p>{b.error.split("\n")[0]}</p>
          {b.error.includes("\n") && <details><summary>Technical detail</summary><span className="mono">{b.error}</span></details>}
          <button type="button" className="btn btn--secondary" onClick={() => b.retry()}>Try again</button>
        </div>
      )}

      {hasKey && (
        <>
          <div>
            <span className="mono" title={b.address!}>{short(b.address!, 4)}</span>
            <button type="button" className="link-btn" onClick={copyAddress}>Copy address</button>
          </div>
          <div className="burner__bal">
            <div><span className="stat__label">mUSDC</span> <strong className="num">{b.usdcMicro === null ? "--" : usdc(Number(b.usdcMicro))}</strong></div>
            <div><span className="stat__label">SOL</span> <strong className="num">{b.lamports === null ? "--" : (b.lamports / 1e9).toFixed(4)}</strong></div>
          </div>
        </>
      )}

      {lowSol && b.status !== "funding" && (
        <div className="alert alert--warn" role="status">
          <span className="alert__title">Low devnet SOL</span>
          <p>This burner needs ~0.006 devnet SOL for fees; the faucet&apos;s SOL drip may be off. Connect a real wallet instead.</p>
          <button type="button" className="btn btn--primary" onClick={() => setVisible(true)}>Connect a wallet</button>
          <button type="button" className="link-btn" onClick={copyAddress}>Copy burner address</button>
          <ExtLink href="https://faucet.solana.com">Devnet SOL faucet</ExtLink>
        </div>
      )}

      {hasKey && (
        <div className="burner__actions">
          <details className="burner__export">
            <summary>Export key</summary>
            <p className="alert alert--warn">Anyone with this key controls the burner. Devnet only.</p>
            <button type="button" className="btn btn--secondary" onClick={() => copy(b.copySecret, "Secret key copied. Clear your clipboard when done.", "Couldn't copy. Your browser blocked clipboard access.", true)}>{copied ? "Copied" : "Copy secret key"}</button>
          </details>
          <button type="button" className="link-btn" ref={forgetRef} onClick={() => setConfirm(true)}>Forget burner</button>
        </div>
      )}

      {confirm && (
        <div className="alert alert--error" onKeyDown={(e) => e.key === "Escape" && cancel()}>
          <span className="alert__title">Forget this burner?</span>
          <p>This deletes the key from this browser. Any mUSDC or SOL in it is lost unless you exported the key.</p>
          <button type="button" className="btn btn--secondary" ref={cancelRef} onClick={cancel}>Cancel</button>{" "}
          <button type="button" className="btn btn--primary" style={{ background: "var(--no)", color: "var(--on-fill)" }} onClick={() => { b.forget(); setConfirm(false); setCopied(false); setNote("Burner forgotten."); }}>Forget burner</button>
        </div>
      )}

      {!confirm && <div className="burner__actions">{connect}</div>}
    </div>
  );
}
