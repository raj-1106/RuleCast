"use client";
import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { LpPositionAccount, MarketAccount } from "@pm-amm/sdk";
import { PROGRAM_ID, USDC_MINT, explorerTx } from "@/lib/constants";
import { MAX_DEPOSIT_USDC, MIN_DEPOSIT_USDC, depositError, depositLiquidity, lpSharePct, previewDeposit } from "@/lib/liquidity";
import { isUserRejection, withBlockhashRetry } from "@/lib/trade";
import type { MarketView } from "@/lib/types";
import { mapError } from "./TradePanel";
import { ExtLink, short } from "./shared";
import { useActiveSigner } from "./BurnerProvider";

export default function LiquidityPanel({ view, onDeposited }: { view: MarketView; onDeposited: () => void }) {
  const { record, chain, spec } = view;
  const { connection } = useConnection();
  const { signer, burner, kind } = useActiveSigner();
  const { setVisible } = useWalletModal();
  const [amount, setAmount] = useState("");
  const [m, setM] = useState<MarketAccount | null>(null);
  const [pos, setPos] = useState<LpPositionAccount | null>(null);
  const [bal, setBal] = useState<bigint | null>(null);
  const [readErr, setReadErr] = useState(false);
  const [reads, setReads] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sig: string; text: string } | null>(null);
  const [fail, setFail] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000);
    return () => clearInterval(t);
  }, []);

  const owner = signer?.publicKey.toBase58();
  useEffect(() => {
    let live = true;
    setReadErr(false);
    (async () => {
      try {
        const { PmAmmClient } = await import("@pm-amm/sdk");
        const c = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
        const pda = new PublicKey(record.marketPda);
        const mk = await c.fetchMarket(pda);
        if (!mk) throw new Error("market account not found");
        let p: LpPositionAccount | null = null;
        let b: bigint | null = 0n;
        if (owner) {
          const ow = new PublicKey(owner);
          p = await c.fetchLpPosition(pda, ow);
          b = await connection
            .getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, ow, true), "confirmed")
            .then((r) => BigInt(r.value.amount))
            .catch((e) => (/could not find account|invalid param/i.test(String(e?.message ?? e)) ? 0n : null));
        }
        if (live) (setM(mk), setPos(p), setBal(owner ? b : null));
      } catch {
        if (live) setReadErr(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [connection, record.marketPda, owner, reads, view]);

  const resolved = record.status === "resolved" || !!chain?.resolved;
  const endTs = chain?.endTs ?? spec.deadline;
  const err = depositError({ amount, balanceMicro: bal, nowSec: now, endTs, status: record.status, resolved });
  const closed = resolved || record.status === "held" || now >= endTs;
  const micro = !err ? Math.round(parseFloat(amount) * 1e6) : 0;
  const pct = m && micro ? previewDeposit(m, now, micro).poolSharePct : null;

  async function send() {
    if (!signer) return setVisible(true);
    setBusy(true);
    setDone(null);
    setFail("");
    try {
      const [{ PmAmmClient }, { AnchorProvider }] = await Promise.all([import("@pm-amm/sdk"), import("@anchor-lang/core")]);
      const client = PmAmmClient.fromProvider(new AnchorProvider(connection, signer, { commitment: "confirmed", preflightCommitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
      const sig = await withBlockhashRetry(() => depositLiquidity(client, record.marketPda, micro));
      setDone({ sig, text: `Deposited ${amount} USDC.` });
      setAmount("");
      setReads((r) => r + 1);
      onDeposited();
      if (kind === "burner") burner.refresh();
    } catch (e: any) {
      setFail(isUserRejection(e) ? "You rejected the request in your wallet." : mapError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="slip" aria-labelledby="lp-h">
      <h2 id="lp-h">Add liquidity <small className="muted">Mock USDC, devnet</small></h2>
      <p className="muted">Experimental. Liquidity providers take on the risk that the pool&apos;s YES and NO holdings lose value as the price moves and the market resolves. Nothing here promises a return, and you may get back less than you put in. You can&apos;t withdraw from this page.</p>
      {readErr && <p className="alert alert--warn" role="alert">Couldn&apos;t read the pool or your position. <button className="link-btn" onClick={() => setReads((r) => r + 1)}>Try again</button></p>}
      {signer && m && (
        <dl className="ledger">
          <div className="ledger__row"><dt>Your pool share</dt><dd>{pos ? `${lpSharePct(pos.shares, m.totalLpShares).toLocaleString(undefined, { maximumFractionDigits: 2 })}%` : "none"}</dd></div>
          {pos && <div className="ledger__row"><dt>Your deposits (total)</dt><dd>{(Number(pos.collateralDeposited.toString()) / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC</dd></div>}
        </dl>
      )}
      {closed ? (
        <p className="alert alert--warn" role="status">{err}</p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="lp-amt">Amount to deposit (USDC)</label>
            <div className="amount">
              <input id="lp-amt" className="input num" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} disabled={busy} aria-invalid={amount !== "" && !!err && signer ? true : undefined}
                onChange={(e) => /^\d*\.?\d{0,6}$/.test(e.target.value) && (setAmount(e.target.value), setDone(null), setFail(""))} />
              <span className="amount__adorn">USDC</span>
            </div>
            {signer && amount !== "" && err && <span className="field__error"><span aria-hidden>✕</span>{err}</span>}
            {signer && bal !== null && <span className="field__hint">Balance: {(Number(bal) / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mock USDC. Allowed: {MIN_DEPOSIT_USDC} to {MAX_DEPOSIT_USDC}.</span>}
          </div>
          {pct !== null && <p className="muted" aria-live="polite">Estimate: your deposit would be about {pct.toLocaleString(undefined, { maximumFractionDigits: 2 })}% of the pool right after you add it.</p>}
          <button className="btn btn--primary btn--block" onClick={send} disabled={busy || (!!signer && (!!err || !m))} aria-busy={busy}>
            {!signer ? "Connect wallet to add liquidity" : busy ? "Sending..." : micro ? `Add ${amount} USDC` : "Enter an amount"}
          </button>
        </>
      )}
      <div className="tx-status" aria-live="polite">
        {done && <div className="tx-status--ok">✓ {done.text} <ExtLink href={explorerTx(done.sig)}>View on Solana Explorer</ExtLink> <span className="mono">{short(done.sig, 5)}</span></div>}
        {fail && <div className="tx-status--err" role="alert">✕ {fail}</div>}
      </div>
    </section>
  );
}
