"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useMemo,
  useState,
} from "react";

import { DashRing } from "@/components/loading-ui/dash-ring";
import { Button } from "@/components/ui/button";
import { AiAnswerPanel } from "@/features/search/components/ai-answer";
import { AnswerCards } from "@/features/search/components/answer-cards";
import { ImagePreviewRoot } from "@/features/search/components/image-grid";
import { ImageSuggestionStrip } from "@/features/search/components/image-suggestion-strip";
import { InfoBoxPanel } from "@/features/search/components/info-box";
import { LoadingResults } from "@/features/search/components/loading-results";
import {
  QueryCorrection,
  RelatedSearches,
  type SuggestionNavigation,
} from "@/features/search/components/query-suggestions";
import { ResultList } from "@/features/search/components/result-list";
import { SearchAnswers } from "@/features/search/components/search-answers";
import { SearchPageHeader } from "@/features/search/components/search-page-header";
import { SearchPlace } from "@/features/search/components/search-place";
import { useResultKeys } from "@/features/search/components/use-result-keys";
import { useSearchNavigation } from "@/features/search/components/use-search-navigation";
import { useSearchResults } from "@/features/search/components/use-search-results";
import {
  isBetweenResults,
  placeLateCards,
} from "@/features/search/lib/card-place";
import { formatEngineName } from "@/features/search/lib/result-engines";
import { isAreaInQuery } from "@/features/search/lib/search-area";
import {
  buildHref,
  getSearchPageState,
  type SearchPageState,
} from "@/features/search/lib/url-state";
import type {
  InitialSearchResult,
  SearchExtras,
  SearchTab,
} from "@/features/search/types";
import {
  getAutocompleteScope,
  getEngineGroupForTab,
  getSearchInterfacePreferences,
  type PersistedPreferences,
  type SearchInterfacePreferences,
} from "@/features/settings/lib/preferences";
import { useSyncedPreferences } from "@/features/settings/lib/preferences-client";
import { ToolPanel } from "@/features/tools/components/tool-panel";
import { findTool } from "@/features/tools/lib/find-tool";
import { cn } from "@/lib/utils";

/**
 * Images use the full width. Everything else starts below the query, and only
 * what is marked as wide goes beyond a comfortable line length.
 */
function getColumnClassName(tab: SearchTab) {
  return tab === "images"
    ? "px-4 md:px-6"
    : "px-4 md:pr-6 md:pl-[204px] [&>:not([data-wide])]:max-w-[652px]";
}

/** A message in place of results: what happened and what to do about it. */
function Notice({
  children,
  role,
  title,
}: {
  children: ReactNode;
  role?: "alert";
  title: string;
}) {
  return (
    <div role={role} className="space-y-2 py-2 text-[15px] leading-6 text-body">
      <h2 className="text-xl tracking-[-0.011em] wrap-anywhere text-foreground">
        {title}
      </h2>
      {children}
    </div>
  );
}

