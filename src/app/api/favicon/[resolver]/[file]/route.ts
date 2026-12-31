import { parseFaviconFile } from "@/features/search/lib/favicon-url";
import {
  createFaviconResponse,
  isFaviconResolver,
  normalizeFaviconAuthority,
} from "@/features/search/server/favicon-cache";
import { loadFavicon } from "@/features/search/server/favicon-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type FaviconContext = {
  params: Promise<{ file: string; resolver: string }>;
};

export async function GET(_request: Request, { params }: FaviconContext) {
  const { file, resolver } = await params;
  const authority = normalizeFaviconAuthority(parseFaviconFile(file));

  if (!authority || !isFaviconResolver(resolver)) {
    return new Response(null, { status: 400 });
  }

  return createFaviconResponse(await loadFavicon(resolver, authority));
}
