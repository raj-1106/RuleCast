# RuleCast

Turn a tweet into a prediction market with rules you can check.

Live: https://32.236.133.192.sslip.io/

The live instance runs on Solana devnet with mock USDC. There is no real value.

## How it works

1. Paste a tweet or article.
2. Gemini drafts a spec: a question, YES and NO rules, a source URL and a deadline. The source must be on a host allowlist. Defaults: github.com, raw.githubusercontent.com, gist.githubusercontent.com, api.coingecko.com, hermes.pyth.network, apnews.com, bbc.com, bbc.co.uk, coindesk.com, theblock.co, messivsronaldo.app. Set your own with `ALLOWED_SOURCE_HOSTS`. X/Twitter is not used as a source. The deadline must be at least 6 minutes ahead.
3. The spec is canonicalized (sorted keys, NFC) and hashed with SHA-256. The first 12 hex characters of the hash go into the on-chain market name. The full spec is served at `/specs/<hash>.json`.
4. The server wallet creates the market on pm-AMM on Solana devnet. Public creation is opt-in (`PUBLIC_CREATION=1`) and capped (see Public creation below). Admin creation (bearer `ADMIN_TOKEN`) bypasses the public caps and the funds reserve, and resolving is admin-only. Viewing and trading are public. Users trade YES or NO from their own wallets or a devnet burner wallet.
5. After the deadline, auto-resolve runs the resolver by default (set `AUTO_RESOLVE=0` to turn it off), and the admin can trigger a final manual attempt (`POST /api/resolve/:id`). It fetches the source with an SSRF-guarded fetcher: the allowlist is enforced on redirects, private IPs are blocked, the body is capped at 2 MiB, the timeout is 10 s, and at most 3 redirects are followed. The LLM must return a verdict, a confidence and a quote. The market resolves YES or NO only if the quote is at least 20 characters, confidence is at least 0.8, and the quote appears verbatim (after whitespace and NFC normalization) in the fetched snapshot. Otherwise the market is held. A held or open market can be retried, up to 3 attempts in total.
6. Every decision and transaction is appended to a hash-chained JSONL audit log. Each entry stores `prevEntryHash` and `entryHash`, plus the spec hash, source URL, snapshot hash, model, prompt hash, raw output, verdict and tx signature. View it at `/audit`, as JSON at `/api/audit`, raw at `/api/audit/raw`, or verify it with `npm run verify-audit`. A failed source fetch is not logged but still uses one of the 3 attempts.
7. Winners claim from their own wallet on the market page. The claim panel detects a winning-share balance.

## Real user and problem

Users: communities, creators and DAOs that want a small market on a public, checkable fact, with auditable resolution.

One flow: a maintainer asks "Will repo X have release v2.0 published as of Dec 31?" and points the source at the GitHub releases API (allowlisted). Followers trade YES or NO with a burner wallet. After the deadline the resolver fetches the page and quotes it. Anyone can check the quote and the audit chain.

## Public creation, stats, burner wallet

- Public market creation is opt-in: it is off unless `PUBLIC_CREATION=1`. Caps: 10 public markets in total (`PUBLIC_MARKET_CAP`), 4 per rolling 24h (`PUBLIC_DAILY_CAP`), 3 per IP per day (`PUBLIC_PER_IP_DAILY`), a deadline at most 30 days out, allowlisted sources only. Hitting the daily cap returns 403 `public_daily_cap` with `Retry-After`. The server also keeps funds for the admin: public creation needs `MIN_SERVER_*` plus `ADMIN_RESERVED_MARKETS` (default 2) times (50 mUSDC + 0.05 SOL), else 503 `low_funds`. An admin token skips the public caps, the 30-day deadline limit and the whole funds check (not just the reserve), but not the source allowlist or the template check. Each public market costs the server wallet 50 mUSDC plus about 0.05 SOL. If the chain call throws, the tx may still have landed: the create is logged to `DATA_DIR/pending-creates.jsonl` (spec hash and time, no IP) and counts toward the total cap permanently and toward the daily cap for 24h. Unknown errors, including RPC failures before the tx was sent, are recorded the same way and use up a cap slot; this is conservative by design. Only a tx that was rejected before send (preflight or simulation failure) or that landed and failed is not logged. Resubmitting a spec with a pending entry returns 409: permanently when the entry is known to have landed (it has a market id, but no record was saved), and for 24h otherwise. `GET /api/create-config` returns the live caps and usage.
- Templates: `/new` offers three deterministic templates: `price` (bitcoin, ethereum or solana in usd at or above a threshold, from CoinGecko), `stars` (a GitHub repo at or above N stars) and `release` (a GitHub release tag exists). The server rebuilds the spec text from the template and rejects a spec that differs. Template markets resolve without the LLM.
- Auto-resolve is on unless `AUTO_RESOLVE=0`. It ticks every 60 s after `AUTO_RESOLVE_START_DELAY_SEC` (default 30), resolves due markets, and makes at most 2 automatic attempts per market. LLM-judged markets need `GEMINI_API_KEY` and are limited to `AUTO_RESOLVE_MAX_PER_HOUR` (default 20) per hour.
- `GET /api/price?coin=bitcoin|ethereum|solana` returns the CoinGecko price, cached 60 s. `GET /api/snapshots/<hash>` returns the raw fetched source for a snapshot hash.
- Verify panel: on a resolved market page (`/m/<id>`), "Verify it yourself" re-checks the resolver's work in your browser from the raw files (spec, snapshot, audit log).
- `/stats` page and `/api/stats`: devnet, mUSDC, the newest 30 markets, the last 100 signatures of each.
- A devnet burner wallet with one-tap trading. It is funded by the pm-AMM faucet. SOL arrives with the faucet drip when the faucet has it enabled.
- Optional audit anchor: with `ANCHOR_AUDIT=1` each post-resolve audit head is written to Solana in a memo tx (about 5000 lamports per resolve, paid by the server wallet).

