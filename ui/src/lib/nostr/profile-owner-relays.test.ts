import { describe, expect, it } from "vitest";

import {
  absorbProfileOwnerRelayEvent,
  createProfileOwnerRelayHints,
  profileOwnerExtraRelays,
} from "./profile-owner-relays";

describe("profileOwnerExtraRelays", () => {
  it("dials the announcement relay and the NIP-65 write relay ahead of read inboxes", () => {
    const hints = createProfileOwnerRelayHints();
    absorbProfileOwnerRelayEvent(hints, {
      kind: 30617,
      created_at: 1,
      tags: [
        ["d", "bitcoin"],
        ["relays", "wss://git.sprovoost.nl/"],
        ["clone", "https://git.sprovoost.nl/npub1example/bitcoin.git"],
      ],
    });
    absorbProfileOwnerRelayEvent(hints, {
      kind: 10002,
      created_at: 10,
      pubkey: "ab",
      tags: [
        ["r", "wss://nostr.sprovoost.nl/", "write"],
        ["r", "wss://relay.primal.net/", "read"],
        ["r", "wss://relay.damus.io"],
      ],
    });

    const extra = profileOwnerExtraRelays({
      already: ["wss://relay.ngit.dev", "wss://nos.lol"],
      hints,
    });
    expect(extra[0]).toBe("wss://git.sprovoost.nl");
    expect(extra[1]).toBe("wss://nostr.sprovoost.nl");
    expect(extra).toContain("wss://relay.damus.io");
    expect(extra.indexOf("wss://nostr.sprovoost.nl")).toBeLessThan(
      extra.indexOf("wss://relay.primal.net")
    );
    expect(extra).not.toContain("wss://relay.ngit.dev");
  });

  it("counts relays already opened toward the cap", () => {
    const hints = createProfileOwnerRelayHints();
    absorbProfileOwnerRelayEvent(hints, {
      kind: 30617,
      created_at: 1,
      tags: [["d", "bitcoin"], ["relays", "wss://git.example.com"]],
    });
    for (let i = 0; i < 6; i++) {
      absorbProfileOwnerRelayEvent(hints, {
        kind: 10002,
        created_at: 2,
        tags: [["r", `wss://relay${i}.example.com`, "write"]],
      });
    }
    expect(
      profileOwnerExtraRelays({
        already: [],
        chosen: [
          "wss://relay0.example.com",
          "wss://relay1.example.com",
          "wss://relay2.example.com",
          "wss://relay3.example.com",
          "wss://relay4.example.com",
          "wss://relay5.example.com",
        ],
        hints,
      })
    ).toEqual([]);
  });

  it("keeps an older kind 10002 from replacing a newer outbox", () => {
    const hints = createProfileOwnerRelayHints();
    absorbProfileOwnerRelayEvent(hints, {
      kind: 10002,
      created_at: 20,
      tags: [["r", "wss://nostr.sprovoost.nl", "write"]],
    });
    absorbProfileOwnerRelayEvent(hints, {
      kind: 10002,
      created_at: 5,
      tags: [["r", "wss://relay.example.invalid", "write"]],
    });
    expect(profileOwnerExtraRelays({ already: [], hints })).toEqual([
      "wss://nostr.sprovoost.nl",
    ]);
  });

  it("skips home relays, dead GRASP hosts, and relays already in the discovery set", () => {
    const hints = createProfileOwnerRelayHints();
    absorbProfileOwnerRelayEvent(hints, {
      kind: 30617,
      created_at: 1,
      tags: [
        ["d", "demo"],
        ["relays", "wss://umbrel.local:4848"],
        ["relays", "wss://git-01.uid.ovh"],
        ["relays", "wss://relay.ngit.dev"],
        ["relays", "wss://git.example.com"],
      ],
    });
    expect(
      profileOwnerExtraRelays({ already: ["wss://relay.ngit.dev"], hints })
    ).toEqual(["wss://git.example.com"]);
  });
});
