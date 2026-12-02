export const GENESIS = "0".repeat(64);

export function canonicalJson(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.normalize("NFC"));
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).map((k) => k.normalize("NFC")).sort();
    const src = new Map(Object.keys(o).map((k) => [k.normalize("NFC"), o[k]]));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(src.get(k))}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const byteLen = (s: string) => new TextEncoder().encode(s).length;

// On-chain name limit is 64 bytes: "<question>|<12 hex>" -> question gets 51 bytes.
export function buildName(question: string, hash: string): string {
  if (!question.isWellFormed()) throw new Error("question contains a lone surrogate");
  const suffix = `|${hash.slice(0, 12)}`;
  const max = 64 - byteLen(suffix);
  let out = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(question)) {
    if (byteLen(out + segment) > max) break;
    out += segment;
  }
  return out.trimEnd() + suffix;
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyChainAsync(ls: string[]): Promise<{ ok: true } | { ok: false; line: number; reason: string }> {
  let prev = GENESIS;
  for (let i = 0; i < ls.length; i++) {
    let e: any;
    try {
      e = JSON.parse(ls[i]);
    } catch {
      return { ok: false, line: i + 1, reason: "invalid JSON" };
    }
    if (!e || typeof e !== "object") return { ok: false, line: i + 1, reason: "invalid JSON" };
    const { entryHash, ...rest } = e;
    if ((await sha256Hex(canonicalJson(rest))) !== entryHash) return { ok: false, line: i + 1, reason: "entryHash mismatch" };
    if (e.prevEntryHash !== prev) return { ok: false, line: i + 1, reason: "prevEntryHash mismatch" };
    prev = entryHash;
  }
  return { ok: true };
}
