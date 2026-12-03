import "dotenv/config";
import fs from "node:fs";
import { geminiLlm, GEMINI_MODEL } from "../lib/llm";
const CF = "/mnt/r/Blockchain/RuleCast/.scratch-gemini/count.txt";
export function llm() {
  const countingFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      const n = (fs.existsSync(CF) ? Number(fs.readFileSync(CF, "utf8")) : 0) + 1;
      if (n > 3) throw new Error("CAP: refusing 4th Gemini request");
      fs.writeFileSync(CF, String(n));
      const body = JSON.parse(String(init?.body));
      const t0 = Date.now();
      console.log(`[gemini #${n}] model=${body.model} store=${body.store} bodyKeys=${Object.keys(body)} response_format.schema=${JSON.stringify(body.response_format?.schema)}`);
      try {
        const res = await fetch(url, init);
        const txt = await res.clone().text();
        let shape = "";
        try { const j = JSON.parse(txt); shape = JSON.stringify({ topKeys: Object.keys(j), steps: (j.steps ?? []).map((s: any) => ({ type: s.type, keys: Object.keys(s), content: (s.content ?? []).map((c: any) => c.type) })) }); if (!res.ok) shape += " ERRBODY=" + txt.slice(0, 600).replaceAll(process.env.GEMINI_API_KEY ?? "@@", "[REDACTED]"); } catch { shape = "nonjson " + txt.slice(0, 300); }
        console.log(`[gemini #${n}] status=${res.status} latencyMs=${Date.now() - t0} shape=${shape}`);
        return res;
      } catch (e: any) { console.log(`[gemini #${n}] FETCH ERROR after ${Date.now() - t0}ms: ${e?.message}`); throw e; }
    }
    return fetch(url, init);
  };
  return geminiLlm({ apiKey: process.env.GEMINI_API_KEY!, model: process.env.GEMINI_MODEL || GEMINI_MODEL, fetch: countingFetch });
}
