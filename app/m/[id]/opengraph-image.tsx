import { ImageResponse } from "next/og";
import { getMarket, getSpec } from "@/lib/store";

export const alt = "RuleCast prediction market";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

type Card = { question: string; status: string; deadline: string | null };

const GENERIC: Card = { question: "Prediction market with rules you can check", status: "", deadline: null };

function load(rawId: string): Card {
  try {
    const n = Number(rawId);
    if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(n) || n < 1) return GENERIC;
    const rec = getMarket(n);
    const json = rec && getSpec(rec.specHash);
    if (!rec || !json) return GENERIC;
    const spec = JSON.parse(json);
    const q = String(spec.question);
    return {
      question: q.length > 140 ? `${q.slice(0, 139)}…` : q,
      status: rec.status === "resolved" ? `Resolved ${rec.verdict ?? ""}`.trim() : rec.status === "held" ? "Under review" : "Open",
      deadline: Number.isFinite(spec.deadline) ? new Date(spec.deadline * 1000).toISOString().slice(0, 10) : null,
    };
  } catch {
    return GENERIC;
  }
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const card = load((await params).id);
  const chip = { display: "flex", fontSize: 28, color: "#a8a391", border: "1px solid #3a372c", borderRadius: 6, padding: "10px 18px" };
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#12110d",
          color: "#f3f0e6",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          alignItems: "flex-start",
          padding: 80,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ fontSize: 56, fontWeight: 700, letterSpacing: "-0.03em", WebkitTextStroke: "1.5px #f3f0e6" }}>
              RuleCast
            </div>
            <div style={{ width: 16, height: 16, background: "#8e9bff", marginLeft: 16 }} />
          </div>
          <div
            style={{
              marginTop: 48,
              maxWidth: 1040,
              fontSize: card.question.length > 80 ? 52 : 68,
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
              WebkitTextStroke: "2px #f3f0e6",
            }}
          >
            {card.question}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center" }}>
          {card.status && <div style={{ ...chip, color: "#f3f0e6", marginRight: 16 }}>{card.status}</div>}
          {card.deadline && <div style={{ ...chip, marginRight: 16 }}>Deadline {card.deadline}</div>}
          <div style={chip}>Solana devnet · RuleCast</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
