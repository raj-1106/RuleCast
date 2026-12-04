"use client";
import { useEffect, useRef, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey, type Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketAccount } from "@pm-amm/sdk";
import { PROGRAM_ID, USDC_MINT, explorerTx } from "@/lib/constants";
import { poolState, quote, type SwapDir } from "@/lib/quote";
import type { MarketView } from "@/lib/types";
import { ExtLink, short, usdc } from "./shared";
import BurnerPanel from "./BurnerPanel";
import { useActiveSigner } from "./BurnerProvider";
import { fundState } from "@/lib/burner";
import { claimState, isUserRejection, usdcShortfall, winningSide, withBlockhashRetry } from "@/lib/trade";

type Q = { expectedOut: number; feeMicro: number; minOut: number; avgPrice: number };
const LOW_SOL = "This burner needs ~0.006 devnet SOL for fees; the faucet's SOL drip may be off. Connect a real wallet instead.";
const PRESETS = [50, 100, 300];
const fmt = (micro: number, dp = 2) => (micro / 1e6).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp });

export function mapError(e: any): string {
  const m = String(e?.message ?? e);
  const all = `${m}\n${(e?.logs ?? []).join("\n")}`;
  if (isUserRejection(e) && !/Slippage/.test(all)) return "You rejected the request in your wallet.";
  if (/SlippageExceeded|0x1777|\b6007\b/.test(all)) return "Price moved more than your slippage. Try again or raise slippage.";
  if (/MarketExpired|0x1772|\b6002\b/.test(all)) return "This market has passed its deadline; trading is closed.";
  if (/MarketAlreadyResolved|0x1770|\b6000\b/.test(all)) return "This market is already resolved; trading is closed.";
  if (/MarketNotResolved|0x1771|\b6001\b/.test(all)) return "This market is not resolved yet.";
  if (/insufficient lamports|insufficient funds|\b0x1\b|InsufficientBalance|0x1776|\b6006\b/i.test(all)) return "Not enough devnet SOL or mock USDC in this wallet.";
  return m.split("\n")[0];
}

async function usdcBalance(connection: Connection, owner: PublicKey): Promise<bigint> {
  try {
    const r = await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, owner, true), "confirmed");
    return BigInt(r.value.amount);
  } catch {
    return 0n; // no token account for the app's mock USDC
  }
}

