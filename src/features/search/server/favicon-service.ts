import { keepAliveFetch } from "../../../server/keep-alive-fetch.ts";
import {
  createFaviconCache,
  type FaviconResolver,
  fetchFavicon,
  isFaviconResolver,
  normalizeFaviconAuthority,
} from "./favicon-cache.ts";

const REQUEST_TIMEOUT_MS = 2_500;
const DAY_MS = 24 * 60 * 60 * 1000;
/** One page of results. */
const MAX_PRELOADED = 20;

// The page and the API route can load separate copies of this module; icons
// that one of them loads ahead must be there for the other.
const cacheKey = Symbol.for("adminsearch.favicons");
const processWide = globalThis as typeof globalThis & {
  [cacheKey]?: ReturnType<typeof createFaviconCache>;
};
processWide[cacheKey] ??= createFaviconCache({
  maxBytes: 16 * 1024 * 1024,
  maxEntries: 4_000,
  negativeTtlMs: DAY_MS,
  successTtlMs: 7 * DAY_MS,
});
const cache = processWide[cacheKey];

export function loadFavicon(resolver: FaviconResolver, authority: string) {
  return cache.getOrLoad(`${resolver}:${authority}`, () => {
    // Redirects share one time budget.
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    return fetchFavicon(authority, resolver, (url, headers) =>
      keepAliveFetch(url, { headers, signal }),
    );
  });
}

/** Loads the icons of results while the page is still on its way. */
export function preloadFavicons(urls: string[], resolver: string) {
  if (!isFaviconResolver(resolver)) {
    return;
  }

  const hostnames = new Set(urls.map((url) => URL.parse(url)?.hostname));

  for (const hostname of [...hostnames].slice(0, MAX_PRELOADED)) {
    const authority = normalizeFaviconAuthority(hostname ?? null);

    if (authority) {
      void loadFavicon(resolver, authority);
    }
  }
}