function SearchResultsSection({
  currentQuery,
  currentTab,
  hasCalculated,
  interfacePreferences,
  searchResults,
  suggestionNavigation,
}: {
  currentQuery: string;
  currentTab: SearchTab;
  /** A tool shows the result, so another answer would only repeat it. */
  hasCalculated: boolean;
  interfacePreferences: SearchInterfacePreferences;
  searchResults: ReturnType<typeof useSearchResults>;
  suggestionNavigation: SuggestionNavigation;
}) {
  const t = useTranslations("Search");
  const format = useFormatter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    activeData,
    canLoadMore,
    handleLoadMore,
    infiniteScrollSentinelRef,
    keepAiAnswer,
    isLoadingMore,
    state,
  } = searchResults;

  const [late, setLate] = useState<SearchExtras & { answerId: string }>();

  if (!currentQuery) {
    return (
      <Notice title={t("readyTitle")}>
        <p>{t("readyDescription")}</p>
      </Notice>
    );
  }

  if (!activeData) {
    return state.status === "error" ? (
      <Notice role="alert" title={t("errorTitle")}>
        <p>{state.message}</p>
      </Notice>
    ) : (
      <LoadingResults tab={currentTab} />
    );
  }

  const {
    aiAnswer,
    answers,
    correction,
    noEngines,
    providerFailures,
    results,
    suggestions,
  } = activeData;
  const hasResults = results.length > 0;
  const seconds = (activeData.requestDurationMs ?? 0) / 1000;
  const count = {
    count: results.length,
    type: t(`resultTypes.${currentTab}`),
  };
  const failedEngines = [
    ...new Set(providerFailures.map(({ engine }) => formatEngineName(engine))),
  ];
  const reason = noEngines
    ? "noEngines"
    : failedEngines.length
      ? "providersUnavailable"
      : "noResults";

  const isReady =
    Boolean(activeData.area) ||
    activeData.cards.length > 0 ||
    activeData.infoboxes.length > 0;
  // Also once they are kept with the results: nothing moves a second time.
  const isLate = !!aiAnswer && late?.answerId === aiAnswer.id;
  const {
    area,
    cards: allCards,
    infoboxes: [infoBox],
  } = isLate ? late : activeData;
  // Somebody who searches for "dentist zürich" has already named the place.
  const openArea =
    area && !isAreaInQuery(area, currentQuery) ? area : undefined;
  const cards = hasCalculated
    ? allCards.filter(({ kind }) => kind !== "fact")
    : allCards;
  // Without results there is nothing for a card to stand between.
  const betweenCards = hasResults ? cards.filter(isBetweenResults) : [];
  const topCards = cards.filter((card) => !betweenCards.includes(card));
  const hasAnswer = topCards.length > 0 || answers.length > 0;
  const cardOptions = {
    isLate,
    faviconResolver: interfacePreferences.faviconResolver,
    navigation: suggestionNavigation,
    openInNewTab: interfacePreferences.openInNewTab,
    showFavicons: interfacePreferences.showFavicons,
    showThumbnails: interfacePreferences.showThumbnails,
    units: interfacePreferences.units,
  };

  const top = (
    <>
      <SearchPlace area={openArea} place={interfacePreferences.place}>
        {hasResults ? (
          <p role="status">
            {/* Results from the cache take no time worth mentioning. */}
            {seconds >= 0.005
              ? t("showingWithDuration", {
                  ...count,
                  duration: format.number(seconds, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }),
                })
              : t("showing", count)}
          </p>
        ) : null}
      </SearchPlace>

      {state.status === "error" ? (
        <p role="alert" className="text-sm leading-6 text-destructive">
          {state.message}
        </p>
      ) : null}

      {correction ? (
        <QueryCorrection correction={correction} {...suggestionNavigation} />
      ) : null}

      {hasCalculated ? null : <SearchAnswers answers={answers} />}
      <AnswerCards cards={topCards} {...cardOptions} />
    </>
  );
  const hasTop =
    hasResults ||
    Boolean(openArea) ||
    state.status === "error" ||
    Boolean(correction) ||
    topCards.length > 0 ||
    (answers.length > 0 && !hasCalculated);

  const list = (
    <>
      {aiAnswer ? (
        <AiAnswerPanel
          key={aiAnswer.id}
          answer={aiAnswer}
          onEnd={keepAiAnswer}
          onExtras={
            isReady
              ? undefined
              : (extras) =>
                  setLate({
                    ...extras,
                    cards: placeLateCards(extras.cards),
                    answerId: aiAnswer.id,
                  })
          }
          faviconResolver={interfacePreferences.faviconResolver}
          openInNewTab={interfacePreferences.openInNewTab}
          showFavicons={interfacePreferences.showFavicons}
        />
      ) : null}

      {currentTab === "images" && suggestions.length ? (
        <ImageSuggestionStrip
          key={suggestions.join("\n")}
          suggestions={suggestions}
          thumbnails={
            interfacePreferences.showThumbnails
              ? results.slice(0, 16).map((result) => result.thumbnailUrl)
              : []
          }
          {...suggestionNavigation}
        />
      ) : null}

      {hasResults ? (
        <ResultList
          between={{ ...cardOptions, cards: betweenCards }}
          compactDensity={interfacePreferences.compactDensity}
          faviconResolver={interfacePreferences.faviconResolver}
          openInNewTab={interfacePreferences.openInNewTab}
          showFavicons={interfacePreferences.showFavicons}
          showThumbnails={interfacePreferences.showThumbnails}
          tab={currentTab}
          results={results}
          urlFormatting={interfacePreferences.urlFormatting}
        />
      ) : null}

      {!hasResults && !hasAnswer ? (
        <Notice title={t(reason, { query: currentQuery })}>
          <p role="status">{t(`${reason}Description`)}</p>
          {reason === "providersUnavailable" ? (
            <p className="text-[13px] text-muted-foreground">
              {t("unavailableProviders", {
                providers: failedEngines.join(", "),
              })}
            </p>
          ) : null}
          {reason === "noResults" ? null : (
            <Button asChild className="mt-2">
              <Link
                href={`/settings?engines=${getEngineGroupForTab(currentTab)}`}
              >
                {t("chooseEngines")}
              </Link>
            </Button>
          )}
        </Notice>
      ) : null}

      {state.status === "load-more-error" ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 pt-3 text-sm text-destructive"
        >
          {state.message}
          <Button
            type="button"
            onClick={
              state.expired
                ? () =>
                    window.location.assign(
                      buildHref(pathname, searchParams, {
                        page: null,
                        cursor: null,
                      }),
                    )
                : handleLoadMore
            }
            aria-disabled={isLoadingMore}
          >
            {t(state.expired ? "refreshResults" : "retry")}
          </Button>
        </div>
      ) : canLoadMore ? (
        <div ref={infiniteScrollSentinelRef} className="pt-3">
          <Button
            type="button"
            className="h-12 w-full"
            onClick={handleLoadMore}
            // A disabled button would drop the keyboard focus.
            aria-disabled={isLoadingMore}
          >
            {isLoadingMore ? <DashRing className="size-5" /> : null}
            {t("loadMore")}
          </Button>
        </div>
      ) : null}
    </>
  );

  if (currentTab !== "all") {
    return (
      <div className="appear min-w-0 space-y-5">
        {top}
        {list}
      </div>
    );
  }

  // Side by side on a wide screen. On others the wrappers are not there, and
  // the parts of both columns follow each other in the order below.
  return (
    <div
      data-wide=""
      className="grid max-w-[652px] gap-5 xl:max-w-none xl:grid-cols-[minmax(0,652px)_minmax(0,1fr)] xl:gap-x-14"
    >
      <div className="max-xl:contents xl:min-w-0 xl:space-y-5">
        {hasTop ? (
          <div className="appear order-2 min-w-0 space-y-5">{top}</div>
        ) : null}
        <div className="appear order-4 min-w-0 space-y-5">{list}</div>
      </div>
      <div className="max-xl:contents xl:space-y-10">
        {infoBox ? (
          <InfoBoxPanel
            key={infoBox.title}
            box={infoBox}
            faviconResolver={interfacePreferences.faviconResolver}
            openInNewTab={interfacePreferences.openInNewTab}
            showFavicons={interfacePreferences.showFavicons}
            showPicture={interfacePreferences.showThumbnails}
            className={cn(
              "appear md:max-xl:-mx-5 xl:max-w-[360px]",
              // An answer comes first. A late box would push the results away.
              isLate ? "order-5" : hasAnswer ? "order-3" : "order-1",
            )}
            {...suggestionNavigation}
          />
        ) : null}
        {suggestions.length ? (
          <div className="appear order-6 max-xl:mt-5 xl:max-w-[288px]">
            <RelatedSearches
              suggestions={suggestions}
              {...suggestionNavigation}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

type SearchPageResultsProps = {
  hasCalculated: boolean;
  route: SearchPageState;
  initialSearchPromise?: Promise<InitialSearchResult>;
  interfacePreferences: SearchInterfacePreferences;
  suggestionNavigation: SuggestionNavigation;
};

function SearchPageResults({
  hasCalculated,
  route,
  initialSearchPromise,
  interfacePreferences,
  suggestionNavigation,
}: SearchPageResultsProps) {
  const { currentQuery, currentTab } = route;
  const initialSearch = initialSearchPromise
    ? use(initialSearchPromise)
    : undefined;
  const initialData =
    initialSearch?.status === "success" ? initialSearch.data : undefined;
  const initialError =
    initialSearch?.status === "error" ? initialSearch.message : undefined;
  const initialRequestKey = initialSearch?.requestKey;
  const t = useTranslations("Search");
  const searchResults = useSearchResults({
    route,
    resultReuseMode: interfacePreferences.resultReuseMode,
    infiniteScroll: interfacePreferences.infiniteScroll,
    requestFailedMessage: t("requestFailed"),
    initialData,
    initialError,
    initialRequestKey,
  });

  return (
    <SearchResultsSection
      currentQuery={currentQuery}
      currentTab={currentTab}
      hasCalculated={hasCalculated}
      interfacePreferences={interfacePreferences}
      searchResults={searchResults}
      suggestionNavigation={suggestionNavigation}
    />
  );
}

export function SearchPageClient({
  initialPreferences,
  initialSearchPromise,
}: {
  initialPreferences: PersistedPreferences;
  initialSearchPromise?: Promise<InitialSearchResult>;
}) {
  const metadataT = useTranslations("Metadata");
  const searchParams = useSearchParams();
  const preferences = useSyncedPreferences(initialPreferences);
  const route = useMemo(
    () => getSearchPageState(searchParams, preferences),
    [searchParams, preferences],
  );
  const { currentQuery, currentTab, requestKey } = route;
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
  const hasCalculated = tool?.id === "calculator" || tool?.id === "converter";

  const results = (
    <Suspense
      key={requestKey}
      fallback={
        <div aria-busy="true">
          <LoadingResults tab={currentTab} />
        </div>
      }
    >
      <SearchPageResults
        hasCalculated={hasCalculated}
        route={route}
        initialSearchPromise={initialSearchPromise}
        interfacePreferences={interfacePreferences}
        suggestionNavigation={{ target, startSearch }}
      />
    </Suspense>
  );

  return (
    <>
      <SearchPageHeader
        {...targetRoute}
        autocompleteScope={getAutocompleteScope(preferences.settings)}
        startSearch={startSearch}
        changeSearch={changeSearch}
      />
      <main
        className={cn(
          "flex-1 pt-4 pb-14 transition-opacity duration-150",
          getColumnClassName(currentTab),
          // The results on screen are not the ones that were just asked for.
          target !== searchParams.toString() && "opacity-40",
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
        {currentTab === "images" ? (
          <ImagePreviewRoot
            key={requestKey}
            openInNewTab={interfacePreferences.openInNewTab}
          >
            {results}
          </ImagePreviewRoot>
        ) : (
          results
        )}
      </main>
    </>
  );
}
