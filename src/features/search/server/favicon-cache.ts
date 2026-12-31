import {
  discardBody,
  ResponseTooLargeError,
  readLimitedBody,
} from "../../../server/response-body.ts";
import { faviconResolvers } from "../../settings/lib/provider-options.ts";

export type FaviconResolver = (typeof faviconResolvers)[number];

export type FaviconPayload = {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
};

/** Null if there is no such file. Undefined if the service failed. */
export type FaviconCacheValue = FaviconPayload | null | undefined;

type FaviconCacheEntry = {
  expiresAt: number;
  size: number;
  value: FaviconCacheValue;
};

type FaviconCacheOptions = {
  maxBytes: number;
  maxEntries: number;
  negativeTtlMs: number;
  now?: () => number;
  successTtlMs: number;
};

const HOSTNAME_PATTERN = /^(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])$/u;

/** Accepts a bare hostname (as produced by `URL#hostname`) and nothing else. */
export function normalizeFaviconAuthority(value: string | null) {
  const hostname = value?.trim().toLowerCase();

  if (!hostname || hostname.length > 253 || !HOSTNAME_PATTERN.test(hostname)) {
    return undefined;
  }

  try {
    return new URL(`http://${hostname}`).hostname === hostname
      ? hostname
      : undefined;
  } catch {
    return undefined;
  }
}

export function isFaviconResolver(value: string): value is FaviconResolver {
  return faviconResolvers.some((resolver) => resolver === value);
}

export function isUsableFaviconPayload(
  resolver: FaviconResolver,
  byteLength: number,
) {
  if (byteLength <= 0) {
    return false;
  }

  // Yandex uses a 70-byte placeholder for domains without a favicon.
  return resolver !== "yandex" || byteLength !== 70;
}

const MAX_FAVICON_BYTES = 256 * 1024;

/** A small file, if the response has one of the wanted type. */
export async function readFilePayload(
  response: Response,
  type: "audio/" | "image/",
  maxBytes: number,
): Promise<FaviconCacheValue> {
  const contentType = response.headers.get("content-type")?.trim();
  const declaredLength = Number(response.headers.get("content-length"));

  if (!response.ok || !contentType?.toLowerCase().startsWith(type)) {
    await discardBody(response.body);
    return response.status === 404 ? null : undefined;
  }
  if (declaredLength > maxBytes) {
    await discardBody(response.body);
    return null;
  }

  try {
    const body = await readLimitedBody(response.body, maxBytes);
    // A copy, as small buffers are parts of a large one that would stay in
    // memory for as long as any of them.
    return body.byteLength ? { body: new Uint8Array(body), contentType } : null;
  } catch (error) {
    return error instanceof ResponseTooLargeError ? null : undefined;
  }
}

export async function readFaviconPayload(
  response: Response,
  resolver: FaviconResolver,
): Promise<FaviconCacheValue> {
  const payload = await readFilePayload(response, "image/", MAX_FAVICON_BYTES);
  return payload && !isUsableFaviconPayload(resolver, payload.body.byteLength)
    ? null
    : payload;
}

const MAX_REDIRECTS = 3;
const RESOLVER_DOMAINS: Record<FaviconResolver, string> = {
  duckduckgo: "duckduckgo.com",
  google: "gstatic.com",
  kagi: "kagi.com",
  yandex: "yandex.net",
};

function getResolverUrl(authority: string, resolver: FaviconResolver) {
  const encodedAuthority = encodeURIComponent(authority);

  switch (resolver) {
    case "duckduckgo":
      return `https://icons.duckduckgo.com/ip2/${encodedAuthority}.ico`;
    case "kagi":
      return `https://news.kagi.com/api/favicon-proxy?domain=${encodedAuthority}&quality=fast`;
    case "yandex":
      return `https://favicon.yandex.net/favicon/${encodedAuthority}`;
    default:
      return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${authority}`)}&size=64`;
  }
}

function resolveRedirect(
  location: string | null,
  current: URL,
  resolver: FaviconResolver,
) {
  const next = location ? URL.parse(location, current) : null;
  const domain = RESOLVER_DOMAINS[resolver];

  return next?.protocol === "https:" &&
    !next.port &&
    !next.username &&
    !next.password &&
    (next.hostname === domain || next.hostname.endsWith(`.${domain}`))
    ? next
    : undefined;
}

