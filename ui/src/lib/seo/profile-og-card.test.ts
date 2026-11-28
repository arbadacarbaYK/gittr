import { describe, expect, it } from "vitest";

import { profileOgImagePath, shapeProfileOgCard } from "./profile-og-card";

const NPUB = "npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc";

describe("profile share card", () => {
  it("uses the display name, nip05, and a short about", () => {
    const card = shapeProfileOgCard(NPUB, {
      display_name: "Ada",
      name: "ada",
      nip05: "ada@example.com",
      about: "Builds things. ".repeat(40),
      picture: "https://cdn.example/ada.png",
    });
    expect(card.name).toBe("Ada");
    expect(card.handle).toBe("ada@example.com");
    expect(card.about?.endsWith("…")).toBe(true);
    expect(card.about && card.about.length).toBeLessThanOrEqual(160);
    expect(card.pictureUrl).toBe("https://cdn.example/ada.png");
  });

  it("drops svg and non-https pictures", () => {
    expect(
      shapeProfileOgCard(NPUB, {
        name: "Ada",
        picture: "https://cdn.example/ada.svg",
      }).pictureUrl
    ).toBeNull();
    expect(
      shapeProfileOgCard(NPUB, {
        name: "Ada",
        picture: "data:image/png;base64,aaaa",
      }).pictureUrl
    ).toBeNull();
  });

  it("falls back to a short npub and skips anonymous stubs", () => {
    const card = shapeProfileOgCard(NPUB, {
      display_name: "Anonymous Nostrich",
      name: NPUB,
    });
    expect(card.name.startsWith("npub1")).toBe(true);
    expect(card.name.length).toBeLessThan(NPUB.length);
    expect(card.handle).toBeNull();
  });

  it("keeps a vanity name when there is no key to look up", () => {
    const card = shapeProfileOgCard("DrShift", null);
    expect(card.name).toBe("DrShift");
    expect(card.handle).toBeNull();
    expect(card.about).toBeNull();
  });

  it("points messengers at the composed card", () => {
    expect(profileOgImagePath("DrShift")).toBe(
      "/og/profile/DrShift?v=profile1"
    );
  });
});
