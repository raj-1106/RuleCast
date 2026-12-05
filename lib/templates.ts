import { z } from "zod";

const GH_OWNER = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);
const GH_REPO = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/);

export const Template = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("price"), coin: z.enum(["bitcoin", "ethereum", "solana"]), vs: z.literal("usd"), threshold: z.number().positive().max(1e12) }),
  z.strictObject({ kind: z.literal("stars"), owner: GH_OWNER, repo: GH_REPO, threshold: z.number().int().positive().max(1e9) }),
  z.strictObject({ kind: z.literal("release"), owner: GH_OWNER, repo: GH_REPO, tag: z.string().regex(/^[A-Za-z0-9_+-][A-Za-z0-9._+-]{0,63}$/) }),
]);
export type Template = z.infer<typeof Template>;

const LABEL = { bitcoin: "BTC", ethereum: "ETH", solana: "SOL" } as const;

// Manual grouping (no Intl) so client and server produce identical text.
function fmt(n: number): string {
  const s = String(n);
  if (/e/i.test(s)) return s;
  const [int, frac] = s.split(".");
  return int.replace(/\B(?=(\d{3})+$)/g, ",") + (frac ? `.${frac}` : "");
}

export function templateSourceUrl(t: Template): string {
  switch (t.kind) {
    case "price":
      return `https://api.coingecko.com/api/v3/simple/price?ids=${t.coin}&vs_currencies=usd`;
    case "stars":
      return `https://api.github.com/repos/${t.owner}/${t.repo}`;
    case "release":
      return `https://api.github.com/repos/${t.owner}/${t.repo}/releases/tags/${t.tag}`;
  }
}

export function templateSpec(t: Template, deadline: number) {
  const iso = new Date(deadline * 1000).toISOString();
  const sourceUrl = templateSourceUrl(t);
  const when = `(checked when resolved after ${iso})?`;
  let question: string, resolvesYesIf: string, resolvesNoIf: string;
  if (t.kind === "price") {
    question = `${LABEL[t.coin]} at or above $${fmt(t.threshold)} on CoinGecko as of the deadline ${when}`;
    const rule = `The CoinGecko simple/price value for ${t.coin} in usd, fetched by the resolver after the deadline, is`;
    resolvesYesIf = `${rule} >= ${t.threshold}.`;
    resolvesNoIf = `${rule} < ${t.threshold}.`;
  } else if (t.kind === "stars") {
    question = `${t.owner}/${t.repo} at ${fmt(t.threshold)}+ GitHub stars as of the deadline ${when}`;
    const rule = `stargazers_count at ${sourceUrl}, fetched after the deadline, is`;
    resolvesYesIf = `${rule} >= ${t.threshold}.`;
    resolvesNoIf = `${rule} < ${t.threshold}.`;
  } else {
    question = `${t.owner}/${t.repo} release ${t.tag} published as of the deadline ${when}`;
    resolvesYesIf = `${sourceUrl}, fetched after the deadline, returns a non-draft release with tag_name ${t.tag}.`;
    resolvesNoIf = `${sourceUrl}, fetched after the deadline, returns 404 Not Found.`;
  }
  if (question.length > 200) throw new Error(`template question is ${question.length} chars, the limit is 200; use a shorter owner, repo or tag`);
  return { question, resolvesYesIf, resolvesNoIf, sourceUrl, deadline, template: t };
}

export type Measurement = { value: number | string | null; threshold: number | string; op: ">=" | "exists"; reason?: string };
type Evaluation = { outcome: "YES" | "NO" | "HOLD"; m: Measurement };

function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { ignoreBOM: true }).decode(body));
  } catch {
    return undefined;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function evaluateTemplate(t: Template, res: { status: number; body: Uint8Array; finalUrl: string }): Evaluation {
  const threshold = t.kind === "release" ? t.tag : t.threshold;
  const op = t.kind === "release" ? "exists" : ">=";
  const hold = (reason: string): Evaluation => ({ outcome: "HOLD", m: { value: null, threshold, op, reason } });
  const json = parseJson(res.body);

  if (t.kind === "release") {
    if (res.status === 404) {
      let host = "";
      try {
        host = new URL(res.finalUrl).host;
      } catch {}
      if (host === "api.github.com" && isObj(json) && json.message === "Not Found") return { outcome: "NO", m: { value: null, threshold, op } };
      return hold("404 without a GitHub Not Found body");
    }
    if (res.status !== 200) return hold(`unexpected status ${res.status}`);
    if (!isObj(json)) return hold("response is not JSON");
    if (json.tag_name !== t.tag) return hold("tag_name does not match");
    if (json.draft === true) return hold("release is a draft");
    return { outcome: "YES", m: { value: t.tag, threshold, op } };
  }

  if (res.status !== 200) return hold(`unexpected status ${res.status}`);
  if (!isObj(json)) return hold("response is not JSON");
  let value: unknown;
  if (t.kind === "price") {
    const c = Object.hasOwn(json, t.coin) ? json[t.coin] : undefined;
    value = isObj(c) ? c.usd : undefined;
  } else value = json.stargazers_count;
  if (typeof value !== "number" || !Number.isFinite(value)) return hold("value missing or not a finite number");
  return { outcome: value >= t.threshold ? "YES" : "NO", m: { value, threshold, op } };
}

export function isTemplateDeterministic(spec: { template?: unknown }): boolean {
  return Template.safeParse(spec.template).success;
}
