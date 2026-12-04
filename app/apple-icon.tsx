import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#2f3de0",
          color: "#ffffff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 158,
          fontWeight: 700,
          lineHeight: 1,
          paddingTop: 4,
          WebkitTextStroke: "5px #ffffff",
        }}
      >
        R
      </div>
    ),
    { ...size },
  );
}