export default function TradePanel({ view, onTraded }: { view: MarketView; onTraded: () => void }) {
  const { record, chain, spec } = view;
  const { connection } = useConnection();
  const { signer, kind, burner } = useActiveSigner();
  const connected = !!signer;
  const isBurner = kind === "burner";
  const sendingLabel = isBurner ? "Sending..." : "Confirm in your wallet...";
  const { setVisible } = useWalletModal();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [outcome, setOutcome] = useState<"yes" | "no">("yes");
  const [amount, setAmount] = useState("");
  const [preset, setPreset] = useState<number | "custom">(100);
  const [custom, setCustom] = useState("");
  const [q, setQ] = useState<Q | null>(null);
  const [qErr, setQErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sig: string; text: string } | null>(null);
  const [fail, setFail] = useState("");
  const [detail, setDetail] = useState("");
  const [winMicro, setWinMicro] = useState<bigint | null | undefined>(undefined);
  const [readFailed, setReadFailed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [reads, setReads] = useState(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const cache = useRef<{ m: MarketAccount; at: number } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000);
    return () => clearInterval(t);
  }, []);

  const buy = side === "buy";
  const dir: SwapDir = buy ? (outcome === "yes" ? "usdcToYes" : "usdcToNo") : outcome === "yes" ? "yesToUsdc" : "noToUsdc";
  const bps = preset === "custom" ? Math.round(parseFloat(custom) * 100) : preset;
  const bpsOk = Number.isInteger(bps) && bps >= 1 && bps <= 5000;
  const amountOk = /^\d*\.?\d{0,6}$/.test(amount) && parseFloat(amount) > 0;
  const micro = amountOk ? Math.round(parseFloat(amount) * 1e6) : 0;
  const resolved = record.status === "resolved" || !!chain?.resolved;
  const lowSol = isBurner && burner.lamports !== null && fundState({ lamports: burner.lamports, usdcMicro: 0n }, 0n) === "low-sol";
  const endTs = chain?.endTs ?? spec.deadline;
  const closedWhy = resolved ? "" : record.status === "held" ? "Trading is paused while the resolver reviews evidence." : now >= endTs ? "The deadline has passed; trading is closed." : "";

  async function sdk() {
    const [{ PmAmmClient }, { AnchorProvider }] = await Promise.all([import("@pm-amm/sdk"), import("@anchor-lang/core")]);
    return { PmAmmClient, AnchorProvider };
  }

  async function freshMarket(maxAgeMs: number) {
    if (cache.current && Date.now() - cache.current.at < maxAgeMs) return cache.current.m;
    const { PmAmmClient } = await sdk();
    const m = await PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT).fetchMarket(new PublicKey(record.marketPda));
    if (!m) throw new Error("market account not found");
    cache.current = { m, at: Date.now() };
    return m;
  }

  // Winning-side share balance for the connected wallet (missing token account = 0).
  const owner = signer?.publicKey.toBase58();
  useEffect(() => {
    setWinMicro(undefined);
    setReadFailed(false);
    if (!resolved || !owner) return;
    let live = true;
    (async () => {
      try {
        const side = winningSide(record.verdict, chain?.winningSide);
        if (!side) throw new Error("winning side unknown");
        const m = await freshMarket(0);
        const ata = getAssociatedTokenAddressSync(side === "YES" ? m.yesMint : m.noMint, new PublicKey(owner));
        let bal: bigint | null = null;
        try {
          bal = BigInt((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount);
        } catch (e: any) {
          if (!/could not find account|invalid param/i.test(String(e?.message ?? e))) throw e;
        }
        if (live) setWinMicro(bal);
      } catch {
        if (live) setReadFailed(true);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved, owner, record.marketPda, record.verdict, chain?.winningSide, reads]);

  // Live estimate (debounced; market account refreshed at most every 10 s).
  useEffect(() => {
    setQ(null);
    setQErr("");
    if (!micro || !bpsOk || closedWhy || resolved) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const m = await freshMarket(10_000);
        if (live) setQ(quote(poolState(m, Math.floor(Date.now() / 1000)), dir, micro, bps));
      } catch (e: any) {
        if (live) setQErr(/too small/.test(e?.message) ? "Amount too small." : "Quote unavailable. The devnet RPC may be rate-limited.");
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [micro, dir, bps, bpsOk, closedWhy, resolved]);

  async function send(kind: "swap" | "claim") {
    if (!signer) return setVisible(true);
    setBusy(true);
    setDone(null);
    setFail("");
    setDetail("");
    setCancelled(false);
    try {
      if (isBurner && fundState({ lamports: await connection.getBalance(signer.publicKey, "confirmed"), usdcMicro: 0n }, 0n) === "low-sol") {
        setFail(LOW_SOL);
        return;
      }
      const { PmAmmClient, AnchorProvider } = await sdk();
      const client = PmAmmClient.fromProvider(new AnchorProvider(connection, signer, { commitment: "confirmed", preflightCommitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
      const pda = new PublicKey(record.marketPda);
      let sig: string, text: string;
      if (kind === "claim") {
        const paid = winMicro ?? null; // pre-claim balance; shares redeem 1:1
        sig = await client.send.claimWinnings(pda);
        text = paid ? `Winnings claimed: ${usdc(Number(paid))} mUSDC.` : "Confirmed. Winnings claimed.";
        setReads((n) => n + 1);
      } else {
        if (buy) {
          const short = usdcShortfall(await usdcBalance(connection, signer.publicKey), BigInt(micro));
          if (short) {
            setFail(short);
            return;
          }
        }
        const m = await client.fetchMarket(pda);
        if (!m) throw new Error("market account not found");
        const qq = quote(poolState(m, Math.floor(Date.now() / 1000)), dir, micro, bps);
        sig = await withBlockhashRetry(() => client.send.swap(pda, dir, micro, qq.minOut));
        text = `Confirmed. ${buy ? `Spent ${amount} USDC on ${outcome.toUpperCase()}` : `Sold ${amount} ${outcome.toUpperCase()}`}.`;
      }
      setDone({ sig, text });
      setAmount("");
      cache.current = null;
      onTraded();
      if (isBurner) burner.refresh();
    } catch (e: any) {
      if (isUserRejection(e) && !/Slippage/.test(String(e?.message))) return setCancelled(true);
      setFail(/too small/.test(e?.message) ? "Amount too small." : mapError(e));
      let logs = "";
      try {
        logs = ((await e?.getLogs?.(connection)) ?? e?.logs ?? []).join("\n");
      } catch {}
      setDetail(String(e?.message ?? e) + (logs ? `\nLogs:\n${logs}` : ""));
    } finally {
      setBusy(false);
    }
  }

  const status = (
    <div className="tx-status" aria-live="polite">
      {busy && <span>{sendingLabel}</span>}
      {done && (
        <div className="tx-status--ok">
          ✓ {done.text} <ExtLink href={explorerTx(done.sig)}>View on Solana Explorer</ExtLink> <span className="mono">{short(done.sig, 5)}</span>
        </div>
      )}
      {cancelled && <div className="muted" role="status">Cancelled in your wallet.</div>}
      {fail && (
        <div className="tx-status--err" role="alert">
          ✕ {fail}
          {detail && detail !== fail && <details><summary>Technical detail</summary><span className="mono">{detail}</span></details>}
        </div>
      )}
    </div>
  );

  if (resolved) {
    const cs = claimState({ connected, winningMicro: winMicro, failed: readFailed });
    const sideLabel = winningSide(record.verdict, chain?.winningSide);
    return (
      <section className="trade claim" id="trade" aria-labelledby="trade-h">
        <h2 id="trade-h">Claim winnings <small>Mock USDC, devnet</small></h2>
        <BurnerPanel allowCreate={false} />
        <p>{sideLabel ? `Resolved ${sideLabel}.` : "Resolved."} Winning shares redeem 1:1 for USDC.</p>
        {cs === "disconnected" && (
          <>
            <p>Connect a wallet to claim.</p>
            <button className="btn btn--primary btn--block" onClick={() => setVisible(true)}>Connect wallet to claim</button>
          </>
        )}
        {cs === "loading" && <p className="muted" role="status" aria-busy="true">Checking your position...</p>}
        {(cs === "claimable" || cs === "unknown") && (
          <>
            {cs === "unknown" && <p className="muted">Couldn&apos;t check your position. Wallets without winning shares will see an error.</p>}
            <button className="btn btn--primary btn--block" onClick={() => send("claim")} disabled={busy || lowSol} aria-busy={busy}>
              {busy ? sendingLabel : lowSol ? "Needs devnet SOL" : cs === "claimable" ? `Claim ${usdc(Number(winMicro))} mUSDC` : "Claim winnings"}
            </button>
          </>
        )}
        {cs === "none" && (
          <>
            {!done && <p>You have no winning shares in this market.</p>}
            <p className="muted">Already claimed? Claiming burns your shares, so a claimed wallet shows no shares.</p>
          </>
        )}
        {status}
      </section>
    );
  }

  const label = closedWhy ? "Trading closed" : !connected ? "Connect wallet to trade" : busy ? sendingLabel : lowSol ? "Needs devnet SOL" : !amountOk || !micro ? "Enter an amount" : !bpsOk ? "Enter a valid slippage" : qErr.startsWith("Amount") ? "Amount too small" : `${buy ? "Buy" : "Sell"} ${outcome.toUpperCase()} ${buy ? "for" : ""} ${amount} ${buy ? "USDC" : "shares"}`.replace(/\s+/g, " ");
  const disabled = busy || !!closedWhy || lowSol || (connected && (!micro || !bpsOk || !q));
  const unit = buy ? outcome.toUpperCase() + " shares" : "USDC";

  return (
    <section className="trade" id="trade" aria-labelledby="trade-h">
      <h2 id="trade-h">Trade <small>Mock USDC, devnet</small></h2>
      {closedWhy && <p className="alert alert--warn" role="status">{closedWhy}</p>}
      <BurnerPanel allowCreate={!closedWhy} />
      <div className="row">
        <fieldset className="seg" disabled={busy}>
          <legend className="sr-only">Action</legend>
          {(["buy", "sell"] as const).map((s) => (
            <span key={s} style={{ display: "contents" }}>
              <input type="radio" name="side" id={`side-${s}`} checked={side === s} onChange={() => setSide(s)} />
              <label htmlFor={`side-${s}`}>{s === "buy" ? "Buy" : "Sell"}</label>
            </span>
          ))}
        </fieldset>
        <fieldset className={`seg seg--${outcome}`} disabled={busy}>
          <legend className="sr-only">Outcome</legend>
          {(["yes", "no"] as const).map((o) => (
            <span key={o} style={{ display: "contents" }}>
              <input type="radio" name="outcome" id={`out-${o}`} checked={outcome === o} onChange={() => setOutcome(o)} />
              <label htmlFor={`out-${o}`}>{outcome === o && <span aria-hidden>✓</span>}{o.toUpperCase()}</label>
            </span>
          ))}
        </fieldset>
      </div>
      <div className="field">
        <label htmlFor="amt">{buy ? "Amount to spend (USDC)" : "Shares to sell"}</label>
        <div className="amount">
          <input id="amt" className="input num" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} aria-invalid={amount !== "" && !amountOk ? true : undefined}
            onChange={(e) => /^\d*\.?\d{0,6}$/.test(e.target.value) && (setAmount(e.target.value), setDone(null), setFail(""))} />
          <span className="amount__adorn">{buy ? "USDC" : `${outcome.toUpperCase()} shares`}</span>
        </div>
      </div>
      <div className="field">
        <span className="field__label" id="slip-l">Max slippage</span>
        <div className="slip-ctrl" role="radiogroup" aria-labelledby="slip-l">
          {PRESETS.map((p) => (
            <button key={p} type="button" role="radio" aria-checked={preset === p} className={`btn ${preset === p ? "btn--primary" : "btn--secondary"}`} style={{ padding: 0 }} onClick={() => setPreset(p)}>{p / 100}%</button>
          ))}
          <input className="input num" inputMode="decimal" autoComplete="off" placeholder="%" aria-label="Custom slippage in percent (0.01 to 50)" value={custom} onFocus={() => setPreset("custom")}
            onChange={(e) => (setPreset("custom"), setCustom(e.target.value))} aria-invalid={preset === "custom" && !bpsOk ? true : undefined} />
        </div>
        {preset === "custom" && !bpsOk && <span className="field__error"><span aria-hidden>✕</span>Enter 0.01 to 50.</span>}
        {bpsOk && bps > 500 && <span className="field__hint" style={{ color: "var(--hold)" }}>High slippage: you may get a much worse price.</span>}
      </div>
      <div className="quote" aria-live="polite" aria-busy={!!micro && !q && !qErr}>
        <p className="muted" style={{ margin: "0 0 var(--s-2)" }}>Estimate from the last fetched market state</p>
        <dl className="ledger">
          <div className="ledger__row"><dt>You receive (expected)</dt><dd>{q ? `${fmt(q.expectedOut)} ${unit}` : "--"}</dd></div>
          <div className="ledger__row"><dt>Fee (2% of USDC leg)</dt><dd>{q ? `${fmt(q.feeMicro)} USDC` : "--"}</dd></div>
          <div className="ledger__row"><dt>Minimum received ({bpsOk ? bps / 100 : "--"}%)</dt><dd>{q ? `${fmt(q.minOut)} ${unit}` : "--"}</dd></div>
          <div className="ledger__row"><dt>Average price</dt><dd>{q ? `${q.avgPrice.toFixed(4)} USDC / share` : "--"}</dd></div>
        </dl>
        {qErr && <p className="alert alert--warn" role="alert" style={{ marginBottom: 0 }}>{qErr}</p>}
        <p className="muted">Fee: half to protocol, half to market creator.</p>
      </div>
      {q && !closedWhy && (
        <p className="tx-summary">
          You will {buy ? `send ${amount} USDC and receive at least ${fmt(q.minOut)} ${outcome.toUpperCase()}` : `send ${amount} ${outcome.toUpperCase()} and receive at least ${fmt(q.minOut)} USDC`}.
        </p>
      )}
      <button className="btn btn--primary btn--block" onClick={() => (connected ? send("swap") : setVisible(true))} disabled={disabled} aria-busy={busy}>
        {label}
      </button>
      {status}
      <p className="muted" style={{ marginTop: "var(--s-3)" }}>No hidden fees: 2% on the USDC leg, shown above before you sign. Need devnet SOL for network fees.</p>
    </section>
  );
}
