// Seeds devnet with demo markets through the admin create path (handleCreate), then resolves them later.
//
//   npm run seed                      dry-run (default): builds and validates every spec, prints plan and cost. No network.
//   npm run seed -- --execute --yes   create the markets (spends devnet SOL and mUSDC from the server wallet)
//   npm run seed -- --resolve-only --server-auto-resolve-off --yes   resolve seeded markets past their deadline, then anchor (ANCHOR_AUDIT=1 only)
//   flags: --count N, --btc-threshold X, --faucet (with --execute), --new-set (with --execute)
//
// --resolve-only needs --server-auto-resolve-off: you acknowledge the web server is stopped or runs with AUTO_RESOLVE=0.
// The resolver's inFlight guard is per process, so this script and the server's auto-resolver could otherwise resolve
// the same market at once (double spend, forked audit chain). The flag is a promise; the script cannot check it.
// --execute refuses when seed-run.json already lists markets (a second set would be a duplicate); pass --new-set to override.
// Both --execute and --resolve-only take ${DATA_DIR}/seed.lock (created with the wx flag, removed in finally), so two
// seed runs cannot overlap. After a hard kill the lock may stay: delete it by hand once no seed run is alive.
//
// Needs in the environment (or .env, loaded only by --execute / --resolve-only through lib/pmamm):
// DEVNET_SECRET_KEY, ADMIN_TOKEN, optional DATA_DIR, GEMINI_API_KEY (LLM market), ANCHOR_AUDIT=1.
//
// Cost per market: 50 mUSDC deposit + ~0.05 SOL (rent, fees), plus ~5000 lamports per resolve tx (and per anchor memo).
// The LLM market (HELD demo) costs up to 6 Gemini calls: 3 resolve attempts (MAX_RESOLVE_ATTEMPTS) x (1 call + 1 retry on error).
// --faucet: the devnet faucet gives 1,000 mUSDC per wallet per hour. Its SOL drip is optional and often off, so the
// server wallet must already hold SOL.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { explorerTx } from "../lib/constants";
import { handleCreate } from "../lib/createMarket";
import { publicConfig } from "../lib/publicCreate";
import { MarketSpec } from "../lib/spec";
import { getMarket, dataDir } from "../lib/store";
import { templateSpec, templateSourceUrl, type Template } from "../lib/templates";

export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const MIN = 60;
const DAY = 86400;
const MIN_LEAD_SEC = 390;
const BTC_ATH = 126_080; // CoinGecko all-time high, 2025-10-06
const USDC_PER_MARKET = 50;
const SOL_PER_MARKET = 0.05;
const RESOLVE_FEE_SOL = 5000 / 1e9;
const nowSec = () => Math.floor(Date.now() / 1000);

export type SeedItem = {
  key: string;
  kind: "price" | "stars" | "release" | "llm";
  expect: "YES" | "NO" | "HELD" | "open";
  spec: MarketSpec;
  geminiCalls: number;
};
export type SeedOpts = { btcThreshold?: number; count?: number };

