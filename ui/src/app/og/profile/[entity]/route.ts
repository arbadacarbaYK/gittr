import { createProfileOgImage } from "@/lib/seo/create-profile-og-image";
import { fetchProfileOgData } from "@/lib/seo/fetch-profile-og-data";

export const runtime = "nodejs";

/**
 * profile1 — name, handle, about, avatar.
 * A dedicated path so messengers do not reuse a raw avatar or an old splash.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ entity: string }> }
) {
  const { entity } = await context.params;
  const data = await fetchProfileOgData(entity || "");
  return createProfileOgImage(data);
}
