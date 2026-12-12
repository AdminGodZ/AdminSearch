// Fans a query out to the selected engines in parallel, merges what comes
// back, and shields upstreams with a result cache (stale-while-revalidate),
// singleflight for identical in-flight queries, and per-engine health.

import { LRUCache } from "lru-cache";

import { EngineHealth } from "./health.ts";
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
  tookMs: number;
};

export type MetaSearchOptions = {
  engines?: EngineId[];
  signal?: AbortSignal;
  bypassCache?: boolean;
};

type FetchFn = (
  engine: EngineId,
  request: EngineHttpRequest,
  options: EngineFetchOptions,
) => Promise<EngineHttpResponse>;

export type MetaSearchConfig = {
  // biome-ignore lint/suspicious/noExplicitAny: sessions differ per engine
  engines: Engine<any>[];
  health?: EngineHealth;
  fetch?: FetchFn;
  resetClient?: (engine: EngineId) => void;
  selectors?: (engine: EngineId) => EngineSelectors;
  engineTimeoutMs?: number;
  now?: () => number;
};

type CacheEntry = {
  value: MetaSearchResult;
  storedAt: number;
  freshForMs: number;
};

type EngineOutcome = EngineRun & { page?: ParsedEnginePage };

function normalizeQueryText(query: string) {
  return query.replace(/\s+/gu, " ").trim();
}

function createCacheKey(query: EngineQuery, engines: EngineId[]) {
  return JSON.stringify([
    normalizeQueryText(query.query),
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
  // biome-ignore lint/suspicious/noExplicitAny: sessions differ per engine
  readonly #engines = new Map<EngineId, Engine<any>>();
  readonly #sessions = new Map<EngineId, unknown>();
  readonly #inflight = new Map<string, Promise<MetaSearchResult>>();
  readonly #cache = new LRUCache<string, CacheEntry>({ max: 500 });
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

  /** Requested engines that exist, healthiest first. */
  selectEngines(requested?: EngineId[]): EngineId[] {
    const ids = (requested ?? this.engineIds).filter(
      (id, index, all) => this.#engines.has(id) && all.indexOf(id) === index,
    );

    return ids.sort((a, b) => this.health.rank(b) - this.health.rank(a));
  }

  async search(
    query: EngineQuery,
    options: MetaSearchOptions = {},
  ): Promise<MetaSearchResult> {
    const started = this.#now();
    const engines = this.selectEngines(options.engines);
    const key = createCacheKey(query, engines);

    if (!options.bypassCache) {
      const cached = this.#cache.get(key);

      if (cached) {
        const age = this.#now() - cached.storedAt;

        if (age <= cached.freshForMs) {
          return {
            ...cached.value,
            cache: "fresh",
            tookMs: this.#now() - started,
          };
        }

        if (age <= STALE_TTL_MS) {
          // Serve stale now, refresh in the background through singleflight.
          this.#run(key, query, engines).catch(() => undefined);
          return {
            ...cached.value,
            cache: "stale",
            tookMs: this.#now() - started,
          };
        }
      }
    }

    const result = await raceSignal(
      this.#run(key, query, engines),
      options.signal,
    );
    return { ...result, tookMs: this.#now() - started };
  }

  #run(key: string, query: EngineQuery, engines: EngineId[]) {
    let pending = this.#inflight.get(key);

    if (!pending) {
      pending = this.#execute(query, engines).finally(() => {
        this.#inflight.delete(key);
      });
      this.#inflight.set(key, pending);
    }

    return pending;
  }

  async #execute(
    query: EngineQuery,
    engines: EngineId[],
  ): Promise<MetaSearchResult> {
    const started = this.#now();
    const outcomes = await Promise.all(
      engines.map((id) => this.#runEngine(id, query)),
    );
    const succeeded = outcomes.filter((outcome) => outcome.page);
    const results = mergeRankedLists(
      succeeded.map((outcome) => ({
        engine: outcome.engine,
        weight: this.#engines.get(outcome.engine)?.weight ?? 1,
        results: outcome.page?.results ?? [],
      })),
    );
    const suggestions = [
      ...new Set(
        succeeded.flatMap((outcome) => outcome.page?.suggestions ?? []),
      ),
    ].slice(0, MAX_SUGGESTIONS);
    const value: MetaSearchResult = {
      query,
      results,
      suggestions,
      hasMore: succeeded.some((outcome) => outcome.page?.hasMore),
      engines: outcomes.map(({ page: _page, ...run }) => run),
      allFailed: succeeded.length === 0,
      cache: "miss",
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

  async #runEngine(id: EngineId, query: EngineQuery): Promise<EngineOutcome> {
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
    const ctx = {
      session: this.#sessions.get(id),
      selectors: this.#selectors(id),
      signal,
    };
    const fetchOptions: EngineFetchOptions = {
      acceptLanguage: acceptLanguageFor(query.language),
      signal,
      timeoutMs: this.#engineTimeoutMs,
    };
    const fetchPage = (request: EngineHttpRequest) =>
      this.#fetch(id, request, fetchOptions);

    try {
      await engine.prepare?.(query, ctx, fetchPage);
      const request = engine.buildRequest(query, ctx);
      let response = await fetchPage(request);
      let block = engine.detectBlock(response, {
        selectors: ctx.selectors,
        request,
      });

      // An engine may clear an owner-approved automated challenge (never a
      // human CAPTCHA) and get exactly one retry.
      if (
        block?.kind === "captcha" &&
        engine.clearChallenge &&
        (await engine.clearChallenge(response, ctx, fetchPage))
      ) {
        response = await fetchPage(engine.buildRequest(query, ctx));
        block = engine.detectBlock(response, {
          selectors: ctx.selectors,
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
        ? await engine.resolve(response.body, query, ctx, fetchPage)
        : engine.parse(response.body, query, ctx);
      engine.updateSession?.(response, query, ctx);
      const latencyMs = Math.round(performance.now() - started);
      this.health.recordSuccess(id, latencyMs);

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
        this.health.recordFailure(
          id,
          "blocked",
          error.message,
          error.signal.kind,
        );
        // Start the next probe with fresh cookies and connections.
        this.#resetClient(id);
        return {
          engine: id,
          status: "blocked",
          reason: `blocked (${error.signal.kind})`,
          latencyMs,
        };
      }

      if (error instanceof EngineParseError) {
        this.health.recordFailure(id, "parse", error.message);
        return {
          engine: id,
          status: "parse-error",
          reason: "parser error",
          latencyMs,
        };
      }

      if (signal.aborted || isTimeout(error)) {
        this.health.recordFailure(id, "timeout", errorMessage(error));
        return { engine: id, status: "timeout", reason: "timeout", latencyMs };
      }

      this.health.recordFailure(id, "error", errorMessage(error));
      return {
        engine: id,
        status: "error",
        reason: errorMessage(error).slice(0, 200),
        latencyMs,
      };
    }
  }
}
