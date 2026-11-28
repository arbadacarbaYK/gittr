import { nip19 } from "nostr-tools";

import {
  pickProfileDisplayName,
  trimmedKind0String,
} from "../nostr/kind0-profile-fields";

import { decodeOgOwnerPubkey } from "./og-owner-pubkey";

/**
 * Bump when the profile share-card drawing changes.
 * The `?v=` on `/og/profile/{entity}` is what messengers fetch. Bump it with the drawing.
 */
export const GITTR_PROFILE_OG_CARD_REV = "profile1";

export type ProfileOgCardModel = {
  name: string;
  /** nip05, or a short npub when the name is a real display name. */
  handle: string | null;
  about: string | null;
  pictureUrl: string | null;
};

export function profileOgImagePath(entity: string): string {
  return `/og/profile/${encodeURIComponent(
    entity
  )}?v=${GITTR_PROFILE_OG_CARD_REV}`;
}

export function shortOgNpub(pubkeyOrNpub: string): string {
  let npub = pubkeyOrNpub.trim();
  if (/^[0-9a-f]{64}$/i.test(npub)) {
    try {
      npub = nip19.npubEncode(npub);
    } catch {
      return `${pubkeyOrNpub.slice(0, 8)}…`;
    }
  }
  if (npub.startsWith("npub") && npub.length > 18) {
    return `${npub.slice(0, 12)}…${npub.slice(-4)}`;
  }
  return npub;
}

function clipWords(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const base = space > 40 ? cut.slice(0, space) : cut.trimEnd();
  return `${base}…`;
}

function cleanDisplayName(raw: string): string {
  return raw.replace(/\s*\(mirrored user from github\)\s*/gi, "").trim();
}

function httpsPicture(value: unknown): string | null {
  const raw = trimmedKind0String(value);
  if (!raw.startsWith("https://")) return null;
  if (/\.svg(\?|$)/i.test(raw)) return null;
  return raw;
}

function fallbackName(entity: string): string {
  let label = entity.trim();
  try {
    if (label.includes("%")) label = decodeURIComponent(label);
  } catch {
    /* keep */
  }
  const pubkey = decodeOgOwnerPubkey(label);
  if (pubkey) return shortOgNpub(pubkey);
  if (label.startsWith("npub")) return shortOgNpub(label);
  return label || "Nostr";
}

/**
 * Words on a profile share card. No network.
 * A missing kind-0 still produces a name from the URL.
 */
export function shapeProfileOgCard(
  entity: string,
  metadata: Record<string, unknown> | null | undefined
): ProfileOgCardModel {
  const named = pickProfileDisplayName(metadata);
  const name = named ? cleanDisplayName(named) : "";
  const display = name || fallbackName(entity);
  const nip05 = trimmedKind0String(metadata?.nip05);
  const pubkey = decodeOgOwnerPubkey(entity);
  const short = pubkey
    ? shortOgNpub(pubkey)
    : entity.trim().startsWith("npub")
    ? shortOgNpub(entity.trim())
    : null;
  let handle: string | null = null;
  if (nip05 && nip05.toLowerCase() !== display.toLowerCase()) {
    handle = nip05;
  } else if (short && short !== display) {
    handle = short;
  }
  const aboutRaw =
    trimmedKind0String(metadata?.about) ||
    trimmedKind0String(metadata?.description);
  return {
    name: display,
    handle,
    about: aboutRaw ? clipWords(aboutRaw, 160) : null,
    pictureUrl: httpsPicture(metadata?.picture),
  };
}
