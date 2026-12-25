// Shared contract for AdminSearch's own engine scrapers.
//
// Everything under src/server/engines is framework-agnostic: no Next.js
// imports, relative imports with explicit `.ts` extensions, so the same code
// runs inside the app, in `node --test`, and in the CLI.

import type { EngineId } from "../../lib/search-providers.ts";
import type { parseHtml } from "./html.ts";
import type { EngineSelectors } from "./selectors.ts";

export type { EngineId };

export type SafeSearch = 0 | 1 | 2;

export type TimeRange = "day" | "week" | "month" | "year";

// Numeric page positions can be resumed across instances. Never persist
// a provider's cookies, challenge state or private forms in this map.
export type PageOffsets = Partial<Record<EngineId, number>>;
/** 1-based result pages of engines that are not all at the same page. */
export type PageNumbers = Partial<Record<EngineId, number>>;

export type EngineQuery = {
  offsets?: PageOffsets;
  /** Overrides `page` for single engines, see `MetaSearchResult.nextPages`. */
  pages?: PageNumbers;
  query: string;
  /** 1-based result page. */
  page: number;
  /** BCP 47-ish language tag such as "en", "de-CH", or undefined for auto. */
  language?: string;
  safeSearch: SafeSearch;
  timeRange?: TimeRange;
};

export type EngineHttpRequest = {
  url: string;
  method: "GET" | "POST";
  /** Extra headers on top of the fixed browser profile. */
  headers?: Record<string, string>;
  /**
   * Per-request cookies, merged with (and overriding) the engine's cookie
   * jar. Prefer this over a raw Cookie header.
   */
  cookies?: Record<string, string>;
  /** Form body for POST requests. */
  form?: Record<string, string>;
  /** JSON body for POST requests, instead of `form`. */
  json?: unknown;
  /** Return a redirect as the response; its cookies are kept. */
  keepRedirect?: boolean;
  /**
   * Load `url` in the real-browser lane (see browser.ts) instead of fetching
   * it. The response handed to the engine is the one the page itself gets
   * for its request to the path `capture`.
   */
  browser?: {
    /** Path of the page's own request to capture, for example "/i.js". */
    capture: string;
    /**
     * Query parameters to change on the captured request; the page then
     * repeats it once and that answer is returned (paging, filters).
     */
    refetch?: Record<string, string>;
    /**
     * Hosts of the engine the tab does not load from (thumbnails). Every
     * host outside the engine's own site is refused in any case.
     */
    blockHosts?: string[];
  };
};

export type EngineHttpResponse = {
  status: number;
  /** Final URL after redirects. */
  url: string;
  headers: Headers;
  body: string;
};

export type EngineResult = {
  url: string;
  title: string;
  snippet?: string;
  /** For an image result, url remains the source page. */
  imageUrl?: string;
  thumbnailUrl?: string;
  resolution?: string;
  duration?: string;
  author?: string;
  source?: string;
  views?: string;
  /** ISO 8601 date when the engine shows one. */
  publishedAt?: string;
};

export type ParsedEnginePage = {
  results: EngineResult[];
  suggestions: string[];
  totalResults?: number;
  nextOffset?: number;
  /** False when the engine says there are no further pages. */
  hasMore: boolean;
};

export type BlockKind = "captcha" | "rate-limited" | "forbidden" | "unexpected";

/**
 * Fixed names of the upstream endpoints a block can come from besides the
 * search request itself; the only endpoint information that may be logged.
 */
export const BLOCK_ENDPOINTS = ["challenge", "verify"] as const;
export type BlockEndpoint = (typeof BLOCK_ENDPOINTS)[number];

export type BlockSignal = {
  kind: BlockKind;
  /** Free-form, for diagnostics only: may contain the query. Never log it. */
  detail: string;
  /** HTTP status of the blocked response, when it is not the search page's. */
  status?: number;
  /** The endpoint that was blocked, when it is not the search page. */
  endpoint?: BlockEndpoint;
};

