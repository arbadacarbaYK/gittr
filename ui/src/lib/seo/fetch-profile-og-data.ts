/**
 * Profile share-card data.
 * X drops the preview when the image takes more than a few seconds, so each
 * lookup is raced and a name-only card is better than a late one.
 */
import sharp from "sharp";

import { resolveEntityToPubkeyAsync } from "../utils/entity-resolver";

import { decodeOgOwnerPubkey } from "./og-owner-pubkey";
import { type ProfileOgCardModel, shapeProfileOgCard } from "./profile-og-card";

export type ProfileOgData = ProfileOgCardModel & {
  avatarDataUrl: string | null;
};

async function withTimeout<T>(
  work: Promise<T | null>,
  ms: number
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function httpsImageToDataUrl(url: string): Promise<string | null> {
  if (!url.startsWith("https://") || /\.svg(\?|$)/i.test(url)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 900);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "gittr-space-og" },
      redirect: "follow",
    });
    if (!res.ok) return null;
    const ctype = res.headers.get("content-type") || "";
    if (ctype.includes("svg")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 80 || buf.length > 2_500_000) return null;
    const png = await sharp(buf)
      .resize(440, 440, {
        fit: "cover",
        position: "centre",
        background: { r: 20, g: 24, b: 34, alpha: 1 },
      })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolvePubkey(entity: string): Promise<string | null> {
  const direct = decodeOgOwnerPubkey(entity);
  if (direct) return direct;
  if (!entity.includes("@")) return null;
  return withTimeout(resolveEntityToPubkeyAsync(entity), 900);
}

export async function fetchProfileOgData(
  rawEntity: string
): Promise<ProfileOgData> {
  let entity = (rawEntity || "").trim();
  try {
    if (entity.includes("%")) entity = decodeURIComponent(entity);
  } catch {
    /* keep */
  }

  const pubkey = entity ? await resolvePubkey(entity) : null;
  let metadata: Record<string, unknown> | null = null;
  if (pubkey) {
    const { fetchUserMetadata } = await import(
      "@/lib/nostr/fetch-metadata-server"
    );
    metadata = await withTimeout(fetchUserMetadata(pubkey), 1400);
  }

  const model = shapeProfileOgCard(entity || rawEntity, metadata);
  const avatarDataUrl = model.pictureUrl
    ? await httpsImageToDataUrl(model.pictureUrl)
    : null;
  return { ...model, avatarDataUrl };
}
