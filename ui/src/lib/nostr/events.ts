// Nostr event types and utilities for repositories, issues, PRs
import { discussionRepoTagValues } from "@/lib/discussions/repo-scope";
import { normalizeCloneUrlsForNip34Announcement } from "@/lib/nostr/clone-url-quality";
import { enrichRepoLinks } from "@/lib/repos/enrich-repo-links";
import { sanitizeForkedFromField } from "@/lib/repos/fork-attribution";
import { SOURCE_CLEARED_TAG } from "@/lib/repos/source-cleared-tag";
import { resolveRepoUpstreamSource } from "@/lib/repos/upstream-precedence";
import { omitHomeLanRelayUrls } from "@/lib/security/private-network-host";
import { formatSshKeyContent } from "@/lib/ssh/openssh-public-key";

import {
  gitRepositorySignerLabel,
  repositoryStateSignerLabel,
} from "./signer-event-label";

import { getEventHash, getPublicKey, nip19, signEvent } from "nostr-tools";

// Event kinds (from gitnostr protocol + custom for issues/PRs)
export const KIND_REPOSITORY = 51; // gitnostr protocol
export const KIND_REPOSITORY_NIP34 = 30617; // NIP-34: Repository announcements
export const KIND_REPOSITORY_STATE = 30618; // NIP-34: Repository state (refs, branches, commits) - required by ngit clients
export const KIND_REPOSITORY_PERMISSION = 50; // gitnostr protocol
export const KIND_SSH_KEY = 52; // gitnostr protocol
/** NIP-39: External identity claims (i tags). Prefer over kind-0 i tags. */
export const KIND_NIP39_IDENTITIES = 10011;
export const KIND_PATCH = 1617; // NIP-34: Patches
export const KIND_PULL_REQUEST = 1618; // NIP-34: Pull Requests
export const KIND_PR_UPDATE = 1619; // NIP-34: Pull Request Updates
export const KIND_ISSUE = 1621; // NIP-34: Issues
export const KIND_STATUS_OPEN = 1630; // NIP-34: Status - Open
export const KIND_STATUS_APPLIED = 1631; // NIP-34: Status - Applied/Merged (PRs) or Resolved (Issues)
export const KIND_STATUS_CLOSED = 1632; // NIP-34: Status - Closed
export const KIND_STATUS_DRAFT = 1633; // NIP-34: Status - Draft
export const KIND_COVER_NOTE = 1624; // Experimental: PR/issue cover notes (ngit ecosystem)
export const KIND_GRASP_LIST = 10317; // NIP-34: User GRASP list (preferred GRASP servers)
export const KIND_RELAY_LIST = 10002; // NIP-65: Preferred relays (read/write)
export const KIND_GIT_REPOSITORIES_LIST = 10018; // NIP-51: Followed Git repositories list
export const KIND_LABEL_OVERLAY = 1985; // NIP-32: Label overlays for post-hoc metadata
/** NIP-23: Long-form content. Used for repo discussion topics (replies use NIP-22 kind 1111). */
export const KIND_LONG_FORM = 30023;
/** @deprecated Use KIND_LONG_FORM (NIP-23). Kept for backward compatibility. */
export const KIND_DISCUSSION = KIND_LONG_FORM;
export const KIND_BOUNTY = 9806; // Custom: Bounties
export const KIND_COMMENT = 1111; // NIP-22: Comments (was kind 1, migrated to NIP-22)
export const KIND_REACTION = 7; // NIP-25: Reactions
export const KIND_ZAP = 9735; // NIP-57: Zaps
export const KIND_DELETION = 5; // NIP-09: Deletion/Revocation events
export const KIND_CODE_SNIPPET = 1337; // NIP-C0: Code snippets
/** NIP-5A: Root site manifest (one replaceable per pubkey, no `d` tag). */
export const KIND_NSITE_ROOT = 15128;
/** NIP-5A: Named site manifest (addressable per pubkey + `d`). */
export const KIND_NSITE_NAMED = 35128;
/**
 * Kanban board (draft NIP-100 / nips#1665). Addressable.
 * Column ids live on the board; card status uses the column id, not the title.
 */
export const KIND_KANBAN_BOARD = 30301;
/** Kanban card (draft NIP-100 / nips#1665). Addressable. May track a NIP-34 issue or PR. */
export const KIND_KANBAN_CARD = 30302;

function requireNip34Field(
  value: string | undefined,
  fieldName: string,
  eventName: string
): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error(
      `[${eventName}] Missing required NIP-34 field: ${fieldName}`
    );
  }
  return normalized;
}

export interface RepositoryEvent {
  repositoryName: string;
  name?: string; // NIP-34: Human-readable project name (for "name" tag)
  publicRead: boolean;
  publicWrite: boolean;
  gitSshBase?: string;
  description?: string;
  tags?: string[];
  zapPolicy?: {
    splits: Array<{ pubkey: string; weight: number }>;
  };
  // GRASP protocol: clone and relays tags
  clone?: string[]; // Array of git server URLs (e.g., ["https://gittr.space", "https://relay.ngit.dev"])
  relays?: string[]; // Array of Nostr relay URLs (e.g., ["wss://relay.noderunners.network", "wss://gitnostr.com"])
  // Extended metadata for full repo info
  sourceUrl?: string;
  /**
   * Owner dropped the forge source on purpose. The card gets `source-cleared`
   * and no `source` tag, even if an older clone URL still mentions that host.
   */
  omitForgeSource?: boolean;
  forkedFrom?: string;
  readme?: string;
  files?: Array<{ type: string; path: string; size?: number }>;
  stars?: number;
  forks?: number;
  languages?: Record<string, number>;
  topics?: string[];
  contributors?: Array<{
    pubkey?: string;
    name?: string;
    picture?: string;
    weight: number;
    githubLogin?: string;
  }>;
  defaultBranch?: string;
  branches?: Array<{ name: string; commit?: string }>;
  // TODO: Extend releases to include asset URLs from Blossom (NIP-96) uploads
  // Current: Only metadata (tag, name, description, createdAt)
  // Planned: Add assets array with Blossom URLs, optional payment requirements
  releases?: Array<{
    tag: string;
    name: string;
    description?: string;
    createdAt?: number;
  }>;
  logoUrl?: string;
  requiredApprovals?: number;
  pushCostSats?: number;
  // Deletion marker - if true, owner has marked this repo as deleted on Nostr
  deleted?: boolean;
  archived?: boolean; // Alternative to deleted - marks repo as archived but not deleted
  // Repository links (docs, social media, Discord/Slack, YouTube, etc.)
  links?: Array<{
    type:
      | "docs"
      | "discord"
      | "slack"
      | "youtube"
      | "twitter"
      | "github"
      | "other";
    url: string;
    label?: string;
  }>;
}

