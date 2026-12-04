/**
 * Merge profile repository lists from localStorage and /api/nostr/profile-repos.
 * Network rows are often sparse (slug + timestamps); never wipe richer local fields.
 */
import { nip19 } from "nostr-tools";

import {
  isRealForkAttribution,
  sanitizeForkedFromField,
} from "./fork-attribution";

function ownerHexForProfileKey(r: {
  ownerPubkey?: string;
  entity?: string;
}): string {
  const hex = String(r.ownerPubkey || "").toLowerCase();
  if (/^[0-9a-f]{64}$/.test(hex)) return hex;
  const entity = String(r.entity || "").trim();
  if (entity.startsWith("npub")) {
    try {
      const decoded = nip19.decode(entity);
      if (decoded.type === "npub" && typeof decoded.data === "string") {
        return decoded.data.toLowerCase();
      }
    } catch {
      /* ignore */
    }
  }
  return entity.toLowerCase();
}

export function profileRepoRowKey(r: {
  ownerPubkey?: string;
  entity?: string;
  repo?: string;
  slug?: string;
}): string {
  return `${ownerHexForProfileKey(r)}/${(
    r.repo ||
    r.slug ||
    ""
  ).toLowerCase()}`;
}

export type ProfileRepoUserRole =
  | "owner"
  | "maintainer"
  | "contributor"
  | "forked";

/** Theme-purple forked vs owner for the npub that announced this repo. */
export function profileAnnouncerRole(repo: {
  forkedFrom?: string | null;
  sourceUrl?: string | null;
  clone?: unknown;
}): "owner" | "forked" {
  const clone = Array.isArray(repo.clone)
    ? repo.clone.map((c) => (c == null ? "" : String(c)))
    : undefined;
  return isRealForkAttribution(repo.forkedFrom, {
    sourceUrl: repo.sourceUrl,
    clone,
  })
    ? "forked"
    : "owner";
}

/**
 * Badge/border role on a profile repo card.
 * If this profile announced the repo, owner vs forked follows real `forkedFrom`
 * (not a stale stored pill, and not “has any GitHub URL”). Otherwise stored
 * maintainer/contributor wins; matching ownerPubkey without a role is owner.
 */
export function profileRepoDisplayRole(
  repo: {
    userRole?: string | null;
    ownerPubkey?: string | null;
    forkedFrom?: string | null;
    sourceUrl?: string | null;
    clone?: unknown;
  },
  profileHex: string | null | undefined
): ProfileRepoUserRole | undefined {
  const ownerHex = String(repo.ownerPubkey || "").toLowerCase();
  const profile = String(profileHex || "").toLowerCase();
  if (
    /^[0-9a-f]{64}$/.test(ownerHex) &&
    /^[0-9a-f]{64}$/.test(profile) &&
    ownerHex === profile
  ) {
    return profileAnnouncerRole(repo);
  }
  const stored = String(repo.userRole || "")
    .trim()
    .toLowerCase();
  if (stored === "maintainer" || stored === "contributor") {
    return stored;
  }
  return undefined;
}

/** Announcement time in seconds. A millisecond value stored by mistake is scaled down. */
export function repoAnnouncementSeconds(r: {
  lastNostrEventCreatedAt?: number;
} | null | undefined): number {
  const n = Number(r?.lastNostrEventCreatedAt);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n > 1e12) return Math.floor(n / 1000);
  return Math.floor(n);
}

export function profileRepoLatestMs(r: {
  lastNostrEventCreatedAt?: number;
  updatedAt?: number;
  createdAt?: number;
  lastActivity?: number;
}): number {
  const announced = repoAnnouncementSeconds(r);
  if (announced > 0) return announced * 1000;
  return r.updatedAt || r.createdAt || r.lastActivity || 0;
}

/**
 * Two copies of the same repo (local push vs an older relay row).
 * The newer announcement wins. createdAt is only a tie-break, because the
 * profile API sets createdAt from an old event and that used to replace
 * today's push.
 */
export function pickNewerRepoRow<
  T extends { lastNostrEventCreatedAt?: number; createdAt?: number }
