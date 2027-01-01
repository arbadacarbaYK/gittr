import { rateLimiters } from "@/app/api/middleware/rate-limit";
import { handleOptionsRequest, setCorsHeaders } from "@/lib/api/cors";
import { ensureBridgeRepoWritable } from "@/lib/git/ensure-bridge-repo-writable";
import { assertRepoReadAccess } from "@/lib/repo-read-access";
import { assertSafeOutboundGitUrl } from "@/lib/security/safe-remote-url";
import { isGittrBridgeHost, isGraspServer } from "@/lib/utils/grasp-servers";
import {
  resolveBridgeOwnerTempPath,
  resolveBridgeRepoPath,
  sanitizeBridgeRepoName,
} from "@/lib/utils/sanitize-bridge-repo-name";

import { execFile } from "child_process";
import { existsSync, readFileSync } from "fs";
import type { NextApiRequest, NextApiResponse } from "next";
import { nip05, nip19 } from "nostr-tools";
import { basename } from "path";
import { promisify } from "util";

import { mkdir, rename, rm } from "fs/promises";

const execFileAsync = promisify(execFile);

/**
 * Opening several files at once used to POST /clone in parallel for the same
 * bare path. Concurrent `git clone --bare` into one directory races (tmp_pack /
 * config lock errors) and can delete a just-finished clone. Coalesce by key.
 */
const cloneInFlight = new Map<
  string,
  Promise<{
    success: true;
    path: string;
    message: string;
    cloneUrl: string;
    refetched?: boolean;
  }>
>();

