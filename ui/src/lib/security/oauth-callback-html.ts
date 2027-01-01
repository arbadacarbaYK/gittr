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
