import { ImageResponse } from "next/og";

export const alt = "RuleCast: turn a tweet into a prediction market with rules you can check";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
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
              marginTop: 64,
              maxWidth: 960,
              fontSize: 72,
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
              WebkitTextStroke: "2px #f3f0e6",
              textWrap: "balance",
            }}
          >
            Turn a tweet into a prediction market with rules you can check
          </div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 28,
            color: "#a8a391",
            border: "1px solid #3a372c",
            borderRadius: 6,
            padding: "10px 18px",
          }}
        >
          Solana devnet
        </div>
      </div>
    ),
    { ...size },
  );
}
