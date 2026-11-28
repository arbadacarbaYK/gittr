import {
  APPS_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

import { AppsDirectoryClient } from "./AppsDirectoryClient";

export const metadata = buildPageSiteMetadata({
  path: "/apps",
  title: "Apps — Nostr software catalog",
  description: APPS_DESCRIPTION,
  imagePath: "/og/scene/apps",
  imageAlt: "gittr Apps — NIP-82 software on Nostr",
});

export default function AppsPage() {
  return <AppsDirectoryClient />;
}
