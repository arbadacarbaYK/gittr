import { OG_SIZE, createHubOgImage } from "@/lib/seo/create-og-image";
import { HUB_OG } from "@/lib/seo/hub-og-cards";

export const runtime = "nodejs";

export const alt = "Why Nostr git — repos, pages, and apps that stay yours";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function OpenGraphImage() {
  return createHubOgImage(HUB_OG.nostrGit);
}