// Thresholds below are static guesses (no network at plan time): bitcoin 1000 and agave 500 stars are far below any
// plausible live value, the ETH and SOL ones are only for open markets and need not be exact.
const DEFS: { key: string; expect: SeedItem["expect"]; offset: number; make: (deadline: number, o: SeedOpts) => MarketSpec & { template?: Template }; geminiCalls?: number }[] = [
  {
    key: "gambhir", expect: "open", offset: 28 * DAY,
    make: (d) => ({
      question: "As of the deadline, does the BBC Sport cricket page report that Gautam Gambhir has resigned as India head coach?",
      resolvesYesIf: "As of the deadline, the page reports that Gautam Gambhir has resigned as India head coach.",
      resolvesNoIf: "As of the deadline, the page does not report that Gautam Gambhir has resigned as India head coach.",
      sourceUrl: "https://www.bbc.com/sport/cricket",
      deadline: d,
    }),
  },
  {
    key: "rohit", expect: "open", offset: 28 * DAY,
    make: (d) => ({
      question: "As of the deadline, does the BBC Sport cricket page report that Rohit Sharma has been named India captain for the 2027 Cricket World Cup?",
      resolvesYesIf: "As of the deadline, the page reports that Rohit Sharma has been named India captain for the 2027 Cricket World Cup.",
      resolvesNoIf: "As of the deadline, the page does not report that Rohit Sharma has been named India captain for the 2027 Cricket World Cup.",
      sourceUrl: "https://www.bbc.com/sport/cricket",
      deadline: d,
    }),
  },
  {
    key: "messi-ronaldo", expect: "open", offset: 14 * DAY,
    make: (d) => ({
      question: "As of the deadline, does messivsronaldo.app show Lionel Messi with more goals than Cristiano Ronaldo in 2026?",
      resolvesYesIf: "As of the deadline, the page shows Lionel Messi with more 2026 calendar-year goals than Cristiano Ronaldo.",
      resolvesNoIf: "As of the deadline, the page shows Lionel Messi with the same or fewer 2026 calendar-year goals than Cristiano Ronaldo.",
      sourceUrl: "https://www.messivsronaldo.app/",
      deadline: d,
    }),
  },
  { key: "btc-ath", expect: "NO", offset: 7 * MIN, make: (d, o) => templateSpec({ kind: "price", coin: "bitcoin", vs: "usd", threshold: o.btcThreshold ?? BTC_ATH }, d) },
  { key: "agave-stars", expect: "YES", offset: 8 * MIN, make: (d) => templateSpec({ kind: "stars", owner: "anza-xyz", repo: "agave", threshold: 500 }, d) },
  {
    // The README does not state a validator count, so the LLM must answer UNCLEAR and the market is HELD ("Under review").
    key: "held-llm", expect: "HELD", offset: 7 * MIN, geminiCalls: 6,
    make: (d) => ({
      question: "Does the agave README state a Solana mainnet validator count of 1,000 or more as of the deadline?",
      resolvesYesIf: "The page states that the Solana mainnet validator count is 1,000 or more as of the deadline.",
      resolvesNoIf: "The page states that the Solana mainnet validator count is below 1,000 as of the deadline.",
      sourceUrl: "https://github.com/anza-xyz/agave",
      deadline: d,
    }),
  },
  { key: "eth-week", expect: "open", offset: 7 * DAY, make: (d) => templateSpec({ kind: "price", coin: "ethereum", vs: "usd", threshold: 3000 }, d) },
  { key: "sol-fortnight", expect: "open", offset: 14 * DAY, make: (d) => templateSpec({ kind: "price", coin: "solana", vs: "usd", threshold: 200 }, d) },
];

const kindOf = (s: MarketSpec): SeedItem["kind"] => s.template?.kind ?? "llm";

export function buildSeedPlan(now: number, o: SeedOpts = {}): SeedItem[] {
  return DEFS.slice(0, o.count ?? DEFS.length).map((d) => {
    const deadline = now + d.offset;
    if (d.offset < MIN_LEAD_SEC) throw new Error(`${d.key}: lead below ${MIN_LEAD_SEC}s`);
    const spec = MarketSpec.parse(d.make(deadline, o));
    return { key: d.key, kind: kindOf(spec), expect: d.expect, spec, geminiCalls: d.geminiCalls ?? 0 };
  });
}

export function estimateCost(plan: SeedItem[]): { usdc: number; sol: number; geminiCalls: number } {
  const n = plan.length;
  return { usdc: n * USDC_PER_MARKET, sol: n * SOL_PER_MARKET + n * RESOLVE_FEE_SOL, geminiCalls: plan.reduce((s, p) => s + p.geminiCalls, 0) };
}

export type Args = { mode: "dry-run" | "execute" | "resolve-only"; yes: boolean; faucet: boolean; newSet: boolean; serverAutoResolveOff: boolean; count?: number; btcThreshold?: number };

export function parseArgs(argv: string[], isTTY = !!process.stdin.isTTY): Args {
  const modes: Args["mode"][] = [];
  let yes = false, faucet = false, newSet = false, serverAutoResolveOff = false, count: number | undefined, btcThreshold: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") modes.push("dry-run");
    else if (a === "--execute") modes.push("execute");
    else if (a === "--resolve-only") modes.push("resolve-only");
    else if (a === "--yes") yes = true;
    else if (a === "--faucet") faucet = true;
    else if (a === "--new-set") newSet = true;
    else if (a === "--server-auto-resolve-off") serverAutoResolveOff = true;
    else if (a === "--count") {
      count = Number(argv[++i]);
      if (!Number.isInteger(count) || count < 1) throw new Error("--count needs a positive integer");
    } else if (a === "--btc-threshold") {
      btcThreshold = Number(argv[++i]);
      if (!Number.isFinite(btcThreshold) || btcThreshold <= 0) throw new Error("--btc-threshold needs a positive number");
    } else throw new Error(`unknown argument ${a}`);
  }
  if (modes.length > 1) throw new Error("use only one of --dry-run, --execute, --resolve-only");
  const mode = modes[0] ?? "dry-run";
  if (faucet && mode !== "execute") throw new Error("--faucet requires --execute");
  if (newSet && mode !== "execute") throw new Error("--new-set requires --execute");
  if (mode === "resolve-only" && !serverAutoResolveOff) {
    throw new Error("refusing: --resolve-only needs --server-auto-resolve-off, confirming the server is stopped or runs with AUTO_RESOLVE=0 (otherwise it can double-resolve and fork the audit chain)");
  }
  if (mode !== "dry-run" && !yes && !isTTY) throw new Error(`refusing: --${mode} needs --yes when stdin is not a TTY`);
  return { mode, yes, faucet, newSet, serverAutoResolveOff, ...(count !== undefined && { count }), ...(btcThreshold !== undefined && { btcThreshold }) };
}

