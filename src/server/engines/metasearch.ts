// Fans a query out to the selected engines in parallel, merges what comes
// back, and shields upstreams with a result cache (stale-while-revalidate),
// singleflight for identical in-flight queries, and per-engine health.

import { LRUCache } from "lru-cache";

import {
  type AdmissionTicket,
  EngineHealth,
  type FailureKind,
} from "./health.ts";
import {
  hidesAddress,
  identifyExtras,
  identifyHiddenResults,
  knownPages,
} from "./hidden-links.ts";
import { createPageParser } from "./html.ts";
import {
  acceptLanguageFor,
  type EngineFetchOptions,
  engineFetch,
} from "./http.ts";
import { LiveAnswer } from "./live-answer.ts";
import { type MergedResult, mergeRankedLists } from "./merge.ts";
import { type EngineSelectors, getEngineSelectors } from "./selectors.ts";
import {
  type BlockKind,
  type BlockSignal,
  type Engine,
  EngineBlockedError,
  type EngineExtras,
  type EngineHttpRequest,
  type EngineHttpResponse,
  type EngineId,
  EngineParseError,
  type EngineQuery,
  type PageNumbers,
  type PageOffsets,
  type ParsedEnginePage,
} from "./types.ts";

const DEFAULT_ENGINE_TIMEOUT_MS = 5_000;
const FRESH_TTL_MS = 5 * 60_000;
const PARTIAL_FRESH_TTL_MS = 60_000;
const STALE_TTL_MS = 30 * 60_000;
const MAX_SUGGESTIONS = 8;
/**
 * When a `settle` search stops waiting for the engines still running: with
 * results from three engines at once, from two after 600 ms and from one
 * after 1.2 s. Engines take 150 to 1300 ms on most queries, and up to the
 * full engine timeout when a challenge or the browser lane is involved.
 *
 * `behindMs` counts from the first results instead. When the app has just
 * started, every engine takes longer than that, and the first one would fill
 * the page alone although the next follow 60 to 600 ms later.
 */
const SETTLE_STEPS = [
  { engines: 3, afterMs: 0, behindMs: 0 },
  { engines: 2, afterMs: 600, behindMs: 300 },
  { engines: 1, afterMs: 1_200, behindMs: 1_000 },
] as const;
/** Deadline for warm-up and challenge requests shared between queries. */
const SHARED_WORK_TIMEOUT_MS = 8_000;

export type EngineRunStatus =
  | "ok"
  | "blocked"
  | "timeout"
  | "error"
  | "parse-error"
  | "busy"
  | "skipped"
  /** Still running when the search settled; its page is served next. */
  | "late";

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
  /** What an engine thinks a misspelled query was meant to be. */
  correction?: string;
  /** What an engine shows besides its results. */
  extras?: EngineExtras;
  hasMore: boolean;
  nextEngines: EngineId[];
  /**
   * The page each of `nextEngines` continues with. An engine that was late
   * stays on its page, so its results are added later instead of being lost.
   */
  nextPages: PageNumbers;
  nextOffsets?: PageOffsets;
  engines: EngineRun[];
  /** For a query with `answer`: what an engine's AI writes, still growing. */
  answer?: LiveAnswer;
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
  /**
   * Answer once enough engines have results instead of waiting for the
   * slowest one. Late engines finish in the background.
   */
  settle?: boolean;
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
  /** Tab name for log lines, for example "news". */
  label?: string;
  fetch?: FetchFn;
  selectors?: (engine: EngineId) => EngineSelectors;
  engineTimeoutMs?: number;
  cacheEntries?: number;
  now?: () => number;
  /** Receives lines about bans and checks; console by default. */
  log?: (level: "warn" | "info", line: string) => void;
};

type CacheEntry = {
  value: MetaSearchResult;
  storedAt: number;
  freshForMs: number;
};

type EngineOutcome = EngineRun & { page?: ParsedEnginePage };
/** One request to an engine that searches can share. */
type EngineFlight = {
  outcome: Promise<EngineOutcome>;
  answer?: LiveAnswer;
};
type RecentPage = {
  outcome: EngineOutcome;
  answer?: LiveAnswer;
  fetchedAt: number;
};
type RunOptions = Pick<MetaSearchOptions, "bypassCache" | "settle">;

