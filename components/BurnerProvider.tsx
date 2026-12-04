"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAnchorWallet, useConnection } from "@solana/wallet-adapter-react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Keypair } from "@solana/web3.js";
import { DEVNET_RPC, USDC_MINT } from "@/lib/constants";
import { createBurner, exportSecret, forgetBurner, keypairSigner, loadBurner, requestFaucet, type AnchorSigner } from "@/lib/burner";

export type BurnerStatus = "none" | "funding" | "ready" | "rate-limited" | "error";
export type BurnerApi = {
  enabled: boolean; // devnet RPC only
  status: BurnerStatus;
  address: string | null;
  lamports: number | null; // null while a read is pending
  usdcMicro: bigint | null;
  retryAt: number | null; // ms epoch from the faucet's Retry-After
  error: string;
  blocked: boolean; // localStorage unavailable
  create: () => Promise<void>;
  retry: () => Promise<void>;
  forget: () => void;
  copySecret: () => Promise<boolean>;
  refresh: () => Promise<void>;
};
type Active = { signer: AnchorSigner | null; kind: "wallet" | "burner" | null; burner: BurnerApi };

const off: BurnerApi = { enabled: false, status: "none", address: null, lamports: null, usdcMicro: null, retryAt: null, error: "", blocked: false, create: async () => {}, retry: async () => {}, forget: () => {}, copySecret: async () => false, refresh: async () => {} };
const Ctx = createContext<Active>({ signer: null, kind: null, burner: off });

export const useActiveSigner = () => useContext(Ctx);

export default function BurnerProvider({ children }: { children: React.ReactNode }) {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();
  const enabled = useMemo(() => {
    try {
      return new URL(connection.rpcEndpoint).hostname === new URL(DEVNET_RPC).hostname;
    } catch {
      return false;
    }
  }, [connection.rpcEndpoint]);
  const [kp, setKp] = useState<Keypair | null>(null);
  const [funding, setFunding] = useState(false);
  const [faucetErr, setFaucetErr] = useState<{ rate: boolean; retryAt: number | null; msg: string } | null>(null);
  const [lamports, setLamports] = useState<number | null>(null);
  const [usdcMicro, setUsdcMicro] = useState<bigint | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [balErr, setBalErr] = useState("");
  const live = useRef<Keypair | null>(null);
  live.current = kp;

  useEffect(() => {
    if (!enabled) return;
    try {
      setKp(loadBurner(window.localStorage));
    } catch {
      setBlocked(true);
    }
  }, [enabled]);

  const refresh = useCallback(async () => {
    const k = live.current;
    if (!k) return;
    try {
      const [sol, tok] = await Promise.all([
        connection.getBalance(k.publicKey, "confirmed"),
        connection.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, k.publicKey, true), "confirmed").then((r) => BigInt(r.value.amount), () => 0n), // no ATA yet = 0
      ]);
      if (live.current !== k) return;
      setLamports(sol);
      setUsdcMicro(tok);
      setBalErr("");
    } catch (e: any) {
      if (live.current === k) setBalErr(String(e?.message ?? e).split("\n")[0]);
    }
  }, [connection]);

  useEffect(() => {
    setLamports(null);
    setUsdcMicro(null);
    if (!kp) return;
    refresh();
    const t = setInterval(() => document.visibilityState === "visible" && refresh(), 15_000);
    return () => clearInterval(t);
  }, [kp, refresh]);

  const fund = useCallback(
    async (k: Keypair) => {
      setFunding(true);
      setFaucetErr(null);
      const r = await requestFaucet(k.publicKey.toBase58());
      if (!r.ok) setFaucetErr({ rate: r.status === 429, retryAt: r.retryAfterSec != null ? Date.now() + r.retryAfterSec * 1000 : null, msg: r.error });
      await refresh();
      setFunding(false);
    },
    [refresh],
  );

  const create = useCallback(async () => {
    let k: Keypair;
    try {
      k = createBurner(window.localStorage);
    } catch {
      setBlocked(true);
      return;
    }
    live.current = k;
    setKp(k);
    await fund(k);
  }, [fund]);

  const retry = useCallback(async () => {
    if (!live.current) return create();
    // Re-request the faucet only if the faucet call failed and the wallet holds no mUSDC; a balance-read failure just re-reads.
    if (faucetErr && !usdcMicro) return fund(live.current);
    setFaucetErr(null);
    await refresh();
  }, [fund, create, refresh, faucetErr, usdcMicro]);

  const forget = useCallback(() => {
    try {
      forgetBurner(window.localStorage);
    } catch {}
    live.current = null;
    setKp(null);
    setFaucetErr(null);
    setFunding(false);
    setBalErr("");
  }, []);

  const copySecret = useCallback(async () => {
    try {
      if (!live.current) return false;
      await navigator.clipboard.writeText(exportSecret(live.current));
      return true;
    } catch {
      return false;
    }
  }, []);

  const burner: BurnerApi = {
    enabled,
    status: funding ? "funding" : faucetErr?.rate ? "rate-limited" : faucetErr || balErr ? "error" : kp ? "ready" : "none",
    address: kp?.publicKey.toBase58() ?? null,
    lamports,
    usdcMicro,
    retryAt: faucetErr?.retryAt ?? null,
    error: faucetErr?.msg ?? balErr,
    blocked,
    create,
    retry,
    forget,
    copySecret,
    refresh,
  };
  const burnerSigner = useMemo(() => (kp && enabled ? keypairSigner(kp) : null), [kp, enabled]);
  const value: Active = wallet ? { signer: wallet, kind: "wallet", burner } : burnerSigner ? { signer: burnerSigner, kind: "burner", burner } : { signer: null, kind: null, burner };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