## Why pm-AMM

- Markets are created on-chain through `@pm-amm/sdk` (`lib/pmamm.ts`), with a 50 mUSDC creator deposit.
- Users swap YES or NO against the pool. Quotes and the slippage-bounded minimum output are computed in the browser from pool state (`lib/quote.ts`, `components/TradePanel.tsx`). The quote scales liquidity with the time left to `endTs` (`lib/quote.ts:10-14`).
- The swap fee is 2% on the USDC leg, split 50% protocol and 50% market creator. YES<->NO swaps are free (`node_modules/@pm-amm/sdk/llms.txt:18`).
- Winners call `claimWinnings` after resolution.
- Each open market page has a Pool panel (reserves, YES price, effective liquidity, total LP shares, and the price impact of a 10 USDC YES buy) and an "Add liquidity" form that calls `depositLiquidity` (`lib/liquidity.ts`, `components/PoolPanel.tsx`, `components/LiquidityPanel.tsx`). Withdrawing liquidity is not built.

## Why Solana

- The market name ends with the first 12 hex characters of the spec hash, so anyone can read the market account and check it against the public spec file.
- Trades and claims are signed in the browser and sent straight to the pm-AMM program, with no custodian. A network fee is a fraction of a cent.
- Resolution, outcome tokens and claims run through the pm-AMM program. With `ANCHOR_AUDIT=1` the audit log head is also written to Solana as a memo transaction.

## Devnet results (as of Dec 7, 2026)

- 10 markets, 4 resolved. Counted on the pm-AMM program across those markets: 10 `InitializeMarket`, 11 `DepositLiquidity`, 29 `Swap`, 4 `ResolveMarket`, 1 `ClaimWinnings`, plus 3 memo anchors of the audit head.
- 3 unique wallets, 29 trades, about 784 mUSDC of volume. These wallets are one team key and two wallets funded by the team for testers. They are not independent users.
- The full create, trade, resolve and claim loop has run on-chain once, on market 102320544441688. That market was created before the "as of the deadline" wording rule below, so it would be rejected today.
- Template markets (price, GitHub stars) resolved automatically without the LLM. One resolver key signs every resolution.

Devnet details:

