import type { MarketRecord } from "@/lib/types";

export const short = (s: string, n = 4) => (s.length > 2 * n + 3 ? `${s.slice(0, n)}...${s.slice(-n)}` : s);
export const usdc = (micro: number) => (micro / 1e6).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const splitName = (name: string) => {
  const i = name.lastIndexOf("|");
  return i < 0 ? { title: name, hash: "" } : { title: name.slice(0, i), hash: name.slice(i + 1) };
};

export function ExtLink({ href, children, title }: { href: string; children: React.ReactNode; title?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title}>
      {children}
      <span className="sr-only"> (opens in new tab)</span>
    </a>
  );
}

export function StatusPill({ status, verdict }: { status: MarketRecord["status"]; verdict?: "YES" | "NO" }) {
  const [cls, text, glyph] =
    status === "resolved"
      ? verdict === "NO" ? ["no", "Resolved NO", "✕"] : ["yes", `Resolved ${verdict ?? ""}`.trim(), "✓"]
      : status === "held" ? ["held", "Awaiting resolution", "◐"] : ["open", "Open", ""];
  return (
    <span className={`status-pill status-pill--${cls}`}>
      {glyph ? <span aria-hidden>{glyph}</span> : <span className="dot" aria-hidden />}
      {text}
    </span>
  );
}
