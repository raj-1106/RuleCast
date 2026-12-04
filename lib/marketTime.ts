export function statusLine(o: { status: "open" | "held" | "resolved"; resolvedSide: "YES" | "NO" | null; deadline: number; now: number; resolvedAt?: number | null }): string {
  if (o.status === "resolved") {
    const on = o.resolvedAt ? ` on ${new Date(o.resolvedAt * 1000).toLocaleDateString()}` : "";
    return `Resolved${o.resolvedSide ? ` ${o.resolvedSide}` : ""}${on}`;
  }
  const d = o.deadline - o.now;
  if (d <= 0) return "Deadline passed. Awaiting resolution.";
  const days = Math.floor(d / 86400), h = Math.floor((d % 86400) / 3600), m = Math.floor((d % 3600) / 60), sec = d % 60;
  return `Closes in ${days ? `${days}d ` : ""}${days || h ? `${h}h ` : ""}${m}m${d < 3600 ? ` ${sec}s` : ""}`;
}