function pageFor(query: EngineQuery, engine: EngineId) {
  return query.pages?.[engine] ?? query.page;
}

/** Names a search with its filters, whatever the page or the engines. */
function createSearchKey(query: EngineQuery) {
  return JSON.stringify([
    // Only trimmed: engines receive internal whitespace as typed, so two
    // spaces in an exact phrase are a different upstream request.
    query.query.trim(),
    query.language ?? "",
    query.interfaceLanguage ?? "",
    query.place ?? "",
    query.safeSearch,
    query.timeRange ?? "",
  ]);
}

/**
 * What a ban log line says about a block: its kind and HTTP status. The
 * free-form detail is never logged: adapters may put a path or the query
 * into it.
 */
function describeBlock(kind: BlockKind, status?: number) {
  return status ? `${kind}: HTTP ${status}` : kind;
}

const SUSPENDED_REASON = "suspended after being blocked";

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

const defaultLog = (level: "warn" | "info", line: string) => {
  console[level](line);
};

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

  if (signal.aborted) {
    // Nobody else may be listening; never leave a rejection unhandled.
    promise.catch(() => undefined);
    throw signal.reason;
  }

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

/**
 * Waits for the runs until enough of them have results (SETTLE_STEPS) or all
 * of them ended. Some engines are given a while even then (`patienceMs`).
 * Runs that are not done by then count as late.
 */
async function settleRuns(
  runs: {
    id: EngineId;
    outcome: EngineOutcome | Promise<EngineOutcome>;
    patienceMs: number;
  }[],
): Promise<EngineOutcome[]> {
  const started = performance.now();
  const done = new Map<EngineId, EngineOutcome>();
  const awaited = new Set<EngineId>();
  const firstResults = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  const timers: NodeJS.Timeout[] = [];
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      if (ms > 0) timers.push(setTimeout(resolve, ms));
      else resolve();
    });
  let required = Number.POSITIVE_INFINITY;
  const check = () => {
    let answers = 0;
    for (const outcome of done.values()) {
      if (outcome.page?.results.length) answers += 1;
    }
    if (answers > 0) firstResults.resolve();
    if (
      done.size === runs.length ||
      (answers >= required && [...awaited].every((id) => done.has(id)))
    ) {
      settled.resolve();
    }
  };

  for (const { id, outcome, patienceMs } of runs) {
    if (outcome instanceof Promise && patienceMs > 0) {
      awaited.add(id);
      void pause(patienceMs).then(() => {
        awaited.delete(id);
        check();
      });
    }

    if (outcome instanceof Promise) {
      outcome.then((value) => {
        done.set(id, value);
        check();
      }, settled.reject);
    } else {
      done.set(id, outcome);
    }
  }

  for (const { engines, afterMs, behindMs } of SETTLE_STEPS) {
    void Promise.all([
      pause(afterMs),
      firstResults.promise.then(() => pause(behindMs)),
    ]).then(() => {
      required = Math.min(required, engines);
      check();
    });
  }
  check();

  try {
    await settled.promise;
  } finally {
    for (const timer of timers) clearTimeout(timer);
  }

  const latencyMs = Math.round(performance.now() - started);
  return runs.map(
    ({ id }) => done.get(id) ?? { engine: id, status: "late", latencyMs },
  );
}

export class MetaSearch {
  readonly #engines = new Map<EngineId, RegisteredEngine>();
  readonly #sessions = new Map<EngineId, unknown>();
  readonly #inflight = new Map<string, Promise<MetaSearchResult>>();
  readonly #providerFlights = new Map<string, EngineFlight>();
  readonly #recentPages: LRUCache<string, RecentPage>;
  readonly #cache: LRUCache<string, CacheEntry>;
  readonly #fetch: FetchFn;
  readonly #selectors: (engine: EngineId) => EngineSelectors;
  readonly #engineTimeoutMs: number;
  readonly #now: () => number;
  readonly #label: string;
  readonly #log: (level: "warn" | "info", line: string) => void;
  readonly health: EngineHealth;

