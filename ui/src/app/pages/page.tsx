import { hubOgImagePath } from "@/lib/seo/hub-og-cards";
import {
  PAGES_DESCRIPTION,
  buildPageSiteMetadata,
} from "@/lib/seo/site-metadata";

import { GittrPagesClient } from "./GittrPagesClient";

export const metadata = buildPageSiteMetadata({
  path: "/pages",
  title: "Published sites",
  description: PAGES_DESCRIPTION,
  imagePath: hubOgImagePath("pages"),
  imageAlt: "Published sites — a repository push becomes a site you can open",
});

const pagesBase = (
  process.env.NEXT_PUBLIC_GITTR_PAGES_URL || "https://pages.gittr.space"
).replace(/\/$/, "");

export default function GittrPagesHubPage() {
  return <GittrPagesClient pagesBase={pagesBase} />;
}