- Program id: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- SDK: `@pm-amm/sdk` 0.2.0
- Mock USDC mint: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`

## Trust model and limits

- The resolver is centralized: the server wallet resolves on-chain.
- The audit log is tamper-evident, not trustless. It shows that history changed, not that the resolver judged correctly. Check the hash chain with `npm run verify-audit`.
- With `ANCHOR_AUDIT=1` the audit head is also written to Solana in a memo tx. Check it with `npm run verify-audit -- --anchor`.
- The decision gate requires a verbatim quote of at least 20 characters from the fetched source. It checks only that the quote exists in the source. It does not prove the quote supports the verdict. Known failure: market 8183824035771 (Agave README validator count) resolved NO on a quote that does not support NO.
- Low confidence or UNCLEAR results go to HOLD.
- The resolver prompt gets the deadline and the fetch time. Questions must be phrased "as of the deadline", because one snapshot is fetched after the deadline. Drafts using "before/by the deadline" or "at any point" are rejected.
- Devnet only. The app server refuses any RPC other than api.devnet.solana.com (lib/pmamm.ts). scripts/spike.ts uses a weaker substring check, so only point it at devnet.
- Mock USDC only.
- The store is file-backed (`DATA_DIR`) with in-process guards. Run a single server instance.
- The rate limiter is in-memory, per process.
- Drafts are limited to 5 per minute per IP (`POST /api/draft` only).
- Without `GEMINI_API_KEY` an offline mock LLM is used. It never resolves a market.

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
- `app/specs/[hash]`: stored spec by hash.
- Pages: `/`, `/new`, `/markets`, `/m/[id]`, `/audit`, `/stats`.
- `scripts/verify-audit.ts`, `scripts/devnet-cycle.ts`, `scripts/spike.ts`.
- `scripts/readonly.ts`: read-only check, lists markets and reads one price, no SOL needed.

## Run locally

Prerequisites: a current Node.js LTS and npm, and a Solana wallet set to devnet.

```
npm install
cp .env.example .env
```

Environment variables (see `.env.example`):

| Name | Purpose |
| --- | --- |
| `DEVNET_SECRET_KEY` | Server wallet key. Devnet throwaway only. |
| `DEVNET_SECRET_KEY_2` | Optional second throwaway trader key. |
| `RPC_URL` | Solana RPC. Must be api.devnet.solana.com. |
| `ADMIN_TOKEN` | Bearer token. Required to resolve markets and to create uncapped admin markets. |
| `PUBLIC_CREATION` | Must be `1` to allow public creation; anything else (or unset) disables it. |
| `PUBLIC_MARKET_CAP` | Max public markets in total. Default `10`. |
| `PUBLIC_DAILY_CAP` | Max public markets per rolling 24h. Default `4`. |
| `ADMIN_RESERVED_MARKETS` | Public creation also needs funds for this many admin markets (50 mUSDC + 0.05 SOL each). Default `2`. |
| `AUTO_RESOLVE` | `0` disables the auto-resolver. On by default. |
| `AUTO_RESOLVE_MAX_PER_HOUR` | Max LLM-judged auto-resolves per hour. Default `20`. |
| `AUTO_RESOLVE_START_DELAY_SEC` | Delay before the auto-resolver starts. Default `30`. |
| `PUBLIC_PER_IP_DAILY` | Max public markets per IP per day. Example `3`. |
| `PUBLIC_MAX_DEADLINE_DAYS` | Max days to the deadline of a public market. Example `30`. |
| `MIN_SERVER_SOL` | Public creation is refused below this server SOL balance. Example `0.1`. |
| `MIN_SERVER_USDC` | Public creation is refused below this server mUSDC balance. Example `60`. |
| `ANCHOR_AUDIT` | `1` writes each post-resolve audit head to Solana via a memo tx. |
| `ALLOWED_SOURCE_HOSTS` | Comma-separated source hosts. Unset uses the defaults. |
| `RATE_LIMIT_IP_HEADER` | Header that carries the real client IP for rate limiting. |
| `DATA_DIR` | Where specs, snapshots, markets and the audit log are stored. Default `data`. |
| `GEMINI_API_KEY` | Optional. Empty means the offline mock LLM. |
| `GEMINI_MODEL` | Gemini model name. Default `gemini-3.5-flash-lite`. |

Commands:

```
npm run dev
npm test
npm run typecheck
npm run build
```

`npm test` runs `tsx --test "test/**/*.test.ts"`. After `npm install`, `npm test` needs no network and no `.env`.

There is no `start` script in `package.json`. To serve a production build, run `npx next start`.

Funds:

- Get mock USDC from the pm-AMM faucet: `POST https://pm-amm-devnet.vercel.app/api/faucet`. It gives 1,000 mUSDC per claim, one claim per wallet per hour, per https://predict-pm-amm.dev/llms.txt. Send a JSON body: `{"wallet":"<base58 pubkey>"}`. The faucet is for mock USDC. During events it may also drip a little devnet SOL to low-balance wallets, but do not rely on it. Get devnet SOL from https://faucet.solana.com.
- The server wallet (`DEVNET_SECRET_KEY`) needs devnet SOL and mock USDC. Each market creation deposits 50 mUSDC.

## Deployment

The live instance runs the Next.js production build as a systemd service behind Caddy, which terminates HTTPS. `DATA_DIR` points at a persistent data directory that holds specs, markets, snapshots and `audit.jsonl`. Run one instance only, because the store is file-backed and the limiter is in memory. The live Caddy config uses `header_up X-Real-IP {remote_host}` with `RATE_LIMIT_IP_HEADER=x-real-ip`, behind exactly one proxy. Set `RATE_LIMIT_IP_HEADER` to match your proxy, or rely on the rightmost `X-Forwarded-For` entry with exactly one trusted proxy.

`RATE_LIMIT_IP_HEADER` must be set behind the proxy. Without it the limiter takes the rightmost `X-Forwarded-For` entry, so a client can rotate a single-value `X-Forwarded-For` header to evade the draft and per-IP creation limits, and requests with no `X-Forwarded-For` all share one `unknown` bucket. With it set, the first value of that header is used, and a missing or non-IP value also falls into `unknown`.

## Roadmap

- Decentralized or multi-party resolution, with a dispute window.
- A shared store and rate limiter so more than one instance can run.
- Mainnet only after an audit.

Pitch video: [add link]

Technical video: [add link]

## License

MIT. See [LICENSE](LICENSE).
