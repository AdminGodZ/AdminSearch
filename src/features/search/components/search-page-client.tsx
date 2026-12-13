// biome-ignore-all lint/performance/noImgElement: Suggestion thumbnails reuse unbounded third-party search-result URLs.
"use client";

import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Suspense, use, useEffect, useMemo, useRef, useState } from "react";

import { DashRing } from "@/components/loading-ui/dash-ring";
import { Header } from "@/components/site/header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Filters } from "@/features/search/components/filters";
import { ImagePreviewRoot } from "@/features/search/components/image-grid";
import { instantAnswerCardClassName } from "@/features/search/components/instant-answer-card-style";
import { ResultList } from "@/features/search/components/result-list";
import { SearchForm } from "@/features/search/components/search-form";
import { SearchTabs } from "@/features/search/components/search-tabs";
import { useSearchResults } from "@/features/search/components/use-search-results";
import { formatEngineName } from "@/features/search/lib/result-engines";
import {
  buildHref,
  getSearchPageState,
  type SearchPageState,
} from "@/features/search/lib/url-state";
import type {
  InitialSearchResult,
  SearchPreview,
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
import { cn } from "@/lib/utils";

const imageSkeletonKeys = Array.from(
  { length: 14 },
  (_, i) => `image-skeleton-${i + 1}`,
);

const resultSkeletonKeys = Array.from(
  { length: 5 },
  (_, i) => `result-skeleton-${i + 1}`,
);

const panelCardClassName = "rounded-[28px]";
const emptyResultsCardClassName =
  "rounded-[28px] border border-[var(--surface-panel-border)] bg-[var(--surface-panel)] ring-0 shadow-none";
const searchHeaderColumns =
  "lg:grid-cols-[162px_minmax(0,725px)_minmax(max-content,1fr)]";
const searchContentColumns = "lg:grid-cols-[182px_minmax(0,1fr)]";

function LoadingResults({
  className,
  tab,
}: {
  className?: string;
  tab: SearchTab;
}) {
  if (tab === "images") {
    return (
      <div className="grid items-start grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-6">
        {imageSkeletonKeys.map((key) => (
          <div key={key} className="self-start overflow-hidden rounded-xl">
            <Skeleton className="aspect-[16/10] w-full rounded-none" />
            <div className="min-h-[68px] space-y-1.5 px-2.5 py-2.5">
              <Skeleton className="h-2.5 w-1/3 rounded-full" />
              <Skeleton className="h-3 w-4/5 rounded-full" />
              <Skeleton className="h-3 w-3/5 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={cn("space-y-8", className)}>
      {resultSkeletonKeys.map((key) => (
        <div key={key} className="flex items-start gap-4 py-1">
          <Skeleton className="mt-1 size-9 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-3">
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-24 rounded-full" />
              <Skeleton className="h-3 w-40 rounded-full" />
            </div>
            <Skeleton className="h-6 w-4/5 rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-full rounded-full" />
              <Skeleton className="h-4 w-2/3 rounded-full" />
            </div>
            <Skeleton className="h-3 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ImageSuggestionStrip({
  suggestions,
  thumbnails,
  pathname,
  searchParams,
}: {
  suggestions: string[];
  thumbnails: Array<string | undefined>;
  pathname: string;
  searchParams: ReturnType<typeof useSearchParams>;
}) {
  const t = useTranslations("Search");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollLeftButton, setShowScrollLeftButton] = useState(false);
  const [showScrollButton, setShowScrollButton] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;

    if (!el) {
      return;
    }

    function check() {
      const container = scrollRef.current;

      if (!container) {
        return;
      }

      setShowScrollButton(
        container.scrollLeft + container.clientWidth <
          container.scrollWidth - 4,
      );
      setShowScrollLeftButton(container.scrollLeft > 4);
    }

    check();
    el.addEventListener("scroll", check, { passive: true });
    const observer = new ResizeObserver(check);
    observer.observe(el);

    return () => {
      el.removeEventListener("scroll", check);
      observer.disconnect();
    };
  }, []);

  if (!suggestions.length) {
    return null;
  }

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        className="overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex min-w-max gap-2.5 pr-12">
          {suggestions.slice(0, 16).map((suggestion, index) => {
            const thumbnailUrl = thumbnails[index];

            return (
              <Link
                key={suggestion}
                href={buildHref(pathname, searchParams, {
                  q: suggestion,
                  page: null,
                })}
                prefetch={false}
                className="group flex h-9 min-w-0 max-w-[220px] items-center gap-2 rounded-full border border-[var(--surface-chip-border)] bg-[var(--surface-panel)] pr-3.5 pl-1 text-left transition-colors hover:bg-accent"
              >
                <div className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--control-bg)]">
                  {thumbnailUrl ? (
                    // react-doctor-disable-next-line nextjs-no-img-element
                    <img
                      src={thumbnailUrl}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>
                <span className="truncate text-[13px] font-medium text-[var(--text-strong)] transition-colors group-hover:text-foreground">
                  {suggestion}
                </span>
              </Link>
            );
          })}
        </div>
      </div>

      {showScrollLeftButton ? (
        <div className="pointer-events-none absolute inset-y-0 left-0 flex w-20 items-center justify-start bg-gradient-to-r from-background from-40% to-transparent">
          <button
            type="button"
            className="pointer-events-auto flex size-9 cursor-pointer items-center justify-center rounded-full border border-[var(--surface-chip-border)] bg-background shadow-sm transition-colors hover:bg-accent"
            onClick={() =>
              scrollRef.current?.scrollBy({ left: -300, behavior: "smooth" })
            }
            aria-label={t("scrollSuggestionsLeft")}
          >
            <ChevronLeft className="size-4" />
          </button>
        </div>
      ) : null}

      {showScrollButton ? (
        <div className="pointer-events-none absolute inset-y-0 right-0 flex w-20 items-center justify-end bg-gradient-to-l from-background from-40% to-transparent">
          <button
            type="button"
            className="pointer-events-auto flex size-9 cursor-pointer items-center justify-center rounded-full border border-[var(--surface-chip-border)] bg-background shadow-sm transition-colors hover:bg-accent"
            onClick={() =>
              scrollRef.current?.scrollBy({ left: 300, behavior: "smooth" })
            }
            aria-label={t("scrollSuggestionsRight")}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SearchAnswers({ answers }: { answers: string[] }) {
  if (!answers.length) {
    return null;
  }

  return (
    <Card className={instantAnswerCardClassName}>
      <CardContent className="space-y-1.5 px-5 py-3">
        {answers.map((answer) => (
          <p
            key={answer}
            className="text-base leading-6 wrap-anywhere text-[var(--text-body)]"
          >
            {answer}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

function SearchPageHeader({
  autocompleteScope,
  currentQuery,
  currentTab,
  currentLanguage,
  currentTimeRange,
  currentSafeSearch,
}: SearchPageState & { autocompleteScope: string | null }) {
  const t = useTranslations("Search");

  return (
    <section className="-mx-5 border-b border-border/70 px-5 sm:-mx-8 sm:px-8 lg:-mx-10 lg:px-10">
      <div className="w-full">
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-1 gap-y-4 lg:grid lg:gap-x-5 lg:gap-y-0",
            searchHeaderColumns,
          )}
        >
          <Link
            href="/"
            className="inline-flex h-12 items-center text-[18px] leading-none font-semibold tracking-tight text-foreground select-none min-[360px]:text-[22px] sm:h-14 sm:text-[26px] lg:-ml-2.5"
          >
            AdminSearch
          </Link>
          <Header className="w-auto lg:order-last lg:justify-self-end" />
          <div className="min-w-0 w-full">
            <SearchForm
              autocompleteScope={autocompleteScope}
              defaultQuery={currentQuery}
              tab={currentTab}
              language={currentLanguage}
              timeRange={currentTimeRange}
              safeSearch={currentSafeSearch}
              size="compact"
              placeholder={t("searchPlaceholder")}
            />
          </div>
        </div>

        <div className="mt-5 w-full">
          <div
            className={cn(
              "grid grid-cols-1 gap-3 lg:gap-x-5 lg:gap-y-0",
              searchContentColumns,
            )}
          >
            <div className="hidden lg:block" />
            <SearchTabs
              tab={currentTab}
              trailingContent={
                <Filters
                  language={currentLanguage}
                  timeRange={currentTimeRange}
                  safeSearch={currentSafeSearch}
                />
              }
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function SearchResultsLoadingFallback({
  currentTab,
}: {
  currentTab: SearchTab;
}) {
  const resultsSectionClass = currentTab === "images" ? "" : "max-w-[655px]";

  return (
    <div className="w-full" aria-busy="true" data-search-results-loading="">
      <div
        className={cn(
          "grid gap-7 lg:gap-x-5 lg:gap-y-7",
          currentTab !== "images" && searchContentColumns,
        )}
      >
        {currentTab !== "images" ? <div className="hidden lg:block" /> : null}
        <div
          className={cn(
            "space-y-7 min-w-0",
            currentTab === "images" && "overflow-x-hidden",
          )}
        >
          <div className="grid items-start gap-7">
            <div className="space-y-7 min-w-0">
              <LoadingResults
                className={resultsSectionClass}
                tab={currentTab}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A read-only first batch. Only the final page owns the cursor and cache. */
function FirstResults({
  currentTab,
  previewPromise,
  requestKey,
  interfacePreferences,
}: {
  currentTab: SearchTab;
  previewPromise: Promise<SearchPreview | null>;
  requestKey: string;
  interfacePreferences: SearchInterfacePreferences;
}) {
  const t = useTranslations("Search");
  const preview = use(previewPromise);
  if (!preview || preview.requestKey !== requestKey) {
    return <SearchResultsLoadingFallback currentTab={currentTab} />;
  }

  return (
    <div
      className={cn(
        "grid w-full gap-7 lg:gap-x-5",
        currentTab !== "images" && searchContentColumns,
      )}
      aria-busy="true"
      data-search-preview=""
    >
      {currentTab !== "images" ? <div className="hidden lg:block" /> : null}
      <div
        className={cn(
          "min-w-0 space-y-5",
          currentTab !== "images" && "max-w-[655px]",
        )}
      >
        <p className="text-sm text-[var(--text-soft-alt)]" role="status">
          {t("loadingMoreSources")}
        </p>
        <ResultList
          {...interfacePreferences}
          tab={currentTab}
          results={preview.results}
        />
      </div>
    </div>
  );
}

function SearchResultsSection({
  currentQuery,
  currentTab,
  interfacePreferences,
  searchResults,
}: {
  currentQuery: string;
  currentTab: SearchTab;
  interfacePreferences: SearchInterfacePreferences;
  searchResults: ReturnType<typeof useSearchResults>;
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
    isLoadingMore,
    state,
  } = searchResults;
  const hasResults = Boolean(activeData?.results.length);
  const noEngines = activeData?.noEngines === true;
  const providerFailures = activeData?.providerFailures ?? [];
  const providerNames = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();

    for (const failure of activeData?.providerFailures ?? []) {
      const key = failure.engine.toLowerCase();

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      names.push(formatEngineName(failure.engine));
    }

    return names;
  }, [activeData?.providerFailures]);
  const providerNameList = providerNames.join(", ");
  const visibleAnswers = activeData?.answers ?? [];
  const hasProviderFailures = providerFailures.length > 0;
  const showLoadingFallback =
    currentQuery &&
    !activeData &&
    (state.status === "loading" || state.status === "success");
  const resultsSectionClass = currentTab === "images" ? "" : "max-w-[655px]";
  const resultsLabel = t(`resultTypes.${currentTab}`);

  function getResultsStatus() {
    if (!activeData) {
      return null;
    }

    const duration = activeData.requestDurationMs
      ? format.number(activeData.requestDurationMs / 1000, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
      : undefined;

    if (hasProviderFailures && !hasResults) {
      return duration
        ? t("providersUnavailableStatusWithDuration", { duration })
        : t("providersUnavailableStatus");
    }

    const values = { count: activeData.results.length, type: resultsLabel };

    return duration
      ? t("showingWithDuration", { ...values, duration })
      : t("showing", values);
  }
  const visibleImageSuggestions = activeData?.suggestions ?? [];

  return (
    <div className="w-full">
      <div
        className={cn(
          "grid gap-7 lg:gap-x-5 lg:gap-y-7",
          currentTab !== "images" && searchContentColumns,
        )}
      >
        {currentTab !== "images" ? <div className="hidden lg:block" /> : null}
        <div
          className={cn(
            "space-y-5 min-w-0",
            currentTab === "images" && "overflow-x-hidden",
          )}
        >
          {activeData && (hasResults || !visibleAnswers.length) ? (
            <p
              className={cn(
                "text-sm text-[var(--text-soft-alt)]",
                resultsSectionClass,
              )}
            >
              {getResultsStatus()}
            </p>
          ) : null}

          {currentTab === "images" && visibleImageSuggestions.length ? (
            <div className={cn("space-y-4", resultsSectionClass)}>
              <ImageSuggestionStrip
                suggestions={visibleImageSuggestions}
                thumbnails={
                  interfacePreferences.showThumbnails
                    ? (activeData?.results ?? [])
                        .slice(0, 16)
                        .map((result) => result.thumbnailUrl)
                    : []
                }
                pathname={pathname}
                searchParams={searchParams}
              />
            </div>
          ) : null}

          <div className="space-y-7 min-w-0">
            {visibleAnswers.length ? (
              <div className={resultsSectionClass}>
                <SearchAnswers answers={visibleAnswers} />
              </div>
            ) : null}

            {state.status === "error" ? (
              <Card
                className={cn(
                  "rounded-[28px] border-destructive/20 bg-destructive/5 shadow-[0_1px_2px_rgba(28,31,38,0.04)]",
                  resultsSectionClass,
                )}
              >
                <CardContent className="flex items-start gap-3 p-6">
                  <AlertTriangle className="mt-0.5 size-4 text-destructive" />
                  <div className="space-y-1">
                    <p className="font-medium text-destructive">
                      {t("errorTitle")}
                    </p>
                    <p className="text-sm leading-6 text-muted-foreground">
                      {state.message}
                    </p>
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {!currentQuery ? (
              <Card
                variant="panel"
                className={cn("max-w-[882px]", panelCardClassName)}
              >
                <CardContent className="flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-2">
                    <p className="text-xs text-[var(--text-soft)]">
                      {t("readyTitle")}
                    </p>
                    <p className="max-w-xl text-sm leading-7 text-[var(--text-body)]">
                      {t("readyDescription")}
                    </p>
                  </div>
                  <Button asChild variant="brand" className="rounded-full">
                    <Link
                      href="/search?q=site%3Agithub.com+AdminSearch&tab=all"
                      prefetch={false}
                    >
                      {t("tryExample")}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            ) : showLoadingFallback ? (
              <LoadingResults
                className={resultsSectionClass}
                tab={currentTab}
              />
            ) : null}

            {activeData && hasResults ? (
              <div className={resultsSectionClass}>
                <ResultList
                  compactDensity={interfacePreferences.compactDensity}
                  faviconResolver={interfacePreferences.faviconResolver}
                  openInNewTab={interfacePreferences.openInNewTab}
                  showFavicons={interfacePreferences.showFavicons}
                  showThumbnails={interfacePreferences.showThumbnails}
                  tab={currentTab}
                  results={activeData.results}
                  urlFormatting={interfacePreferences.urlFormatting}
                />
              </div>
            ) : null}

            {currentQuery &&
            activeData &&
            !hasResults &&
            !visibleAnswers.length ? (
              <Card
                className={cn(
                  hasProviderFailures
                    ? "rounded-[28px] border-amber-500/20 bg-amber-500/5 shadow-none"
                    : emptyResultsCardClassName,
                  resultsSectionClass,
                )}
              >
                <CardContent className="flex items-start gap-3 p-6">
                  {hasProviderFailures ? (
                    <AlertTriangle className="mt-1 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : null}
                  <div className="space-y-3">
                    <p className="font-medium">
                      {noEngines
                        ? t("noEngines")
                        : hasProviderFailures
                          ? t("providersUnavailable")
                          : t("noResults")}
                    </p>
                    <p className="text-sm leading-7 text-[var(--text-body)]">
                      {noEngines
                        ? t("noEnginesDescription")
                        : hasProviderFailures
                          ? t("providersUnavailableDescription")
                          : t("noResultsDescription")}
                    </p>
                    {hasProviderFailures ? (
                      <p className="text-xs leading-6 text-[var(--text-soft-alt)]">
                        {t("unavailableProviders", {
                          providers: providerNameList,
                        })}
                      </p>
                    ) : null}
                    {hasProviderFailures || noEngines ? (
                      <Link
                        href={`/settings?engines=${getEngineGroupForTab(currentTab)}`}
                        className="inline-flex text-sm text-primary hover:underline"
                      >
                        {t("chooseEngines")}
                      </Link>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ) : null}

            {state.status === "load-more-error" ? (
              <div
                role="alert"
                className={cn(
                  "flex items-center justify-between gap-4 text-sm text-destructive",
                  resultsSectionClass,
                )}
              >
                {state.message}
                <Button
                  type="button"
                  variant="outline"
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
                  disabled={isLoadingMore}
                >
                  {t(state.expired ? "refreshResults" : "retry")}
                </Button>
              </div>
            ) : canLoadMore ? (
              <div
                ref={infiniteScrollSentinelRef}
                className={cn(
                  "relative flex items-center",
                  resultsSectionClass,
                )}
              >
                <Separator className="flex-1 bg-[var(--surface-separator)]" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mx-4 size-10 shrink-0 cursor-pointer rounded-full border-transparent bg-[var(--control-bg)] shadow-none hover:bg-[var(--control-hover)] dark:hover:bg-[var(--control-hover)] focus-visible:border-transparent focus-visible:bg-[var(--control-active)] dark:focus-visible:bg-[var(--control-active)] focus-visible:ring-0"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  aria-label={t("loadMore")}
                >
                  {isLoadingMore ? (
                    <DashRing className="size-5 text-foreground" />
                  ) : (
                    <ChevronDown className="size-5" />
                  )}
                </Button>
                <Separator className="flex-1 bg-[var(--surface-separator)]" />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

type SearchPageResultsProps = {
  route: SearchPageState;
  initialSearchPromise?: Promise<InitialSearchResult>;
  interfacePreferences: SearchInterfacePreferences;
};

function SearchPageResults({
  route,
  initialSearchPromise,
  interfacePreferences,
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
      interfacePreferences={interfacePreferences}
      searchResults={searchResults}
    />
  );
}

export function SearchPageClient({
  initialPreferences,
  initialSearchPromise,
  previewPromise,
}: {
  initialPreferences: PersistedPreferences;
  initialSearchPromise?: Promise<InitialSearchResult>;
  previewPromise?: Promise<SearchPreview | null>;
}) {
  const metadataT = useTranslations("Metadata");
  const searchParams = useSearchParams();
  const preferences = useSyncedPreferences(initialPreferences);
  const route = useMemo(
    () => getSearchPageState(searchParams, preferences),
    [searchParams, preferences],
  );
  const { currentQuery, currentTab, requestKey } = route;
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

  const loading = <SearchResultsLoadingFallback currentTab={currentTab} />;
  const results = (
    <Suspense
      key={requestKey}
      fallback={
        previewPromise ? (
          <Suspense fallback={loading}>
            <FirstResults
              currentTab={currentTab}
              previewPromise={previewPromise}
              requestKey={requestKey}
              interfacePreferences={interfacePreferences}
            />
          </Suspense>
        ) : (
          loading
        )
      }
    >
      <SearchPageResults
        route={route}
        initialSearchPromise={initialSearchPromise}
        interfacePreferences={interfacePreferences}
      />
    </Suspense>
  );
  return (
    <main className="w-full flex-1 bg-background px-5 py-8 sm:px-8 lg:px-10">
      <div className="space-y-8">
        <SearchPageHeader
          {...route}
          autocompleteScope={getAutocompleteScope(preferences.settings)}
        />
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
      </div>
    </main>
  );
}
