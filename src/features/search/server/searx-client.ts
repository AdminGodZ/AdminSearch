import { SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import type { SearchRequest, SearxResponse } from "@/features/search/types";
import {
  type EngineGroupKey,
  engineCatalog,
  getEngineGroupForTab,
} from "@/features/settings/lib/preferences";
import { normalizeUrlKey } from "@/server/engines/url";
import { getSearxngBaseUrl } from "@/server/env";
import { fetchUpstream } from "@/server/upstream-fetch";
import {
  fetchNativePage,
  getNativeEnginesForRequest,
  isSearxngFallbackEnabled,
} from "./native-search";
import {
  createSearchContinuationFingerprint,
  loadSearchContinuation,
  saveSearchContinuation,
  shortenSearchContinuation,
} from "./search-continuation-store";
import {
  type ConsumedSearxResultPage,
  consumeSearxResultPage,
  createSearxPaginationState,
} from "./search-pagination";

const REQUEST_TIMEOUT_MS = 8_000;
export const DEFAULT_RESULTS_PER_PAGE = 20;
const MAX_UPSTREAM_PAGES = SEARCH_MAX_PAGE;

export type SearchUpstreamErrorCode =
  | "backendTimedOut"
  | "backendUnavailable"
  | "backendError"
  | "backendInvalidJson"
  | "backendEmptyBody";

export class SearchUpstreamError extends Error {
  code: SearchUpstreamErrorCode;
  statusCode: number;

  constructor(code: SearchUpstreamErrorCode, statusCode = 503) {
    super(code);
    this.name = "SearchUpstreamError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export type PaginatedSearxResponse = {
  payload: SearxResponse;
  hasMore: boolean;
  nextPageCursor?: string;
};

export type SearxRuntimeOptions = {
  clientIp?: string;
  disabledPlugins?: string[];
  enabledEngines?: string[];
  enabledPlugins?: string[];
  engineTokens?: string[];
  httpMethod?: "get" | "post";
  imageProxy?: boolean;
  onFirstResults?: (payload: SearxResponse) => void;
  onUpstreamRequest?: () => void;
  resultsPerPage?: number;
  signal?: AbortSignal;
  userAgent?: string;
};

type SearxEngineData = Record<string, Record<string, string>>;

function getDisabledEnginesForSelection(
  group: EngineGroupKey,
  selectedEngines: string[],
) {
  const selected = new Set(selectedEngines);
  const disabledEngines: string[] = [];

  for (const engine of engineCatalog[group]) {
    if (!selected.has(engine)) {
      disabledEngines.push(`${engine}__${group}`);
    }
  }

  return disabledEngines;
}

function createSearxSearchParams(
  request: SearchRequest,
  upstreamPage: number,
  options?: SearxRuntimeOptions,
  engineData?: SearxEngineData,
) {
  const params = new URLSearchParams({
    q: request.q,
    pageno: String(upstreamPage),
    safesearch: String(request.safeSearch ?? 0),
  });

  const engineGroup = getEngineGroupForTab(request.tab);
  params.set("categories", engineGroup);

  if (options?.enabledEngines?.length) {
    const disabledEngines = getDisabledEnginesForSelection(
      engineGroup,
      options.enabledEngines,
    );

    if (disabledEngines.length) {
      params.set("disabled_engines", disabledEngines.join(","));
    }
  }

  if (request.language) {
    params.set("language", request.language);
  }

  if (request.timeRange) {
    params.set("time_range", request.timeRange);
  }

  if (options?.enabledPlugins?.length) {
    params.set("enabled_plugins", options.enabledPlugins.join(","));
  }

  if (options?.disabledPlugins?.length) {
    params.set("disabled_plugins", options.disabledPlugins.join(","));
  }

  if (typeof options?.imageProxy === "boolean") {
    params.set("image_proxy", options.imageProxy ? "True" : "False");
  }

  if (engineData) {
    for (const [engine, values] of Object.entries(engineData)) {
      for (const [key, value] of Object.entries(values)) {
        params.set(`engine_data-${engine}-${key}`, value);
      }
    }
  }

  return params;
}

function decodeHtmlAttribute(value: string) {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#34;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function parseEngineDataFromHtml(html: string): SearxEngineData {
  const engineData: SearxEngineData = {};
  const inputPattern =
    /name="engine_data-([^"-]+)-([^"]+)"\s+value="([^"]*)"/gu;

  for (const match of html.matchAll(inputPattern)) {
    const [, engine, key, rawValue] = match;

    if (!engine || !key) {
      continue;
    }

    engineData[engine] = {
      ...engineData[engine],
      [key]: decodeHtmlAttribute(rawValue),
    };
  }

  return engineData;
}

