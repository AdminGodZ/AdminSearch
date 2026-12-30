// Bing images, videos and news, read from the fragments Bing's own result
// pages load while scrolling (images/async, videos/asyncv2,
// news/infinitescrollajax). They share the web engine's market cookies,
// `adlt` safe-search parameter and block detection, and need no warm-up.
//
// Metadata is only emitted when Bing states it and it validates: URLs must
// be absolute http(s), durations clock-shaped, view counts numeric, dates
// parseable (see parseBingDate). Anything doubtful is left out.

import { confirmBingAccess, prepareBingAccess } from "./bing-access.ts";
import { isUnrelatedPage } from "./bing-relevance.ts";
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
  isOlderThanYear,
  normalizePage,
  parseBingDate,
  readJsonAttribute,
  rememberBingOffset,
  TIME_RANGE_MINUTES,
} from "./bing-shared.ts";
import { webUrl } from "./fields.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  parseHtml,
  queryAll,
  queryOne,
} from "./html.ts";
import {
  type Engine,
  EngineBlockedError,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type PageContext,
  type ParsedEnginePage,
  type TimeRange,
} from "./types.ts";

const MAX_TITLE = 400;
const MAX_SNIPPET = 500;
const MAX_LABEL = 120;
// Leaves room for other engines in a merged page.
const MAX_RESULTS = 60;

/** Bing's own batch sizes; the fallback step when no offset is known. */
const BING_IMAGE_BATCH = 35;
const BING_VIDEO_BATCH = 30;
const BING_NEWS_BATCH = 10;
/** Bing's news page stops loading further batches after this many. */
export const BING_NEWS_MAX_PAGE = 20;

const EXPLICIT_THUMBNAIL_HOST = /(?:^|\.)explicit\.bing\.net$/iu;
const DEFAULT_IMAGE_GRID = "#mmComponent_images_1, .dgControl";
const DEFAULT_IMAGE_CARD = "a.iusc[m]";
const DEFAULT_VIDEO_GRID = ".dg_b[end]";
const DEFAULT_VIDEO_CARD = ".mc_vtvc[mmeta]";
const DEFAULT_NEWS_CARD = ".newsitem[url], .news-card[data-url]";

function documentOf(html: string, ctx: PageContext): Document {
  return (ctx.parseHtml ?? parseHtml)(html);
}

/** Rejects a filler page about something else. */
function assertRelated(
  query: EngineQuery,
  page: ParsedEnginePage,
  limit?: number,
) {
  if (isUnrelatedPage(query.query, page.results, limit)) {
    throw new EngineParseError(
      "bing",
      `${page.results.length} results that have nothing to do with the query`,
    );
  }
}

function dedupe(results: EngineResult[], key: (r: EngineResult) => string) {
  const seen = new Set<string>();

  return results.filter((result) => {
    const id = key(result);

    if (seen.has(id)) {
      return false;
    }

    seen.add(id);
    return true;
  });
}

/**
 * A fragment without a single card is only an honest empty result when it
 * has nothing else to say either. Markup we do not recognize is a parser
 * failure, never an empty result set.
 */
function finish(
  results: EngineResult[],
  hasMore: boolean,
  recognizedEmpty: boolean,
  what: string,
): ParsedEnginePage {
  if (results.length === 0 && !recognizedEmpty) {
    throw new EngineParseError("bing", `no recognizable ${what} results`);
  }

  return {
    results: results.slice(0, MAX_RESULTS),
    suggestions: [],
    hasMore: results.length > 0 && hasMore,
  };
}

function withFilters(
  params: URLSearchParams,
  query: EngineQuery,
  filter: string | undefined,
  form?: string,
) {
  if (filter) {
    params.set("qft", filter);

    if (form) {
      params.set("form", form);
    }
  }

  params.set("adlt", bingAdultFilter(query.safeSearch));
}

// --- Images ------------------------------------------------------------------

