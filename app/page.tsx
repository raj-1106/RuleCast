import Link from "next/link";
import MarketRows from "@/components/MarketRows";
import LiveNumbers from "@/components/LiveNumbers";
import { ExtLink, StatusPill } from "@/components/shared";
import { peekGlobalStats } from "@/lib/globalStats";
import { pickFeatured } from "@/lib/featured";

export const dynamic = "force-dynamic";

const steps = [
  { t: "Paste a post", p: "Paste a tweet or article into RuleCast." },
  { t: "Get a spec", p: "Gemini drafts a market spec: a question, the rules for YES and NO, a named source and a deadline. The spec is hashed into the market name. You can edit the draft before creating the market." },
  { t: "Trade on pm-AMM", p: "The market is created on pm-AMM devnet. Anyone can trade YES or NO, with a one-tap devnet burner wallet or by connecting their own." },
  { t: "Resolve and claim", p: "After the deadline, the resolver runs automatically (the operator can also trigger it). Price, GitHub stars and release markets are settled by a fixed comparison; others use an LLM that reads the named source and must quote it word for word. If the quote isn't found in the source, the market is held instead of resolved. Every decision goes into a public, hash-chained audit log. Winners claim." },
];

const trust = [
  { t: "The rules are fixed first", p: "The spec is hashed, and only the first 12 hex characters of the hash are in the market name. Change the rules and the hash no longer matches." },
  { t: "The answer quotes its source", p: "The resolver works from the source named in the spec and returns a verbatim evidence quote." },
  { t: "Every decision is logged", p: "Each decision goes into a public audit log. Entries are hash-chained, so editing or reordering an old entry breaks the chain." },
  { t: "What this does not prove", p: "The resolver is centralized: one service decides each outcome. The log is tamper-evident, not trustless. It can show that history changed. It cannot show that the resolver judged correctly." },
];

const why = [
  { t: "Trade against the pool", p: "Markets are created on-chain through the pm-AMM SDK. You swap YES or NO against the pool, and winners claim after resolution." },
  { t: "Quotes scale with time left", p: <>Our quotes in the browser scale liquidity with the time left to the deadline (<code className="mono">lib/quote.ts</code>). Your minimum output is computed from that quote and checked on-chain as slippage.</> },
  { t: "2% fee, free YES↔NO swaps", p: "The swap fee is 2% on the USDC leg, split 50% protocol and 50% market creator. Swapping between YES and NO carries no fee." },
];

