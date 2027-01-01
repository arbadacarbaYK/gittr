import { describe, expect, it } from "vitest";
import {
  generatePrivateKey,
  getEventHash,
  getPublicKey,
  signEvent,
} from "nostr-tools";

import {
  USER_TRIGGERED_EVENT_KEYS,
  checkActorNotificationRateLimit,
  containsEmbeddedUrl,
  hasValidInternalNotifySecret,
  isAllowedNotificationUrl,
  verifyNotificationNip98Auth,
} from "./deliver-security";

function buildNip98Header(opts?: {
  url?: string;
  method?: string;
  createdAt?: number;
  kind?: number;
}) {
  const sk = generatePrivateKey();
  const pk = getPublicKey(sk);
  const event: any = {
    kind: opts?.kind ?? 27235,
    created_at: opts?.createdAt ?? Math.floor(Date.now() / 1000),
    tags: [
      ["u", opts?.url ?? "https://gittr.space/api/notifications/deliver"],
      ["method", opts?.method ?? "POST"],
    ],
    content: "",
    pubkey: pk,
  };
  event.id = getEventHash(event);
  event.sig = signEvent(event, sk);
  return {
    pubkey: pk,
    header: `Nostr ${Buffer.from(JSON.stringify(event), "utf8").toString(
      "base64"
    )}`,
  };
}

describe("deliver-security", () => {
  const secret = "test-internal-secret-0123456789abcdef";

  it("rejects missing, short, or wrong internal secret", () => {
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: undefined,
        headerSecret: secret,
        authorizationHeader: undefined,
      })
    ).toBe(false);
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: "short",
        headerSecret: "short",
        authorizationHeader: undefined,
      })
    ).toBe(false);
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: secret,
        headerSecret: "wrong-secret-0123456789abcdef",
        authorizationHeader: undefined,
      })
    ).toBe(false);
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: secret,
        headerSecret: undefined,
        authorizationHeader: undefined,
      })
    ).toBe(false);
  });

  it("accepts matching x-gittr-internal-secret or Bearer token", () => {
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: secret,
        headerSecret: secret,
        authorizationHeader: undefined,
      })
    ).toBe(true);
    expect(
      hasValidInternalNotifySecret({
        configuredSecret: secret,
        headerSecret: undefined,
        authorizationHeader: `Bearer ${secret}`,
      })
    ).toBe(true);
  });

  it("verifies valid fresh NIP-98 auth and rejects stale/wrong-path events", () => {
    const valid = buildNip98Header();
    expect(
      verifyNotificationNip98Auth({ authorizationHeader: valid.header })
    ).toEqual({ ok: true, pubkey: valid.pubkey });

    const stale = buildNip98Header({
      createdAt: Math.floor(Date.now() / 1000) - 600,
    });
    expect(
      verifyNotificationNip98Auth({ authorizationHeader: stale.header }).ok
    ).toBe(false);

    const wrongPath = buildNip98Header({
      url: "https://gittr.space/api/other",
    });
    expect(
      verifyNotificationNip98Auth({ authorizationHeader: wrongPath.header }).ok
    ).toBe(false);

    expect(
      verifyNotificationNip98Auth({ authorizationHeader: undefined }).ok
    ).toBe(false);
  });

  it("blocks external URLs and /api/ callback links in notifications", () => {
    expect(
      isAllowedNotificationUrl(
        "https://gittr.space/api/github/callback?error=%3Cscript%3E"
      )
    ).toBe(false);
    expect(isAllowedNotificationUrl("https://evil.example/phish")).toBe(false);
    expect(isAllowedNotificationUrl("javascript:alert(1)")).toBe(false);
    expect(
      isAllowedNotificationUrl(
        "https://gittr.space/npub1abc/my-repo/issues/123"
      )
    ).toBe(true);
    expect(isAllowedNotificationUrl(undefined)).toBe(true);
  });

  it("blocks embedded phishing links in user-triggered title/message", () => {
    expect(containsEmbeddedUrl("Tap https://gittr.space/api/github/callback")).toBe(
      true
    );
    expect(containsEmbeddedUrl("New issue opened in gittr")).toBe(false);
  });

  it("keeps security_cve strictly internal-secret only", () => {
    expect(USER_TRIGGERED_EVENT_KEYS.has("security_cve")).toBe(false);
    expect(USER_TRIGGERED_EVENT_KEYS.has("issue_opened")).toBe(true);
  });

  it("rate limits per actor-recipient pair", () => {
    const t = Date.now();
    const actor = "a".repeat(64);
    const recipient = "b".repeat(64);
    expect(checkActorNotificationRateLimit(actor, recipient, t).allowed).toBe(
      true
    );
    expect(
      checkActorNotificationRateLimit(actor, recipient, t + 1).allowed
    ).toBe(true);
    expect(
      checkActorNotificationRateLimit(actor, recipient, t + 2).allowed
    ).toBe(true);
    expect(
      checkActorNotificationRateLimit(actor, recipient, t + 3).allowed
    ).toBe(false);
  });
});
