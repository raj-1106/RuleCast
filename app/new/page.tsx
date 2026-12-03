"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buildName, canonicalJson, sha256Hex } from "@/lib/canonical";
import type { MarketSpec } from "@/lib/types";

const MIN_LEAD = 6 * 60;
const TOKEN_KEY = "rulecast.adminToken";
const ADMIN_ONLY = "Creating markets is admin-only during the hackathon. Viewing and trading markets stays public.";
const FIELDS = ["question", "resolvesYesIf", "resolvesNoIf", "sourceUrl", "deadline"];
const fid = (k: string) => `f-${k}`;
const toLocal = (sec: number) => new Date(sec * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const fromLocal = (v: string) => (v ? Math.floor(new Date(v).getTime() / 1000) : NaN);
const isHttp = (u: string) => {
  try {
    return /^https?:$/.test(new URL(u).protocol);
  } catch {
    return false;
  }
};

type Err = { title: string; detail?: string; issues?: { field: string; message: string }[]; href?: string; retry?: "draft" | "create" };

export default function NewMarket() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [question, setQuestion] = useState("");
  const [yes, setYes] = useState("");
  const [no, setNo] = useState("");
  const [url, setUrl] = useState("");
  const [dl, setDl] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState<Err | null>(null);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<{ hash: string; name: string } | null>(null);
  const [token, setToken] = useState("");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const errRef = useRef<HTMLDivElement>(null);
  const qRef = useRef<HTMLInputElement>(null);

  // The server hashes the zod-parsed spec (question trimmed), so hash the same shape here.
  const q = question.trim();
  const deadline = fromLocal(dl);
  const deadlineOk = Number.isFinite(deadline) && deadline >= now + MIN_LEAD;
  const complete = q.length > 0 && q.length <= 200 && q.isWellFormed() && yes.trim() !== "" && no.trim() !== "" && isHttp(url.trim()) && deadlineOk;
  const spec: MarketSpec | null = complete ? { question: q, resolvesYesIf: yes, resolvesNoIf: no, sourceUrl: url.trim(), deadline } : null;
  const specKey = spec ? canonicalJson(spec) : "";

  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!spec) return void setPreview(null);
    let live = true;
    const t = setTimeout(async () => {
      const hash = await sha256Hex(canonicalJson(spec));
      if (live) setPreview({ hash, name: buildName(spec.question, hash) });
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey]);

  useEffect(() => {
    if (typeof window !== "undefined") setToken(sessionStorage.getItem(TOKEN_KEY) ?? "");
  }, []);

  function saveToken(v: string) {
    setToken(v);
    if (v) sessionStorage.setItem(TOKEN_KEY, v);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  useEffect(() => {
    if (err) errRef.current?.focus();
  }, [err]);

  async function draft() {
    setDrafting(true);
    setErr(null);
    setMsg("");
    try {
      const r = await fetch("/api/draft", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) return setErr({ title: "Too many drafts. Wait a minute and try again." });
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      const s = j.spec as MarketSpec;
      setQuestion(s.question);
      setYes(s.resolvesYesIf);
      setNo(s.resolvesNoIf);
      setUrl(s.sourceUrl);
      setDl(toLocal(s.deadline));
      setUnlocked(true);
      setMsg("Draft ready. Review each field before creating.");
      setTimeout(() => qRef.current?.focus(), 0);
    } catch (e: any) {
      setErr({ title: "Couldn't draft a spec from that text.", detail: String(e?.message ?? e), retry: "draft" });
    } finally {
      setDrafting(false);
    }
  }

  async function create() {
    if (!spec) return;
    const cur = Math.floor(Date.now() / 1000);
    setNow(cur);
    if (spec.deadline < cur + MIN_LEAD) return setErr({ title: "Fix these fields", issues: [{ field: "deadline", message: "Pick a time at least 6 minutes from now." }] });
    setCreating(true);
    setErr(null);
    try {
      const r = await fetch("/api/markets", { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ spec }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 201) {
        setMsg("Market created. Opening...");
        return router.push(`/m/${j.marketId}`);
      }
      if (r.status === 401 || r.status === 503) setErr({ title: ADMIN_ONLY });
      else if (r.status === 400) setErr({ title: "Fix these fields", issues: (j.issues ?? []).map((i: any) => ({ field: String(i.path?.[0] ?? ""), message: i.message })) });
      else if (r.status === 409) setErr({ title: "This spec already has a market.", detail: j.error, href: j.marketId ? `/m/${j.marketId}` : undefined });
      else setErr({ title: "Devnet didn't accept the transaction. Nothing was created.", detail: j.error ?? `HTTP ${r.status}`, retry: "create" });
    } catch (e: any) {
      setErr({ title: "Couldn't reach the server.", detail: String(e?.message ?? e), retry: "create" });
    } finally {
      setCreating(false);
    }
  }

  const fe = (k: string) => err?.issues?.find((i) => i.field === k)?.message;
  const bar = preview ? preview.name.lastIndexOf("|") : 0;
  const props = (k: string) => ({ id: fid(k), autoComplete: "off", "aria-invalid": fe(k) ? (true as const) : undefined, "aria-describedby": `${fid(k)}-h` });
  const fieldError = (k: string) => (fe(k) ? <span className="field__error"><span aria-hidden>✕</span>{fe(k)}</span> : null);

  return (
    <>
      <h1 style={{ fontSize: "var(--fs-2xl)", marginBottom: "var(--s-3)" }}>New market</h1>
      <p>Paste a tweet or article. We draft the rules; you edit them; you create it.</p>
      <div className="new-grid">
        <div>
          <div className="step">
            <div className="field">
              <label htmlFor="src">Source text (tweet or article)</label>
              <textarea id="src" className="textarea" rows={6} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
              <span className="field__count">{text.length} / 8000</span>
            </div>
            <button className="btn btn--primary" onClick={draft} disabled={!text.trim() || drafting} aria-busy={drafting}>
              {drafting ? "Drafting..." : "Draft spec"}
            </button>{" "}
            {!unlocked && <button className="btn btn--ghost" onClick={() => setUnlocked(true)}>Write rules by hand</button>}
            <p role="status" className="muted" style={{ marginTop: "var(--s-3)" }}>{msg}</p>
          </div>

          <fieldset className="step" disabled={!unlocked} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="sr-only">Market rules</legend>
            <div className="field">
              <label htmlFor="f-question">Question (required)</label>
              <input {...props("question")} ref={qRef} className="input" value={question} maxLength={200} spellCheck onChange={(e) => setQuestion(e.target.value)} />
              <span className="field__count" id="f-question-h"><span className={question.length >= 190 ? "field__count--warn" : ""}>{question.length} / 200</span></span>
              {fieldError("question")}
            </div>
            <div className="field">
              <label htmlFor="f-resolvesYesIf">Resolves YES if (required)</label>
              <textarea {...props("resolvesYesIf")} className="textarea" rows={3} spellCheck value={yes} onChange={(e) => setYes(e.target.value)} />
              <span id="f-resolvesYesIf-h" className="sr-only">Condition for YES</span>
              {fieldError("resolvesYesIf")}
            </div>
            <div className="field">
              <label htmlFor="f-resolvesNoIf">Resolves NO if (required)</label>
              <textarea {...props("resolvesNoIf")} className="textarea" rows={3} spellCheck value={no} onChange={(e) => setNo(e.target.value)} />
              <span id="f-resolvesNoIf-h" className="sr-only">Condition for NO</span>
              {fieldError("resolvesNoIf")}
            </div>
            <div className="field">
              <label htmlFor="f-sourceUrl">Source URL (required)</label>
              <input {...props("sourceUrl")} className="input" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} />
              <span className="field__hint" id="f-sourceUrl-h">The page the resolver will read.</span>
              {fieldError("sourceUrl")}
            </div>
            <div className="field">
              <label htmlFor="f-deadline">Deadline (required)</label>
              <input {...props("deadline")} className="input" type="datetime-local" min={toLocal(now + MIN_LEAD)} value={dl} onChange={(e) => setDl(e.target.value)} />
              <span className="field__hint" id="f-deadline-h">
                At least 6 minutes from now, in your local time.{" "}
                {Number.isFinite(deadline) && (deadlineOk ? new Date(deadline * 1000).toLocaleString() : "Pick a time at least 6 minutes from now.")}
              </span>
              {fieldError("deadline")}
            </div>
          </fieldset>
        </div>

        <div className="slip">
          <p className="eyebrow">Preview</p>
          <p className="muted" style={{ marginBottom: "var(--s-1)" }}>Spec hash (sha256)</p>
          <span className="hash">{preview?.hash ?? "--"}</span>
          <p className="muted" style={{ margin: "var(--s-3) 0 var(--s-1)" }}>On-chain name (64-byte limit)</p>
          <span className="hash preview-name" aria-live="polite">
            {preview ? <><b>{preview.name.slice(0, bar)}</b><span>{preview.name.slice(bar)}</span></> : "--"}
          </span>
          <p className="meter">
            {preview ? `${new TextEncoder().encode(preview.name).length} / 64 bytes${bar < q.trimEnd().length ? ". Question shortened on-chain; full text is in the spec." : ""}` : "Fill the spec to see its hash."}
          </p>
          <hr />
          {err && (
            <div className="alert alert--error" role="alert" tabIndex={-1} ref={errRef}>
              <span className="alert__title">{err.title}</span>
              {err.issues && (
                <ul>{err.issues.map((i, n) => <li key={n}>{FIELDS.includes(i.field) ? <a href={`#${fid(i.field)}`}>{i.field}</a> : i.field}: {i.message}</li>)}</ul>
              )}
              {err.href && <Link href={err.href}>Open the existing market</Link>}
              {err.title.startsWith("This spec") && !err.href && " Change the question or deadline."}
              {err.detail && <details><summary>Technical detail</summary><span className="mono">{err.detail}</span></details>}
              {err.retry && <button className="btn btn--secondary" onClick={err.retry === "draft" ? draft : create}>Try again</button>}
              {err.retry === "draft" && <button className="link-btn" onClick={() => { setErr(null); setUnlocked(true); }}>or write the rules by hand</button>}
            </div>
          )}
          <button className="btn btn--primary btn--block" onClick={create} disabled={!spec || !preview || creating} aria-busy={creating}>
            {creating ? "Creating on devnet..." : "Create market on devnet"}
          </button>
          <p className="muted" style={{ marginTop: "var(--s-3)" }}>{ADMIN_ONLY}</p>
          <details style={{ marginTop: "var(--s-2)" }}>
            <summary>Admin token</summary>
            <div className="field">
              <label htmlFor="admin-token" className="sr-only">Admin token</label>
              <input id="admin-token" className="input" type="password" autoComplete="off" value={token} onChange={(e) => saveToken(e.target.value)} />
              <span className="field__hint">Kept in this tab&apos;s session only.</span>
              {token && <button className="link-btn" onClick={() => saveToken("")}>Clear token</button>}
            </div>
          </details>
          <p className="muted" style={{ marginTop: "var(--s-3)" }}>Created by the RuleCast server wallet on devnet. You don&apos;t sign or pay to create a market.</p>
        </div>
      </div>
    </>
  );
}
