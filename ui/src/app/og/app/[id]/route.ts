import { createAppOgImage } from "@/lib/seo/create-app-og-image";
import { createHubOgImage } from "@/lib/seo/create-og-image";
import { fetchAppOgData } from "@/lib/seo/fetch-app-og-data";
import { HUB_OG } from "@/lib/seo/hub-og-cards";
import { APPS_MINE_SEGMENT } from "@/lib/seo/software-app-path";

export const runtime = "nodejs";
export const revalidate = 3600;

function decodeAppId(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/** Per-app card. Fresh path so Telegram does not reuse /apps/{id}/opengraph-image. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const appId = decodeAppId(id || "");
  if (!appId || appId.toLowerCase() === APPS_MINE_SEGMENT) {
    return createHubOgImage(HUB_OG.apps);
  }
  try {
    const data = await fetchAppOgData(appId);
    return createAppOgImage(data);
  } catch {
    return createHubOgImage(HUB_OG.apps);
  }
}