// The scroll endpoint sometimes sends only its empty image bootstrap,
// even for a query where the main results page contains pictures. Only
// recognize this specific response, never an arbitrary script-only page.
const MAX_EMPTY_FRAGMENT_LENGTH = 16_384;
function isEmptyImageFragment(html: string, document: Document) {
  return (
    html.length < MAX_EMPTY_FRAGMENT_LENGTH &&
    html.includes("Multimedia:ImageResultsBOPPA") &&
    /classList\.add\(["']b_rdy["']\)/u.test(html) &&
    !queryOne(
      document,
      ".dgControl, a.iusc, #dg_nr, form, iframe, input, img, noscript",
    )
  );
}

/**
 * Parses one image batch. Returns the page and the offset Bing names for
 * the next batch.
 */
export function parseBingImages(
  html: string,
  query: EngineQuery,
  ctx: PageContext,
): { page: ParsedEnginePage; nextFirst?: number } {
  const document = documentOf(html, ctx);
  const { extra } = ctx.selectors;
  // The first grid holds the results; later ones are related-search strips.
  const grid = queryOne(document, extra.imageGrid ?? DEFAULT_IMAGE_GRID);
  const cards = grid
    ? queryAll(grid, extra.imageCard ?? DEFAULT_IMAGE_CARD)
    : [];
  const results: EngineResult[] = [];
  let filtered = 0;

  for (const card of cards) {
    const meta = readJsonAttribute(card.attribs.m);
    const source = webUrl(meta?.purl);
    const image = webUrl(meta?.murl);

    if (!source || !image) {
      continue;
    }

    const thumbnail = webUrl(meta?.turl);

    // Bing serves previews it rates as possibly explicit from a separate
    // host. Under strict filtering such a card is left out.
    if (
      query.safeSearch === 2 &&
      thumbnail &&
      EXPLICIT_THUMBNAIL_HOST.test(thumbnail.hostname)
    ) {
      filtered += 1;
      continue;
    }

    const result: EngineResult = {
      url: source.href,
      imageUrl: image.href,
      title: cleanText(meta?.t, MAX_TITLE) ?? source.hostname,
    };
    const detail = URL.parse(card.attribs.href ?? "", BING_ORIGIN);
    const width = Number(detail?.searchParams.get("expw"));
    const height = Number(detail?.searchParams.get("exph"));

    if (thumbnail) {
      result.thumbnailUrl = thumbnail.href;
    }

    if ([width, height].every((n) => Number.isInteger(n) && n > 0)) {
      result.resolution = `${width} × ${height}`;
    }

    results.push(result);
  }

  const next = URL.parse(
    elementAttr(grid, "data-nexturl") ?? "",
    BING_ORIGIN,
  )?.searchParams.get("first");
  const nextFirst = /^\d{1,6}$/u.test(next ?? "") ? Number(next) : undefined;

  return {
    page: finish(
      dedupe(results, (result) => result.imageUrl ?? result.url),
      nextFirst !== undefined,
      // Every card filtered out, an empty grid, or no markup at all.
      cards.length === 0
        ? grid !== null ||
            !html.trim() ||
            queryOne(document, "#dg_nr") !== null ||
            isEmptyImageFragment(html, document)
        : filtered === cards.length,
      "image",
    ),
    nextFirst,
  };
}

export const bingImages: Engine<BingSession> = {
  id: "bing",
  displayName: "Bing Images",
  weight: 1,
  createSession: createBingSession,

  async prepare(_query, { session, onCheck }, fetchPage) {
    prepareBingAccess(session.access, fetchPage, onCheck);
  },

  buildRequest(query, { session }) {
    const params = new URLSearchParams({
      q: query.query,
      async: "1",
      first: String(bingOffsetFor(session, query, BING_IMAGE_BATCH)),
      count: String(BING_IMAGE_BATCH),
    });

    withFilters(
      params,
      query,
      query.timeRange &&
        `+filterui:age-lt${TIME_RANGE_MINUTES[query.timeRange]}`,
    );

    return {
      method: "GET",
      url: `${BING_ORIGIN}/images/async?${params.toString()}`,
      cookies: bingCookies(query, session.access),
    };
  },

  detectBlock: detectBingBlock,

  async resolve(html, query, ctx, fetchPage) {
    if (
      normalizePage(query.page) === 1 &&
      html.length < MAX_EMPTY_FRAGMENT_LENGTH &&
      isEmptyImageFragment(html, documentOf(html, ctx))
    ) {
      // Confirm only the first batch. Do not repeat a failed request, drop
      // the user's filters or retry a refusal. This shares the run deadline.
      const original = bingImages.buildRequest(query, ctx);
      const url = new URL(original.url);
      url.pathname = "/images/search";
      for (const key of ["async", "first", "count"])
        url.searchParams.delete(key);
      const response = await fetchPage({ ...original, url: url.href });
      const block = detectBingBlock(response, ctx);
      if (block) throw new EngineBlockedError("bing", block);
      return bingImages.parse(response.body, query, ctx);
    }
    return bingImages.parse(html, query, ctx);
  },

  parse(html, query, ctx) {
    const { page, nextFirst } = parseBingImages(html, query, ctx);
    assertRelated(query, page);
    return nextFirst ? { ...page, nextOffset: nextFirst } : page;
  },

  updateSession(response, query, ctx, parsed) {
    confirmBingAccess(ctx.session.access, parsed?.results.length ?? 0);
    const nextFirst = parsed
      ? parsed.nextOffset
      : parseBingImages(response.body, query, ctx).nextFirst;

    if (nextFirst !== undefined) {
      rememberBingOffset(
        ctx.session,
        query,
        normalizePage(query.page) + 1,
        nextFirst,
      );
    }
  },
};

// --- Videos ------------------------------------------------------------------

/** "13:59:10", "3:05", "0:57" as shown; anything else is dropped. */
export function normalizeBingDuration(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const match = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})$/u.exec(value.trim());

  if (!match) {
    return undefined;
  }

  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);

  if (seconds > 59 || (match[1] !== undefined && minutes > 59)) {
    return undefined;
  }

  if (hours === 0 && minutes === 0 && seconds === 0) {
    return undefined;
  }

  const ss = String(seconds).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}`
    : `${minutes}:${ss}`;
}

// "B" counts only in English: in Turkish it stands for a thousand.
const VIEW_SCALE: Record<string, number> = {
  k: 1e3,
  tsd: 1e3,
  m: 1e6,
  mio: 1e6,
  b: 1e9,
};

/**
 * View count as a string of digits. An exact label ("761 views", "1,234
 * views", "1.234 Aufrufe") is kept exactly. Bing's short forms ("1.4M
 * views", "1,3K visualizaciones", "5,7Tsd. Aufrufe") are expanded to the
 * precision shown (1400000). Other wordings are left out.
 */
export function parseBingViews(label: string | undefined): string | undefined {
  const text = label?.trim() ?? "";
  const short =
    /^(\d{1,3}(?:[.,]\d{1,2})?)(?:(K|M|B(?= views?$))|(Tsd|Mio)\.) \p{L}+$/iu.exec(
      text,
    );

  if (short) {
    const count = Math.round(
      Number(short[1].replace(",", ".")) *
        VIEW_SCALE[(short[2] ?? short[3]).toLowerCase()],
    );
    return Number.isSafeInteger(count) ? String(count) : undefined;
  }

  const exact = /^(\d{1,3}(?:[.,'’   ]\d{3})+|\d{1,15}) \p{L}[\p{L}.]*$/u.exec(
    text,
  );

  return exact ? exact[1].replace(/\D/gu, "") : undefined;
}

/** Result for one card; "filtered" when safe search leaves it out. */
function videoResult(
  card: Element,
  query: EngineQuery,
  now: number,
): EngineResult | "filtered" | undefined {
  const meta = readJsonAttribute(card.attribs.mmeta);
  const hover = readJsonAttribute(
    queryOne(card, ".vrhdata[vrhm]")?.attribs.vrhm,
  );

  // Bing flags thumbnails it considers adult; with any filtering on, such a
  // card is left out rather than shown.
  if (query.safeSearch > 0 && hover?.IsAdultThumb === true) {
    return "filtered";
  }

  const url = webUrl(meta?.pgurl) ?? webUrl(meta?.murl) ?? webUrl(hover?.pgurl);
  const title =
    cleanText(queryOne(card, ".mc_vtvc_title")?.attribs.title, MAX_TITLE) ??
    cleanText(hover?.vt, MAX_TITLE);

  if (!url || !title) {
    return undefined;
  }

  const result: EngineResult = { url: url.href, title };
  const thumbnail =
    webUrl(queryOne(card, "img[data-src-hq]")?.attribs["data-src-hq"]) ??
    webUrl(meta?.turl);
  const duration =
    normalizeBingDuration(hover?.du) ??
    normalizeBingDuration(elementText(queryOne(card, ".mc_bc_rc.items")));
  const channel = queryOne(card, ".mc_vtvc_meta_row_channel");
  const author = cleanText(elementText(channel), MAX_LABEL);
  // The platform name is the unlabelled span next to the channel.
  const platform = channel?.parent
    ? queryAll(channel.parent, "span").find(
        (span) => span !== channel && !span.attribs.class,
      )
    : undefined;
  const source = cleanText(elementText(platform), MAX_LABEL);
  const views = parseBingViews(elementText(queryOne(card, ".meta_vc_content")));
  const publishedAt = parseBingDate(
    elementText(queryOne(card, ".meta_pd_content")),
    { market: bingMarketFor(query.language)?.market, now },
  );

  if (thumbnail) result.thumbnailUrl = thumbnail.href;
  if (publishedAt) result.publishedAt = publishedAt;
  if (author) result.author = author;
  if (duration) result.duration = duration;
  if (source) result.source = source;
  if (views) result.views = views;

  return result;
}

/**
 * Parses one video batch. `nextFirst` is the offset after the last card of
 * this batch, as Bing numbers them.
 */
export function parseBingVideos(
  html: string,
  query: EngineQuery,
  ctx: PageContext,
  now: number = Date.now(),
): { page: ParsedEnginePage; nextFirst?: number } {
  const document = documentOf(html, ctx);
  const { extra } = ctx.selectors;
  const cards = queryAll(document, extra.videoCard ?? DEFAULT_VIDEO_CARD);
  const results: EngineResult[] = [];
  let filtered = 0;

  for (const card of cards) {
    const result = videoResult(card, query, now);

    if (result === "filtered") {
      filtered += 1;
    } else if (result) {
      results.push(result);
    }
  }

  const grid = queryOne(document, extra.videoGrid ?? DEFAULT_VIDEO_GRID);
  const end = Number(elementAttr(grid, "end"));
  const nextFirst =
    cards.length > 0 && Number.isSafeInteger(end) && end >= 0
      ? end + 2
      : undefined;

  return {
    page: finish(
      dedupe(results, (result) => result.url),
      true,
      // Every card filtered out, an empty grid, or no markup at all.
      cards.length === 0
        ? grid !== null || !html.trim()
        : filtered === cards.length,
      "video",
    ),
    nextFirst,
  };
}

export const bingVideos: Engine<BingSession> = {
  id: "bing",
  displayName: "Bing Videos",
  weight: 1,
  createSession: createBingSession,

  async prepare(_query, { session, onCheck }, fetchPage) {
    prepareBingAccess(session.access, fetchPage, onCheck);
  },

  buildRequest(query, { session }) {
    const params = new URLSearchParams({
      q: query.query,
      async: "content",
      first: String(bingOffsetFor(session, query, BING_VIDEO_BATCH)),
      count: String(BING_IMAGE_BATCH),
    });

    withFilters(
      params,
      query,
      query.timeRange &&
        `+filterui:videoage-lt${TIME_RANGE_MINUTES[query.timeRange]}`,
      "VRFLTR",
    );

    return {
      method: "GET",
      url: `${BING_ORIGIN}/videos/asyncv2?${params.toString()}`,
      cookies: bingCookies(query, session.access),
    };
  },

  detectBlock: detectBingBlock,

  parse(html, query, ctx) {
    const { page, nextFirst } = parseBingVideos(html, query, ctx);
    // Bing translates the query for videos, so real titles may use other
    // words. Only a page without a single mention is certain to be filler.
    assertRelated(query, page, 0);
    return nextFirst ? { ...page, nextOffset: nextFirst } : page;
  },

  updateSession(response, query, ctx, parsed) {
    confirmBingAccess(ctx.session.access, parsed?.results.length ?? 0);
    const nextFirst = parsed
      ? parsed.nextOffset
      : parseBingVideos(response.body, query, ctx).nextFirst;

    if (nextFirst !== undefined) {
      rememberBingOffset(
        ctx.session,
        query,
        normalizePage(query.page) + 1,
        nextFirst,
      );
    }
  },
};

// --- News --------------------------------------------------------------------

// Bing News offers the past hour, 24 hours, 7 days and 30 days. There is no
// yearly filter; a year is sent unfiltered rather than narrowed to a month,
// and parseBingNews leaves the older stories out.
const NEWS_INTERVAL: Partial<Record<TimeRange, string>> = {
  day: "7",
  week: "8",
  month: "9",
};

export function parseBingNews(
  html: string,
  query: EngineQuery,
  ctx: PageContext,
  now: number = Date.now(),
): ParsedEnginePage {
  // Bing answers a query without news, and the batch after the last one,
  // with an empty body.
  if (!html.trim()) {
    return { results: [], suggestions: [], hasMore: false };
  }

  const document = documentOf(html, ctx);
  const cards = queryAll(
    document,
    ctx.selectors.extra.newsCard ?? DEFAULT_NEWS_CARD,
  );
  const market = bingMarketFor(query.language)?.market;
  const results: EngineResult[] = [];
  let outdated = 0;

  for (const card of cards) {
    const link = queryOne(card, "a.title[href]");
    const url =
      webUrl(card.attribs.url) ??
      webUrl(card.attribs["data-url"]) ??
      webUrl(link?.attribs.href);
    const title =
      cleanText(card.attribs["data-title"], MAX_TITLE) ??
      cleanText(elementText(link), MAX_TITLE);

    // Links back into Bing (topic pages, its article viewer) are not stories.
    if (!url || !title || /(?:^|\.)bing\.com$/iu.test(url.hostname)) {
      continue;
    }

    const label = queryOne(card, ".source span[aria-label]")?.attribs[
      "aria-label"
    ];

    if (query.timeRange === "year" && isOlderThanYear(label, { market, now })) {
      outdated += 1;
      continue;
    }

    const result: EngineResult = { url: url.href, title };
    const body = queryOne(card, ".snippet");
    const snippet =
      cleanText(body?.attribs.title, MAX_SNIPPET) ??
      cleanText(elementText(body), MAX_SNIPPET);
    const source =
      cleanText(card.attribs["data-author"], MAX_LABEL) ??
      cleanText(link?.attribs["data-author"], MAX_LABEL);
    const publishedAt = parseBingDate(label, { market, now });
    // Lazy images carry a data: placeholder in src.
    const image = queryOne(card, "a.imagelink img, .image img");
    const thumbnail =
      webUrl(image?.attribs["data-src-hq"], BING_ORIGIN) ??
      webUrl(image?.attribs["data-src"], BING_ORIGIN) ??
      webUrl(image?.attribs.src, BING_ORIGIN);

    if (snippet && snippet !== title) result.snippet = snippet;
    if (source) result.source = source;
    if (publishedAt) result.publishedAt = publishedAt;
    if (thumbnail) result.thumbnailUrl = thumbnail.href;

    results.push(result);
  }

  return finish(
    dedupe(results, (result) => result.url),
    true,
    outdated > 0,
    "news",
  );
}

export const bingNews: Engine<undefined> = {
  id: "bing",
  displayName: "Bing News",
  weight: 1,
  maxPage: BING_NEWS_MAX_PAGE,
  createSession: () => undefined,

  buildRequest(query) {
    const page = normalizePage(query.page);
    const params = new URLSearchParams({
      q: query.query,
      InfiniteScroll: "1",
      first: String((page - 1) * BING_NEWS_BATCH + 1),
      SFX: String(page - 1),
    });
    const interval = query.timeRange && NEWS_INTERVAL[query.timeRange];

    withFilters(params, query, interval && `interval="${interval}"`, "PTFTNR");

    return {
      method: "GET",
      url: `${BING_ORIGIN}/news/infinitescrollajax?${params.toString()}`,
      cookies: bingCookies(query),
    };
  },

  detectBlock: detectBingBlock,

  parse(html, query, ctx) {
    return parseBingNews(html, query, ctx);
  },
};
