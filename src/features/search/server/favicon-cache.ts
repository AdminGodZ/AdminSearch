import { discardBody, readLimitedBody } from "../../../server/response-body.ts";

export type FaviconResolver = "duckduckgo" | "google" | "kagi" | "yandex";

export type FaviconPayload = {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
};

type FaviconCacheValue = FaviconPayload | null;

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

export function normalizeFaviconResolver(
  value: string | null | undefined,
): FaviconResolver {
  return value === "duckduckgo" || value === "kagi" || value === "yandex"
    ? value
    : "google";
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

export async function resolveFaviconResolver(
  explicitResolver: string | null,
  loadPreferredResolver: () => Promise<string | null | undefined>,
) {
  if (explicitResolver !== null) {
    return normalizeFaviconResolver(explicitResolver);
  }

  return normalizeFaviconResolver(await loadPreferredResolver());
}

const MAX_FAVICON_BYTES = 256 * 1024;

/** A small file, unless it is of another type, too large or cut off. */
export async function readFilePayload(
  response: Response,
  type: "audio/" | "image/",
  maxBytes: number,
): Promise<FaviconPayload | null> {
  const contentType = response.headers.get("content-type")?.trim();
  const declaredLength = Number(response.headers.get("content-length"));
  if (
    !response.ok ||
    !contentType?.toLowerCase().startsWith(type) ||
    declaredLength > maxBytes
  ) {
    await discardBody(response.body);
    return null;
  }

  try {
    const body = await readLimitedBody(response.body, maxBytes);
    return body.byteLength ? { body, contentType } : null;
  } catch {
    return null;
  }
}

export async function readFaviconPayload(
  response: Response,
  resolver: FaviconResolver,
): Promise<FaviconPayload | null> {
  const payload = await readFilePayload(response, "image/", MAX_FAVICON_BYTES);
  return payload && isUsableFaviconPayload(resolver, payload.body.byteLength)
    ? payload
    : null;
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
      return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(`https://${authority}`)}&size=32`;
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
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
): Promise<FaviconPayload | null> {
  let url: URL | undefined = new URL(getResolverUrl(authority, resolver));

  try {
    for (let hop = 0; url && hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetcher(url, {
        method: "GET",
        headers: { accept: "image/*" },
        redirect: "manual",
      });

      if (response.status < 300 || response.status >= 400) {
        return await readFaviconPayload(response, resolver);
      }

      await discardBody(response.body);
      url = resolveRedirect(response.headers.get("location"), url, resolver);
    }
  } catch {
    // An unreachable service is a cacheable miss too.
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
