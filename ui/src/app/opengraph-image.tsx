import { OG_SIZE, createHubOgImage } from "@/lib/seo/create-og-image";
import { HUB_OG } from "@/lib/seo/hub-og-cards";
import { SITE_TITLE_DEFAULT } from "@/lib/seo/site-copy";

export const runtime = "nodejs";

export const alt = SITE_TITLE_DEFAULT;
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function OpenGraphImage() {
  return createHubOgImage(HUB_OG.home);
}
