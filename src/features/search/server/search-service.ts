import "server-only";

import { getTranslations } from "next-intl/server";
import { ZodError } from "zod";

import { parseSearchRequest } from "@/features/search/server/schema";
import {
  createSearchTiming,
  type SearchTiming,
} from "@/features/search/server/search-timing";
import {
  fetchSearxResponse,
  SearchUpstreamError,
} from "@/features/search/server/searx-client";
import { transformSearxResponse } from "@/features/search/server/transform";
import type { SearchResponse, SearchResult } from "@/features/search/types";
import {
  getSearchRuntimePreferences,
  type PersistedPreferences,
} from "@/features/settings/lib/preferences";
import { getConfiguredEngineTokens } from "@/features/settings/server/engine-tokens";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  getClientIpFromHeaders,
  getForwardableClientIp,
  getForwardableUserAgentFromHeaders,
  type RequestHeaders,
} from "@/server/client-ip";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";

type SearchErrorPayload = {
  message: string;
};

type SearchServiceResult =
  | {
      ok: true;
      payload: SearchResponse;
      status: 200;
      headers: Record<string, string>;
    }
  | {
      ok: false;
      payload: SearchErrorPayload;
      status: number;
      headers: Record<string, string>;
    };

type ExecuteSearchOptions = {
  searchParams: URLSearchParams;
  requestHeaders: RequestHeaders;
  preferences?: PersistedPreferences;
  onFirstResults?: (results: SearchResult[]) => void;
  signal?: AbortSignal;
  timing?: SearchTiming;
};

export async function executeSearch(
  options: ExecuteSearchOptions,
): Promise<SearchServiceResult> {
  const timing = options.timing ?? createSearchTiming();

  try {
    return await executeTimedSearch({
      ...options,
      timing,
    });
  } finally {
    timing.finishService();
  }
}

async function executeTimedSearch({
  searchParams,
  requestHeaders,
  preferences,
  onFirstResults,
  signal,
  timing,
}: ExecuteSearchOptions & {
  timing: SearchTiming;
}): Promise<SearchServiceResult> {
  const clientIp = getClientIpFromHeaders(requestHeaders);
  const [t, rateLimit] = await Promise.all([
    timing.measureAsync("prepare", () => getTranslations("ApiErrors")),
    timing.measureAsync("rate-limit", () => checkRateLimit(clientIp)),
  ]);
  const rateLimitHeaders = createRateLimitHeaders(rateLimit);

  if (!rateLimit.allowed) {
    return {
      ok: false,
      payload: {
        message: t("tooManySearchRequests"),
      },
      status: 429,
      headers: rateLimitHeaders,
    };
  }

  try {
    signal?.throwIfAborted();
    const preparedSearch = await timing.measureAsync("prepare", async () => {
      const searchRequest = parseSearchRequest(searchParams);
      const [resolvedPreferences, searchT] = await Promise.all([
        preferences ?? getPersistedPreferences(),
        getTranslations("Search"),
      ]);
      const runtimePreferences = getSearchRuntimePreferences(
        resolvedPreferences.settings,
        resolvedPreferences.engines,
        searchRequest.tab,
      );

      return {
        runtimePreferences,
        searchRequest,
        searchT,
      };
    });
    const { runtimePreferences, searchRequest, searchT } = preparedSearch;
    const selfInfoEnabled =
      runtimePreferences.enabledPlugins.includes("self_info");
    const clientIpEnabled =
      selfInfoEnabled ||
      runtimePreferences.enabledPlugins.includes("tor_check");
    const labels = {
      instantAnswer: (number: number) => searchT("instantAnswer", { number }),
      untitledImage: searchT("untitledImage"),
      untitledResult: searchT("untitledResult"),
    };
    const upstreamResponse = await timing.measureAsync("upstream", () =>
      fetchSearxResponse(searchRequest, {
        ...runtimePreferences,
        clientIp: clientIpEnabled
          ? getForwardableClientIp(clientIp)
          : undefined,
        engineTokens: getConfiguredEngineTokens(),
        onFirstResults:
          onFirstResults && searchRequest.page === 1
            ? (partial) => {
                const preview = transformSearxResponse(partial, searchRequest, {
                  labels,
                  hasMore: false,
                });
                if (preview.results.length) {
                  onFirstResults(
                    preview.results.slice(0, runtimePreferences.resultsPerPage),
                  );
                }
              }
            : undefined,
        onUpstreamRequest: timing.recordUpstreamRequest,
        signal,
        userAgent: selfInfoEnabled
          ? getForwardableUserAgentFromHeaders(requestHeaders)
          : undefined,
      }),
    );
    signal?.throwIfAborted();
    const payload = timing.measureSync("transform", () =>
      transformSearxResponse(upstreamResponse.payload, searchRequest, {
        hasMore: upstreamResponse.hasMore,
        labels,
        nextPageCursor: upstreamResponse.nextPageCursor,
        resultsPerPage: runtimePreferences.resultsPerPage,
      }),
    );
    payload.requestDurationMs = timing.getElapsedDuration();

    return {
      ok: true,
      payload,
      status: 200,
      headers: rateLimitHeaders,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    if (error instanceof ZodError) {
      return {
        ok: false,
        payload: {
          message: t("invalidSearchParameters"),
        },
        status: 400,
        headers: rateLimitHeaders,
      };
    }

    if (error instanceof SearchUpstreamError) {
      return {
        ok: false,
        payload: {
          message: t(error.code),
        },
        status: error.statusCode,
        headers: rateLimitHeaders,
      };
    }

    return {
      ok: false,
      payload: {
        message: t("unexpectedSearchError"),
      },
      status: 500,
      headers: rateLimitHeaders,
    };
  }
}
