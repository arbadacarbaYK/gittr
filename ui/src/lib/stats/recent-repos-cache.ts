import type { PlatformRecentRepo } from "./live-recent-repos";

/**
 * In-process copy of the homepage list. A newer announcement must drop it,
 * or the next page load keeps the list from before the push.
 */
let generation = 0;
let cache: { at: number; repos: PlatformRecentRepo[]; generation: number } | null =
  null;

export function recentReposCacheGeneration(): number {
  return generation;
}

export function readRecentReposCache(): {
  at: number;
  repos: PlatformRecentRepo[];
} | null {
  if (!cache || cache.generation !== generation) return null;
  return { at: cache.at, repos: cache.repos };
}

export function writeRecentReposCache(
  repos: PlatformRecentRepo[],
  seenGeneration: number
): void {
  if (seenGeneration !== generation) return;
  if (repos.length === 0) return;
  cache = { at: Date.now(), repos, generation };
}

export function invalidateRecentReposCache(): void {
  generation += 1;
  cache = null;
}
