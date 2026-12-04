// Must match MAX_RESOLVE_ATTEMPTS in lib/resolver.ts (not imported: that file pulls in node modules).
export const MAX_ATTEMPTS = 3;

export type ResolveUi =
  | { kind: "resolved"; side: "yes" | "no"; txSig: string | null }
  | { kind: "held"; reason: string }
  | { kind: "badToken" }
  | { kind: "notConfigured" }
  | { kind: "exhausted" }
  | { kind: "error"; message: string; mayHaveUsedAttempt: boolean };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Maps a POST /api/resolve/:id response (status + parsed JSON body, or undefined if unparseable) to a UI result. */
export function mapResolveResponse(status: number, body: unknown): ResolveUi {
  const b = obj(body);
  if (status === 200) {
    const d = obj(b.decision);
    if (d.action === "RESOLVE" && (d.side === "yes" || d.side === "no"))
      return { kind: "resolved", side: d.side, txSig: typeof b.txSig === "string" && b.txSig ? b.txSig : null };
    if (d.action === "HOLD") return { kind: "held", reason: typeof d.reason === "string" ? d.reason : "" };
    return { kind: "error", message: "Unexpected response from the server.", mayHaveUsedAttempt: true };
  }
  if (status === 401) return { kind: "badToken" };
  if (status === 503) return { kind: "notConfigured" };
  const message = typeof b.error === "string" && b.error.length >= 3 ? b.error : `Request failed (${status})`;
  if (status === 409 && message.includes("used all")) return { kind: "exhausted" };
  return { kind: "error", message, mayHaveUsedAttempt: status >= 500 || (status === 409 && message.includes("already in progress")) };
}
