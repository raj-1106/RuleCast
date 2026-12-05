import { safeFetch } from "./safefetch";
import { isAllowedSourceHost } from "./sources";
import { templateSourceUrl } from "./templates";

export type Coin = "bitcoin" | "ethereum" | "solana";
type Price = { coin: string; usd: number; fetchedAt: number };
type Deps = { fetch?: (u: string) => Promise<{ body: Buffer }>; now?: () => number };

const TTL_MS = 60_000;
const FAIL_TTL_MS = 30_000;
const cache = new Map<Coin, Price>();
const inFlight = new Map<Coin, Promise<Price>>();
const failures = new Map<Coin, { error: unknown; at: number }>();

export function resetPriceCache() {
  cache.clear();
  inFlight.clear();
  failures.clear();
}

export async function getCoinPrice(coin: Coin, deps: Deps = {}): Promise<Price> {
  const now = deps.now ?? Date.now;
  const doFetch = deps.fetch ?? ((u: string) => safeFetch(u, { allowHost: isAllowedSourceHost }));
  const hit = cache.get(coin);
  if (hit && now() - hit.fetchedAt < TTL_MS) return hit;
  const failed = failures.get(coin);
  if (failed && now() - failed.at < FAIL_TTL_MS) throw failed.error;
  const pending = inFlight.get(coin);
  if (pending) return pending;
  const p = (async () => {
    const { body } = await doFetch(templateSourceUrl({ kind: "price", coin, vs: "usd", threshold: 1 }));
    const json = JSON.parse(body.toString("utf8"));
    const usd = json && typeof json === "object" && Object.hasOwn(json, coin) ? json[coin]?.usd : undefined;
    if (typeof usd !== "number" || !Number.isFinite(usd)) throw new Error("invalid price response");
    const price = { coin, usd, fetchedAt: now() };
    cache.set(coin, price);
    failures.delete(coin);
    return price;
  })().catch((error) => {
    failures.set(coin, { error, at: now() });
    throw error;
  }).finally(() => inFlight.delete(coin));
  inFlight.set(coin, p);
  return p;
}
