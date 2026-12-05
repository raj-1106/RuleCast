import type { AutoStatus } from "./types";

const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${s % 60}s`);

function autoLine(status: "open" | "held", now: number, a: NonNullable<Parameters<typeof statusLine>[0]["auto"]>): string {
  if (!a.enabled || a.attempts >= a.maxAttempts) return "Deadline passed. Awaiting manual review by the operator.";
  const left = a.nextAttemptAt == null ? 0 : a.nextAttemptAt - now;
  const n = `attempt ${a.attempts + 1} of ${a.maxAttempts}`;
  if (status === "held") return left > 0 ? `Under review. Retrying in ${dur(left)} (${n})` : "Under review. Retrying now…";
  return left > 0 ? `Auto-resolving in ${dur(left)} · ${n}` : "Auto-resolving now…";
}

export function statusLine(o: { status: "open" | "held" | "resolved"; resolvedSide: "YES" | "NO" | null; deadline: number; now: number; resolvedAt?: number | null; auto?: Pick<AutoStatus, "enabled" | "nextAttemptAt" | "attempts" | "maxAttempts"> }): string {
  if (o.status === "resolved") {
    const on = o.resolvedAt ? ` on ${new Date(o.resolvedAt * 1000).toLocaleDateString()}` : "";
    return `Resolved${o.resolvedSide ? ` ${o.resolvedSide}` : ""}${on}`;
  }
  const d = o.deadline - o.now;
  if (d <= 0) return o.auto ? autoLine(o.status, o.now, o.auto) : "Deadline passed. Awaiting resolution.";
  const days = Math.floor(d / 86400), h = Math.floor((d % 86400) / 3600), m = Math.floor((d % 3600) / 60), sec = d % 60;
  return `Closes in ${days ? `${days}d ` : ""}${days || h ? `${h}h ` : ""}${m}m${d < 3600 ? ` ${sec}s` : ""}`;
}

export const MAX_RESOLVE_ATTEMPTS = 3;

/** Explanation for a held market: whether automatic retries continue or only a manual attempt remains. */
export function heldExplanation(o: { auto?: Pick<AutoStatus, "enabled" | "attempts" | "maxAttempts">; resolveAttempts: number }): { kind: "auto" | "manual" | "exhausted" } {
  if (o.resolveAttempts >= MAX_RESOLVE_ATTEMPTS) return { kind: "exhausted" };
  if (o.auto?.enabled && o.auto.attempts < o.auto.maxAttempts) return { kind: "auto" };
  return { kind: "manual" };
}
