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

/** Moon + drawn “gittr” + bold “decentralized repos, apps and nostr pages”. The tagline is heavier than the wordmark so it stays readable when a messenger shrinks the card. */
export async function loadGittrSignatureDataUrl(
  width: number
): Promise<string | null> {
  try {
    const pngBuffer = await sharp(
      join(process.cwd(), "public", "brand", "gittr-lockup.png")
    )
      .resize(width, undefined, { fit: "inside" })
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
 * Shared frame with repo and app cards: dark canvas, words on the left,
 * the signature bottom-right. X paints a chip on the bottom-left,
 * so that corner stays empty. Orange bar matches the site.
 */
export function OgCardFrame({
  children,
  signature,
  footerMark,
}: {
  children: ReactNode;
  signature: string | null;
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
        {signature ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={signature}
            width={230}
            height={84}
            alt=""
            style={{ marginBottom: 16 }}
          />
        ) : null}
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
          background: "rgb(247, 147, 26)",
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
