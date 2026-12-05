import { anchorAuditHead } from "./anchor";
import { autoConfig, createAutoResolver } from "./autoResolve";
import { resolveById } from "./resolver";
import { realResolverDeps } from "./resolverDeps";
import { isAllowedSourceHost } from "./sources";
import { getSpec, listMarkets } from "./store";
import { StoredSpec } from "./spec";

export function startAutoResolver(): boolean {
  const g = globalThis as any;
  const cfg = autoConfig();
  if (g.__rcAuto || !cfg.enabled) return false;
  const resolver = createAutoResolver(cfg, {
    nowSec: () => Math.floor(Date.now() / 1000),
    list: listMarkets,
    readSpec: (h) => {
      const s = getSpec(h);
      return s ? StoredSpec.parse(JSON.parse(s)) : null;
    },
    isAllowed: isAllowedSourceHost,
    log: (s) => console.log(s),
    resolve: async (id) => {
      console.log(`auto-resolve: attempting market ${id}`);
      await resolveById(id, realResolverDeps());
      void anchorAuditHead({ marketId: id }).catch(() => {});
    },
  });
  const t = setTimeout(() => {
    const i = setInterval(() => void resolver.tick(), cfg.intervalSec * 1000);
    i.unref();
    void resolver.tick();
  }, cfg.startDelaySec * 1000);
  t.unref();
  console.log(
    `auto-resolver started: delay ${cfg.startDelaySec}s, interval ${cfg.intervalSec}s, llm available ${cfg.llmAvailable ? "yes" : "no"}, max llm/hour ${cfg.maxLlmPerHour}`,
  );
  g.__rcAuto = true;
  return true;
}