export interface IssueEvent {
  repoEntity: string; // Owner entity (npub or pubkey)
  repoName: string; // Repository identifier (matches "d" tag in announcement)
  ownerPubkey: string; // Full 64-char hex pubkey of repository owner (for "a" tag)
  earliestUniqueCommit?: string; // Earliest unique commit ID (for "r" tag)
  title: string;
  description: string; // Description text (will be used as markdown content in NIP-34 event)
  labels?: string[];
  assignees?: string[];
  status: "open" | "closed"; // Note: Status should be set via separate status events (kinds 1630-1632)
  // Bounties, code snippets, etc. are handled via separate events, not in issue content
  projectId?: string;
  milestoneId?: string;
}

export interface DiscussionEvent {
  repoEntity: string;
  repoName: string;
  title: string;
  description: string;
  ownerPubkey?: string; // Optional NIP-34 repository owner for interop tags
  earliestUniqueCommit?: string; // Optional NIP-34 "r" tag for repo-level correlation
  category?: string;
  status?: "open" | "closed";
  /** NIP-23 replaceable identifier (d tag). If not set, createDiscussionEvent will generate one. */
  identifier?: string;
}

export interface GitRepositoriesListEvent {
  repoAddresses: string[]; // NIP-34 "a" addresses, e.g. 30617:<pubkey>:<repo-id>
}

export interface LabelOverlayEvent {
  targetAddress?: string; // NIP-32 target "a" tag
  targetEventId?: string; // NIP-32 target "e" tag
  labels?: string[]; // NIP-32 labels ("l")
  labelNamespace?: string; // NIP-32 namespace ("L"), default "git"
  subject?: string; // Optional subject overlay using "#subject" label convention
}

export interface PatchEvent {
  repoEntity: string; // Owner entity (npub or pubkey)
  repoName: string; // Repository identifier (matches "d" tag in announcement)
  ownerPubkey: string; // Full 64-char hex pubkey of repository owner (for "a" tag)
  earliestUniqueCommit?: string; // Earliest unique commit ID (for "r" tag)
  patchContent: string; // Contents of `git format-patch` output - REQUIRED
  isRoot?: boolean; // If true, this is the first patch in a series (adds "root" tag)
  isRootRevision?: boolean; // If true, this is the first patch in a revision (adds "root-revision" tag)
  previousPatchEventId?: string; // Event ID of previous patch in series (for NIP-10 reply tag)
  rootPatchEventId?: string; // Event ID of original root patch (for first patch in revision)
  currentCommitId?: string; // Current commit ID (for "commit" and "r" tags)
  parentCommitId?: string; // Parent commit ID (for "parent-commit" tag)
  commitPgpSig?: string; // PGP signature (or empty string for unsigned) - for "commit-pgp-sig" tag
  committer?: {
    name: string;
    email: string;
    timestamp: number; // Unix timestamp
    timezoneOffset: number; // Timezone offset in minutes
  }; // For "committer" tag: ["committer", name, email, timestamp, timezoneOffset]
  notifyUsers?: string[]; // Additional users to notify (for "p" tags)
}

export interface PullRequestEvent {
  repoEntity: string; // Owner entity (npub or pubkey)
  repoName: string; // Repository identifier (matches "d" tag in announcement)
  ownerPubkey: string; // Full 64-char hex pubkey of repository owner (for "a" tag)
  earliestUniqueCommit?: string; // Earliest unique commit ID (for "r" tag)
  title: string;
  description: string; // Description text (will be used as markdown content in NIP-34 event)
  baseBranch: string;
  headBranch?: string;
  currentCommitId?: string; // Tip of PR branch (for "c" tag) - REQUIRED
  cloneUrls?: string[]; // At least one git clone URL (for "clone" tag) - REQUIRED
  branchName?: string; // Recommended branch name (for "branch-name" tag)
  mergeBase?: string; // Most recent common ancestor with target branch (for "merge-base" tag)
  rootPatchEventId?: string; // If PR is revision of existing patch (for "e" tag)
  labels?: string[];
  assignees?: string[];
  reviewers?: string[];
  status: "open" | "merged" | "closed"; // Note: Status should be set via separate status events (kinds 1630-1632)
  linkedIssue?: string; // Event ID of linked issue
  // changedFiles, etc. are handled via separate events or custom tags, not in PR content
}

export interface CommentEvent {
  replyTo?: string; // Event ID (NIP-10)
  repoEntity?: string;
  repoName?: string;
  issueId?: string;
  prId?: string;
  patchId?: string; // Patch event ID (for NIP-22 comments on patches)
  rootKind?: number; // NIP-22 root kind (stringified in tags)
  rootPubkey?: string; // NIP-22 root author pubkey (P tag)
  parentKind?: number; // NIP-22 parent kind (stringified in tags)
  parentPubkey?: string; // NIP-22 parent author pubkey (p tag)
  content: string;
}

export interface GraspListEvent {
  graspServers: string[]; // GRASP service websocket URLs (wss://) in order of preference
  // Content is empty per NIP-34 spec
}

export interface BountyEvent {
  issueId: string; // Event ID or local ID of the issue
  repoEntity: string;
  repoName: string;
  amount: number; // sats
  status: "pending" | "paid" | "released" | "claimed";
  // LNURL-withdraw system (new)
  withdrawId?: string;
  lnurl?: string;
  withdrawUrl?: string;
  // Legacy invoice system (for backwards compatibility)
  invoice?: string;
  paymentHash?: string;
  // Metadata
  creator: string; // Pubkey of bounty creator
  createdAt?: number;
  releasedAt?: number;
  claimedAt?: number;
  claimedBy?: string; // Pubkey of PR author who claimed
}

export interface SSHKeyEvent {
  publicKey: string; // Format: "<key-type> <base64-key> <title>"
  title?: string;
}

export interface CodeSnippetEvent {
  content: string; // The actual code
  language?: string; // From 'l' tag (lowercase, e.g., "javascript", "python")
  extension?: string; // From 'extension' tag (without dot, e.g., "js", "py")
  name?: string; // From 'name' tag (commonly a filename, e.g., "hello-world.js")
  description?: string; // From 'description' tag
  runtime?: string; // From 'runtime' tag (e.g., "node v22.23.4", "python 3.11")
  license?: string[]; // From 'license' tags (SPDX identifiers, can be multiple)
  dependencies?: string[]; // From 'dep' tags (can be repeated)
  repo?: string; // From 'repo' tag (URL or NIP-34 format: "30617:<pubkey>:<d tag>")
  repoRelay?: string; // Recommended relay for repo event (additional parameter on 'repo' tag)
}

