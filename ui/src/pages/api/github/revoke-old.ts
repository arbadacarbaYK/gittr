import { isLegacyGitHubOAuthToken } from "@/lib/github/oauth-storage";

import type { NextApiRequest, NextApiResponse } from "next";

/**
 * Revokes a user's entire OAuth grant on the retired GitHub OAuth App
 * (`OLD_GITHUB_CLIENT_ID` / `OLD_GITHUB_CLIENT_SECRET`) using GitHub's
 * `DELETE /applications/{client_id}/grant` endpoint.
 *
 * Deleting the grant invalidates ALL tokens issued by the retired app for that
 * user (including any copy stolen before Jan 1, 2027 16:15 UTC).
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const rawToken = req.body?.token;
  if (!isLegacyGitHubOAuthToken(rawToken)) {
    return res.status(400).json({ error: "Invalid OAuth token format" });
  }
  const token = rawToken.trim();

  const oldClientId = (process.env.OLD_GITHUB_CLIENT_ID || "").trim();
  const oldClientSecret = (process.env.OLD_GITHUB_CLIENT_SECRET || "").trim();
  if (!oldClientId || !oldClientSecret) {
    return res
      .status(503)
      .json({ error: "Legacy GitHub app revocation is not configured" });
  }

  try {
    const basicAuth = Buffer.from(`${oldClientId}:${oldClientSecret}`).toString(
      "base64"
    );

    const ghResponse = await fetch(
      `https://api.github.com/applications/${encodeURIComponent(
        oldClientId
      )}/grant`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Basic ${basicAuth}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({ access_token: token }),
      }
    );

    // 204 = grant deleted (all tokens for this user revoked)
    // 404 = token/grant already revoked or not belonging to the retired app
    if (ghResponse.status === 204 || ghResponse.status === 404) {
      return res.status(200).json({
        revoked: true,
        github: ghResponse.status,
      });
    }

    console.error(
      `[GitHub Revoke Old] Unexpected GitHub API status: ${ghResponse.status}`
    );
    return res.status(502).json({
      revoked: false,
      github: ghResponse.status,
    });
  } catch (err) {
    console.error("[GitHub Revoke Old] Upstream request failed:", err);
    return res.status(502).json({ revoked: false, error: "Upstream error" });
  }
}
