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

const HOSTNAME_PATTERN = /^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])$/u;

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

export function normalizeFaviconContentType(value: string | null) {
  const contentType = value?.trim();

  return contentType?.toLowerCase().startsWith("image/")
    ? contentType
    : undefined;
}

const MAX_FAVICON_BYTES = 256 * 1024;

export async function readFaviconPayload(
  response: Response,
  resolver: FaviconResolver,
): Promise<FaviconPayload | null> {
  const contentType = normalizeFaviconContentType(
    response.headers.get("content-type"),
  );
  const declaredLength = Number(response.headers.get("content-length"));
  if (!response.ok || !contentType || declaredLength > MAX_FAVICON_BYTES) {
    await discardBody(response.body);
    return null;
  }

  try {
    const body = await readLimitedBody(response.body, MAX_FAVICON_BYTES);
    return isUsableFaviconPayload(resolver, body.byteLength)
      ? { body, contentType }
      : null;
  } catch {
    // A truncated, oversized or timed-out icon is a cacheable miss.
    return null;
  }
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