/** True if bare repo at gitDir has at least one commit (valid HEAD). */
async function bareRepoHasCommits(gitDir: string): Promise<boolean> {
  try {
    await execFileAsync("git", ["--git-dir", gitDir, "rev-parse", "--verify", "HEAD"], {
      timeout: 15000,
      maxBuffer: 1024,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves an entity (npub, NIP-05, or hex pubkey) to a full 64-char hex pubkey
 * This allows bridge API endpoints to accept NIP-05 format (e.g., user@example.com)
 * for compatibility with other Nostr git clients
 */
async function resolveOwnerPubkey(
  ownerPubkeyInput: string
): Promise<{ pubkey: string; error?: string }> {
  // If already a full hex pubkey, return it
  if (/^[0-9a-f]{64}$/i.test(ownerPubkeyInput)) {
    return { pubkey: ownerPubkeyInput.toLowerCase() };
  }

  // If npub, decode it
  if (ownerPubkeyInput.startsWith("npub")) {
    try {
      const decoded = nip19.decode(ownerPubkeyInput);
      if (
        decoded.type === "npub" &&
        typeof decoded.data === "string" &&
        decoded.data.length === 64
      ) {
        return { pubkey: decoded.data.toLowerCase() };
      }
      return { pubkey: "", error: "Invalid npub format" };
    } catch (error: any) {
      return {
        pubkey: "",
        error: `Failed to decode npub: ${error?.message || "invalid format"}`,
      };
    }
  }

  // If NIP-05 format (contains @), resolve it
  if (ownerPubkeyInput.includes("@")) {
    try {
      const profile = await nip05.queryProfile(ownerPubkeyInput);
      if (profile?.pubkey && /^[0-9a-f]{64}$/i.test(profile.pubkey)) {
        console.log(
          `✅ [Bridge API] Resolved NIP-05 ${ownerPubkeyInput} to pubkey: ${profile.pubkey.slice(
            0,
            8
          )}...`
        );
        return { pubkey: profile.pubkey.toLowerCase() };
      }
      return {
        pubkey: "",
        error: `NIP-05 ${ownerPubkeyInput} did not return a valid pubkey`,
      };
    } catch (error: any) {
      return {
        pubkey: "",
        error: `Failed to resolve NIP-05 ${ownerPubkeyInput}: ${
          error?.message || "unknown error"
        }`,
      };
    }
  }

  return {
    pubkey: "",
    error: `Invalid ownerPubkey format: must be 64-char hex, npub, or NIP-05 (received: ${ownerPubkeyInput.length} chars)`,
  };
}

/**
 * API endpoint to trigger git clone from GRASP server
 *
 * Endpoint: POST /api/nostr/repo/clone
 * Body: { cloneUrl: string, ownerPubkey: string, repo: string }
 *
 * This endpoint clones a repository from a GRASP server (HTTPS) into the git-nostr-bridge repos directory.
 * CRITICAL: ownerPubkey must be the FULL 64-char hex pubkey (not npub, not 8-char prefix)
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  // Handle OPTIONS request for CORS
  if (req.method === "OPTIONS") {
    handleOptionsRequest(res, req);
    return;
  }

  // Set CORS headers
  setCorsHeaders(res, req);

  // Rate limiting for API endpoints
  const rateLimitResult = await rateLimiters.gitFetch(req as any);
  if (rateLimitResult) {
    return res.status(429).json(JSON.parse(await rateLimitResult.text()));
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { cloneUrl, ownerPubkey: ownerPubkeyInput, repo: repoName } = req.body;

  // Validate inputs
  if (!cloneUrl || typeof cloneUrl !== "string") {
    return res.status(400).json({ error: "cloneUrl is required" });
  }

  if (!ownerPubkeyInput || typeof ownerPubkeyInput !== "string") {
    return res.status(400).json({ error: "ownerPubkey is required" });
  }

  if (!repoName || typeof repoName !== "string") {
    return res.status(400).json({ error: "repo is required" });
  }

  const repoSanitized = sanitizeBridgeRepoName(repoName);
  if (!repoSanitized) {
    return res.status(400).json({
      error: "Invalid repository name",
      details:
        "Repo names must match the bridge rules (no spaces, slashes, or traversal).",
    });
  }

  // CRITICAL: Resolve ownerPubkey (supports hex, npub, or NIP-05 format)
  // This allows other Nostr git clients to use NIP-05 format (e.g., user@example.com)
  const resolved = await resolveOwnerPubkey(ownerPubkeyInput);
  if (resolved.error || !resolved.pubkey) {
    return res.status(400).json({
      error: resolved.error || "Failed to resolve ownerPubkey",
      received:
        ownerPubkeyInput.length === 8
          ? "8-char prefix"
          : ownerPubkeyInput.startsWith("npub")
          ? "npub format"
          : ownerPubkeyInput.includes("@")
          ? "NIP-05 format"
          : `invalid format (${ownerPubkeyInput.length} chars)`,
    });
  }

  const ownerPubkey = resolved.pubkey;

  // CRITICAL: Convert SSH URLs (git@host:owner/repo) to https:// for git clone
  // SSH format: git@github.com:owner/repo or git@github.com:owner/repo.git
  // We'll convert it to https:// for git clone
  let normalizedCloneUrl = cloneUrl;
  const sshMatch = cloneUrl.match(/^git@([^:]+):(.+)$/);
  if (sshMatch) {
    const [, host, path] = sshMatch;
    normalizedCloneUrl = `https://${host}/${path}`;
    console.log(
      `🔄 [Clone API] Converting SSH URL to HTTPS: ${normalizedCloneUrl}`
    );
  } else if (cloneUrl.startsWith("git://")) {
    // CRITICAL: Convert git:// URLs to https:// for git clone
    // git:// protocol is used by some git servers (e.g., git://jb55.com/damus)
    // Git clone command can handle both, but we normalize to https:// for consistency
    normalizedCloneUrl = cloneUrl.replace(/^git:\/\//, "https://");
    console.log(
      `🔄 [Clone API] Converting git:// to https://: ${normalizedCloneUrl}`
    );
  }

  // Validate cloneUrl is HTTPS or HTTP (after normalization)
  // GRASP servers typically use HTTPS, but some custom git servers may use HTTP
  if (
    !normalizedCloneUrl.startsWith("https://") &&
    !normalizedCloneUrl.startsWith("http://")
  ) {
    return res.status(400).json({
      error:
        "cloneUrl must be HTTPS, HTTP, git://, or SSH format (git@host:path) - will be converted to https://",
      received: cloneUrl.substring(0, 20),
    });
  }

  const urlSafety = await assertSafeOutboundGitUrl(normalizedCloneUrl);
  if (!urlSafety.ok) {
    return res.status(400).json({
      error: "cloneUrl blocked",
      details: urlSafety.error,
    });
  }

  // Do not permanently mirror other GRASP hosts onto this bridge (disk blow-up).
  // Forge imports (GitHub/…) into a git.gittr.space-hosted repo are still allowed;
  // foreign ngit/shakespeare/nostrhub remotes stay on their servers — UI uses temp shallow fetch.
  if (
    isGraspServer(normalizedCloneUrl) &&
    !isGittrBridgeHost(normalizedCloneUrl)
  ) {
    return res.status(400).json({
      error:
        "Foreign GRASP remotes are not mirrored onto git.gittr.space; open them from their clone URL (temp fetch).",
      cloneUrl: normalizedCloneUrl.substring(0, 120),
    });
  }

  // Get repository directory from environment or git-nostr-bridge config file
  let reposDir =
    process.env.GIT_NOSTR_BRIDGE_REPOS_DIR ||
    process.env.REPOS_DIR ||
    process.env.GITNOSTR_REPOS_DIR;

  // If not set in env, try to read from git-nostr-bridge config file
  // Try both root's home and git-nostr user's home
  if (!reposDir) {
    const configPaths = [
      process.env.HOME
        ? `${process.env.HOME}/.config/git-nostr/git-nostr-bridge.json`
        : null,
      "/home/git-nostr/.config/git-nostr/git-nostr-bridge.json",
    ].filter(Boolean) as string[];

    for (const configPath of configPaths) {
      try {
        if (existsSync(configPath)) {
          const configContent = readFileSync(configPath, "utf-8");
          const config = JSON.parse(configContent);
          if (config.repositoryDir) {
            // Expand ~ to home directory if present
            const homeDir = configPath.includes("/home/git-nostr")
              ? "/home/git-nostr"
              : process.env.HOME || "";
            reposDir = config.repositoryDir.replace(/^~/, homeDir);
            console.log("📁 Using repositoryDir from config:", reposDir);
            break;
          }
        }
      } catch (error: any) {
        console.warn(
          `⚠️ Failed to read git-nostr-bridge config from ${configPath}:`,
          error.message
        );
      }
    }
  }

  // Fallback to common default locations
  if (!reposDir) {
    reposDir = process.env.HOME
      ? `${process.env.HOME}/git-nostr-repositories` // Most common default
      : "/tmp/gitnostr/repos";
  }

  // Repository path: reposDir/{ownerPubkey}/{repoName}.git (contained)
  const resolvedPath = resolveBridgeRepoPath(
    reposDir,
    ownerPubkey,
    repoSanitized
  );
  if (!resolvedPath) {
    return res.status(400).json({ error: "Invalid repository path" });
  }
  const repoPath = resolvedPath.repoPath;
  const parentDir = resolvedPath.ownerDir;

  // Private repos: only owner/contributors may trigger/inspect clones.
  const access = await assertRepoReadAccess(req, ownerPubkey, repoSanitized);
  if (!access.ok) {
    return res.status(access.status).json({ error: access.error });
  }

  try {
    // Placeholder bare repos (git init --bare, no commits) must not short-circuit:
    // fetchGithubRaw triggers clone on 404, but an empty .git dir exists on disk.
    if (existsSync(repoPath)) {
      const hasCommits = await bareRepoHasCommits(repoPath);
      if (hasCommits) {
        console.log("✅ Repository already exists at:", repoPath);
        await ensureBridgeRepoWritable(repoPath);
        return res.status(200).json({
          success: true,
          message: "Repository already exists",
          refetched: false,
          hint: "Commits were not updated. To copy new forge history, POST /api/nostr/repo/sync-from-source (signed) or git push over SSH. POST /api/nostr/repo/push replaces the branch with one new snapshot and drops imported history.",
          path: repoPath,
        });
      }
      console.log(
        `📦 [Clone API] Replacing empty or invalid bare repo, cloning from GRASP: ${repoPath}`
      );
      await rm(repoPath, { recursive: true, force: true });
    }

    const cloneKey = `${ownerPubkey}/${repoSanitized}`.toLowerCase();
    const existing = cloneInFlight.get(cloneKey);
    if (existing) {
      console.log(`⏳ [Clone API] Waiting on in-flight clone for ${cloneKey}`);
      const result = await existing;
      return res.status(200).json(result);
    }

    const doClone = async () => {
      // Re-check after acquiring the slot (another waiter may have finished).
      if (existsSync(repoPath) && (await bareRepoHasCommits(repoPath))) {
        await ensureBridgeRepoWritable(repoPath);
        return {
          success: true as const,
          message: "Repository already exists",
          refetched: false,
          path: repoPath,
          cloneUrl: normalizedCloneUrl,
        };
      }
      if (existsSync(repoPath)) {
        await rm(repoPath, { recursive: true, force: true });
      }

      const parentDir = resolvedPath.ownerDir;
      await mkdir(parentDir, { recursive: true });

      // Clone into a unique temp dir, then rename into place (atomic vs peers).
      const tempPath = resolveBridgeOwnerTempPath(
        parentDir,
        repoSanitized,
        `partial-${process.pid}-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.git`
      );
      if (!tempPath) {
        throw new Error("Failed to resolve safe temp clone path");
      }

      console.log(
        `🔍 Cloning repository from ${normalizedCloneUrl} to ${tempPath} → ${repoPath} (repo key: ${repoSanitized})`
      );

      try {
        const { stdout, stderr } = await execFileAsync(
          "git",
          ["clone", "--bare", "--", normalizedCloneUrl, tempPath],
          {
            timeout: 120000,
            maxBuffer: 10 * 1024 * 1024,
          }
        );

        if (
          stderr &&
          !stderr.includes("Cloning into") &&
          !stderr.includes("warning")
        ) {
          console.error("Git clone stderr:", stderr);
        }
        if (stdout) {
          console.log("Git output:", stdout);
        }

        if (!(await bareRepoHasCommits(tempPath))) {
          throw new Error(
            `Clone finished but ${basename(tempPath)} has no valid HEAD`
          );
        }

        // If a peer finished first, keep theirs and drop our temp.
        if (existsSync(repoPath) && (await bareRepoHasCommits(repoPath))) {
          await rm(tempPath, { recursive: true, force: true }).catch(() => {});
          await ensureBridgeRepoWritable(repoPath);
          return {
            success: true as const,
            message: "Repository already exists",
            refetched: false,
            path: repoPath,
            cloneUrl: normalizedCloneUrl,
          };
        }
        if (existsSync(repoPath)) {
          await rm(repoPath, { recursive: true, force: true });
        }
        try {
          await rename(tempPath, repoPath);
        } catch (renameErr) {
          // Peer won the rename race — keep the good final repo.
          if (existsSync(repoPath) && (await bareRepoHasCommits(repoPath))) {
            await rm(tempPath, { recursive: true, force: true }).catch(
              () => {}
            );
            await ensureBridgeRepoWritable(repoPath);
            return {
              success: true as const,
              message: "Repository already exists",
              refetched: false,
              path: repoPath,
              cloneUrl: normalizedCloneUrl,
            };
          }
          throw renameErr;
        }

        await ensureBridgeRepoWritable(repoPath, { force: true });
        console.log("✅ Repository cloned successfully");
        return {
          success: true as const,
          message: "Repository cloned successfully",
          path: repoPath,
          cloneUrl: normalizedCloneUrl,
        };
      } catch (err) {
        await rm(tempPath, { recursive: true, force: true }).catch(() => {});
        if (existsSync(repoPath) && !(await bareRepoHasCommits(repoPath))) {
          await rm(repoPath, { recursive: true, force: true }).catch(() => {});
        }
        throw err;
      }
    };

    const pending = doClone().finally(() => {
      cloneInFlight.delete(cloneKey);
    });
    cloneInFlight.set(cloneKey, pending);

    const result = await pending;
    return res.status(200).json(result);
  } catch (error: any) {
    console.error("❌ Error cloning repository:", error);

    if (
      error.message?.includes("fatal: repository") ||
      error.message?.includes("not found")
    ) {
      return res.status(404).json({
        error: "Repository not found on GRASP server",
        cloneUrl,
        details: error.message,
      });
    }

    if (error.message?.includes("timeout")) {
      return res.status(504).json({
        error: "Clone operation timed out",
        cloneUrl,
        hint: "Repository may be large or server may be slow",
      });
    }

    if (error.code === "ENOENT") {
      return res.status(500).json({
        error: "Git command not found",
        hint: "Ensure git is installed and in PATH",
      });
    }

    return res.status(500).json({
      error: "Failed to clone repository",
      cloneUrl,
      details: error.message,
    });
  }
}
