# RuleCast

Turn a tweet into a prediction market with rules you can check.

Live: https://32.236.133.192.sslip.io/

The live instance runs on Solana devnet with mock USDC. There is no real value.

## How it works

1. Paste a tweet or article.
2. Gemini drafts a spec: a question, YES and NO rules, a source URL and a deadline. The source must be on a host allowlist. Defaults: github.com, raw.githubusercontent.com, gist.githubusercontent.com, api.coingecko.com, hermes.pyth.network, apnews.com, bbc.com, bbc.co.uk, coindesk.com, theblock.co. Set your own with `ALLOWED_SOURCE_HOSTS`. X/Twitter is not used as a source. The deadline must be at least 6 minutes ahead.
3. The spec is canonicalized (sorted keys, NFC) and hashed with SHA-256. The first 12 hex characters of the hash go into the on-chain market name. The full spec is served at `/specs/<hash>.json`.
4. The server wallet creates the market on pm-AMM on Solana devnet. Creating and resolving are admin-only during the hackathon (bearer `ADMIN_TOKEN`). Viewing and trading are public. Users trade YES or NO from their own wallets.
5. After the deadline, the operator runs the resolver. It fetches the source with an SSRF-guarded fetcher: the allowlist is enforced on redirects, private IPs are blocked, the body is capped at 2 MiB, the timeout is 10 s, and at most 3 redirects are followed. The LLM must return a verdict, a confidence and a quote. The market resolves YES or NO only if the quote is at least 20 characters, confidence is at least 0.8, and the quote appears verbatim (after whitespace and NFC normalization) in the fetched snapshot. Otherwise the market is held. A held or open market can be retried, up to 3 attempts in total.
6. Every decision and transaction is appended to a hash-chained JSONL audit log. Each entry stores `prevEntryHash` and `entryHash`, plus the spec hash, source URL, snapshot hash, model, prompt hash, raw output, verdict and tx signature. View it at `/audit`, as JSON at `/api/audit`, raw at `/api/audit/raw`, or verify it with `npm run verify-audit`. A failed source fetch is not logged but still uses one of the 3 attempts.
7. Winners claim from their own wallet on the market page.

## Why pm-AMM

- LPs lose value at a uniform rate whatever the price. Paradigm derived this AMM for outcome tokens (Moallemi and Robinson, "pm-AMM: A Uniform AMM for Prediction Markets", Nov 2024, https://www.paradigm.xyz/writing/pm-amm).
- The dynamic form withdraws liquidity toward the deadline.
- The swap fee is 2% on the USDC leg, split 50% protocol and 50% market creator. YES<->NO swaps are free. Source: https://predict-pm-amm.dev/.

Devnet details:

- Program id: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- SDK: `@pm-amm/sdk` 0.2.0
- Mock USDC mint: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`

## Trust model and limits

- The resolver is centralized: one service decides each outcome.
- The audit log is tamper-evident, not trustless. It shows that history changed, not that the resolver judged correctly.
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
- Pages: `/`, `/new`, `/markets`, `/m/[id]`, `/audit`.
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
| `ADMIN_TOKEN` | Bearer token. Required to create and resolve markets. |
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

The live instance runs the Next.js production build as a systemd service behind Caddy, which terminates HTTPS. `DATA_DIR` points at a persistent data directory that holds specs, markets, snapshots and `audit.jsonl`. Run one instance only, because the store is file-backed and the limiter is in memory. Set `RATE_LIMIT_IP_HEADER` to match your proxy, or rely on the rightmost `X-Forwarded-For` entry with exactly one trusted proxy.

## Roadmap

- Decentralized or multi-party resolution, with a dispute window.
- Anchor audit log heads on-chain.
- A shared store and rate limiter so more than one instance can run.
- Mainnet only after an audit.
- Open market creation beyond admin.

Demo video: TODO (link to be added)

## License

MIT. See [LICENSE](LICENSE).