function shouldFetchEngineData(
  request: SearchRequest,
  options?: SearxRuntimeOptions,
) {
  return (
    request.tab === "videos" &&
    (!options?.enabledEngines || options.enabledEngines.includes("youtube"))
  );
}

function getSearxRequestMethod(options?: SearxRuntimeOptions) {
  return options?.httpMethod === "post" ? "POST" : "GET";
}

function createSearxFetchRequest({
  accept,
  options,
  params,
}: {
  accept: string;
  options?: SearxRuntimeOptions;
  params: URLSearchParams;
}) {
  const method = getSearxRequestMethod(options);
  const headers: Record<string, string> = {
    accept,
  };
  const url = new URL("/search", getSearxngBaseUrl());

  if (options?.clientIp) {
    headers["x-real-ip"] = options.clientIp;
  }

  if (options?.userAgent) {
    headers["user-agent"] = options.userAgent;
  }

  if (options?.engineTokens?.length) {
    headers.cookie = `tokens=${options.engineTokens.join(",")}`;
  }

  if (method === "POST") {
    headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";

    return {
      init: {
        method,
        headers,
        body: params.toString(),
        cache: "no-store",
      },
      url,
    } satisfies { init: RequestInit; url: URL };
  }

  url.search = params.toString();

  return {
    init: {
      method,
      headers,
      cache: "no-store",
    },
    url,
  } satisfies { init: RequestInit; url: URL };
}

async function fetchSearxPage(
  request: SearchRequest,
  upstreamPage: number,
  options?: SearxRuntimeOptions,
  engineData?: SearxEngineData,
): Promise<SearxResponse> {
  const params = createSearxSearchParams(
    request,
    upstreamPage,
    options,
    engineData,
  );
  params.set("format", "json");
  const { init, url } = createSearxFetchRequest({
    accept: "application/json",
    options,
    params,
  });

  let response: Response;

  try {
    response = await fetchUpstream(url, init, {
      onRequest: options?.onUpstreamRequest,
      requestSignal: options?.signal,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }

    if (error instanceof Error && error.name === "TimeoutError") {
      throw new SearchUpstreamError("backendTimedOut");
    }

    throw new SearchUpstreamError("backendUnavailable");
  }

  if (!response.ok) {
    throw new SearchUpstreamError("backendError");
  }

  let payload: unknown;

  try {
    payload = await response.json();
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }

    if (error instanceof Error && error.name === "TimeoutError") {
      throw new SearchUpstreamError("backendTimedOut");
    }

    throw new SearchUpstreamError("backendInvalidJson");
  }

  if (!payload || typeof payload !== "object") {
    throw new SearchUpstreamError("backendEmptyBody");
  }

  return payload as SearxResponse;
}

