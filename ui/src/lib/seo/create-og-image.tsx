import type { ReactNode } from "react";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

import { type HubOgCard, hubOgCardForTagline } from "./hub-og-cards";
import { renderHubScenePng } from "./hub-og-scene";

export const OG_SIZE = {
  width: 1200,
  height: 630,
} as const;

const CARD_BG =
  "linear-gradient(145deg, rgb(10, 12, 18) 0%, rgb(20, 24, 34) 55%, rgb(14, 18, 28) 100%)";

export async function loadGittrMarkDataUrl(
  size: number
): Promise<string | null> {
  try {
    const svgPath = join(process.cwd(), "public", "logo.svg");
    const svgBuffer = await readFile(svgPath);
    const pngBuffer = await sharp(svgBuffer)
      .resize(size, size, { fit: "contain" })
      .png()
      .toBuffer();
    return `data:image/png;base64,${pngBuffer.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Satori draws one unwrapped line per text node. Split so the sentence wraps. */
export function OgWrappedLine({
  text,
  width,
  fontSize,
  color,
  marginTop,
  maxHeight,
}: {
  text: string;
  width: number;
  fontSize: number;
  color: string;
  marginTop: number;
  maxHeight: number;
}) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "row",
        flexWrap: "wrap",
        marginTop,
        fontSize,
        lineHeight: 1.35,
        color,
        width,
        maxWidth: width,
        maxHeight,
        overflow: "hidden",
      }}
    >
      {words.map((word, i) => (
        <div key={i} style={{ display: "flex", marginRight: 8 }}>
          {word}
        </div>
      ))}
    </div>
  );
}

/**
 * Shared frame with repo and app cards: dark gradient, words on the left,
 * mark on the right, brand bottom-right. X paints a chip on the bottom-left,
 * so that corner stays empty. Teal bar is the family accent.
 */
export function OgCardFrame({
  children,
  brand,
  footerMark,
}: {
  children: ReactNode;
  brand: string | null;
  footerMark?: string;
}) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: CARD_BG,
        color: "white",
        fontFamily: "Arial, sans-serif",
        padding: "56px 64px 52px 64px",
        position: "relative",
      }}
    >
      {children}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 20,
          marginTop: 28,
          width: "100%",
          paddingBottom: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            background: "rgb(22, 26, 36)",
            border: "1px solid rgb(50, 56, 70)",
            borderRadius: 999,
            padding: "10px 18px 10px 12px",
          }}
        >
          {brand ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand} width={28} height={28} alt="" />
          ) : null}
          <div
            style={{
              display: "flex",
              fontSize: 22,
              fontWeight: 600,
              color: "rgb(200, 210, 225)",
            }}
          >
            gittr · nostr
          </div>
        </div>
        {footerMark ? (
          <div
            style={{
              display: "flex",
              fontSize: 18,
              color: "rgb(100, 110, 125)",
            }}
          >
            {footerMark}
          </div>
        ) : null}
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 6,
          display: "flex",
          background: "rgb(45, 180, 170)",
        }}
      />
    </div>
  );
}

/** Hub pages get a drawn scene. Repo and profile cards stay data-led. */
export async function createHubOgImage(card: HubOgCard): Promise<Response> {
  const png = await renderHubScenePng(card.id === "custom" ? "home" : card.id);
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

/** @deprecated Pass a {@link HubOgCard}. Taglines still map onto the hub scenes. */
export async function createGittrOgImage(tagline: string): Promise<Response> {
  return createHubOgImage(hubOgCardForTagline(tagline));
}