/** Build kind 30617 payload (unsigned). Caller sets id/sig. */
export function buildUnsignedRepositoryEvent(
  repo: RepositoryEvent,
  pubkeyHex: string
): {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  pubkey: string;
  id: string;
  sig: string;
} {
  const pubkey = pubkeyHex.toLowerCase();

  // NIP-34: Build tags array with all required metadata
  const tags: string[][] = [
    ["d", repo.repositoryName], // Replaceable event identifier (NIP-34 required)
  ];

  // NIP-34: Add name tag (human-readable project name)
  // CRITICAL: Always include "name" tag for discoverability by other clients
  // Use repo.name if available, otherwise fallback to repositoryName
  const repoName = (repo as any).name || repo.repositoryName;
  if (repoName) {
    tags.push(["name", repoName]);
  }

  // NIP-34: description tag (omit auto-generated "Repository: …" placeholders)
  const description = (repo.description || "").trim();
  const placeholder = `repository: ${(
    repoName ||
    repo.repositoryName ||
    ""
  ).toLowerCase()}`;
  if (description && description.toLowerCase() !== placeholder) {
    tags.push(["description", description]);
  }

  // NIP-34: one "clone" tag with multiple git URLs (values at indices 1..n).
  // Never publish host-only values like https://git.gittr.space — expand to a
  // full path with **npub** (NIP-34 / other clients). On disk the bridge stores
  // hex and exposes npub→hex symlinks for HTTPS.
  let ownerNpub = pubkey;
  try {
    ownerNpub = nip19.npubEncode(pubkey);
  } catch {
    ownerNpub = pubkey;
  }
  const fallbackGitServerUrl =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_GIT_SERVER_URL || null
      : null;
  const cleanedClone = normalizeCloneUrlsForNip34Announcement({
    cloneUrls: repo.clone,
    ownerNpub,
    ownerHex: pubkey,
    repoName: repo.repositoryName,
    fallbackGitServerUrl,
  }).slice(0, 12);
  if (cleanedClone.length > 0) {
    tags.push(["clone", ...cleanedClone]);
  }

  // NIP-34: one "relays" tag with multiple relay URLs.
  // Never copy home Umbrel / Tailscale / localhost into a public announcement
  // (shakespeare.diy did that; umbrel.local then probes every visitor's LAN).
  if (repo.relays && repo.relays.length > 0) {
    const cleaned = omitHomeLanRelayUrls(
      repo.relays.map((relay) =>
        relay.startsWith("wss://") || relay.startsWith("ws://")
          ? relay
          : `wss://${relay}`
      )
    ).slice(0, 12);
    if (cleaned.length > 0) {
      tags.push(["relays", ...cleaned]);
    }
  }

  // NIP-34: Add topics/tags
  if (repo.tags && repo.tags.length > 0) {
    repo.tags.forEach((tag) => {
      tags.push(["t", tag]);
    });
  }

  // Same link merge as Push (Settings docs + homepage + Apps — never invent Pages)
  let announcementLinks = Array.isArray(repo.links) ? [...repo.links] : [];
  try {
    announcementLinks = enrichRepoLinks({
      existing: announcementLinks,
      sourceUrl: repo.sourceUrl,
      announcedAppId: (repo as any).announcedAppId || null,
      siteOrigin:
        typeof process !== "undefined"
          ? process.env.NEXT_PUBLIC_SITE_URL || null
          : null,
    });
  } catch {
    /* keep repo.links as-is */
  }

  // NIP-34: Add web tag(s) — project websites/docs only (not logo; use image separately)
  const webVals: string[] = [];
  announcementLinks.forEach((link) => {
    if (
      link.url &&
      (link.url.startsWith("http://") || link.url.startsWith("https://"))
    ) {
      webVals.push(link.url);
    }
  });
  if (webVals.length > 0) {
    tags.push(["web", ...webVals]);
  }

  if (
    typeof repo.pushCostSats === "number" &&
    Number.isFinite(repo.pushCostSats) &&
    repo.pushCostSats >= 0
  ) {
    tags.push(["push_cost_sats", String(Math.floor(repo.pushCostSats))]);
  }

  // NIP-34: Add maintainers tags (from contributors + owner)
  // CRITICAL: Always include event publisher (owner) as maintainer for discoverability
  const maintainerPubkeys = new Set<string>();

  // Add event publisher (owner) as maintainer
  if (pubkey && /^[0-9a-f]{64}$/i.test(pubkey)) {
    maintainerPubkeys.add(pubkey);
  }

  // Add contributors as maintainers
  if (repo.contributors && Array.isArray(repo.contributors)) {
    repo.contributors.forEach((contributor) => {
      const contributorPubkey = contributor.pubkey;
      // Only add if pubkey is valid (64 hex chars)
      if (contributorPubkey && /^[0-9a-f]{64}$/i.test(contributorPubkey)) {
        maintainerPubkeys.add(contributorPubkey);
      }
    });
  }

  // NIP-34: one "maintainers" tag with multiple hex pubkeys (ngit and other Nostr git clients expect hex)
  if (maintainerPubkeys.size > 0) {
    tags.push([
      "maintainers",
      ...Array.from(maintainerPubkeys).map((pk) => pk.toLowerCase()),
    ]);
  }

  // NIP-34: Add "r" tag with "euc" marker for earliest unique commit (optional but recommended)
  // This helps identify repos among forks and group related repos
  // Note: We don't have commit history in RepositoryEvent interface, so this is skipped
  // It can be added in push-repo-to-nostr.ts where we have access to commits

  // NIP-34 / gittr: `source` = forge provenance for refetch.
  // `forkedFrom` = real parent only (GitHub parent or gittr /npub/repo), never this repo's own URL.
  // omitForgeSource is an intentional drop (dead forge). Do not copy an older URL back.
  const forgeUpstream = repo.omitForgeSource
    ? ""
    : resolveRepoUpstreamSource(repo);
  if (repo.omitForgeSource) {
    tags.push([SOURCE_CLEARED_TAG, "true"]);
  } else if (forgeUpstream) {
    const clean = forgeUpstream.replace(/\.git$/, "");
    tags.push(["source", clean]);
  }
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
    tags.push(["forkedFrom", forkAttr]);
  }

  // NIP-34: Add link tags if present
  announcementLinks.forEach((link) => {
    if (
      link.url &&
      typeof link.url === "string" &&
      link.url.trim().length > 0
    ) {
      const linkType = (link.type || "other").toString();
      const linkTag: string[] = ["link", linkType, link.url.trim()];
      if (
        link.label &&
        typeof link.label === "string" &&
        link.label.trim().length > 0
      ) {
        linkTag.push(link.label.trim());
      }
      tags.push(linkTag);
    }
  });

  // Privacy tags are included so clients can render visibility consistently.
  // We keep bridge-side access control as the source of truth for enforcement.
  const normalizedPublicRead = repo.publicRead !== false;
  const normalizedPublicWrite = repo.publicWrite === true;
  tags.push(["public-read", normalizedPublicRead ? "true" : "false"]);
  tags.push(["public-write", normalizedPublicWrite ? "true" : "false"]);

  // Soft-delete / archive markers (gittr extension; replaceable 30617 with same `d`)
  const isDeleted = repo.deleted === true;
  const isArchived = !isDeleted && repo.archived === true;
  if (isDeleted) {
    tags.push(["deleted", "true"]);
    tags.push(["status", "deleted"]);
  } else if (isArchived) {
    tags.push(["archived", "true"]);
    tags.push(["status", "archived"]);
  }

  // Signers show `content` and the `alt` tag, not the `d` tag. Name the repo
  // there. Tags stay the NIP-34 source of truth. Soft-delete still uses JSON
  // content so older clients that only parse content keep hiding the repo.
  const signerLabel = gitRepositorySignerLabel(
    repoName || repo.repositoryName
  );
  tags.push(["alt", signerLabel]);
  let content = signerLabel;
  if (isDeleted || isArchived) {
    content = JSON.stringify({
      name: repoName || repo.repositoryName,
      deleted: isDeleted,
      archived: isArchived,
      publicRead: normalizedPublicRead,
      publicWrite: false,
    });
  }

  const event = {
    kind: KIND_REPOSITORY_NIP34, // NIP-34: Use kind 30617 instead of 51
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content,
    pubkey,
    id: "",
    sig: "",
  };

  return event;
}

