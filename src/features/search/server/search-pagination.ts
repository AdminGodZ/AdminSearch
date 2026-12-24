import { createHash } from "node:crypto";

import type { SearchProviderFailure } from "@/features/search/types";
import type {
  EngineResult,
  PageNumbers,
  PageOffsets,
} from "@/server/engines/types";
import { type EngineId, isEngineId } from "../../../lib/search-providers.ts";
import { normalizeUrlKey } from "../../../server/engines/url.ts";

export type PageResult = EngineResult & { engines: EngineId[] };
export type NativePage = {
  results: PageResult[];
  suggestions: string[];
  providerFailures: SearchProviderFailure[];
  totalAvailable?: number;
  nextEngines: EngineId[];
  nextPages?: PageNumbers;
  nextOffsets?: PageOffsets;
  retryable?: boolean;
  exhausted: boolean;
};

const MAX_BUFFERED_RESULTS = 384;
const MAX_SEEN_RESULTS = 4_096;
const MAX_RESULTS_PER_PAGE = 100;

export type PaginationState = {
  version: 1;
  nextUpstreamPage: number;
  nextEngines?: EngineId[];
  /** Set for engines that are behind `nextUpstreamPage`, among others. */
  nextPages?: PageNumbers;
  nextOffsets?: PageOffsets;
  seenResultHashes: string[];
  seenResultCount: number;
  bufferedResults: PageResult[];
  totalAvailable?: number;
  exhausted: boolean;
};

type ConsumeResultPageOptions = {
  fetchPage: (
    upstreamPage: number,
    engines?: EngineId[],
    offsets?: PageOffsets,
    pages?: PageNumbers,
  ) => Promise<NativePage>;
  maxPageFetches?: number;
  maxUpstreamPages: number;
  resultsPerPage: number;
  state: PaginationState;
};

export type ConsumedResultPage = {
  firstPayload?: NativePage;
  hasMore: boolean;
  numberOfResults: number;
  results: PageResult[];
  state: PaginationState;
  providerFailures: SearchProviderFailure[];
};

export function createPaginationState(): PaginationState {
  return {
    version: 1,
    nextUpstreamPage: 1,
    seenResultHashes: [],
    seenResultCount: 0,
    bufferedResults: [],
    exhausted: false,
  };
}

/** A map from engines that continue to a whole number from 1 to `max`. */
function isEngineNumberMap(value: unknown, engines: unknown, max: number) {
  return (
    value === undefined ||
    (value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Array.isArray(engines) &&
      Object.entries(value).every(
        ([id, number]) =>
          isEngineId(id) &&
          engines.includes(id) &&
          Number.isSafeInteger(number) &&
          number > 0 &&
          number <= max,
      ))
  );
}

export function isPaginationState(value: unknown): value is PaginationState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const state = value as Partial<PaginationState>;

  return (
    state.version === 1 &&
    Number.isInteger(state.nextUpstreamPage) &&
    Number(state.nextUpstreamPage) >= 1 &&
    Number(state.nextUpstreamPage) <= 100 &&
    (state.nextEngines === undefined ||
      (Array.isArray(state.nextEngines) &&
        state.nextEngines.every(isEngineId))) &&
    isEngineNumberMap(state.nextPages, state.nextEngines, 100) &&
    isEngineNumberMap(state.nextOffsets, state.nextEngines, 100_000) &&
    Array.isArray(state.seenResultHashes) &&
    state.seenResultHashes.length <= MAX_SEEN_RESULTS &&
    state.seenResultHashes.every(
      (hash) => typeof hash === "string" && /^[\w-]{43}$/u.test(hash),
    ) &&
    Number.isInteger(state.seenResultCount) &&
    Number(state.seenResultCount) >= state.seenResultHashes.length &&
    Number(state.seenResultCount) <= MAX_SEEN_RESULTS &&
    Array.isArray(state.bufferedResults) &&
    state.bufferedResults.length <= MAX_BUFFERED_RESULTS &&
    state.bufferedResults.every(
      (result) =>
        Boolean(result) && typeof result === "object" && !Array.isArray(result),
    ) &&
    (state.totalAvailable === undefined ||
      (Number.isFinite(state.totalAvailable) &&
        Number(state.totalAvailable) > 0)) &&
    typeof state.exhausted === "boolean"
  );
}

function hashResultUrl(url: string) {
  return createHash("sha256").update(url).digest("base64url");
}

