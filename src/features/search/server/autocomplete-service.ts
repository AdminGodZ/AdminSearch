// Server-side autocomplete: one request to the selected provider per unique
// query, shared by concurrent callers, cached per provider for an hour. After
// ten minutes, the next caller still gets the cached answer at once, and a new
// one is fetched for whoever comes later.
//
// Upstream refusals (403, 429, 503) put that provider on a cooldown that
// honours Retry-After; nothing retries, solves challenges or switches to a
// different provider. Failures resolve to no suggestions.

import { browserFetch } from "../../../server/engines/http.ts";
import { keepAliveFetch } from "../../../server/keep-alive-fetch.ts";
import { discardBody, readLimitedBody } from "../../../server/response-body.ts";
import {
  AUTOCOMPLETE_MAX_BROWSER_SUGGESTIONS,
  AUTOCOMPLETE_MAX_QUERY_LENGTH,
  AUTOCOMPLETE_MIN_QUERY_LENGTH,
} from "../lib/limits.ts";
import {
  type AutocompleteLocale,
  type AutocompleteProviderId,
  type AutocompleteVisitor,
  autocompleteAdapters,
  buildAutocompleteUrl,
  parseAutocompleteSuggestions,
} from "./autocomplete-providers.ts";

export const AUTOCOMPLETE_UPSTREAM_TIMEOUT_MS = 2_500;
export const AUTOCOMPLETE_SERVER_FRESH_MS = 10 * 60_000;
/** Nothing can also mean that something is wrong at the provider. */
export const AUTOCOMPLETE_SERVER_EMPTY_FRESH_MS = 60_000;
export const AUTOCOMPLETE_SERVER_CACHE_TTL_MS = 60 * 60_000;
export const AUTOCOMPLETE_SERVER_CACHE_MAX_ENTRIES = 2_000;
export const AUTOCOMPLETE_MAX_BODY_BYTES = 64 * 1024;
export const AUTOCOMPLETE_COOLDOWN_MS = 60_000;
export const AUTOCOMPLETE_MAX_COOLDOWN_MS = 15 * 60_000;
export const AUTOCOMPLETE_USER_AGENT = "AdminSearch-Autocomplete/1.0";

/** An unused connection stays open a little longer than this. */
const WARM_UP_AFTER_MS = 150_000;
const BLOCK_STATUSES = new Set([403, 429, 503]);
const ACCEPTED_CONTENT_TYPE =
  /^(application\/(json|javascript|x-javascript|x-suggestions\+json)|text\/(javascript|plain|json))\b/i;
// Anti-JSON-hijacking prefixes some suggestion APIs put before the payload.
const XSSI_PREFIX = /^\)\]\}'?\s*/;

type UpstreamResponse = Pick<Response, "headers" | "status"> & {
  body: ReadableStream<Uint8Array> | null;
};

export type AutocompleteFetcher = (
  input: URL,
  init: {
    headers: Record<string, string>;
    method: "GET" | "HEAD";
    signal: AbortSignal;
  },
) => Promise<UpstreamResponse>;

export type AutocompleteServiceOptions = {
  /** Used for the providers that answer browsers only. */
  browserFetcher?: (
    input: URL,
    init: { accept: string; signal: AbortSignal },
  ) => Promise<UpstreamResponse>;
  cacheMaxEntriesPerProvider?: number;
  cacheTtlMs?: number;
  cooldownMs?: number;
  emptyFreshMs?: number;
  fetcher?: AutocompleteFetcher;
  freshMs?: number;
  maxBodyBytes?: number;
  maxCooldownMs?: number;
  maxSuggestions?: number;
  now?: () => number;
  timeoutMs?: number;
};

export type AutocompleteRequest = {
  locale?: AutocompleteLocale;
  provider: AutocompleteProviderId;
  query: string;
  visitor?: AutocompleteVisitor;
};

type CachedSuggestions = {
  storedAt: number;
  suggestions: string[];
};

type ProviderState = {
  blockedUntil: number;
  cache: Map<string, CachedSuggestions>;
  /** When the connection to the provider was last in use. */
  connectedAt: number;
  flights: Map<string, Promise<string[]>>;
};

