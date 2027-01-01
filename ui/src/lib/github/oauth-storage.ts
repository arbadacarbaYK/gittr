export const LEGACY_GITHUB_TOKEN_KEY = "gittr_github_token";
export const GITHUB_TOKEN_STORAGE_KEY = "gittr_github_token_v2";
export const GITHUB_PROFILE_STORAGE_KEY = "gittr_github_profile";

const GITHUB_OAUTH_TOKEN_RE = /^gho_[A-Za-z0-9_]{20,255}$/;

export function isLegacyGitHubOAuthToken(value: unknown): value is string {
  return typeof value === "string" && GITHUB_OAUTH_TOKEN_RE.test(value.trim());
}

let pendingRevocation: Promise<void> | null = null;

/**
 * Automatically revokes any legacy GitHub OAuth token left in localStorage from
 * the retired OAuth app by calling `/api/github/revoke-old` (which invokes
 * GitHub's `DELETE /applications/{old_client_id}/grant` endpoint to revoke ALL
 * tokens of that app for the user, including any stolen copy).
 *
 * Safe to call on every page mount — no-ops immediately if no legacy token exists.
 */
export function revokeLegacyGitHubTokenIfPresent(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (pendingRevocation) return pendingRevocation;

  let legacyToken: string | null = null;
  try {
    legacyToken = window.localStorage.getItem(LEGACY_GITHUB_TOKEN_KEY);
  } catch {
    return Promise.resolve();
  }

  if (!legacyToken) {
    return Promise.resolve();
  }

  const trimmed = legacyToken.trim();
  if (!isLegacyGitHubOAuthToken(trimmed)) {
    try {
      window.localStorage.removeItem(LEGACY_GITHUB_TOKEN_KEY);
      if (!window.localStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)) {
        window.localStorage.removeItem(GITHUB_PROFILE_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
    return Promise.resolve();
  }

  pendingRevocation = (async () => {
    try {
      const res = await fetch("/api/github/revoke-old", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });

      if (res.ok) {
        try {
          window.localStorage.removeItem(LEGACY_GITHUB_TOKEN_KEY);
          if (!window.localStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)) {
            window.localStorage.removeItem(GITHUB_PROFILE_STORAGE_KEY);
          }
          window.dispatchEvent(new CustomEvent("gittr:github-disconnected"));
        } catch {
          // ignore storage errors
        }
      }
    } catch {
      // Network/transient failure — leave legacy token so next page load retries
    } finally {
      pendingRevocation = null;
    }
  })();

  return pendingRevocation;
}
