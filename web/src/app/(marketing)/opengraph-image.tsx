import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

// Social sharing card for the landing page. Flat brand background, the
// wordmark and the hero promise. Text renders in Geist (the next/og default).
export const alt = "Distrik: from finding dealers to closing orders. The AI sales agent for Indian FMCG manufacturers.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const logo = await readFile(join(process.cwd(), "public/distrik-logo.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          background: "#FAF7F2",
          color: "#181614",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain img only */}
        <img src={logoSrc} width={165} height={55} alt="" />
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          {/* Two lines, broken where the thought breaks. */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: 80,
              lineHeight: 1,
              letterSpacing: "-0.03em",
              backgroundImage: "linear-gradient(to right, #000000, #666666)",
              backgroundClip: "text",
              color: "transparent",
              paddingBottom: 8,
            }}
          >
            <span>From finding dealers</span>
            <span>to closing orders.</span>
          </div>
          <div style={{ display: "flex", fontSize: 30, lineHeight: 1.4, color: "#6B655F", maxWidth: 900 }}>
            The AI sales agent for Indian FMCG manufacturers. Finds distributors, sells on WhatsApp inside your price
            rules, and brings back only the decisions that need your team.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 24, color: "#181614" }}>
          <div style={{ width: 12, height: 12, borderRadius: 9999, background: "#BF532C" }} />
          distrik.in · Early access
        </div>
      </div>
    ),
    size,
  );
}