export type Row = { id: number; kind: string; deadline: number; sig?: string | null; note?: string };

export function summaryTable(rows: Row[]): string {
  const head = ["id", "kind", "deadline", "tx sig", "explorer", "page", "note"];
  const body = rows.map((r) => [
    String(r.id), r.kind, new Date(r.deadline * 1000).toISOString(), r.sig ?? "-", r.sig ? explorerTx(r.sig) : "-", `/m/${r.id}`, r.note ?? "",
  ]);
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  return [head, ...body].map((r) => r.map((c, i) => c.padEnd(w[i])).join(" | ").trimEnd()).join("\n");
}

export function dryRun(plan: SeedItem[], log: (s: string) => void = console.log, btcFromLive = false, title = "dry-run: nothing is sent, no network is used"): void {
  const cost = estimateCost(plan);
  const cfg = publicConfig(process.env);
  log(title);
  for (const it of plan) {
    log(`- ${it.key} [${it.kind}] expected ${it.expect}, deadline ${new Date(it.spec.deadline * 1000).toISOString()}`);
    log(`    ${it.spec.question}`);
    log(`    source ${it.spec.sourceUrl}${it.geminiCalls ? ` (LLM, up to ${it.geminiCalls} Gemini calls)` : ""}`);
  }
  if (btcFromLive && plan.some((p) => p.key === "btc-short")) log(`btc-short threshold is a placeholder (${BTC_ATH}); --execute fetches the live price once unless --btc-threshold is given`);
  log(`markets ${plan.length}, cost estimate: ${cost.usdc} mUSDC, ${cost.sol.toFixed(6)} SOL, ${cost.geminiCalls} Gemini calls`);
  log(`server wallet must hold at least ${cost.usdc + Number(cfg.minUsdcMicro) / 1e6} mUSDC and ${(cost.sol + cfg.minSolLamports / 1e9).toFixed(6)} SOL (estimate plus MIN_SERVER_USDC / MIN_SERVER_SOL)`);
}

const seedRunFile = () => path.join(dataDir(), "seed-run.json");
type RunEntry = { id: number; key: string; kind: string; expect: string; specHash: string; deadline: number; createSig: string };
const readRun = (): RunEntry[] => {
  try {
    return JSON.parse(fs.readFileSync(seedRunFile(), "utf8")).markets ?? [];
  } catch (e: any) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
};
const writeRun = (markets: RunEntry[]) => {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(seedRunFile(), JSON.stringify({ markets }, null, 2));
};

export function assertFreshSet(existing: number, newSet: boolean): void {
  if (existing > 0 && !newSet) throw new Error(`refusing: seed-run.json already lists ${existing} market(s); pass --new-set to seed another set`);
}

export async function withSeedLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, "seed.lock");
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch (e: any) {
    if (e.code === "EEXIST") throw new Error(`refusing: ${lock} exists, another seed run is active (delete it if none is)`);
    throw e;
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

async function confirm(n: number): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(`Type ${n} to confirm: `)).trim() === String(n);
  } finally {
    rl.close();
  }
}

async function liveBtcThreshold(): Promise<number> {
  const { safeFetch } = await import("../lib/safefetch");
  const { isAllowedSourceHost } = await import("../lib/sources");
  const url = templateSourceUrl({ kind: "price", coin: "bitcoin", vs: "usd", threshold: 1 });
  const { body } = await safeFetch(url, { allowHost: isAllowedSourceHost });
  const price = JSON.parse(body.toString("utf8"))?.bitcoin?.usd;
  if (typeof price !== "number" || !Number.isFinite(price)) throw new Error("CoinGecko price missing in response");
  return Math.round(price / 100) * 100;
}

