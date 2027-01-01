import { describe, expect, it } from "vitest";

import {
  buildBlockedPhishingCallbackHtml,
  buildOAuthCallbackCsp,
  buildStaticSecurityNoticeCsp,
  escapeHtml,
  isValidOAuthStateMatch,
  OFFICIAL_GITTR_NPUB_URL,
  safeJsonForInlineScript,
  sanitizeGitBranchArg,
  sanitizeOAuthErrorDescription,
  sanitizeOAuthErrorSlug,
  sanitizeOAuthState,
  sanitizePushSessionId,
  SECURITY_POSTMORTEM_NOTE_URL,
} from "./oauth-callback-html";

describe("oauth-callback-html security helpers", () => {
  it("blocks </script> breakout and HTML tags in OAuth error slugs", () => {
    expect(
      sanitizeOAuthErrorSlug(
        "</script><script>fetch('https://webhook.site/x')</script>"
      )
    ).toBeNull();
    expect(sanitizeOAuthErrorSlug("<img src=x onerror=alert(1)>")).toBeNull();
    expect(sanitizeOAuthErrorSlug("access_denied")).toBe("access_denied");
    expect(sanitizeOAuthErrorSlug("redirect_uri_mismatch")).toBe(
      "redirect_uri_mismatch"
    );
  });

  it("escapes < > & in safeJsonForInlineScript so </script> cannot break out", () => {
    const out = safeJsonForInlineScript("</script><script>alert(1)</script>");
    expect(out).not.toContain("</script>");
    expect(out).not.toContain("<script>");
    expect(out).toContain("\\u003c/script\\u003e");
  });

  it("escapes HTML special chars", () => {
    expect(escapeHtml(`<script>"'&` + "`")).toBe(
      "&lt;script&gt;&quot;&#39;&amp;&#96;"
    );
  });

  it("rejects angle brackets in error_description", () => {
    expect(sanitizeOAuthErrorDescription("<script>1</script>")).toBeNull();
    expect(sanitizeOAuthErrorDescription("The user denied access.")).toBe(
      "The user denied access."
    );
  });

  it("validates OAuth state tokens and rejects missing or mismatched cookies", () => {
    expect(sanitizeOAuthState("short")).toBeNull();
    expect(sanitizeOAuthState("</script><script>")).toBeNull();
    expect(sanitizeOAuthState("MTc5ODY0ODY5MzgyMS0wLjIyMDU4")).toBe(
      "MTc5ODY0ODY5MzgyMS0wLjIyMDU4"
    );
    expect(
      isValidOAuthStateMatch("MTc5ODY0ODY5MzgyMS0wLjIyMDU4", undefined)
    ).toBe(false);
    expect(
      isValidOAuthStateMatch("MTc5ODY0ODY5MzgyMS0wLjIyMDU4", "differentstate99")
    ).toBe(false);
    expect(
      isValidOAuthStateMatch(
        "MTc5ODY0ODY5MzgyMS0wLjIyMDU4",
        "MTc5ODY0ODY5MzgyMS0wLjIyMDU4"
      )
    ).toBe(true);
  });

  it("builds a strict nonce CSP with connect-src none", () => {
    const csp = buildOAuthCallbackCsp("abc123==");
    expect(csp).toContain("script-src 'nonce-abc123=='");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("serves a static zero-JS phishing warning page with post-mortem link", () => {
    const csp = buildStaticSecurityNoticeCsp();
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");

    const html = buildBlockedPhishingCallbackHtml();
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html).toContain(SECURITY_POSTMORTEM_NOTE_URL);
    expect(html).toContain(OFFICIAL_GITTR_NPUB_URL);
    expect(html).toContain("https://github.com/settings/applications");
  });

  it("blocks shell injection payloads in pushSessionId", () => {
    expect(sanitizePushSessionId('qdg1-000"; id > /tmp/pwn; #')).toBeNull();
    expect(sanitizePushSessionId("../etc/passwd")).toBeNull();
    expect(sanitizePushSessionId("$(whoami)")).toBeNull();
    expect(sanitizePushSessionId("push_1798688999-abc123")).toBe(
      "push_1798688999-abc123"
    );
  });

  it("blocks option & shell injection in git branch args", () => {
    expect(sanitizeGitBranchArg("--upload-pack=id")).toBeNull();
    expect(sanitizeGitBranchArg("main;id")).toBeNull();
    expect(sanitizeGitBranchArg("main$(id)")).toBeNull();
    expect(sanitizeGitBranchArg("main $(id)")).toBeNull();
    expect(sanitizeGitBranchArg("feature/fix-123")).toBe("feature/fix-123");
  });
});
