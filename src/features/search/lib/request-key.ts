import type { SearchTab } from "@/features/search/types";
import type { PersistedPreferences } from "@/features/settings/lib/preferences";

const SEARCH_CACHE_VERSION = 20;

export function createSearchRuntimeKey(
  preferences: PersistedPreferences,
  tab: SearchTab = "all",
) {
  const { settings, engines } = preferences;
  // Preferences for another tab cannot affect this request or its cache.
  return JSON.stringify({
    engines: [...engines[tab === "all" ? "general" : tab]].sort(),
    trackerCleaner: settings.trackerCleaner,
    answers:
      tab === "all"
        ? {
            aiAnswer: settings.aiAnswer,
            calculator: settings.calculator,
            place: settings.place,
            hashSearch: settings.hashSearch,
            selfInfo: settings.selfInfo,
            torCheck: settings.torCheck,
            timeZone: settings.timeZone,
            unitConverter: settings.unitConverter,
          }
        : undefined,
    resultsPerPage: preferences.settings.loadMoreCount,
    uiLanguage: preferences.settings.uiLanguage,
    searchCacheVersion: SEARCH_CACHE_VERSION,
  });
}

export function createSearchRequestKey(
  queryStringWithoutPage: string,
  requestedPage: number,
  runtimeKey: string,
) {
  const params = new URLSearchParams(queryStringWithoutPage);
  params.sort();

  return JSON.stringify({
    params: params.toString(),
    page: requestedPage,
    runtime: runtimeKey,
  });
}
