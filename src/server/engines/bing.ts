// Bing web search (www.bing.com/search), read from the ordinary public
// result page. Images, videos and news live in bing-verticals.ts and are
// re-exported at the bottom.
//
// What live checks (2026-12) showed, and how the engine deals with it:
// - Market and interface language travel in Bing's own `_EDGE_CD` and
//   `_EDGE_S` cookies. The `mkt` URL parameter returned an empty page.
// - Result links are wrapped as `/ck/a?...&u=a1<base64url>`; the target is
//   decoded locally (bing-shared.ts), never by following the wrapper.
// - Pages have no fixed size. The offset of each page (`first`) is read from
//   the pagination bar of the previous page and kept in the session; a cold
//   page N falls back to (N - 1) * 10 + 1.
// - A client without Bing's session cookies does not always get the page it
//   asked for: a first request with a market sometimes comes back as "There
//   are no results", and a first request for page N comes back as page 1.
//   The same request repeated on the then established session is answered
//   correctly. `resolve` therefore confirms an empty or wrong page with one
//   repeat of the same request before trusting it. That is the only retry;
//   if the repeat disagrees too, the page is reported as empty.
// - Automated clients often get no results for ordinary queries, or a
//   normal-looking page about something else ("potato omelette recipe"
//   listed Roblox pages). Repeating the request does not help. A page that
//   mentions none of the query's words is a parse failure.
// - Challenges and bans are reported through `detectBlock` and left alone.
//
// Bing also offers the result list as RSS (`format=rss`). Its feed carries
// a notice limiting use to personal RSS readers and it returned no items
// for a market, so it is not used.

import {
  BING_ORIGIN,
  type BingSession,
  bingAdultFilter,
  bingCookies,
  bingMarketFor,
  bingOffsetFor,
  cleanText,
  createBingSession,
  detectBingBlock,
  normalizePage,
  parseBingDate,
  rememberBingOffset,
  unwrapBingUrl,
} from "./bing-shared.ts";
import {
  type Document,
  elementAttr,
  elementText,
  extractResultBlocks,
  extractSuggestions,
  finalizeResults,
  matchesAny,
  normalizeText,
  parseHtml,
  queryAll,
  queryOne,
} from "./html.ts";
import {
  type Engine,
  EngineBlockedError,
  type EngineContext,
  type EngineHttpRequest,
  type EngineHttpResponse,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type PageContext,
  type ParsedEnginePage,
  type TimeRange,
} from "./types.ts";

export {
  bingAdultFilter,
  bingCookies,
  bingMarketFor,
  detectBingBlock,
  parseBingDate,
  unwrapBingUrl,
} from "./bing-shared.ts";

/** Fallback page size when the real offset of a page is not known. */
export const BING_WEB_PAGE_SIZE = 10;
const MAX_TITLE = 400;
const MAX_SNIPPET = 500;
const MAX_SUGGESTIONS = 8;
const DEFAULT_CORRECTION = ".sp_requery";
const DEFAULT_RESULTS_COUNT = "#b_tween_searchResults .sb_count, .sb_count";
const DEFAULT_CURRENT_PAGE = ".b_pag a.sb_pagS";
const DEFAULT_PAGE_LINK = '.b_pag a[href*="first="]';
const DEFAULT_SNIPPET_TRIM = "a.b_algoReadMore";

const TIME_FILTER: Record<Exclude<TimeRange, "year">, string> = {
  day: "ez1",
  week: "ez2",
  month: "ez3",
};

/**
 * Value of Bing's `filters` parameter for a time range. Bing has presets
 * for day, week and month; a year is a custom range in days since 1970.
 */
export function bingTimeFilter(range: TimeRange, now: number = Date.now()) {
  if (range !== "year") {
    return `ex1:"${TIME_FILTER[range]}"`;
  }

  const today = Math.floor(now / 86_400_000);
  return `ex1:"ez5_${today - 365}_${today}"`;
}

/** Search URL for a query; `first` is the 1-based offset of the page. */
export function bingSearchUrl(
  query: EngineQuery,
  first = bingOffsetFor(undefined, query, BING_WEB_PAGE_SIZE),
  now: number = Date.now(),
): string {
  const params = new URLSearchParams({ q: query.query });
  const page = normalizePage(query.page);

  // Mirrors Bing's own pagination links: no offset on the first page, then
  // FORM=PERE, PERE1, PERE2, ...
  if (page > 1) {
    params.set("first", String(first));
    params.set("FORM", page === 2 ? "PERE" : `PERE${page - 2}`);
  }

  params.set("adlt", bingAdultFilter(query.safeSearch));

  if (query.timeRange) {
    params.set("filters", bingTimeFilter(query.timeRange, now));
  }

  return `${BING_ORIGIN}/search?${params.toString()}`;
}

