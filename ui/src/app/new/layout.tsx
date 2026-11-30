import type { ReactNode } from "react";

import { hubOgImagePath } from "@/lib/seo/hub-og-cards";
import {
  NEW_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

export const metadata = buildPageSiteMetadata({
  path: "/new",
  title: "Create or import",
  description: NEW_DESCRIPTION,
  imagePath: hubOgImagePath("new"),
  imageAlt:
    "gittr — create a Nostr git repo or import from GitHub, GitLab, Codeberg",
});

export default function NewLayout({ children }: { children: ReactNode }) {
  return children;
}
