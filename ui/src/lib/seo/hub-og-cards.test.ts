import { describe, expect, it } from "vitest";

import { isOurGeneratedSocialCard } from "../utils/social-image";

import {
  HUB_OG,
  hubOgCard,
  hubOgCardForTagline,
  hubOgImagePath,
} from "./hub-og-cards";

describe("hub share cards", () => {
  it("keeps the homepage card on discovery, not hosting", () => {
    const home = `${HUB_OG.home.title} ${HUB_OG.home.line}`.toLowerCase();
    expect(home).toContain("findable");
    expect(home).toContain("nostr");
    expect(home).not.toMatch(/\bhost/);
    expect(home).not.toMatch(/announc/);
    expect(hubOgImagePath("home")).toBe("/og/sign/home5");
  });

  it("gives each shared page its own title and picture path", () => {
    const titles = Object.values(HUB_OG).map((card) => card.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(hubOgCard("new")?.title).toBe("Create or import");
    expect(hubOgCard("explore")?.mark).toBe("NIP-34");
    expect(hubOgCard("apps")?.mark).toBe("NIP-82");
    expect(hubOgCard("pages")?.line.toLowerCase()).toContain("site");
    expect(hubOgCard("missing")).toBeNull();
    expect(hubOgImagePath("nostrGit")).toBe("/og/sign/nostr-git5");
  });

  it("still understands the old splash taglines", () => {
    expect(
      hubOgCardForTagline("Create or import — Nostr git & foreign mirrors").id
    ).toBe("new");
    expect(hubOgCardForTagline("something new").title).toBe("something new");
  });

  it("treats the fresh card paths as our own 1200×630 images", () => {
    expect(
      isOurGeneratedSocialCard(
        "https://gittr.space/og/sign/home5",
        "https://gittr.space"
      )
    ).toBe(true);
    expect(
      isOurGeneratedSocialCard(
        "https://gittr.space/og/person/npub1abc",
        "https://gittr.space"
      )
    ).toBe(true);
    expect(
      isOurGeneratedSocialCard(
        "https://gittr.space/og/git/npub1abc/gittr",
        "https://gittr.space"
      )
    ).toBe(true);
  });
});