function cloneState(state: PaginationState): PaginationState {
  return {
    ...state,
    seenResultHashes: [...state.seenResultHashes],
    bufferedResults: [...state.bufferedResults],
  };
}

function validateOptions({
  maxPageFetches,
  maxUpstreamPages,
  resultsPerPage,
  state,
}: Omit<ConsumeResultPageOptions, "fetchPage">) {
  if (!isPaginationState(state)) {
    throw new TypeError("Invalid search pagination state");
  }

  if (
    !Number.isInteger(resultsPerPage) ||
    resultsPerPage < 1 ||
    resultsPerPage > MAX_RESULTS_PER_PAGE
  ) {
    throw new RangeError("Invalid search result page size");
  }

  if (!Number.isInteger(maxUpstreamPages) || maxUpstreamPages < 1) {
    throw new RangeError("Invalid search upstream page limit");
  }

  if (
    maxPageFetches !== undefined &&
    (!Number.isInteger(maxPageFetches) ||
      maxPageFetches < 1 ||
      maxPageFetches > maxUpstreamPages)
  ) {
    throw new RangeError("Invalid search per-request page limit");
  }
}

export async function consumeResultPage({
  fetchPage,
  maxPageFetches,
  maxUpstreamPages,
  resultsPerPage,
  state: inputState,
}: ConsumeResultPageOptions): Promise<ConsumedResultPage> {
  validateOptions({
    maxPageFetches,
    maxUpstreamPages,
    resultsPerPage,
    state: inputState,
  });

  const state = cloneState(inputState);
  const seenResultHashes = new Set(state.seenResultHashes);
  let firstPayload: NativePage | undefined;
  let fetchedPageCount = 0;
  const providerFailures: SearchProviderFailure[] = [];

  while (
    state.bufferedResults.length < resultsPerPage &&
    !state.exhausted &&
    (maxPageFetches === undefined || fetchedPageCount < maxPageFetches)
  ) {
    if (state.nextUpstreamPage > maxUpstreamPages) {
      state.exhausted = true;
      break;
    }

    const payload = await fetchPage(
      state.nextUpstreamPage,
      state.nextEngines,
      state.nextOffsets,
      state.nextPages,
    );
    if (payload.retryable) {
      // A network failure cannot consume a provider page. Deliver any
      // buffered results now, then resume the exact same page on retry.
      firstPayload ??= payload;
      providerFailures.push(...payload.providerFailures);
      break;
    }
    fetchedPageCount += 1;
    firstPayload ??= payload;
    state.nextUpstreamPage += 1;
    state.nextEngines = payload.nextEngines;
    state.nextPages = payload.nextPages;
    state.nextOffsets = payload.nextOffsets;

    if (Array.isArray(payload.providerFailures)) {
      providerFailures.push(...payload.providerFailures);
    }

    if (
      typeof payload.totalAvailable === "number" &&
      Number.isFinite(payload.totalAvailable) &&
      payload.totalAvailable > 0
    ) {
      state.totalAvailable = payload.totalAvailable;
    }

    const pageResults = Array.isArray(payload.results) ? payload.results : [];

    let hasUsableLinks = false;
    for (const result of pageResults) {
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        continue;
      }

      // Preserve multiple assets on one source page in an image search.
      const key = normalizeUrlKey(result.imageUrl ?? result.url);
      if (!key) continue;
      hasUsableLinks = true;
      const resultHash = hashResultUrl(key);
      if (seenResultHashes.has(resultHash)) {
        continue;
      }

      seenResultHashes.add(resultHash);
      state.seenResultHashes.push(resultHash);
      state.bufferedResults.push(result);
      state.seenResultCount += 1;

      if (
        state.bufferedResults.length >= MAX_BUFFERED_RESULTS ||
        state.seenResultCount >= MAX_SEEN_RESULTS
      ) {
        state.exhausted = true;
        break;
      }
    }

    if (
      !hasUsableLinks ||
      payload.exhausted === true ||
      state.nextUpstreamPage > maxUpstreamPages ||
      (state.totalAvailable !== undefined &&
        state.seenResultCount >= state.totalAvailable)
    ) {
      state.exhausted = true;
    }
  }

  const results = state.bufferedResults.slice(0, resultsPerPage);
  state.bufferedResults = state.bufferedResults.slice(resultsPerPage);

  return {
    firstPayload,
    hasMore: state.bufferedResults.length > 0 || !state.exhausted,
    numberOfResults: state.totalAvailable ?? state.seenResultCount,
    results,
    state,
    providerFailures,
  };
}
