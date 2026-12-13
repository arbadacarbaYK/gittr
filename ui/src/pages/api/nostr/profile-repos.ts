import { isPublisherBlocklisted } from "@/lib/moderation/publisher-blocklist";
import {
  KIND_RELAY_LIST,
  KIND_REPOSITORY_NIP34,
  KIND_REPOSITORY_STATE,
} from "@/lib/nostr/events";
import {
  absorbProfileOwnerRelayEvent,
  createProfileOwnerRelayHints,
  profileOwnerExtraRelays,
} from "@/lib/nostr/profile-owner-relays";
import {
  profileReposCacheGeneration,
  readProfileReposCache,
  writeProfileReposCache,
} from "@/lib/nostr/profile-repos-cache";
import {
  type ProfileRepoAccumulator,
  type ProfileRepoRow,
  applyProfileRepoEvent,
  profileRepoRowsFromAccumulator,
} from "@/lib/nostr/profile-repos-merge";
import {
  PROFILE_REPOS_RELAYS,
  withRelayPoolSubscribe,
} from "@/lib/nostr/server-relay-subscribe";

import type { NextApiRequest, NextApiResponse } from "next";
import { nip19 } from "nostr-tools";

export type { ProfileRepoRow };

/** Relays that store full 30617 history can fill a small `limit` with one busy repo. */
const PROFILE_REPOS_ANNOUNCE_LIMIT = 2000;
const PROFILE_REPOS_STATE_LIMIT = 500;
/** Discovery set. Owner relays get a second pass so this one can finish. */
const PROFILE_REPOS_BASE_MS = 12_000;
/** Personal git relay + NIP-65 outbox. This is where the rest of the repos are. */
const PROFILE_REPOS_OWNER_MS = 12_000;
/** Complete scans only. A repo page used to start this relay walk many times at once. */
const PROFILE_REPOS_OK_TTL_MS = 20_000;
/** A timed-out scan is still shown, so the next click does not start another walk. */
const PROFILE_REPOS_TIMEOUT_TTL_MS = 60_000;
const PROFILE_REPOS_STALE_TTL_MS = 5 * 60_000;
type ProfileReposScan = {
  repos: ProfileRepoRow[];
  finishedByTimeout: boolean;
};

const profileReposInflight = new Map<string, Promise<ProfileReposScan>>();
/** Relay walks run one at a time so a crawl cannot pin the whole site. */
let profileReposScanTail: Promise<unknown> = Promise.resolve();

async function resolveOwnerHex(
  input: string
): Promise<{ hex: string } | { error: string }> {
  const raw = (input || "").trim();
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return { hex: raw.toLowerCase() };
  }
  if (raw.startsWith("npub")) {
    try {
      const decoded = nip19.decode(raw);
      if (decoded.type === "npub" && typeof decoded.data === "string") {
        return { hex: decoded.data.toLowerCase() };
      }
    } catch {
      return { error: "Invalid npub" };
    }
  }
  return { error: "ownerPubkey must be hex or npub" };
}

function startProfileReposScan(ownerHex: string): Promise<ProfileReposScan> {
  const existing = profileReposInflight.get(ownerHex);
  if (existing) return existing;
  const seenGeneration = profileReposCacheGeneration(ownerHex);
  const job = profileReposScanTail
    .catch(() => undefined)
    .then(() => loadProfileRepos(ownerHex))
    .then((result) => {
      writeProfileReposCache(
        ownerHex,
        result.repos,
        !result.finishedByTimeout && result.repos.length > 0,
        seenGeneration
      );
      return result;
    })
    .finally(() => {
      profileReposInflight.delete(ownerHex);
    });
  profileReposScanTail = job;
  profileReposInflight.set(ownerHex, job);
  return job;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<{ repos: ProfileRepoRow[] } | { error: string }>
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const ownerInput =
    (typeof req.query.ownerPubkey === "string" && req.query.ownerPubkey) ||
    (typeof req.query.pubkey === "string" && req.query.pubkey) ||
    "";
  const resolved = await resolveOwnerHex(ownerInput);
  if ("error" in resolved) {
    return res.status(400).json({ error: resolved.error });
  }
  const ownerHex = resolved.hex;

  const cached = readProfileReposCache(ownerHex) as {
    at: number;
    repos: ProfileRepoRow[];
    complete: boolean;
  } | null;
  const age = cached ? Date.now() - cached.at : Number.POSITIVE_INFINITY;
  const usable =
    !!cached &&
    age <
      (cached.complete
        ? PROFILE_REPOS_STALE_TTL_MS
        : PROFILE_REPOS_TIMEOUT_TTL_MS);
  const fresh = !!cached?.complete && age < PROFILE_REPOS_OK_TTL_MS;

  res.setHeader("Cache-Control", "private, no-store");
  if (usable && fresh && cached) {
    return res.status(200).json({ repos: cached.repos });
  }
  if (usable && cached) {
    void startProfileReposScan(ownerHex);
    return res.status(200).json({ repos: cached.repos });
  }

  try {
    const result = await startProfileReposScan(ownerHex);
    return res.status(200).json({ repos: result.repos });
  } catch (e) {
    console.error("[profile-repos]", e);
    return res
      .status(500)
      .json({ error: "Failed to load profile repositories" });
  }
}

function normRelayUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

type ProfileScanEvent = {
  id?: string;
  kind: number;
  pubkey: string;
  created_at: number;
  tags?: string[][];
  content?: string;
};

/** True when the wait ended on the timer instead of every named relay EOSE. */
async function scanProfileRelays(
  relays: string[],
  filters: Array<Record<string, unknown>>,
  onEvent: (event: ProfileScanEvent) => void,
  timeoutMs: number
): Promise<boolean> {
  if (relays.length === 0) return false;
  let finishedByTimeout = false;
  await withRelayPoolSubscribe(relays, async (subscribe) => {
    await new Promise<void>((resolve) => {
      const eoseRelays = new Set<string>();
      let done = false;

      const finish = (fromTimeout = false) => {
        if (done) return;
        done = true;
        finishedByTimeout = fromTimeout;
        try {
          unsub();
        } catch {
          /* ignore */
        }
        resolve();
      };

      const unsub = subscribe(
        filters,
        relays,
        (event) => onEvent(event as ProfileScanEvent),
        undefined,
        (relayUrl?: string) => {
          // Count unique relays, not raw EOSE callbacks (2 filters can fire
          // twice per relay and used to finish after ~3 of 6 hosts).
          if (!relayUrl) return;
          eoseRelays.add(normRelayUrl(relayUrl));
          const allNamed = relays.every((url) =>
            eoseRelays.has(normRelayUrl(url))
          );
          if (allNamed) setTimeout(() => finish(false), 400);
        },
        {}
      );

      setTimeout(() => finish(true), timeoutMs);
    });
  });
  return finishedByTimeout;
}

async function loadProfileRepos(ownerHex: string): Promise<ProfileReposScan> {
  const byKey: ProfileRepoAccumulator = new Map();
  const hints = createProfileOwnerRelayHints();
  let eventCount = 0;

  const accept = (event: ProfileScanEvent) => {
    if (isPublisherBlocklisted(event.pubkey)) return;
    eventCount++;
    absorbProfileOwnerRelayEvent(hints, event);
    if (event.kind === KIND_RELAY_LIST) return;
    applyProfileRepoEvent(byKey, event);
  };

  const repoFilters = [
    {
      kinds: [KIND_REPOSITORY_NIP34],
      authors: [ownerHex],
      limit: PROFILE_REPOS_ANNOUNCE_LIMIT,
    },
    {
      kinds: [KIND_REPOSITORY_STATE],
      authors: [ownerHex],
      limit: PROFILE_REPOS_STATE_LIMIT,
    },
  ];

  const baseTimedOut = await scanProfileRelays(
    PROFILE_REPOS_RELAYS,
    [
      ...repoFilters,
      {
        kinds: [KIND_RELAY_LIST],
        authors: [ownerHex],
        limit: 2,
      },
    ],
    accept,
    PROFILE_REPOS_BASE_MS
  );

  const extra = profileOwnerExtraRelays({
    already: PROFILE_REPOS_RELAYS,
    hints,
  });
  let ownerTimedOut = false;
  if (extra.length > 0) {
    console.info("[profile-repos] owner relays", {
      ownerHex: ownerHex.slice(0, 8),
      extra,
    });
    ownerTimedOut = await scanProfileRelays(
      extra,
      repoFilters,
      accept,
      PROFILE_REPOS_OWNER_MS
    );
  }

  const repos = profileRepoRowsFromAccumulator(byKey);
  // Discovery EOSE with 4 rows is not "complete" when the owner's relay
  // still has the rest. Time out only if that second pass did not finish.
  const finishedByTimeout = extra.length > 0 ? ownerTimedOut : baseTimedOut;

  if (finishedByTimeout) {
    console.warn("[profile-repos] relay scan timed out", {
      ownerHex: ownerHex.slice(0, 8),
      eventCount,
      unique: repos.length,
      extra,
    });
  }

  return { repos, finishedByTimeout };
}
