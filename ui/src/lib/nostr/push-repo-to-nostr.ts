/**
 * Push local repository to Nostr
 * Gathers all repo data and publishes complete repository event
 */
import { fetchBridgeRead } from "@/lib/nostr/bridge-read";
import { omitHomeLanRelayUrls } from "@/lib/security/private-network-host";

import { sanitizeForkedFromField } from "../repos/fork-attribution";
import { OVERRIDE_IDB_MARKER_PREFIX } from "../repos/overrides-idb";
import {
  persistGithubSourceOnRepo,
  queryNostrForGithubSourceUrl,
} from "../repos/repo-github-hub";
import {
  type StoredRepo,
  isRepoPathDeleted,
  loadRepoDeletedPaths,
  loadRepoFiles,
  loadRepoOverridesResolved,
  loadStoredRepos,
  mergeRepoFileIndexes,
  normalizeFilePath,
  resolveRepoStorageAlias,
  saveRepoDeletedPaths,
  saveStoredRepos,
} from "../repos/storage";
import { resolveRepoUpstreamSource } from "../repos/upstream-precedence";
import {
  getGraspServers,
  isGraspDomainForPushing,
  mergeGraspHostsForPush,
  normalizeGraspHost,
} from "../utils/grasp-servers";
import { normalizeGithubSourceUrl } from "../utils/normalize-github-source-url";
import { setRepoStatus } from "../utils/repo-status";

import { describeRelayWrite } from "./republish-event-to-relays";
import {
  gitRepositorySignerLabel,
  repositoryStateSignerLabel,
} from "./signer-event-label";
import {
  KIND_REPOSITORY,
  KIND_REPOSITORY_NIP34,
  createRepositoryEvent,
  createRepositoryStateEvent,
  resolveNip34HeadBranchName,
} from "./events";
import {
  publishWithConfirmation,
  storeRepoEventId,
} from "./publish-with-confirmation";
import {
  EMPTY_STATE_BLOCKED_MESSAGE,
  FILE_BYTES_MISSING_MESSAGE,
  OBJECTS_NOT_COPIED_MESSAGE,
  blockEmptyRepositoryState,
  blockPushWhenFileBytesMissing,
  earliestCommitIdFromHistory,
  requireObjectsBeforeAnnouncement,
} from "./push-empty-guard";
import {
  AMBER_CONNECTED_RELAYS,
  type RemoteSignerManager,
  mergeSignerPublishRelays,
} from "./remoteSigner";
import {
  shouldAnnounceUpstreamTip,
  shouldPreferBridgeSyncFromSource,
} from "./should-announce-upstream-tip";
import { NO_SIGNING_METHOD_MESSAGE, resolveNostrSigner } from "./signer";
import { syncBridgeFromSource } from "./sync-bridge-from-source";

export { formatPushRepoSuccessAlert } from "./push-repo-success-alert";

