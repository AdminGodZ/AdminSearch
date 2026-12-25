import { LANGUAGE_TAG, SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import {
  createSearchRequestKey,
  createSearchRuntimeKey,
} from "@/features/search/lib/request-key";
import type { SearchTab } from "@/features/search/types";
import {
  getSearchPreferenceDefaults,
  type PersistedPreferences,
  type SearchPreferenceDefaults,
} from "@/features/settings/lib/preferences";

export type QueryParamUpdates = Record<
  string,
  string | number | null | undefined
>;

// The filters of a search. The search API rejects any other value.
const searchFilterChecks = {
  tab: (value: string) =>
    value === "all" || normalizeSearchTab(value) !== "all",
  language: (value: string) =>
    value.trim() === "auto" || LANGUAGE_TAG.test(value.trim()),
  timeRange: (value: string) => normalizeSearchTimeRange(value) !== undefined,
  safeSearch: (value: string) => [0, 1, 2].includes(Number(value)),
};

/**
 * Drops filter values the search does not know, for example from an old
 * bookmark. The page would show a default for them while the search fails.
 */
function dropUnknownFilters(current: { toString(): string }) {
  const params = new URLSearchParams(current.toString());

  for (const [name, isKnown] of Object.entries(searchFilterChecks)) {
    const value = params.get(name);

    if (value !== null && !isKnown(value)) {
      params.delete(name);
    }
  }

  return params;
}

/**
 * Fills in the user's saved search defaults for parameters the URL does not
 * set. An explicit value, including `language=auto` or `timeRange=any`, always
 * wins so filters can override a saved default.
 */
export function applySearchPreferenceDefaults(
  current: URLSearchParams | { toString(): string },
  defaults: SearchPreferenceDefaults,
) {
  const params = new URLSearchParams(current.toString());

  if (!params.get("tab") && defaults.defaultTab !== "all") {
    params.set("tab", defaults.defaultTab);
  }

  if (!params.get("language") && defaults.language) {
    params.set("language", defaults.language);
  }

  if (!params.get("timeRange") && defaults.timeRange) {
    params.set("timeRange", defaults.timeRange);
  }

  if (!params.has("safeSearch") && defaults.safeSearch !== 0) {
    params.set("safeSearch", String(defaults.safeSearch));
  }

  return params;
}

function normalizeSearchTab(value: string | null): SearchTab {
  return value === "images" || value === "videos" || value === "news"
    ? value
    : "all";
}

export function normalizeSearchTimeRange(value: string | null) {
  return value === "any" ||
    value === "day" ||
    value === "month" ||
    value === "year"
    ? value
    : undefined;
}

function normalizeSearchSafeSearch(value: string | null): 0 | 1 | 2 {
  const level = Number(value);
  return level === 1 || level === 2 ? level : 0;
}

function normalizeSearchPage(value: string | null) {
  const page = Number(value ?? "1");
  return Number.isInteger(page) && page > 0
    ? Math.min(page, SEARCH_MAX_PAGE)
    : 1;
}

/** The server render and the interactive page must identify the same search. */
export function getSearchPageState(
  current: { toString(): string },
  preferences: PersistedPreferences,
) {
  const params = applySearchPreferenceDefaults(
    dropUnknownFilters(current),
    getSearchPreferenceDefaults(preferences.settings),
  );
  const requestedPage = normalizeSearchPage(params.get("page"));
  // Continuations belong to a specific response, never to a new search.
  params.delete("page");
  params.delete("cursor");
  const queryStringWithoutPage = params.toString();
  const currentQuery = params.get("q")?.trim() ?? "";
  const currentTab = normalizeSearchTab(params.get("tab"));
  const runtime = createSearchRuntimeKey(preferences, currentTab);
  const currentLanguage = params.get("language")?.trim() || undefined;
  const currentTimeRange = normalizeSearchTimeRange(params.get("timeRange"));
  const currentSafeSearch = normalizeSearchSafeSearch(params.get("safeSearch"));

  return {
    currentQuery,
    currentTab,
    currentLanguage,
    currentTimeRange,
    currentSafeSearch,
    requestedPage,
    queryStringWithoutPage,
    requestKey: createSearchRequestKey(
      queryStringWithoutPage,
      requestedPage,
      runtime,
    ),
    // The browser stores all loaded pages together.
    searchCacheKey: JSON.stringify({
      query: currentQuery,
      tab: currentTab,
      language: currentLanguage ?? null,
      timeRange: currentTimeRange ?? null,
      safeSearch: currentSafeSearch,
      runtime,
    }),
  };
}

export type SearchPageState = ReturnType<typeof getSearchPageState>;

/** Both server rendering and load-more requests advance the same cursor. */
export function createSearchPageParams(
  queryString: string,
  page: number,
  cursor?: string,
) {
  return mergeSearchParams(queryString, {
    page: page > 1 ? page : undefined,
    cursor: page > 1 ? cursor : undefined,
  });
}

export function mergeSearchParams(
  current: URLSearchParams | { toString(): string },
  updates: QueryParamUpdates,
) {
  const next = new URLSearchParams(current.toString());

  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === "") {
      next.delete(key);
      continue;
    }

    next.set(key, String(value));
  }

  return next;
}

export function buildHref(
  pathname: string,
  current: URLSearchParams | { toString(): string },
  updates: QueryParamUpdates = {},
) {
  const params = mergeSearchParams(current, updates);
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}
