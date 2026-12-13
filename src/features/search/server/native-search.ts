import "server-only";

import type { SearchRequest, SearxResponse } from "@/features/search/types";
import { imageEngineNames } from "@/features/settings/lib/preferences";
import {
  getImageSearch,
  getMetaSearch,
  isEngineId,
  type MergedResult,
} from "@/server/engines";
import type { EngineId, EngineQuery } from "@/server/engines/types";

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
 * Map the settings IDs onto the registry for this tab. An empty image
 * selection stays empty, regardless of the configured web backend.
 */
export function getNativeEnginesForRequest(
  request: SearchRequest,
  enabledEngines: string[] | undefined,
): EngineId[] {
  if (request.tab === "images") {
    return getImageSearch()
      .engineIds.filter(
        (id) =>
          !enabledEngines || enabledEngines.includes(imageEngineNames[id]),
      )
      .sort();
  }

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

export type NativePage = {
  payload: SearxResponse;
  allFailed: boolean;
};

function toRawResult(item: MergedResult) {
  const engines = item.imageUrl
    ? item.engines.map((id) => imageEngineNames[id])
    : item.engines;
  return {
    url: item.url,
    title: item.title,
    content: item.snippet ?? "",
    engine: engines[0],
    engines,
    category: item.imageUrl ? "images" : "general",
    ...(item.imageUrl
      ? {
          img_src: item.imageUrl,
          thumbnail_src: item.thumbnailUrl,
          resolution: item.resolution,
          source: new URL(item.url).hostname,
        }
      : {}),
    ...(item.publishedAt ? { publishedDate: item.publishedAt } : {}),
  };
}

/**
 * Runs one upstream page through the native engines and returns it in
 * SearXNG's JSON shape, so pagination, transform and the UI stay unchanged.
 */
export async function fetchNativePage(
  request: SearchRequest,
  page: number,
  engines: EngineId[],
  {
    onFirstResults,
    onUpstreamRequest,
    signal,
  }: {
    onFirstResults?: (payload: SearxResponse) => void;
    onUpstreamRequest?: () => void;
    signal?: AbortSignal;
  } = {},
): Promise<NativePage> {
  const images = request.tab === "images";
  const registry = images ? getImageSearch() : getMetaSearch();
  const result = await registry.search(toEngineQuery(request, page), {
    engines,
    onFirstResults:
      onFirstResults && page === 1
        ? (results) => onFirstResults({ results: results.map(toRawResult) })
        : undefined,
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
      results: result.results.map(toRawResult),
      suggestions: result.suggestions,
      answers: [],
      infoboxes: [],
      unresponsive_engines: result.engines
        .filter((run) => run.status !== "ok")
        .map((run) => [
          images ? imageEngineNames[run.engine] : run.engine,
          run.reason ?? run.status,
        ]),
    },
  };
}
