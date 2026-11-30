import { hubOgImagePath } from "@/lib/seo/hub-og-cards";
import {
  APPS_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

import { AppsDirectoryClient } from "./AppsDirectoryClient";

export const metadata = buildPageSiteMetadata({
  path: "/apps",
  title: "Apps on Nostr",
  description: APPS_DESCRIPTION,
  imagePath: hubOgImagePath("apps"),
  imageAlt: "Apps on Nostr — installable software announced from the git",
});

export default function AppsPage() {
  return <AppsDirectoryClient />;
}
