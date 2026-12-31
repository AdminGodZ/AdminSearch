import "server-only";

import { getTranslations } from "next-intl/server";
import { ZodError } from "zod";

import { isPrivateQuery } from "@/features/search/lib/private-queries";
import { parseSearchRequest } from "@/features/search/server/schema";
import {
  createSearchTiming,
  type SearchTiming,
} from "@/features/search/server/search-timing";
import type { SearchResponse } from "@/features/search/types";
import {
  getEnabledEnginesForTab,
  getResultsPerPage,
  type PersistedPreferences,
} from "@/features/settings/lib/preferences";
import { getPersistedPreferences } from "@/features/settings/server/preferences";
import {
  getClientIpFromHeaders,
  getForwardableClientIp,
  getForwardableUserAgentFromHeaders,
  type RequestHeaders,
} from "@/server/client-ip";
import { checkRateLimit, createRateLimitHeaders } from "@/server/rate-limit";
import { preloadFavicons } from "./favicon-service";
import { instantAnswer } from "./instant-answers";
import {
  ExpiredContinuationError,
  emptySearch,
  fetchNativeResults,
  SearchBusyError,
  SearchUpstreamError,
} from "./native-search";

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
  const rateLimitHeaders = {
    ...createRateLimitHeaders(rateLimit),
    "cache-control": "private, no-store",
  };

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
    const request = timing.measureSync("prepare", () =>
      parseSearchRequest(searchParams),
    );
    const { settings, engines } =
      preferences ??
      (await timing.measureAsync("prepare", getPersistedPreferences));
    const answer =
      request.tab === "all" || isPrivateQuery(request.q)
        ? await instantAnswer(request.q, {
            settings,
            clientIp: getForwardableClientIp(clientIp),
            userAgent: getForwardableUserAgentFromHeaders(requestHeaders),
          })
        : undefined;
    signal?.throwIfAborted();
    const payload =
      answer !== undefined
        ? {
            ...emptySearch(request),
            ...(request.page > 1
              ? {}
              : typeof answer === "string"
                ? { answers: [answer] }
                : { cards: [answer] }),
            transient: true,
          }
        : await timing.measureAsync("upstream", () =>
            fetchNativeResults(request, {
              enabledEngines: getEnabledEnginesForTab(engines, request.tab),
              resultsPerPage: getResultsPerPage(settings),
              cleanTracking: settings.trackerCleaner,
              uiLanguage: settings.uiLanguage,
              place: settings.place,
              aiAnswer: settings.aiAnswer,
              onEnginePage: timing.recordEnginePage,
              signal,
            }),
          );
    signal?.throwIfAborted();
    if (settings.showFavicons && request.tab !== "images") {
      preloadFavicons(
        payload.results.map((result) => result.url),
        settings.faviconResolver,
      );
    }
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

    if (error instanceof ExpiredContinuationError) {
      return {
        ok: false,
        payload: { message: t("cursorExpired") },
        status: 410,
        headers: rateLimitHeaders,
      };
    }
    if (error instanceof SearchBusyError) {
      return {
        ok: false,
        payload: { message: t("searchBusy") },
        status: 503,
        headers: { ...rateLimitHeaders, "retry-after": "2" },
      };
    }
    if (error instanceof SearchUpstreamError) {
      return {
        ok: false,
        payload: {
          message: t("backendUnavailable"),
        },
        status: 503,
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
