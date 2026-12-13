/**
 * Where a person's kind 30617 announcements actually live.
 *
 * Discovery relays (ngit, Shakespeare, gittr) often hold only the few
 * announcements that were copied there. The rest stay on the `relays` tag
 * of those events and on the author's NIP-65 write relay. Profile listing
 * has to dial those hosts or the public grid looks empty.
 */
import { EXPLORE_DO_NOT_AUTO_DIAL_HOSTS } from "./explore-discovery-relays";
import { extraNostrRelaysFromRepoRemotes } from "./nip34-discovery-relays";

/** Kind 10002. Inlined so unit tests do not load the `@/` events graph. */
const KIND_RELAY_LIST = 10002;

type Nip65Marker = "read" | "write";

type Nip65RelayEntry = {
  url: string;
  marker?: Nip65Marker;
};

/** Enough for a personal git relay plus a NIP-65 outbox. Not a social fan-out. */
export const PROFILE_OWNER_EXTRA_RELAY_CAP = 6;

export type ProfileOwnerRelayHints = {
  announcementRelays: string[];
  clone: string[];
  nip65: Nip65RelayEntry[];
  nip65At: number;
};

const HINT_CAP = 40;

export function createProfileOwnerRelayHints(): ProfileOwnerRelayHints {
  return {
    announcementRelays: [],
    clone: [],
    nip65: [],
    nip65At: 0,
  };
}

function relayEntriesFromEvent(event: {
  kind?: number;
  tags?: string[][];
}): Nip65RelayEntry[] {
  if (event.kind !== KIND_RELAY_LIST || !Array.isArray(event.tags)) return [];
  const relays: Nip65RelayEntry[] = [];
  const seen = new Set<string>();
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag[0] !== "r" || typeof tag[1] !== "string") {
      continue;
    }
    const url = tag[1].trim().replace(/\/+$/, "");
    if (!url.startsWith("wss://") && !url.startsWith("ws://")) continue;
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const marker =
      tag[2] === "read" || tag[2] === "write" ? tag[2] : undefined;
    relays.push({ url, marker });
  }
  return relays;
}

function pushUnique(list: string[], value: string): void {
  const v = String(value || "").trim();
  if (!v || list.length >= HINT_CAP || list.includes(v)) return;
  list.push(v);
}

/** Remember relays / clone hosts / kind 10002 from one profile-scan event. */
export function absorbProfileOwnerRelayEvent(
  hints: ProfileOwnerRelayHints,
  event: {
    kind?: number;
    created_at?: number;
    tags?: string[][];
    content?: string;
    pubkey?: string;
    id?: string;
  }
): void {
  if (!event || typeof event.kind !== "number") return;
  if (event.kind === KIND_RELAY_LIST) {
    const at = Number(event.created_at) || 0;
    if (at < hints.nip65At) return;
    hints.nip65At = at;
    hints.nip65 = relayEntriesFromEvent(event);
    return;
  }
  if (event.kind !== 30617) return;
  for (const tag of event.tags || []) {
    if (!Array.isArray(tag) || tag.length < 2) continue;
    if (tag[0] === "relays") {
      for (const value of tag.slice(1)) {
        if (typeof value === "string")
          pushUnique(hints.announcementRelays, value);
      }
    } else if (tag[0] === "clone") {
      for (const value of tag.slice(1)) {
        if (typeof value === "string") pushUnique(hints.clone, value);
      }
    }
  }
}

function normRelay(url: string): string {
  return String(url || "")
    .trim()
    .replace(/\/+$/, "")
    .toLowerCase();
}

function ownerRelayBlocked(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (path === "/grasp" || path.startsWith("/grasp/")) return true;
    return EXPLORE_DO_NOT_AUTO_DIAL_HOSTS.some(
      (blocked) => host === blocked || host.endsWith(`.${blocked}`)
    );
  } catch {
    return true;
  }
}

function pushDialable(
  out: string[],
  seen: Set<string>,
  already: Set<string>,
  urls: string[],
  room: () => number
): void {
  if (room() <= 0 || urls.length === 0) return;
  for (const url of extraNostrRelaysFromRepoRemotes({ relays: urls })) {
    if (room() <= 0) return;
    if (ownerRelayBlocked(url)) continue;
    const key = normRelay(url);
    if (!key || already.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
}

/**
 * Extra sockets for this author, in the order most likely to hold the full
 * repo set: announcement `relays` tags, clone hosts, NIP-65 write, unmarked,
 * then read. Hosts already in the discovery set are skipped.
 */
export function profileOwnerExtraRelays(opts: {
  already?: string[];
  /** Owner relays already opened. They count toward the cap. */
  chosen?: string[];
  hints: ProfileOwnerRelayHints;
}): string[] {
  const chosen = (opts.chosen || []).map(normRelay).filter(Boolean);
  const already = new Set([
    ...(opts.already || []).map(normRelay),
    ...chosen,
  ]);
  const seen = new Set<string>();
  const out: string[] = [];
  const room = () => PROFILE_OWNER_EXTRA_RELAY_CAP - chosen.length - out.length;
  const hints = opts.hints;
  pushDialable(out, seen, already, hints.announcementRelays, room);
  const fromClone = extraNostrRelaysFromRepoRemotes({ clone: hints.clone });
  pushDialable(out, seen, already, fromClone, room);
  const nip = hints.nip65 || [];
  pushDialable(
    out,
    seen,
    already,
    nip.filter((e) => e.marker === "write").map((e) => e.url),
    room
  );
  pushDialable(
    out,
    seen,
    already,
    nip
      .filter((e) => e.marker !== "read" && e.marker !== "write")
      .map((e) => e.url),
    room
  );
  pushDialable(
    out,
    seen,
    already,
    nip.filter((e) => e.marker === "read").map((e) => e.url),
    room
  );
  return out;
}