>(a: T, b: T): T {
  const aSec = repoAnnouncementSeconds(a);
  const bSec = repoAnnouncementSeconds(b);
  if (aSec !== bSec) return aSec > bSec ? a : b;
  return (Number(a.createdAt) || 0) >= (Number(b.createdAt) || 0) ? a : b;
}

function nonEmptyString(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length > 0 ? t : undefined;
}

/** Prefer a human title over the bare d-tag slug. */
export function preferRepoDisplayName(
  primary?: string | null,
  fallback?: string | null,
  slug?: string | null
): string {
  const a = nonEmptyString(primary);
  const b = nonEmptyString(fallback);
  const s = nonEmptyString(slug) || "";
  const score = (n: string | undefined) => {
    if (!n) return -1;
    if (s && n.toLowerCase() === s.toLowerCase()) {
      // Exact slug loses to a differently-cased slug-like title ("Nostr" > "nostr")
      return n === s ? 0 : 0.5;
    }
    return 1000 + n.length;
  };
  if (score(a) >= score(b) && a) return a;
  if (b) return b;
  return a || s;
}

/**
 * `base` = newer / preferred for timestamps & ids.
 * `other` = fill gaps (description, role, richer name, etc.).
 */
export function mergeProfileRepoFields(base: any, other: any): any {
  if (!other) return base;
  if (!base) return other;

  const slug = base.repo || base.slug || other.repo || other.slug;
  const description =
    nonEmptyString(base.description) || nonEmptyString(other.description);
  const name = preferRepoDisplayName(base.name, other.name, slug);

  const publicRead =
    base.publicRead === false || other.publicRead === false
      ? false
      : base.publicRead ?? other.publicRead;

  const contributors =
    Array.isArray(base.contributors) && base.contributors.length > 0
      ? base.contributors
      : Array.isArray(other.contributors)
      ? other.contributors
      : base.contributors;

  return {
    ...other,
    ...base,
    name,
    repo: base.repo || other.repo || slug,
    slug: base.slug || other.slug || slug,
    description: description || base.description || other.description,
    userRole: base.userRole || other.userRole,
    contributors,
    logoUrl: base.logoUrl || other.logoUrl,
    sourceUrl: base.sourceUrl || other.sourceUrl,
    forkedFrom:
      sanitizeForkedFromField(base.forkedFrom, {
        sourceUrl: base.sourceUrl || other.sourceUrl,
        clone:
          Array.isArray(base.clone) && base.clone.length > 0
            ? base.clone
            : other.clone,
      }) ||
      sanitizeForkedFromField(other.forkedFrom, {
        sourceUrl: base.sourceUrl || other.sourceUrl,
        clone:
          Array.isArray(base.clone) && base.clone.length > 0
            ? base.clone
            : other.clone,
      }),
    publicRead,
    syncedFromNostr: !!(base.syncedFromNostr || other.syncedFromNostr),
    fromNostr: !!(base.fromNostr || other.fromNostr),
    lastNostrEventId: base.lastNostrEventId || other.lastNostrEventId,
    nostrEventId: base.nostrEventId || other.nostrEventId,
    ownerPubkey: base.ownerPubkey || other.ownerPubkey,
    entity: base.entity || other.entity,
    clone:
      Array.isArray(base.clone) && base.clone.length > 0
        ? base.clone
        : other.clone,
    updatedAt:
      Math.max(Number(base.updatedAt) || 0, Number(other.updatedAt) || 0) ||
      base.updatedAt ||
      other.updatedAt,
    lastNostrEventCreatedAt: (() => {
      const a = repoAnnouncementSeconds(base);
      const b = repoAnnouncementSeconds(other);
      if (a === 0 && b === 0) {
        return base.lastNostrEventCreatedAt ?? other.lastNostrEventCreatedAt;
      }
      return Math.max(a, b);
    })(),
    ...(base.lastNostrEventId ||
    other.lastNostrEventId ||
    base.syncedFromNostr ||
    other.syncedFromNostr
      ? {
          status:
            base.status === "local"
              ? other.status === "local"
                ? undefined
                : other.status
              : base.status,
        }
      : {}),
  };
}

