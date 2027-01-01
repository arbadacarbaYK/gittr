import { rateLimiters } from "@/app/api/middleware/rate-limit";
import { handleOptionsRequest, setCorsHeaders } from "@/lib/api/cors";
import { detectBareRepoDefaultBranch } from "@/lib/git/bare-repo-default-branch";
import { parseGitLogPipeLines } from "@/lib/git/parse-git-log-pipe";
import { cloneShallowAndListCommits } from "@/lib/git/shallow-clone-remote";
import { assertRepoReadAccess } from "@/lib/repo-read-access";
import { assertSafeOutboundGitUrl } from "@/lib/security/safe-remote-url";
import { sanitizeGitBranchArg } from "@/lib/security/oauth-callback-html";
import { resolveBridgeRepoPath } from "@/lib/utils/sanitize-bridge-repo-name";

import { execFile } from "child_process";
import { existsSync } from "fs";
import type { NextApiRequest, NextApiResponse } from "next";
import { nip05, nip19 } from "nostr-tools";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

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

async function resolveReposDir(): Promise<string> {
  let reposDir =
    process.env.GIT_NOSTR_BRIDGE_REPOS_DIR ||
    process.env.REPOS_DIR ||
    process.env.GITNOSTR_REPOS_DIR;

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
          const { readFileSync } = await import("fs");
          const configContent = readFileSync(configPath, "utf-8");
          const config = JSON.parse(configContent);
          if (config.repositoryDir) {
            const homeDir = configPath.includes("/home/git-nostr")
              ? "/home/git-nostr"
              : process.env.HOME || "";
            reposDir = config.repositoryDir.replace(/^~/, homeDir);
            break;
          }
        }
      } catch (error) {
        // Continue to next config path
      }
    }
  }

  return reposDir || "/home/git-nostr/git-nostr-repositories";
}

interface Commit {
  id: string; // commit hash
  message: string;
  author: string; // author name/email (from git config)
  authorEmail?: string;
  timestamp: number; // Unix timestamp
  branch?: string;
  parentIds?: string[];
}

