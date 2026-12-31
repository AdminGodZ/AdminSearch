import "server-only";

import { SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import { mergeProviderFailures } from "@/features/search/lib/provider-failures";
import type { SearchRequest, SearchResponse } from "@/features/search/types";
import { type EngineId, isEngineId } from "@/lib/search-providers";
import { getSearchEngines, type MetaSearchResult } from "@/server/engines";
import type { PageNumbers, PageOffsets } from "@/server/engines/types";
import { shareAiAnswer } from "./ai-answer";
import { shareExtras } from "./extras";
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
  /** Language of the interface, for what the engines write themselves. */
  uiLanguage?: string;
  /** Where the visitor is, if they have said so. */
  place?: string;
  /** Whether the answer of an engine's own AI is wanted as well. */
  aiAnswer?: boolean;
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
    cards: [],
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
    uiLanguage,
    place,
    aiAnswer = false,
    onEnginePage,
    signal,
  }: NativeSearchOptions,
): Promise<SearchResponse> {
  signal?.throwIfAborted();
  const registry = getSearchEngines(request.tab);
  const selected = [...new Set(enabledEngines.filter(isEngineId))].sort();
  if (!selected.length) return { ...emptySearch(request), noEngines: true };

  const language = request.language === "all" ? undefined : request.language;
  const query = {
    query: request.q,
    language,
    interfaceLanguage: uiLanguage,
    place: (request.tab === "all" && place) || undefined,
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
  let liveAnswer: MetaSearchResult["answer"];

  const fetchPage = async (
    page: number,
    active?: EngineId[],
    offsets?: PageOffsets,
    pages?: PageNumbers,
  ): Promise<NativePage> => {
    const engines = active
      ? selected.filter((id) => active.includes(id))
      : selected;
    const result = await registry.search(
      { ...query, page, offsets, pages, answer: aiAnswer },
      { engines, signal, settle: true },
    );
    onEnginePage?.(result);
    if (request.page === 1) liveAnswer ??= result.answer;
    // Only engines that were late on an earlier page were asked. If they
    // fail after all, the results already shown are complete.
    const onlyLate = engines.every((id) => (pages?.[id] ?? page) < page);
    if (result.allFailed && !initialState.bufferedResults.length) {
      if (result.engines.some((run) => run.status === "busy"))
        throw new SearchBusyError();
      if (page > 1 && !onlyLate) throw new SearchUpstreamError();
    }
    return {
      results: result.results.map(
        ({ score: _score, bestRank: _rank, ...result }) => result,
      ),
      retryable: result.allFailed && page > 1 && !onlyLate,
      nextPages: result.nextPages,
      nextOffsets: result.nextOffsets,
      suggestions: result.suggestions,
      correction: result.correction,
      extras: result.extras,
      nextEngines: result.nextEngines,
      exhausted: !result.hasMore,
      providerFailures: result.engines
        .filter((run) => run.status !== "ok" && run.status !== "late")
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
    correction:
      request.page === 1 ? consumed.firstPayload?.correction : undefined,
    ...shareExtras(
      request.page === 1
        ? // An engine that was late may have them by now.
          (consumed.firstPayload?.extras ?? liveAnswer?.readExtras())
        : undefined,
      cleanTracking,
    ),
    aiAnswer: shareAiAnswer(liveAnswer, cleanTracking),
    providerFailures: mergeProviderFailures(consumed.providerFailures),
    hasMore: Boolean(cursor),
    nextPageCursor: cursor,
  };
}
