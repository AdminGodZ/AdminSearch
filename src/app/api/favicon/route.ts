import {
  createFaviconCache,
  createFaviconHeaders,
  fetchFavicon,
  normalizeFaviconAuthority,
  resolveFaviconResolver,
} from "@/features/search/server/favicon-cache";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  createClientClosedResponse,
  fetchUpstream,
} from "@/server/upstream-fetch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const REQUEST_TIMEOUT_MS = 2_500;
const NEGATIVE_CACHE_CONTROL = "public, max-age=300";
const faviconCache = createFaviconCache({
  maxBytes: 4 * 1024 * 1024,
  maxEntries: 256,
  negativeTtlMs: 5 * 60 * 1000,
  successTtlMs: 24 * 60 * 60 * 1000,
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const authority = normalizeFaviconAuthority(
    url.searchParams.get("authority"),
  );

  if (!authority) {
    return new Response(null, { status: 400 });
  }

  if (request.signal.aborted) {
    return createClientClosedResponse();
  }

  const resolver = await resolveFaviconResolver(
    url.searchParams.get("resolver"),
    async () => (await getPersistedPreferences()).settings.faviconResolver,
  );

  if (request.signal.aborted) {
    return createClientClosedResponse();
  }

  const payload = await faviconCache.getOrLoad(
    `${resolver}:${authority}`,
    () => {
      // Redirects share one time budget.
      const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      return fetchFavicon(authority, resolver, (url, init) =>
        fetchUpstream(url, init, {
          requestSignal: deadline,
          timeoutMs: REQUEST_TIMEOUT_MS,
        }),
      );
    },
  );

  if (request.signal.aborted) {
    return createClientClosedResponse();
  }

  if (!payload) {
    return new Response(null, {
      status: 404,
      headers: {
        "cache-control": NEGATIVE_CACHE_CONTROL,
      },
    });
  }

  return new Response(payload.body, {
    status: 200,
    headers: createFaviconHeaders(payload.contentType),
  });
}