/**
 * Asks the selected service for an icon. Its redirects may carry an address
 * chosen by the looked-up site, so they are never followed to another host.
 */
export async function fetchFavicon(
  authority: string,
  resolver: FaviconResolver,
  fetcher: (url: URL, headers: { accept: string }) => Promise<Response>,
): Promise<FaviconCacheValue> {
  let url: URL | undefined = new URL(getResolverUrl(authority, resolver));

  try {
    for (let hop = 0; url && hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetcher(url, { accept: "image/*" });

      if (response.status < 300 || response.status >= 400) {
        return await readFaviconPayload(response, resolver);
      }

      await discardBody(response.body);
      url = resolveRedirect(response.headers.get("location"), url, resolver);
    }
  } catch {
    return undefined;
  }

  return null;
}

/** Icons may be SVG: opened as a page, their scripts would run on this site. */
export function createFaviconHeaders(contentType: string) {
  return {
    "cache-control": "public, max-age=86400, stale-while-revalidate=604800",
    "content-disposition": "attachment",
    "content-type": contentType,
  };
}

const FAVICON_CACHE_CONTROL = {
  found: "public, max-age=604800, stale-while-revalidate=2592000",
  missing: "public, max-age=86400",
  failed: "public, max-age=60",
};

export function createFaviconResponse(favicon: FaviconCacheValue) {
  if (!favicon) {
    const { failed, missing } = FAVICON_CACHE_CONTROL;
    return new Response(null, {
      status: 404,
      headers: { "cache-control": favicon === null ? missing : failed },
    });
  }

  return new Response(favicon.body, {
    headers: {
      ...createFaviconHeaders(favicon.contentType),
      "cache-control": FAVICON_CACHE_CONTROL.found,
    },
  });
}

export function createFaviconCache({
  maxBytes,
  maxEntries,
  negativeTtlMs,
  now = Date.now,
  successTtlMs,
}: FaviconCacheOptions) {
  const entries = new Map<string, FaviconCacheEntry>();
  const inFlight = new Map<string, Promise<FaviconCacheValue>>();
  let storedBytes = 0;

  function removeEntry(key: string, entry: FaviconCacheEntry) {
    entries.delete(key);
    storedBytes -= entry.size;
  }

  function pruneExpired(currentTime: number) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= currentTime) {
        removeEntry(key, entry);
      }
    }
  }

  function read(key: string, currentTime: number) {
    const entry = entries.get(key);

    if (!entry) {
      return undefined;
    }

    if (entry.expiresAt <= currentTime) {
      removeEntry(key, entry);
      return undefined;
    }

    entries.delete(key);
    entries.set(key, entry);
    return entry.value;
  }

  function write(key: string, value: FaviconCacheValue, currentTime: number) {
    if (value === undefined) {
      return;
    }

    const size = value?.body.byteLength ?? 0;

    if (size > maxBytes) {
      return;
    }

    pruneExpired(currentTime);

    const existing = entries.get(key);

    if (existing) {
      removeEntry(key, existing);
    }

    while (
      entries.size >= maxEntries ||
      (entries.size > 0 && storedBytes + size > maxBytes)
    ) {
      const oldest = entries.entries().next().value as
        | [string, FaviconCacheEntry]
        | undefined;

      if (!oldest) {
        break;
      }

      removeEntry(oldest[0], oldest[1]);
    }

    entries.set(key, {
      expiresAt: currentTime + (value ? successTtlMs : negativeTtlMs),
      size,
      value,
    });
    storedBytes += size;
  }

  async function getOrLoad(
    key: string,
    load: () => Promise<FaviconCacheValue>,
  ) {
    const cached = read(key, now());

    if (cached !== undefined) {
      return cached;
    }

    const pending = inFlight.get(key);

    if (pending) {
      return pending;
    }

    const request = (async () => {
      try {
        const value = await load();
        write(key, value, now());
        return value;
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, request);
    return request;
  }

  return {
    getOrLoad,
  };
}