/** Total from "419,000 results" or "11-24 of 1,020,000 results". */
export function parseTotalResults(text: string | undefined) {
  const numbers = (text ?? "").match(/\d{1,3}(?:[.,'’   ]\d{3})+|\d+/gu);
  const last = numbers?.at(-1)?.replace(/\D/gu, "");
  const total = last ? Number(last) : Number.NaN;
  return Number.isSafeInteger(total) ? total : undefined;
}

type BingWebPage = {
  page: ParsedEnginePage;
  /** Page number Bing marks as current in its pagination bar. */
  servedPage?: number;
  /** Page number to `first` offset, from the pagination bar. */
  offsets: Map<number, number>;
};

function readPagination(
  document: Document,
  ctx: PageContext,
): Pick<BingWebPage, "servedPage" | "offsets"> {
  const { extra } = ctx.selectors;
  const current = Number(
    elementText(queryOne(document, extra.currentPage ?? DEFAULT_CURRENT_PAGE)),
  );
  const servedPage =
    Number.isSafeInteger(current) && current > 0 ? current : undefined;
  const offsets = new Map<number, number>();

  for (const link of queryAll(document, extra.pageLink ?? DEFAULT_PAGE_LINK)) {
    const target = URL.parse(elementAttr(link, "href") ?? "", BING_ORIGIN);
    const first = Number(target?.searchParams.get("first"));
    const label = elementText(link) ?? "";
    // Numbered links name their page; "Next" is the page after this one.
    const page = /^\d{1,4}$/u.test(label)
      ? Number(label)
      : /(?:^|\s)sb_pagN(?:\s|$)/u.test(link.attribs.class ?? "") && servedPage
        ? servedPage + 1
        : undefined;

    if (page && page > 1 && Number.isSafeInteger(first) && first > 1) {
      offsets.set(page, first);
    }
  }

  return { servedPage, offsets };
}

const PLAIN_LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  ı: "i",
};

/** Lowercase text without accents; "ü" and "ue" become the same. */
function foldText(text: string) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøłđðı]/gu, (letter) => PLAIN_LETTERS[letter] ?? letter)
    .replace(/([aou])e/gu, "$1");
}

// Words that say nothing about the topic. Unrelated pages often repeat one of
// them: "how does a refrigerator work" listed dictionary entries for "does".
const FILLER_WORDS = new Set(
  [
    "does have that this what when where which with from your should",
    "eine einen einer nicht sind wird kann oder welche warum wann",
    "dans pour avec quel quelle comment como para donde cuando come dove",
  ].flatMap((line) => line.split(" ").map(foldText)),
);

/** Fewer results than this say too little about a page. */
const MIN_RESULTS_TO_JUDGE = 3;

/**
 * True when no result mentions any of the query's words of four letters or
 * more. Only their first five letters count, so that inflected and misspelled
 * words still match, and separators do not ("rtx5090" is "RTX 5090"). Queries
 * in scripts that do not separate words with spaces are never judged.
 */
export function isUnrelatedPage(query: string, results: EngineResult[]) {
  const words = (
    foldText(query)
      // Operators ("site:example.org") and excluded words.
      .replace(/(?<=^|\s)(?:-|\p{L}+:)\S+/gu, " ")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter(
    (word) =>
      word.length >= 4 && /\p{L}/u.test(word) && !FILLER_WORDS.has(word),
  );

  if (
    results.length < MIN_RESULTS_TO_JUDGE ||
    words.length === 0 ||
    !words.every((word) =>
      /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]+$/u.test(
        word,
      ),
    )
  ) {
    return false;
  }

  const stems = words.map((word) => word.slice(0, 5));

  return !results.some((result) => {
    const text = foldText(
      `${result.title} ${result.snippet ?? ""} ${result.url}`,
    ).replace(/[^\p{L}\p{N}]+/gu, "");
    return stems.some((stem) => text.includes(stem));
  });
}

/**
 * Parses a result page without touching the session. `now` only matters
 * for relative date labels.
 */
