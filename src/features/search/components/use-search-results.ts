"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import {
  continuesResults,
  mergeSearchResponses,
} from "@/features/search/lib/response";
import {
  readSearchCache,
  writeSearchCache,
} from "@/features/search/lib/search-result-cache";
import {
  createSearchPageParams,
  type SearchPageState,
} from "@/features/search/lib/url-state";
import type {
  AiAnswer,
  SearchExtras,
  SearchResponse,
  SearchTab,
} from "@/features/search/types";
import type { SearchInterfacePreferences } from "@/features/settings/lib/preferences";

type SearchState =
  | { status: "idle" }
  | { status: "loading"; previous?: SearchResponse }
  | { status: "success"; data: SearchResponse }
  | { status: "error"; message: string; previous?: SearchResponse }
  | {
      status: "load-more-error";
      message: string;
      previous: SearchResponse;
      expired: boolean;
    };

/** An error whose message comes translated from the server. */
class SearchRequestError extends Error {}
class ExpiredResultsError extends SearchRequestError {}

/** Browser errors such as "Failed to fetch" are neither translated nor helpful. */
export function getSearchErrorMessage(error: unknown, fallback: string) {
  return error instanceof SearchRequestError ? error.message : fallback;
}

export async function fetchSearchPageData(
  paramsString: string,
  page: number,
  signal: AbortSignal,
  fallbackMessage: string,
  cursor?: string,
) {
  const params = createSearchPageParams(paramsString, page, cursor);

  // Success and error bodies are consumed only inside explicit response.ok branches.
  // react-doctor-disable-next-line no-fetch-response-used-without-status-check
  const response = await fetch(`/api/search?${params.toString()}`, {
    signal,
    cache: "no-store",
  });

  if (response.ok) {
    return (await response.json()) as SearchResponse;
  }

  const errorPayload: unknown = await response.json().catch(() => undefined);
  const message =
    errorPayload &&
    typeof errorPayload === "object" &&
    "message" in errorPayload &&
    typeof errorPayload.message === "string"
      ? errorPayload.message
      : fallbackMessage;

  if (response.status === 410) throw new ExpiredResultsError(message);
  throw new SearchRequestError(message);
}

/**
 * Loads the requested pages in order. A later page that fails is reported
 * next to the ones before it, so they can stay on screen for a retry.
 */
export async function fetchSearchPages(
  paramsString: string,
  requestedPage: number,
  signal: AbortSignal,
  fallbackMessage: string,
): Promise<{ data: SearchResponse; error?: unknown }> {
  let data = await fetchSearchPageData(
    paramsString,
    1,
    signal,
    fallbackMessage,
  );

  for (let page = 2; page <= requestedPage && data.hasMore; page += 1) {
    try {
      data = mergeSearchResponses(
        data,
        await fetchSearchPageData(
          paramsString,
          page,
          signal,
          fallbackMessage,
          data.nextPageCursor,
        ),
      );
    } catch (error) {
      return { data, error };
    }
  }

  return { data };
}

type EndedAnswer = { aiAnswer: AiAnswer } & Partial<SearchExtras>;

/** Results with the end of their answer, if that is known by now. */
function withEndedAnswer(
  data: SearchResponse,
  ended: EndedAnswer | undefined,
): SearchResponse {
  return ended && ended.aiAnswer.id === data.aiAnswer?.id
    ? { ...data, ...ended }
    : data;
}

function createLoadMoreError(
  previous: SearchResponse,
  error: unknown,
  fallbackMessage: string,
): SearchState {
  return {
    status: "load-more-error",
    expired: error instanceof ExpiredResultsError,
    message: getSearchErrorMessage(error, fallbackMessage),
    previous,
  };
}

function searchDataMatchesCurrentView(
  data: SearchResponse,
  tab: SearchTab,
  query: string,
) {
  return data.tab === tab && data.query.trim() === query;
}

