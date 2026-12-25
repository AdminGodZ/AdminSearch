// Native news tabs. Reuse the providers' request preferences and block
// detectors, without inheriting web challenge handlers or link resolvers.
import { LRUCache } from "lru-cache";
import {
  BRAVE_MAX_PAGE,
  type BraveSession,
  braveEngine,
  classifyBraveHref,
  parseBraveDate,
} from "./brave.ts";
import { browserLaneAvailable } from "./browser.ts";
import { duckBrowserPage, duckduckgoEngine, regionFor } from "./duckduckgo.ts";
import { webUrl } from "./fields.ts";
import {
  elementAttr,
  elementText,
  finalizeResults,
  matchesAny,
  normalizeText,
  parseHtml,
  queryAll,
  queryOne,
} from "./html.ts";
import {
  type MojeekSession,
  mojeekEngine,
  normalizeResultUrl,
  parseMojeekDate,
} from "./mojeek.ts";
import { quoteBangs } from "./query.ts";
import {
  detectStartpageBlock,
  type StartpageSession,
  startpageEngine,
} from "./startpage.ts";
import { readPresenter } from "./startpage-presenter.ts";
import {
  type Engine,
  EngineBlockedError,
  type EngineId,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type ParsedEnginePage,
} from "./types.ts";

function webHref(value: unknown, origin?: string) {
  return webUrl(value, origin)?.href;
}

// News feeds often contain highlighted terms and encoded entities.
function feedText(value: unknown) {
  return typeof value === "string" ? elementText(parseHtml(value)) : undefined;
}

const AGE_SECONDS: Record<string, number> = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 604800,
};

/**
 * Publication date as ISO 8601 from an epoch number, an ISO or RFC 2822
 * date, an English date ("Dec 12, 2025", "Fri, 12 Dec 2025") or a short age.
 * A time without a zone keeps only its calendar day.
 */
export function publicationDate(value: unknown): string | undefined {
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value < 1e13
  ) {
    return new Date(value < 1e10 ? value * 1000 : value).toISOString();
  }
  if (typeof value !== "string") return;
  const label = normalizeText(value)?.replace(
    /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? /iu,
    "",
  );
  if (!label) return;
  // The English news cards can give only an age. This is approximate.
  const age = /^(\d{1,5}) (second|minute|hour|day|week)s? ago$/u.exec(
    label.toLowerCase(),
  );
  if (age)
    return new Date(
      Date.now() - Number(age[1]) * AGE_SECONDS[age[2]] * 1000,
    ).toISOString();
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/u.test(label)) {
    // News sources omit the zone. Preserve the calendar date instead of
    // inventing an instant in the deployment region.
    return publicationDate(label.slice(0, 10));
  }
  if (/^\d{4}-\d{2}-\d{2}(?:T[\d:.+-]+Z?)?$/u.test(label)) {
    const date = new Date(label);
    if (
      Number.isFinite(date.getTime()) &&
      new Date(label.slice(0, 10)).getUTCDate() === Number(label.slice(8, 10))
    )
      return date.toISOString();
  }
  const rfc =
    /^(\d{1,2} [a-z]{3} \d{4}) \d{2}:\d{2}(?::\d{2})? (?:GMT|UTC|[+-]\d{4})$/iu.exec(
      label,
    );
  if (rfc) {
    const date = new Date(label);
    return parseMojeekDate(rfc[1]) && Number.isFinite(date.getTime())
      ? date.toISOString()
      : undefined;
  }
  return parseBraveDate(label) ?? parseMojeekDate(label);
}

function finish(
  engine: EngineId,
  stories: EngineResult[],
  hasMore: boolean,
  empty: boolean,
): ParsedEnginePage {
  // Keep enough space for the other engines in the continuation buffer.
  const results = finalizeResults(stories).slice(0, 60);
  if (!results.length && !empty)
    throw new EngineParseError(engine, "No recognizable news results");
  return { results, suggestions: [], hasMore: hasMore && results.length > 0 };
}

const DUCK_HOME = "https://duckduckgo.com/";
const DUCK_NEWS = `${DUCK_HOME}news.js`;
const DUCK_PAGE_SIZE = 30;
type DuckNewsSession = { tokens: LRUCache<string, string> };

function duckKey(query: EngineQuery) {
  return JSON.stringify([
    query.query,
    query.language,
    query.safeSearch,
    query.timeRange,
  ]);
}

function duckSafety(query: EngineQuery) {
  return ["-2", "-1", "1"][query.safeSearch];
}

