import { describe, expect, it } from "vitest";

import {
  describeRelayWrite,
  relaysForAcceptedRepoEvent,
} from "./republish-event-to-relays";

describe("relaysForAcceptedRepoEvent", () => {
  it("puts our relay first and does not repeat it", () => {
    const relays = relaysForAcceptedRepoEvent();
    expect(relays[0]).toBe("wss://relay.gittr.space");
    expect(relays.filter((url) => url === "wss://relay.gittr.space")).toHaveLength(
      1
    );
    expect(relays).toContain("wss://relay.ngit.dev");
  });
});

describe("describeRelayWrite", () => {
  it("says the homepage can list the push when our relay accepted it", () => {
    expect(
      describeRelayWrite({
        acceptedRelays: ["wss://relay.gittr.space"],
      })
    ).toMatch(/relay\.gittr\.space/);
  });

  it("says the homepage will keep the old date when nothing accepted", () => {
    expect(
      describeRelayWrite({
        acceptedRelays: [],
        relays: [
          {
            url: "wss://relay.gittr.space",
            ok: false,
            message: "blocked: kind unallowed",
          },
        ],
      })
    ).toMatch(/blocked: kind unallowed/);
  });
});