function normalizeQuery(query: string) {
  return query.trim().replace(/\s+/g, " ");
}

function decodeBody(bytes: Uint8Array, contentType: string) {
  const charset = /charset="?([\w-]+)"?/i.exec(contentType)?.[1];

  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function parseRetryAfter(value: string | null, now: number) {
  if (!value) {
    return undefined;
  }

  const trimmed = value.trim();

  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1_000;
  }

  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : date - now;
}

export function createAutocompleteService({
  browserFetcher = browserFetch,
  cacheMaxEntriesPerProvider = AUTOCOMPLETE_SERVER_CACHE_MAX_ENTRIES,
  cacheTtlMs = AUTOCOMPLETE_SERVER_CACHE_TTL_MS,
  cooldownMs = AUTOCOMPLETE_COOLDOWN_MS,
  emptyFreshMs = AUTOCOMPLETE_SERVER_EMPTY_FRESH_MS,
  fetcher = keepAliveFetch,
  freshMs = AUTOCOMPLETE_SERVER_FRESH_MS,
  maxBodyBytes = AUTOCOMPLETE_MAX_BODY_BYTES,
  maxCooldownMs = AUTOCOMPLETE_MAX_COOLDOWN_MS,
  maxSuggestions = AUTOCOMPLETE_MAX_BROWSER_SUGGESTIONS,
  now = Date.now,
  timeoutMs = AUTOCOMPLETE_UPSTREAM_TIMEOUT_MS,
}: AutocompleteServiceOptions = {}) {
  const providers = new Map<AutocompleteProviderId, ProviderState>();

  function getState(provider: AutocompleteProviderId) {
    let state = providers.get(provider);

    if (!state) {
      state = {
        blockedUntil: 0,
        cache: new Map(),
        connectedAt: Number.NEGATIVE_INFINITY,
        flights: new Map(),
      };
      providers.set(provider, state);
    }

    return state;
  }

  function readCache(state: ProviderState, key: string) {
    const cached = state.cache.get(key);

    if (!cached) {
      return undefined;
    }

    state.cache.delete(key);

    if (cached.storedAt + cacheTtlMs <= now()) {
      return undefined;
    }

    // Re-insert to keep least-recently-used order.
    state.cache.set(key, cached);
    return cached;
  }

  function writeCache(
    state: ProviderState,
    key: string,
    suggestions: string[],
  ) {
    if (cacheMaxEntriesPerProvider <= 0 || cacheTtlMs <= 0) {
      return;
    }

    if (suggestions.length === 0 && readCache(state, key)?.suggestions.length) {
      return;
    }

    const currentTime = now();

    for (const [cachedKey, cached] of state.cache) {
      if (cached.storedAt + cacheTtlMs <= currentTime) {
        state.cache.delete(cachedKey);
      }
    }

    state.cache.delete(key);
    state.cache.set(key, { storedAt: currentTime, suggestions });

    while (state.cache.size > cacheMaxEntriesPerProvider) {
      const oldest = state.cache.keys().next().value;

      if (oldest === undefined) {
        break;
      }

      state.cache.delete(oldest);
    }
  }

  function startCooldown(state: ProviderState, response: UpstreamResponse) {
    const currentTime = now();
    const retryAfter = parseRetryAfter(
      response.headers.get("retry-after"),
      currentTime,
    );
    const duration = Math.min(
      maxCooldownMs,
      Math.max(cooldownMs, retryAfter ?? 0),
    );

    state.blockedUntil = Math.max(state.blockedUntil, currentTime + duration);
  }

  async function fetchFromProvider(
    request: Pick<AutocompleteRequest, "provider" | "query"> & { url: URL },
    state: ProviderState,
    key: string,
  ) {
    const { url } = request;
    const signal = AbortSignal.timeout(timeoutMs);
    const accept = "application/json, text/javascript;q=0.9, */*;q=0.1";
    let response: UpstreamResponse;

    try {
      response = autocompleteAdapters[request.provider].browserOnly
        ? await browserFetcher(url, { accept, signal })
        : await fetcher(url, {
            method: "GET",
            headers: { accept, "user-agent": AUTOCOMPLETE_USER_AGENT },
            signal,
          });
    } catch {
      return [];
    }

    try {
      if (BLOCK_STATUSES.has(response.status)) {
        startCooldown(state, response);
        return [];
      }

      const contentType = response.headers.get("content-type") ?? "";
      const declaredLength = Number(response.headers.get("content-length"));

      if (
        response.status !== 200 ||
        !ACCEPTED_CONTENT_TYPE.test(contentType) ||
        declaredLength > maxBodyBytes
      ) {
        return [];
      }

      const bytes = await readLimitedBody(response.body, maxBodyBytes);
      const text = decodeBody(bytes, contentType).replace(XSSI_PREFIX, "");
      const suggestions = parseAutocompleteSuggestions(
        request.provider,
        JSON.parse(text),
        request.query,
        maxSuggestions,
      );

      writeCache(state, key, suggestions);
      return suggestions;
    } catch {
      return [];
    } finally {
      // Releases the connection when the body was skipped or partly read.
      await discardBody(response.body);
    }
  }

  /**
   * Not canceled when the caller leaves: somebody who types on asks for the
   * next text, and often comes back to this one.
   */
  function startFlight(
    request: Parameters<typeof fetchFromProvider>[0],
    state: ProviderState,
    key: string,
  ) {
    state.connectedAt = now();
    const flight = fetchFromProvider(request, state, key).finally(() => {
      state.flights.delete(key);
    });
    state.flights.set(key, flight);
    return flight;
  }

  /**
   * Suggestions from `provider` only. Resolves to `[]` on invalid input,
   * cooldown or upstream failure, and never rejects.
   */
  async function getSuggestions({
    locale,
    provider,
    query,
    visitor,
  }: AutocompleteRequest): Promise<string[]> {
    const normalizedQuery = normalizeQuery(query);

    if (
      normalizedQuery.length < AUTOCOMPLETE_MIN_QUERY_LENGTH ||
      normalizedQuery.length > AUTOCOMPLETE_MAX_QUERY_LENGTH
    ) {
      return [];
    }

    const state = getState(provider);
    const url = buildAutocompleteUrl(
      provider,
      normalizedQuery,
      locale,
      visitor,
    );
    // The address has everything that the suggestions depend on.
    const key = url.href.toLowerCase();
    const cached = readCache(state, key);

    const known = cached?.suggestions ?? [];
    const knownFor = known.length > 0 ? freshMs : emptyFreshMs;

    if (cached && cached.storedAt + knownFor > now()) {
      return known;
    }

    if (state.blockedUntil > now()) {
      return known;
    }

    const flight =
      state.flights.get(key) ??
      startFlight({ provider, query: normalizedQuery, url }, state, key);

    return known.length > 0 ? known : flight;
  }

  /** Connects to the provider before the first letter, without any text. */
  async function warmUp(
    provider: AutocompleteProviderId,
    locale?: AutocompleteLocale,
  ) {
    const state = getState(provider);
    const currentTime = now();

    if (
      autocompleteAdapters[provider].browserOnly ||
      state.blockedUntil > currentTime ||
      state.connectedAt + WARM_UP_AFTER_MS > currentTime
    ) {
      return;
    }

    state.connectedAt = currentTime;
    const { origin } = buildAutocompleteUrl(provider, "a", locale);

    try {
      const response = await fetcher(new URL(origin), {
        method: "HEAD",
        headers: { "user-agent": AUTOCOMPLETE_USER_AGENT },
        signal: AbortSignal.timeout(timeoutMs),
      });
      await discardBody(response.body);
    } catch {
      // The first suggestions connect by themselves.
    }
  }

  return {
    getSuggestions,
    warmUp,
    /** Remaining cooldown for a provider in milliseconds, 0 when usable. */
    getCooldownMs(provider: AutocompleteProviderId) {
      return Math.max(0, (providers.get(provider)?.blockedUntil ?? 0) - now());
    },
  };
}

export type AutocompleteService = ReturnType<typeof createAutocompleteService>;

let sharedService: AutocompleteService | undefined;

export function getAutocompleteService() {
  sharedService ??= createAutocompleteService();
  return sharedService;
}