export type PageContext = {
  selectors: EngineSelectors;
  parseHtml?: typeof parseHtml;
};

export type EngineContext<Session> = PageContext & {
  session: Session;
  /**
   * Aborts when this engine's time budget for the query runs out. Work that
   * is shared between queries (a singleflighted challenge solve) should use
   * its own limit instead, so one caller's timeout does not cancel it for
   * everyone.
   */
  signal?: AbortSignal;
  /**
   * Reports a block that `resolve` learned about after it had returned its
   * page, so that it still suspends the engine.
   */
  onLateBlock?: (block: BlockSignal) => void;
  /**
   * Logs how an automated check went, for example "passed, solved in
   * 300 ms". Never pass text from a page or a query.
   */
  onCheck?: (outcome: string) => void;
};

/**
 * One upstream search engine.
 *
 * Session state holds warm-up tokens (DuckDuckGo `vqd`, Startpage `sc`) and
 * pagination data. It lives for the whole process and is shared by all
 * queries, so engines must treat it as a cache: always able to fall back to
 * a cold request when a value is missing or stale.
 */
export type Engine<Session = unknown> = {
  id: EngineId;
  displayName: string;
  /** Weight in reciprocal rank fusion. 1 is neutral. */
  weight: number;
  /** Last result page the engine serves; later pages skip the engine. */
  maxPage?: number;
  createSession(): Session;
  /**
   * Optional warm-up before the first query (for example fetching a form
   * token). Called lazily and cached through the session.
   */
  prepare?(
    query: EngineQuery,
    ctx: EngineContext<Session>,
    fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
  ): Promise<void>;
  buildRequest(
    query: EngineQuery,
    ctx: EngineContext<Session>,
  ): EngineHttpRequest;
  /** Returns a block signal when the response is a challenge or ban page. */
  detectBlock(
    response: EngineHttpResponse,
    ctx: PageContext & { request: EngineHttpRequest },
  ): BlockSignal | null;
  parse(
    html: string,
    query: EngineQuery,
    ctx: EngineContext<Session>,
  ): ParsedEnginePage;
  /**
   * Optional: clear an automated challenge (for example an Anubis
   * proof-of-work the owner chose to allow) after `detectBlock` reported a
   * captcha. Return true when cleared; the request is then retried once.
   * Never used for human CAPTCHAs.
   */
  clearChallenge?(
    response: EngineHttpResponse,
    ctx: EngineContext<Session>,
    fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
    /** The request that got `response`. */
    request: EngineHttpRequest,
  ): Promise<boolean>;
  /**
   * Optional replacement for `parse` when a results page needs follow-up
   * requests before it is usable (for example Brave's cloaked result links).
   * Follow-up requests go through `fetchPage` and count against the same
   * per-engine timeout.
   */
  resolve?(
    html: string,
    query: EngineQuery,
    ctx: EngineContext<Session>,
    fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
  ): Promise<ParsedEnginePage>;
  /** Capture tokens and pagination state from a successful response. */
  updateSession?(
    response: EngineHttpResponse,
    query: EngineQuery,
    ctx: EngineContext<Session>,
    parsed?: ParsedEnginePage,
  ): void;
};

export class EngineBlockedError extends Error {
  readonly engine: EngineId;
  readonly signal: BlockSignal;

  constructor(engine: EngineId, signal: BlockSignal) {
    super(`${engine} blocked: ${signal.kind} (${signal.detail})`);
    this.name = "EngineBlockedError";
    this.engine = engine;
    this.signal = signal;
  }
}

/**
 * Thrown when a page loads fine but the parser finds no result blocks while
 * the page does not look like an honest "no results" page. Canaries and
 * health tracking treat it as a failure, never as an empty result set.
 */
export class EngineParseError extends Error {
  readonly engine: EngineId;

  constructor(engine: EngineId, message: string) {
    super(`${engine} parse error: ${message}`);
    this.name = "EngineParseError";
    this.engine = engine;
  }
}