/**
 * Seed with `next` (e.g. API), then merge each `prev` (localStorage) so sparse
 * network rows do not erase About text / roles / display names.
 */
export function mergeProfileRepoList(prev: any[], next: any[]): any[] {
  const map = new Map<string, any>();

  for (const r of next || []) {
    if (!r) continue;
    map.set(profileRepoRowKey(r), r);
  }

  for (const r of prev || []) {
    if (!r) continue;
    const k = profileRepoRowKey(r);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, r);
      continue;
    }
    const preferPrev = profileRepoLatestMs(r) > profileRepoLatestMs(existing);
    const base = preferPrev ? r : existing;
    const other = preferPrev ? existing : r;
    map.set(k, mergeProfileRepoFields(base, other));
  }

  return Array.from(map.values()).sort(
    (a, b) => profileRepoLatestMs(b) - profileRepoLatestMs(a)
  );
}

/** Public profile grid: live announcements only. Private stays on My Repos. */
export function isListedOnPublicProfile(repo: {
  publicRead?: boolean;
  deleted?: boolean;
  archived?: boolean;
}): boolean {
  if (repo?.deleted === true || repo?.archived === true) return false;
  return repo?.publicRead !== false;
}

/** Header / stats count while the public catalog request is still running. */
export function profileRepoCountLabel(
  count: number,
  networkLoading: boolean
): string {
  if (networkLoading && count === 0) return "…";
  if (networkLoading) return `${count}+`;
  return String(count);
}

/**
 * Card shape used by the public profile grid. Shared by the profile-repos API
 * mapper and the live browser 30617 subscribe.
 */
export function toProfileRepoCard(row: {
  entity: string;
  repo: string;
  name?: string;
  description?: string;
  ownerPubkey: string;
  lastActivity: number;
  syncedFromNostr?: boolean;
  lastNostrEventId?: string;
  lastNostrEventCreatedAt?: number;
  publicRead?: boolean;
  sourceUrl?: string;
  forkedFrom?: string;
  clone?: string[];
}): Record<string, unknown> {
  return {
    slug: row.repo,
    entity: row.entity,
    repo: row.repo,
    name: row.name || row.repo,
    description: row.description || "",
    ownerPubkey: row.ownerPubkey,
    createdAt: row.lastActivity,
    updatedAt: row.lastActivity,
    lastNostrEventCreatedAt: row.lastNostrEventCreatedAt,
    lastNostrEventId: row.lastNostrEventId,
    syncedFromNostr: true,
    fromNostr: true,
    sourceUrl: row.sourceUrl,
    forkedFrom: row.forkedFrom,
    clone: row.clone,
    userRole: profileAnnouncerRole({
      forkedFrom: row.forkedFrom,
      sourceUrl: row.sourceUrl,
      clone: row.clone,
    }),
    publicRead: row.publicRead !== false,
  };
}

/**
 * Grow the live catalog. An empty or smaller scan must not replace a larger
 * one (truncated API / early EOSE used to paint 0–1 repos over 100+).
 */
export function unionProfileRepoCatalog(
  current: any[],
  incoming: any[]
): any[] {
  const have = (current || []).filter(isListedOnPublicProfile);
  const add = (incoming || []).filter(isListedOnPublicProfile);
  if (add.length === 0) return have;
  return mergeProfileRepoList(have, add);
}

/**
 * The profile grid is the Nostr catalog for this npub — same list logged-in
 * or logged-out. localStorage may fill About text / logos on matching rows
 * but must not add cache-only repos.
 */
export function enrichNetworkProfileRepos(
  networkRows: any[],
  localRows: any[]
): any[] {
  const network = (networkRows || []).filter(isListedOnPublicProfile);
  if (network.length === 0) return [];
  const keys = new Set(network.map(profileRepoRowKey));
  const overlap = (localRows || []).filter((r) =>
    keys.has(profileRepoRowKey(r))
  );
  return mergeProfileRepoList(overlap, network);
}
