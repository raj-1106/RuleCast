import { getLlm } from "./llm";
import { fetchMarketState, resolve } from "./pmamm";
import type { ResolverDeps } from "./resolver";
import { safeFetch } from "./safefetch";
import { isAllowedSourceHost } from "./sources";

export function realResolverDeps(): ResolverDeps {
  return {
    fetchSource: (u, o) => safeFetch(u, { allowHost: isAllowedSourceHost, allow404: o?.allow404 }),
    llm: getLlm(),
    resolveOnChain: resolve,
    readState: async (pda) => {
      const { resolved, winningSide } = await fetchMarketState(pda);
      return { resolved, winningSide };
    },
    nowSec: () => Math.floor(Date.now() / 1000),
  };
}
