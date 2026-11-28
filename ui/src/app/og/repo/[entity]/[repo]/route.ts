import { createRepoOgImage } from "@/lib/seo/create-repo-og-image";
import { fetchRepoOgData } from "@/lib/seo/fetch-repo-og-data";
import { getPublicSiteUrl } from "@/lib/utils/public-site-url";

export const runtime = "nodejs";
export const revalidate = 3600;

/** Repo card. Fresh path so Telegram does not reuse /opengraph-image. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ entity: string; repo: string }> }
) {
  const { entity, repo } = await context.params;
  let decodedRepo = repo;
  try {
    decodedRepo = decodeURIComponent(repo);
  } catch {
    decodedRepo = repo;
  }
  const data = await fetchRepoOgData(entity, decodedRepo, getPublicSiteUrl());
  return createRepoOgImage(data);
}
