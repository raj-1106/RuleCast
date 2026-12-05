import { ZodError } from "zod";
import type { MarketRecord } from "./store";
import { isTemplateDeterministic } from "./templates";
import type { AutoStatus } from "./types";

export type AutoConfig = { enabled: boolean; maxLlmPerHour: number; startDelaySec: number; intervalSec: number; llmAvailable: boolean };

export const AUTO_MAX_ATTEMPTS = 2;
export const BACKOFF_LLM_SEC = 600;
export const BACKOFF_TEMPLATE_SEC = 60;

// A ZodError message is multi-line JSON; summarize it as "path: message" pairs.
const firstLine = (e: any) =>
  e instanceof ZodError
    ? e.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
    : String(e?.message ?? e).split("\n")[0];

const intEnv = (v: string | undefined, def: number) => {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isInteger(n) && n >= 0 ? n : def;
};

export function autoConfig(env: Record<string, string | undefined> = process.env): AutoConfig {
  return {
    enabled: env.AUTO_RESOLVE !== "0",
    maxLlmPerHour: intEnv(env.AUTO_RESOLVE_MAX_PER_HOUR, 20),
    startDelaySec: intEnv(env.AUTO_RESOLVE_START_DELAY_SEC, 30),
    intervalSec: 60,
    llmAvailable: !!env.GEMINI_API_KEY,
  };
}

type Spec = { sourceUrl: string; deadline: number; template?: unknown };

export function nextAttemptAt(
  r: Pick<MarketRecord, "status" | "resolveAttempts" | "lastAttemptAt">, deadline: number, deterministic: boolean,
): number | null {
  const attempts = r.resolveAttempts ?? 0;
  if (r.status === "resolved" || attempts >= AUTO_MAX_ATTEMPTS) return null;
  if (attempts === 0) return deadline;
  const base = deterministic ? BACKOFF_TEMPLATE_SEC : BACKOFF_LLM_SEC;
  return Math.max(deadline, r.lastAttemptAt ?? deadline) + base * 2 ** (attempts - 1);
}

export function autoStatus(r: MarketRecord, spec: Spec, cfg: AutoConfig, isAllowed: (u: string) => boolean): AutoStatus {
  const deterministic = isTemplateDeterministic(spec);
  const next = nextAttemptAt(r, spec.deadline, deterministic);
  return {
    enabled: cfg.enabled && next !== null && isAllowed(spec.sourceUrl) && (deterministic || cfg.llmAvailable),
    nextAttemptAt: next,
    lastAttemptAt: r.lastAttemptAt ?? null,
    attempts: r.resolveAttempts ?? 0,
    maxAttempts: AUTO_MAX_ATTEMPTS,
    deterministic,
  };
}

export type AutoDeps = {
  nowSec: () => number;
  list: () => MarketRecord[];
  readSpec: (hash: string) => Spec | null;
  resolve: (id: number) => Promise<unknown>;
  isAllowed: (u: string) => boolean;
  log?: (s: string) => void;
};

export function createAutoResolver(cfg: AutoConfig, deps: AutoDeps): { tick(): Promise<{ attempted: number[] }> } {
  let running = false;
  const llmTimes: number[] = [];
  return {
    async tick() {
      const attempted: number[] = [];
      if (running || !cfg.enabled) return { attempted };
      running = true;
      try {
        const now = deps.nowSec();
        const due: { id: number; deadline: number; deterministic: boolean }[] = [];
        for (const r of deps.list()) {
          try {
            if (r.status === "resolved") continue;
            const spec = deps.readSpec(r.specHash);
            if (!spec) continue;
            const deterministic = isTemplateDeterministic(spec);
            const next = nextAttemptAt(r, spec.deadline, deterministic);
            if (next === null || now < next) continue;
            if (!deps.isAllowed(spec.sourceUrl) || !(deterministic || cfg.llmAvailable)) continue;
            due.push({ id: r.marketId, deadline: spec.deadline, deterministic });
          } catch (e: any) {
            deps.log?.(`auto-resolve: skip market ${r.marketId}: ${firstLine(e)}`);
          }
        }
        due.sort((a, b) => a.deadline - b.deadline);
        for (const m of due) {
          if (!m.deterministic) {
            while (llmTimes.length && llmTimes[0] <= now - 3600) llmTimes.shift();
            if (llmTimes.length >= cfg.maxLlmPerHour) continue;
            llmTimes.push(now);
          }
          attempted.push(m.id);
          try {
            await deps.resolve(m.id);
          } catch (e: any) {
            deps.log?.(`auto-resolve: market ${m.id} failed: ${String(e?.message ?? e).split("\n")[0]}`);
          }
        }
      } catch (e: any) {
        deps.log?.(`auto-resolve: tick failed: ${String(e?.message ?? e).split("\n")[0]}`);
      } finally {
        running = false;
      }
      return { attempted };
    },
  };
}
