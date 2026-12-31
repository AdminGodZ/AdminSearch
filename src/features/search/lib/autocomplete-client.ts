/** Keys pressed in quick succession share a request. */
export const AUTOCOMPLETE_REQUEST_SPACING_MS = 50;
const REQUEST_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX_ENTRIES = 300;
/** The server's connection to the provider stays open a little longer. */
const WARM_UP_INTERVAL_MS = 150_000;

type AutocompleteFetcher = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

type AutocompleteClientOptions = {
  cacheMaxEntries?: number;
  cacheTtlMs?: number;
  fetcher?: AutocompleteFetcher;
  maxQueryLength: number;
  maxSuggestions: number;
  minQueryLength: number;
  now?: () => number;
};

type CachedSuggestions = {
  expiresAt: number;
  suggestions: string[];
};

export function normalizeAutocompleteQuery(query: string) {
  return query.trim().replace(/\s+/g, " ");
}

function createQueryKey(query: string) {
  return normalizeAutocompleteQuery(query).toLowerCase();
}

function parseSuggestions(payload: unknown, maxSuggestions: number) {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("suggestions" in payload) ||
    !Array.isArray(payload.suggestions)
  ) {
    return [];
  }

  const suggestions = new Set<string>();
  for (const item of payload.suggestions) {
    if (suggestions.size >= maxSuggestions) {
      break;
    }
    if (typeof item === "string" && item.trim()) {
      suggestions.add(item.trim());
    }
  }
  return [...suggestions];
}

/**
 * What to show for a text until its own answer is there: what is already
 * known to fit, then the rows on the screen, so that the list keeps its
 * height and does not flicker with every key.
 */
export function bridgeSuggestions(
  query: string,
  expected: string[],
  shown: { query: string; suggestions: string[] },
) {
  const key = createQueryKey(query);
  const shownKey = createQueryKey(shown.query);
  const isRelated = key.startsWith(shownKey) || shownKey.startsWith(key);
  const rows = isRelated ? shown.suggestions : [];
  const fits = (row: string) => row.toLowerCase().startsWith(key);

  return [...new Set([...expected, ...rows.filter(fits), ...rows])]
    .filter((row) => row.toLowerCase() !== key)
    .slice(0, Math.max(expected.length, rows.length));
}

/**
 * Suggestions of one provider. A request is never canceled: its answer also
 * tells what to expect for the longer text that was typed in the meantime.
 */
export function createAutocompleteClient({
  cacheMaxEntries = CACHE_MAX_ENTRIES,
  cacheTtlMs = CACHE_TTL_MS,
  fetcher = (input, init) => fetch(input, init),
  maxQueryLength,
  maxSuggestions,
  minQueryLength,
  now = Date.now,
}: AutocompleteClientOptions) {
  const cache = new Map<string, CachedSuggestions>();
  const inFlight = new Map<string, Promise<string[]>>();
  let requestedAt = Number.NEGATIVE_INFINITY;
  let warmedUpAt = Number.NEGATIVE_INFINITY;

  function readCache(key: string) {
    const cached = cache.get(key);

    if (!cached) {
      return undefined;
    }

    cache.delete(key);

    if (cached.expiresAt <= now()) {
      return undefined;
    }

    // Re-insert to keep least-recently-used order.
    cache.set(key, cached);
    return cached.suggestions;
  }

  function writeCache(key: string, suggestions: string[]) {
    cache.delete(key);
    cache.set(key, { expiresAt: now() + cacheTtlMs, suggestions });

    for (const oldest of cache.keys()) {
      if (cache.size <= cacheMaxEntries) {
        break;
      }
      cache.delete(oldest);
    }
  }

  function send(path: string) {
    warmedUpAt = now();
    return fetcher(path, {
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  async function fetchSuggestions(query: string, key: string) {
    requestedAt = now();
    const response = await send(
      `/api/autocomplete?q=${encodeURIComponent(query)}`,
    );

    if (!response.ok) {
      return [];
    }

    const suggestions = parseSuggestions(await response.json(), maxSuggestions);

    // No suggestions can also mean that the provider did not answer.
    if (suggestions.length > 0) {
      writeCache(key, suggestions);
    }

    return suggestions;
  }

  function getCachedSuggestions(query: string) {
    return readCache(createQueryKey(query));
  }

  /** Suggestions for the beginning of a text that fit all of it. */
  function getExpectedSuggestions(query: string) {
    const key = createQueryKey(query);
    const expected = new Set<string>();

    for (let end = key.length - 1; end >= minQueryLength; end -= 1) {
      for (const suggestion of readCache(key.slice(0, end)) ?? []) {
        const candidate = suggestion.toLowerCase();

        if (candidate.startsWith(key) && candidate !== key) {
          expected.add(suggestion);
        }
      }
    }

    return [...expected].slice(0, maxSuggestions);
  }

  /** How long to wait before the next request, usually not at all. */
  function getRequestDelay() {
    return Math.max(0, requestedAt + AUTOCOMPLETE_REQUEST_SPACING_MS - now());
  }

  function requestSuggestions(query: string): Promise<string[]> {
    const normalizedQuery = normalizeAutocompleteQuery(query);

    if (
      normalizedQuery.length < minQueryLength ||
      normalizedQuery.length > maxQueryLength
    ) {
      return Promise.resolve([]);
    }

    const key = createQueryKey(normalizedQuery);
    const cached = readCache(key);

    if (cached) {
      return Promise.resolve(cached);
    }

    let request = inFlight.get(key);

    if (!request) {
      request = fetchSuggestions(normalizedQuery, key).finally(() => {
        inFlight.delete(key);
      });
      inFlight.set(key, request);
    }

    return request;
  }

  /** Opens the connections that the first suggestions would wait for. */
  function warmUp() {
    if (now() - warmedUpAt < WARM_UP_INTERVAL_MS) {
      return;
    }

    // Only the first letter would notice if this fails.
    send("/api/autocomplete").catch(() => undefined);
  }

  return {
    getCachedSuggestions,
    getExpectedSuggestions,
    getRequestDelay,
    requestSuggestions,
    warmUp,
  };
}

export type AutocompleteClient = ReturnType<typeof createAutocompleteClient>;
