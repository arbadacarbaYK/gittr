import { describe, expect, it } from "vitest";

import {
  descriptionAfterForgeRefetch,
  sanitizeDescriptionForMarkdown,
  sidebarAboutText,
} from "./repo-about-text";

describe("sanitizeDescriptionForMarkdown", () => {
  it("does not turn dashed language separators into setext headings", () => {
    const raw = [
      '"The basic idea remains the same: a radical Local-First approach."',
      "---------------------------------------------------------------------------------------------------",
      "„Základní myšlenka zůstává nekompromisní.“",
    ].join("\n");
    const out = sanitizeDescriptionForMarkdown(raw);
    expect(out).toBe(
      [
        '"The basic idea remains the same: a radical Local-First approach."',
        "",
        "„Základní myšlenka zůstává nekompromisní.“",
      ].join("\n")
    );
    expect(out).not.toMatch(/^-{3,}$/m);
  });

  it("soft-escapes ATX headings", () => {
    expect(sanitizeDescriptionForMarkdown("# Big title\nMore")).toContain(
      "\\# Big title"
    );
  });
});

describe("sidebarAboutText", () => {
  it("sanitizes doxa-style descriptions", () => {
    const d = sidebarAboutText('"English quote"\n---\nCzech quote', "doxa");
    expect(d).toBe('"English quote"\n\nCzech quote');
  });

  it("maps the retired gittr GitHub about to the product line", () => {
    const stale =
      "Host your Git repositories on Nostr for enhanced discoverability. Make your code discoverable across the Nostr network and decentralize your code";
    expect(sidebarAboutText(stale, "gittr")).toBe(
      "Decentralized and discoverable Nostr gits, apps and pages"
    );
    expect(descriptionAfterForgeRefetch(stale, stale, "gittr")).toBe(
      "Decentralized and discoverable Nostr gits, apps and pages"
    );
    expect(
      descriptionAfterForgeRefetch(stale, "My custom about", "gittr")
    ).toBe("My custom about");
  });

  it("lets a real GitHub about through after refetch", () => {
    const next = "Decentralized and discoverable Nostr gits, apps and pages";
    expect(descriptionAfterForgeRefetch(next, next, "gittr")).toBe(next);
    expect(
      descriptionAfterForgeRefetch(
        next,
        "Host your Git repositories on Nostr for enhanced discoverability.",
        "gittr"
      )
    ).toBe(next);
  });
});

describe("preferOwnedDescription", () => {
  it("does not let a stale Nostr event restore the old gittr about", async () => {
    const { preferOwnedDescription } = await import("./repo-about-text");
    const stale =
      "Host your Git repositories on Nostr for enhanced discoverability.";
    expect(preferOwnedDescription(stale, stale, "gittr")).toBe(
      "Decentralized and discoverable Nostr gits, apps and pages"
    );
  });

  it("prefers non-placeholder Nostr description over local placeholder", async () => {
    const { preferOwnedDescription } = await import("./repo-about-text");
    expect(
      preferOwnedDescription(
        "Repository: chatty",
        "Local Bitcoin tutor",
        "chatty"
      )
    ).toBe("Local Bitcoin tutor");
  });

  it("keeps owner local description when event is placeholder", async () => {
    const { preferOwnedDescription } = await import("./repo-about-text");
    expect(
      preferOwnedDescription("My custom about", "Repository: chatty", "chatty")
    ).toBe("My custom about");
  });

  it("prefers newer real event description over older local real description", async () => {
    const { preferOwnedDescription } = await import("./repo-about-text");
    // Latest NIP-34 wins when both are real (owner republished About)
    expect(
      preferOwnedDescription("Old about", "New about from settings", "chatty")
    ).toBe("New about from settings");
  });
});

describe("descriptionKeepingForgeRefetch", () => {
  it("keeps the forge About when the announcement is older", async () => {
    const { descriptionKeepingForgeRefetch } = await import("./repo-about-text");
    const forge = "Public git server for gittr. Bare repos on disk.";
    const announcement =
      "Public git bridge for gittr. Formerly published as gitnostr.";
    expect(
      descriptionKeepingForgeRefetch(forge, announcement, "gittr-git-bridge", 1_700_000_100, 1_700_000_000)
    ).toBe(forge);
  });

  it("takes a newer announcement after Push", async () => {
    const { descriptionKeepingForgeRefetch } = await import("./repo-about-text");
    expect(
      descriptionKeepingForgeRefetch(
        "Public git server for gittr.",
        "Pushed about",
        "gittr-git-bridge",
        1_700_000_000,
        1_700_000_100
      )
    ).toBe("Pushed about");
  });
});
