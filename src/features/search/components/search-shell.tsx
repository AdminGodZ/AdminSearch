"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, type ReactNode, use, useEffect, useMemo } from "react";

import { LoadingResults } from "@/features/search/components/loading-results";
import { SearchPageHeader } from "@/features/search/components/search-page-header";
import { useResultKeys } from "@/features/search/components/use-result-keys";
import { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import {
  getSearchPageState,
  type SearchPageState,
} from "@/features/search/lib/url-state";
import type { SearchTab } from "@/features/search/types";
import {
  getAutocompleteScope,
  getSearchInterfacePreferences,
  type PersistedPreferences,
  type SearchInterfacePreferences,
} from "@/features/settings/lib/preferences";
import { useSyncedPreferences } from "@/features/settings/lib/preferences-client";
import { ToolPanel } from "@/features/tools/components/tool-panel";
import { findTool } from "@/features/tools/lib/find-tool";
import { cn } from "@/lib/utils";

type SearchShellState = Pick<
  ReturnType<typeof useSearchNavigation>,
  "target" | "startSearch"
> & {
  /** A tool shows the result, so another answer would only repeat it. */
  hasCalculated: boolean;
  interfacePreferences: SearchInterfacePreferences;
  route: SearchPageState;
};

const SearchShellContext = createContext<SearchShellState | null>(null);

export function useSearchShell() {
  const state = use(SearchShellContext);
  if (!state) throw new Error("useSearchShell needs a SearchShell around it");
  return state;
}

/**
 * Images use the full width. Everything else starts below the query, and only
 * what is marked as wide goes beyond a comfortable line length.
 */
function getColumnClassName(tab: SearchTab) {
  return tab === "images"
    ? "px-4 md:px-6"
    : "px-4 md:pr-6 md:pl-[204px] [&>:not([data-wide])]:max-w-[652px]";
}

/**
 * What a search does not replace: the header and, below it, a tool for the
 * query. The home page has this ready before a search starts, so it shows up
 * without waiting for the server.
 */
export function SearchShell({
  children,
  initialPreferences,
}: {
  children: ReactNode;
  initialPreferences: PersistedPreferences;
}) {
  const metadataT = useTranslations("Metadata");
  const searchParams = useSearchParams();
  const preferences = useSyncedPreferences(initialPreferences);
  const route = useMemo(
    () => getSearchPageState(searchParams, preferences),
    [searchParams, preferences],
  );
  const { currentQuery, currentTab } = route;
  const { target, startSearch, changeSearch } = useSearchNavigation();
  useResultKeys();
  const targetRoute = useMemo(
    () => getSearchPageState(target, preferences),
    [target, preferences],
  );
  const interfacePreferences = useMemo<SearchInterfacePreferences>(
    () => getSearchInterfacePreferences(preferences.settings),
    [preferences.settings],
  );

  useEffect(() => {
    if (!interfacePreferences.queryInTitle || !currentQuery) {
      document.title = `AdminSearch - ${metadataT("searchTitle")}`;
      return;
    }

    document.title = `AdminSearch - ${currentQuery}`;
  }, [currentQuery, interfacePreferences.queryInTitle, metadataT]);

  const { calculator, tools, uiLanguage, unitConverter } = preferences.settings;
  const tool = useMemo(() => {
    const found =
      tools && currentTab === "all"
        ? findTool(currentQuery, uiLanguage)
        : undefined;
    const isOff =
      (found?.id === "calculator" && !calculator) ||
      (found?.id === "converter" && !unitConverter);
    return isOff ? undefined : found;
  }, [calculator, currentQuery, currentTab, tools, uiLanguage, unitConverter]);
  const isChanging = target !== searchParams.toString();

  return (
    <SearchShellContext
      value={{
        hasCalculated: tool?.id === "calculator" || tool?.id === "converter",
        interfacePreferences,
        route,
        startSearch,
        target,
      }}
    >
      <SearchPageHeader
        {...targetRoute}
        autocompleteScope={getAutocompleteScope(preferences.settings)}
        isBusy={isChanging}
        startSearch={startSearch}
        changeSearch={changeSearch}
      />
      <main
        className={cn(
          "flex-1 pt-4 pb-14 transition-opacity duration-150",
          getColumnClassName(currentTab),
          // The results on screen are not the ones that were just asked for.
          isChanging && "opacity-40",
        )}
      >
        {/* It needs no search engine, so it does not wait for one. */}
        {tool ? (
          <div className="mb-5">
            <ToolPanel
              key={currentQuery}
              tool={tool}
              navigation={{ target, startSearch }}
            />
          </div>
        ) : null}
        {currentQuery ? <LoadingResults tab={currentTab} /> : null}
        {children}
      </main>
    </SearchShellContext>
  );
}
