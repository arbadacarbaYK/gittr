import type { ReactNode } from "react";

import { hubOgImagePath } from "@/lib/seo/hub-og-cards";
import {
  EXPLORE_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

export const metadata = buildPageSiteMetadata({
  path: "/explore",
  title: "Repos on Nostr",
  description: EXPLORE_DESCRIPTION,
  imagePath: hubOgImagePath("explore"),
  imageAlt: "Repos on Nostr — public gits from any forge, in one directory",
});

export default function ExploreLayout({ children }: { children: ReactNode }) {
  return children;
}
