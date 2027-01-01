import { timingSafeEqual } from "node:crypto";
import { validateEvent, verifySignature, type Event as NostrEvent } from "nostr-tools";

/**
 * Event types that authenticated UI users may trigger for opted-in recipients.
 * Platform-only alerts (`security_cve`) require the internal server secret.
 */
export const USER_TRIGGERED_EVENT_KEYS = new Set<string>([
  "repo_watch",
  "repo_star",
  "repo_zap",
  "issue_opened",
  "issue_commented",
  "pr_opened",
  "pr_review",
  "pr_merged",
  "mention",
  "bounty_funded",
  "bounty_released",
  "bounty_cancelled",
]);

/**
 * Constant-time check for internal server-to-server notification delivery secret.
 * Never returns true when the secret is unset or empty.
 */
export function hasValidInternalNotifySecret(opts: {
  configuredSecret: string | undefined;
  headerSecret: string | string[] | undefined;
  authorizationHeader: string | string[] | undefined;
}): boolean {
  const expected = (opts.configuredSecret || "").trim();
  if (expected.length < 16) return false;

  const rawHeader = Array.isArray(opts.headerSecret)
    ? opts.headerSecret[0]
    : opts.headerSecret;
  const rawAuth = Array.isArray(opts.authorizationHeader)
    ? opts.authorizationHeader[0]
    : opts.authorizationHeader;

  let candidate = (rawHeader || "").trim();
  if (!candidate && rawAuth && rawAuth.startsWith("Bearer ")) {
    candidate = rawAuth.slice("Bearer ".length).trim();
  }
  if (!candidate) return false;

  const encoder = new TextEncoder();
  const a = encoder.encode(expected);
  const b = encoder.encode(candidate);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Verify NIP-98 HTTP Auth (`Authorization: Nostr <base64(kind 27235)>`) for
 * authenticated user-triggered notifications.
 */
export function verifyNotificationNip98Auth(opts: {
  authorizationHeader: string | string[] | undefined;
  expectedPath?: string;
  nowSec?: number;
  maxSkewSec?: number;
}): { ok: true; pubkey: string } | { ok: false; reason: string } {
  const raw = Array.isArray(opts.authorizationHeader)
    ? opts.authorizationHeader[0]
    : opts.authorizationHeader;
  if (!raw || !raw.startsWith("Nostr ")) {
    return { ok: false, reason: "missing_nostr_auth" };
  }

  let event: NostrEvent;
  try {
    const json = Buffer.from(raw.slice("Nostr ".length).trim(), "base64").toString(
      "utf8"
    );
    event = JSON.parse(json) as NostrEvent;
  } catch {
    return { ok: false, reason: "malformed_nostr_auth" };
  }

  if (!event || typeof event !== "object" || event.kind !== 27235) {
    return { ok: false, reason: "wrong_kind" };
  }

  if (!validateEvent(event) || !verifySignature(event)) {
    return { ok: false, reason: "invalid_signature" };
  }

  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = opts.maxSkewSec ?? 120;
  if (Math.abs(now - Number(event.created_at || 0)) > maxSkew) {
    return { ok: false, reason: "expired_auth_event" };
  }

  const tags = Array.isArray(event.tags) ? event.tags : [];
  const methodTag = tags.find((t) => t[0] === "method")?.[1]?.toUpperCase();
  if (methodTag !== "POST") {
    return { ok: false, reason: "wrong_method" };
  }

  const uTag = tags.find((t) => t[0] === "u")?.[1] || "";
  const expectedPath = opts.expectedPath || "/api/notifications/deliver";
  let parsedU: URL;
  try {
    parsedU = new URL(uTag);
  } catch {
    return { ok: false, reason: "invalid_u_tag" };
  }
  if (parsedU.pathname !== expectedPath) {
    return { ok: false, reason: "wrong_u_path" };
  }

  const pubkey = String(event.pubkey || "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(pubkey)) {
    return { ok: false, reason: "invalid_pubkey" };
  }

  return { ok: true, pubkey };
}

/**
 * Platform notifications may only link to normal pages on gittr's own origin —
 * never external domains, never `javascript:`, and never `/api/*` endpoints.
 */
export function isAllowedNotificationUrl(
  rawUrl: string | undefined,
  allowedOrigins: string[] = ["https://gittr.space"]
): boolean {
  if (!rawUrl) return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const normalizedAllowed = new Set(
    allowedOrigins
      .map((o) => {
        try {
          return new URL(o).origin;
        } catch {
          return "";
        }
      })
      .filter(Boolean)
  );
  if (!normalizedAllowed.has(parsed.origin)) return false;
  if (parsed.pathname.startsWith("/api/") || parsed.pathname === "/api") {
    return false;
  }
  return true;
}

/**
 * Reject raw links smuggled inside user-supplied title/message text so
 * user-triggered notifications cannot phish recipients with arbitrary URLs.
 */
export function containsEmbeddedUrl(text: string): boolean {
  return /(?:https?:\/\/|javascript:|data:text\/html)/i.test(text);
}

const actorWindowHits = new Map<string, number[]>();
const pairWindowHits = new Map<string, number[]>();
const ACTOR_WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_ACTOR_WINDOW = 10;
const MAX_PER_PAIR_WINDOW = 3;

export function checkActorNotificationRateLimit(
  actorPubkey: string,
  recipientPubkey: string,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  const cutoff = nowMs - ACTOR_WINDOW_MS;
  const actorKey = actorPubkey.toLowerCase();
  const pairKey = `${actorKey}:${recipientPubkey.toLowerCase()}`;

  const actorTimes = (actorWindowHits.get(actorKey) || []).filter(
    (t) => t > cutoff
  );
  if (actorTimes.length >= MAX_PER_ACTOR_WINDOW) {
    actorWindowHits.set(actorKey, actorTimes);
    return { allowed: false, reason: "actor_rate_limited" };
  }

  const pairTimes = (pairWindowHits.get(pairKey) || []).filter(
    (t) => t > cutoff
  );
  if (pairTimes.length >= MAX_PER_PAIR_WINDOW) {
    pairWindowHits.set(pairKey, pairTimes);
    return { allowed: false, reason: "pair_rate_limited" };
  }

  actorTimes.push(nowMs);
  pairTimes.push(nowMs);
  actorWindowHits.set(actorKey, actorTimes);
  pairWindowHits.set(pairKey, pairTimes);

  // Prevent unbounded growth
  if (actorWindowHits.size > 5000) actorWindowHits.clear();
  if (pairWindowHits.size > 10000) pairWindowHits.clear();

  return { allowed: true };
}