export const duckduckgoNews: Engine<DuckNewsSession> = {
  id: "duckduckgo",
  displayName: "DuckDuckGo News",
  weight: 1,
  createSession: () => ({
    tokens: new LRUCache({ max: 100, ttl: 5 * 60_000 }),
  }),
  async prepare(query, ctx, fetchPage) {
    // The browser lane loads the search page itself; no token to fetch.
    if (browserLaneAvailable()) return;
    const key = duckKey(query);
    if (ctx.session.tokens.has(key)) return;
    const params = new URLSearchParams({
      q: quoteBangs(query.query),
      iar: "news",
      ia: "news",
    });
    const request = {
      method: "GET" as const,
      url: `${DUCK_HOME}?${params}`,
      cookies: { p: duckSafety(query) },
    };
    const response = await fetchPage(request);
    const block = duckduckgoEngine.detectBlock(response, { ...ctx, request });
    if (block) throw new EngineBlockedError("duckduckgo", block);
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    const token = /\bvqd="([\w-]{1,160})"/u.exec(response.body)?.[1];
    if (!token)
      throw new EngineParseError("duckduckgo", "Missing news query token");
    ctx.session.tokens.set(key, token);
  },
  buildRequest(query, { session }) {
    if (browserLaneAvailable()) {
      const refetch: Record<string, string> = {};
      if (query.page > 1) refetch.s = String((query.page - 1) * DUCK_PAGE_SIZE);
      if (query.timeRange) refetch.df = query.timeRange[0];
      return duckBrowserPage(query, "news", { refetch });
    }
    const vqd = session.tokens.get(duckKey(query));
    if (!vqd)
      throw new EngineParseError("duckduckgo", "Expired news query token");
    const p = duckSafety(query);
    const params = new URLSearchParams({
      q: quoteBangs(query.query),
      l: regionFor(query.language),
      o: "json",
      noamp: "1",
      vqd,
      p,
    });
    // The feed advances by 30 even when it omits some items from a page.
    if (query.page > 1)
      params.set("s", String((query.page - 1) * DUCK_PAGE_SIZE));
    if (query.timeRange) params.set("df", query.timeRange[0]);
    return {
      method: "GET",
      url: `${DUCK_NEWS}?${params}`,
      cookies: { p },
      headers: { referer: DUCK_HOME },
    };
  },
  detectBlock: duckduckgoEngine.detectBlock,
  parse(body, query) {
    let feed: {
      results: Record<string, unknown>[];
      next?: string;
      response_type?: string;
      error?: unknown;
    };
    try {
      feed = JSON.parse(body);
    } catch {
      throw new EngineParseError("duckduckgo", "Invalid news JSON");
    }
    if (
      !Array.isArray(feed?.results) ||
      feed.error ||
      (feed.response_type && feed.response_type !== "news")
    )
      throw new EngineParseError("duckduckgo", "Missing news results");
    const stories: EngineResult[] = [];
    for (const item of feed.results) {
      const url = webHref(item?.url);
      const title = feedText(item?.title);
      if (!url || !title) continue;
      stories.push({
        url,
        title,
        snippet: feedText(item.excerpt),
        source: feedText(item.source),
        thumbnailUrl: webHref(item.image),
        publishedAt: publicationDate(item.date),
      });
    }
    // Never request a URL supplied by a result page.
    const next =
      typeof feed.next === "string" ? URL.parse(feed.next, DUCK_HOME) : null;
    const hasMore =
      next !== null &&
      next.origin + next.pathname === DUCK_NEWS &&
      Number(next.searchParams.get("s")) === query.page * DUCK_PAGE_SIZE;
    return finish("duckduckgo", stories, hasMore, feed.results.length === 0);
  },
};

export const braveNews: Engine<BraveSession> = {
  id: "brave",
  displayName: "Brave News",
  weight: 1,
  maxPage: BRAVE_MAX_PAGE,
  createSession: braveEngine.createSession,
  buildRequest(query, ctx) {
    const request = braveEngine.buildRequest(query, ctx);
    const url = new URL(request.url);
    url.pathname = "/news";
    return { ...request, url: url.href };
  },
  detectBlock: braveEngine.detectBlock,
  clearChallenge: braveEngine.clearChallenge,
  parse(html, query, ctx) {
    const dom = (ctx.parseHtml ?? parseHtml)(html);
    const cards = queryAll(
      dom,
      '.snippet[data-type="news"]:not(.is-ad, [data-ad-id])',
    );
    const stories: EngineResult[] = [];
    for (const card of cards) {
      const link = queryOne(card, [".result-content > a[href]", "a.l1[href]"]);
      const url = webHref(
        classifyBraveHref(elementAttr(link, "href"), ctx.selectors).url,
      );
      const title = elementText(queryOne(card, ".title"));
      if (!url || !title) continue;
      stories.push({
        url,
        title,
        source: elementText(
          queryOne(
            card,
            ".site-name-content > span:first-child:not(.age-header)",
          ),
        ),
        snippet: elementText(queryOne(card, ".description")),
        thumbnailUrl: webHref(
          elementAttr(queryOne(card, ".thumbnail img"), "src"),
        ),
        publishedAt: publicationDate(
          elementText(
            queryOne(card, [".age-snippet", ".age-header > span:last-child"]),
          ),
        ),
      });
    }
    const hasMore =
      query.page < BRAVE_MAX_PAGE && matchesAny(dom, ctx.selectors.nextPage);
    return finish(
      "brave",
      stories,
      hasMore,
      !cards.length && matchesAny(dom, ctx.selectors.noResults),
    );
  },
};

