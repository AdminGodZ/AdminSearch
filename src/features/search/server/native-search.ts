import "server-only";

import { SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import { mergeProviderFailures } from "@/features/search/lib/provider-failures";
import type {
  SearchRequest,
  SearchResponse,
  SearchResult,
} from "@/features/search/types";
import { type EngineId, isEngineId } from "@/lib/search-providers";
import { installEngineStateStore } from "@/server/engine-state-store";
import { getSearchEngines, type MetaSearchResult } from "@/server/engines";
import type { PageOffsets } from "@/server/engines/types";
import {
  createSearchContinuationFingerprint,
  loadSearchContinuation,
  saveSearchContinuation,
  shortenSearchContinuation,
} from "./search-continuation-store";
import {
  consumeResultPage,
  createPaginationState,
  type NativePage,
} from "./search-pagination";
import { transformResults } from "./transform";

export class ExpiredContinuationError extends Error {}
export class SearchBusyError extends Error {}

export class SearchUpstreamError extends Error {
  constructor() {
    super("No provider could load the next page");
    this.name = "SearchUpstreamError";
  }
}

type NativeSearchOptions = {
  enabledEngines: string[];
  resultsPerPage: number;
  cleanTracking?: boolean;
  onFirstResults?: (results: SearchResult[]) => void;
  onEnginePage?: (page: MetaSearchResult) => void;
  signal?: AbortSignal;
};

export function emptySearch(request: SearchRequest): SearchResponse {
  return {
    query: request.q,
    tab: request.tab,
    page: request.page,
    results: [],
    suggestions: [],
    answers: [],
    infoboxes: [],
    providerFailures: [],
    totalResults: 0,
    hasMore: false,
  };
}

/** Fetch only active providers and buffer overflow behind an opaque cursor. */
export async function fetchNativeResults(
  request: SearchRequest,
  {
    enabledEngines,
    resultsPerPage,
    cleanTracking = false,
    onFirstResults,
    onEnginePage,
    signal,
  }: NativeSearchOptions,
): Promise<SearchResponse> {
  signal?.throwIfAborted();
  installEngineStateStore();
  const registry = getSearchEngines(request.tab);
  const selected = [...new Set(enabledEngines.filter(isEngineId))].sort();
  if (!selected.length) return { ...emptySearch(request), noEngines: true };

  const language = request.language === "all" ? undefined : request.language;
  const query = {
    query: request.q,
    language,
    safeSearch: request.safeSearch ?? 0,
    timeRange: request.timeRange,
  };
  const fingerprint = createSearchContinuationFingerprint({
    tab: request.tab,
    query,
    selected,
    resultsPerPage,
    cleanTracking,
  });
  const stored =
    request.page > 1 && request.cursor
      ? await loadSearchContinuation(request.cursor)
      : undefined;
  const continuation =
    stored?.fingerprint === fingerprint &&
    stored.nextClientPage === request.page
      ? stored
      : undefined;
  // The UI always walks the cursor chain. Never replay every previous
  // upstream page on a missing, expired or mismatched cursor.
  if (request.page > 1 && !continuation) throw new ExpiredContinuationError();
  const initialState = continuation?.pagination ?? createPaginationState();

  const fetchPage = async (
    page: number,
    active?: EngineId[],
    offsets?: PageOffsets,
  ): Promise<NativePage> => {
    const engines = active
      ? selected.filter((id) => active.includes(id))
      : selected;
    const result = await registry.search(
      { ...query, page, offsets },
      {
        engines,
        signal,
        onFirstResults:
          page === 1 && request.page === 1 && onFirstResults
            ? (items) => {
                const preview = transformResults(
                  items.slice(0, Math.min(10, resultsPerPage)),
                  request.tab,
                  cleanTracking,
                );
                if (preview.length) onFirstResults(preview);
              }
            : undefined,
      },
    );
    onEnginePage?.(result);
    if (result.allFailed && !initialState.bufferedResults.length) {
      if (result.engines.some((run) => run.status === "busy"))
        throw new SearchBusyError();
      if (page > 1) throw new SearchUpstreamError();
    }
    return {
      results: result.results.map(
        ({ score: _score, bestRank: _rank, ...result }) => result,
      ),
      retryable: result.allFailed && page > 1,
      nextOffsets: result.nextOffsets,
      suggestions: result.suggestions,
      nextEngines: result.nextEngines,
      exhausted: !result.hasMore,
      providerFailures: result.engines
        .filter((run) => run.status !== "ok")
        .map((run) => ({
          engine: run.engine,
          // Do not expose internal network errors or query-bearing URLs.
          reason:
            run.status === "busy"
              ? "local capacity"
              : run.status === "error"
                ? "provider error"
                : (run.reason ?? run.status),
        })),
    };
  };

  const consumed = await consumeResultPage({
    fetchPage,
    maxUpstreamPages: SEARCH_MAX_PAGE,
    // Do not wait for a second network round to top up a sparse page.
    maxPageFetches: 1,
    resultsPerPage,
    state: initialState,
  });
  signal?.throwIfAborted();
  const [cursor] = await Promise.all([
    request.page < SEARCH_MAX_PAGE && consumed.hasMore
      ? saveSearchContinuation({
          version: 1,
          fingerprint,
          nextClientPage: request.page + 1,
          pagination: consumed.state,
        })
      : undefined,
    continuation && request.cursor
      ? shortenSearchContinuation(request.cursor)
      : undefined,
  ]);
  return {
    ...emptySearch(request),
    results: transformResults(consumed.results, request.tab, cleanTracking),
    totalResults: consumed.numberOfResults,
    suggestions:
      request.page === 1 ? (consumed.firstPayload?.suggestions ?? []) : [],
    providerFailures: mergeProviderFailures(consumed.providerFailures),
    hasMore: Boolean(cursor),
    nextPageCursor: cursor,
  };
}
