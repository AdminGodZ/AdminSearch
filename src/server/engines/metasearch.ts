// Fans a query out to the selected engines in parallel, merges what comes
// back, and shields upstreams with a result cache (stale-while-revalidate),
// singleflight for identical in-flight queries, and per-engine health.
// Engine-wide bans and opt-in cookies live in an EngineSharedState that the
// app hands to every tab's MetaSearch.

import { LRUCache } from "lru-cache";

import { EngineSharedState } from "./engine-state.ts";
import { EngineHealth, type FailureKind } from "./health.ts";
import { createPageParser } from "./html.ts";
import {
  acceptLanguageFor,
  type EngineFetchOptions,
  engineFetch,
} from "./http.ts";
import { type MergedResult, mergeRankedLists } from "./merge.ts";
import { type EngineSelectors, getEngineSelectors } from "./selectors.ts";
import {
  BLOCK_ENDPOINTS,
  type BlockKind,
  type BlockSignal,
  type Engine,
  EngineBlockedError,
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
 */
const SETTLE_STEPS = [
  { afterMs: 0, engines: 3 },
  { afterMs: 600, engines: 2 },
  { afterMs: 1_200, engines: 1 },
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
  hasMore: boolean;
  nextEngines: EngineId[];
  /**
   * The page each of `nextEngines` continues with. An engine that was late
   * stays on its page, so its results are added later instead of being lost.
   */
  nextPages: PageNumbers;
  nextOffsets?: PageOffsets;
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
  /** Process-wide state shared by every tab; a private one by default. */
  shared?: EngineSharedState;
  fetch?: FetchFn;
  selectors?: (engine: EngineId) => EngineSelectors;
  engineTimeoutMs?: number;
  cacheEntries?: number;
  now?: () => number;
  /** Receives ban and recovery lines; console by default. */
  log?: (level: "warn" | "info", line: string) => void;
};

type CacheEntry = {
  value: MetaSearchResult;
  storedAt: number;
  freshForMs: number;
};

type EngineOutcome = EngineRun & { page?: ParsedEnginePage };
type RunOptions = Pick<MetaSearchOptions, "bypassCache" | "settle">;

function pageFor(query: EngineQuery, engine: EngineId) {
  return query.pages?.[engine] ?? query.page;
}

function createCacheKey(query: EngineQuery, engines: EngineId[]) {
  return JSON.stringify([
    // Only trimmed: engines receive internal whitespace as typed, so two
    // spaces in an exact phrase are a different upstream request.
    query.query.trim(),
    query.language ?? "",
    query.safeSearch,
    query.timeRange ?? "",
    [...engines]
      .sort()
      .map((id) => [id, pageFor(query, id), query.offsets?.[id] ?? null]),
  ]);
}

/**
 * What a ban log line says about a block: its kind, the HTTP status and a
 * fixed endpoint name, each checked against a closed set. A block's free-form
 * detail is never logged: adapters may put a path or the query into it.
 */
function describeBlock(kind: BlockKind, signal?: BlockSignal) {
  const status = signal?.status;
  const endpoint = signal?.endpoint;
  const parts: string[] = [kind];

  if (
    typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
  ) {
    parts[0] = `${kind}: HTTP ${status}`;
  }

  if (endpoint && (BLOCK_ENDPOINTS as readonly string[]).includes(endpoint)) {
    parts.push(`${endpoint} endpoint`);
  }

  return parts.join(", ");
}

/**
 * Ends a run whose engine was banned engine-wide after the run was
 * admitted: nothing more is sent and nothing more is recorded.
 */
class EngineSuspendedError extends Error {
  constructor(engine: EngineId) {
    super(`${engine} suspended engine-wide during the run`);
    this.name = "EngineSuspendedError";
  }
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
 * of them ended. Runs that are not done by then count as late.
 */
async function settleRuns(
  runs: { id: EngineId; outcome: EngineOutcome | Promise<EngineOutcome> }[],
): Promise<EngineOutcome[]> {
  const started = performance.now();
  const done = new Map<EngineId, EngineOutcome>();
  const settled = Promise.withResolvers<void>();
  let required = Number.POSITIVE_INFINITY;
  const check = () => {
    let answers = 0;
    for (const outcome of done.values()) {
      if (outcome.page?.results.length) answers += 1;
    }
    if (done.size === runs.length || answers >= required) settled.resolve();
  };

  for (const { id, outcome } of runs) {
    if (outcome instanceof Promise) {
      outcome.then((value) => {
        done.set(id, value);
        check();
      }, settled.reject);
    } else {
      done.set(id, outcome);
    }
  }

  const timers = SETTLE_STEPS.map(({ afterMs, engines }) => {
    const relax = () => {
      required = engines;
      check();
    };
    if (afterMs > 0) return setTimeout(relax, afterMs);
    relax();
    return undefined;
  });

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
  readonly #providerFlights = new Map<string, Promise<EngineOutcome>>();
  readonly #recentPages: LRUCache<
    string,
    { outcome: EngineOutcome; fetchedAt: number }
  >;
  readonly #cache: LRUCache<string, CacheEntry>;
  readonly #fetch: FetchFn;
  readonly #selectors: (engine: EngineId) => EngineSelectors;
  readonly #engineTimeoutMs: number;
  readonly #now: () => number;
  readonly #label: string;
  readonly #shared: EngineSharedState;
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
    this.#shared = config.shared ?? new EngineSharedState({ now: this.#now });
    this.health = new EngineHealth(this.#now, this.#shared.blocks);
    this.#fetch = config.fetch ?? engineFetch;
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
  #selectEngines(query: EngineQuery, requested?: EngineId[]): EngineId[] {
    const ids = (requested ?? this.engineIds).filter(
      (id, index, all) =>
        this.#engines.has(id) &&
        all.indexOf(id) === index &&
        pageFor(query, id) <=
          (this.#engines.get(id)?.maxPage ?? Number.POSITIVE_INFINITY),
    );

    return ids.sort((a, b) => this.health.rank(b) - this.health.rank(a));
  }

  async search(
    query: EngineQuery,
    options: MetaSearchOptions = {},
  ): Promise<MetaSearchResult> {
    options.signal?.throwIfAborted();
    const started = this.#now();
    const engines = this.#selectEngines(query, options.engines);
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
    cacheKey: string,
    query: EngineQuery,
    engines: EngineId[],
    { bypassCache = false, settle = false }: RunOptions,
  ): Promise<MetaSearchResult> {
    const started = this.#now();
    const counter = { requests: 0 };
    let oldest = started;
    const requests = engines.map((id) => {
      const key = createCacheKey(query, [id]);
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
      if (reserved.has(id)) {
        outcome = { engine: id, status: "busy", reason: "local capacity" };
      } else if (recent) {
        oldest = Math.min(oldest, recent.fetchedAt);
        outcome = { ...recent.outcome, latencyMs: 0 };
      } else {
        const engineQuery = { ...query, page: pageFor(query, id) };
        outcome = this.#sharedEngineRun(key, id, engineQuery, counter);
      }
      return { id, outcome };
    });
    const outcomes = settle
      ? await settleRuns(runs)
      : await Promise.all(runs.map(({ outcome }) => outcome));
    const succeeded = outcomes.filter((outcome) => outcome.page);
    const results = this.#merge(succeeded);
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
      hasMore: nextEngines.length > 0,
      nextEngines,
      nextPages,
      nextOffsets: Object.keys(nextOffsets).length ? nextOffsets : undefined,
      engines: outcomes.map(({ page: _page, ...run }) => run),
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
  ) {
    const pending = this.#providerFlights.get(key);
    if (pending) return pending;
    const fetchedAt = this.#now();
    const promise = this.#runEngine(id, query, counter)
      .then((outcome) => {
        if (outcome.page) {
          this.#recentPages.set(key, { outcome, fetchedAt });
        } else {
          this.#recentPages.delete(key);
        }
        return outcome;
      })
      .finally(() => this.#providerFlights.delete(key));
    this.#providerFlights.set(key, promise);
    return promise;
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

    // The first request of a process waits briefly for a stored ban or
    // verification cookie.
    const hydration = this.#shared.ready(id);
    if (hydration) await hydration;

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
    const signal = AbortSignal.timeout(this.#engineTimeoutMs);
    // An engine-wide ban that starts while this run is between requests
    // stops it: every request sent during a ban extends the ban. The
    // transport checks again right before each request it sends, redirect
    // hops included.
    let suspended = false;
    const ensureAdmitted = () => {
      if (
        suspended ||
        this.health.blocks.get(id).epoch !== ticket.sharedEpoch
      ) {
        suspended = true;
        throw new EngineSuspendedError(id);
      }
    };
    const fetchOptions: EngineFetchOptions = {
      acceptLanguage: acceptLanguageFor(query.language),
      signal,
      timeoutMs: this.#engineTimeoutMs,
      checkAdmission: ensureAdmitted,
    };
    const fetchPage = (request: EngineHttpRequest) => {
      signal.throwIfAborted();
      ensureAdmitted();
      counter.requests += 1;
      return raceSignal(this.#fetch(id, request, fetchOptions), signal);
    };
    // Warm-ups and challenge solves may be shared between concurrent queries
    // (singleflight inside the engine), so their requests get their own
    // deadline instead of the initiating query's; every caller still waits
    // no longer than its own budget.
    const sharedFetchPage = async (request: EngineHttpRequest) => {
      ensureAdmitted();
      counter.requests += 1;
      return this.#fetch(id, request, {
        ...fetchOptions,
        signal: AbortSignal.timeout(SHARED_WORK_TIMEOUT_MS),
      });
    };
    // Shared work can outlive this run's deadline; cookies it earns are
    // persisted when it settles, not only by a later run. A block it
    // receives still reaches the engine-wide breaker after this run timed
    // out: it is recorded once the run has recorded its own failure, and
    // the breaker's epoch makes sure only the first report bans.
    let ended = false;
    const lateBlocks: BlockSignal[] = [];
    const persistAfter = <T>(work: T) => {
      if (work instanceof Promise) {
        const persist = () => this.#shared.saveCookies(id);
        work.then(persist, (error: unknown) => {
          persist();
          if (!(error instanceof EngineBlockedError)) return;
          if (ended) this.#recordLateBlock(id, ticket, error.signal);
          else lateBlocks.push(error.signal);
        });
      }
      return work;
    };
    let blockedStatus: number | undefined;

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
          this.#recordFailure(
            id,
            ticket,
            "blocked",
            block.detail,
            block.kind,
            block,
          ),
        onCheck: (outcome: string) =>
          this.#log(
            "info",
            `[engines] ${id}: automated check ${outcome} (tab ${this.#label})`,
          ),
      };
      await raceSignal(
        Promise.resolve(
          persistAfter(engine.prepare?.(query, ctx, sharedFetchPage)),
        ),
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
          persistAfter(
            engine.clearChallenge(response, ctx, sharedFetchPage, request),
          ),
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
      // An engine may swallow a refused follow-up request (Brave's link
      // resolution does); the run still ends as suspended.
      if (suspended) throw new EngineSuspendedError(id);
      engine.updateSession?.(response, query, ctx, page);
      const latencyMs = Math.round(performance.now() - started);

      if (this.health.recordSuccess(id, latencyMs, ticket)) {
        this.#log(
          "info",
          `[engines] ${id}: engine-wide ban lifted by a successful probe (tab ${this.#label})`,
        );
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

      if (suspended || error instanceof EngineSuspendedError) {
        // The ban already covers this run: record nothing, hold no probe.
        this.health.release(id, ticket);
        return { engine: id, status: "skipped", reason: SUSPENDED_REASON };
      }

      if (error instanceof EngineBlockedError) {
        this.#recordFailure(
          id,
          ticket,
          "blocked",
          error.message,
          error.signal.kind,
          {
            ...error.signal,
            status: error.signal.status ?? blockedStatus,
          },
        );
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
      ended = true;
      for (const late of lateBlocks) this.#recordLateBlock(id, ticket, late);
      this.#shared.saveCookies(id);
    }
  }

  /**
   * Records and logs a network block that shared work received, unless a
   * ban since this run's admission (its own included) already covers it.
   */
  #recordLateBlock(
    id: EngineId,
    ticket: Parameters<EngineHealth["recordNetworkBlock"]>[1],
    signal: BlockSignal,
  ) {
    if (!this.health.recordNetworkBlock(id, ticket, signal.kind)) return;
    this.#logBan(
      id,
      true,
      this.health.blocks.get(id).bannedUntil,
      describeBlock(signal.kind, signal),
    );
  }

  #logBan(id: EngineId, engineWide: boolean, until: number, reason: string) {
    this.#log(
      "warn",
      `[engines] ${id} suspended ${engineWide ? "on every tab" : "on this tab"} for ${formatDuration(until - this.#now())} (tab ${this.#label}, ${reason})`,
    );
  }

  /**
   * Records a failure and logs a ban it starts. Only the failure or block
   * kind, the HTTP status and a fixed endpoint name are logged: error
   * messages and block details can contain URLs or the user's query.
   */
  #recordFailure(
    id: EngineId,
    ticket: Parameters<EngineHealth["recordFailure"]>[1],
    kind: FailureKind,
    message: string,
    blockKind?: BlockKind,
    signal?: BlockSignal,
  ) {
    const blocks = this.health.blocks;
    const epoch = blocks.get(id).epoch;
    const applied = this.health.recordFailure(
      id,
      ticket,
      kind,
      message,
      blockKind,
    );

    if (applied) {
      const engineWide = blocks.get(id).epoch !== epoch;
      const until = engineWide
        ? blocks.get(id).bannedUntil
        : Date.parse(this.health.snapshot(id).bannedUntil ?? "");
      const reason =
        kind !== "blocked"
          ? kind
          : describeBlock(blockKind ?? "unexpected", signal);
      this.#logBan(id, engineWide, until, reason);
    }
  }
}
