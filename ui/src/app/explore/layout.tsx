import type { ReactNode } from "react";

import {
  EXPLORE_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

export const metadata = buildPageSiteMetadata({
  path: "/explore",
  title: "Explore Nostr git repos",
  description: EXPLORE_DESCRIPTION,
  imagePath: "/og/scene/explore",
  imageAlt: "gittr Explore — public Nostr git repositories",
});

export default function ExploreLayout({ children }: { children: ReactNode }) {
  return children;
}
