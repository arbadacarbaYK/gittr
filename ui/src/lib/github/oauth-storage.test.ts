import { describe, expect, it } from "vitest";

import {
  GITHUB_TOKEN_STORAGE_KEY,
  isLegacyGitHubOAuthToken,
  LEGACY_GITHUB_TOKEN_KEY,
} from "./oauth-storage";

describe("github oauth-storage helpers", () => {
  it("uses distinct storage keys for legacy and v2 tokens", () => {
    expect(LEGACY_GITHUB_TOKEN_KEY).toBe("gittr_github_token");
    expect(GITHUB_TOKEN_STORAGE_KEY).toBe("gittr_github_token_v2");
    expect(GITHUB_TOKEN_STORAGE_KEY).not.toBe(LEGACY_GITHUB_TOKEN_KEY);
  });

  it("accepts only valid gho_ GitHub OAuth tokens", () => {
    expect(
      isLegacyGitHubOAuthToken("gho_1234567890abcdefghij1234567890abcd")
    ).toBe(true);
    expect(
      isLegacyGitHubOAuthToken("ghp_1234567890abcdefghij1234567890abcd")
    ).toBe(false);
    expect(isLegacyGitHubOAuthToken("gho_short")).toBe(false);
    expect(isLegacyGitHubOAuthToken("")).toBe(false);
    expect(isLegacyGitHubOAuthToken(null)).toBe(false);
    expect(
      isLegacyGitHubOAuthToken("gho_1234567890abcdefghij\ninjected")
    ).toBe(false);
  });
});
