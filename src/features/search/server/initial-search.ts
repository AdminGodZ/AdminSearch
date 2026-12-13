import "server-only";

import { mergeSearchResponses } from "@/features/search/lib/response";
import { createSearchPageParams } from "@/features/search/lib/url-state";
import { executeSearch } from "@/features/search/server/search-service";
import type {
  InitialSearchResult,
  SearchResponse,
  SearchResult,
} from "@/features/search/types";
import type { PersistedPreferences } from "@/features/settings/lib/preferences";
import type { RequestHeaders } from "@/server/client-ip";

type LoadInitialSearchOptions = {
  queryStringWithoutPage: string;
  requestedPage: number;
  requestHeaders: RequestHeaders;
  preferences: PersistedPreferences;
  requestKey: string;
  onFirstResults?: (results: SearchResult[]) => void;
};

export async function loadInitialSearch({
  queryStringWithoutPage,
  requestedPage,
  requestHeaders,
  preferences,
  requestKey,
  onFirstResults,
}: LoadInitialSearchOptions): Promise<InitialSearchResult> {
  let aggregated: SearchResponse | undefined;
  let nextPageCursor: string | undefined;

  for (let page = 1; page <= requestedPage; page += 1) {
    const result = await executeSearch({
      searchParams: createSearchPageParams(
        queryStringWithoutPage,
        page,
        nextPageCursor,
      ),
      requestHeaders,
      preferences,
      onFirstResults,
    });

    if (!result.ok) {
      return {
        status: "error",
        requestKey,
        message: result.payload.message,
      };
    }

    aggregated = aggregated
      ? mergeSearchResponses(aggregated, result.payload)
      : result.payload;
    nextPageCursor = result.payload.nextPageCursor;

    if (!result.payload.hasMore) {
      break;
    }
  }

  if (!aggregated) {
    throw new Error("Initial search completed without a response payload.");
  }

  return {
    status: "success",
    requestKey,
    data: aggregated,
  };
}
