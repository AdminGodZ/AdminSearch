// Fans a query out to the selected engines in parallel, merges what comes
// back, and shields upstreams with a result cache (stale-while-revalidate),
// singleflight for identical in-flight queries, and per-engine health.

import { LRUCache } from "lru-cache";

import { EngineHealth } from "./health.ts";
import { createPageParser } from "./html.ts";
import {
  acceptLanguageFor,
  type EngineFetchOptions,
  engineFetch,
  resetEngineClient,
} from "./http.ts";
import { type MergedResult, mergeRankedLists } from "./merge.ts";
import { type EngineSelectors, getEngineSelectors } from "./selectors.ts";
import {
  type Engine,
  EngineBlockedError,
  type EngineHttpRequest,
  type EngineHttpResponse,
  type EngineId,
  EngineParseError,
  type EngineQuery,
  type ParsedEnginePage,
} from "./types.ts";

const DEFAULT_ENGINE_TIMEOUT_MS = 5_000;
const FRESH_TTL_MS = 5 * 60_000;
const PARTIAL_FRESH_TTL_MS = 60_000;
const STALE_TTL_MS = 30 * 60_000;
const MAX_SUGGESTIONS = 8;
/** Deadline for warm-up and challenge requests shared between queries. */
const SHARED_WORK_TIMEOUT_MS = 8_000;

export type EngineRunStatus =
  | "ok"
  | "blocked"
  | "timeout"
  | "error"
  | "parse-error"
  | "skipped";

export type EngineRun = {
  engine: EngineId;
  status: EngineRunStatus;
  /** Human-readable reason for anything but "ok". */
  reason?: string;
  latencyMs?: number;
  resultCount?: number;
};

export type MetaSearchResult = {
  query: EngineQuery;
  results: MergedResult[];
  suggestions: string[];
  hasMore: boolean;
  engines: EngineRun[];
  /** True when no engine produced a usable response. */
  allFailed: boolean;
  cache: "miss" | "fresh" | "stale";
  /** Upstream HTTP requests this search caused (0 when served from cache). */
  requestCount: number;
  tookMs: number;
};

export type MetaSearchOptions = {
  engines?: EngineId[];
  signal?: AbortSignal;
  bypassCache?: boolean;
  /** One provisional batch while a multi-engine search is still running. */
  onFirstResults?: (results: MergedResult[]) => void;
};

type FetchFn = (
  engine: EngineId,
  request: EngineHttpRequest,
  options: EngineFetchOptions,
) => Promise<EngineHttpResponse>;

// Each adapter supplies its own session.
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous adapters share a registry
type RegisteredEngine = Engine<any>;

export type MetaSearchConfig = {
  engines: RegisteredEngine[];
  health?: EngineHealth;
  fetch?: FetchFn;
  resetClient?: (engine: EngineId) => void;
  selectors?: (engine: EngineId) => EngineSelectors;
  engineTimeoutMs?: number;
  cacheEntries?: number;
  now?: () => number;
};

type CacheEntry = {
  value: MetaSearchResult;
  storedAt: number;
  freshForMs: number;
};

type EngineOutcome = EngineRun & { page?: ParsedEnginePage };
type InflightSearch = {
  promise: Promise<MetaSearchResult>;
  first: Promise<EngineOutcome | undefined>;
};

function createCacheKey(query: EngineQuery, engines: EngineId[]) {
  return JSON.stringify([
    // Only trimmed: engines receive internal whitespace as typed, so two
    // spaces in an exact phrase are a different upstream request.
    query.query.trim(),
    query.page,
    query.language ?? "",
    query.safeSearch,
    query.timeRange ?? "",
    [...engines].sort(),
  ]);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isTimeout(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      error.name === "AbortError" ||
      /timed? ?out/iu.test(error.message))
  );
}

function raceSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined) {
  if (!signal) {
    return promise;
  }

  signal.throwIfAborted();

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export class MetaSearch {
  readonly #engines = new Map<EngineId, RegisteredEngine>();
  readonly #sessions = new Map<EngineId, unknown>();
  readonly #inflight = new Map<string, InflightSearch>();
  readonly #cache: LRUCache<string, CacheEntry>;
  readonly #fetch: FetchFn;
  readonly #resetClient: (engine: EngineId) => void;
  readonly #selectors: (engine: EngineId) => EngineSelectors;
  readonly #engineTimeoutMs: number;
  readonly #now: () => number;
  readonly health: EngineHealth;

  constructor(config: MetaSearchConfig) {
    for (const engine of config.engines) {
      this.#engines.set(engine.id, engine);
      this.#sessions.set(engine.id, engine.createSession());
    }

    this.#cache = new LRUCache({ max: config.cacheEntries ?? 500 });
    this.#now = config.now ?? Date.now;
    this.health = config.health ?? new EngineHealth(this.#now);
    this.#fetch = config.fetch ?? engineFetch;
    this.#resetClient = config.resetClient ?? resetEngineClient;
    this.#selectors = config.selectors ?? getEngineSelectors;
    this.#engineTimeoutMs = config.engineTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;
  }

  get engineIds(): EngineId[] {
    return [...this.#engines.keys()];
  }

  /**
   * Requested engines that exist and serve this page, healthiest first.
   * Engines with a `maxPage` below the requested page are left out.
   */
  selectEngines(requested?: EngineId[], page = 1): EngineId[] {
    const ids = (requested ?? this.engineIds).filter(
      (id, index, all) =>
        all.indexOf(id) === index &&
        page <= (this.#engines.get(id)?.maxPage ?? Number.POSITIVE_INFINITY),
    );

    return ids.sort((a, b) => this.health.rank(b) - this.health.rank(a));
  }

  async search(
    query: EngineQuery,
    options: MetaSearchOptions = {},
  ): Promise<MetaSearchResult> {
    options.signal?.throwIfAborted();
    const started = this.#now();
    const engines = this.selectEngines(options.engines, query.page);
    const key = createCacheKey(query, engines);

    if (!options.bypassCache) {
      const cached = this.#cache.get(key);

      if (cached) {
        const age = this.#now() - cached.storedAt;

        if (age <= cached.freshForMs) {
          return {
            ...cached.value,
            cache: "fresh",
            requestCount: 0,
            tookMs: this.#now() - started,
          };
        }

        if (age <= STALE_TTL_MS) {
          // Serve stale now, refresh in the background through singleflight.
          this.#run(key, query, engines).promise.catch(() => undefined);
          return {
            ...cached.value,
            cache: "stale",
            requestCount: 0,
            tookMs: this.#now() - started,
          };
        }
      }
    }

    const run = this.#run(key, query, engines);
    const { onFirstResults, signal } = options;
    if (onFirstResults) {
      // Each subscriber has its own cancellation state. A late joiner can
      // receive the same first batch, even if the originator was an API call.
      void run.first
        .then((outcome) => {
          if (!outcome || signal?.aborted) return;
          const results = this.#merge([outcome]);
          if (results.length) onFirstResults(results);
        })
        .catch(() => {
          // A preview consumer must never fail the shared search.
        });
    }
    const result = await raceSignal(run.promise, options.signal);

    return {
      ...result,
      // Callers that joined an in-flight search caused no requests.
      requestCount: run.created ? result.requestCount : 0,
      tookMs: this.#now() - started,
    };
  }

  #run(key: string, query: EngineQuery, engines: EngineId[]) {
    const existing = this.#inflight.get(key);

    if (existing) {
      return { ...existing, created: false };
    }

    const first = Promise.withResolvers<EngineOutcome | undefined>();
    const promise = this.#execute(query, engines, first.resolve).finally(() => {
      first.resolve(undefined);
      this.#inflight.delete(key);
    });
    const run = { promise, first: first.promise };
    this.#inflight.set(key, run);
    return { ...run, created: true };
  }

  #merge(outcomes: EngineOutcome[]) {
    return mergeRankedLists(
      outcomes.map((outcome) => ({
        engine: outcome.engine,
        weight: this.#engines.get(outcome.engine)?.weight ?? 1,
        results: outcome.page?.results ?? [],
      })),
    );
  }

  async #execute(
    query: EngineQuery,
    engines: EngineId[],
    publishFirst: (outcome: EngineOutcome) => void,
  ): Promise<MetaSearchResult> {
    const started = this.#now();
    const counter = { requests: 0 };
    let pending = engines.length;
    const outcomes = await Promise.all(
      engines.map(async (id) => {
        const outcome = await this.#runEngine(id, query, counter);
        pending -= 1;
        if (pending > 0 && outcome.page?.results.length) publishFirst(outcome);
        return outcome;
      }),
    );
    const succeeded = outcomes.filter((outcome) => outcome.page);
    const results = this.#merge(succeeded);
    const suggestions = [
      ...new Set(
        succeeded.flatMap((outcome) => outcome.page?.suggestions ?? []),
      ),
    ].slice(0, MAX_SUGGESTIONS);
    const value: MetaSearchResult = {
      query,
      results,
      suggestions,
      hasMore: succeeded.some(
        ({ engine, page }) =>
          page?.hasMore &&
          query.page < (this.#engines.get(engine)?.maxPage ?? Infinity),
      ),
      engines: outcomes.map(({ page: _page, ...run }) => run),
      allFailed: succeeded.length === 0,
      cache: "miss",
      requestCount: counter.requests,
      tookMs: this.#now() - started,
    };

    if (succeeded.length > 0) {
      this.#cache.set(createCacheKey(query, engines), {
        value,
        storedAt: this.#now(),
        freshForMs:
          succeeded.length === outcomes.length
            ? FRESH_TTL_MS
            : PARTIAL_FRESH_TTL_MS,
      });
    }

    return value;
  }

  async #runEngine(
    id: EngineId,
    query: EngineQuery,
    counter: { requests: number },
  ): Promise<EngineOutcome> {
    const engine = this.#engines.get(id);

    if (!engine) {
      return { engine: id, status: "skipped", reason: "unknown engine" };
    }

    const admission = this.health.admit(id);

    if (!admission.allowed) {
      return {
        engine: id,
        status: "skipped",
        reason:
          admission.reason === "rate-limited"
            ? "local rate limit"
            : "suspended after being blocked",
      };
    }

    const started = performance.now();
    const signal = AbortSignal.timeout(this.#engineTimeoutMs);
    const fetchOptions: EngineFetchOptions = {
      acceptLanguage: acceptLanguageFor(query.language),
      signal,
      timeoutMs: this.#engineTimeoutMs,
    };
    const fetchPage = (request: EngineHttpRequest) => {
      signal.throwIfAborted();
      counter.requests += 1;
      return raceSignal(this.#fetch(id, request, fetchOptions), signal);
    };
    // Warm-ups and challenge solves may be shared between concurrent queries
    // (singleflight inside the engine), so their requests get their own
    // deadline instead of the initiating query's; every caller still waits
    // no longer than its own budget.
    const sharedFetchPage = (request: EngineHttpRequest) => {
      counter.requests += 1;
      return this.#fetch(id, request, {
        ...fetchOptions,
        signal: AbortSignal.timeout(SHARED_WORK_TIMEOUT_MS),
      });
    };

    try {
      // Loading selectors can fail too. Keep the failure local to this engine
      // and always complete its health probe.
      const ctx = {
        session: this.#sessions.get(id),
        selectors: this.#selectors(id),
        parseHtml: createPageParser(),
        signal,
      };
      await raceSignal(
        Promise.resolve(engine.prepare?.(query, ctx, sharedFetchPage)),
        signal,
      );
      let request = engine.buildRequest(query, ctx);
      let response = await fetchPage(request);
      let block = engine.detectBlock(response, {
        selectors: ctx.selectors,
        parseHtml: ctx.parseHtml,
        request,
      });

      // An engine may clear an owner-approved automated challenge (never a
      // human CAPTCHA) and get exactly one retry.
      if (
        block?.kind === "captcha" &&
        engine.clearChallenge &&
        (await raceSignal(
          engine.clearChallenge(response, ctx, sharedFetchPage),
          signal,
        ))
      ) {
        request = engine.buildRequest(query, ctx);
        response = await fetchPage(request);
        block = engine.detectBlock(response, {
          selectors: ctx.selectors,
          parseHtml: ctx.parseHtml,
          request,
        });
      }

      if (block) {
        throw new EngineBlockedError(id, block);
      }

      if (response.status >= 400) {
        throw new Error(`HTTP ${response.status}`);
      }

      const page = engine.resolve
        ? await raceSignal(
            engine.resolve(response.body, query, ctx, fetchPage),
            signal,
          )
        : engine.parse(response.body, query, ctx);
      engine.updateSession?.(response, query, ctx);
      const latencyMs = Math.round(performance.now() - started);
      this.health.recordSuccess(id, latencyMs, admission.ticket);

      return {
        engine: id,
        status: "ok",
        latencyMs,
        resultCount: page.results.length,
        page,
      };
    } catch (error) {
      const latencyMs = Math.round(performance.now() - started);

      if (error instanceof EngineBlockedError) {
        const applied = this.health.recordFailure(
          id,
          admission.ticket,
          "blocked",
          error.message,
          error.signal.kind,
        );

        // Start the next probe with fresh cookies and connections (once per
        // ban, not again for every request that was already in flight).
        if (applied) {
          this.#resetClient(id);
        }
        return {
          engine: id,
          status: "blocked",
          reason: `blocked (${error.signal.kind})`,
          latencyMs,
        };
      }

      if (error instanceof EngineParseError) {
        this.health.recordFailure(id, admission.ticket, "parse", error.message);
        return {
          engine: id,
          status: "parse-error",
          reason: "parser error",
          latencyMs,
        };
      }

      if (signal.aborted || isTimeout(error)) {
        this.health.recordFailure(
          id,
          admission.ticket,
          "timeout",
          errorMessage(error),
        );
        return { engine: id, status: "timeout", reason: "timeout", latencyMs };
      }

      this.health.recordFailure(
        id,
        admission.ticket,
        "error",
        errorMessage(error),
      );
      return {
        engine: id,
        status: "error",
        reason: errorMessage(error).slice(0, 200),
        latencyMs,
      };
    }
  }
}