// Create and sign a Nostr repository event (local nsec)
export function createRepositoryEvent(
  repo: RepositoryEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);
  const event = buildUnsignedRepositoryEvent(repo, pubkey);
  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

/** Sign kind 30617 with NIP-07 (Alby, nos2x, etc.). */
export async function createRepositoryEventNip07(
  repo: RepositoryEvent,
  nostr: NonNullable<Window["nostr"]>
): Promise<any> {
  const pubkey = (await nostr.getPublicKey()).toLowerCase();
  const event = buildUnsignedRepositoryEvent(repo, pubkey);
  event.id = getEventHash(event);
  return nostr.signEvent(event);
}

export function createCodeSnippetEvent(
  snippet: CodeSnippetEvent,
  pubkey: string, // Changed: accept pubkey directly instead of deriving from privateKey
  privateKey?: string // Optional: only needed if signing with private key
): any {
  const tags: string[][] = [];

  // NIP-C0: Add language tag (lowercase)
  if (snippet.language) {
    tags.push(["l", snippet.language.toLowerCase()]);
  }

  // NIP-C0: Add extension tag (without dot)
  if (snippet.extension) {
    tags.push(["extension", snippet.extension.replace(/^\./, "")]);
  }

  // NIP-C0: Add name tag (filename)
  if (snippet.name) {
    tags.push(["name", snippet.name]);
  }

  // NIP-C0: Add description tag
  if (snippet.description) {
    tags.push(["description", snippet.description]);
  }

  // NIP-C0: Add runtime tag
  if (snippet.runtime) {
    tags.push(["runtime", snippet.runtime]);
  }

  // NIP-C0: Add license tags (can be multiple)
  if (snippet.license && snippet.license.length > 0) {
    snippet.license.forEach((license) => {
      tags.push(["license", license]);
    });
  }

  // NIP-C0: Add dependency tags (can be repeated)
  if (snippet.dependencies && snippet.dependencies.length > 0) {
    snippet.dependencies.forEach((dep) => {
      tags.push(["dep", dep]);
    });
  }

  // NIP-C0: Add repo tag (URL or NIP-34 format: "30617:<pubkey>:<d tag>")
  if (snippet.repo) {
    if (snippet.repoRelay) {
      // Add relay as additional parameter
      tags.push(["repo", snippet.repo, snippet.repoRelay]);
    } else {
      tags.push(["repo", snippet.repo]);
    }
  }

  const event = {
    kind: KIND_CODE_SNIPPET,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: snippet.content, // NIP-C0: content contains the actual code
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);

  // Only sign if privateKey is provided (for non-NIP-07 signing)
  if (privateKey) {
    event.sig = signEvent(event, privateKey);
  }

  return event;
}

/**
 * Pick the branch name for NIP-34 ["HEAD", "ref: refs/heads/<name>"] so it always
 * matches a refs/heads/* entry present in `refs` when possible. Mismatch (e.g. HEAD
 * points at main while the only ref is develop) breaks git clone for other Nostr git clients.
 */
