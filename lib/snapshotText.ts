export const norm = (s: string) => s.replace(/\s+/g, " ").trim().normalize("NFC");

// Single linear pass: every search advances the cursor, nothing rescans. Unterminated
// comments/tags/script/style swallow the rest of the input (as a browser would hide it).
function stripMarkup(s: string): string {
  const n = s.length;
  const rawText = /<(script|style)(?=[\s/>])/iy;
  let out = "";
  let i = 0;
  while (i < n) {
    const lt = s.indexOf("<", i);
    if (lt < 0) return out + s.slice(i);
    out += s.slice(i, lt);
    if (s.startsWith("<!--", lt)) {
      const e = s.indexOf("-->", lt + 4);
      i = e < 0 ? n : e + 3;
      out += " ";
    } else if (/[A-Za-z/!?]/.test(s[lt + 1] ?? "")) {
      let j = lt + 1;
      while (j < n && s[j] !== ">") {
        if (s[j] === '"' || s[j] === "'") {
          const q = s.indexOf(s[j], j + 1);
          j = q < 0 ? n : q + 1;
        } else j++;
      }
      i = Math.min(j + 1, n);
      rawText.lastIndex = lt;
      const m = j < n ? rawText.exec(s) : null;
      if (m) {
        const close = new RegExp(`</${m[1]}(?=[\\s/>])`, "gi");
        close.lastIndex = i;
        const c = close.exec(s);
        const g = c ? s.indexOf(">", c.index) : -1;
        i = g < 0 ? n : g + 1;
      }
      out += " ";
    } else {
      out += "<";
      i = lt + 1;
    }
  }
  return out;
}

export function snapshotText(body: Uint8Array): string {
  return stripMarkup(new TextDecoder("utf-8", { ignoreBOM: true }).decode(body))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

// Indices into `text` (already snapshotText output) where the normalized quote occurs.
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const q = norm(quote);
  if (!q) return null;
  const start = text.indexOf(q);
  return start < 0 ? null : { start, end: start + q.length };
}