async function fetchSearxEngineData(
  request: SearchRequest,
  upstreamPage: number,
  options?: SearxRuntimeOptions,
  engineData?: SearxEngineData,
) {
  const params = createSearxSearchParams(
    request,
    upstreamPage,
    options,
    engineData,
  );
  const { init, url } = createSearxFetchRequest({
    accept: "text/html",
    options,
    params,
  });

  try {
    const response = await fetchUpstream(url, init, {
      onRequest: options?.onUpstreamRequest,
      requestSignal: options?.signal,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });

    if (!response.ok) {
      return {};
    }

    return parseEngineDataFromHtml(await response.text());
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }

    return {};
  }
}

function sortValues(values: string[] | undefined) {
  return values ? [...values].sort() : null;
}

function getSearchContinuationFingerprint(
  request: SearchRequest,
  nativeEngines: string[],
  options?: SearxRuntimeOptions,
) {
  return createSearchContinuationFingerprint({
    backend: nativeEngines.length ? ["native", ...nativeEngines] : "searxng",
    query: request.q,
    tab: request.tab,
    language: request.language ?? null,
    timeRange: request.timeRange ?? null,
    safeSearch: request.safeSearch ?? 0,
    runtime: {
      clientIp: options?.clientIp ?? null,
      disabledPlugins: sortValues(options?.disabledPlugins),
      enabledEngines: sortValues(options?.enabledEngines),
      enabledPlugins: sortValues(options?.enabledPlugins),
      engineTokens: options?.engineTokens?.length
        ? createSearchContinuationFingerprint(sortValues(options.engineTokens))
        : null,
      httpMethod: options?.httpMethod ?? "get",
      imageProxy: options?.imageProxy ?? null,
      resultsPerPage: options?.resultsPerPage ?? DEFAULT_RESULTS_PER_PAGE,
      userAgent: options?.userAgent ?? null,
    },
  });
}

function createEmptyResponse(): PaginatedSearxResponse {
  return {
    payload: {
      number_of_results: 0,
      results: [],
      suggestions: [],
      answers: [],
      infoboxes: [],
    },
    hasMore: false,
  };
}

async function loadMatchingContinuation(
  request: SearchRequest,
  fingerprint: string,
  needsEngineData: boolean,
) {
  if (request.page <= 1 || !request.cursor) {
    return undefined;
  }

  const continuation = await loadSearchContinuation(request.cursor);

  if (
    continuation?.fingerprint !== fingerprint ||
    continuation.nextClientPage !== request.page ||
    (needsEngineData && continuation.videoEngineData === undefined)
  ) {
    return undefined;
  }

  return continuation;
}

async function fetchNativeOrFallbackPage(
  request: SearchRequest,
  upstreamPage: number,
  nativeEngines: Parameters<typeof fetchNativePage>[2],
  options?: SearxRuntimeOptions,
): Promise<SearxResponse> {
  const native = await fetchNativePage(request, upstreamPage, nativeEngines, {
    onFirstResults: options?.onFirstResults,
    onUpstreamRequest: options?.onUpstreamRequest,
    signal: options?.signal,
  });

  if (request.tab === "images") {
    // Images never fall back to SearXNG. Surface provider failures on an
    // initial search, and keep later failures retryable with the same cursor.
    if (native.allFailed && upstreamPage > 1) {
      throw new SearchUpstreamError("backendUnavailable");
    }
    return native.payload;
  }

  if (!native.allFailed) {
    return native.payload;
  }

  // A total failure is never an honest empty page: report it so the client
  // can retry with the same continuation instead of paginating to the end.
  if (!isSearxngFallbackEnabled()) {
    throw new SearchUpstreamError("backendUnavailable");
  }

  // Every native engine failed or is suspended: let SearXNG answer this page
  // and still report why the native engines were skipped.
  try {
    const fallback = await fetchSearxPage(request, upstreamPage, options);

    return {
      ...fallback,
      unresponsive_engines: [
        ...(native.payload.unresponsive_engines ?? []),
        ...(fallback.unresponsive_engines ?? []),
      ],
    };
  } catch (error) {
    if (options?.signal?.aborted || error instanceof SearchUpstreamError) {
      throw error;
    }

    throw new SearchUpstreamError("backendUnavailable");
  }
}

