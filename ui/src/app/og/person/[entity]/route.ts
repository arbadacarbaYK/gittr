import { createProfileOgImage } from "@/lib/seo/create-profile-og-image";
import { fetchProfileOgData } from "@/lib/seo/fetch-profile-og-data";

export const runtime = "nodejs";

/** Profile card with the signature. Fresh path so Telegram does not reuse /og/profile. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ entity: string }> }
) {
  const { entity } = await context.params;
  const data = await fetchProfileOgData(entity || "");
  return createProfileOgImage(data);
}
