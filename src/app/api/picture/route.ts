import { getPictureSource } from "@/features/search/lib/picture-address";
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
const pictureCache = createFaviconCache({
  maxBytes: 4 * 1024 * 1024,
  maxEntries: 256,
  negativeTtlMs: 5 * 60 * 1000,
  successTtlMs: 24 * 60 * 60 * 1000,
});

async function loadPicture(source: URL) {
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

/** A picture that Google only gave the address of. */
export async function GET(request: Request) {
  const source = getPictureSource(new URL(request.url).searchParams);
  if (!source) return new Response(null, { status: 400 });

  const payload = await pictureCache.getOrLoad(source.href, () =>
    loadPicture(source),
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
