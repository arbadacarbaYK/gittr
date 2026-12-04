/**
 * The line a signer (Amber, nos2x, Alby) shows while you approve a push.
 * NIP-34 keeps the repo name in tags. Those apps show `content` and the `alt`
 * tag, not the `d` tag, so an empty content looks like a blank signature.
 */

export function gitRepositorySignerLabel(repoName: string): string {
  const name = (repoName || "").trim() || "repository";
  return `git repository: ${name}`;
}

export function repositoryStateSignerLabel(repoName: string): string {
  const name = (repoName || "").trim() || "repository";
  return `repository state: ${name}`;
}

export function pushAuthSignerLabel(repoName?: string): string {
  const name = (repoName || "").trim();
  if (!name) return "Authorize a gittr push";
  return `Authorize push of ${name}`;
}

/** One alt tag, replaced if a caller already added one. */
export function withSignerAlt(tags: string[][], label: string): string[][] {
  const rest = (tags || []).filter((tag) => tag[0] !== "alt");
  return [...rest, ["alt", label]];
}