export function resolveNip34HeadBranchName(
  refs: Array<{ ref: string; commit: string }>,
  preferredBranch?: string | null
): string {
  const heads = refs
    .filter(
      (r) =>
        r.ref && typeof r.ref === "string" && r.ref.startsWith("refs/heads/")
    )
    .map((r) => ({
      ref: r.ref,
      branch: r.ref.replace(/^refs\/heads\//i, ""),
      commit: (r.commit || "").trim(),
    }));

  const isBotBranch = (name: string) =>
    /^(dependabot|renovate)\//i.test((name || "").trim());

  const pref = (preferredBranch || "").trim().toLowerCase();
  if (pref) {
    const exact = heads.find((h) => h.branch.toLowerCase() === pref);
    if (exact) return exact.branch;
  }
  for (const canonical of ["main", "master"]) {
    const match = heads.find(
      (h) => h.branch.toLowerCase() === canonical && h.commit.length > 0
    );
    if (match) return match.branch;
  }
  const withCommit = heads.find(
    (h) => h.commit.length > 0 && !isBotBranch(h.branch)
  );
  if (withCommit) return withCommit.branch;
  if (heads[0]) return heads[0].branch;
  const trimmed = (preferredBranch || "").trim();
  if (trimmed) return trimmed;
  return "main";
}

// Create and sign a Nostr repository state event (kind 30618)
// Per NIP-34: https://nips.nostr.com/34#repository-state-announcements
// This contains repository refs, branches, and commits - required by ngit and other Nostr git clients
export function createRepositoryStateEvent(
  repositoryName: string,
  refs: Array<{ ref: string; commit: string }>, // e.g., [{ ref: "refs/heads/main", commit: "abc123..." }]
  privateKey: string,
  defaultBranchRef: string | null = null // Optional: preferred branch ref for HEAD (must match a ref when possible)
): any {
  const pubkey = getPublicKey(privateKey);

  // NIP-34 state event: Build tags array
  // Per NIP-34 spec: tags are ["refs/heads/main", "commit-id"] format
  // The ref path itself is the tag name, commit-id is the tag value
  const tags: string[][] = [
    ["d", repositoryName], // Replaceable event identifier (NIP-34 required) - matches repo-id from announcement
  ];

  // Add refs as tags per NIP-34 spec
  // Format: ["refs/heads/main", "abc123..."] where ref path is tag name, commit-id is tag value
  // Include refs even without commits (bridge will update them later)
  refs.forEach((ref) => {
    if (ref.ref && typeof ref.ref === "string") {
      tags.push([ref.ref, ref.commit || ""]); // NIP-34: ref path is tag name, commit is value
    }
  });

  // HEAD tag must name a branch that exists in this state event's refs (when possible).
  const preferredName =
    defaultBranchRef &&
    typeof defaultBranchRef === "string" &&
    defaultBranchRef.startsWith("refs/heads/")
      ? defaultBranchRef.replace(/^refs\/heads\//i, "")
      : null;
  const headBranch = resolveNip34HeadBranchName(refs, preferredName);
  tags.push(["HEAD", `ref: refs/heads/${headBranch}`]);

  // Amber shows this line. The refs stay in the tags.
  const content = repositoryStateSignerLabel(repositoryName);
  tags.push(["alt", content]);

  const event = {
    kind: KIND_REPOSITORY_STATE, // NIP-34: Use kind 30618 for state events
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content, // NIP-34: content is empty
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr issue event (NIP-34 kind 1621)
// Per NIP-34: https://nips.nostr.com/34#issues
export function createIssueEvent(issue: IssueEvent, privateKey: string): any {
  const pubkey = getPublicKey(privateKey);
  const repoName = requireNip34Field(issue.repoName, "repoName", "issue");
  const ownerPubkey = requireNip34Field(
    issue.ownerPubkey,
    "ownerPubkey",
    "issue"
  );
  const earliestUniqueCommit = requireNip34Field(
    issue.earliestUniqueCommit,
    "r (earliestUniqueCommit)",
    "issue"
  );
  const title = requireNip34Field(issue.title, "subject", "issue");

  // NIP-34 required tags
  const tags: string[][] = [
    // ["a", "30617:<base-repo-owner-pubkey>:<base-repo-id>"] - REQUIRED
    ["a", `30617:${ownerPubkey}:${repoName}`],
    // ["r", "<earliest-unique-commit-id-of-repo>"] - REQUIRED (helps clients subscribe to all issues for a repo)
    ["r", earliestUniqueCommit],
    // ["p", "<repository-owner>"] - REQUIRED
    ["p", ownerPubkey],
    // ["subject", "<issue-subject>"] - REQUIRED
    ["subject", title],
  ];

  // Optional tags
  if (issue.labels && issue.labels.length > 0) {
    issue.labels.forEach((label) => tags.push(["t", label]));
  }

  // Note: assignees, projectId, milestoneId are custom extensions - not in NIP-34 spec
  // We'll keep them for backward compatibility but they're not standard
  if (issue.assignees && issue.assignees.length > 0) {
    issue.assignees.forEach((assignee) =>
      tags.push(["p", assignee, "assignee"])
    );
  }

  if (issue.projectId) {
    tags.push(["project", issue.projectId]);
  }

  if (issue.milestoneId) {
    tags.push(["milestone", issue.milestoneId]);
  }

  // NIP-34: Content is markdown text, not JSON
  const event = {
    kind: KIND_ISSUE, // NIP-34: kind 1621
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: issue.description, // Markdown text per NIP-34
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr patch event (NIP-34 kind 1617)
// Per NIP-34: https://nips.nostr.com/34#patches
// Patches SHOULD be used if each event is under 60kb, otherwise PRs SHOULD be used
export function createPatchEvent(patch: PatchEvent, privateKey: string): any {
  const pubkey = getPublicKey(privateKey);
  const repoName = requireNip34Field(patch.repoName, "repoName", "patch");
  const ownerPubkey = requireNip34Field(
    patch.ownerPubkey,
    "ownerPubkey",
    "patch"
  );
  const earliestUniqueCommit = requireNip34Field(
    patch.earliestUniqueCommit,
    "r (earliestUniqueCommit)",
    "patch"
  );

  // NIP-34 required tags
  const tags: string[][] = [
    // ["a", "30617:<base-repo-owner-pubkey>:<base-repo-id>"] - REQUIRED
    ["a", `30617:${ownerPubkey}:${repoName}`],
    // ["r", "<earliest-unique-commit-id-of-repo>"] - REQUIRED (helps clients subscribe to all patches for a repo)
    ["r", earliestUniqueCommit],
    // ["p", "<repository-owner>"] - REQUIRED
    ["p", ownerPubkey],
  ];

  // Optional: Notify other users
  if (patch.notifyUsers && patch.notifyUsers.length > 0) {
    patch.notifyUsers.forEach((user) => tags.push(["p", user]));
  }

  // NIP-34: Tag structure for patches
  // - ["t", "root"] - for first patch in a series (omitted for additional patches)
  // - ["t", "root-revision"] - for first patch in a revision
  if (patch.isRoot) {
    tags.push(["t", "root"]);
  }
  if (patch.isRootRevision) {
    tags.push(["t", "root-revision"]);
  }

  // NIP-10 threading: Patches in a patch set SHOULD include e reply tag pointing to previous patch
  // First patch revision SHOULD include e reply to original root patch
  if (patch.previousPatchEventId) {
    tags.push(["e", patch.previousPatchEventId, "", "reply"]);
  }
  if (patch.rootPatchEventId && patch.isRootRevision) {
    tags.push(["e", patch.rootPatchEventId, "", "reply"]);
  }

  // Optional tags for stable commit IDs (per NIP-34 spec)
  if (patch.currentCommitId) {
    tags.push(["commit", patch.currentCommitId]);
    tags.push(["r", patch.currentCommitId]); // So clients can find existing patches for a specific commit
  }

  if (patch.parentCommitId) {
    tags.push(["parent-commit", patch.parentCommitId]);
  }

  if (patch.commitPgpSig !== undefined) {
    tags.push(["commit-pgp-sig", patch.commitPgpSig || ""]); // Empty string for unsigned commit
  }

  if (patch.committer) {
    tags.push([
      "committer",
      patch.committer.name,
      patch.committer.email,
      String(patch.committer.timestamp),
      String(patch.committer.timezoneOffset),
    ]);
  }

  // NIP-34: Content is the patch itself (contents of `git format-patch`)
  const event = {
    kind: KIND_PATCH, // NIP-34: kind 1617
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: patch.patchContent, // Contents of `git format-patch` output
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr pull request event (NIP-34 kind 1618)
// Per NIP-34: https://nips.nostr.com/34#pull-requests
export function createPullRequestEvent(
  pr: PullRequestEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);
  const repoName = requireNip34Field(pr.repoName, "repoName", "pull-request");
  const ownerPubkey = requireNip34Field(
    pr.ownerPubkey,
    "ownerPubkey",
    "pull-request"
  );
  const earliestUniqueCommit = requireNip34Field(
    pr.earliestUniqueCommit,
    "r (earliestUniqueCommit)",
    "pull-request"
  );
  const title = requireNip34Field(pr.title, "subject", "pull-request");
  const currentCommitId = requireNip34Field(
    pr.currentCommitId,
    "c (currentCommitId)",
    "pull-request"
  );
  if (!pr.cloneUrls || pr.cloneUrls.length === 0) {
    throw new Error(
      "[pull-request] Missing required NIP-34 field: clone (at least one URL)"
    );
  }

  // NIP-34 required tags
  const tags: string[][] = [
    // ["a", "30617:<base-repo-owner-pubkey>:<base-repo-id>"] - REQUIRED
    ["a", `30617:${ownerPubkey}:${repoName}`],
    // ["r", "<earliest-unique-commit-id-of-repo>"] - REQUIRED (helps clients subscribe to all PRs for a repo)
    ["r", earliestUniqueCommit],
    // ["p", "<repository-owner>"] - REQUIRED
    ["p", ownerPubkey],
    // ["subject", "<PR-subject>"] - REQUIRED
    ["subject", title],
    // ["c", "<current-commit-id>"] - REQUIRED (tip of the PR branch)
    ["c", currentCommitId],
    // ["clone", "<clone-url>", ...] - REQUIRED (at least one git clone URL where commit can be downloaded)
    [
      "clone",
      ...pr.cloneUrls
        .map((url) => String(url).trim())
        .filter((url) => url.length > 0),
    ],
  ];

  // Optional tags
  if (pr.branchName) {
    tags.push(["branch-name", pr.branchName]);
  }

  if (pr.mergeBase) {
    tags.push(["merge-base", pr.mergeBase]);
  }

  if (pr.rootPatchEventId) {
    // If PR is a revision of an existing patch
    tags.push(["e", pr.rootPatchEventId, "", "root"]);
  }

  if (pr.labels && pr.labels.length > 0) {
    pr.labels.forEach((label) => tags.push(["t", label]));
  }

  // Note: assignees, reviewers, linkedIssue are custom extensions - not in NIP-34 spec
  // We'll keep them for backward compatibility but they're not standard
  if (pr.assignees && pr.assignees.length > 0) {
    pr.assignees.forEach((assignee) => tags.push(["p", assignee, "assignee"]));
  }

  if (pr.reviewers && pr.reviewers.length > 0) {
    pr.reviewers.forEach((reviewer) => tags.push(["p", reviewer, "reviewer"]));
  }

  if (pr.linkedIssue) {
    tags.push(["e", pr.linkedIssue, "", "linked"]);
  }

  // NIP-34: Content is markdown text, not JSON
  const event = {
    kind: KIND_PULL_REQUEST, // NIP-34: kind 1618
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: pr.description, // Markdown text per NIP-34
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr pull request update event (NIP-34 kind 1619)
// Per NIP-34: https://nips.nostr.com/34#pull-request-updates
export function createPullRequestUpdateEvent(
  prUpdate: {
    ownerPubkey: string; // Repository owner pubkey
    repoName: string; // Repository identifier
    earliestUniqueCommit?: string; // Earliest unique commit ID
    pullRequestEventId: string; // Event ID of the PR being updated
    pullRequestAuthor: string; // Pubkey of PR author
    currentCommitId: string; // Updated tip of PR branch
    cloneUrls: string[]; // At least one git clone URL
    mergeBase?: string; // Most recent common ancestor with target branch
  },
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);

  // NIP-34 required tags
  const tags: string[][] = [
    // ["a", "30617:<base-repo-owner-pubkey>:<base-repo-id>"] - REQUIRED
    ["a", `30617:${prUpdate.ownerPubkey}:${prUpdate.repoName}`],
    // ["r", "<earliest-unique-commit-id-of-repo>"] - REQUIRED
    ...(prUpdate.earliestUniqueCommit
      ? [["r", prUpdate.earliestUniqueCommit]]
      : []),
    // ["p", "<repository-owner>"] - REQUIRED
    ["p", prUpdate.ownerPubkey],
    // NIP-22 tags for PR update
    ["E", prUpdate.pullRequestEventId], // PR event ID
    ["P", prUpdate.pullRequestAuthor], // PR author
    // ["c", "<current-commit-id>"] - REQUIRED (updated tip of PR)
    ["c", prUpdate.currentCommitId],
    // ["clone", "<clone-url>", ...] - REQUIRED
    [
      "clone",
      ...prUpdate.cloneUrls
        .map((url) => String(url).trim())
        .filter((url) => url.length > 0),
    ],
  ];

  // Optional tags
  if (prUpdate.mergeBase) {
    tags.push(["merge-base", prUpdate.mergeBase]);
  }

  // NIP-34: Content is empty string for PR updates
  const event = {
    kind: KIND_PR_UPDATE, // NIP-34: kind 1619
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: "", // Empty per NIP-34
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr status event (NIP-34 kinds 1630-1633)
// Per NIP-34: https://nips.nostr.com/34#status
export function createStatusEvent(
  status: {
    statusKind: 1630 | 1631 | 1632 | 1633; // Open, Applied/Merged, Closed, Draft
    rootEventId: string; // Issue, PR, or patch event ID
    acceptedRevisionId?: string; // For when revisions are applied (kind 1631)
    ownerPubkey: string; // Repository owner
    rootEventAuthor: string; // Author of root event (issue/PR/patch)
    revisionAuthor?: string; // Author of revision (for kind 1631)
    repoName?: string; // Repository identifier (for optional "a" tag)
    earliestUniqueCommit?: string; // For optional "r" tag
    /** Root event kind (1618 PR / 1621 issue / 1617 patch) — optional gittr `k` tag for filters. */
    rootKind?: 1617 | 1618 | 1621;
    appliedPatchIds?: Array<{
      eventId: string;
      relayUrl?: string;
      pubkey: string;
    }>; // For kind 1631
    mergeCommitId?: string; // For kind 1631 when merged
    appliedCommitIds?: string[]; // For kind 1631 when applied as commits
    content?: string; // Markdown text (optional)
  },
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);

  // NIP-34 required tags
  const tags: string[][] = [
    // ["e", "<issue-or-PR-or-original-root-patch-id-hex>", "", "root"] - REQUIRED
    ["e", status.rootEventId, "", "root"],
    // ["p", "<repository-owner>"] - REQUIRED
    ["p", status.ownerPubkey],
    // ["p", "<root-event-author>"] - REQUIRED
    ["p", status.rootEventAuthor],
  ];

  // Optional gittr extension: NIP-34 does not define `k`, but clients historically
  // filtered status by `#k` — publish it so new events match those filters too.
  if (status.rootKind) {
    tags.push(["k", String(status.rootKind)]);
  }

  // For kind 1631 (Applied/Merged), include accepted revision
  if (status.statusKind === 1631 && status.acceptedRevisionId) {
    tags.push(["e", status.acceptedRevisionId, "", "reply"]);
  }

  // Include revision author if provided
  if (status.revisionAuthor) {
    tags.push(["p", status.revisionAuthor]);
  }

  // Optional tags for improved subscription filter efficiency
  if (status.repoName) {
    tags.push(["a", `30617:${status.ownerPubkey}:${status.repoName}`]);
  }

  if (status.earliestUniqueCommit) {
    tags.push(["r", status.earliestUniqueCommit]);
  }

  // For kind 1631 (Applied/Merged)
  if (status.statusKind === 1631) {
    // Applied/merged patch/PR event IDs
    if (status.appliedPatchIds && status.appliedPatchIds.length > 0) {
      status.appliedPatchIds.forEach(({ eventId, relayUrl, pubkey }) => {
        const qTag = ["q", eventId];
        if (relayUrl) qTag.push(relayUrl);
        if (pubkey) qTag.push(pubkey);
        tags.push(qTag);
      });
    }

    // Merge commit (when merged)
    if (status.mergeCommitId) {
      tags.push(["merge-commit", status.mergeCommitId]);
      tags.push(["r", status.mergeCommitId]);
    }

    // Applied as commits (when applied)
    if (status.appliedCommitIds && status.appliedCommitIds.length > 0) {
      tags.push(["applied-as-commits", ...status.appliedCommitIds]);
      status.appliedCommitIds.forEach((commitId) => {
        tags.push(["r", commitId]);
      });
    }
  }

  const event: any = {
    kind: status.statusKind, // NIP-34: 1630, 1631, 1632, or 1633
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: status.content || "", // Markdown text (optional)
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Unsigned NIP-23 (kind 30023) discussion topic. Replies MUST use NIP-22 kind 1111.
export function buildUnsignedDiscussionEvent(
  discussion: DiscussionEvent,
  pubkeyHex: string,
  now = Math.floor(Date.now() / 1000)
): any {
  const pubkey = pubkeyHex.toLowerCase();
  const status = discussion.status || "open";
  const d =
    discussion.identifier ??
    `${discussion.repoEntity}/${discussion.repoName}/${now}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;

  const repoTags = discussionRepoTagValues(
    discussion.repoEntity,
    discussion.repoName,
    discussion.ownerPubkey
  );
  const tags: string[][] = [
    ["d", d],
    ["title", discussion.title],
    ["subject", discussion.title], // Improves compatibility with issue-centric UIs
    ["summary", discussion.description.slice(0, 200)],
    ["published_at", String(now)],
    ...repoTags.map((value) => ["repo", value]),
    ["status", status],
  ];
  if (
    discussion.ownerPubkey &&
    /^[0-9a-f]{64}$/i.test(discussion.ownerPubkey)
  ) {
    // Optional NIP-34 repository pointer tags for cross-client repo correlation.
    tags.push(["a", `30617:${discussion.ownerPubkey}:${discussion.repoName}`]);
    tags.push(["p", discussion.ownerPubkey]);
  }
  if (discussion.earliestUniqueCommit) {
    tags.push(["r", discussion.earliestUniqueCommit]);
  }
  if (discussion.category) {
    tags.push(["t", discussion.category]); // NIP-23 topics/hashtags
    tags.push(["category", discussion.category]); // keep for our filters
  }

  return {
    kind: KIND_LONG_FORM,
    created_at: now,
    tags,
    content: discussion.description,
    pubkey,
    id: "",
    sig: "",
  };
}

/** NIP-09 kind 5 for a discussion topic (event id + optional addressable `a` tag). */
export function buildUnsignedDiscussionDeletionEvent(opts: {
  eventId: string;
  pubkeyHex: string;
  dTag?: string;
  title?: string;
}): any {
  const pubkey = opts.pubkeyHex.toLowerCase();
  const tags: string[][] = [["e", opts.eventId]];
  if (opts.dTag) {
    tags.push(["a", `${KIND_LONG_FORM}:${pubkey}:${opts.dTag}`]);
  }
  const label = opts.title ? ` "${opts.title}"` : "";
  return {
    kind: KIND_DELETION,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: `Deleted discussion${label}`,
    pubkey,
    id: "",
    sig: "",
  };
}

// Create and sign a Nostr discussion topic event (NIP-23 kind 30023)
export function createDiscussionEvent(
  discussion: DiscussionEvent,
  privateKey: string
): any {
  const event = buildUnsignedDiscussionEvent(
    discussion,
    getPublicKey(privateKey)
  );
  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a NIP-51 git repositories follow list (kind 10018)
export function createGitRepositoriesListEvent(
  list: GitRepositoriesListEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);
  const uniqueAddresses = Array.from(
    new Set(
      (list.repoAddresses || [])
        .map((a) => a.trim())
        .filter((a) => /^30617:[0-9a-f]{64}:.+/i.test(a))
    )
  );

  const tags: string[][] = uniqueAddresses.map((address) => ["a", address]);
  const event = {
    kind: KIND_GIT_REPOSITORIES_LIST,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: "",
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

export function parseGitRepositoriesListEvent(event: unknown): string[] {
  if (!event || typeof event !== "object") return [];
  const typedEvent = event as { kind?: unknown; tags?: unknown };
  if (typedEvent.kind !== KIND_GIT_REPOSITORIES_LIST) return [];
  if (!Array.isArray(typedEvent.tags)) return [];

  const repoAddresses: string[] = [];
  for (const tag of typedEvent.tags) {
    if (!Array.isArray(tag) || tag.length < 2) continue;
    if (tag[0] !== "a" || typeof tag[1] !== "string") continue;
    const candidate = tag[1].trim();
    if (/^30617:[0-9a-f]{64}:.+/i.test(candidate)) {
      repoAddresses.push(candidate);
    }
  }

  return repoAddresses;
}

// Create and sign a NIP-32 label overlay event (kind 1985)
export function createLabelOverlayEvent(
  labelOverlay: LabelOverlayEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);
  const namespace = (labelOverlay.labelNamespace || "git").trim();
  const tags: string[][] = [];

  if (labelOverlay.targetAddress?.trim()) {
    tags.push(["a", labelOverlay.targetAddress.trim()]);
  }
  if (labelOverlay.targetEventId?.trim()) {
    tags.push(["e", labelOverlay.targetEventId.trim()]);
  }

  tags.push(["L", namespace]);

  const labels = new Set<string>();
  (labelOverlay.labels || []).forEach((label) => {
    const normalized = label.trim();
    if (normalized) labels.add(normalized);
  });
  if (labelOverlay.subject?.trim()) {
    labels.add(`#subject:${labelOverlay.subject.trim()}`);
  }
  labels.forEach((label) => tags.push(["l", label, namespace]));

  const event = {
    kind: KIND_LABEL_OVERLAY,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: "",
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr comment event (NIP-22 kind 1111)
// Per NIP-22: https://nips.nostr.com/22
// NIP-22 uses uppercase tags (E, P) instead of lowercase (e, p) for event/pubkey references
export function buildUnsignedCommentEvent(
  comment: CommentEvent,
  pubkeyHex: string
): any {
  const pubkey = pubkeyHex.toLowerCase();
  const tags: string[][] = [];

  // Repo context tags (custom extension, not in NIP-22)
  if (comment.repoEntity && comment.repoName) {
    tags.push(["repo", comment.repoEntity, comment.repoName]);
  }

  // NIP-22 threading:
  // - Root scope uses uppercase tags (E/K/P)
  // - Parent scope uses lowercase tags (e/k/p)
  // - Comments MUST include K/k tags for root/parent kinds when known
  const rootEventId =
    comment.issueId || comment.prId || comment.patchId || comment.replyTo;
  const rootKind =
    comment.rootKind ??
    (comment.issueId
      ? KIND_ISSUE
      : comment.prId
      ? KIND_PULL_REQUEST
      : comment.patchId
      ? KIND_PATCH
      : undefined);

  if (rootEventId) {
    tags.push(["E", rootEventId]);
    if (rootKind !== undefined) {
      tags.push(["K", String(rootKind)]);
    }
    if (comment.rootPubkey && /^[0-9a-f]{64}$/i.test(comment.rootPubkey)) {
      tags.push(["P", comment.rootPubkey]);
    }
  }

  const parentEventId =
    comment.replyTo && rootEventId && comment.replyTo !== rootEventId
      ? comment.replyTo
      : rootEventId || comment.replyTo;
  const parentKind =
    comment.parentKind ??
    (comment.replyTo && rootEventId && comment.replyTo !== rootEventId
      ? KIND_COMMENT
      : rootKind);
  const parentPubkey =
    comment.parentPubkey && /^[0-9a-f]{64}$/i.test(comment.parentPubkey)
      ? comment.parentPubkey
      : comment.replyTo && rootEventId && comment.replyTo !== rootEventId
      ? undefined
      : comment.rootPubkey;

  if (parentEventId) {
    tags.push(["e", parentEventId]);
    if (parentKind !== undefined) {
      tags.push(["k", String(parentKind)]);
    }
    if (parentPubkey && /^[0-9a-f]{64}$/i.test(parentPubkey)) {
      tags.push(["p", parentPubkey]);
    }
  }

  return {
    kind: KIND_COMMENT, // NIP-22: kind 1111
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: comment.content,
    pubkey,
    id: "",
    sig: "",
  };
}

export function createCommentEvent(
  comment: CommentEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);
  const event = buildUnsignedCommentEvent(comment, pubkey);
  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr GRASP list event (NIP-34 kind 10317)
// Per NIP-34: https://nips.nostr.com/34#user-grasp-list
// List of GRASP servers the user generally wishes to use for NIP-34 related activity
// Similar in function to NIP-65 relay list and NIP-B7 blossom list
export function createGraspListEvent(
  graspList: GraspListEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);

  // NIP-34: Build tags array with GRASP server URLs in order of preference
  const tags: string[][] = [];

  // Add GRASP service websocket URLs (wss://) in order of preference
  // Format: ["g", "<grasp-service-websocket-url>"]
  graspList.graspServers.forEach((serverUrl) => {
    // Validate that it's a websocket URL
    if (
      serverUrl &&
      (serverUrl.startsWith("wss://") || serverUrl.startsWith("ws://"))
    ) {
      tags.push(["g", serverUrl]);
    } else {
      console.warn(
        `⚠️ [createGraspListEvent] Invalid GRASP server URL (must be wss:// or ws://): ${serverUrl}`
      );
    }
  });

  // NIP-34: Content is empty per spec
  const event = {
    kind: KIND_GRASP_LIST, // NIP-34: kind 10317
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: "", // Empty per NIP-34 spec
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr bounty event (KIND_BOUNTY = 9806)
export function createBountyEvent(
  bounty: BountyEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);

  const tags: string[][] = [
    ["e", bounty.issueId, "", "issue"], // Reference to issue
    ["repo", bounty.repoEntity, bounty.repoName],
    ["status", bounty.status],
    ["p", bounty.creator, "creator"],
  ];

  if (bounty.claimedBy) {
    tags.push(["p", bounty.claimedBy, "claimed_by"]);
  }

  const event = {
    kind: KIND_BOUNTY,
    created_at: Math.floor((bounty.createdAt || Date.now()) / 1000),
    tags,
    content: JSON.stringify({
      amount: bounty.amount,
      status: bounty.status,
      withdrawId: bounty.withdrawId,
      lnurl: bounty.lnurl,
      withdrawUrl: bounty.withdrawUrl,
      invoice: bounty.invoice,
      paymentHash: bounty.paymentHash,
      releasedAt: bounty.releasedAt,
      claimedAt: bounty.claimedAt,
    }),
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}

// Create and sign a Nostr SSH key event (KIND_SSH_KEY = 52)
// Format: content = "<key-type> <base64-public-key> <title>"
// Example: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... My Laptop Key"
export function createSSHKeyEvent(
  sshKey: SSHKeyEvent,
  privateKey: string
): any {
  const pubkey = getPublicKey(privateKey);

  const { keyContent } = formatSshKeyContent(sshKey.publicKey, {
    title: sshKey.title,
    fallbackTitle: `gittr-${Date.now()}`,
  });

  const event = {
    kind: KIND_SSH_KEY,
    created_at: Math.floor(Date.now() / 1000),
    tags: [], // No tags required for SSH keys
    content: keyContent,
    pubkey,
    id: "",
    sig: "",
  };

  event.id = getEventHash(event);
  event.sig = signEvent(event, privateKey);
  return event;
}
