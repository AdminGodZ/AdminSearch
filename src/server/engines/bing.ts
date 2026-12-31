// Bing web search (www.bing.com/search), read from the ordinary public
// result page. Images, videos and news live in bing-verticals.ts and are
// re-exported at the bottom.
//
// What live checks (2026-12) showed, and how the engine deals with it:
// - Clients taken for automated get a small stand-in page: the usual layout,
//   but results for a part of the query or for something else ("potato
//   omelette recipe" listed Roblox pages). Repeating the request does not
//   help. Two things avoid it: requests go out as Safari over HTTP/3
//   (safari.ts), and their URLs look like the ones Bing's own pages lead to
//   (bingSearchUrl). Which ones Bing likes changes: `form=QBLH` was fine on
//   2026-12-30 and got the stand-in for all but popular searches a day
//   later, in a real Chrome too. An unrelated first page (relevance.ts) is
//   therefore asked for with the other values of WEB_FORMS as well, and the
//   session keeps the one that worked. If none does, it is a parse failure.
// - The market travels in Bing's own `_EDGE_S` cookie (bingWebCookies).
// - Result links are wrapped as `/ck/a?...&u=a1<base64url>`; the target is
//   decoded locally (bing-shared.ts), never by following the wrapper.
// - Later pages only open with the token (`FPIG`) from the page links of the
//   same search, in the same session; without it Bing sends page 1. `prepare`
//   loads page 1 first when the session holds no token for a search.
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
// - Challenges and bans are reported through `detectBlock` and left alone.
//
// Bing also offers the result list as RSS (`format=rss`). Its feed carries
// a notice limiting use to personal RSS readers and it returned no items
// for a market, so it is not used.

