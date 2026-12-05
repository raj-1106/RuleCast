"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { canonicalJson, sha256Hex } from "@/lib/canonical";
import type { MarketSpec } from "@/lib/types";
import { Template, templateSpec } from "@/lib/templates";

type Kind = "price" | "stars" | "release";
type Coin = "bitcoin" | "ethereum" | "solana";
const KINDS: [Kind, string][] = [["price", "Crypto price"], ["stars", "GitHub stars"], ["release", "GitHub release"]];
const COINS: [Coin, string][] = [["bitcoin", "BTC"], ["ethereum", "ETH"], ["solana", "SOL"]];
const PRESETS: [number, string][] = [[390, "6 min"], [3600, "1 hour"], [86400, "1 day"], [604800, "1 week"]];

type Props = { autoResolve: boolean; onSubmit: (spec: MarketSpec) => void; creating: boolean; errorBox: ReactNode; footer: ReactNode };

export default function QuickCreate({ autoResolve, onSubmit, creating, errorBox, footer }: Props) {
  const [kind, setKind] = useState<Kind>("price");
  const [coin, setCoin] = useState<Coin>("bitcoin");
  const [threshold, setThreshold] = useState("");
  const [owner, setOwner] = useState("");
  const [repo, setRepo] = useState("");
  const [tag, setTag] = useState("");
  const [preset, setPreset] = useState(390);
  const [hint, setHint] = useState<{ coin: Coin; usd: number } | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const thRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (kind !== "price") return;
    let live = true;
    fetch(`/api/price?coin=${coin}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => live && typeof j.usd === "number" && setHint({ coin, usd: j.usd }))
      .catch(() => live && setHint(null));
    return () => {
      live = false;
    };
  }, [kind, coin]);
  const shownHint = kind === "price" && hint?.coin === coin ? hint.usd : null;

  const candidate =
    kind === "price"
      ? { kind, coin, vs: "usd", threshold: threshold.trim() === "" ? undefined : Number(threshold) }
      : kind === "stars"
        ? { kind, owner: owner.trim(), repo: repo.trim(), threshold: threshold.trim() === "" ? undefined : Number(threshold) }
        : { kind, owner: owner.trim(), repo: repo.trim(), tag: tag.trim() };
  const parsed = Template.safeParse(candidate);
  const values: Record<string, string> = { threshold: threshold.trim(), owner: owner.trim(), repo: repo.trim(), tag: tag.trim() };
  // Show a field's zod error only once the user has typed in it.
  const fe = (k: string) => (values[k] ? (!parsed.success ? parsed.error.issues.find((i) => i.path[0] === k)?.message : undefined) : undefined);

  // The preview deadline is fixed per preset; the real deadline is computed at submit.
  const previewDeadline = useMemo(() => Math.floor(Date.now() / 1000) + preset, [preset, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  let spec: ReturnType<typeof templateSpec> | null = null;
  let specErr = "";
  if (parsed.success) {
    try {
      spec = templateSpec(parsed.data, previewDeadline);
    } catch (e: any) {
      specErr = String(e?.message ?? e);
    }
  }
  const specKey = spec ? canonicalJson(spec) : "";
  useEffect(() => {
    if (!spec) return void setHash(null);
    let live = true;
    sha256Hex(canonicalJson(spec)).then((h) => live && setHash(h));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey]);

  async function tryShort() {
    setKind("price");
    setCoin("bitcoin");
    setPreset(390);
    let usd = shownHint && coin === "bitcoin" ? shownHint : null;
    if (usd == null) {
      try {
        const r = await fetch("/api/price?coin=bitcoin");
        const j = r.ok ? await r.json() : null;
        if (typeof j?.usd === "number") usd = j.usd;
      } catch {}
    }
    setThreshold(usd == null ? "" : String(Math.round(usd / 100) * 100));
    if (usd == null) setTimeout(() => thRef.current?.focus(), 0);
  }

  function submit() {
    if (!parsed.success) return;
    onSubmit(templateSpec(parsed.data, Math.floor(Date.now() / 1000) + preset) as MarketSpec);
  }

  const err = (k: string) => (fe(k) ? <span className="field__error" id={`q-${k}-e`}><span aria-hidden>✕</span>{fe(k)}</span> : null);
  const inp = (k: string) => ({ id: `q-${k}`, autoComplete: "off", "aria-invalid": fe(k) ? (true as const) : undefined, "aria-describedby": fe(k) ? `q-${k}-e` : undefined });
  const ownerRepo = (
    <div className="qc-row">
      <div className="field">
        <label htmlFor="q-owner">Owner</label>
        <input {...inp("owner")} className="input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="vercel" spellCheck={false} />
        {err("owner")}
      </div>
      <div className="field">
        <label htmlFor="q-repo">Repository</label>
        <input {...inp("repo")} className="input" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="next.js" spellCheck={false} />
        {err("repo")}
      </div>
    </div>
  );

  return (
    <div className="new-grid">
      <div>
        <div className="try-box">
          <button type="button" className="btn btn--primary" onClick={tryShort}>Try a 6-minute market</button>
          <p>Trade it now with a one-tap devnet wallet. {autoResolve ? "About a minute or two after the deadline the resolver fetches the CoinGecko price JSON and compares it with your threshold (a fixed rule, no AI judgment), then settles on-chain." : "After the deadline, the operator triggers resolution; the resolver fetches the source data and compares it with your threshold (a fixed rule, no AI judgment), then settles on-chain."}</p>
        </div>

        <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 var(--s-4)" }}>
          <legend className="field__label">Market type</legend>
          <div className="seg">
            {KINDS.map(([k, label]) => (
              <span key={k} style={{ display: "contents" }}>
                <input type="radio" name="q-kind" id={`q-kind-${k}`} checked={kind === k} onChange={() => setKind(k)} />
                <label htmlFor={`q-kind-${k}`}>{label}</label>
              </span>
            ))}
          </div>
        </fieldset>

        {kind === "price" && (
          <>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 var(--s-4)" }}>
              <legend className="field__label">Coin</legend>
              <div className="seg">
                {COINS.map(([c, label]) => (
                  <span key={c} style={{ display: "contents" }}>
                    <input type="radio" name="q-coin" id={`q-coin-${c}`} checked={coin === c} onChange={() => setCoin(c)} />
                    <label htmlFor={`q-coin-${c}`}>{label}</label>
                  </span>
                ))}
              </div>
            </fieldset>
            <div className="field">
              <label htmlFor="q-threshold">At or above (USD)</label>
              <input {...inp("threshold")} ref={thRef} className="input" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              {shownHint != null && <span className="field__hint">Current price: ${shownHint.toLocaleString()} (CoinGecko)</span>}
              {err("threshold")}
            </div>
          </>
        )}
        {kind === "stars" && (
          <>
            {ownerRepo}
            <div className="field">
              <label htmlFor="q-threshold">Stars threshold</label>
              <input {...inp("threshold")} ref={thRef} className="input" inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              {err("threshold")}
            </div>
          </>
        )}
        {kind === "release" && (
          <>
            {ownerRepo}
            <div className="field">
              <label htmlFor="q-tag">Release tag</label>
              <input {...inp("tag")} className="input" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="v1.0.0" spellCheck={false} />
              {err("tag")}
            </div>
          </>
        )}

        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field__label">Closes in</legend>
          <div className="seg">
            {PRESETS.map(([s, label]) => (
              <span key={s} style={{ display: "contents" }}>
                <input type="radio" name="q-preset" id={`q-preset-${s}`} checked={preset === s} onChange={() => setPreset(s)} />
                <label htmlFor={`q-preset-${s}`}>{label}</label>
              </span>
            ))}
          </div>
          <span className="field__hint">The deadline is set from the moment you press create.</span>
        </fieldset>
      </div>

      <div className="slip">
        <p className="eyebrow">Preview</p>
        <div aria-live="polite">
          {spec ? (
            <dl className="ledger" style={{ gap: "var(--s-3)" }}>
              <div><dt>Question</dt><dd style={{ textAlign: "left" }}>{spec.question}</dd></div>
              <div><dt>YES rule</dt><dd style={{ textAlign: "left" }}>{spec.resolvesYesIf}</dd></div>
              <div><dt>NO rule</dt><dd style={{ textAlign: "left" }}>{spec.resolvesNoIf}</dd></div>
              <div><dt>Source URL</dt><dd className="mono" style={{ textAlign: "left", overflowWrap: "anywhere" }}>{spec.sourceUrl}</dd></div>
            </dl>
          ) : (
            <p className="muted">{specErr || "Fill in the fields to see the rules."}</p>
          )}
        </div>
        <p className="muted" style={{ margin: "var(--s-3) 0 var(--s-1)" }}>Spec hash preview (sha256, for a deadline set now; the final hash is computed at creation)</p>
        <span className="hash">{hash ?? "--"}</span>
        <hr />
        {errorBox}
        <button className="btn btn--primary btn--block" onClick={submit} disabled={!spec || creating} aria-busy={creating}>
          {creating ? "Creating on devnet..." : "Create market on devnet"}
        </button>
        {footer}
      </div>
    </div>
  );
}
