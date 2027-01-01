import { randomBytes } from "node:crypto";

const OAUTH_ERROR_SLUG_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const OAUTH_STATE_RE = /^[A-Za-z0-9+/_=-]{8,128}$/;

export function generateCspNonce(): string {
  return randomBytes(16).toString("base64");
}

export function buildOAuthCallbackCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "connect-src 'none'",
    "img-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function buildStaticSecurityNoticeCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    "connect-src 'none'",
    "img-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const SECURITY_POSTMORTEM_NOTE_URL =
  "https://njump.me/note1fg4q08m7w9lk6thkesl4fvr6xcplwv7swpha09nknyzvx0ez2cjqutmfa0";

export const OFFICIAL_GITTR_NPUB_URL =
  "https://njump.me/npub1c555jlaffhp0hklsagv02k59ye035wky6d7y0ty99jttns2suzksnts975";

/**
 * Static, zero-JavaScript HTML warning shown when someone clicks a malformed or
 * phishing OAuth callback link (e.g. the Dec 30-31 spoofed "reconnect GitHub" DMs).
 * Never reflects any query parameter or user input.
 */
export function buildBlockedPhishingCallbackHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Blocked Phishing Link — gittr.space Security Notice</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
      background: #0b0b0f;
      color: #e5e7eb;
      line-height: 1.55;
    }
    .card {
      max-width: 600px;
      width: 100%;
      background: #14141c;
      border: 1px solid #2e2e3f;
      border-radius: 14px;
      padding: 2rem;
    }
    .badge {
      display: inline-block;
      background: #14532d;
      color: #86efac;
      font-weight: 600;
      font-size: 0.8rem;
      padding: 0.25rem 0.65rem;
      border-radius: 999px;
      margin-bottom: 0.9rem;
    }
    h1 {
      font-size: 1.35rem;
      margin: 0 0 0.75rem;
      color: #ffffff;
    }
    p { margin: 0 0 0.9rem; color: #cbd5e1; font-size: 0.95rem; }
    .box {
      background: #1c1926;
      border: 1px solid #3b2f52;
      border-radius: 10px;
      padding: 1rem 1.15rem;
      margin: 1.1rem 0;
    }
    .box h2 {
      font-size: 0.95rem;
      margin: 0 0 0.5rem;
      color: #f3e8ff;
    }
    ul { margin: 0; padding-left: 1.2rem; color: #cbd5e1; font-size: 0.9rem; }
    li { margin-bottom: 0.35rem; }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.65rem;
      margin-top: 1.25rem;
    }
    a.btn {
      display: inline-block;
      text-decoration: none;
      font-weight: 600;
      font-size: 0.9rem;
      padding: 0.6rem 1rem;
      border-radius: 8px;
    }
    a.primary { background: #7c3aed; color: #ffffff; }
    a.secondary { background: #1f2937; color: #e5e7eb; border: 1px solid #374151; }
    a.inline { color: #c084fc; }
    code {
      background: #1f2937;
      padding: 0.1rem 0.35rem;
      border-radius: 4px;
      font-size: 0.85em;
      color: #e9d5ff;
    }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">Blocked — No Code Executed</span>
    <h1>You clicked a blocked phishing link</h1>
    <p>
      This link came from spoofed <strong>"Action required: reconnect GitHub"</strong> Nostr DMs
      sent by the old, compromised gittr.space account on Dec 30–31.
      <strong>You are safe right now</strong> — gittr.space blocked the malicious payload before any script could run.
    </p>
    <div class="box">
      <h2>Only if you clicked this link earlier (before Jan 1, 16:15 UTC):</h2>
      <ul>
        <li>Revoke the <code>gittr</code> OAuth app at <a class="inline" href="https://github.com/settings/applications" rel="noopener noreferrer">github.com/settings/applications</a> (you can reconnect cleanly afterwards).</li>
        <li>Clear browser site storage for <code>gittr.space</code>.</li>
        <li>Unfollow the retired account and follow our new verified <code>_@gittr.space</code> key below.</li>
      </ul>
    </div>
    <div class="actions">
      <a class="btn primary" href="${SECURITY_POSTMORTEM_NOTE_URL}" rel="noopener noreferrer">Read Full Security Post-Mortem</a>
      <a class="btn secondary" href="${OFFICIAL_GITTR_NPUB_URL}" rel="noopener noreferrer">New Official @gittr.space</a>
      <a class="btn secondary" href="https://gittr.space/" rel="noopener noreferrer">Back to gittr.space</a>
    </div>
  </main>
</body>
</html>`;
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/`/g, "&#96;");
}

/**
 * Serialize JSON safely for embedding inside an HTML <script> block.
 * Escapes `<`, `>`, `&`, and Unicode line separators so `</script>` breakout
 * is impossible.
 */
export function safeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * GitHub OAuth error query parameters are short snake_case slugs
 * (e.g. `access_denied`, `redirect_uri_mismatch`). Anything else is invalid.
 */
export function sanitizeOAuthErrorSlug(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!OAUTH_ERROR_SLUG_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeOAuthState(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!OAUTH_STATE_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Require BOTH a valid query state and a matching HttpOnly state cookie.
 * Missing or mismatched cookies MUST be rejected to prevent OAuth login CSRF.
 */
export function isValidOAuthStateMatch(
  queryState: unknown,
  cookieState: unknown
): boolean {
  const safeQuery = sanitizeOAuthState(queryState);
  const safeCookie = sanitizeOAuthState(cookieState);
  if (!safeQuery || !safeCookie) return false;
  return safeQuery === safeCookie;
}

export function sanitizeOAuthErrorDescription(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 200);
  if (!trimmed) return null;
  if (/[<>]/.test(trimmed)) return null;
  return trimmed;
}

const PUSH_SESSION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export function sanitizePushSessionId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!PUSH_SESSION_ID_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Safe git ref / branch name validation for argv-based git invocations.
 * Prevents leading-dash option injection (`--upload-pack=...`) and control chars.
 */
export function sanitizeGitBranchArg(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (trimmed.startsWith("-")) return null;
  if (
    trimmed.includes("..") ||
    trimmed.includes("@{") ||
    /[\x00-\x1f\x7f\s~^:?*[\]\\;$`|&<>'"]/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}