  constructor(config: MetaSearchConfig) {
    for (const engine of config.engines) {
      this.#engines.set(engine.id, engine);
      this.#sessions.set(engine.id, engine.createSession());
    }

    this.#cache = new LRUCache({
      max: config.cacheEntries ?? 500,
      ttl: STALE_TTL_MS,
      ttlAutopurge: true,
    });
    // Reuse pages briefly across overlapping engine selections without
    // retaining the full HTML or creating an unbounded second result cache.
    // Pages of late engines wait here for the next page of their search.
    this.#recentPages = new LRUCache({
      max: Math.min(128, config.cacheEntries ?? 128),
      ttl: FRESH_TTL_MS,
      ttlAutopurge: true,
    });
    this.#now = config.now ?? Date.now;
    this.#label = config.label ?? "default";
    this.#log = config.log ?? defaultLog;
    this.health = new EngineHealth(this.#now);
    this.#fetch = config.fetch ?? engineFetch;
    this.#selectors = config.selectors ?? getEngineSelectors;
    this.#engineTimeoutMs = config.engineTimeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;
  }

  get engineIds(): EngineId[] {
    return [...this.#engines.keys()];
  }

  /**
   * Requested engines that exist and serve this page, healthiest first.
   * Engines with a `maxPage` below the requested page are left out, and
   * those that cannot work here unless nothing else is requested.
   */
  #selectEngines(query: EngineQuery, requested?: EngineId[]): EngineId[] {
    const ids = (requested ?? this.engineIds).filter(
      (id, index, all) =>
        this.#engines.has(id) &&
        all.indexOf(id) === index &&
        pageFor(query, id) <=
          (this.#engines.get(id)?.maxPage ?? Number.POSITIVE_INFINITY),
    );

    const usable = ids.filter((id) => this.#isAvailable(id));

    return (usable.length ? usable : ids).sort(
      (a, b) => this.health.rank(b) - this.health.rank(a),
    );
  }

  #isAvailable(id: EngineId) {
    return this.#engines.get(id)?.isAvailable?.() ?? true;
  }

  /** Only the first page of an engine has an answer. */
  #wantsAnswer(query: EngineQuery, id: EngineId) {
    return Boolean(
      query.answer &&
        this.#engines.get(id)?.readAnswer &&
        pageFor(query, id) === 1,
    );
  }

  #cacheKey(query: EngineQuery, engines: EngineId[]) {
    const pages = [...engines]
      .sort()
      .map((id) => [
        id,
        pageFor(query, id),
        query.offsets?.[id] ?? null,
        this.#wantsAnswer(query, id),
      ]);
    return createSearchKey(query) + JSON.stringify(pages);
  }

  async search(
    query: EngineQuery,
    options: MetaSearchOptions = {},
  ): Promise<MetaSearchResult> {
    options.signal?.throwIfAborted();
    const started = this.#now();
    const engines = this.#selectEngines(query, options.engines);
    const key = this.#cacheKey(query, engines);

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

    const run = this.#run(key, query, engines, options);
    const result = await raceSignal(run.promise, options.signal);

    return {
      ...result,
      // Callers that joined an in-flight search caused no requests.
      requestCount: run.created ? result.requestCount : 0,
      tookMs: this.#now() - started,
    };
  }

  #run(
    key: string,
    query: EngineQuery,
    engines: EngineId[],
    options: RunOptions = {},
  ) {
    // A caller that settles must not join a run that waits for every engine.
    // Both still share each engine's request.
    const runKey = `${options.settle ? "settle" : "all"}:${key}`;
    const existing = this.#inflight.get(runKey);

    if (existing) {
      return { promise: existing, created: false };
    }

    const promise = this.#execute(key, query, engines, options).finally(() => {
      this.#inflight.delete(runKey);
    });
    this.#inflight.set(runKey, promise);
    return { promise, created: true };
  }

  #merge(query: EngineQuery, outcomes: EngineOutcome[]) {
    const lists = outcomes.map((outcome) => ({
      engine: outcome.engine,
      weight: this.#engines.get(outcome.engine)?.weight ?? 1,
      results: outcome.page?.results ?? [],
    }));

    if (lists.some(({ results }) => results.some(hidesAddress))) {
      // Earlier pages of the same search can hold an address as well.
      const search = createSearchKey(query);
      const known = [
        ...lists.flatMap(({ results }) => results),
        ...outcomes.flatMap(({ page }) => knownPages(page?.extras)),
        ...[...this.#recentPages.entries()].flatMap(([key, { outcome }]) =>
          key.startsWith(search)
            ? [
                ...(outcome.page?.results ?? []),
                ...knownPages(outcome.page?.extras),
              ]
            : [],
        ),
      ];

      for (const list of lists) {
        list.results = identifyHiddenResults(list.results, known);
      }
    }

    return mergeRankedLists(lists);
  }

  async #execute(
    cacheKey: string,
    query: EngineQuery,
    engines: EngineId[],
    { bypassCache = false, settle = false }: RunOptions,
  ): Promise<MetaSearchResult> {
    const started = this.#now();
    const counter = { requests: 0 };
    let oldest = started;
    const requests = engines.map((id) => {
      const key = this.#cacheKey(query, [id]);
      const recent = bypassCache ? undefined : this.#recentPages.get(key);
      // A search that continues takes what late engines left for it, even
      // when its reader needed a few minutes for the first page.
      const reuseMs =
        query.pages?.[id] === undefined ? PARTIAL_FRESH_TTL_MS : FRESH_TTL_MS;
      const reusable =
        recent && started - recent.fetchedAt < reuseMs ? recent : undefined;
      return {
        id,
        key,
        recent: reusable,
        available: this.health.available(id),
      };
    });
    // Keep the last couple of tokens on each upstream from running out
    // simultaneously. Under burst load, spend them on two sources per
    // request, starting with those that have the most capacity remaining.
    // Joining live requests and reusing results costs no tokens.
    const eligible = requests.filter(
      ({ available, recent, key }) =>
        available > 0 && !recent && !this.#providerFlights.has(key),
    );
    const reserved = new Set(
      eligible.length > 2 && eligible.every(({ available }) => available <= 2)
        ? eligible
            .sort((a, b) => b.available - a.available)
            .slice(2)
            .map(({ id }) => id)
        : [],
    );
    const runs = requests.map(({ id, key, recent }) => {
      let outcome: EngineOutcome | Promise<EngineOutcome>;
      let answer: LiveAnswer | undefined;
      if (reserved.has(id)) {
        outcome = { engine: id, status: "busy", reason: "local capacity" };
      } else if (recent) {
        oldest = Math.min(oldest, recent.fetchedAt);
        outcome = { ...recent.outcome, latencyMs: 0 };
        answer = recent.answer;
      } else {
        const engineQuery = {
          ...query,
          page: pageFor(query, id),
          answer: this.#wantsAnswer(query, id),
        };
        ({ outcome, answer } = this.#sharedEngineRun(
          key,
          id,
          engineQuery,
          counter,
        ));
      }
      const patienceMs = this.#engines.get(id)?.patienceMs?.() ?? 0;
      return { id, outcome, answer, patienceMs };
    });
    const answer = runs.find((run) => run.answer)?.answer;

    if (answer) {
      // Also from engines that answer after the search has settled.
      for (const { outcome } of runs) {
        void Promise.resolve(outcome).then(({ page }) =>
          answer.know([...(page?.results ?? []), ...knownPages(page?.extras)]),
        );
      }
    }

    const outcomes = settle
      ? await settleRuns(runs)
      : await Promise.all(runs.map(({ outcome }) => outcome));
    const succeeded = outcomes.filter((outcome) => outcome.page);
    const results = this.#merge(query, succeeded);
    const suggestions = [
      ...new Set(
        succeeded.flatMap((outcome) => outcome.page?.suggestions ?? []),
      ),
    ].slice(0, MAX_SUGGESTIONS);
    const nextPages: PageNumbers = {};
    const nextOffsets: PageOffsets = {};
    for (const { engine, page, status } of outcomes) {
      const current = pageFor(query, engine);
      let offset: number | undefined;
      if (status === "late") {
        nextPages[engine] = current;
        offset = query.offsets?.[engine];
      } else if (
        page?.hasMore &&
        current < (this.#engines.get(engine)?.maxPage ?? Infinity)
      ) {
        nextPages[engine] = current + 1;
        offset = page.nextOffset;
      } else {
        continue;
      }
      if (
        offset !== undefined &&
        Number.isSafeInteger(offset) &&
        offset > 0 &&
        offset <= 100_000
      )
        nextOffsets[engine] = offset;
    }
    const nextEngines = Object.keys(nextPages) as EngineId[];
    const value: MetaSearchResult = {
      query,
      results,
      suggestions,
      correction: succeeded.find(({ page }) => page?.correction)?.page
        ?.correction,
      extras: identifyExtras(
        succeeded.find(({ page }) => page?.extras)?.page?.extras,
        results,
      ),
      hasMore: nextEngines.length > 0,
      nextEngines,
      nextPages,
      nextOffsets: Object.keys(nextOffsets).length ? nextOffsets : undefined,
      engines: outcomes.map(({ page: _page, ...run }) => run),
      answer,
      allFailed: succeeded.length === 0,
      cache: "miss",
      requestCount: counter.requests,
      tookMs: this.#now() - started,
    };

    if (succeeded.length > 0) {
      this.#cache.set(cacheKey, {
        value,
        storedAt: oldest,
        // A late engine did not fail. Keeping the settled order also means
        // that reloading a search does not reorder it.
        freshForMs: outcomes.every(
          ({ status }) => status === "ok" || status === "late",
        )
          ? FRESH_TTL_MS
          : PARTIAL_FRESH_TTL_MS,
      });
    }

    return value;
  }

  #sharedEngineRun(
    key: string,
    id: EngineId,
    query: EngineQuery,
    counter: { requests: number },
  ): EngineFlight {
    const pending = this.#providerFlights.get(key);
    if (pending) return pending;
    const fetchedAt = this.#now();
    const answer = query.answer ? new LiveAnswer() : undefined;
    const outcome = this.#runEngine(id, query, counter, answer)
      .then((outcome) => {
        if (outcome.page) {
          this.#recentPages.set(key, { outcome, answer, fetchedAt });
        } else {
          this.#recentPages.delete(key);
          answer?.finish("none");
        }
        return outcome;
      })
      .finally(() => this.#providerFlights.delete(key));
    const flight = { outcome, answer };
    this.#providerFlights.set(key, flight);
    return flight;
  }

  async #runEngine(
    id: EngineId,
    query: EngineQuery,
    counter: { requests: number },
    answer?: LiveAnswer,
  ): Promise<EngineOutcome> {
    const engine = this.#engines.get(id);

    if (!engine) {
      return { engine: id, status: "skipped", reason: "unknown engine" };
    }

    if (!this.#isAvailable(id)) {
      return { engine: id, status: "skipped", reason: "not available here" };
    }

    const admission = this.health.admit(id);

    if (!admission.allowed) {
      return {
        engine: id,
        status: admission.reason === "rate-limited" ? "busy" : "skipped",
        reason:
          admission.reason === "rate-limited"
            ? "local rate limit"
            : SUSPENDED_REASON,
      };
    }

    const { ticket } = admission;
    const started = performance.now();
    const timeoutMs = this.#engineTimeoutMs + (engine.startupMs?.() ?? 0);
    const signal = AbortSignal.timeout(timeoutMs);
    const fetchOptions: EngineFetchOptions = {
      acceptLanguage: acceptLanguageFor(query.language),
      signal,
      timeoutMs,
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
    const sharedFetchPage = async (request: EngineHttpRequest) => {
      counter.requests += 1;
      return this.#fetch(id, request, {
        ...fetchOptions,
        signal: AbortSignal.timeout(SHARED_WORK_TIMEOUT_MS),
      });
    };
    let blockedStatus: number | undefined;
    let unread: ReadableStream<string> | undefined;

    try {
      // Loading selectors can fail too. Keep the failure local to this engine
      // and always complete its health probe.
      const ctx = {
        session: this.#sessions.get(id),
        selectors: this.#selectors(id),
        parseHtml: createPageParser(),
        signal,
        // Its ticket keeps this from adding to a ban that started since.
        onLateBlock: (block: BlockSignal) =>
          this.#recordFailure(id, ticket, "blocked", block.detail, {
            kind: block.kind,
            pauseMs: block.pauseMs,
          }),
        onCheck: (outcome: string) =>
          this.#log(
            "info",
            `[engines] ${id}: automated check ${outcome} (tab ${this.#label})`,
          ),
      };
      await raceSignal(
        Promise.resolve(engine.prepare?.(query, ctx, sharedFetchPage)),
        signal,
      );
      let request = engine.buildRequest(query, ctx);
      let response = await fetchPage(request);
      unread = response.more;
      let block = engine.detectBlock(response, {
        selectors: ctx.selectors,
        parseHtml: ctx.parseHtml,
        request,
      });

      // An engine may clear an owner-approved automated challenge (never a
      // human CAPTCHA) or have another page to ask, and gets exactly one retry.
      if (block?.kind === "captcha") {
        const cleared =
          engine.clearChallenge &&
          (await raceSignal(
            engine.clearChallenge(response, ctx, sharedFetchPage, request),
            signal,
          ));
        const retry = cleared
          ? engine.buildRequest(query, ctx)
          : engine.buildFallbackRequest?.(query, ctx);

        if (retry) {
          request = retry;
          response = await fetchPage(request);
          unread = response.more;
          block = engine.detectBlock(response, {
            selectors: ctx.selectors,
            parseHtml: ctx.parseHtml,
            request,
          });
        }
      }

      if (block) {
        blockedStatus = response.status;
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
      engine.updateSession?.(response, query, ctx, page);
      const latencyMs = Math.round(performance.now() - started);

      this.health.recordSuccess(id, latencyMs, ticket);
      answer?.addExtras(page.extras);

      const versions = answer && engine.readAnswer?.(response, ctx);

      if (versions) {
        unread = undefined;
        void answer.follow(versions);
      } else {
        answer?.finish("none");
      }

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
        this.#recordFailure(id, ticket, "blocked", error.message, {
          kind: error.signal.kind,
          pauseMs: error.signal.pauseMs,
          status: blockedStatus,
        });
        return {
          engine: id,
          status: "blocked",
          reason: `blocked (${error.signal.kind})`,
          latencyMs,
        };
      }

      if (error instanceof EngineParseError) {
        this.#recordFailure(id, ticket, "parse", error.message);
        return {
          engine: id,
          status: "parse-error",
          reason: "parser error",
          latencyMs,
        };
      }

      if (signal.aborted || isTimeout(error)) {
        this.#recordFailure(id, ticket, "timeout", errorMessage(error));
        return { engine: id, status: "timeout", reason: "timeout", latencyMs };
      }

      this.#recordFailure(id, ticket, "error", errorMessage(error));
      return {
        engine: id,
        status: "error",
        reason: errorMessage(error).slice(0, 200),
        latencyMs,
      };
    } finally {
      unread?.cancel().catch(() => undefined);
    }
  }

  /**
   * Records a failure and logs a ban it starts. Only the failure or block
   * kind and the HTTP status are logged: error messages and block details
   * can contain URLs or the user's query.
   */
  #recordFailure(
    id: EngineId,
    ticket: AdmissionTicket,
    kind: FailureKind,
    message: string,
    block?: { kind: BlockKind; pauseMs?: number; status?: number },
  ) {
    if (
      !this.health.recordFailure(
        id,
        ticket,
        kind,
        message,
        block?.kind,
        block?.pauseMs,
      )
    )
      return;
    const until = Date.parse(this.health.snapshot(id).bannedUntil ?? "");
    const reason = block ? describeBlock(block.kind, block.status) : kind;
    this.#log(
      "warn",
      `[engines] ${id} suspended on this tab for ${formatDuration(until - this.#now())} (tab ${this.#label}, ${reason})`,
    );
  }
}