export async function fetchSearxResponse(
  request: SearchRequest,
  options?: SearxRuntimeOptions,
): Promise<PaginatedSearxResponse> {
  options?.signal?.throwIfAborted();

  // YouTube paginates with engine data embedded in SearXNG's HTML form, so
  // video searches fetch that alongside every JSON page.
  const needsEngineData = shouldFetchEngineData(request, options);

  if (!needsEngineData && options?.enabledEngines?.length === 0) {
    return createEmptyResponse();
  }

  const nativeEngines = getNativeEnginesForRequest(
    request,
    options?.enabledEngines,
  );
  if (request.tab === "images" && !nativeEngines.length) {
    return createEmptyResponse();
  }
  const resultsPerPage = options?.resultsPerPage ?? DEFAULT_RESULTS_PER_PAGE;
  const fingerprint = getSearchContinuationFingerprint(
    request,
    nativeEngines,
    options,
  );
  const continuation = await loadMatchingContinuation(
    request,
    fingerprint,
    needsEngineData,
  );
  let paginationState =
    continuation?.pagination ?? createSearxPaginationState();
  let engineData: SearxEngineData = continuation?.videoEngineData ?? {};
  let consumedPage: ConsumedSearxResultPage | undefined;

  const fetchPage = nativeEngines.length
    ? (upstreamPage: number) =>
        fetchNativeOrFallbackPage(request, upstreamPage, nativeEngines, options)
    : needsEngineData
      ? async (upstreamPage: number) => {
          const [payload, nextEngineData] = await Promise.all([
            fetchSearxPage(request, upstreamPage, options, engineData),
            fetchSearxEngineData(request, upstreamPage, options, engineData),
          ]);
          engineData = nextEngineData;
          return payload;
        }
      : (upstreamPage: number) =>
          fetchSearxPage(request, upstreamPage, options);

  for (
    let clientPage = continuation?.nextClientPage ?? 1;
    clientPage <= request.page;
    clientPage += 1
  ) {
    consumedPage = await consumeSearxResultPage({
      fetchPage,
      // Use the same keys across native pages and SearXNG fallback pages.
      resultKey:
        request.tab === "images"
          ? (_url, result) =>
              typeof result.img_src === "string"
                ? normalizeUrlKey(result.img_src)
                : undefined
          : nativeEngines.length
            ? normalizeUrlKey
            : undefined,
      maxPageFetches: needsEngineData ? 1 : undefined,
      maxUpstreamPages: MAX_UPSTREAM_PAGES,
      resultsPerPage,
      state: paginationState,
    });
    paginationState = consumedPage.state;
  }

  if (!consumedPage) {
    return createEmptyResponse();
  }

  const canContinue = request.page < SEARCH_MAX_PAGE && consumedPage.hasMore;
  const [nextPageCursor] = await Promise.all([
    canContinue
      ? saveSearchContinuation({
          version: 1,
          fingerprint,
          nextClientPage: request.page + 1,
          pagination: consumedPage.state,
          ...(needsEngineData ? { videoEngineData: engineData } : {}),
        })
      : undefined,
    continuation && request.cursor
      ? shortenSearchContinuation(request.cursor)
      : undefined,
  ]);
  const firstPayload =
    request.page === 1 ? (consumedPage.firstPayload ?? {}) : {};

  return {
    payload: {
      ...firstPayload,
      results: consumedPage.results,
      number_of_results: consumedPage.numberOfResults,
      suggestions: request.page === 1 ? firstPayload.suggestions : [],
      answers: request.page === 1 ? firstPayload.answers : [],
      infoboxes: request.page === 1 ? firstPayload.infoboxes : [],
      unresponsive_engines: consumedPage.unresponsiveEngines,
    },
    hasMore: Boolean(nextPageCursor),
    nextPageCursor,
  };
}