/** Results that can stay on screen while a new request loads or fails. */
function getRetainedData(state: SearchState, tab: SearchTab, query: string) {
  const data =
    state.status === "success"
      ? state.data
      : state.status === "idle"
        ? undefined
        : state.previous;

  return data && searchDataMatchesCurrentView(data, tab, query)
    ? data
    : undefined;
}

type UseSearchResultsOptions = {
  route: SearchPageState;
  resultReuseMode: SearchInterfacePreferences["resultReuseMode"];
  infiniteScroll: boolean;
  requestFailedMessage: string;
  initialData?: SearchResponse;
  initialError?: string;
  initialRequestKey?: string;
};

export function useSearchResults({
  route,
  resultReuseMode,
  infiniteScroll,
  requestFailedMessage,
  initialData,
  initialError,
  initialRequestKey,
}: UseSearchResultsOptions) {
  const {
    currentQuery,
    currentTab,
    queryStringWithoutPage,
    requestedPage,
    requestKey,
    searchCacheKey,
  } = route;
  const hasMatchingInitialResult = initialRequestKey === requestKey;
  const [state, setState] = useState<SearchState>(() => {
    if (!currentQuery) {
      return { status: "idle" };
    }

    if (hasMatchingInitialResult && initialData) {
      return { status: "success", data: initialData };
    }

    if (hasMatchingInitialResult && initialError) {
      return { status: "error", message: initialError };
    }

    return { status: "loading" };
  });
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const infiniteScrollSentinelRef = useRef<HTMLDivElement>(null);
  const loadMoreControllerRef = useRef<AbortController | null>(null);
  // Changing this setting in another tab applies to the next search. It must
  // not cut the list on screen back to its first page.
  const getResultReuseMode = useEffectEvent(() => resultReuseMode);

  // URL-driven searches use an abortable request and the user-selected cache policy.
  // react-doctor-disable-next-line no-fetch-in-effect, react-doctor/no-set-state-after-await-in-effect
  useEffect(() => {
    // A refresh can replace the first page without changing the query.
    if (loadMoreControllerRef.current) {
      loadMoreControllerRef.current.abort();
      loadMoreControllerRef.current = null;
      setIsLoadingMore(false);
    }

    if (!currentQuery) {
      setState({ status: "idle" });
      return;
    }

    if (initialRequestKey === requestKey && initialError) {
      setState({ status: "error", message: initialError });
      return;
    }
    const initial =
      initialRequestKey === requestKey &&
      initialData &&
      searchDataMatchesCurrentView(initialData, currentTab, currentQuery)
        ? initialData
        : undefined;
    const cachedData = initial?.transient
      ? undefined
      : readSearchCache(getResultReuseMode(), searchCacheKey, requestedPage);
    // A server render contains only the requested pages. Keep a previous
    // visit's longer result list and the matching next-page cursor together,
    // unless that would reorder the results the server already painted.
    if (
      cachedData &&
      (!initial ||
        (cachedData.page > initial.page &&
          continuesResults(cachedData, initial))) &&
      searchDataMatchesCurrentView(cachedData, currentTab, currentQuery)
    ) {
      setState({ status: "success", data: cachedData });
      return;
    }
    if (initial) {
      writeSearchCache(getResultReuseMode(), searchCacheKey, initial);
      setState((previous) =>
        previous.status === "success" && previous.data === initial
          ? previous
          : { status: "success", data: initial },
      );
      return;
    }

    const controller = new AbortController();
    setState((previous) => ({
      status: "loading",
      previous: getRetainedData(previous, currentTab, currentQuery),
    }));

    void (async () => {
      try {
        const { data, error } = await fetchSearchPages(
          queryStringWithoutPage,
          requestedPage,
          controller.signal,
          requestFailedMessage,
        );

        if (controller.signal.aborted) {
          return;
        }

        if (error) {
          setState(createLoadMoreError(data, error, requestFailedMessage));
          return;
        }

        writeSearchCache(getResultReuseMode(), searchCacheKey, data);
        setState({ status: "success", data });
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }

        setState((previous) => ({
          status: "error",
          message: getSearchErrorMessage(error, requestFailedMessage),
          previous: getRetainedData(previous, currentTab, currentQuery),
        }));
      }
    })();

    return () => controller.abort();
  }, [
    currentQuery,
    currentTab,
    initialData,
    initialError,
    initialRequestKey,
    queryStringWithoutPage,
    requestKey,
    requestedPage,
    requestFailedMessage,
    searchCacheKey,
  ]);

  const activeData = getRetainedData(state, currentTab, currentQuery);
  const canLoadMore = Boolean(
    (state.status === "success" || state.status === "load-more-error") &&
      activeData?.hasMore &&
      activeData.page < SEARCH_MAX_PAGE,
  );

  // The next page can be on its way when the answer ends.
  const endedAnswerRef = useRef<EndedAnswer>(undefined);

  const handleLoadMore = useCallback(async () => {
    if (!activeData || !canLoadMore || loadMoreControllerRef.current) {
      return;
    }

    const controller = new AbortController();
    const nextPage = activeData.page + 1;
    loadMoreControllerRef.current = controller;
    setIsLoadingMore(true);

    try {
      const nextPayload = await fetchSearchPageData(
        queryStringWithoutPage,
        nextPage,
        controller.signal,
        requestFailedMessage,
        activeData.nextPageCursor,
      );

      if (controller.signal.aborted) {
        return;
      }

      const merged = mergeSearchResponses(
        withEndedAnswer(activeData, endedAnswerRef.current),
        nextPayload,
      );
      writeSearchCache(resultReuseMode, searchCacheKey, merged);
      setState({ status: "success", data: merged });
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }

      const shown = withEndedAnswer(activeData, endedAnswerRef.current);
      if (error instanceof ExpiredResultsError)
        writeSearchCache(resultReuseMode, searchCacheKey, {
          ...shown,
          transient: true,
        });
      setState(createLoadMoreError(shown, error, requestFailedMessage));
    } finally {
      if (loadMoreControllerRef.current === controller) {
        loadMoreControllerRef.current = null;
        setIsLoadingMore(false);
      }
    }
  }, [
    activeData,
    canLoadMore,
    queryStringWithoutPage,
    requestFailedMessage,
    resultReuseMode,
    searchCacheKey,
  ]);

  /**
   * Stores the end of an answer with the results it belongs to, and what else
   * came with it.
   */
  const keepAiAnswer = useCallback(
    (aiAnswer: AiAnswer, extras?: SearchExtras) => {
      if (activeData?.aiAnswer?.id !== aiAnswer.id) return;
      const added = { aiAnswer, ...extras };
      endedAnswerRef.current = added;
      writeSearchCache(resultReuseMode, searchCacheKey, {
        ...activeData,
        ...added,
      });
      setState((previous) =>
        previous.status === "success" &&
        previous.data.aiAnswer?.id === aiAnswer.id
          ? { status: "success", data: { ...previous.data, ...added } }
          : previous,
      );
    },
    [activeData, resultReuseMode, searchCacheKey],
  );

  useEffect(() => () => loadMoreControllerRef.current?.abort(), []);

  useEffect(() => {
    const sentinel = infiniteScrollSentinelRef.current;
    // A failed page stays available for manual retry. Re-observing a visible
    // sentinel here would immediately retry the same failing request.
    if (
      !sentinel ||
      !infiniteScroll ||
      !canLoadMore ||
      isLoadingMore ||
      state.status !== "success"
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          void handleLoadMore();
        }
      },
      { rootMargin: "900px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    canLoadMore,
    handleLoadMore,
    infiniteScroll,
    isLoadingMore,
    state.status,
  ]);

  return {
    activeData,
    canLoadMore,
    handleLoadMore,
    infiniteScrollSentinelRef,
    isLoadingMore,
    keepAiAnswer,
    state,
  };
}
