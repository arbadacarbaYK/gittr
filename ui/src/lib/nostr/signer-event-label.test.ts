import { describe, expect, it } from "vitest";

import {
  gitRepositorySignerLabel,
  pushAuthSignerLabel,
  repositoryStateSignerLabel,
  withSignerAlt,
} from "./signer-event-label";

describe("signer event labels", () => {
  it("names the repo the way a signer screen can show it", () => {
    expect(gitRepositorySignerLabel("gittr-mcp")).toBe(
      "git repository: gittr-mcp"
    );
    expect(repositoryStateSignerLabel("gittr-mcp")).toBe(
      "repository state: gittr-mcp"
    );
    expect(pushAuthSignerLabel("gittr-mcp")).toBe("Authorize push of gittr-mcp");
  });

  it("keeps a single alt tag", () => {
    expect(
      withSignerAlt(
        [
          ["d", "gittr-mcp"],
          ["alt", "old"],
        ],
        "git repository: gittr-mcp"
      )
    ).toEqual([
      ["d", "gittr-mcp"],
      ["alt", "git repository: gittr-mcp"],
    ]);
  });
});
