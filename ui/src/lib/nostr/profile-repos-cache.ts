type ProfileReposCacheEntry = {
  at: number;
  repos: unknown[];
  complete: boolean;
  generation: number;
};

const cache = new Map<string, ProfileReposCacheEntry>();
const generation = new Map<string, number>();
const CACHE_MAX = 80;

function keyOf(ownerHex: string): string {
  return ownerHex.trim().toLowerCase();
}

export function profileReposCacheGeneration(ownerHex: string): number {
  return generation.get(keyOf(ownerHex)) || 0;
}

export function readProfileReposCache(
  ownerHex: string
): { at: number; repos: unknown[]; complete: boolean } | null {
  const key = keyOf(ownerHex);
  const entry = cache.get(key);
  if (!entry || entry.generation !== (generation.get(key) || 0)) return null;
  return entry;
}

export function writeProfileReposCache(
  ownerHex: string,
  repos: unknown[],
  complete: boolean,
  seenGeneration: number
): void {
  const key = keyOf(ownerHex);
  if (seenGeneration !== (generation.get(key) || 0)) return;
  cache.delete(key);
  cache.set(key, {
    at: Date.now(),
    repos,
    complete,
    generation: seenGeneration,
  });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (!oldest) break;
    cache.delete(oldest);
  }
}

/** Drop this person's cached repo list so the next page load reads the new push. */
export function invalidateProfileReposCache(ownerHex: string): void {
  const key = keyOf(ownerHex);
  if (!/^[0-9a-f]{64}$/.test(key)) return;
  generation.set(key, (generation.get(key) || 0) + 1);
  cache.delete(key);
}
