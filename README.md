<img src="public/logo.svg" alt="RuleCast logo" width="120">

# RuleCast

"Turn a tweet into a prediction market with rules you can check."

Someone posts a claim. RuleCast turns it into a market with a fixed question, YES and NO rules, a named source and a deadline, and settles it against that source on Solana.

"Checkable" has a limit: the audit log is tamper-evident, not trustless, and one server wallet resolves every market. See [Trust](#trust-and-limits).

Live: https://32.236.133.192.sslip.io/ (Solana devnet, mock USDC, no real value)

Pitch video: https://youtu.be/S2eT_pvWhrg

Technical video: https://youtu.be/4XJN-4cbavM

Screenshots: to add, captured on the live devnet site.

## What it is

Small questions about public facts ("Will repo X reach 500 stars as of Dec 31?") are too small for big platforms. People run them on trust, the rules are vague, and whoever holds the money decides who won.

RuleCast fixes the rules before anyone trades and keeps every decision where it can be checked.

- **Creator:** pastes a tweet or article, edits the drafted spec and opens the market.
- **Trader:** buys YES or NO from a devnet burner wallet or their own wallet, and claims after resolution.
- **Anyone:** can press "Run checks" on a resolved market and re-check the spec, the saved page and the audit log in their own browser.

| Screen | Purpose |
|---|---|
| `/` | Overview, live devnet numbers, a featured market |
| `/new` | Draft a spec with Gemini, or use a template, and create the market |
| `/markets` | All markets with price or result |
| `/m/[id]` | Trade, pool and liquidity, rules, resolution, "Run checks", claim |
| `/audit` | The hash-chained decision log, with a chain check |
| `/stats` | Devnet activity: markets, wallets, trades, volume |
| `/specs/[hash]` | The stored spec for a market, by hash |

## How it works

1. **Draft.** Gemini drafts a spec: a question, YES and NO rules, a source URL and a deadline. The source must be on a host allowlist. Defaults: github.com, raw.githubusercontent.com, gist.githubusercontent.com, api.coingecko.com, hermes.pyth.network, apnews.com, bbc.com, bbc.co.uk, coindesk.com, theblock.co, messivsronaldo.app. Set your own with `ALLOWED_SOURCE_HOSTS`. X/Twitter is not used as a source. The deadline must be at least 6 minutes ahead.
2. **Fix the rules.** The spec is canonicalized (sorted keys, NFC) and hashed with SHA-256. The first 12 hex characters go into the on-chain market name. The full spec is served at `/specs/<hash>.json`.
3. **Create.** The server wallet creates the market on pm-AMM on Solana devnet. Public creation is opt-in and capped. Admin creation bypasses the caps. Viewing and trading are public.
4. **Trade.** Anyone swaps YES or NO from their own wallet or a devnet burner wallet.
5. **Resolve.** After the deadline, the auto-resolver fetches the source with an SSRF-guarded fetcher. Price, GitHub-star and release markets are templates, settled by a fixed comparison with no model. Other markets go to the LLM, which must return a verdict, a confidence and a quote. The market resolves only if the quote is at least 20 characters, confidence is at least 0.8, and the quote appears verbatim in the fetched snapshot. Otherwise it is held.
6. **Log.** Every decision and transaction is appended to a hash-chained JSONL audit log. Optionally the log head is written to Solana in a memo transaction.
7. **Claim.** Winners claim from their own wallet on the market page.

### Rules for a spec

- Questions must be phrased "as of the deadline", because one snapshot is fetched after the deadline. Drafts using "before/by the deadline" or "at any point" are rejected.
- `/new` offers three deterministic templates: `price` (bitcoin, ethereum or solana in USD at or above a threshold, from CoinGecko), `stars` (a GitHub repo at or above N stars) and `release` (a GitHub release tag exists). The server rebuilds the spec text from the template and rejects a spec that differs.
- A drafted spec never carries a template. Template markets come only from the template form.

## What is live today

Counts are from Dec 7, 2026, read from the live site and devnet.

| Piece | Evidence |
|---|---|
| pm-AMM program on devnet | [`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet), `@pm-amm/sdk` 0.2.0, mock USDC mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| Full loop: create, trade, resolve, claim | Once, on [market 102320544441688](https://32.236.133.192.sslip.io/m/102320544441688). It used older wording that would be rejected today. |
| Template market resolved with no model | [Agave stars, YES](https://32.236.133.192.sslip.io/m/52539633238145) and [BTC at or above $126,080, NO](https://32.236.133.192.sslip.io/m/25568668187914) |
| Gemini-drafted market | [Market 174269798305387](https://32.236.133.192.sslip.io/m/174269798305387), open, created on Dec 8, 2026 |
| Audit log with chain check | [`/audit`](https://32.236.133.192.sslip.io/audit) |
| Audit head anchored on Solana | 3 memo records, listed at `/api/audit/anchors` |
| Browser-side verification | "Run checks" on a resolved market page |

On-chain activity counted across 10 markets (4 resolved) on Dec 7: 10 `InitializeMarket`, 11 `DepositLiquidity`, 29 `Swap`, 4 `ResolveMarket`, 1 `ClaimWinnings`, and 3 memo anchors.

**Traction, honestly:** 3 wallets, 29 trades and about 784 mUSDC of volume. The wallets are one team key and two wallets funded by the team for testers. They are not independent users.

### Not done yet

- No independent users or traders.
- One resolver key signs every resolution.
- Liquidity can be added from the market page, but not withdrawn.
- No refund path for a market that stays held.
- No mainnet, and no audit.

## How pm-AMM is used

- Markets are created on-chain through `@pm-amm/sdk` (`lib/pmamm.ts`), with a 50 mUSDC creator deposit and a 50% starting price.
- Users swap YES or NO against the pool. Quotes and the slippage-bounded minimum output are computed in the browser from pool state (`lib/quote.ts`, `components/TradePanel.tsx`). The quote scales liquidity with the time left to `endTs`.
- The swap fee is 2% on the USDC leg, split 50% protocol and 50% market creator. YES to NO swaps carry no fee.
- Winners call `claimWinnings` after resolution.
- Each open market page has a Pool panel (reserves, YES price, effective liquidity, total LP shares, and the price impact of a 10 USDC YES buy) and an "Add liquidity" form that calls `depositLiquidity` (`lib/liquidity.ts`, `components/PoolPanel.tsx`, `components/LiquidityPanel.tsx`).
- Why not an order book or a betting pool: an order book needs a market maker, and a question this small has none. A betting pool gives no live price and no exit. pm-AMM prices a market from the moment it opens.

## How Solana is used

- **Rules on-chain:** the market name ends with the first 12 hex characters of the spec hash, so anyone can read the market account and check it against the public spec file.
- **Trades and claims:** signed in the browser and sent straight to the pm-AMM program, with no custodian. A network fee is a fraction of a cent.
- **Settlement:** resolution, outcome tokens and claims run through the pm-AMM program.
- **Audit anchor:** with `ANCHOR_AUDIT=1` each post-resolve audit head is written to Solana as a memo `rulecast:audit:v1:<head>` (about 5,000 lamports per resolve, paid by the server wallet).
- **Cluster:** devnet only. The app server refuses any RPC other than `api.devnet.solana.com` (`lib/pmamm.ts`).

## How Gemini and CoinGecko are used

- **Gemini** (`lib/llm.ts`, default `gemini-3.5-flash-lite`): drafts specs, and judges free-text markets. Without `GEMINI_API_KEY` an offline mock is used, and it never resolves a market. Drafts are limited to 5 per minute per IP.
- **CoinGecko:** the source for `price` template markets. `GET /api/price?coin=bitcoin|ethereum|solana` returns the price, cached 60 s.
- **GitHub:** the source for `stars` and `release` template markets.

## Public creation, resolver, burner wallet

- **Public creation** is off unless `PUBLIC_CREATION=1`. Caps: 10 public markets in total (`PUBLIC_MARKET_CAP`), 4 per rolling 24h (`PUBLIC_DAILY_CAP`), 3 per IP per day (`PUBLIC_PER_IP_DAILY`), a deadline at most 30 days out, allowlisted sources only. The server keeps funds for the admin: public creation needs `MIN_SERVER_*` plus `ADMIN_RESERVED_MARKETS` (default 2) times (50 mUSDC + 0.05 SOL), else 503 `low_funds`. An admin token skips the public caps, the 30-day limit and the funds check, but not the source allowlist or the template check. `GET /api/create-config` returns the live caps and usage.
- **Pending creates:** if the chain call throws, the transaction may still have landed. The create is logged to `DATA_DIR/pending-creates.jsonl` and counts toward the caps. This is conservative by design. Resubmitting a spec with a pending entry returns 409.
- **Auto-resolve** is on unless `AUTO_RESOLVE=0`. It ticks every 60 s, makes at most 2 automatic attempts per market, and a manual final attempt is admin-only (`POST /api/resolve/:id`). Retry backoff is 60 s for templates and 600 s for LLM markets, up to 3 attempts in total. LLM-judged markets are limited to `AUTO_RESOLVE_MAX_PER_HOUR` per hour.
- **Source fetch:** the allowlist is enforced on redirects, private IPs are blocked, the body is capped at 2 MiB, the timeout is 10 s, and at most 3 redirects are followed.
- **Audit log:** each entry stores `prevEntryHash` and `entryHash`, plus the spec hash, source URL, snapshot hash, model, prompt hash, raw output, verdict and transaction signature. View it at `/audit`, as JSON at `/api/audit`, raw at `/api/audit/raw`, or verify it with `npm run verify-audit` (add `-- --anchor` to check the Solana memo). A failed source fetch is not logged but still uses one of the 3 attempts.
- **Verify panel:** on a resolved market page, "Run checks" re-checks the resolver's work in your browser from the raw files (spec, snapshot, audit log).
- **Burner wallet:** one-tap devnet trading, funded by the pm-AMM faucet. SOL arrives with the faucet drip only when the faucet has it enabled.

## Trust and limits

**A fixed rule is not the same as a correct resolution.**

- The resolver is centralized: one server wallet resolves on-chain.
- The audit log is tamper-evident, not trustless. It shows that history changed, not that the resolver judged correctly.
- The decision gate checks that a verbatim quote of at least 20 characters exists in the fetched source. It does not prove the quote supports the verdict. **Known failure:** market 8183824035771 (Agave README validator count) resolved NO on a quote that does not support NO.
- Low confidence or UNCLEAR results go to HOLD. A market held 3 times stays held.
- Mock USDC only. Devnet only.
- The store is file-backed (`DATA_DIR`) with in-process guards. Run a single server instance. The rate limiter is in-memory, per process.
- Without `RATE_LIMIT_IP_HEADER` set behind the proxy, a client can rotate `X-Forwarded-For` to evade the draft and per-IP creation limits.

What you are trusting:

- **The RuleCast operator:** to run the server, the one resolver key and the database that decide what is shown.
- **The named source:** the market resolves against whatever the source page shows when it is fetched.
- **Gemini:** for free-text markets, within the gate above.
- **The Solana RPC the server queries.**

## Known limits and not verified live

- A live Gemini draft was tested through the API on Dec 8, 2026. Gemini sometimes returns a 503, and the draft then needs to be run again.
- The audit anchor memo content was not read on-chain for every record.
- The burner wallet depends on the pm-AMM faucet, which may be capped.
- The public devnet RPC rate-limits (429). After a restart, `/api/stats` takes several minutes to recover.

## Setup

Requires a current Node.js LTS and npm, and a Solana wallet set to devnet.

```sh
npm install
cp .env.example .env
npm run dev
```

Environment variables (see `.env.example`):

| Name | Purpose |
| --- | --- |
| `DEVNET_SECRET_KEY` | Server wallet key. Devnet throwaway only. |
| `DEVNET_SECRET_KEY_2` | Optional second throwaway trader key. |
| `RPC_URL` | Solana RPC. Must be api.devnet.solana.com. |
| `ADMIN_TOKEN` | Bearer token. Required to resolve markets and to create uncapped admin markets. |
| `PUBLIC_CREATION` | Must be `1` to allow public creation; anything else disables it. |
| `PUBLIC_MARKET_CAP` | Max public markets in total. Default `10`. |
| `PUBLIC_DAILY_CAP` | Max public markets per rolling 24h. Default `4`. |
| `PUBLIC_PER_IP_DAILY` | Max public markets per IP per day. Example `3`. |
| `PUBLIC_MAX_DEADLINE_DAYS` | Max days to the deadline of a public market. Example `30`. |
| `ADMIN_RESERVED_MARKETS` | Public creation also needs funds for this many admin markets (50 mUSDC + 0.05 SOL each). Default `2`. |
| `MIN_SERVER_SOL` | Public creation is refused below this server SOL balance. Example `0.1`. |
| `MIN_SERVER_USDC` | Public creation is refused below this server mUSDC balance. Example `60`. |
| `AUTO_RESOLVE` | `0` disables the auto-resolver. On by default. |
| `AUTO_RESOLVE_MAX_PER_HOUR` | Max LLM-judged auto-resolves per hour. Default `20`. |
| `AUTO_RESOLVE_START_DELAY_SEC` | Delay before the auto-resolver starts. Default `30`. |
| `ANCHOR_AUDIT` | `1` writes each post-resolve audit head to Solana via a memo tx. |
| `ALLOWED_SOURCE_HOSTS` | Comma-separated source hosts. Unset uses the defaults. |
| `RATE_LIMIT_IP_HEADER` | Header that carries the real client IP for rate limiting. |
| `DATA_DIR` | Where specs, snapshots, markets and the audit log are stored. Default `data`. |
| `GEMINI_API_KEY` | Optional. Empty means the offline mock LLM. |
| `GEMINI_MODEL` | Gemini model name. Default `gemini-3.5-flash-lite`. |

Funds:

- Get mock USDC from the pm-AMM faucet: `POST https://pm-amm-devnet.vercel.app/api/faucet` with a JSON body `{"wallet":"<base58 pubkey>"}`. It gives 1,000 mUSDC per claim, one claim per wallet per hour, per https://predict-pm-amm.dev/llms.txt. It may also drip a little devnet SOL, but do not rely on it. Get devnet SOL from https://faucet.solana.com.
- The server wallet (`DEVNET_SECRET_KEY`) needs devnet SOL and mock USDC. Each market creation deposits 50 mUSDC.

### Checks

```sh
npm test
npm run typecheck
npm run build
```

`npm test` runs `tsx --test "test/**/*.test.ts"`. After `npm install` it needs no network and no `.env`. There is no `start` script in `package.json`. To serve a production build, run `npx next start`.

## Architecture

- `lib/pmamm.ts`: SDK wrapper (create, swap, resolve, claim, devnet guard).
- `lib/spec.ts`: zod schema, deadline check, hash.
- `lib/canonical.ts`: canonical JSON, market name, browser chain verifier.
- `lib/resolver.ts`: resolution pipeline, decide, attempt cap.
- `lib/audit.ts`: hash-chained JSONL.
- `lib/llm.ts`: Gemini client plus offline mock.
- `lib/sources.ts`: host allowlist.
- `lib/safefetch.ts`: SSRF-safe fetch.
- `lib/store.ts`: file store.
- `lib/ratelimit.ts`: in-memory rate limiter and client IP lookup.
- `lib/quote.ts`: swap quote math with the 2% fee.
- `lib/admin.ts`: bearer token gate.
- `app/api/draft`: POST, public, rate-limited.
- `app/api/markets`: GET public list, POST admin create.
- `app/api/resolve/[id]`: POST, admin.
- `app/api/audit` and `app/api/audit/raw`: audit log as JSON and raw.
- `scripts/verify-audit.ts`, `scripts/devnet-cycle.ts`, `scripts/spike.ts` (uses a weaker host check, so only point it at devnet), `scripts/readonly.ts` (read-only, no SOL needed).

## Deployment

The live instance runs the Next.js production build as a systemd service behind Caddy, which terminates HTTPS. `DATA_DIR` points at a persistent directory. Run one instance only. The live Caddy config uses `header_up X-Real-IP {remote_host}` with `RATE_LIMIT_IP_HEADER=x-real-ip`, behind exactly one proxy. Set `RATE_LIMIT_IP_HEADER` to match your proxy. With it set, the first value of that header is used, and a missing or non-IP value falls into one shared `unknown` bucket.

## Roadmap

- Multi-party resolution with a dispute window.
- Tighter rules for LLM-judged markets: require the quote to contain the number or entity the rule names.
- A shared store and rate limiter so more than one instance can run.
- Mainnet only after an audit.

## License

MIT. See [LICENSE](LICENSE).