async function execute(a: Args, log = console.log): Promise<void> {
  const pm = await import("../lib/pmamm"); // also loads .env via dotenv
  const { DEVNET_RPC } = await import("../lib/constants");
  pm.assertDevnet(process.env.RPC_URL || DEVNET_RPC);
  const token = process.env.ADMIN_TOKEN?.trim();
  if (!token) throw new Error("ADMIN_TOKEN not set");
  const wallet = pm.getClient().walletPubkey().toBase58();
  const show = async () => {
    const f = await pm.serverFunds();
    log(`server wallet ${wallet}: ${f.lamports / 1e9} SOL, ${Number(f.usdcMicro) / 1e6} mUSDC`);
    return f;
  };
  assertFreshSet(readRun().length, a.newSet);
  let funds = await show();
  const opts: SeedOpts = { count: a.count, btcThreshold: a.btcThreshold ?? (await liveBtcThreshold()) };
  const plan = buildSeedPlan(nowSec(), opts);
  dryRun(plan, log, false, "plan");
  if (!a.yes && !(await confirm(plan.length))) throw new Error("not confirmed");
  if (a.faucet) {
    const res = await fetch(FAUCET_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) });
    if (!res.ok) throw new Error(`faucet HTTP ${res.status}`);
    log("faucet ok");
    funds = await show();
  }
  const cost = estimateCost(plan);
  const cfg = publicConfig(process.env);
  if (funds.lamports < cost.sol * 1e9 + cfg.minSolLamports || funds.usdcMicro < BigInt(cost.usdc) * 1_000_000n + cfg.minUsdcMicro) {
    throw new Error("refusing: server wallet is below the estimate plus MIN_SERVER thresholds");
  }

  const done: RunEntry[] = [];
  const rows: Row[] = [];
  const finish = (code: number) => {
    if (rows.length) log(summaryTable(rows));
    if (code) process.exitCode = code;
  };
  for (let i = 0; i < plan.length; i++) {
    const item = buildSeedPlan(nowSec(), opts)[i]; // fresh deadline, just before the create
    const req = new Request("http://seed.local/api/create", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ spec: item.spec }),
    });
    const res = await handleCreate(req, { createMarket: pm.createMarket, serverFunds: pm.serverFunds, nowSec });
    const body: any = await res.json().catch(() => ({}));
    if (res.status !== 201) {
      log(`FAILED ${item.key}: HTTP ${res.status} ${JSON.stringify(body.error ?? body)}`);
      log(`created before the failure: ${done.length}`);
      finish(1);
      return;
    }
    done.push({ id: body.marketId, key: item.key, kind: item.kind, expect: item.expect, specHash: body.specHash, deadline: item.spec.deadline, createSig: body.signature });
    writeRun([...readRun(), done[done.length - 1]]);
    rows.push({ id: body.marketId, kind: item.kind, deadline: item.spec.deadline, sig: body.signature, note: item.key });
  }
  finish(0);
}

async function resolveOnly(a: Args, log = console.log): Promise<void> {
  await import("../lib/pmamm"); // loads .env via dotenv before anything reads DATA_DIR
  const { resolveById, ResolveError } = await import("../lib/resolver");
  const { realResolverDeps } = await import("../lib/resolverDeps");
  const { anchorAuditHead } = await import("../lib/anchor");
  const now = nowSec();
  const due = readRun().filter((e) => {
    const m = getMarket(e.id);
    if (!m || m.status === "resolved" || now < e.deadline) return false;
    if (e.expect === "HELD" && (m.status === "held" || !process.env.GEMINI_API_KEY)) return false; // LLM market: needs Gemini, no repeat spend
    return true;
  });
  log(`${due.length} market(s) to resolve`);
  if (!due.length) return;
  if (!a.yes && !(await confirm(due.length))) throw new Error("not confirmed");
  const rows: Row[] = [];
  const anchors: Promise<unknown>[] = [];
  for (const e of due) {
    try {
      const r = await resolveById(e.id, realResolverDeps());
      anchors.push(anchorAuditHead({ marketId: e.id }).catch(() => {})); // off unless ANCHOR_AUDIT=1
      rows.push({ id: e.id, kind: e.kind, deadline: e.deadline, sig: r.txSig, note: `${e.key} ${r.decision.action === "HOLD" ? `HOLD: ${r.decision.reason}` : r.decision.side.toUpperCase()}` });
    } catch (err: any) {
      const msg = String(err?.message ?? err).split("\n")[0];
      rows.push({ id: e.id, kind: e.kind, deadline: e.deadline, note: `${e.key} ${err instanceof ResolveError ? err.code : "ERROR"}: ${msg}` });
      process.exitCode = 1;
    }
  }
  await Promise.allSettled(anchors); // a CLI would otherwise exit before the memo lands
  log(summaryTable(rows));
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.mode === "dry-run") dryRun(buildSeedPlan(nowSec(), a), console.log, a.btcThreshold === undefined);
  else {
    await import("../lib/pmamm"); // loads .env via dotenv so dataDir() sees DATA_DIR before the lock path is built
    await withSeedLock(dataDir(), () => (a.mode === "execute" ? execute(a) : resolveOnly(a)));
  }
}

if (require.main === module) main().catch((e) => { console.error(String(e?.message ?? e).split("\n")[0]); process.exit(1); });
