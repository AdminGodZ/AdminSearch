import { getBadgeSource } from "@/features/search/lib/badge-address";
import {
  createFaviconCache,
  createFaviconHeaders,
  readFaviconPayload,
} from "@/features/search/server/favicon-cache";
import {
  createClientClosedResponse,
  fetchUpstream,
} from "@/server/upstream-fetch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const REQUEST_TIMEOUT_MS = 2_500;
const NEGATIVE_CACHE_CONTROL = "public, max-age=300";
const badgeCache = createFaviconCache({
  maxBytes: 4 * 1024 * 1024,
  maxEntries: 256,
  negativeTtlMs: 5 * 60 * 1000,
  successTtlMs: 24 * 60 * 60 * 1000,
});

async function loadBadge(source: URL) {
  try {
    const response = await fetchUpstream(
      source,
      { headers: { accept: "image/*" }, redirect: "error" },
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    return await readFaviconPayload(response, "google");
  } catch {
    // An unreachable service is a cacheable miss too.
    return null;
  }
}

/** The badge of a team that Google only gave the address of. */
export async function GET(request: Request) {
  const source = getBadgeSource(new URL(request.url).searchParams.get("id"));
  if (!source) return new Response(null, { status: 400 });

  const payload = await badgeCache.getOrLoad(source.href, () =>
    loadBadge(source),
  );

  if (request.signal.aborted) return createClientClosedResponse();

  return payload
    ? new Response(payload.body, {
        headers: createFaviconHeaders(payload.contentType),
      })
    : new Response(null, {
        status: 404,
        headers: { "cache-control": NEGATIVE_CACHE_CONTROL },
      });
}