import {
  BING_ORIGIN,
  type BingSession,
  bingAdultFilter,
  bingMarketFor,
  bingOffsetFor,
  bingPageToken,
  bingWebCookies,
  cleanText,
  createBingSession,
  detectBingBlock,
  normalizePage,
  parseBingDate,
  rememberBingOffset,
  rememberBingPageToken,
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
import { isUnrelatedPage } from "./relevance.ts";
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
  bingWebCookies,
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
/**
 * Values of the `form` parameter to search with, best first: the search box
 * above the results, no `form` at all, and the box of the home page.
 */
export const WEB_FORMS = ["QBRE", "", "QBLH"] as const;
/** Follows the results and the page links. The rest can take seconds. */
const RESULTS_END = 'id="b_context"';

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

/**
 * Search URL for a query; `first` is the 1-based offset of the page, `token`
 * the one of the page links and `form` one of WEB_FORMS. Parameters and their
 * order are the ones of Bing's own search box and page links: an `adlt`
 * without the box's `form`, for example, is enough to be taken for an
 * automated client.
 */
export function bingSearchUrl(
  query: EngineQuery,
  first = bingOffsetFor(undefined, query, BING_WEB_PAGE_SIZE),
  now: number = Date.now(),
  token?: string,
  form: string = WEB_FORMS[0],
): string {
  const params = new URLSearchParams({ q: query.query });
  const page = normalizePage(query.page);
  const adultFilter = bingAdultFilter(query.safeSearch);

  if (page === 1 && form) {
    params.set("form", form);
  }

  // Moderate is what Bing does without being told.
  if (adultFilter !== "moderate") {
    params.set("adlt", adultFilter);
  }

  if (query.timeRange) {
    params.set("filters", bingTimeFilter(query.timeRange, now));
  }

  if (page > 1) {
    if (token) {
      params.set("FPIG", token);
    }

    // FORM=PERE, PERE1, PERE2, ...
    params.set("first", String(first));
    params.set("FORM", page === 2 ? "PERE" : `PERE${page - 2}`);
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

/** Results that have nothing to do with the query. */
class UnrelatedPageError extends EngineParseError {}

type BingWebPage = {
  page: ParsedEnginePage;
  /** Page number Bing marks as current in its pagination bar. */
  servedPage?: number;
  /** Page number to `first` offset, from the pagination bar. */
  offsets: Map<number, number>;
  /** Token of the links in the pagination bar. */
  token?: string;
};

function readPagination(
  document: Document,
  ctx: PageContext,
): Pick<BingWebPage, "servedPage" | "offsets" | "token"> {
  const { extra } = ctx.selectors;
  const current = Number(
    elementText(queryOne(document, extra.currentPage ?? DEFAULT_CURRENT_PAGE)),
  );
  const servedPage =
    Number.isSafeInteger(current) && current > 0 ? current : undefined;
  const offsets = new Map<number, number>();
  let token: string | undefined;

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
      token ??= target?.searchParams.get("FPIG") ?? undefined;
    }
  }

  return { servedPage, offsets, token };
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
    throw new UnrelatedPageError(
      "bing",
      `${finalized.length} results that have nothing to do with the query`,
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

function rememberPagination(
  session: BingSession,
  query: EngineQuery,
  parsed: BingWebPage,
) {
  if (parsed.token) {
    rememberBingPageToken(session, query, parsed.token);
  }

  for (const [page, first] of parsed.offsets) {
    rememberBingOffset(session, query, page, first);
  }
}

type FetchPage = (request: EngineHttpRequest) => Promise<EngineHttpResponse>;

async function loadPage(
  query: EngineQuery,
  ctx: EngineContext<BingSession>,
  fetchPage: FetchPage,
) {
  const response = await fetchPage(bingEngine.buildRequest(query, ctx));
  const block = detectBingBlock(response, ctx);

  if (block) {
    throw new EngineBlockedError("bing", block);
  }

  return parseBingWebPage(response.body, query, ctx);
}

/**
 * Parses page 1. One that has nothing to do with the query is loaded again
 * with the other forms, until one gets real results.
 */
async function parseFirstPage(
  html: string,
  query: EngineQuery,
  ctx: EngineContext<BingSession>,
  fetchPage: FetchPage,
) {
  const { session } = ctx;
  const used = session.webForm ?? WEB_FORMS[0];

  try {
    return parseBingWebPage(html, query, ctx);
  } catch (error) {
    if (!(error instanceof UnrelatedPageError)) throw error;

    for (const webForm of WEB_FORMS.filter((form) => form !== used)) {
      try {
        const parsed = await loadPage(
          query,
          { ...ctx, session: { ...session, webForm } },
          fetchPage,
        );
        session.webForm = webForm;
        return parsed;
      } catch (next) {
        if (!(next instanceof UnrelatedPageError)) throw next;
      }
    }

    throw error;
  }
}

export const bingEngine: Engine<BingSession> = {
  id: "bing",
  displayName: "Bing",
  weight: 1,

  createSession: createBingSession,

  /** Loads page 1 for the token that a later page needs. */
  async prepare(query, ctx, fetchPage) {
    if (normalizePage(query.page) === 1 || bingPageToken(ctx.session, query)) {
      return;
    }

    const firstPage = { ...query, page: 1 };
    const response = await fetchPage(bingEngine.buildRequest(firstPage, ctx));
    const block = detectBingBlock(response, ctx);

    if (block) {
      throw new EngineBlockedError("bing", block);
    }

    rememberPagination(
      ctx.session,
      query,
      await parseFirstPage(response.body, firstPage, ctx, fetchPage),
    );
  },

  buildRequest(query: EngineQuery, { session }): EngineHttpRequest {
    return {
      url: bingSearchUrl(
        query,
        bingOffsetFor(session, query, BING_WEB_PAGE_SIZE),
        Date.now(),
        bingPageToken(session, query),
        session?.webForm,
      ),
      method: "GET",
      cookies: bingWebCookies(query),
      safari: { until: RESULTS_END },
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
    let parsed =
      normalizePage(query.page) === 1
        ? await parseFirstPage(html, query, ctx, fetchPage)
        : parseBingWebPage(html, query, ctx);

    if (needsConfirmation(parsed, query)) {
      // Same request once more, now with the cookies Bing just set.
      parsed = await loadPage(query, ctx, fetchPage);

      // Still another page: the requested one does not exist. Its results
      // would repeat a page the caller already has.
      if (
        parsed.servedPage !== undefined &&
        parsed.servedPage !== normalizePage(query.page)
      ) {
        rememberPagination(ctx.session, query, parsed);
        return { results: [], suggestions: [], hasMore: false };
      }
    }

    rememberPagination(ctx.session, query, parsed);
    const nextOffset = parsed.offsets.get(query.page + 1);
    return nextOffset ? { ...parsed.page, nextOffset } : parsed.page;
  },
};

export { bingImages, bingNews, bingVideos } from "./bing-verticals.ts";
