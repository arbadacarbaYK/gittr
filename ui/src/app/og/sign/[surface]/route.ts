import { createHubOgImage } from "@/lib/seo/create-og-image";
import { hubOgCard } from "@/lib/seo/hub-og-cards";

export const runtime = "nodejs";
export const dynamic = "force-static";

/** Hub pictures with the signature lockup. Fresh path for Telegram. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ surface: string }> }
) {
  const { surface } = await context.params;
  const card = hubOgCard(surface === "home2" ? "home" : surface);
  if (!card) {
    return new Response("Not found", { status: 404 });
  }
  return createHubOgImage(card);
}
