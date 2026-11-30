/**
 * Copy for hub share cards (home, create, explore, apps, pages, …).
 * The drawing lives in create-og-image.tsx. Keep this file free of next/og
 * so metadata and unit tests can import the words.
 *
 * Homepage wording stays discovery. Do not put “hosting” back on that card.
 */

export type HubOgCard = {
  id: string;
  title: string;
  line: string;
  /** Quiet protocol label, bottom-right. Empty when it would be jargon. */
  mark: string;
};

export const HUB_OG = {
  home: {
    id: "home",
    title: "decentralized repos, apps and nostr pages",
    line: "From any forge. They stay findable on Nostr.",
    mark: "",
  },
  new: {
    id: "new",
    title: "Create or import",
    line: "Bring a repository onto Nostr, or start a new one.",
    mark: "NIP-34",
  },
  explore: {
    id: "explore",
    title: "Repos on Nostr",
    line: "Public gits, from any forge. One directory.",
    mark: "NIP-34",
  },
  apps: {
    id: "apps",
    title: "Apps on Nostr",
    line: "Installable software, announced from the git that built it.",
    mark: "NIP-82",
  },
  pages: {
    id: "pages",
    title: "Published sites",
    line: "Push the repository. The site is live to open.",
    mark: "",
  },
  help: {
    id: "help",
    title: "Help",
    line: "Clone, issues, pull requests, Pages, and apps.",
    mark: "",
  },
  nostrGit: {
    id: "nostr-git",
    title: "Nostr git",
    line: "Repos, pages, and apps that stay yours.",
    mark: "",
  },
  bounty: {
    id: "bounty",
    title: "Bounty hunt",
    line: "Sats on open issues, paid when a pull request lands.",
    mark: "",
  },
} as const satisfies Record<string, HubOgCard>;

export type HubOgId = keyof typeof HUB_OG;

const BY_ID: Record<string, HubOgCard> = {
  home: HUB_OG.home,
  new: HUB_OG.new,
  explore: HUB_OG.explore,
  apps: HUB_OG.apps,
  pages: HUB_OG.pages,
  help: HUB_OG.help,
  "nostr-git": HUB_OG.nostrGit,
  bounty: HUB_OG.bounty,
};

/** Taglines the old splash cards used. Kept so a missed caller still maps. */
const BY_TAGLINE: Record<string, HubOgCard> = {
  "gits announced to Nostr": HUB_OG.home,
  "Create or import — Nostr git & foreign mirrors": HUB_OG.new,
  "Explore — public Nostr git repositories": HUB_OG.explore,
  "Apps — NIP-82 software on Nostr": HUB_OG.apps,
  "Pages — sites published on Nostr": HUB_OG.pages,
  "Help — Nostr git hosting": HUB_OG.help,
  "Repos, pages, and apps that stay yours": HUB_OG.nostrGit,
  "Bounty Hunt — Lightning on Nostr git": HUB_OG.bounty,
};

/**
 * Fresh path so Telegram does not reuse a picture it stored for
 * `/opengraph-image` or `/og/home-card`. It keys the cache on the path.
 */
export function hubOgImagePath(id: HubOgId | HubOgCard["id"]): string {
  const card = BY_ID[id] ?? HUB_OG[id as HubOgId];
  // "5" is a new path so Telegram fetches “decentralized repos, apps and nostr pages”
  // instead of the “your repos stay findable” picture it already stored.
  return `/og/sign/${card.id}5`;
}

export function hubOgCard(surface: string): HubOgCard | null {
  return BY_ID[surface] ?? null;
}

export function hubOgCardForTagline(tagline: string): HubOgCard {
  return (
    BY_TAGLINE[tagline] ?? {
      id: "custom",
      title: tagline,
      line: "",
      mark: "",
    }
  );
}