/** NIP-07 extensions and the Amber adapter both expose getRelays(). */
async function readSignerListedRelays(): Promise<string[]> {
  if (typeof window === "undefined" || !window.nostr?.getRelays) return [];
  try {
    const listed = await Promise.race([
      window.nostr.getRelays(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (!listed || typeof listed !== "object") return [];
    return Object.keys(listed);
  } catch {
    return [];
  }
}

function resolveWssRelayForGitHost(domain: string): string {
  const host = domain.trim().toLowerCase().replace(/\/+$/, "");
  return host.startsWith("wss://") ? host.replace(/\/+$/, "") : `wss://${host}`;
}

const NGINX_SAFE_PUSH_BYTES = 9 * 1024 * 1024;

function estimatePushPayloadBytes(content: string | undefined): number {
  return content ? content.length * 1.4 + 200 : 500;
}

/** Wait for bridge to clone an upstream mirror and return refs with commit SHAs. */
async function pollBridgeRepoRefs(
  ownerPubkey: string,
  repoName: string,
  branch: string,
  maxWaitMs: number
): Promise<Array<{ ref: string; commit: string }>> {
  const started = Date.now();
  const delayMs = 1500;
  while (Date.now() - started < maxWaitMs) {
    try {
      const existsRes = await fetch(
        `/api/nostr/repo/exists?ownerPubkey=${encodeURIComponent(
          ownerPubkey
        )}&repo=${encodeURIComponent(repoName)}`
      );
      if (existsRes.ok) {
        const existsData = await existsRes.json();
        if (existsData.exists === true) {
          const refsRes = await fetchBridgeRead(
            `/api/nostr/repo/refs?ownerPubkey=${encodeURIComponent(
              ownerPubkey
            )}&repo=${encodeURIComponent(repoName)}&branch=${encodeURIComponent(
              branch
            )}`
          );
          if (refsRes.ok) {
            const refsData = await refsRes.json();
            const refs = refsData.refs || refsData;
            if (
              Array.isArray(refs) &&
              refs.length > 0 &&
              refs.some((r: { commit?: string }) => r.commit)
            ) {
              return refs;
            }
          }
        }
      }
    } catch {
      // retry until maxWaitMs
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return [];
}

/** GitHub `/api/import` uses `tag_name` + `body`; NIP-34 events use `tag` + `description`. */
function normalizeOneReleaseForNip34(r: unknown): {
  tag: string;
  name: string;
  description?: string;
  createdAt?: number;
} | null {
  if (typeof r !== "object" || r === null) return null;
  const o = r as Record<string, unknown>;
  const tag =
    (typeof o.tag === "string" && o.tag.trim()) ||
    (typeof o.tag_name === "string" && o.tag_name.trim()) ||
    "";
  if (!tag) return null;
  const nameRaw =
    typeof o.name === "string" && o.name.trim() ? o.name.trim() : tag;
  const description =
    (typeof o.description === "string" && o.description) ||
    (typeof o.body === "string" && o.body) ||
    undefined;
  let createdAt: number | undefined;
  if (typeof o.createdAt === "number" && Number.isFinite(o.createdAt)) {
    const v = o.createdAt;
    createdAt = v > 1_000_000_000_000 ? Math.floor(v / 1000) : Math.floor(v);
  } else if (
    typeof o.published_at === "string" &&
    o.published_at.trim().length > 0
  ) {
    const ms = Date.parse(o.published_at);
    if (!Number.isNaN(ms)) createdAt = Math.floor(ms / 1000);
  }
  return { tag, name: nameRaw || tag, description, createdAt };
}

function normalizeReleasesForRepositoryEvent(
  releases: unknown[] | undefined
): Array<{
  tag: string;
  name: string;
  description?: string;
  createdAt?: number;
}> {
  if (!Array.isArray(releases)) return [];
  const out: Array<{
    tag: string;
    name: string;
    description?: string;
    createdAt?: number;
  }> = [];
  for (const r of releases) {
    const n = normalizeOneReleaseForNip34(r);
    if (n) out.push(n);
  }
  return out;
}

export interface BridgeFilePayload {
  path: string;
  content?: string;
  isBinary?: boolean;
}

export interface PushRepoOptions {
  repoSlug: string;
  entity: string;
  publish: (event: any, relays: string[]) => void;
  subscribe: (
    filters: any[],
    relays: string[],
    onEvent: (event: any, isAfterEose: boolean, relayURL?: string) => void,
    maxDelayms?: number,
    onEose?: (relayUrl: string, minCreatedAt: number) => void,
    options?: any
  ) => () => void;
  defaultRelays: string[];
  privateKey?: string; // Optional - resolved automatically if omitted
  pubkey: string;
  onProgress?: (message: string) => void;
  remoteSigner?: RemoteSignerManager | null;
}

export type PushRepoResult = {
  success: boolean;
  eventId?: string; // Announcement event ID (kind 30617)
  stateEventId?: string; // State event ID (kind 30618) - only present if both events published
  confirmed: boolean;
  error?: string;
  filesForBridge?: BridgeFilePayload[];
  /** Paths skipped because no bytes were available (hollow index / 404). */
  excludedFromPush?: string[];
};

/**
 * Push repository to Nostr with all current state
 */
export async function pushRepoToNostr(
  options: PushRepoOptions
): Promise<PushRepoResult> {
  const {
    repoSlug,
    entity,
    publish,
    subscribe,
    defaultRelays,
    privateKey,
    pubkey,
    onProgress,
    remoteSigner,
  } = options;

  // CRITICAL: Validate pubkey format - must be 64-char hex
  if (!pubkey || !/^[0-9a-f]{64}$/i.test(pubkey)) {
    const errorMsg = `❌ [Push Repo] CRITICAL: Invalid pubkey format! Expected 64-char hex, got: ${
      pubkey
        ? `${pubkey.substring(0, 20)}... (${pubkey.length} chars)`
        : "null/undefined"
    }`;
    console.error(errorMsg);
    throw new Error(errorMsg);
  }
  console.log(
    `✅ [Push Repo] Using pubkey: ${pubkey.substring(
      0,
      8
    )}...${pubkey.substring(56)} (64-char hex, verified)`
  );

  let effectivePrivateKey = privateKey;
  let bridgeSignerFn: ((event: any) => Promise<any>) | undefined;
  let resolvedGetPublicKey: (() => Promise<string>) | undefined;
  let resolvedSource: "nip07" | "remote" | "nsec" | undefined;

  if (!effectivePrivateKey) {
    const resolved = await resolveNostrSigner({ remoteSigner });
    if (!resolved) {
      throw new Error(NO_SIGNING_METHOD_MESSAGE);
    }
    resolvedSource = resolved.source;
    if (resolvedSource === "remote") {
      // Page load already opened Amber quietly. The first signature of this
      // push must dial again or the phone never asks.
      remoteSigner?.armFreshAmberDial();
    }
    if (resolved.privateKey) {
      effectivePrivateKey = resolved.privateKey;
    }
    bridgeSignerFn = resolved.signEvent;
    resolvedGetPublicKey = resolved.getPublicKey;
  }

  // Remote/NIP-07 both expose window.nostr (adapter or extension). Also accept
  // a resolved signEvent when the caller omitted remoteSigner but resolve still
  // found a bunker session / adapter.
  const hasNip07 = typeof window !== "undefined" && !!window.nostr;
  const canSignWithResolved =
    !!bridgeSignerFn &&
    (resolvedSource === "remote" || resolvedSource === "nip07");

  if (!hasNip07 && !effectivePrivateKey && !canSignWithResolved) {
    throw new Error(NO_SIGNING_METHOD_MESSAGE);
  }

  // NIP-07: the extension's own list. Amber/Primal: that list plus the relays
  // the phone keeps open, so an old login link does not hide the announcement
  // from relays the signer is actually watching.
  const signerListedRelays = [
    ...(await readSignerListedRelays()),
    ...(resolvedSource === "remote" ? AMBER_CONNECTED_RELAYS : []),
  ];
  const relaysForAnnouncement = mergeSignerPublishRelays(
    defaultRelays,
    signerListedRelays
  );

  const getBridgeSigner = () => {
    // Prefer the resolved signer (manager.signEvent probes Amber health).
    if (bridgeSignerFn) {
      return bridgeSignerFn;
    }
    if (hasNip07 && window.nostr) {
      return window.nostr.signEvent.bind(window.nostr);
    }
    return undefined;
  };

  const getSignerPublicKey = async (): Promise<string> => {
    if (resolvedGetPublicKey) {
      return resolvedGetPublicKey();
    }
    if (hasNip07 && window.nostr) {
      return window.nostr.getPublicKey();
    }
    throw new Error(NO_SIGNING_METHOD_MESSAGE);
  };

  try {
    // Step 1: Set status to "pushing" and record timestamp
    setRepoStatus(repoSlug, entity, "pushing");
    // Record push attempt timestamp to detect stuck status
    try {
      const repos = loadStoredRepos();
      const repoIndex = repos.findIndex(
        (r: any) =>
          (r.slug === repoSlug || r.repo === repoSlug) && r.entity === entity
      );
      if (repoIndex >= 0) {
        (repos[repoIndex] as any).lastPushAttempt = Date.now();
        localStorage.setItem("gittr_repos", JSON.stringify(repos));
      }
    } catch (e) {
      console.warn("Failed to record push attempt timestamp:", e);
    }
    onProgress?.("Gathering repository data...");

    // Step 2: Load all repo data from localStorage
    const repos = loadStoredRepos();
    const repo = repos.find(
      (r) => (r.slug === repoSlug || r.repo === repoSlug) && r.entity === entity
    ) as StoredRepo & {
      gitSshBase?: string;
      releases?: unknown[];
      logoUrl?: string;
      requiredApprovals?: number;
      pushCostSats?: number;
      zapPolicy?: string;
      publicRead?: boolean;
    };

    if (!repo) {
      throw new Error("Repository not found");
    }

    // Settings docs + real forge homepage + announced Apps only.
    // Never invent Nostr Pages URLs from owner+d-tag (dead links for most repos).
    try {
      const { enrichRepoLinks } = await import("@/lib/repos/enrich-repo-links");
      const enriched = enrichRepoLinks({
        existing: repo.links as any,
        sourceUrl: repo.sourceUrl,
        announcedAppId: (repo as { announcedAppId?: string }).announcedAppId,
        siteOrigin:
          typeof window !== "undefined" ? window.location.origin : null,
      });
      // Always persist (including empty) so invented github.io links are cleared.
      (repo as { links?: typeof enriched }).links =
        enriched.length > 0 ? enriched : undefined;
      const idx = repos.findIndex(
        (r: any) =>
          (r.slug === repoSlug || r.repo === repoSlug) && r.entity === entity
      );
      if (idx >= 0) {
        if (enriched.length > 0) {
          (repos[idx] as any).links = enriched;
        } else {
          delete (repos[idx] as any).links;
        }
        try {
          localStorage.setItem("gittr_repos", JSON.stringify(repos));
        } catch {
          /* quota */
        }
      }
    } catch (e) {
      console.warn("⚠️ [Push Repo] Could not enrich repo links:", e);
    }

    // Recover forge upstream before building 30617 tags. After GRASP push we keep
    // GitHub/GitLab on `source` only (not clone); if localStorage later drops
    // sourceUrl, a re-push must not wipe the previous announcement's source tags.
    {
      const forgeSourceCleared =
        Number(
          (repo as { forgeSourceClearedAt?: number }).forgeSourceClearedAt
        ) > 0;
      if (forgeSourceCleared) {
        delete (repo as { sourceUrl?: string }).sourceUrl;
        console.log(
          "[Push Repo] Owner dropped the forge source; not copying it back from an older card."
        );
      } else {
        const { sanitizeForkedFromField } = await import(
          "@/lib/repos/fork-attribution"
        );
        const { urlLooksLikeSourceUpstream } = await import(
          "@/lib/repos/forge-tree-shrink"
        );
        const asForge = (raw: string) =>
          urlLooksLikeSourceUpstream(raw) ? raw.trim() : "";

        let upstream =
          asForge(resolveRepoUpstreamSource(repo) || "") ||
          asForge(typeof repo.sourceUrl === "string" ? repo.sourceUrl : "") ||
          asForge(typeof repo.forkedFrom === "string" ? repo.forkedFrom : "");
        if (
          !upstream &&
          subscribe &&
          Array.isArray(defaultRelays) &&
          defaultRelays.length > 0
        ) {
          try {
            onProgress?.(
              "Looking up previous forge source on Nostr (source/forkedFrom)..."
            );
            const found = await queryNostrForGithubSourceUrl(
              entity,
              repoSlug,
              subscribe,
              defaultRelays
            );
            upstream = asForge(found || "");
            if (upstream) {
              console.log(
                `✅ [Push Repo] Recovered forge URL from prior 30617: ${upstream}`
              );
            }
          } catch (e) {
            console.warn(
              "⚠️ [Push Repo] Could not query prior forge source tags:",
              e
            );
          }
        }
        // Clear bogus GRASP/mirror forkedFrom left in localStorage
        if (
          repo.forkedFrom &&
          !sanitizeForkedFromField(repo.forkedFrom, repo)
        ) {
          delete (repo as { forkedFrom?: string }).forkedFrom;
        }
        if (upstream) {
          const clean = upstream.replace(/\.git$/, "");
          if (!repo.sourceUrl) {
            (repo as { sourceUrl?: string }).sourceUrl = clean;
          }
          const forkAttr = sanitizeForkedFromField(repo.forkedFrom, {
            sourceUrl:
              typeof repo.sourceUrl === "string" ? repo.sourceUrl : clean,
            clone: Array.isArray(repo.clone) ? repo.clone : undefined,
          });
          if (forkAttr) {
            (repo as { forkedFrom?: string }).forkedFrom = forkAttr;
          } else {
            delete (repo as { forkedFrom?: string }).forkedFrom;
          }
          try {
            persistGithubSourceOnRepo(entity, repoSlug, clean);
          } catch {
            /* ignore */
          }
        }
      }
    }

    // Repair bare "owner/repo" or malformed https://OWNER/repo stored as sourceUrl (breaks file-content + UI)
    if (repo.sourceUrl && typeof repo.sourceUrl === "string") {
      const fixed = normalizeGithubSourceUrl(repo.sourceUrl.trim());
      if (fixed && fixed !== repo.sourceUrl) {
        console.warn(
          `[Push Repo] Repaired sourceUrl: ${repo.sourceUrl} → ${fixed}`
        );
        (repo as { sourceUrl?: string }).sourceUrl = fixed;
        const idx = repos.findIndex(
          (r: any) =>
            (r.slug === repoSlug || r.repo === repoSlug) && r.entity === entity
        );
        if (idx >= 0) {
          (repos[idx] as { sourceUrl?: string }).sourceUrl = fixed;
          try {
            saveStoredRepos(repos);
          } catch (e) {
            console.warn(
              "[Push Repo] Could not persist repaired sourceUrl:",
              e
            );
          }
        }
      }
    }

    // CRITICAL: Use repositoryName from repo data (exact name used by git-nostr-bridge)
    // Priority: repositoryName > repo > slug > repoSlug (parameter)
    // This ensures we use the exact name that matches what's stored in git-nostr-bridge
    const repoDataAny = repo as any; // Type assertion for dynamic fields
    let actualRepositoryName =
      repoDataAny?.repositoryName ||
      repoDataAny?.repo ||
      repoDataAny?.slug ||
      repoSlug;

    // Extract repo name (handle paths like "host.example/my-repo")
    if (actualRepositoryName.includes("/")) {
      const parts = actualRepositoryName.split("/");
      actualRepositoryName = parts[parts.length - 1] || actualRepositoryName;
    }
    actualRepositoryName = actualRepositoryName.replace(/\.git$/, "");

    // CRITICAL: Log repository name resolution for debugging
    console.log(`🔍 [Push Repo] Repository name resolution:`, {
      repositoryName: repoDataAny?.repositoryName,
      repo: repoDataAny?.repo,
      slug: repoDataAny?.slug,
      repoSlug,
      actualRepositoryName,
      pubkey: pubkey ? `${pubkey.substring(0, 8)}...` : "none",
      entity,
    });

    // Step 3: Gather all related data (PRs, issues, etc.)
    onProgress?.("Loading pull requests and issues...");

    // Step 4: Build clone URLs array
    // CRITICAL: Include clone URLs for ALL known git servers so clients know where to look
    // This follows NIP-34 best practices - clients will try all clone URLs until one works
    // Valid git servers: GRASP servers, GitHub/GitLab/Codeberg, or explicitly configured git server
    const cloneUrls: string[] = [];
    const addCloneUrl = (url: string | null | undefined) => {
      if (!url || typeof url !== "string") return;
      const trimmed = url.trim();
      if (!trimmed) return;
      // Filter unusable localhost URLs - they don't help remote clients
      if (trimmed.includes("localhost") || trimmed.includes("127.0.0.1")) {
        console.warn(`⚠️ [Push Repo] Skipping localhost clone URL: ${trimmed}`);
        return;
      }
      // Host-only URLs (e.g. https://git.gittr.space) are useless for NIP-34 clients —
      // gitworkshop treats them as the clone target and fails with CORS/proxy errors.
      // Real GRASP clones look like https://host/<npub>/<repo>.git
      try {
        const parsed = new URL(trimmed);
        const path = parsed.pathname.replace(/\/+$/, "");
        if (
          (parsed.protocol === "https:" || parsed.protocol === "http:") &&
          (!path || path === "")
        ) {
          console.warn(
            `⚠️ [Push Repo] Skipping host-only clone URL (missing /npub/repo.git path): ${trimmed}`
          );
          return;
        }
      } catch {
        // keep non-URL forms (should not happen for HTTPS GRASP)
      }
      if (!cloneUrls.includes(trimmed)) {
        cloneUrls.push(trimmed);
      }
    };

    // CRITICAL: Validate pubkey format for GRASP server URLs
    if (!pubkey || !/^[0-9a-f]{64}$/i.test(pubkey)) {
      console.warn(
        `⚠️ [Push Repo] Invalid pubkey format, cannot generate GRASP clone URLs:`,
        pubkey
      );
    }

    // Priority 1: Add configured git server URL (primary server)
    // NOTE: In Next.js, NEXT_PUBLIC_* env vars are embedded at build time
    // For dev mode, they must be in .env.local and server must be restarted
    const configuredGitServerUrl = process.env.NEXT_PUBLIC_GIT_SERVER_URL;
    console.log(`🔍 [Push Repo] Checking NEXT_PUBLIC_GIT_SERVER_URL:`, {
      value: configuredGitServerUrl,
      type: typeof configuredGitServerUrl,
      isSet: !!configuredGitServerUrl,
      trimmed: configuredGitServerUrl?.trim(),
    });

    if (
      configuredGitServerUrl &&
      configuredGitServerUrl.trim() &&
      pubkey &&
      /^[0-9a-f]{64}$/i.test(pubkey)
    ) {
      const trimmedUrl = configuredGitServerUrl.trim();
      // Remove any quotes that might have been added accidentally
      const cleanUrl = trimmedUrl.replace(/^["']|["']$/g, "");

      // CRITICAL: For GRASP servers, construct the full clone URL with ownerPubkey and repo name
      // NIP-34 spec: clone tag includes [http|https]://<grasp-path>/<valid-npub>/<string>.git
      // MUST use npub format in GRASP clone URLs, not hex pubkey
      // NIP-34 clone: HTTPS only (browser-based Nostr git clients cannot use git@ SSH)
      const { isGraspServer } = await import("../utils/grasp-servers");
      if (isGraspServer(cleanUrl)) {
        // Extract domain from URL (remove protocol)
        const urlWithoutProtocol = cleanUrl
          .replace(/^https?:\/\//, "")
          .replace(/^wss?:\/\//, "");
        const serverDomain = urlWithoutProtocol.split("/")[0];

        // Only proceed if we have a valid server domain and pubkey
        if (
          serverDomain &&
          typeof serverDomain === "string" &&
          serverDomain.length > 0 &&
          pubkey &&
          /^[0-9a-f]{64}$/i.test(pubkey)
        ) {
          // NIP-34 / ngit GRASP: HTTPS clone paths use /<npub>/<repo>.git
          // On-disk bridge layout is hex; bridge creates npub→hex symlinks so
          // these URLs work for other clients (gitworkshop, etc.).
          const { nip19 } = await import("nostr-tools");
          let ownerPathSegment: string;
          try {
            ownerPathSegment = nip19.npubEncode(pubkey);
          } catch (e) {
            console.warn(
              `⚠️ [Push Repo] Failed to encode pubkey to npub for GRASP clone URL, using hex as fallback:`,
              e
            );
            ownerPathSegment = pubkey;
          }

          const httpsCloneUrl = `https://${serverDomain}/${ownerPathSegment}/${actualRepositoryName}.git`;
          addCloneUrl(httpsCloneUrl);
          console.log(
            `🔗 [Push Repo] Added primary git server HTTPS clone URL (npub path): ${httpsCloneUrl}`
          );

          // SSH clone is shown in gittr UI (Code sidebar) via NEXT_PUBLIC_GIT_SSH_BASE — not in
          // NIP-34 clone tags, because in-browser git clients reject git@ (UnknownTransportError).
          const gitSshBase =
            repo.gitSshBase ||
            (typeof process !== "undefined" &&
              process.env?.NEXT_PUBLIC_GIT_SSH_BASE) ||
            "git.gittr.space";
          const sshHost =
            serverDomain === "git.gittr.space" ||
            serverDomain.includes("gittr.space")
              ? gitSshBase
              : serverDomain;
          // SSH authorized_keys / bare path layout uses hex; git-nostr-ssh also accepts npub.
          const sshCloneUrl = `git@${sshHost}:${pubkey}/${actualRepositoryName}.git`;
          console.log(
            `ℹ️ [Push Repo] SSH clone URL for UI/CLI only (not in NIP-34 clone tag): ${sshCloneUrl}`
          );
        } else {
          console.warn(
            `⚠️ [Push Repo] Could not extract server domain from URL or invalid pubkey:`,
            { cleanUrl, pubkey }
          );
        }
      } else {
        // Non-GRASP configured server: only add if it already looks like a repo URL.
        // Never publish the bare host as a NIP-34 clone value.
        if (/\/.+\.git$/i.test(cleanUrl) || /\/[^/]+\/[^/]+/.test(cleanUrl)) {
          addCloneUrl(cleanUrl);
          console.log(
            `🔗 [Push Repo] Added configured git server URL: ${cleanUrl}`
          );
        } else {
          console.warn(
            `⚠️ [Push Repo] Configured NEXT_PUBLIC_GIT_SERVER_URL is not a full repo clone URL and is not a known GRASP host — not adding as clone: ${cleanUrl}`
          );
        }
      }
    } else if (!configuredGitServerUrl || !configuredGitServerUrl.trim()) {
      // Log warning if no git server URL is configured (repos created locally need this)
      console.error(
        `❌ [Push Repo] NEXT_PUBLIC_GIT_SERVER_URL is not set or empty!`,
        {
          rawValue: configuredGitServerUrl,
          allEnvVars: Object.keys(process.env).filter(
            (k) => k.includes("GIT") || k.includes("NOSTR")
          ),
        }
      );
      onProgress?.(
        "⚠️ Warning: No git server URL configured. Other clients may not be able to fetch files."
      );
    }

    // GRASP relays reject kind 30617 unless their HTTPS git URL is in clone[]
    // (not only relays[]). HTTPS only — no git@ SSH (browser clients break on SSH).
    // Merge: kind-10317 user prefs (first) + env GRASP defaults — host-deduped,
    // skip excluded/dead mirrors (uid.ovh, ngit-relay.nostrver.se, …).
    if (pubkey && /^[0-9a-f]{64}$/i.test(pubkey)) {
      const { nip19 } = await import("nostr-tools");
      let npubForGrasp: string;
      try {
        npubForGrasp = nip19.npubEncode(pubkey);
      } catch {
        npubForGrasp = pubkey;
      }

      const defaultGraspRelays = getGraspServers(defaultRelays);
      let userGraspRelays: string[] = [];
      try {
        const { getUserGraspServers } = await import("../utils/grasp-list");
        // Empty fallback: a timeout must not be treated as the user's list.
        // Defaults are merged below. Passing them here marked relay.gittr.space
        // as a user GRASP host and published it as a clone URL.
        userGraspRelays = await getUserGraspServers(
          subscribe,
          defaultRelays,
          pubkey,
          [],
          { timeoutMs: 2500 }
        );
      } catch (e) {
        console.warn(
          "⚠️ [Push Repo] Could not load user GRASP list (kind 10317):",
          e
        );
      }

      const pushHosts = mergeGraspHostsForPush(
        userGraspRelays,
        defaultGraspRelays
      );
      console.log(`🔗 [Push Repo] GRASP clone hosts (deduped):`, {
        fromUserList: userGraspRelays.map(normalizeGraspHost).filter(Boolean),
        fromEnvDefaults: defaultGraspRelays
          .map(normalizeGraspHost)
          .filter(Boolean),
        mergedForPush: pushHosts,
      });

      for (const host of pushHosts) {
        // Primary git.gittr.space clone may already be added above — skip dup host.
        const alreadyHasHost = cloneUrls.some(
          (u) => normalizeGraspHost(u) === host
        );
        if (alreadyHasHost) {
          console.log(
            `⏭️ [Push Repo] Skipping duplicate GRASP host already in clone[]: ${host}`
          );
          continue;
        }
        const httpsCloneUrl = `https://${host}/${npubForGrasp}/${actualRepositoryName}.git`;
        addCloneUrl(httpsCloneUrl);
        console.log(
          `🔗 [Push Repo] Added GRASP HTTPS clone (required by ${host} relay): ${httpsCloneUrl}`
        );
      }
    }

    // NOTE: nostr:// URLs are NOT added to clone tags per NIP-34 spec
    // NIP-34 clone tags must contain standard git clone URLs (https://, git://, ssh://)
    // Some Nostr git clients generate nostr:// URLs from event metadata (pubkey + repo name + relays)
    // We do NOT include nostr:// URLs in clone tags - they are client-generated, not event-stored

    if (repo.sourceUrl) {
      // CRITICAL: Normalize SSH URLs (git@host:path) to HTTPS format before checking
      let normalizedSourceUrl = repo.sourceUrl;
      const sshMatch = repo.sourceUrl.match(/^git@([^:]+):(.+)$/);
      if (sshMatch) {
        const [, host, path] = sshMatch;
        normalizedSourceUrl = `https://${host}/${path}`;
        console.log(
          `🔄 [Push Repo] Normalized SSH sourceUrl to HTTPS: ${normalizedSourceUrl}`
        );
      }

      // Check if sourceUrl is GitHub/GitLab/Codeberg and add it to clone URLs
      const isGitHub = normalizedSourceUrl.includes("github.com");
      const isGitLab = normalizedSourceUrl.includes("gitlab.com");
      const isCodeberg = normalizedSourceUrl.includes("codeberg.org");
      if (isGitHub || isGitLab || isCodeberg) {
        // Convert sourceUrl to clone URL format (add .git if needed)
        let cloneUrl = normalizedSourceUrl;
        if (!cloneUrl.endsWith(".git")) {
          cloneUrl = `${cloneUrl}.git`;
        }
        // GRASP is canonical after gittr push — listing GitHub in clone while state
        // refs point at bridge commits breaks interop with other Nostr git clients (commit not found on server).
        const { isGraspServer } = await import("../utils/grasp-servers");
        const hasGraspClone = cloneUrls.some(
          (u) =>
            isGraspServer(u) ||
            u.includes("git.gittr.space") ||
            u.includes("gittr.space")
        );
        if (!hasGraspClone) {
          addCloneUrl(cloneUrl);
        } else {
          console.log(
            `ℹ️ [Push Repo] Upstream forge URL kept in source tag only (not clone): ${cloneUrl}`
          );
          onProgress?.(
            "ℹ️ GitHub/GitLab kept as import source only — gittr.space is the clone URL for Nostr clients"
          );
        }
      }
    }

    // Step 5: Merge file overrides (user edits) into files array
    onProgress?.("Merging file overrides...");
    // Indexed file list + overrides use gittr_* keys; URL slug may differ from stored repo label (hyphens vs underscores).
    const storageRepo =
      typeof window !== "undefined"
        ? resolveRepoStorageAlias(entity, repoSlug)
        : repoSlug;
    const savedOverrides =
      typeof window !== "undefined"
        ? {
            ...(await loadRepoOverridesResolved(entity, repoSlug)),
            ...(await loadRepoOverridesResolved(entity, storageRepo)),
          }
        : {};

    // CRITICAL: Filter out deleted files before pushing to Nostr
    // Deleted files are tracked separately in deletedPaths and should NOT be included in the event
    const deletedPaths =
      typeof window !== "undefined"
        ? [
            ...new Set([
              ...loadRepoDeletedPaths(entity, repoSlug),
              ...loadRepoDeletedPaths(entity, storageRepo),
            ]),
          ]
        : [];

    // Start with repo.files plus gittr_files index (addFilesToRepo / upload clears repo.files to save quota)
    const filesFromRepoObject =
      repo.files && Array.isArray(repo.files) ? [...repo.files] : [];
    const filesFromIndexedStorage =
      typeof window !== "undefined"
        ? mergeRepoFileIndexes(
            loadRepoFiles(entity, repoSlug),
            loadRepoFiles(entity, storageRepo)
          )
        : [];
    const pathToFile = new Map<string, any>();
    for (const f of filesFromRepoObject) {
      const p = normalizeFilePath((f as { path?: string }).path || "");
      if (p) pathToFile.set(p, { ...f, path: p });
    }
    for (const f of filesFromIndexedStorage) {
      const p = normalizeFilePath(f.path || "");
      if (!p) continue;
      const prev = pathToFile.get(p);
      pathToFile.set(p, prev ? { ...prev, ...f, path: p } : { ...f, path: p });
    }
    const allFiles = Array.from(pathToFile.values());

    // CRITICAL: Log file loading status for debugging
    console.log(`📋 [Push Repo] File loading status:`, {
      repoFilesLength: repo.files?.length || 0,
      indexedFilesLength: filesFromIndexedStorage.length,
      allFilesLength: allFiles.length,
      hasSourceUrl: !!repo.sourceUrl,
      sourceUrl: repo.sourceUrl,
      repoSlug,
      storageRepo: storageRepo !== repoSlug ? storageRepo : undefined,
      actualRepositoryName,
      entity,
      pubkey: pubkey ? `${pubkey.substring(0, 8)}...` : "none",
      filesWithContent: allFiles.filter(
        (f: any) => f.content && f.content.length > 0
      ).length,
      filesWithoutContent: allFiles.filter(
        (f: any) => !f.content || f.content.length === 0
      ).length,
    });

    const normalizedDeletedPaths = deletedPaths
      .map((p) => normalizeFilePath(p))
      .filter((p) => p.length > 0);

    // Exact path or parent/child — never substring ("" or "a" would match everything)
    const baseFiles = allFiles.filter((file: any) => {
      const filePath = normalizeFilePath(file.path || "");
      if (!filePath) return false;
      if (normalizedDeletedPaths.includes(filePath)) {
        return false;
      }
      const isDeleted = normalizedDeletedPaths.some((deletedPath) => {
        return (
          filePath === deletedPath ||
          filePath.startsWith(`${deletedPath}/`) ||
          deletedPath.startsWith(`${filePath}/`)
        );
      });
      return !isDeleted;
    });

    const forgeSourceClearedForPush =
      Number((repo as { forgeSourceClearedAt?: number }).forgeSourceClearedAt) >
      0;
    const upstreamSourceUrl = forgeSourceClearedForPush
      ? ""
      : normalizeGithubSourceUrl(repo.sourceUrl || "") ||
        resolveRepoUpstreamSource(repo) ||
        repo.sourceUrl ||
        "";
    // Refetch fills overrides as a cache — that must NOT force a rewritten bridge tip.
    // Prefer one server sync-from-source for large/post-refetch forge trees.
    const postSourceRefetchPending =
      typeof window !== "undefined"
        ? (() => {
            try {
              return (
                sessionStorage.getItem(
                  `gittr_post_source_refetch_hint_v1__${entity}__${repoSlug}`
                ) === "1" ||
                (storageRepo !== repoSlug &&
                  sessionStorage.getItem(
                    `gittr_post_source_refetch_hint_v1__${entity}__${storageRepo}`
                  ) === "1")
              );
            } catch {
              return false;
            }
          })()
        : false;

    const pushFileEntries = baseFiles.filter((file: any) => {
      const filePath = normalizeFilePath(file.path || "");
      if (!filePath || filePath.endsWith("/")) return false;
      if (file?.type === "dir" || file?.type === "tree") return false;
      return true;
    });
    const filesWithLocalContentCount = pushFileEntries.filter((file: any) => {
      const filePath = normalizeFilePath(file.path || "");
      if (file.content && String(file.content).length > 0) return true;
      const fromOverride =
        savedOverrides[filePath] ||
        savedOverrides[file.path || ""] ||
        savedOverrides[normalizeFilePath(file.path || "")];
      if (typeof fromOverride !== "string" || fromOverride.length === 0) {
        return false;
      }
      // IDB pointer is not inline body — still needs upstream/bridge fetch.
      return !fromOverride.startsWith(OVERRIDE_IDB_MARKER_PREFIX);
    }).length;

    const deferToBridgeSourceClone = shouldPreferBridgeSyncFromSource({
      sourceUrl: upstreamSourceUrl,
      hasUnpushedEdits: repo.hasUnpushedEdits === true,
      postSourceRefetchPending,
      deletedPathCount: normalizedDeletedPaths.length,
      fileCount: pushFileEntries.length,
      filesWithLocalContent: filesWithLocalContentCount,
    });

    if (deferToBridgeSourceClone) {
      onProgress?.(
        "⚡ Upstream tip — syncing bridge to forge SHAs (no local-edit rewrite)"
      );
      console.log(
        `⚡ [Push Repo] Syncing bridge from upstream tip ${upstreamSourceUrl}`,
        {
          hasUnpushedEdits: repo.hasUnpushedEdits === true,
          postSourceRefetchPending,
          fileCount: pushFileEntries.length,
          filesWithLocalContent: filesWithLocalContentCount,
          cleanTip: shouldAnnounceUpstreamTip({
            sourceUrl: upstreamSourceUrl,
            hasUnpushedEdits: repo.hasUnpushedEdits === true,
          }),
        }
      );
    }

    if (deletedPaths.length > 0) {
      const filteredCount = allFiles.length - baseFiles.length;
      if (filteredCount > 0) {
        onProgress?.(
          `📝 Filtered out ${filteredCount} deleted file(s) from push`
        );
        console.log(`🗑️ [Push Repo] Filtered deleted files:`, {
          deletedPaths,
          normalizedDeletedPaths,
          filteredCount,
          remainingFiles: baseFiles.map((f) => f.path),
        });
      } else {
        console.warn(
          `⚠️ [Push Repo] Deleted paths exist but no files were filtered:`,
          {
            deletedPaths,
            normalizedDeletedPaths,
            allFilePaths: allFiles.map((f) => f.path),
          }
        );
      }
    }

    // Helper function to detect if a file is binary
    const isBinaryFile = (path: string): boolean => {
      const ext = path.split(".").pop()?.toLowerCase() || "";
      const binaryExts = [
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "svg",
        "ico",
        "pdf",
        "woff",
        "woff2",
        "ttf",
        "otf",
        "eot",
        "mp4",
        "mp3",
        "wav",
        "avi",
        "mov",
        "zip",
        "tar",
        "gz",
        "bz2",
        "xz",
        "7z",
        "rar",
        "exe",
        "dll",
        "so",
        "dylib",
        "bin",
      ];
      return binaryExts.includes(ext);
    };

    // Merge overrides into files
    // CRITICAL: NIP-34 architecture - files should be stored on git servers, NOT in Nostr events
    // - Binary files: Exclude content, only include metadata (path, type, size, sha)
    // - Small text files (< 10KB): Include content (for README, config files, etc.)
    // - Large text files: Exclude content, only include metadata
    // Files must be pushed to git-nostr-bridge via git push before publishing Nostr event
    const MAX_TEXT_FILE_SIZE_KB = 10; // Only include content for small text files

    const bridgeFilesMap = new Map<string, BridgeFilePayload>();
    const filesForBridge: any[] = [];
    const filesNeedingContent: any[] = [];
    const excludedFromPush: string[] = [];

    if (!deferToBridgeSourceClone) {
      const setBridgeEntry = (
        path: string,
        content: string | undefined,
        isBinary: boolean
      ) => {
        if (!path) return;
        const existing = bridgeFilesMap.get(path);
        if (!existing) {
          bridgeFilesMap.set(path, { path, content, isBinary });
          return;
        }
        if (content && !existing.content) {
          bridgeFilesMap.set(path, { path, content, isBinary });
        } else if (existing.isBinary !== isBinary) {
          bridgeFilesMap.set(path, { ...existing, isBinary });
        }
      };

      const isDirectoryTreeEntry = (path: string, file: any): boolean =>
        file?.type === "dir" ||
        file?.type === "tree" ||
        !path ||
        path.endsWith("/");

      const filesWithOverrides = baseFiles
        .map((file: any) => {
          const filePath = file.path || "";
          // CRITICAL: Normalize path before processing
          const normalizedPath = normalizeFilePath(filePath);

          // Skip invalid paths (empty after normalization, like "/")
          if (!normalizedPath) {
            return null;
          }

          // Folder rows from git tree index — not pushable files
          if (isDirectoryTreeEntry(normalizedPath, file)) {
            return null;
          }

          const isBinary =
            file.isBinary !== undefined
              ? file.isBinary
              : isBinaryFile(normalizedPath);

          // Get content from overrides (check both original and normalized path)
          let fileContent =
            savedOverrides[filePath] !== undefined
              ? savedOverrides[filePath]
              : savedOverrides[normalizedPath] !== undefined
              ? savedOverrides[normalizedPath]
              : file.content || "";

          // Folder upload may leave nested index paths while an older flat
          // basename override still holds the body — reuse it for the nested path.
          if (
            (!fileContent || fileContent === "") &&
            normalizedPath.includes("/")
          ) {
            const base = normalizedPath.split("/").pop() || "";
            if (base && savedOverrides[base] !== undefined) {
              fileContent = savedOverrides[base];
              console.log(
                `🔁 [Push Repo] Using basename override for nested path ${normalizedPath}`
              );
            }
          }

          // Calculate content size (base64 is ~33% larger than raw)
          const contentSizeBytes = fileContent
            ? (fileContent.length * 3) / 4
            : 0;
          const contentSizeKB = contentSizeBytes / 1024;

          // For binary files: Always exclude content (only metadata)
          // For text files: Include content only if small (< 10KB)
          const shouldIncludeContent =
            !isBinary && contentSizeKB < MAX_TEXT_FILE_SIZE_KB;

          const fileEntry: any = {
            ...file,
            path: normalizedPath, // CRITICAL: Use normalized path in event
            // Only include content for small text files
            content: shouldIncludeContent ? fileContent : undefined,
            isBinary: isBinary,
            // Keep metadata (type, size, sha, url) for all files
          };

          // CRITICAL: For binary files without content, ensure we have at least path and isBinary flag
          // Other clients will fetch these from git servers using clone URLs
          if (isBinary && !fileEntry.content) {
            // Ensure binary files have proper metadata for client discovery
            // Clients will use clone URLs to fetch the actual file content
            fileEntry.type = fileEntry.type || "file";
          }

          // CRITICAL: For bridge push, we need the actual content (including binary files)
          // Binary files are stored as base64 in overrides, so we must include them for bridge push
          // Even though they're excluded from the Nostr event (metadata-only), they need to be in the bridge
          // Check multiple sources in order of reliability:
          // 1. savedOverrides (via fileContent - already checked above)
          // 2. file.content directly
          // 3. file.data (alternative field name)
          // 4. Check overrides again with normalized path (in case path wasn't normalized when stored)
          let bridgeContent = fileContent; // This already checks savedOverrides[filePath] and savedOverrides[normalizedPath]

          if (!bridgeContent || bridgeContent === "") {
            // Try file.content directly
            bridgeContent =
              file.content &&
              typeof file.content === "string" &&
              file.content.length > 0
                ? file.content
                : undefined;
          }

          if (!bridgeContent || bridgeContent === "") {
            // Try file.data (alternative field name)
            bridgeContent =
              file.data && typeof file.data === "string" && file.data.length > 0
                ? file.data
                : undefined;
          }

          // For binary files, we MUST have content for bridge push (base64 encoded)
          // Without it, other clients can't fetch the file from the git server
          if (isBinary) {
            if (bridgeContent && bridgeContent.length > 0) {
              // CRITICAL: Ensure binary content is pure base64 (no data: URL prefix)
              // FileReader.readAsDataURL returns "data:image/png;base64,..." but we need just the base64 part
              const cleanBase64 = bridgeContent.includes(",")
                ? bridgeContent.split(",")[1] || bridgeContent
                : bridgeContent;
              setBridgeEntry(normalizedPath, cleanBase64, isBinary);
              console.log(
                `✅ [Push Repo] Binary file ${normalizedPath} included in bridge push (${cleanBase64.length} chars base64)`
              );
            } else {
              // CRITICAL: Binary files without content can't be pushed to bridge
              // This means other clients won't be able to fetch the file
              console.error(
                `❌ [Push Repo] Binary file ${normalizedPath} has NO content for bridge push - other clients will NOT be able to fetch this file!`
              );
              console.error(
                `   Checked sources: savedOverrides[${filePath}], savedOverrides[${normalizedPath}], file.content, file.data`
              );
              // Still add to map but mark as missing content (will be in missingFiles array)
              setBridgeEntry(normalizedPath, undefined, isBinary);
            }
          } else {
            // CRITICAL: For text files, if we don't have content yet, still add to map
            // It will be fetched later from bridge or GitHub
            // But log a warning if content is missing
            if (!bridgeContent || bridgeContent === "") {
              console.warn(
                `⚠️ [Push Repo] Text file ${normalizedPath} has NO content in localStorage - will try to fetch from bridge/GitHub`
              );
            }
            setBridgeEntry(normalizedPath, bridgeContent, isBinary);
          }

          return fileEntry;
        })
        .filter((f: any) => f !== null); // Filter out null entries (invalid paths)

      // Add any new files from overrides that aren't in the base files
      // CRITICAL: Also filter out deleted files from overrides
      for (const [overridePath, overrideContent] of Object.entries(
        savedOverrides
      )) {
        // Normalize override path for comparison
        const normalizedOverridePath = normalizeFilePath(overridePath);

        // Skip invalid paths (empty after normalization, like "/")
        if (!normalizedOverridePath) {
          continue;
        }

        // Skip if file is marked as deleted (exact or parent/child path only)
        const isDeleted = normalizedDeletedPaths.some((deletedPath) => {
          return (
            normalizedOverridePath === deletedPath ||
            normalizedOverridePath.startsWith(`${deletedPath}/`) ||
            deletedPath.startsWith(`${normalizedOverridePath}/`)
          );
        });
        if (isDeleted) {
          console.log(
            `🗑️ [Push Repo] Skipping deleted file from overrides: ${overridePath} (normalized: ${normalizedOverridePath})`
          );
          continue;
        }

        // Skip if already in filesWithOverrides
        if (
          !filesWithOverrides.find(
            (f: any) =>
              normalizeFilePath(f.path || "") === normalizedOverridePath
          )
        ) {
          const isBinary = isBinaryFile(normalizedOverridePath);
          const contentSizeBytes = overrideContent
            ? (overrideContent.length * 3) / 4
            : 0;
          const contentSizeKB = contentSizeBytes / 1024;
          const shouldIncludeContent =
            !isBinary && contentSizeKB < MAX_TEXT_FILE_SIZE_KB;

          const newFileEntry: any = {
            type: "file",
            path: normalizedOverridePath, // CRITICAL: Use normalized path in event
            // Only include content for small text files
            content: shouldIncludeContent ? overrideContent : undefined,
            isBinary: isBinary,
          };

          // CRITICAL: For binary files without content, ensure proper metadata
          // Other clients will fetch these from git servers using clone URLs
          if (isBinary && !newFileEntry.content) {
            // Binary file metadata is sufficient - clients will fetch from git server
          }

          setBridgeEntry(normalizedOverridePath, overrideContent, isBinary);
          filesWithOverrides.push(newFileEntry);
        }
      }

      // CRITICAL: Per NIP-34, files should NOT be included in Nostr events
      // Files are stored on git servers (via git-nostr-bridge), not in Nostr events
      // The files array is only used for bridge push, not for the Nostr event content
      const totalFiles = filesWithOverrides.length;

      if (totalFiles > 0) {
        onProgress?.(
          `📦 Preparing ${totalFiles} file(s) for bridge push (files are NOT included in Nostr event per NIP-34)`
        );
      }

      // CRITICAL: Files should already be in localStorage from import/create workflow
      // However, for imported repos, files might be on the bridge already but not in localStorage
      // We'll try to fetch missing content from the bridge API as a fallback
      // Filter out files without content - these can't be pushed to bridge
      // Directories (no extension, no content) are automatically excluded
      for (const file of Array.from(bridgeFilesMap.values())) {
        // Skip directories (they don't have content and shouldn't be in the push)
        if (!file.path || file.path.endsWith("/")) {
          continue;
        }

        // Check if it's a directory by checking if it has no extension and no content
        const hasExtension =
          file.path.includes(".") &&
          file.path.split(".").pop()?.length &&
          file.path.split(".").pop()!.length < 10;
        if (!hasExtension && (!file.content || file.content.length === 0)) {
          // Likely a directory - skip
          continue;
        }

        // Files with content are ready to push
        if (file.content && file.content.length > 0) {
          filesForBridge.push(file);
        } else {
          // File needs content - try to fetch from bridge API
          filesNeedingContent.push(file);
        }
      }

      // Try to fetch missing content (for imported repos / tree-only localStorage index).
      // CRITICAL: Add timeout to prevent hanging on large repos.
      // Upstream mirrors with no local edits skip this entirely — bridge clones from source.
      if (filesNeedingContent.length > 0 && !deferToBridgeSourceClone) {
        const fetchSourceLabel = upstreamSourceUrl
          ? `upstream (${upstreamSourceUrl})`
          : "bridge API";
        onProgress?.(
          `🔍 Fetching ${filesNeedingContent.length} file(s) from ${fetchSourceLabel} (missing from localStorage)...`
        );
        const totalFetchTimeoutMs = Math.min(
          600000,
          45000 + filesNeedingContent.length * 2000
        );
        onProgress?.(
          `⏱️ Large repos may take a few minutes (timeout after ${Math.round(
            totalFetchTimeoutMs / 60000
          )} min)`
        );

        // Helper function to add timeout to fetch
        const fetchWithTimeout = async (
          url: string,
          timeoutMs = 30000
        ): Promise<Response> => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          try {
            const response = await fetchBridgeRead(url, {
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            return response;
          } catch (error: any) {
            clearTimeout(timeoutId);
            if (error.name === "AbortError") {
              throw new Error(`Request timeout after ${timeoutMs}ms`);
            }
            throw error;
          }
        };

        // Prefer upstream source when known — bridge 404 is useless before first clone.
        const BATCH_SIZE = upstreamSourceUrl ? 15 : 8;
        const FILE_FETCH_TIMEOUT = 30000; // 30 seconds per file
        const TOTAL_FETCH_TIMEOUT = totalFetchTimeoutMs;
        const fetchStartTime = Date.now();

        for (let i = 0; i < filesNeedingContent.length; i += BATCH_SIZE) {
          // Check if we've exceeded total timeout
          if (Date.now() - fetchStartTime > TOTAL_FETCH_TIMEOUT) {
            console.warn(
              `⚠️ [Push Repo] File fetch timeout after ${TOTAL_FETCH_TIMEOUT}ms - skipping remaining files`
            );
            onProgress?.(
              `⚠️ File fetch timeout - skipping remaining files. Files should be in localStorage from import.`
            );
            break;
          }

          const batch = filesNeedingContent.slice(i, i + BATCH_SIZE);
          await Promise.all(
            batch.map(async (file) => {
              const branch = repo.defaultBranch || "main";

              // Fast path: server-side upstream fetch (one hop, no bridge 404).
              if (upstreamSourceUrl) {
                try {
                  const sourceApiUrl = `/api/git/file-content?sourceUrl=${encodeURIComponent(
                    upstreamSourceUrl
                  )}&path=${encodeURIComponent(
                    file.path
                  )}&branch=${encodeURIComponent(branch)}`;
                  const sourceApiResponse = await fetchWithTimeout(
                    sourceApiUrl,
                    FILE_FETCH_TIMEOUT
                  );
                  if (sourceApiResponse.ok) {
                    const sourceApiData = await sourceApiResponse.json();
                    if (
                      sourceApiData.content &&
                      sourceApiData.content.length > 0
                    ) {
                      file.content = sourceApiData.content;
                      filesForBridge.push(file);
                      return;
                    }
                  }
                } catch (err: any) {
                  if (!err?.message?.includes("timeout")) {
                    console.warn(
                      `⚠️ [Push Repo] Upstream fetch failed for ${file.path}:`,
                      err?.message || err
                    );
                  }
                }
              } else {
                try {
                  const response = await fetchWithTimeout(
                    `/api/nostr/repo/file-content?ownerPubkey=${encodeURIComponent(
                      pubkey
                    )}&repo=${encodeURIComponent(
                      actualRepositoryName
                    )}&path=${encodeURIComponent(
                      file.path
                    )}&branch=${encodeURIComponent(branch)}`,
                    FILE_FETCH_TIMEOUT
                  );

                  if (response.ok) {
                    const data = await response.json();
                    if (data.content && data.content.length > 0) {
                      file.content = data.content;
                      filesForBridge.push(file);
                      console.log(
                        `✅ [Push Repo] Fetched content for ${file.path} from bridge API`
                      );
                      return;
                    }
                  } else if (response.status === 404) {
                    console.warn(
                      `⚠️ [Push Repo] File ${file.path} not found on bridge (404)`
                    );
                  }
                } catch (err: any) {
                  if (err.message && err.message.includes("timeout")) {
                    console.warn(
                      `⏱️ [Push Repo] Timeout fetching ${file.path} from bridge API (${FILE_FETCH_TIMEOUT}ms)`
                    );
                  } else {
                    console.warn(
                      `⚠️ [Push Repo] Failed to fetch ${file.path} from bridge API:`,
                      err
                    );
                  }
                }
              }

              // Legacy fallback: per-file GitHub/GitLab/Codeberg fetch
              if (repo.sourceUrl && !upstreamSourceUrl) {
                try {
                  console.log(
                    `🔍 [Push Repo] Trying to fetch ${file.path} from source (${repo.sourceUrl})...`
                  );
                  const sourceMatch = repo.sourceUrl.match(
                    /(?:github|gitlab|codeberg)\.(?:com|org)\/([^\/]+)\/([^\/]+)/i
                  );
                  if (sourceMatch && sourceMatch[1] && sourceMatch[2]) {
                    const [, owner, repoNameRaw] = sourceMatch;
                    // CRITICAL: Strip .git suffix from repoName for raw URLs (raw.githubusercontent.com doesn't use .git)
                    const repoName = repoNameRaw.replace(/\.git$/, "");
                    const platform = repo.sourceUrl.includes("github")
                      ? "github"
                      : repo.sourceUrl.includes("gitlab")
                      ? "gitlab"
                      : "codeberg";
                    const branch = repo.defaultBranch || "main";

                    // Fetch file content from source
                    // CRITICAL: For GitHub, use Contents API which returns base64 for binary, text for text
                    // For text files, we can use raw.githubusercontent.com for faster fetching
                    let sourceFileUrl: string;
                    let useRaw = false;

                    if (platform === "github") {
                      // Try raw URL first for text files (faster, no API rate limit)
                      if (!file.isBinary) {
                        sourceFileUrl = `https://raw.githubusercontent.com/${owner}/${repoName}/${encodeURIComponent(
                          branch
                        )}/${encodeURIComponent(file.path)}`;
                        useRaw = true;
                      } else {
                        // For binary, use Contents API to get base64
                        // Note: GitHub API uses repoName with or without .git, but we'll use the normalized one
                        sourceFileUrl = `/api/github/proxy?endpoint=${encodeURIComponent(
                          `/repos/${owner}/${repoName}/contents/${encodeURIComponent(
                            file.path
                          )}?ref=${encodeURIComponent(branch)}`
                        )}`;
                      }
                    } else if (platform === "gitlab") {
                      sourceFileUrl = `/api/gitlab/proxy?endpoint=${encodeURIComponent(
                        `/projects/${encodeURIComponent(
                          `${owner}/${repoName}`
                        )}/repository/files/${encodeURIComponent(
                          file.path
                        )}/raw?ref=${encodeURIComponent(branch)}`
                      )}`;
                      useRaw = true;
                    } else {
                      sourceFileUrl = `/api/codeberg/proxy?endpoint=${encodeURIComponent(
                        `/repos/${owner}/${repoName}/contents/${encodeURIComponent(
                          file.path
                        )}?ref=${encodeURIComponent(branch)}`
                      )}`;
                    }

                    const sourceResponse = await fetchWithTimeout(
                      sourceFileUrl,
                      FILE_FETCH_TIMEOUT
                    );
                    if (sourceResponse.ok) {
                      if (useRaw || (!file.isBinary && platform === "github")) {
                        // Raw content (text files from GitHub raw, or GitLab raw)
                        if (file.isBinary) {
                          // Binary from raw URL - convert to base64
                          const arrayBuffer =
                            await sourceResponse.arrayBuffer();
                          // Browser-compatible base64 encoding
                          const bytes = new Uint8Array(arrayBuffer);
                          let binary = "";
                          for (let i = 0; i < bytes.length; i++) {
                            const byte = bytes[i];
                            if (byte !== undefined) {
                              binary += String.fromCharCode(byte);
                            }
                          }
                          file.content = btoa(binary);
                        } else {
                          // Text file
                          file.content = await sourceResponse.text();
                        }
                        filesForBridge.push(file);
                        console.log(
                          `✅ [Push Repo] Fetched ${
                            file.isBinary ? "binary" : "text"
                          } content for ${file.path} from ${platform} (raw)`
                        );
                        return;
                      } else {
                        // Contents API response (GitHub for binary, Codeberg)
                        const sourceData = await sourceResponse.json();
                        if (sourceData.content) {
                          if (sourceData.encoding === "base64") {
                            // Already base64 encoded
                            file.content = sourceData.content;
                          } else {
                            // Not base64 - for binary files, this shouldn't happen (GitHub API always returns base64 for binary)
                            // For text files, use content as-is
                            if (file.isBinary) {
                              console.warn(
                                `⚠️ [Push Repo] Binary file ${file.path} from ${platform} API has encoding "${sourceData.encoding}" (expected "base64") - may be corrupted`
                              );
                              // Try to use as-is (might be base64 without encoding field)
                              file.content = sourceData.content;
                            } else {
                              file.content = sourceData.content;
                            }
                          }
                          filesForBridge.push(file);
                          console.log(
                            `✅ [Push Repo] Fetched ${
                              file.isBinary ? "binary" : "text"
                            } content for ${
                              file.path
                            } from ${platform} (API) - ${
                              file.content.length
                            } chars`
                          );
                          return;
                        }
                      }
                    } else {
                      console.warn(
                        `⚠️ [Push Repo] Source fetch failed for ${file.path}: ${sourceResponse.status} ${sourceResponse.statusText}`
                      );
                    }
                  }
                } catch (sourceError: any) {
                  console.warn(
                    `⚠️ [Push Repo] Failed to fetch ${file.path} from source:`,
                    sourceError?.message || sourceError
                  );
                }
              }

              // If we still couldn't fetch, exclude the file
              if (file?.path) {
                excludedFromPush.push(String(file.path));
              }
              console.warn(
                `⚠️ [Push Repo] Excluding file from bridge push (no content available): ${file.path}`
              );
              console.warn(
                `   💡 This file should have been loaded during import/create. If it's missing, re-import the repository.`
              );
            })
          );
        }

        // CRITICAL: After fetching, log results
        console.log(
          `📊 [Push Repo] After fetching: ${
            filesForBridge.length
          } files with content, ${
            filesNeedingContent.length - filesForBridge.length
          } still missing content`
        );
      }

      // CRITICAL: Log detailed info about files
      console.log(`📊 [Push Repo] File analysis:`, {
        totalFilesInRepo: baseFiles.length,
        bridgeFilesMapSize: bridgeFilesMap.size,
        filesWithContent: filesForBridge.length,
        filesNeedingContent: filesNeedingContent.length,
        repoSourceUrl: repo.sourceUrl,
        hasFilesInLocalStorage: baseFiles.length > 0,
        actualRepositoryName,
        pubkey: pubkey ? `${pubkey.substring(0, 8)}...` : "none",
        entity,
        filePathsSample: Array.from(bridgeFilesMap.keys()).slice(0, 10),
      });

      // CRITICAL: If we have no files at all (bridgeFilesMap is empty), try to fetch file list from GitHub first
      // ALSO: If bridgeFilesMap has files but none have content, we need to fetch file list and content
      // This handles the case where localStorage has file metadata but no content
      if (
        !deferToBridgeSourceClone &&
        bridgeFilesMap.size === 0 &&
        repo.sourceUrl &&
        baseFiles.length === 0
      ) {
        console.error(
          `❌ [Push Repo] CRITICAL: No files found in localStorage! Attempting to fetch file list from GitHub...`,
          {
            repoSourceUrl: repo.sourceUrl,
            baseFilesLength: baseFiles.length,
            repoFilesLength: repo.files?.length || 0,
          }
        );

        onProgress?.(
          "🚨 Emergency: No files in localStorage - fetching file list from GitHub..."
        );
        const githubMatch = repo.sourceUrl.match(
          /github\.com\/([^\/]+)\/([^\/]+)/
        );
        if (githubMatch && githubMatch[1] && githubMatch[2]) {
          const [, owner, repoNameRaw] = githubMatch;
          // CRITICAL: Strip .git suffix from repoName for raw URLs (raw.githubusercontent.com doesn't use .git)
          const repoName = repoNameRaw.replace(/\.git$/, "");
          const branch = repo.defaultBranch || "main";

          try {
            // Fetch file tree from GitHub API
            // Note: GitHub API accepts repoName with or without .git, but we'll use the normalized one
            const treeUrl = `/api/github/proxy?endpoint=${encodeURIComponent(
              `/repos/${owner}/${repoName}/git/trees/${encodeURIComponent(
                branch
              )}?recursive=1`
            )}`;
            const treeResponse = await fetch(treeUrl);

            if (treeResponse.ok) {
              const treeData = await treeResponse.json();
              if (treeData.tree && Array.isArray(treeData.tree)) {
                // Filter to only files (not directories)
                const fileEntries = treeData.tree.filter(
                  (entry: any) => entry.type === "blob" && entry.path
                );
                console.log(
                  `✅ [Push Repo] Emergency: Fetched ${fileEntries.length} file paths from GitHub`
                );

                // Add ALL files to bridgeFilesMap (without content yet) - NO LIMIT
                fileEntries.forEach((entry: any) => {
                  const normalizedPath = normalizeFilePath(entry.path);
                  if (normalizedPath) {
                    const isBinary = isBinaryFile(normalizedPath);
                    setBridgeEntry(normalizedPath, undefined, isBinary);
                  }
                });

                // Now fetch content for ALL files - NO LIMIT
                const filesToFetch = Array.from(bridgeFilesMap.keys());
                console.log(
                  `🚨 [Push Repo] Emergency: Now fetching content for ALL ${filesToFetch.length} files...`
                );

                const BATCH_SIZE = 5;
                for (let i = 0; i < filesToFetch.length; i += BATCH_SIZE) {
                  const batch = filesToFetch.slice(i, i + BATCH_SIZE);
                  await Promise.all(
                    batch.map(async (filePath) => {
                      try {
                        const file = bridgeFilesMap.get(filePath);
                        if (!file) return;

                        const rawUrl = `https://raw.githubusercontent.com/${owner}/${repoName}/${encodeURIComponent(
                          branch
                        )}/${encodeURIComponent(filePath)}`;
                        const controller = new AbortController();
                        const timeoutId = setTimeout(
                          () => controller.abort(),
                          10000
                        );

                        try {
                          const response = await fetch(rawUrl, {
                            headers: { "User-Agent": "gittr-space" },
                            signal: controller.signal,
                          });
                          clearTimeout(timeoutId);

                          if (response.ok) {
                            // CRITICAL: Handle binary files correctly - convert to base64
                            if (file.isBinary) {
                              const arrayBuffer = await response.arrayBuffer();
                              // Browser-compatible base64 encoding
                              const bytes = new Uint8Array(arrayBuffer);
                              let binary = "";
                              for (let i = 0; i < bytes.length; i++) {
                                const byte = bytes[i];
                                if (byte !== undefined) {
                                  binary += String.fromCharCode(byte);
                                }
                              }
                              const base64 = btoa(binary);
                              if (base64 && base64.length > 0) {
                                file.content = base64;
                                filesForBridge.push(file);
                                console.log(
                                  `✅ [Push Repo] Emergency fetch: Got binary ${filePath} (${base64.length} chars base64)`
                                );
                              }
                            } else {
                              const content = await response.text();
                              if (content && content.length > 0) {
                                file.content = content;
                                filesForBridge.push(file);
                                console.log(
                                  `✅ [Push Repo] Emergency fetch: Got text ${filePath} (${content.length} chars)`
                                );
                              }
                            }
                          }
                        } catch (fetchError: any) {
                          clearTimeout(timeoutId);
                          if (fetchError.name !== "AbortError") {
                            console.warn(
                              `⚠️ [Push Repo] Emergency fetch failed for ${filePath}:`,
                              fetchError?.message
                            );
                          }
                        }
                      } catch (e: any) {
                        console.warn(
                          `⚠️ [Push Repo] Emergency fetch error for ${filePath}:`,
                          e?.message
                        );
                      }
                    })
                  );
                }

                console.log(
                  `📊 [Push Repo] After emergency file list + content fetch: ${filesForBridge.length} files with content`
                );
              }
            }
          } catch (treeError: any) {
            console.error(
              `❌ [Push Repo] Failed to fetch file tree from GitHub:`,
              treeError
            );
          }
        }
      }

      // CRITICAL: If we still have no files with content, but we have files in the repo,
      // we MUST fetch from GitHub NOW (not wait for refetch)
      // This handles the case where localStorage has file metadata but no content
      if (
        !deferToBridgeSourceClone &&
        filesForBridge.length === 0 &&
        (bridgeFilesMap.size > 0 || baseFiles.length > 0) &&
        repo.sourceUrl
      ) {
        console.error(
          `❌ [Push Repo] CRITICAL: No files with content after fetching! Attempting emergency GitHub fetch...`,
          {
            bridgeFilesMapSize: bridgeFilesMap.size,
            baseFilesLength: baseFiles.length,
            filesNeedingContent: filesNeedingContent.length,
            repoSourceUrl: repo.sourceUrl,
            allFilePaths: Array.from(bridgeFilesMap.keys()).slice(0, 10),
            baseFilePaths: baseFiles.slice(0, 10).map((f: any) => f.path),
          }
        );

        // EMERGENCY: Fetch ALL files from GitHub right now - NO LIMIT
        onProgress?.(
          "🚨 Emergency: Fetching ALL files from GitHub (this may take a moment)..."
        );
        const githubMatch = repo.sourceUrl.match(
          /github\.com\/([^\/]+)\/([^\/]+)/
        );
        if (githubMatch && githubMatch[1] && githubMatch[2]) {
          const [, owner, repoNameRaw] = githubMatch;
          // CRITICAL: Strip .git suffix from repoName for raw URLs (raw.githubusercontent.com doesn't use .git)
          const repoName = repoNameRaw.replace(/\.git$/, "");
          const branch = repo.defaultBranch || "main";

          // CRITICAL: If bridgeFilesMap is empty but baseFiles exist, populate it first
          if (bridgeFilesMap.size === 0 && baseFiles.length > 0) {
            console.log(
              `🚨 [Push Repo] Emergency: bridgeFilesMap is empty but baseFiles exist (${baseFiles.length}) - populating from baseFiles...`
            );
            baseFiles.forEach((file: any) => {
              const normalizedPath = normalizeFilePath(file.path || "");
              if (normalizedPath) {
                const isBinary = isBinaryFile(normalizedPath);
                setBridgeEntry(normalizedPath, undefined, isBinary);
              }
            });
            console.log(
              `✅ [Push Repo] Emergency: Populated bridgeFilesMap with ${bridgeFilesMap.size} files from baseFiles`
            );
          }

          const allFilesToFetch = Array.from(bridgeFilesMap.keys()); // NO LIMIT - fetch ALL files

          console.log(
            `🚨 [Push Repo] Emergency fetch: Fetching ALL ${allFilesToFetch.length} files from GitHub...`
          );

          const BATCH_SIZE = 5;
          for (let i = 0; i < allFilesToFetch.length; i += BATCH_SIZE) {
            const batch = allFilesToFetch.slice(i, i + BATCH_SIZE);
            await Promise.all(
              batch.map(async (filePath) => {
                try {
                  const file = bridgeFilesMap.get(filePath);
                  if (!file || (file.content && file.content.length > 0))
                    return; // Skip if already has content

                  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repoName}/${encodeURIComponent(
                    branch
                  )}/${encodeURIComponent(filePath)}`;
                  const controller = new AbortController();
                  const timeoutId = setTimeout(() => controller.abort(), 10000);

                  try {
                    const response = await fetch(rawUrl, {
                      headers: { "User-Agent": "gittr-space" },
                      signal: controller.signal,
                    });
                    clearTimeout(timeoutId);

                    if (response.ok) {
                      // CRITICAL: Handle binary files correctly - convert to base64
                      if (file.isBinary) {
                        const arrayBuffer = await response.arrayBuffer();
                        // Browser-compatible base64 encoding
                        const bytes = new Uint8Array(arrayBuffer);
                        let binary = "";
                        for (let i = 0; i < bytes.length; i++) {
                          const byte = bytes[i];
                          if (byte !== undefined) {
                            binary += String.fromCharCode(byte);
                          }
                        }
                        const base64 = btoa(binary);
                        if (base64 && base64.length > 0) {
                          file.content = base64;
                          filesForBridge.push(file);
                          console.log(
                            `✅ [Push Repo] Emergency fetch: Got binary ${filePath} (${base64.length} chars base64)`
                          );
                        }
                      } else {
                        const content = await response.text();
                        if (content && content.length > 0) {
                          file.content = content;
                          filesForBridge.push(file);
                          console.log(
                            `✅ [Push Repo] Emergency fetch: Got text ${filePath} (${content.length} chars)`
                          );
                        }
                      }
                    }
                  } catch (fetchError: any) {
                    clearTimeout(timeoutId);
                    if (fetchError.name !== "AbortError") {
                      console.warn(
                        `⚠️ [Push Repo] Emergency fetch failed for ${filePath}:`,
                        fetchError?.message
                      );
                    }
                  }
                } catch (e: any) {
                  console.warn(
                    `⚠️ [Push Repo] Emergency fetch error for ${filePath}:`,
                    e?.message
                  );
                }
              })
            );
          }

          console.log(
            `📊 [Push Repo] After emergency fetch: ${filesForBridge.length} files with content`
          );
        }
      }
    } else {
      onProgress?.(
        `📦 ${baseFiles.length} file(s) on upstream — bridge clones from ${upstreamSourceUrl} (no per-file upload)`
      );
      console.log(`📊 [Push Repo] Deferred upstream clone:`, {
        totalFilesInRepo: baseFiles.length,
        repoSourceUrl: upstreamSourceUrl,
        actualRepositoryName,
        pubkey: pubkey ? `${pubkey.substring(0, 8)}...` : "none",
        entity,
      });
    }

    if (deferToBridgeSourceClone) {
      onProgress?.(
        `✅ Skipping per-file upload — bridge will clone all files from upstream`
      );
    } else if (filesForBridge.length === 0 && bridgeFilesMap.size > 0) {
      console.error(
        `❌ [Push Repo] CRITICAL: No files with content to push to bridge!`,
        {
          bridgeFilesMapSize: bridgeFilesMap.size,
          filesNeedingContent: filesNeedingContent.length,
          repoSourceUrl: repo.sourceUrl,
          allFilePaths: Array.from(bridgeFilesMap.keys()),
        }
      );
      onProgress?.(
        "⚠️ File names are loaded, but the file contents are not. Push will stop before publishing."
      );
    } else if (filesForBridge.length > 0) {
      onProgress?.(
        `✅ ${filesForBridge.length} file(s) ready for bridge push (from localStorage)`
      );
    } else if (bridgeFilesMap.size === 0 && baseFiles.length === 0) {
      console.error(`❌ [Push Repo] CRITICAL: No files found in repo at all!`, {
        baseFilesLength: baseFiles.length,
        repoFilesLength: repo.files?.length || 0,
        repoSourceUrl: repo.sourceUrl,
      });
      onProgress?.("❌ No files found in repository - cannot push empty repo");
    }

    if (
      blockPushWhenFileBytesMissing({
        deferToBridgeSourceClone,
        filesWithContent: filesForBridge.length,
        namedFileCount: Math.max(bridgeFilesMap.size, baseFiles.length),
      })
    ) {
      console.error(
        `❌ [Push Repo] Refusing to publish: file names without contents`,
        {
          bridgeFilesMapSize: bridgeFilesMap.size,
          baseFilesLength: baseFiles.length,
        }
      );
      onProgress?.(`❌ ${FILE_BYTES_MISSING_MESSAGE}`);
      setRepoStatus(repoSlug, entity, "local");
      return {
        success: false,
        confirmed: false,
        error: FILE_BYTES_MISSING_MESSAGE,
        filesForBridge,
        excludedFromPush,
      };
    }

    // Copy the forge tip BEFORE the announcement is built or signed.
    // A first import has no git repo yet. Looking up commits first 404s, Amber
    // then signs a kind 30617 with no earliest-commit tag, and other git apps
    // ignore it until a second push. The copy is authorized by a kind 24242
    // challenge (not the announcement, which does not exist yet) so Amber is
    // asked before anything is published.
    let refs: Array<{ ref: string; commit: string }> = [];

    if (deferToBridgeSourceClone) {
      const forgeSigner = getBridgeSigner();
      if (!forgeSigner) {
        onProgress?.(
          "⚠️ Cannot copy this repo onto the git server without a signer"
        );
      } else {
        onProgress?.(
          "⏳ Approve the git copy in Amber, then this page will announce the repo…"
        );
        try {
          // The server allows 5 copies per minute per person. Wait and retry
          // before any announcement, or a batch leaves empty repo cards.
          let syncResult = await syncBridgeFromSource({
            ownerPubkey: pubkey,
            repo: actualRepositoryName,
            sourceUrl: upstreamSourceUrl,
            branch: repo.defaultBranch || "main",
            pubkey,
            signer: forgeSigner,
          });
          for (
            let waited = 0;
            syncResult.status === 429 && waited < 8;
            waited++
          ) {
            const seconds = Math.min(
              90,
              Math.max(5, syncResult.retryAfterSeconds || 60)
            );
            onProgress?.(
              `⏳ Copy limit reached — waiting ${seconds}s, then copying this repo…`
            );
            await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
            syncResult = await syncBridgeFromSource({
              ownerPubkey: pubkey,
              repo: actualRepositoryName,
              sourceUrl: upstreamSourceUrl,
              branch: repo.defaultBranch || "main",
              pubkey,
              signer: forgeSigner,
            });
          }
          if (
            syncResult.success &&
            Array.isArray(syncResult.refs) &&
            syncResult.refs.length > 0
          ) {
            refs = syncResult.refs;
            const tip =
              syncResult.headCommit || refs.find((r) => r.commit)?.commit;
            onProgress?.(
              `✅ Bridge matches forge tip${
                tip ? ` (${String(tip).slice(0, 12)}…)` : ""
              }`
            );
            console.log(`✅ [Push Repo] sync-from-source ok tip=${tip}`, {
              refs: refs.length,
              syncedFrom: syncResult.syncedFrom,
            });
          } else {
            onProgress?.(
              `⚠️ Forge sync incomplete (${
                syncResult.error || "no refs"
              }) — polling bridge…`
            );
            console.warn(
              `⚠️ [Push Repo] sync-from-source soft-fail`,
              syncResult
            );
          }
        } catch (syncErr: any) {
          console.warn(`⚠️ [Push Repo] sync-from-source error`, syncErr);
          onProgress?.("⚠️ Forge sync error — polling existing bridge refs…");
        }
        if (refs.length === 0) {
          const clonedRefs = await pollBridgeRepoRefs(
            pubkey,
            actualRepositoryName,
            repo.defaultBranch || "main",
            90000
          );
          if (clonedRefs.length > 0) {
            refs = clonedRefs;
            const refsWithCommits = refs.filter(
              (r) => r.commit && r.commit.length > 0
            ).length;
            onProgress?.(
              `✅ Bridge refs ready (${refsWithCommits} with commits)`
            );
          } else {
            onProgress?.(
              "⚠️ The git server still has no commits for this repo"
            );
          }
        }

        if (normalizedDeletedPaths.length > 0 && refs.length > 0) {
          onProgress?.(
            `🗑️ Applying ${normalizedDeletedPaths.length} deleted path(s) on bridge…`
          );
          try {
            const { pushFilesToBridge } = await import("./push-to-bridge");
            const deleteResult = await pushFilesToBridge({
              ownerPubkey: pubkey,
              repoSlug: actualRepositoryName,
              entity,
              branch: repo.defaultBranch || "main",
              files: [],
              commitDate: Math.floor(Date.now() / 1000),
              pubkey,
              signer: forgeSigner,
              deletedPaths: normalizedDeletedPaths,
            });
            if (
              deleteResult?.refs &&
              Array.isArray(deleteResult.refs) &&
              deleteResult.refs.length > 0
            ) {
              refs = deleteResult.refs;
              onProgress?.(
                `✅ Bridge tip updated after ${normalizedDeletedPaths.length} deletion(s)`
              );
            }
          } catch (deleteErr: any) {
            console.warn(
              `⚠️ [Push Repo] Post-sync deletion commit failed`,
              deleteErr
            );
            onProgress?.(
              "⚠️ Could not apply deletions on bridge — files may still appear upstream"
            );
          }
        }
      }
    }

    // Step 6: Create repository event with ALL current state
    onProgress?.("Creating repository event...");

    let repoEvent: any;

    if ((hasNip07 && window.nostr) || canSignWithResolved) {
      // NIP-07 extension or NIP-46 remote (Amber) via resolved signer / adapter
      const { getEventHash, nip19 } = await import("nostr-tools");
      const signWithResolved = getBridgeSigner();
      if (!signWithResolved) {
        throw new Error(NO_SIGNING_METHOD_MESSAGE);
      }
      const signerPubkey = await getSignerPublicKey();

      // NIP-34: Build tags array with required metadata
      const announcementLabel = gitRepositorySignerLabel(actualRepositoryName);
      const nip34Tags: string[][] = [
        ["d", actualRepositoryName], // NIP-34: Use repo name only (not entity/repo)
        ["alt", announcementLabel],
      ];

      // NIP-34: Add name tag
      // CRITICAL: Always include "name" tag for discoverability by other clients
      const repoName = repo.name || actualRepositoryName;
      if (repoName) {
        nip34Tags.push(["name", repoName]);
      }

      // NIP-34: Add description tag
      // CRITICAL: Always include "description" tag (other clients expect it)
      const description =
        (repo.description || "").trim() ||
        (repoName ? "" : `Repository: ${actualRepositoryName}`);
      if (description) {
        nip34Tags.push(["description", description]);
      }

      // NIP-34: Add clone tags
      // CRITICAL: Per NIP-34 spec, clone tags use standard git URLs (https:// preferred for GRASP)
      // DO NOT include nostr:// URLs - clients generate those from event metadata
      // DO NOT include git@ SSH here — in-browser clients cannot use it (see GRASP block above)
      const httpCloneUrls = cloneUrls.filter(
        (url) =>
          url &&
          typeof url === "string" &&
          (url.startsWith("http://") || url.startsWith("https://")) &&
          !url.startsWith("nostr://")
      );
      const otherCloneUrls = cloneUrls.filter(
        (url) =>
          url &&
          typeof url === "string" &&
          !url.startsWith("http://") &&
          !url.startsWith("https://") &&
          !url.startsWith("nostr://")
      );
      const prioritizedCloneUrls = [...httpCloneUrls, ...otherCloneUrls];

      console.log(
        `🔍 [Push Repo] Adding clone tag (NIP-34 multi-value). cloneUrls:`,
        prioritizedCloneUrls
      );
      if (prioritizedCloneUrls.length > 0) {
        nip34Tags.push(["clone", ...prioritizedCloneUrls]);
      }

      // Log all tags for debugging
      const cloneRow = nip34Tags.find((t) => t[0] === "clone");
      const cloneVals = cloneRow ? cloneRow.slice(1) : [];
      console.log(
        `📋 [Push Repo] Clone values in nip34Tags: ${cloneVals.length}`,
        cloneVals
      );

      // Validate: Ensure at least one clone URL exists
      if (
        cloneUrls.length === 0 ||
        cloneUrls.every(
          (url) => !url || typeof url !== "string" || url.trim().length === 0
        )
      ) {
        const errorMsg =
          "⚠️ Warning: No clone URLs provided. Repository may not be discoverable by other NIP-34 clients. Set NEXT_PUBLIC_GIT_SERVER_URL in .env.local and restart the dev server.";
        onProgress?.(errorMsg);
        console.error(`❌ [Push Repo] ${errorMsg}`, {
          configuredGitServerUrl,
          cloneUrls,
          hasSourceUrl: !!repo.sourceUrl,
          envVar: process.env.NEXT_PUBLIC_GIT_SERVER_URL,
        });
      } else {
        console.log(
          `✅ [Push Repo] Clone URLs configured (${cloneUrls.length}):`,
          cloneUrls
        );
      }

      // NIP-34: one "relays" tag with multiple values (same row), not one relay per repeated tag.
      // Include: (1) wss URLs whose host matches an HTTPS clone URL we emit, when that wss is in
      // defaultRelays; (2) a small capped set of relays we actually publish to (not every GRASP
      // domain the app knows about).
      const { getGraspServers } = await import("../utils/grasp-servers");
      const { normalizeRelayWssUrl } = await import(
        "@/lib/utils/nip34-tag-values"
      );
      const graspRelays = getGraspServers(defaultRelays);
      console.log(
        `🔍 [Push Repo] Filtering relays: ${defaultRelays.length} total, ${graspRelays.length} GRASP/git relays`
      );

      const relayUrlsFromCloneUrls = new Set<string>();
      cloneUrls.forEach((cloneUrl) => {
        if (
          cloneUrl &&
          typeof cloneUrl === "string" &&
          (cloneUrl.startsWith("http://") || cloneUrl.startsWith("https://"))
        ) {
          const domain = cloneUrl.replace(/^https?:\/\//, "").split("/")[0];
          if (domain) {
            const potentialRelayUrl = resolveWssRelayForGitHost(domain);
            if (
              defaultRelays.some((r) => {
                const normalized = normalizeRelayWssUrl(r);
                return (
                  normalized === potentialRelayUrl ||
                  normalized.startsWith(potentialRelayUrl + "/")
                );
              })
            ) {
              relayUrlsFromCloneUrls.add(potentialRelayUrl);
              console.log(
                `🔗 [Push Repo] Found matching relay for clone URL: ${cloneUrl} -> ${potentialRelayUrl}`
              );
            } else if (domain.toLowerCase() === "git.gittr.space") {
              relayUrlsFromCloneUrls.add(potentialRelayUrl);
              console.log(
                `🔗 [Push Repo] Mapped git.gittr.space clone to operator relay: ${potentialRelayUrl}`
              );
            } else {
              console.log(
                `⚠️ [Push Repo] Clone URL domain ${domain} has no matching relay in defaultRelays - skipping`
              );
            }
          }
        }
      });

      const publishSubset = [
        ...new Set(relaysForAnnouncement.map(normalizeRelayWssUrl)),
      ]
        .filter(Boolean)
        .slice(0, 8);

      const announcementRelays = omitHomeLanRelayUrls([
        ...new Set([...Array.from(relayUrlsFromCloneUrls), ...publishSubset]),
      ]).slice(0, 12);

      if (announcementRelays.length > 0) {
        nip34Tags.push(["relays", ...announcementRelays]);
        console.log(
          `✅ [Push Repo] Added relays tag (${announcementRelays.length} values):`,
          announcementRelays
        );
      }

      // NIP-34: Add topics
      if (repo.topics && repo.topics.length > 0) {
        repo.topics.forEach((topic) => {
          nip34Tags.push(["t", topic]);
        });
      }

      // NIP-34: one "web" tag with multiple URLs when applicable (docs/websites only — not logo)
      const webVals: string[] = [];
      if (repo.links && Array.isArray(repo.links)) {
        repo.links.forEach((link) => {
          if (
            link.url &&
            (link.url.startsWith("http://") || link.url.startsWith("https://"))
          ) {
            webVals.push(link.url);
          }
        });
      }
      if (webVals.length > 0) {
        nip34Tags.push(["web", ...webVals]);
      }

      if (
        typeof repo.pushCostSats === "number" &&
        Number.isFinite(repo.pushCostSats) &&
        repo.pushCostSats >= 0
      ) {
        nip34Tags.push([
          "push_cost_sats",
          String(Math.floor(repo.pushCostSats)),
        ]);
      }

      // gittr extension (not core NIP-34): privacy tags — must be on every Push so a
      // later Amber/NIP-07 push does not wipe Settings → Private off the replaceable 30617.
      const publicRead = repo.publicRead !== false;
      const publicWrite = repo.publicWrite === true;
      nip34Tags.push(["public-read", publicRead ? "true" : "false"]);
      nip34Tags.push(["public-write", publicWrite ? "true" : "false"]);

      // NIP-34: Add maintainers tags (from contributors + owner)
      // CRITICAL: Always include event publisher (owner) as maintainer for discoverability
      const maintainerPubkeys = new Set<string>();

      // Add event publisher (owner) as maintainer
      if (signerPubkey && /^[0-9a-f]{64}$/i.test(signerPubkey)) {
        maintainerPubkeys.add(signerPubkey);
      }

      // Add contributors as maintainers
      if (repo.contributors && Array.isArray(repo.contributors)) {
        repo.contributors.forEach((c: any) => {
          const pubkey = c.pubkey;
          if (pubkey && /^[0-9a-f]{64}$/i.test(pubkey)) {
            maintainerPubkeys.add(pubkey);
          }
        });
      }

      // NIP-34: one "maintainers" tag with multiple hex pubkeys (ngit and other Nostr git clients expect hex)
      if (maintainerPubkeys.size > 0) {
        nip34Tags.push([
          "maintainers",
          ...Array.from(maintainerPubkeys).map((pk) => pk.toLowerCase()),
        ]);
      }

      // NIP-34: Add "r" tag with "euc" marker for earliest unique commit (optional but recommended)
      // This helps identify repos among forks and group related repos
      // Try to get first commit from localStorage, or fetch from bridge if not available
      let earliestCommitId: string | undefined;
      let localOldestId: string | undefined;

      // First, try localStorage commits
      if (
        repo.commits &&
        Array.isArray(repo.commits) &&
        repo.commits.length > 0
      ) {
        // Use the first commit (oldest) as the earliest unique commit
        const firstCommit = repo.commits[0] as any;
        if (
          firstCommit &&
          typeof firstCommit === "object" &&
          firstCommit.id &&
          typeof firstCommit.id === "string"
        ) {
          localOldestId = firstCommit.id;
        }
      }

      let bridgeNewestFirstIds: string[] | undefined;
      // If not in localStorage, try fetching from bridge API.
      // On a first import this only works after the forge copy above.
      if (!localOldestId && typeof window !== "undefined") {
        try {
          const branch = repo.defaultBranch || "main";
          const commitsUrl = `/api/nostr/repo/commits?ownerPubkey=${encodeURIComponent(
            pubkey
          )}&repo=${encodeURIComponent(
            actualRepositoryName
          )}&branch=${encodeURIComponent(branch)}&limit=100`;
          const commitsResponse = await fetchBridgeRead(commitsUrl);
          if (commitsResponse.ok) {
            const commitsData = await commitsResponse.json();
            if (
              commitsData.commits &&
              Array.isArray(commitsData.commits) &&
              commitsData.commits.length > 0
            ) {
              bridgeNewestFirstIds = commitsData.commits
                .map((commit: { id?: unknown }) =>
                  typeof commit?.id === "string" ? commit.id : ""
                )
                .filter((id: string) => id.length > 0);
            }
          }
        } catch (error) {
          console.warn(
            `⚠️ [Push Repo] Failed to fetch earliest commit from bridge:`,
            error
          );
        }
      }

      earliestCommitId = earliestCommitIdFromHistory({
        localOldestId,
        bridgeNewestFirstIds,
      });
      if (earliestCommitId && !localOldestId) {
        console.log(
          `✅ [Push Repo] Fetched earliest unique commit from bridge: ${earliestCommitId}`
        );
      }

      if (earliestCommitId) {
        nip34Tags.push(["r", earliestCommitId, "euc"]);
        console.log(
          `✅ [Push Repo] Added earliest unique commit tag: ${earliestCommitId}`
        );
      } else {
        console.log(
          `ℹ️ [Push Repo] No commits found - skipping "r" tag with "euc" marker (optional per NIP-34)`
        );
      }

      // NIP-34: Add "t" tag for "personal-fork" if this is a fork (optional)
      // We don't currently track this, but could add it if needed

      // Keep forge provenance on every Push. GRASP stays in clone[]; GitHub/GitLab
      // go on `source`. `forkedFrom` is only a real parent (not this repo's URL).
      const forgeUpstream =
        resolveRepoUpstreamSource(repo) ||
        (typeof repo.sourceUrl === "string" ? repo.sourceUrl.trim() : "");
      if (forgeUpstream) {
        const sourceTag = forgeUpstream.replace(/\.git$/, "");
        nip34Tags.push(["source", sourceTag]);
      }
      {
        const forkAttr = sanitizeForkedFromField(
          typeof repo.forkedFrom === "string" ? repo.forkedFrom : undefined,
          {
            sourceUrl:
              (typeof repo.sourceUrl === "string" && repo.sourceUrl) ||
              (forgeUpstream ? forgeUpstream.replace(/\.git$/, "") : undefined),
            clone: Array.isArray(repo.clone) ? repo.clone : undefined,
          }
        );
        if (forkAttr) {
          nip34Tags.push(["forkedFrom", forkAttr]);
        }
      }
      if (repo.links && Array.isArray(repo.links)) {
        repo.links.forEach((link: any) => {
          if (!link || typeof link.url !== "string") {
            return;
          }
          const trimmedUrl = link.url.trim();
          if (!trimmedUrl) return;
          const linkType = (link.type || "other").toString();
          const linkTag: string[] = ["link", linkType, trimmedUrl];
          if (
            link.label &&
            typeof link.label === "string" &&
            link.label.trim().length > 0
          ) {
            linkTag.push(link.label.trim());
          }
          nip34Tags.push(linkTag);
        });
      }

      // Tags hold the NIP-34 metadata. content/alt name the repo so Amber
      // does not show a blank event while you sign.
      repoEvent = {
        kind: KIND_REPOSITORY_NIP34, // NIP-34: Use kind 30617
        created_at: Math.floor(Date.now() / 1000),
        tags: nip34Tags,
        content: announcementLabel,
        pubkey: signerPubkey,
        id: "",
        sig: "",
      };

      // Hash event
      repoEvent.id = getEventHash(repoEvent);

      // CRITICAL: Log event structure before signing to verify clone tags are present
      const cloneTagsInEvent = repoEvent.tags.filter(
        (t: any[]) => Array.isArray(t) && t[0] === "clone"
      );
      const cloneUrlsLogged = cloneTagsInEvent.flatMap((t: any[]) =>
        t.slice(1)
      );
      console.log(`🔍 [Push Repo] Event structure before signing:`, {
        eventId: repoEvent.id,
        kind: repoEvent.kind,
        pubkey: repoEvent.pubkey
          ? `${repoEvent.pubkey.substring(0, 8)}...`
          : "none",
        totalTags: repoEvent.tags.length,
        cloneTagsCount: cloneUrlsLogged.length,
        cloneTags: cloneUrlsLogged,
        dTag: repoEvent.tags.find(
          (t: any[]) => Array.isArray(t) && t[0] === "d"
        )?.[1],
        nameTag: repoEvent.tags.find(
          (t: any[]) => Array.isArray(t) && t[0] === "name"
        )?.[1],
        descriptionTag: repoEvent.tags.find(
          (t: any[]) => Array.isArray(t) && t[0] === "description"
        )?.[1],
        maintainersCount: repoEvent.tags.filter(
          (t: any[]) => Array.isArray(t) && t[0] === "maintainers"
        ).length,
      });

      // Check event size before signing (Nostr events typically have ~100KB limit)
      // Note: Binary files should already be excluded, but check anyway
      const eventJson = JSON.stringify(repoEvent);
      const eventSizeBytes = new Blob([eventJson]).size;
      const eventSizeKB = eventSizeBytes / 1024;
      const MAX_EVENT_SIZE_KB = 95; // Leave some buffer below 100KB limit

      if (eventSizeKB > MAX_EVENT_SIZE_KB) {
        // This shouldn't happen if binary files are excluded, but handle it anyway
        throw new Error(
          `Event size (${eventSizeKB.toFixed(
            1
          )}KB) exceeds Nostr limit (~100KB). ` +
            `Please remove large files from the repository or push files to git-nostr-bridge via git push first. ` +
            `According to NIP-34, files should be stored on git servers, not in Nostr events.`
        );
      } else if (eventSizeKB > 80) {
        // Warn if getting close to limit
        onProgress?.(
          `⚠️ Event size is ${eventSizeKB.toFixed(1)}KB (close to 100KB limit)`
        );
      }

      // Sign via resolved NIP-07 / remote signer / nsec bridge
      onProgress?.(
        resolvedSource === "remote"
          ? "⏳ Approve the repository announcement in Amber…"
          : "Signing the repository announcement…"
      );
      console.log(
        `✍️ [Push Repo] Signing event with ${
          resolvedSource === "remote"
            ? "remote signer (Amber/NIP-46)"
            : resolvedSource === "nsec"
            ? "local nsec"
            : "NIP-07"
        }...`
      );
      try {
        repoEvent = await signWithResolved(repoEvent);

        // CRITICAL: Verify clone tags are still present after signing
        const cloneTagsAfterSign = repoEvent.tags.filter(
          (t: any[]) => Array.isArray(t) && t[0] === "clone"
        );
        const afterUrls = cloneTagsAfterSign.flatMap((t: any[]) => t.slice(1));
        console.log(
          `✅ [Push Repo] Event signed successfully. Event ID: ${repoEvent.id}`
        );
        console.log(`🔍 [Push Repo] Event structure after signing:`, {
          eventId: repoEvent.id,
          cloneTagsCount: afterUrls.length,
          cloneTags: afterUrls,
          totalTags: repoEvent.tags.length,
          hasSig: !!repoEvent.sig,
        });
      } catch (signError: any) {
        // User canceled signing or error occurred
        const errorMessage =
          signError?.message || signError?.toString() || "Unknown error";
        console.error(`❌ [Push Repo] Signing failed:`, errorMessage);
        if (
          errorMessage.includes("cancel") ||
          errorMessage.includes("reject") ||
          errorMessage.includes("User rejected")
        ) {
          throw new Error("Signing canceled by user");
        }
        throw new Error(`Signing failed: ${errorMessage}`);
      }
    } else if (effectivePrivateKey) {
      // Use private key (fallback)
      repoEvent = createRepositoryEvent(
        {
          repositoryName: actualRepositoryName, // Use exact name from repo data
          name: repo.name || actualRepositoryName, // CRITICAL: Pass name for NIP-34 tag
          publicRead: repo.publicRead !== false,
          publicWrite: false,
          description: repo.description || "",
          sourceUrl: repo.sourceUrl,
          forkedFrom: repo.forkedFrom,
          readme: repo.readme,
          // CRITICAL: Per NIP-34, files should NOT be in Nostr events - they should be stored on git servers
          // Files are pushed to git-nostr-bridge separately via /api/nostr/repo/push
          // Only include metadata that helps clients discover and access the repository
          stars: repo.stars,
          forks: repo.forks,
          languages: repo.languages,
          topics: repo.topics || [],
          contributors: (repo.contributors || []).map((c) => ({
            ...c,
            weight: c.weight ?? 0,
          })),
          defaultBranch: repo.defaultBranch || "main",
          branches: ((): Array<{ name: string; commit?: string }> => {
            if (!Array.isArray(repo.branches)) return [];
            if (repo.branches.length === 0) return [];
            // Check if first element is a string (old format)
            if (typeof repo.branches[0] === "string") {
              return repo.branches.map((name) => ({ name }));
            }
            // Otherwise, filter to ensure correct format
            const result: Array<{ name: string; commit?: string }> = [];
            for (const b of repo.branches) {
              if (
                typeof b === "object" &&
                b !== null &&
                "name" in b &&
                typeof (b as { name: unknown }).name === "string"
              ) {
                result.push(b as { name: string; commit?: string });
              }
            }
            return result;
          })(),
          releases: normalizeReleasesForRepositoryEvent(repo.releases),
          logoUrl: repo.logoUrl,
          requiredApprovals: repo.requiredApprovals,
          pushCostSats:
            typeof repo.pushCostSats === "number"
              ? Math.max(0, Math.floor(repo.pushCostSats))
              : 0,
          zapPolicy:
            typeof repo.zapPolicy === "string"
              ? undefined
              : (repo.zapPolicy as
                  | { splits: Array<{ pubkey: string; weight: number }> }
                  | undefined),
          links: repo.links,
          // GRASP-01: Add clone and relays tags
          // CRITICAL: Include both git server URL and GitHub/GitLab/Codeberg sourceUrl in clone array
          clone: cloneUrls, // Include both git server URL and GitHub/GitLab/Codeberg sourceUrl
          relays: defaultRelays,
        },
        effectivePrivateKey
      );

      // Check event size (same check as NIP-07 path)
      // Note: Binary files should already be excluded, but check anyway
      const eventJson = JSON.stringify(repoEvent);
      const eventSizeBytes = new Blob([eventJson]).size;
      const eventSizeKB = eventSizeBytes / 1024;
      const MAX_EVENT_SIZE_KB = 95; // Leave some buffer below 100KB limit

      if (eventSizeKB > MAX_EVENT_SIZE_KB) {
        // This shouldn't happen if binary files are excluded, but handle it anyway
        throw new Error(
          `Event size (${eventSizeKB.toFixed(
            1
          )}KB) exceeds Nostr limit (~100KB). ` +
            `Please remove large files from the repository or push files to git-nostr-bridge via git push first. ` +
            `According to NIP-34, files should be stored on git servers, not in Nostr events.`
        );
      } else if (eventSizeKB > 80) {
        // Warn if getting close to limit
        onProgress?.(
          `⚠️ Event size is ${eventSizeKB.toFixed(1)}KB (close to 100KB limit)`
        );
      }
    } else {
      throw new Error(NO_SIGNING_METHOD_MESSAGE);
    }

    // Forge copy already ran before this event was signed. Local-edit pushes
    // fill `refs` later, after the file upload.
    const commitsReadyBeforeAnnounce = refs.filter(
      (r) => r.commit && r.commit.length > 0
    ).length;
    if (
      requireObjectsBeforeAnnouncement({
        deferToBridgeSourceClone,
      }) &&
      commitsReadyBeforeAnnounce === 0
    ) {
      console.error(
        `❌ [Push Repo] Refusing to announce ${actualRepositoryName}: git copy has no commits`
      );
      onProgress?.(`❌ ${OBJECTS_NOT_COPIED_MESSAGE}`);
      setRepoStatus(repoSlug, entity, "local");
      return {
        success: false,
        confirmed: false,
        error: OBJECTS_NOT_COPIED_MESSAGE,
        filesForBridge,
        excludedFromPush,
      };
    }

    // Step 6: Publish with confirmation
    // CRITICAL: NIP-34 (kind 30617) events are standard Nostr events
    // Publish to ALL default relays for maximum discoverability by other clients
    // Other NIP-34 clients query all relays, not just GRASP servers
    const publishRelays =
      relaysForAnnouncement.length > 0 ? relaysForAnnouncement : [];

    if (publishRelays.length === 0) {
      throw new Error("No relays available for publishing.");
    }

    // Log relay distribution for debugging
    const graspRelays = getGraspServers(defaultRelays);
    const regularRelays = defaultRelays.filter((r) => !graspRelays.includes(r));
    onProgress?.(
      `Publishing to ${publishRelays.length} relay${
        publishRelays.length > 1 ? "s" : ""
      } (${graspRelays.length} GRASP, ${
        regularRelays.length
      } regular) for maximum discoverability...`
    );

    // CRITICAL: Log event one more time before publishing to verify structure
    const finalCloneTags = repoEvent.tags.filter(
      (t: any[]) => Array.isArray(t) && t[0] === "clone"
    );
    const finalCloneVals = finalCloneTags.flatMap((t: any[]) => t.slice(1));
    console.log(`🚀 [Push Repo] About to publish event:`, {
      eventId: repoEvent.id,
      kind: repoEvent.kind,
      cloneTagsCount: finalCloneVals.length,
      cloneTags: finalCloneVals,
      relaysToPublish: publishRelays.length,
      relayList: publishRelays,
    });

    const result = await publishWithConfirmation(
      publish,
      subscribe,
      repoEvent,
      publishRelays, // Publish to ALL relays for maximum discoverability
      15000 // 15 second timeout for push
    );

    console.log(`📊 [Push Repo] Publish result:`, {
      eventId: result.eventId,
      confirmed: result.confirmed,
      confirmedRelays: result.confirmedRelays,
    });

    // Retry only pushable GRASP hosts (allowlist ∩ publish relays), host-deduped.
    // Skip excluded/dead mirrors — waiting on them used to stall every Push.
    if (result.eventId) {
      const seenSyncHosts = new Set<string>();
      const graspPublishRelays: string[] = [];
      for (const r of getGraspServers(publishRelays)) {
        if (!isGraspDomainForPushing(r)) continue;
        const host = normalizeGraspHost(r);
        if (!host || seenSyncHosts.has(host)) continue;
        seenSyncHosts.add(host);
        graspPublishRelays.push(r.replace(/\/$/, ""));
      }
      const normalizeRelay = (u: string) => u.replace(/\/$/, "").toLowerCase();
      const confirmedNorm = new Set(
        result.confirmedRelays.map((r) => normalizeRelay(r))
      );
      const graspPending = graspPublishRelays.filter(
        (r) => !confirmedNorm.has(normalizeRelay(r))
      );
      if (graspPending.length > 0) {
        onProgress?.(
          `Syncing announcement to ${graspPending.length} GRASP relay(s) for ngit clients...`
        );
        const graspSync = await publishWithConfirmation(
          publish,
          subscribe,
          repoEvent,
          graspPending,
          8000 // short: discovery already confirmed elsewhere
        );
        if (graspSync.confirmed) {
          result.confirmed = true;
          for (const r of graspSync.confirmedRelays) {
            if (!result.confirmedRelays.includes(r)) {
              result.confirmedRelays.push(r);
            }
          }
        }
        console.log(`📊 [Push Repo] GRASP relay sync:`, {
          confirmed: graspSync.confirmed,
          confirmedRelays: graspSync.confirmedRelays,
          stillPending: graspPending.filter(
            (r) =>
              !graspSync.confirmedRelays.some(
                (c) => normalizeRelay(c) === normalizeRelay(r)
              )
          ),
        });
      }
    }

    // CRITICAL: Send announcement event directly to bridge API for immediate processing
    // This avoids waiting for relay propagation which can take 10-60 seconds
    if (result.eventId && repoEvent.kind === KIND_REPOSITORY_NIP34) {
      onProgress?.(
        "📡 Sending event directly to bridge for immediate processing..."
      );
      try {
        const bridgeResponse = await fetch("/api/nostr/repo/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(repoEvent),
        });
        if (bridgeResponse.ok) {
          const bridgeResult = await bridgeResponse.json();
          console.log(
            `✅ [Push Repo] Event sent directly to bridge:`,
            bridgeResult
          );
          onProgress?.(describeRelayWrite(bridgeResult));
        } else {
          console.warn(
            `⚠️ [Push Repo] Bridge API returned ${bridgeResponse.status} - bridge will receive via relay subscription`
          );
        }
      } catch (bridgeError: any) {
        // Don't fail - bridge will receive via relay subscription
        console.warn(
          `⚠️ [Push Repo] Failed to send to bridge API (will receive via relay):`,
          bridgeError?.message
        );
      }
    }

    // CRITICAL: Log event structure for debugging - verify clone tags are present
    const publishedCloneTags = repoEvent.tags.filter(
      (t: any[]) => Array.isArray(t) && t[0] === "clone"
    );
    const publishedCloneVals = publishedCloneTags.flatMap((t: any[]) =>
      t.slice(1)
    );
    console.log(`🔍 [Push Repo] Published event structure:`, {
      eventId: result.eventId,
      kind: repoEvent.kind,
      cloneTagsCount: publishedCloneVals.length,
      cloneTags: publishedCloneVals,
      allTagNames: repoEvent.tags.map((t: any[]) => t[0]),
      eventUrl: `https://nostr.watch/e/${result.eventId}`,
      note: "Verify clone tags on nostr.watch or another Nostr git client - they should match the URLs above",
    });

    // CRITICAL: Continue to second signature even if first event isn't confirmed yet
    // As long as the event was published (has eventId), we should continue to publish the state event
    // The final confirmed status will reflect whether BOTH events are confirmed
    if (result.eventId) {
      // Step 7: Store event ID and the clone URLs we just published (clears host-only badge)
      storeRepoEventId(
        repoSlug,
        entity,
        result.eventId,
        result.confirmed,
        undefined,
        cloneUrls,
        typeof repoEvent?.created_at === "number"
          ? repoEvent.created_at
          : undefined
      );
      if (result.confirmed) {
        // Published on Nostr; clone/files may still be catching up → "Published, live soon"
        setRepoStatus(repoSlug, entity, "live_soon");
        onProgress?.("✅ Published to Nostr!");
      } else {
        onProgress?.(
          "⚠️ First event published but awaiting confirmation - continuing to second signature..."
        );
      }

      if (
        !deferToBridgeSourceClone &&
        filesForBridge &&
        filesForBridge.length > 0
      ) {
        const oversizedPaths: string[] = [];
        const pushableFiles = filesForBridge.filter((file) => {
          const est = estimatePushPayloadBytes(file.content);
          if (est > NGINX_SAFE_PUSH_BYTES) {
            oversizedPaths.push(file.path);
            return false;
          }
          return true;
        });
        if (oversizedPaths.length > 0) {
          onProgress?.(
            `ℹ️ Skipping ${oversizedPaths.length} oversized file(s) — bridge gets them from source clone`
          );
          console.warn(
            `⚠️ [Push Repo] Skipping ${oversizedPaths.length} file(s) over nginx limit:`,
            oversizedPaths.slice(0, 8)
          );
        }

        if (pushableFiles.length === 0) {
          onProgress?.(
            "ℹ️ No files small enough for HTTP push — waiting for bridge source clone..."
          );
          const clonedRefs = await pollBridgeRepoRefs(
            pubkey,
            actualRepositoryName,
            repo.defaultBranch || "main",
            60000
          );
          if (clonedRefs.length > 0) {
            refs = clonedRefs;
          }
        } else {
          // If localStorage only has a subset of what's already on the bridge
          // (common after Settings Save → Push with a thinned gittr_files index),
          // pull missing paths' content from the bridge so we don't force-push a
          // hollow tree. Server also seeds now; this is defense in depth.
          try {
            const bridgeListUrl = `/api/nostr/repo/files?ownerPubkey=${encodeURIComponent(
              pubkey
            )}&repo=${encodeURIComponent(
              actualRepositoryName
            )}&branch=${encodeURIComponent(repo.defaultBranch || "main")}`;
            const listRes = await fetch(bridgeListUrl, { cache: "no-store" });
            if (listRes.ok) {
              const listJson = (await listRes.json()) as {
                files?: Array<{ type?: string; path?: string }>;
              };
              const bridgePaths = (listJson.files || [])
                .filter(
                  (f) =>
                    f &&
                    f.type !== "dir" &&
                    typeof f.path === "string" &&
                    f.path.trim()
                )
                .map((f) => String(f.path).replace(/^\/+/, ""));
              const have = new Set(
                pushableFiles.map((f) =>
                  String(f.path || "")
                    .replace(/^\/+/, "")
                    .replace(/\\/g, "/")
                )
              );
              // Do NOT pull back paths the user intentionally deleted (file or folder).
              const missing = bridgePaths.filter(
                (p) =>
                  !have.has(p) && !isRepoPathDeleted(p, normalizedDeletedPaths)
              );
              if (
                bridgePaths.length > 0 &&
                missing.length > 0 &&
                pushableFiles.length < bridgePaths.length
              ) {
                onProgress?.(
                  `📥 Completing push from bridge (${missing.length} path(s) missing locally)...`
                );
                console.warn(
                  `⚠️ [Push Repo] Local push set (${pushableFiles.length}) is thinner than bridge (${bridgePaths.length}); fetching ${missing.length} missing path(s)`
                );
                for (const path of missing.slice(0, 200)) {
                  try {
                    const fc = await fetch(
                      `/api/nostr/repo/file-content?ownerPubkey=${encodeURIComponent(
                        pubkey
                      )}&repo=${encodeURIComponent(
                        actualRepositoryName
                      )}&path=${encodeURIComponent(
                        path
                      )}&branch=${encodeURIComponent(
                        repo.defaultBranch || "main"
                      )}`,
                      { cache: "no-store" }
                    );
                    if (!fc.ok) continue;
                    const body = (await fc.json()) as {
                      content?: string;
                      encoding?: string;
                    };
                    if (typeof body.content !== "string") continue;
                    pushableFiles.push({
                      path,
                      content: body.content,
                      isBinary: body.encoding === "base64",
                    });
                  } catch {
                    /* skip one path */
                  }
                }
              }
            }
          } catch (thinErr) {
            console.warn(
              "⚠️ [Push Repo] Could not compare/merge with bridge tree before push:",
              thinErr
            );
          }

          onProgress?.(
            `📤 Pushing ${pushableFiles.length} file(s) to bridge...`
          );
          console.log(
            `📤 [Push Repo] Bridge paths (${pushableFiles.length}):`,
            pushableFiles.map((f) => f.path).slice(0, 40)
          );
          onProgress?.(
            `⏱️ This may take several minutes for large repos (timeout: 5 minutes)`
          );

          // CRITICAL: For large repos, start bridge push but don't block second signature
          // We'll try to get refs after a short wait, then proceed with second signature
          // The bridge push will continue in background
          const { pushFilesToBridge } = await import("./push-to-bridge");
          // CRITICAL: Use current time as commit date (when this push happens)
          // This ensures each push creates a commit with the date of when it was pushed
          // other Nostr git clients will show this date as the "last commit" date
          const commitDate = Math.floor(Date.now() / 1000);
          // CRITICAL: Log bridge push parameters for debugging
          console.log(`📤 [Push Repo] Pushing to bridge:`, {
            ownerPubkey: pubkey ? `${pubkey.substring(0, 8)}...` : "none",
            repoSlug: actualRepositoryName,
            entity,
            branch: repo.defaultBranch || "main",
            filesCount: pushableFiles.length,
            skippedOversized: oversizedPaths.length,
            commitDate,
            bridgePath: `{reposDir}/${pubkey}/${actualRepositoryName}.git`,
          });

          const bridgePushPromise = pushFilesToBridge({
            ownerPubkey: pubkey,
            repoSlug: actualRepositoryName,
            entity,
            branch: repo.defaultBranch || "main",
            files: pushableFiles,
            commitDate,
            authEvent: repoEvent,
            pubkey, // Pass user's pubkey for auth
            signer: getBridgeSigner()!,
            deletedPaths: normalizedDeletedPaths,
          }).catch((error: any) => {
            console.error("❌ [Push Repo] Bridge push failed:", error);
            onProgress?.(
              "⚠️ Bridge push failed - state event may have empty commits"
            );
            return null;
          });

          // Don't block the second signature on full bridge push completion.
          // Wait briefly for fresh refs, then continue to state-event signing.
          onProgress?.(
            "⏳ Waiting briefly for bridge refs before second signature..."
          );
          try {
            const QUICK_REF_TIMEOUT = 12000;
            const timeoutPromise = new Promise((resolve) =>
              setTimeout(resolve, QUICK_REF_TIMEOUT)
            );
            const pushResult = await Promise.race([
              bridgePushPromise,
              timeoutPromise.then(() => null),
            ]);

            if (
              pushResult &&
              pushResult.refs &&
              Array.isArray(pushResult.refs)
            ) {
              refs = pushResult.refs;
              const refsWithCommits = refs.filter(
                (r) => r.commit && r.commit.length > 0
              ).length;
              console.log(
                `✅ [Push Repo] Got ${refs.length} refs with ${refsWithCommits} commit SHAs from completed bridge push`
              );
              if (refsWithCommits > 0) {
                onProgress?.(
                  `✅ Got ${refsWithCommits} refs with commit SHAs from all chunks - ready to publish state event!`
                );
              } else {
                console.warn(
                  `⚠️ [Push Repo] Bridge push completed but no commit SHAs in refs`
                );
                onProgress?.(
                  "⚠️ Bridge push completed but no commit SHAs - state event will have empty commits"
                );
              }
            } else {
              onProgress?.(
                "⚠️ Bridge push still running; continuing with second signature using latest available refs"
              );
              try {
                const refsResponse = await fetchBridgeRead(
                  `/api/nostr/repo/refs?ownerPubkey=${encodeURIComponent(
                    pubkey
                  )}&repo=${encodeURIComponent(actualRepositoryName)}`
                );
                if (refsResponse.ok) {
                  const refsData = await refsResponse.json();
                  if (refsData.refs && Array.isArray(refsData.refs)) {
                    const fetchedRefs = refsData.refs;
                    const refsWithCommits = fetchedRefs.filter(
                      (r: any) => r.commit && r.commit.length > 0
                    ).length;
                    if (refsWithCommits > 0) {
                      refs = fetchedRefs;
                      console.log(
                        `✅ [Push Repo] Got ${refs.length} refs (${refsWithCommits} with commit SHAs) from bridge API fallback`
                      );
                      onProgress?.(
                        `✅ Got ${refsWithCommits} refs with commit SHAs - proceeding with second signature!`
                      );
                    } else {
                      console.log(
                        `⚠️ [Push Repo] Bridge API returned refs but no commit SHAs`
                      );
                      onProgress?.(
                        "⚠️ Bridge push completed but no commit SHAs - state event will have empty commits"
                      );
                    }
                  }
                }
              } catch (fallbackError) {
                console.warn(
                  `⚠️ [Push Repo] Bridge API fetch failed:`,
                  fallbackError
                );
                onProgress?.(
                  "⚠️ Cannot fetch refs - state event will have empty commits"
                );
              }
            }
          } catch (bridgeError: any) {
            console.error("❌ [Push Repo] Bridge push error:", bridgeError);
            onProgress?.(
              "⚠️ Bridge push error - proceeding with second signature anyway"
            );
            // Continue anyway - we'll try to get refs, but may fail
          }
        }
      } else if (
        refs.every((r) => !r.commit) &&
        shouldAnnounceUpstreamTip({
          sourceUrl: upstreamSourceUrl,
          hasUnpushedEdits: repo.hasUnpushedEdits === true,
        })
      ) {
        // Clean forge mirror with no file payload — still sync tip, never --allow-empty rewrite
        onProgress?.("⏳ No local file payload — syncing bridge to forge tip…");
        try {
          const syncResult = await syncBridgeFromSource({
            ownerPubkey: pubkey,
            repo: actualRepositoryName,
            sourceUrl: upstreamSourceUrl,
            branch: repo.defaultBranch || "main",
            pubkey,
            signer: getBridgeSigner()!,
            authEvent: repoEvent,
          });
          if (syncResult.success && Array.isArray(syncResult.refs)) {
            refs = syncResult.refs;
          }
        } catch (e) {
          console.warn(`⚠️ [Push Repo] clean-path sync failed`, e);
        }
        if (refs.length === 0) {
          refs = await pollBridgeRepoRefs(
            pubkey,
            actualRepositoryName,
            repo.defaultBranch || "main",
            60000
          );
        }
      } else {
        // Pure Nostr / dirty without files — may create an empty timestamp commit
        onProgress?.(
          "📤 Pushing to bridge to create new commit (no file changes)..."
        );
        const { pushFilesToBridge } = await import("./push-to-bridge");
        const commitDate = Math.floor(Date.now() / 1000);
        const bridgePushPromise = pushFilesToBridge({
          ownerPubkey: pubkey,
          repoSlug: actualRepositoryName,
          entity,
          branch: repo.defaultBranch || "main",
          files: [], // Empty array - bridge will create commit with --allow-empty
          commitDate,
          authEvent: repoEvent,
          pubkey, // Pass user's pubkey for auth
          signer: getBridgeSigner()!,
          deletedPaths: normalizedDeletedPaths,
        }).catch((error: any) => {
          console.error("❌ [Push Repo] Bridge push failed:", error);
          onProgress?.(
            "⚠️ Bridge push failed - trying to get existing refs..."
          );
          return null;
        });

        // Try to get refs quickly
        try {
          const QUICK_REF_TIMEOUT = 10000;
          const timeoutPromise = new Promise((resolve) =>
            setTimeout(resolve, QUICK_REF_TIMEOUT)
          );
          const pushResult = await Promise.race([
            bridgePushPromise,
            timeoutPromise.then(() => null),
          ]);

          if (pushResult && pushResult.refs && Array.isArray(pushResult.refs)) {
            refs = pushResult.refs;
            const refsWithCommits = refs.filter(
              (r) => r.commit && r.commit.length > 0
            ).length;
            if (refsWithCommits > 0) {
              console.log(
                `✅ [Push Repo] Got ${refs.length} refs with ${refsWithCommits} commit SHAs from empty push`
              );
              onProgress?.(
                `✅ Got ${refsWithCommits} refs with commit SHAs - ready to publish state event!`
              );
            }
          } else {
            // Fallback: try to get existing refs
            try {
              const refsResponse = await fetchBridgeRead(
                `/api/nostr/repo/refs?ownerPubkey=${encodeURIComponent(
                  pubkey
                )}&repo=${encodeURIComponent(actualRepositoryName)}`
              );
              if (refsResponse.ok) {
                const refsData = await refsResponse.json();
                if (refsData.refs && Array.isArray(refsData.refs)) {
                  refs = refsData.refs;
                  const refsWithCommits = refs.filter(
                    (r) => r.commit && r.commit.length > 0
                  ).length;
                  console.log(
                    `✅ [Push Repo] Got ${refs.length} existing refs (${refsWithCommits} with commit SHAs)`
                  );
                  if (refsWithCommits > 0) {
                    onProgress?.(
                      `✅ Got ${refsWithCommits} existing refs with commit SHAs`
                    );
                  }
                }
              }
            } catch (refsError) {
              console.warn(
                `⚠️ [Push Repo] Error fetching existing refs:`,
                refsError
              );
            }
          }
        } catch (bridgeError: any) {
          console.error("❌ [Push Repo] Bridge push error:", bridgeError);
          onProgress?.("⚠️ Bridge push error - trying to get existing refs...");
        }
      }

      // Step 8: Publish state event (kind 30618) - REQUIRED per NIP-34 for ngit clients
      // This is MANDATORY for "Nostr state" recognition - contains repository refs/branches
      // CRITICAL: NIP-07 cannot batch sign events - each event needs its own signature
      // This means you'll see TWO signature prompts (one for announcement, one for state)
      // Both events are REQUIRED for full NIP-34 compliance and ngit client recognition
      onProgress?.(
        "📦 Preparing state event (kind 30618) - required for ngit clients..."
      );
      onProgress?.(
        "⚠️ IMPORTANT: A second signature prompt will appear shortly"
      );
      onProgress?.(
        "⚠️ Please stay on this page - do not close or navigate away!"
      );

      // If we still don't have refs, create minimal state event with branch names
      // This should only happen if bridge is unavailable or repo has no branches
      if (
        refs.length === 0 &&
        repo.branches &&
        Array.isArray(repo.branches) &&
        repo.branches.length > 0
      ) {
        const defaultBranch = repo.defaultBranch || "main";
        refs = repo.branches
          .map((b: any) => {
            const branchName =
              typeof b === "string" ? b : b.name || defaultBranch;
            return {
              ref: `refs/heads/${branchName}`,
              commit: "", // Empty commit - last resort fallback
            };
          })
          .filter((r: any) => r.ref);
        console.log(
          `📝 [Push Repo] Created fallback state event with ${refs.length} branch refs (no commit SHAs - bridge unavailable)`
        );
      }

      // Ensure we have at least the default branch (last resort)
      if (refs.length === 0) {
        const defaultBranch = repo.defaultBranch || "main";
        refs = [{ ref: `refs/heads/${defaultBranch}`, commit: "" }];
        console.log(
          `📝 [Push Repo] Creating minimal fallback state event with default branch: ${defaultBranch}`
        );
      }

      // Final check - CRITICAL: Other Nostr git clients often require commit SHAs in state event
      // If we don't have commit SHAs, we MUST retry fetching refs or fail the push
      const refsWithCommits = refs.filter(
        (r) => r.commit && r.commit.length > 0
      ).length;
      if (refsWithCommits === 0) {
        // CRITICAL: other Nostr git clients will NOT recognize state without commit SHAs
        // Try one more time to fetch refs from bridge (may need a moment to process)
        onProgress?.(
          "⚠️ No commit SHAs found - retrying refs fetch from bridge..."
        );
        try {
          // Wait a moment for bridge to process the push
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const retryRefsResponse = await fetchBridgeRead(
            `/api/nostr/repo/refs?ownerPubkey=${encodeURIComponent(
              pubkey
            )}&repo=${encodeURIComponent(actualRepositoryName)}`
          );
          if (retryRefsResponse.ok) {
            const retryRefsData = await retryRefsResponse.json();
            if (retryRefsData.refs && Array.isArray(retryRefsData.refs)) {
              const retryRefsWithCommits = retryRefsData.refs.filter(
                (r: any) => r.commit && r.commit.length > 0
              ).length;
              if (retryRefsWithCommits > 0) {
                refs = retryRefsData.refs;
                onProgress?.(
                  `✅ Got ${retryRefsWithCommits} refs with commit SHAs after retry!`
                );
              } else {
                onProgress?.(
                  "❌ Still no commit on the git server after retry"
                );
              }
            }
          }
        } catch (retryError) {
          console.warn(`⚠️ [Push Repo] Retry refs fetch failed:`, retryError);
          onProgress?.("❌ Could not read a commit from the git server");
        }
      } else {
        onProgress?.(
          `✅ State event ready with ${refsWithCommits} refs containing commit SHAs`
        );
      }

      const refsReadyToPublish = refs.filter(
        (r) => r.commit && r.commit.length > 0
      ).length;
      if (blockEmptyRepositoryState(refsReadyToPublish)) {
        console.error(
          `❌ [Push Repo] Refusing kind 30618 with no commit SHA for ${actualRepositoryName}`
        );
        onProgress?.(`❌ ${EMPTY_STATE_BLOCKED_MESSAGE}`);
        setRepoStatus(repoSlug, entity, "local");
        return {
          success: false,
          confirmed: false,
          eventId: result.eventId,
          error: EMPTY_STATE_BLOCKED_MESSAGE,
          filesForBridge,
          excludedFromPush,
        };
      }

      // Kind 30618 must name a real commit. A blank refs/heads/main tag is a public repo with no files.
      onProgress?.(
        "📤 Signing state event (kind 30618) - required for ngit clients..."
      );

      const { KIND_REPOSITORY_STATE } = await import("./events");
      let stateEvent: any;

      if ((hasNip07 && window.nostr) || canSignWithResolved) {
        const { getEventHash } = await import("nostr-tools");
        const signWithResolved = getBridgeSigner();
        if (!signWithResolved) {
          throw new Error(NO_SIGNING_METHOD_MESSAGE);
        }
        const signerPubkey = await getSignerPublicKey();

        // Create unsigned state event
        // Per NIP-34: ref path is the tag name, commit-id is the tag value
        // Format: ["refs/heads/main", "commit-id"]
        const stateLabel = repositoryStateSignerLabel(actualRepositoryName);
        const stateTags: string[][] = [
          ["d", actualRepositoryName],
          ["alt", stateLabel],
        ];

        // Add refs as tags (ref path is tag name, commit is value)
        refs.forEach((r) => {
          if (r.ref && typeof r.ref === "string") {
            stateTags.push([r.ref, r.commit || ""]);
          }
        });

        // HEAD must match a refs/heads/* we publish (bridge may only have master/develop/etc.)
        const headBranch = resolveNip34HeadBranchName(refs, repo.defaultBranch);
        const headTagValue = `ref: refs/heads/${headBranch}`;
        stateTags.push(["HEAD", headTagValue]);

        // Log state event structure for debugging
        console.log(`📝 [Push Repo] State event structure:`, {
          kind: KIND_REPOSITORY_STATE,
          dTag: actualRepositoryName,
          refsCount: refs.length,
          refsWithCommits: refs.filter((r) => r.commit && r.commit.length > 0)
            .length,
          headTag: headTagValue,
          author: signerPubkey.slice(0, 16) + "...",
        });

        stateEvent = {
          kind: KIND_REPOSITORY_STATE,
          created_at: Math.floor(Date.now() / 1000),
          tags: stateTags,
          content: stateLabel,
          pubkey: signerPubkey,
          id: "",
          sig: "",
        };

        stateEvent.id = getEventHash(stateEvent);

        // CRITICAL: Log state event BEFORE signing to verify format
        console.log(`📝 [Push Repo] State event BEFORE signing:`, {
          kind: stateEvent.kind,
          id: stateEvent.id,
          pubkey: stateEvent.pubkey.slice(0, 16) + "...",
          created_at: stateEvent.created_at,
          tags: stateEvent.tags.map((t: any[]) => [
            t[0],
            t[1]?.slice(0, 16) + "..." || "",
          ]),
          content: stateEvent.content,
        });

        // Sign state event - REQUIRED, not optional
        // If user cancels, we must fail the entire push (state event is mandatory)
        // NOTE: State event content is empty per NIP-34 spec (kind 30618)
        // The event data is in the tags (refs, HEAD, etc.), not in content
        // This is correct per spec: https://github.com/nostr-protocol/nips/blob/master/34.md#repository-state-announcements
        onProgress?.(`Signing repository state: ${actualRepositoryName}`);
        try {
          // NIP-07 / remote signEvent returns the full signed event object
          const signedStateEvent = await signWithResolved(stateEvent);
          // Replace stateEvent with signed version (signEvent returns complete signed event)
          stateEvent = signedStateEvent;
          console.log(`✅ [Push Repo] State event signed successfully:`, {
            id: stateEvent.id,
            sig:
              typeof stateEvent.sig === "string" && stateEvent.sig.length > 0
                ? stateEvent.sig.slice(0, 16) + "..."
                : "invalid",
          });
        } catch (signError: any) {
          const isUserCancel =
            signError?.message?.includes("cancel") ||
            signError?.message?.includes("reject") ||
            signError?.message?.includes("User rejected");
          if (isUserCancel) {
            console.error(
              `❌ [Push Repo] State event signature cancelled - state event is REQUIRED per NIP-34`
            );
            onProgress?.("❌ State event is required - push incomplete");
            // Revert status since push is incomplete
            setRepoStatus(repoSlug, entity, "local");
            return {
              success: false,
              eventId: result.eventId,
              confirmed: false,
              error:
                "State event signature cancelled - both announcement and state events are required per NIP-34",
              filesForBridge,
              excludedFromPush,
            };
          }
          throw signError; // Re-throw if not a cancellation
        }
      } else if (effectivePrivateKey) {
        const headBranch = resolveNip34HeadBranchName(refs, repo.defaultBranch);
        stateEvent = createRepositoryStateEvent(
          actualRepositoryName,
          refs,
          effectivePrivateKey,
          `refs/heads/${headBranch}`
        );
      } else {
        throw new Error(
          "Cannot sign state event - no NIP-07, remote signer, or private key available"
        );
      }

      if (!stateEvent) {
        throw new Error("Failed to create state event");
      }

      // Publish state event - REQUIRED
      // CRITICAL: Must publish to same relays as announcement for ngit clients to find it
      onProgress?.("✅ Ready to publish state event!");
      onProgress?.(
        "🔐 Second signature prompt appearing now - please sign to complete push"
      );
      console.log(
        `📊 [Push Repo] Publishing state event to ${publishRelays.length} relays...`
      );
      const stateResult = await publishWithConfirmation(
        publish,
        subscribe,
        stateEvent,
        publishRelays, // Use same relays as announcement
        15000 // 15 second timeout for state event (longer since it's critical)
      );

      console.log(`📊 [Push Repo] State event published:`, {
        eventId: stateResult.eventId,
        confirmed: stateResult.confirmed,
        refsCount: refs.length,
        hasCommits: refs.some((r) => r.commit && r.commit.length > 0),
        defaultBranch: repo.defaultBranch || "main",
        stateEventTags: stateEvent.tags.map((t: any[]) => t[0]),
      });

      // CRITICAL: Verify state event is queryable on relays (for ngit / other NIP-34 clients)
      // Query for the state event we just published to ensure it's findable
      // IMPORTANT: Use ALL default relays, not just publishRelays — clients may read different relays
      if (stateResult.eventId && stateResult.confirmed) {
        onProgress?.(
          "🔍 Verifying state event is queryable on relays (checking multiple relays)..."
        );
        try {
          const { KIND_REPOSITORY_STATE } = await import("./events");
          // Use ALL default relays for verification (other Nostr git clients may use different relays)
          // defaultRelays already contains all relays (both GRASP and regular)
          const allRelaysForVerification = defaultRelays;

          let foundStateEvent = false;
          const foundOnRelays: string[] = [];
          const verifyUnsub = subscribe(
            [
              {
                kinds: [KIND_REPOSITORY_STATE],
                authors: [pubkey],
                "#d": [actualRepositoryName],
                limit: 1,
              },
            ],
            allRelaysForVerification, // CRITICAL: Use all relays, not just publishRelays
            (event, isAfterEose, relayURL) => {
              if (event.id === stateResult.eventId) {
                foundStateEvent = true;
                if (relayURL && !foundOnRelays.includes(relayURL)) {
                  foundOnRelays.push(relayURL);
                }
                const refsWithCommits = event.tags.filter(
                  (t: any[]) =>
                    t[0] && t[0].startsWith("refs/") && t[1] && t[1].length > 0
                ).length;
                console.log(
                  `✅ [Push Repo] State event verified on relay ${
                    relayURL || "unknown"
                  }:`,
                  {
                    eventId: event.id.slice(0, 16) + "...",
                    refsWithCommits,
                    hasHEAD: event.tags.some((t: any[]) => t[0] === "HEAD"),
                    allTags: event.tags.map((t: any[]) => t[0]),
                  }
                );
              }
            },
            10000 // 10 second timeout for verification (longer to allow relay sync)
          );

          // Wait longer for verification (relays may need time to sync)
          await new Promise((resolve) => setTimeout(resolve, 5000));
          verifyUnsub();

          if (foundStateEvent) {
            const refsWithCommits = refs.filter(
              (r) => r.commit && r.commit.length > 0
            ).length;
            if (refsWithCommits > 0) {
              onProgress?.(
                "✅ State event published and verified on relay(s)!"
              );
              onProgress?.(
                `   Found on ${foundOnRelays.length} relay(s): ${foundOnRelays
                  .slice(0, 2)
                  .join(", ")}${foundOnRelays.length > 2 ? "..." : ""}`
              );
              onProgress?.(
                "✅ Nostr git clients (ngit) should now recognize repository state."
              );
            } else {
              onProgress?.("⚠️ State event published but has no commit SHAs");
              onProgress?.(
                "💡 Other clients may not recognize state until the bridge finishes processing files"
              );
              onProgress?.(
                "💡 Bridge should update the state event automatically once commits are ready"
              );
            }
          } else {
            onProgress?.(
              "⚠️ State event published but not yet queryable on checked relays"
            );
            onProgress?.("💡 It may take a few minutes for relays to sync");
            onProgress?.(
              "💡 Some clients read other relays — recheck in a few minutes if state is not visible yet"
            );
          }
        } catch (verifyError) {
          console.warn(
            `⚠️ [Push Repo] Error verifying state event:`,
            verifyError
          );
          onProgress?.(
            "⚠️ Could not verify state event on relays (this is OK - it may still be syncing)"
          );
        }
      } else {
        onProgress?.("⚠️ State event published but awaiting confirmation");
        onProgress?.(
          "💡 It may take a few minutes for relays and clients to sync"
        );
      }

      // CRITICAL: Send state event directly to bridge API for immediate processing
      // The state event contains commit refs - bridge needs it to process the repository
      // IMPORTANT: Bridge requires repository to exist before processing state event
      // So we wait for announcement event to be processed first
      const { KIND_REPOSITORY_STATE: STATE_KIND } = await import("./events");
      if (stateResult.eventId && stateEvent.kind === STATE_KIND) {
        onProgress?.(
          "📡 Waiting for announcement event to be processed by bridge..."
        );

        // Wait for repository to exist on bridge (created by announcement event)
        // Poll up to 10 times with 500ms delay = 5 seconds max wait
        let repoExists = false;
        const maxAttempts = 10;
        const delayMs = 500;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            const existsResponse = await fetch(
              `/api/nostr/repo/exists?ownerPubkey=${encodeURIComponent(
                pubkey
              )}&repo=${encodeURIComponent(actualRepositoryName)}`
            );
            if (existsResponse.ok) {
              const existsData = await existsResponse.json();
              if (existsData.exists === true) {
                repoExists = true;
                console.log(
                  `✅ [Push Repo] Repository exists on bridge (attempt ${
                    attempt + 1
                  }/${maxAttempts})`
                );
                break;
              }
            }
          } catch (checkError: any) {
            console.warn(
              `⚠️ [Push Repo] Error checking repo existence:`,
              checkError?.message
            );
          }

          if (attempt < maxAttempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }

        if (!repoExists) {
          console.warn(
            `⚠️ [Push Repo] Repository not found on bridge after ${maxAttempts} attempts - state event will be processed when repo is created`
          );
          onProgress?.(
            "⚠️ Bridge hasn't processed announcement event yet - state event will be processed when repo exists"
          );
        }

        // Send state event to bridge (even if repo doesn't exist yet - bridge will queue it)
        onProgress?.(
          "📡 Sending state event directly to bridge for immediate processing..."
        );
        try {
          const bridgeResponse = await fetch("/api/nostr/repo/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(stateEvent),
          });
          if (bridgeResponse.ok) {
            const bridgeResult = await bridgeResponse.json();
            console.log(
              `✅ [Push Repo] State event sent directly to bridge:`,
              bridgeResult
            );
            onProgress?.(describeRelayWrite(bridgeResult));
          } else {
            console.warn(
              `⚠️ [Push Repo] Bridge API returned ${bridgeResponse.status} for state event - bridge will receive via relay subscription`
            );
          }
        } catch (bridgeError: any) {
          // Don't fail - bridge will receive via relay subscription
          console.warn(
            `⚠️ [Push Repo] Failed to send state event to bridge API (will receive via relay):`,
            bridgeError?.message
          );
        }
      }

      // CRITICAL: Store state event ID in localStorage (both events are required for "live" status)
      if (stateResult.eventId) {
        storeRepoEventId(
          repoSlug,
          entity,
          result.eventId,
          result.confirmed,
          stateResult.eventId,
          cloneUrls,
          typeof repoEvent?.created_at === "number"
            ? repoEvent.created_at
            : undefined
        );
      }

      // Persist branches/tags from bridge refs so page refresh keeps branch switcher
      if (refs.length > 0) {
        const { persistRepoRefsMetadata } = await import(
          "./publish-with-confirmation"
        );
        const persisted = persistRepoRefsMetadata(
          repoSlug,
          entity,
          refs,
          repo.defaultBranch || "main"
        );
        if (persisted) {
          onProgress?.(
            `✅ Saved ${persisted.branches.length} branch(es) locally (default: ${persisted.defaultBranch})`
          );
        }
      }

      // Tombstones are applied on the bridge during push — clear local markers
      if (typeof window !== "undefined" && normalizedDeletedPaths.length > 0) {
        saveRepoDeletedPaths(entity, repoSlug, []);
        if (storageRepo !== repoSlug) {
          saveRepoDeletedPaths(entity, storageRepo, []);
        }
        console.log(
          `🗑️ [Push Repo] Cleared ${normalizedDeletedPaths.length} local deleted path(s) after push`
        );
      }

      return {
        success: true,
        eventId: result.eventId, // Announcement event ID (for backward compatibility)
        stateEventId: stateResult.eventId, // State event ID (for verification)
        confirmed: result.confirmed && stateResult.confirmed, // Both events must be confirmed
        filesForBridge,
        excludedFromPush,
      };
    } else {
      // First event was published but we couldn't continue to second signature
      // This should only happen if there was an error, not just lack of confirmation
      storeRepoEventId(
        repoSlug,
        entity,
        result.eventId,
        result.confirmed,
        undefined,
        cloneUrls,
        typeof repoEvent?.created_at === "number"
          ? repoEvent.created_at
          : undefined
      );
      setRepoStatus(repoSlug, entity, "local"); // Revert to local if not confirmed
      onProgress?.(
        "⚠️ First event published but second signature could not proceed"
      );

      return {
        success: true,
        eventId: result.eventId,
        confirmed: false,
        filesForBridge,
        excludedFromPush,
      };
    }
  } catch (error: any) {
    // Revert status on error (including user cancellation)
    setRepoStatus(repoSlug, entity, "local");
    onProgress?.("❌ Failed to push");

    // Provide user-friendly error message
    const errorMessage = error?.message || error?.toString() || "Unknown error";
    const isUserCancel =
      errorMessage.includes("cancel") ||
      errorMessage.includes("reject") ||
      errorMessage.includes("User rejected");

    return {
      success: false,
      confirmed: false,
      error: isUserCancel ? "Push canceled" : errorMessage,
      filesForBridge: [],
    };
  }
}