export function parseBingWebPage(
  html: string,
  query: EngineQuery,
  ctx: PageContext,
  now: number = Date.now(),
): BingWebPage {
  const { selectors } = ctx;
  const document = (ctx.parseHtml ?? parseHtml)(html);
  const blocks = extractResultBlocks(document, selectors);
  const market = bingMarketFor(query.language)?.market;
  const results: EngineResult[] = [];

  for (const raw of blocks) {
    const url = unwrapBingUrl(raw.url);
    const title = cleanText(raw.title, MAX_TITLE);

    if (!url || !title) {
      continue;
    }

    const result: EngineResult = { url, title };
    const date = normalizeText(raw.date);
    let snippet = normalizeText(raw.snippet);

    // "Jul 23, 2025 · Rust is ..." repeats the date in front of the text.
    if (date && snippet?.startsWith(date)) {
      snippet = snippet.slice(date.length).replace(/^\s*[·•|–—-]\s*/u, "");
    }

    // A truncated caption ends in a "Read more" link to the same page.
    const more = elementText(
      queryOne(raw.block, selectors.extra.snippetTrim ?? DEFAULT_SNIPPET_TRIM),
    );

    if (more && snippet?.endsWith(more)) {
      snippet = snippet.slice(0, -more.length);
    }

    const cleaned = cleanText(snippet, MAX_SNIPPET);
    const publishedAt = parseBingDate(date, { market, now });

    if (cleaned && cleaned !== title) {
      result.snippet = cleaned;
    }

    if (publishedAt) {
      result.publishedAt = publishedAt;
    }

    results.push(result);
  }

  const finalized = finalizeResults(results);
  const empty = matchesAny(document, selectors.noResults);

  // Result blocks that yield nothing mean broken selectors, whatever
  // no-results text the page also contains.
  if (finalized.length === 0 && blocks.length > 0) {
    throw new EngineParseError(
      "bing",
      `${blocks.length} result blocks but none had a usable title and URL`,
    );
  }

  if (finalized.length === 0 && !empty) {
    throw new EngineParseError(
      "bing",
      "no result blocks and no no-results marker",
    );
  }

  // A corrected spelling explains why the typed words are missing.
  if (
    isUnrelatedPage(query.query, finalized) &&
    !matchesAny(document, selectors.extra.correction ?? DEFAULT_CORRECTION)
  ) {
    throw new EngineParseError(
      "bing",
      `none of ${finalized.length} results mentions the query`,
    );
  }

  const page: ParsedEnginePage = {
    results: finalized,
    suggestions: extractSuggestions(document, selectors)
      .map((suggestion) => cleanText(suggestion, 200))
      .filter(
        (suggestion): suggestion is string =>
          Boolean(suggestion) && suggestion !== query.query.trim(),
      )
      .slice(0, MAX_SUGGESTIONS),
    hasMore: finalized.length > 0 && matchesAny(document, selectors.nextPage),
  };
  const totalResults = parseTotalResults(
    elementText(
      queryOne(document, selectors.extra.resultsCount ?? DEFAULT_RESULTS_COUNT),
    ),
  );

  if (finalized.length === 0) {
    page.totalResults = 0;
  } else if (totalResults !== undefined) {
    page.totalResults = totalResults;
  }

  return { page, ...readPagination(document, ctx) };
}

/**
 * True when a page cannot be trusted as it is: it is empty, or Bing served
 * a different page than the one requested.
 */
export function needsConfirmation(parsed: BingWebPage, query: EngineQuery) {
  return (
    parsed.page.results.length === 0 ||
    (parsed.servedPage !== undefined &&
      parsed.servedPage !== normalizePage(query.page))
  );
}

function rememberOffsets(
  session: BingSession,
  query: EngineQuery,
  parsed: BingWebPage,
) {
  for (const [page, first] of parsed.offsets) {
    rememberBingOffset(session, query, page, first);
  }
}

type FetchPage = (request: EngineHttpRequest) => Promise<EngineHttpResponse>;

export const bingEngine: Engine<BingSession> = {
  id: "bing",
  displayName: "Bing",
  weight: 1,

  createSession: createBingSession,

  buildRequest(query: EngineQuery, { session }): EngineHttpRequest {
    return {
      url: bingSearchUrl(
        query,
        bingOffsetFor(session, query, BING_WEB_PAGE_SIZE),
      ),
      method: "GET",
      cookies: bingCookies(query),
    };
  },

  detectBlock: detectBingBlock,

  parse(html, query, ctx): ParsedEnginePage {
    return parseBingWebPage(html, query, ctx).page;
  },

  async resolve(
    html: string,
    query: EngineQuery,
    ctx: EngineContext<BingSession>,
    fetchPage: FetchPage,
  ): Promise<ParsedEnginePage> {
    let parsed = parseBingWebPage(html, query, ctx);

    if (needsConfirmation(parsed, query)) {
      // Same request once more, now with the cookies Bing just set.
      const request = bingEngine.buildRequest(query, ctx);
      const response = await fetchPage(request);
      const block = detectBingBlock(response, ctx);

      if (block) {
        throw new EngineBlockedError("bing", block);
      }

      parsed = parseBingWebPage(response.body, query, ctx);

      // Still another page: the requested one does not exist. Its results
      // would repeat a page the caller already has.
      if (
        parsed.servedPage !== undefined &&
        parsed.servedPage !== normalizePage(query.page)
      ) {
        rememberOffsets(ctx.session, query, parsed);
        return { results: [], suggestions: [], hasMore: false };
      }
    }

    rememberOffsets(ctx.session, query, parsed);
    const nextOffset = parsed.offsets.get(query.page + 1);
    return nextOffset ? { ...parsed.page, nextOffset } : parsed.page;
  },
};

export { bingImages, bingNews, bingVideos } from "./bing-verticals.ts";
