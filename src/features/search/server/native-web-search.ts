import "server-only";

import type { SearchRequest, SearxResponse } from "@/features/search/types";
import { getMetaSearch, isEngineId } from "@/server/engines";
import type { EngineId, EngineQuery } from "@/server/engines/types";
import { normalizeUrlKey } from "@/server/engines/url";

export type WebSearchBackend = "native" | "searxng";

/**
 * Web results come from AdminSearch's own engine scrapers by default.
 * WEB_SEARCH_BACKEND=searxng switches back to SearXNG entirely.
 */
export function getWebSearchBackend(): WebSearchBackend {
  return process.env.WEB_SEARCH_BACKEND?.trim().toLowerCase() === "searxng"
    ? "searxng"
    : "native";
}

/** Whether SearXNG answers a page when every native engine failed. */
export function isSearxngFallbackEnabled() {
  return process.env.WEB_SEARCH_FALLBACK?.trim().toLowerCase() !== "none";
}

/**
 * The native engines to use for a request, or an empty list when the
 * request should go to SearXNG (other tabs, native backend disabled, or the
 * user's engine selection contains none of the native engines).
 */
export function getNativeEnginesForRequest(
  request: SearchRequest,
  enabledEngines: string[] | undefined,
): EngineId[] {
  if (request.tab !== "all" || getWebSearchBackend() !== "native") {
    return [];
  }

  const ids = getMetaSearch().engineIds;

  if (!enabledEngines) {
    return [...ids].sort();
  }

  return enabledEngines
    .filter(
      (engine): engine is EngineId =>
        isEngineId(engine) && ids.includes(engine),
    )
    .sort();
}

function toEngineQuery(request: SearchRequest, page: number): EngineQuery {
  const language = request.language?.trim();

  return {
    query: request.q,
    page,
    language: language && language !== "all" ? language : undefined,
    safeSearch: request.safeSearch ?? 0,
    timeRange: request.timeRange,
  };
}

export type NativeWebPage = {
  payload: SearxResponse;
  allFailed: boolean;
};

/**
 * Runs one upstream page through the native engines and returns it in
 * SearXNG's JSON shape, so pagination, transform and the UI stay unchanged.
 */
export async function fetchNativeWebPage(
  request: SearchRequest,
  page: number,
  engines: EngineId[],
  {
    onUpstreamRequest,
    signal,
  }: { onUpstreamRequest?: () => void; signal?: AbortSignal } = {},
): Promise<NativeWebPage> {
  const result = await getMetaSearch().search(toEngineQuery(request, page), {
    engines,
    signal,
  });

  for (let index = 0; index < result.requestCount; index += 1) {
    onUpstreamRequest?.();
  }

  return {
    allFailed: result.allFailed,
    payload: {
      query: request.q,
      // No engine has another page: stop paginating after these results.
      exhausted: !result.allFailed && !result.hasMore,
      results: result.results.map((item) => ({
        url: item.url,
        // Pagination deduplicates across upstream pages with the same
        // normalized key the merge uses within a page.
        dedupe_key: normalizeUrlKey(item.url) ?? item.url,
        title: item.title,
        content: item.snippet ?? "",
        engine: item.engines[0],
        engines: item.engines,
        category: "general",
        ...(item.publishedAt ? { publishedDate: item.publishedAt } : {}),
      })),
      suggestions: result.suggestions,
      answers: [],
      infoboxes: [],
      unresponsive_engines: result.engines
        .filter((run) => run.status !== "ok")
        .map((run) => [run.engine, run.reason ?? run.status]),
    },
  };
}