// Which feed Startpage shows depends on the visitor's region.
const STARTPAGE_NEWS_SECTIONS = [
  "news-bing",
  "news-brave",
  "news-opera",
  "news-airfind",
];

/**
 * The Airfind feed links each article through its click counter; the
 * article itself is in `redirectURL`.
 */
function articleUrl(value: unknown) {
  const url = webHref(value);
  if (!url) return;
  const parsed = new URL(url);
  return parsed.hostname === "api.airfind.com"
    ? webHref(parsed.searchParams.get("redirectURL"))
    : url;
}

export const startpageNews: Engine<StartpageSession> = {
  id: "startpage",
  displayName: "Startpage News",
  weight: 1,
  createSession: startpageEngine.createSession,
  // Same warm-up and Anubis handling as the web engine: without them the
  // first proof-of-work page would count as a block.
  prepare: startpageEngine.prepare,
  clearChallenge: startpageEngine.clearChallenge,
  buildRequest(query, ctx) {
    const request = startpageEngine.buildRequest(query, ctx);
    return { ...request, form: { ...request.form, cat: "news" } };
  },
  detectBlock: detectStartpageBlock,

  parse(html) {
    const { sections, hasMore, empty } = readPresenter(html, "News");
    const stories: EngineResult[] = [];
    let hasNewsSection = false;
    let count = 0;
    for (const section of sections) {
      if (!STARTPAGE_NEWS_SECTIONS.includes(section?.display_type)) continue;
      if (!Array.isArray(section.results)) continue;
      hasNewsSection = true;
      for (const item of section.results) {
        if (item?.isSponsored) continue;
        count++;
        const url = articleUrl(item?.clickUrl);
        const title = feedText(item?.title);
        if (
          !url ||
          !title ||
          /(^|\.)startpage\.com$/u.test(new URL(url).hostname)
        )
          continue;
        stories.push({
          url,
          title,
          snippet: feedText(item.description),
          source: feedText(item.source),
          thumbnailUrl: webHref(item.thumbnailUrl, "https://www.startpage.com"),
          publishedAt:
            publicationDate(item.date) ??
            publicationDate(item.publishTime) ??
            publicationDate(item.naturalizedDate),
        });
      }
    }
    return finish(
      "startpage",
      stories,
      hasMore,
      (hasNewsSection || empty) && count === 0,
    );
  },
};

export const mojeekNews: Engine<MojeekSession> = {
  id: "mojeek",
  displayName: "Mojeek News",
  weight: 1,
  createSession: mojeekEngine.createSession,
  buildRequest(query, ctx) {
    const request = mojeekEngine.buildRequest(query, ctx);
    const url = new URL(request.url);
    url.searchParams.set("fmt", "news");
    return { ...request, url: url.href };
  },
  detectBlock: mojeekEngine.detectBlock,
  // Mojeek serves its ALTCHA proof-of-work on the news feed too.
  clearChallenge: mojeekEngine.clearChallenge,
  parse(html, _query, ctx) {
    const dom = (ctx.parseHtml ?? parseHtml)(html);
    const cards = queryAll(
      dom,
      ":is(.news-results article, .news-search-result .single-article, .news article, .results-standard > article, .news-results > ul > li:has(h2)):not(.ad, .sponsored, [data-ad])",
    );
    const stories: EngineResult[] = [];
    for (const card of cards) {
      const link = queryOne(card, "h2 a[href], h3 a[href]");
      const url = webHref(normalizeResultUrl(elementAttr(link, "href")));
      const title = elementText(link);
      if (!url || !title) continue;
      const date = queryOne(card, ["time", ".mdate", ".date"]);
      const img = queryOne(card, "img");
      stories.push({
        url,
        title,
        snippet: elementText(queryOne(card, "p.s")),
        source: elementText(queryOne(card, [".source", ".src", "p.i"]))
          ?.replace(/^Source:\s*/iu, "")
          .split(" • ")[0],
        thumbnailUrl: webHref(
          elementAttr(img, "data-src") ?? elementAttr(img, "src"),
          "https://www.mojeek.com",
        ),
        publishedAt: publicationDate(
          elementAttr(date, "datetime") ?? elementText(date),
        ),
      });
    }
    const empty =
      !cards.length &&
      (matchesAny(dom, ctx.selectors.noResults) ||
        matchesAny(dom, [
          ".no-results",
          '.result-col > p:contains("No news")',
        ]));
    return finish(
      "mojeek",
      stories,
      matchesAny(dom, ctx.selectors.nextPage),
      empty,
    );
  },
};