async function resolveEarliestUniqueCommit(
  repoPath: string,
  branchName: string
): Promise<string | undefined> {
  const branchCandidates =
    branchName === "main"
      ? ["main", "master", "HEAD"]
      : branchName === "master"
      ? ["master", "main", "HEAD"]
      : [branchName, "main", "master", "HEAD"];

  for (const candidate of branchCandidates) {
    const safeCandidate = sanitizeGitBranchArg(candidate);
    if (!safeCandidate) continue;
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["--git-dir", repoPath, "rev-list", "--max-parents=0", safeCandidate],
        { timeout: 5000 }
      );
      const roots = stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (roots.length > 0) {
        // If there are multiple roots (unrelated histories), return the first.
        return roots[0];
      }
    } catch {
      // Try next branch candidate
    }
  }

  return undefined;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  // Handle OPTIONS request for CORS
  if (req.method === "OPTIONS") {
    handleOptionsRequest(res, req);
    return;
  }
  setCorsHeaders(res, req);

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const {
    ownerPubkey: ownerPubkeyInput,
    repo: repoName,
    branch,
    limit,
    cloneUrl: cloneUrlRaw,
  } = req.query;

  if (!ownerPubkeyInput || typeof ownerPubkeyInput !== "string") {
    return res.status(400).json({ error: "ownerPubkey is required" });
  }

  // CRITICAL: Resolve ownerPubkey (supports hex, npub, or NIP-05 format)
  // This allows other Nostr git clients to use NIP-05 format (e.g., user@example.com)
  const resolved = await resolveOwnerPubkey(ownerPubkeyInput);
  if (resolved.error || !resolved.pubkey) {
    return res.status(400).json({
      error: resolved.error || "Failed to resolve ownerPubkey",
    });
  }

  const ownerPubkey = resolved.pubkey;

  if (!repoName || typeof repoName !== "string") {
    return res.status(400).json({ error: "Invalid repo name" });
  }

  const branchName =
    (typeof branch === "string" ? branch : "main").trim() || "main";
  const commitLimit = limit ? parseInt(limit as string, 10) : 100;
  const safeLimit = Math.min(Math.max(commitLimit, 1), 500); // Between 1 and 500
  const cloneUrl =
    typeof cloneUrlRaw === "string"
      ? cloneUrlRaw.trim()
      : Array.isArray(cloneUrlRaw)
      ? String(cloneUrlRaw[0] || "").trim()
      : "";

  // Use same directory resolution as other endpoints
  const reposDir = await resolveReposDir();
  const resolvedPath = resolveBridgeRepoPath(reposDir, ownerPubkey, repoName);
  if (!resolvedPath) {
    return res.status(400).json({
      error: "Invalid repository name",
      details:
        "Repo names must match the bridge rules (no spaces, slashes, or traversal).",
    });
  }
  const repoPath = resolvedPath.repoPath;

  // Private repos: only owner/contributors may read (same ACL as SSH).
  const access = await assertRepoReadAccess(
    req,
    ownerPubkey,
    resolvedPath.repoName
  );
  if (!access.ok) {
    return res.status(access.status).json({ error: access.error });
  }

  try {
    if (!existsSync(repoPath)) {
      if (cloneUrl) {
        const rateLimitResult = await rateLimiters.gitFetch(req as any);
        if (rateLimitResult) {
          return res.status(429).json(JSON.parse(await rateLimitResult.text()));
        }
        const urlSafety = await assertSafeOutboundGitUrl(cloneUrl);
        if (!urlSafety.ok) {
          return res.status(400).json({
            error: "cloneUrl blocked",
            details: urlSafety.error,
          });
        }
        const remote = await cloneShallowAndListCommits(
          cloneUrl,
          branchName,
          safeLimit
        );
        if (!remote || remote.commits.length === 0) {
          return res.status(404).json({
            error: "Repository not found",
            hint: "Remote clone did not return commits",
          });
        }
        return res.status(200).json({
          commits: remote.commits,
          totalCount: remote.commits.length,
          branch: remote.branch !== branchName ? remote.branch : undefined,
        });
      }
      return res.status(404).json({
        error: "Repository not found",
        hint: "Repository may not be cloned yet by git-nostr-bridge",
      });
    }

    // Get commits using git log (argv-only, no shell)
    // Format: %H = full hash, %s = subject, %an = author name, %ae = author email, %at = author timestamp, %P = parent hashes
    let stdout: string;
    const safeBranchName = sanitizeGitBranchArg(branchName) || "main";
    let effectiveBranch = safeBranchName;

    const tryLog = async (b: string): Promise<string> => {
      const safeB = sanitizeGitBranchArg(b);
      if (!safeB) throw new Error("Invalid branch name");
      const result = await execFileAsync(
        "git",
        [
          "--git-dir",
          repoPath,
          "log",
          "--format=%H|%s|%an|%ae|%at|%P",
          `--max-count=${safeLimit}`,
          safeB,
        ],
        { timeout: 10000 }
      );
      return result.stdout;
    };

    try {
      stdout = await tryLog(safeBranchName);
    } catch (error: any) {
      const fallbacks: string[] = [];
      if (safeBranchName !== "main") fallbacks.push("main");
      if (safeBranchName !== "master") fallbacks.push("master");
      const fromBare = await detectBareRepoDefaultBranch(repoPath);
      if (
        fromBare &&
        !fallbacks.includes(fromBare) &&
        fromBare !== safeBranchName
      ) {
        fallbacks.push(fromBare);
      }
      let lastErr: unknown = error;
      stdout = "";
      for (const b of fallbacks) {
        try {
          stdout = await tryLog(b);
          effectiveBranch = b;
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!stdout.trim() && lastErr) {
        throw lastErr;
      }
    }

    const branchForMeta = effectiveBranch;

    const commits: Commit[] = parseGitLogPipeLines(stdout, branchForMeta);

    const earliestUniqueCommit = await resolveEarliestUniqueCommit(
      repoPath,
      branchForMeta
    );

    let totalCount = commits.length;
    try {
      const { stdout: countOut } = await execFileAsync(
        "git",
        ["--git-dir", repoPath, "rev-list", "--count", branchForMeta],
        { timeout: 10000 }
      );
      const n = parseInt(countOut.trim(), 10);
      if (Number.isFinite(n) && n >= 0) totalCount = n;
    } catch {
      /* keep commits.length */
    }

    return res.status(200).json({
      commits,
      totalCount,
      earliestUniqueCommit,
      branch: branchForMeta !== branchName ? branchForMeta : undefined,
    });
  } catch (error: any) {
    console.error("❌ [Commits API] Error:", error);
    return res.status(500).json({
      error: "Failed to fetch commits",
      message: error?.message || "Unknown error",
    });
  }
}
