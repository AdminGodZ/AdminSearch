import type { SearchResponse, SearchResult } from "@/features/search/types";
import { mergeProviderFailures } from "./provider-failures.ts";
import { getResultEngines, mergeResultEngines } from "./result-engines.ts";

function mergeDuplicateResult(
  current: SearchResult,
  duplicate: SearchResult,
): SearchResult {
  const currentEngines = getResultEngines(current);
  const mergedEngines = mergeResultEngines(current, duplicate);

  if (currentEngines.length === mergedEngines.length) {
    return current;
  }

  return {
    ...current,
    engine: current.engine ?? duplicate.engine,
    engines: mergedEngines,
  };
}

/**
 * Appends a loaded page. The server ranks each page; results already on
 * screen keep their place, whatever a later page says about them.
 */
export function mergeSearchResponses(
  current: SearchResponse,
  next: SearchResponse,
) {
  const resultIndexes = new Map<string, number>();
  const mergedResults: SearchResult[] = [];

  for (const result of [...current.results, ...next.results]) {
    const key =
      result.kind === "image"
        ? (result.imageUrl ?? result.url)
        : // The shown address alone may be no more than a site.
          result.openUrl
          ? result.id
          : result.url;
    const existingIndex = resultIndexes.get(key);

    if (existingIndex !== undefined) {
      mergedResults[existingIndex] = mergeDuplicateResult(
        mergedResults[existingIndex],
        result,
      );
      continue;
    }

    resultIndexes.set(key, mergedResults.length);
    mergedResults.push(result);
  }

  return {
    ...current,
    page: next.page,
    nextPageCursor: next.nextPageCursor,
    totalResults: next.totalResults ?? current.totalResults,
    results: mergedResults,
    providerFailures: mergeProviderFailures(
      current.providerFailures,
      next.providerFailures,
    ),
    hasMore: next.hasMore,
  } satisfies SearchResponse;
}

/** Whether `longer` starts with exactly the results of `shown`, in order. */
export function continuesResults(
  longer: SearchResponse,
  shown: SearchResponse,
) {
  return shown.results.every(
    (result, index) => longer.results[index]?.id === result.id,
  );
}