export default function Home() {
  const featured = pickFeatured();
  const stats = peekGlobalStats() ?? undefined;
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Prediction markets on Solana devnet</p>
          <h1>Turn a tweet into a prediction market with rules you can check.</h1>
          <p>Paste a tweet or article. Gemini drafts the question, the rules, a named source and a deadline. The market opens on Solana devnet and is resolved against that source, with a quoted evidence line the resolver must find in it.</p>
          <div className="hero__cta">
            <Link href="/markets" className="btn btn--primary">Browse markets</Link>
            <Link href="/new" className="btn btn--secondary">Create a market</Link>
          </div>
          <p className="muted" style={{ marginTop: "var(--s-3)" }}>Public creation is capped and depends on the server's devnet funds. Viewing and trading stay public.</p>
        </div>
        {featured ? (
          <Link href={`/m/${featured.record.marketId}`} className="slip hero-slip featured-link">
            <p className="eyebrow">Live on devnet</p>
            <dl className="ledger">
              <div className="ledger__row"><dt>Question</dt><dd>{featured.spec.question}</dd></div>
              <div className="ledger__row"><dt>Status</dt><dd><StatusPill status={featured.record.status} verdict={featured.record.verdict} /></dd></div>
              <div className="ledger__row"><dt>Source</dt><dd>{new URL(featured.spec.sourceUrl).host}</dd></div>
            </dl>
            <p style={{ marginTop: "var(--s-3)" }}>Open this market<span aria-hidden> →</span></p>
          </Link>
        ) : (
          <div className="slip hero-slip" aria-hidden="true">
            <p className="eyebrow">Example layout, not a live market</p>
            <dl className="ledger">
              <div className="ledger__row"><dt>Question</dt><dd>[Will X be above Y as of the deadline?]</dd></div>
              <div className="ledger__row"><dt>YES if</dt><dd>[condition]</dd></div>
              <div className="ledger__row"><dt>NO if</dt><dd>[condition]</dd></div>
              <div className="ledger__row"><dt>Source</dt><dd>[a named page]</dd></div>
              <div className="ledger__row"><dt>Deadline</dt><dd>[date and time]</dd></div>
              <div className="ledger__row"><dt>Spec hash</dt><dd className="mono">[sha256 of the spec]</dd></div>
            </dl>
          </div>
        )}
      </section>

      <LiveNumbers initial={stats} />

      <section aria-labelledby="how-h" id="how">
        <p className="eyebrow">How it works</p>
        <h2 id="how-h">From post to payout in four steps</h2>
        <ol className="why why--list why--4">
          {steps.map((s, i) => (
            <li key={s.t} className="why-item">
              <span className="mono" aria-hidden>0{i + 1}</span>
              <h3>{s.t}</h3>
              <p>{s.p}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="live-h" id="markets">
        <div className="section-head">
          <div>
            <p className="eyebrow">Live on devnet</p>
            <h2 id="live-h">Markets</h2>
          </div>
          <Link href="/markets">See all markets<span aria-hidden> →</span></Link>
        </div>
        <p className="section-lede">Prices are pm-AMM quotes in mock USDC. No real funds.</p>
        <div className="preview"><MarketRows limit={3} compact /></div>
      </section>

      <section aria-labelledby="trust-h" id="trust">
        <p className="eyebrow">Resolution</p>
        <h2 id="trust-h">How you can check a resolution</h2>
        <div className="why">
          {trust.map((w, i) => (
            <div key={w.t} className={`why-item${i === 3 ? " why-item--limit" : ""}`}>
              <span className="mono" aria-hidden>0{i + 1}</span>
              <h3>{w.t}</h3>
              <p>{w.p}</p>
            </div>
          ))}
        </div>
        <p className="section-cta"><Link href="/audit" className="btn btn--secondary">Open the audit log</Link></p>
      </section>

      <section aria-labelledby="pm-h" id="pm-amm">
        <p className="eyebrow">Under the hood</p>
        <h2 id="pm-h">Why pm-AMM</h2>
        <div className="why why--3">
          {why.map((w, i) => (
            <div key={w.t} className="why-item">
              <span className="mono" aria-hidden>0{i + 1}</span>
              <h3>{w.t}</h3>
              <p>{w.p}</p>
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: "var(--s-4)" }}>
          Based on Moallemi &amp; Robinson, <ExtLink href="https://www.paradigm.xyz/writing/pm-amm">pm-AMM (Paradigm, Nov 2024)</ExtLink>. See also{" "}
          <ExtLink href="https://predict-pm-amm.dev/">Predict, a pm-AMM for prediction markets on Solana</ExtLink>.
        </p>
      </section>

      <section aria-labelledby="sol-h" id="why-solana">
        <p className="eyebrow">Under the hood</p>
        <h2 id="sol-h">Why Solana</h2>
        <div className="why why--3">
          {[
            { t: "Rules readable on-chain", p: "The market name on Solana ends with the first 12 hex characters of the spec hash. Anyone can read the market account and check it against the public spec file." },
            { t: "Cheap, fast trades", p: "Trades and claims are signed in your browser and sent straight to the pm-AMM program, with no custodian. They confirm in seconds, and a network fee is a fraction of a cent, so a small market is worth opening." },
            { t: "Settlement on-chain", p: "Resolution, outcome tokens and claims all run through the pm-AMM program. The audit log head can also be written to Solana as a memo transaction, about 5,000 lamports each, when anchoring is enabled." },
          ].map((w, i) => (
            <div key={w.t} className="why-item">
              <span className="mono" aria-hidden>0{i + 1}</span>
              <h3>{w.t}</h3>
              <p>{w.p}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="limits-h" id="limits">
        <h2 id="limits-h">Before you trade</h2>
        <div className="note note--flush">
          <p>This is a devnet build. Markets use mock USDC with no real value.</p>
          <p>Get mock USDC from the faucet in the <ExtLink href="https://pm-amm-devnet.vercel.app">pm-AMM devnet app</ExtLink>.</p>
          <p>Set your wallet to devnet. You need a little devnet SOL to pay network fees.</p>
          <p>The resolver is centralized. See <Link href="/audit">the audit log</Link> for every decision it has made.</p>
          <p className="muted">pm-AMM program on devnet: <ExtLink href="https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet"><span className="mono">GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y</span></ExtLink></p>
        </div>
      </section>
    </>
  );
}
