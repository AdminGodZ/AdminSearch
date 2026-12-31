import {
  createClientClosedResponse,
  fetchUpstream,
} from "@/server/upstream-fetch";
import {
  createFaviconCache,
  createFaviconHeaders,
  type FaviconPayload,
  readFilePayload,
} from "./favicon-cache.ts";

const NEGATIVE_CACHE_CONTROL = "public, max-age=300";

type FileRouteOptions = {
  /** Where the file is that a request asks for, if it may have one. */
  getSource: (params: URLSearchParams) => URL | undefined;
  maxBytes: number;
  timeoutMs: number;
  type: "audio/" | "image/";
};

/**
 * The part of a file that a request asks for. Safari plays no sound from a
 * server that only ever sends all of it.
 */
function getPart(range: string | null, length: number) {
  const [, from, to] = /^bytes=(\d+)-(\d*)$/u.exec(range ?? "") ?? [];
  if (from === undefined) return undefined;

  const start = Number(from);
  const end = Math.min(to ? Number(to) : length - 1, length - 1);
  return { start, end, isValid: start <= end };
}

function createFileResponse(
  { body, contentType }: FaviconPayload,
  request: Request,
) {
  const headers = {
    ...createFaviconHeaders(contentType),
    "accept-ranges": "bytes",
  };
  const length = body.byteLength;
  const part = getPart(request.headers.get("range"), length);

  if (!part) return new Response(body, { headers });
  if (!part.isValid) {
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${length}` },
    });
  }
  return new Response(body.subarray(part.start, part.end + 1), {
    status: 206,
    headers: {
      ...headers,
      "content-range": `bytes ${part.start}-${part.end}/${length}`,
    },
  });
}

/** Passes on small files of another service, which never sees the reader. */
export function createFileRoute({
  getSource,
  maxBytes,
  timeoutMs,
  type,
}: FileRouteOptions) {
  const cache = createFaviconCache({
    maxBytes: 4 * 1024 * 1024,
    maxEntries: 256,
    negativeTtlMs: 5 * 60 * 1000,
    successTtlMs: 24 * 60 * 60 * 1000,
  });

  async function load(source: URL) {
    try {
      const response = await fetchUpstream(
        source,
        { headers: { accept: `${type}*` }, redirect: "error" },
        { timeoutMs },
      );
      return (await readFilePayload(response, type, maxBytes)) ?? null;
    } catch {
      // An unreachable service is a cacheable miss too.
      return null;
    }
  }

  return async (request: Request) => {
    const source = getSource(new URL(request.url).searchParams);
    if (!source) return new Response(null, { status: 400 });

    const payload = await cache.getOrLoad(source.href, () => load(source));
    if (request.signal.aborted) return createClientClosedResponse();

    return payload
      ? createFileResponse(payload, request)
      : new Response(null, {
          status: 404,
          headers: { "cache-control": NEGATIVE_CACHE_CONTROL },
        });
  };
}
