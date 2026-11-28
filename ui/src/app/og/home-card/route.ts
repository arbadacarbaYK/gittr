import { createHubOgImage } from "@/lib/seo/create-og-image";
import { HUB_OG } from "@/lib/seo/hub-og-cards";

export const runtime = "nodejs";
export const dynamic = "force-static";

/** Previous homepage path. Still serves the current card if something refetches it. */
export async function GET() {
  return createHubOgImage(HUB_OG.home);
}
