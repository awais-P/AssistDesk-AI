import { ImageResponse } from "next/og";

/**
 * SEO: the preview image shown when a link to AssistDesk is shared (WhatsApp, LinkedIn,
 * Slack, X). Generated at build time, in the site's black-and-white style.
 */
export const alt = "AssistDesk: AI customer support on every channel";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "radial-gradient(circle at 70% 30%, #10213f 0%, #020202 55%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              background: "#ffffff",
              color: "#020202",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 36,
              fontWeight: 800,
            }}
          >
            A
          </div>
          <div style={{ fontSize: 40, fontWeight: 700 }}>AssistDesk</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 68, fontWeight: 800, lineHeight: 1.05, maxWidth: 980 }}>AI support agents that answer, act and hand over.</div>
          <div style={{ fontSize: 30, color: "#cbd5e1", maxWidth: 980 }}>
            Website chat, WhatsApp, Slack, email and voice, trained on your own knowledge.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
