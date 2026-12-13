// Native video search.
//
// DuckDuckGo, Brave and Startpage expose video-specific results.
// Mojeek uses video links from its own web index.
// Video metadata (author, duration, source, views) is only set when the
// engine states it. `source` names the platform that hosts the video, never
// the engine's own upstream (DDG reports "Bing" as provider; that is not
// where the video lives).

import { LRUCache } from "lru-cache";
import { BRAVE_MAX_PAGE, braveCookies, detectBraveBlock } from "./brave.ts";
import { browserLaneAvailable } from "./browser.ts";
import { duckBrowserPage, parseResultDate, regionFor } from "./duckduckgo.ts";
import { normalizeText } from "./html.ts";
import { acceptLanguageFor } from "./http.ts";
import { type MojeekSession, mojeekEngine } from "./mojeek.ts";
import { type StartpageSession, startpageEngine } from "./startpage.ts";
import { readPresenter } from "./startpage-presenter.ts";
import {
  type BlockSignal,
  type Engine,
  EngineBlockedError,
  type EngineHttpResponse,
  type EngineId,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type ParsedEnginePage,
} from "./types.ts";

export type VideoResult = EngineResult;

const MAX_RESULTS = 60;
const MAX_TITLE = 400;
const MAX_SNIPPET = 500;
const MAX_LABEL = 120;

// --- Field helpers ---------------------------------------------------------

/** Absolute http(s) URL without credentials, else undefined. */
export function webUrl(value: unknown): URL | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 4096) return;
  const url = URL.parse(value.startsWith("//") ? `https:${value}` : value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    return;
  return url;
}

function text(value: unknown, max: number) {
  if (typeof value !== "string") return;
  const normalized = normalizeText(value);
  if (!normalized) return;
  return normalized.length > max
    ? `${normalized.slice(0, max - 1).trimEnd()}…`
    : normalized;
}

/**
 * Normalizes "01:09:13", "3:53", "00:46" or ISO 8601 "PT1H2M3S" to
 * "1:09:13" / "3:53" / "0:46". Anything else is dropped.
 */
export function normalizeDuration(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const raw = value.trim();
  let h = 0;
  let m: number;
  let s: number;
  const clock = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})$/u.exec(raw);
  const iso = /^PT(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:(\d{1,5})S)?$/iu.exec(raw);
  if (clock) {
    h = Number(clock[1] ?? 0);
    m = Number(clock[2]);
    s = Number(clock[3]);
    if (m > 59 && clock[1] !== undefined) return;
  } else if (iso && (iso[1] || iso[2] || iso[3])) {
    const total =
      Number(iso[1] ?? 0) * 3600 +
      Number(iso[2] ?? 0) * 60 +
      Number(iso[3] ?? 0);
    h = Math.floor(total / 3600);
    m = Math.floor((total % 3600) / 60);
    s = total % 60;
  } else {
    return;
  }
  if (s > 59) return;
  // "75:10" (minutes past an hour) becomes "1:15:10".
  h += Math.floor(m / 60);
  m %= 60;
  if (h === 0 && m === 0 && s === 0) return;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Non-negative integer view count as a string. */
export function normalizeViews(value: unknown): string | undefined {
  const count =
    typeof value === "string" && /^\d+$/u.test(value.trim())
      ? Number(value)
      : value;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? String(count)
    : undefined;
}

type VideoFields = {
  url: unknown;
  title: unknown;
  snippet?: unknown;
  thumbnail?: unknown;
  publishedAt?: string;
  author?: unknown;
  duration?: unknown;
  source?: unknown;
  views?: unknown;
};

function toVideo(fields: VideoFields): VideoResult | undefined {
  const url = webUrl(fields.url);
  const title = text(fields.title, MAX_TITLE);
  if (!url || !title) return;
  const result: VideoResult = { url: url.href, title };
  const snippet = text(fields.snippet, MAX_SNIPPET);
  const thumbnail = webUrl(fields.thumbnail);
  const author = text(fields.author, MAX_LABEL);
  const source = text(fields.source, MAX_LABEL);
  const duration = normalizeDuration(fields.duration);
  const views = normalizeViews(fields.views);
  if (snippet && snippet !== title) result.snippet = snippet;
  if (thumbnail) result.thumbnailUrl = thumbnail.href;
  if (fields.publishedAt) result.publishedAt = fields.publishedAt;
  if (author) result.author = author;
  if (duration) result.duration = duration;
  if (source) result.source = source;
  if (views) result.views = views;
  return result;
}

function dedupe(results: VideoResult[]) {
  const seen = new Set<string>();
  return results.filter((result) => {
    if (seen.has(result.url)) return false;
    seen.add(result.url);
    return true;
  });
}

function finish(
  engine: EngineId,
  results: VideoResult[],
  hasMore: boolean,
  empty: boolean,
): ParsedEnginePage {
  const unique = dedupe(results).slice(0, MAX_RESULTS);
  if (!unique.length && !empty)
    throw new EngineParseError(engine, "No recognizable video results");
  return {
    results: unique,
    suggestions: [],
    hasMore: unique.length > 0 && hasMore,
  };
}

// --- Known video pages -----------------------------------------------------

export type VideoPage = {
  /** Canonical watch URL. */
  url: string;
  /** Platform display name. */
  source: string;
  /** Thumbnail derivable from the video id (YouTube only). */
  thumbnailUrl?: string;
};

const YOUTUBE_ID = /^[\w-]{11}$/u;

function youtube(id: string | null | undefined): VideoPage | undefined {
  if (!id || !YOUTUBE_ID.test(id)) return;
  return {
    url: `https://www.youtube.com/watch?v=${id}`,
    source: "YouTube",
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  };
}

/**
 * Returns the canonical page when `value` is a single video on a known
 * platform (not a channel, playlist, search or embed page), else undefined.
 * Used to filter generic web results; never fetches anything.
 */
export function recognizeVideoPage(value: unknown): VideoPage | undefined {
  const url = webUrl(value);
  if (!url) return;
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./u, "");
  const segments = url.pathname.split("/").filter(Boolean);
  const [first, second, third] = segments;
  switch (host) {
    case "youtube.com":
      if (url.pathname === "/watch") return youtube(url.searchParams.get("v"));
      if ((first === "shorts" || first === "live") && segments.length === 2)
        return youtube(second);
      return;
    case "youtu.be":
      return segments.length === 1 ? youtube(first) : undefined;
    case "vimeo.com": {
      const id =
        segments.length === 1
          ? first
          : first === "channels" && segments.length === 3
            ? third
            : undefined;
      return id && /^\d{4,12}$/u.test(id)
        ? { url: `https://vimeo.com/${id}`, source: "Vimeo" }
        : undefined;
    }
    case "dailymotion.com":
    case "dai.ly": {
      const id = host === "dai.ly" ? first : first === "video" ? second : "";
      return id && /^[a-z0-9]{5,12}$/iu.test(id) && segments.length <= 2
        ? {
            url: `https://www.dailymotion.com/video/${id}`,
            source: "Dailymotion",
          }
        : undefined;
    }
    case "twitch.tv":
      return first === "videos" && /^\d{5,15}$/u.test(second ?? "")
        ? { url: `https://www.twitch.tv/videos/${second}`, source: "Twitch" }
        : undefined;
    case "ted.com":
      return first === "talks" &&
        segments.length === 2 &&
        /^[\w-]{3,200}$/u.test(second ?? "")
        ? { url: `https://www.ted.com/talks/${second}`, source: "TED" }
        : undefined;
    case "rumble.com":
      return segments.length === 1 &&
        /^v[a-z0-9]{3,12}-[\w.-]*\.html$/iu.test(first)
        ? { url: `https://rumble.com/${first}`, source: "Rumble" }
        : undefined;
    case "bilibili.com":
      return first === "video" &&
        /^(?:BV[\w]{10}|av\d{1,12})$/u.test(second ?? "")
        ? {
            url: `https://www.bilibili.com/video/${second}`,
            source: "Bilibili",
          }
        : undefined;
    case "tiktok.com":
      return segments.length === 3 &&
        /^@[\w.-]{1,40}$/u.test(first) &&
        second === "video" &&
        /^\d{10,25}$/u.test(third ?? "")
        ? {
            url: `https://www.tiktok.com/${first}/video/${third}`,
            source: "TikTok",
          }
        : undefined;
    case "odysee.com":
      return segments.length === 2 &&
        first.startsWith("@") &&
        !second.startsWith("$")
        ? { url: `https://odysee.com${url.pathname}`, source: "Odysee" }
        : undefined;
    default:
      return;
  }
}

const VIDEO_WORD = /\b(?:videos?|clips?|vlogs?|trailers?)\b/iu;

/** The query sent to a general web index: asks for videos explicitly. */
export function videoWebQuery(query: string) {
  const trimmed = query.trim();
  return VIDEO_WORD.test(trimmed) ? trimmed : `${trimmed} video`;
}

/** Strips a trailing " - YouTube" style platform suffix from a page title. */
function stripPlatformSuffix(title: string, source: string | undefined) {
  if (!source) return title;
  const suffix = new RegExp(
    `\\s+[-–—|]\\s+${source.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`,
    "iu",
  );
  return title.replace(suffix, "") || title;
}

/**
 * Keeps the recognizable video pages of a parsed web results page. Web
 * pages that hold no videos are an honest empty answer, not a parse error.
 */
export function filterVideoPages(page: ParsedEnginePage): ParsedEnginePage {
  const results: VideoResult[] = [];
  for (const result of page.results) {
    const video = recognizeVideoPage(result.url);
    if (!video) continue;
    const entry = toVideo({
      url: video.url,
      title: stripPlatformSuffix(result.title, video.source),
      snippet: result.snippet,
      thumbnail: video.thumbnailUrl,
      publishedAt: result.publishedAt,
      source: video.source,
    });
    if (entry) results.push(entry);
  }
  const unique = dedupe(results);
  return {
    results: unique,
    suggestions: page.suggestions,
    hasMore: unique.length > 0 && page.hasMore,
  };
}

// --- DuckDuckGo (v.js) -----------------------------------------------------

const DDG_TIME: Record<NonNullable<EngineQuery["timeRange"]>, string> = {
  day: "d",
  week: "w",
  month: "m",
  // DDG's video filter stops at a month; a year is filtered after parsing.
  year: "",
};
const DDG_SAFE = ["-2", "-1", "1"] as const;
const YEAR_MS = 366 * 86_400_000;

export type DuckVideoSession = {
  /** vqd query tokens keyed by query and region. */
  tokens: LRUCache<string, string>;
  /** `s` offsets from the previous page's `next`, keyed by query and page. */
  offsets: LRUCache<string, string>;
};

function duckTokenKey(query: EngineQuery) {
  return JSON.stringify([query.query, regionFor(query.language)]);
}

function duckPageKey(query: EngineQuery, page: number) {
  return JSON.stringify([
    query.query,
    regionFor(query.language),
    query.safeSearch,
    query.timeRange ?? "",
    page,
  ]);
}

function duckBlock(response: EngineHttpResponse): BlockSignal | null {
  const { status, body } = response;
  if (status === 429) return { kind: "rate-limited", detail: "HTTP 429" };
  // An unknown or expired vqd answers 403 as well.
  if (status === 403) return { kind: "forbidden", detail: "HTTP 403" };
  if (
    status === 202 ||
    /<form\b[^>]*\b(?:id|action)=["'][^"']*(?:challenge|anomaly)/iu.test(body)
  )
    return { kind: "captcha", detail: "Video search challenge" };
  if (status !== 200) return { kind: "unexpected", detail: `HTTP ${status}` };
  return null;
}

function page(query: EngineQuery) {
  return Math.max(1, Math.trunc(query.page) || 1);
}

export const duckduckgoVideos: Engine<DuckVideoSession> = {
  id: "duckduckgo",
  displayName: "DuckDuckGo Videos",
  weight: 1,
  createSession: () => ({
    tokens: new LRUCache({ max: 200, ttl: 5 * 60_000 }),
    offsets: new LRUCache({ max: 500, ttl: 5 * 60_000 }),
  }),
  async prepare(query, { session }, fetchPage) {
    // The browser lane loads the search page itself; no token to fetch.
    if (browserLaneAvailable()) return;
    const key = duckTokenKey(query);
    if (session.tokens.has(key)) return;
    const params = new URLSearchParams({
      q: query.query,
      iax: "videos",
      ia: "videos",
    });
    const response = await fetchPage({
      method: "GET",
      url: `https://duckduckgo.com/?${params}`,
      headers: { "accept-language": acceptLanguageFor(query.language) },
    });
    const block = duckBlock(response);
    if (block) throw new EngineBlockedError("duckduckgo", block);
    const token = /\bvqd=["']([\w-]{1,160})["']/u.exec(response.body)?.[1];
    if (!token)
      throw new EngineParseError("duckduckgo", "Missing video query token");
    session.tokens.set(key, token);
  },
  buildRequest(query, { session }) {
    if (browserLaneAvailable()) {
      const n = page(query);
      const refetch: Record<string, string> = {};
      if (n > 1)
        refetch.s = String(
          query.offsets?.duckduckgo ??
            session.offsets.get(duckPageKey(query, n)) ??
            (n - 1) * 60,
        );
      if (query.timeRange)
        refetch.f = `publishedAfter:${DDG_TIME[query.timeRange]},,,`;
      return duckBrowserPage(query, "videos", { refetch });
    }
    const vqd = session.tokens.get(duckTokenKey(query));
    if (!vqd)
      throw new EngineParseError("duckduckgo", "Expired video query token");
    const p = DDG_SAFE[query.safeSearch] ?? "-1";
    const time = query.timeRange ? DDG_TIME[query.timeRange] : "";
    const params = new URLSearchParams({
      l: regionFor(query.language),
      o: "json",
      q: query.query,
      vqd,
      f: `${time ? `publishedAfter:${time}` : ""},,,`,
      p,
    });
    const n = page(query);
    if (n > 1)
      params.set(
        "s",
        String(
          query.offsets?.duckduckgo ??
            session.offsets.get(duckPageKey(query, n)) ??
            (n - 1) * 60,
        ),
      );
    return {
      method: "GET",
      url: `https://duckduckgo.com/v.js?${params}`,
      cookies: { p },
      headers: {
        "accept-language": acceptLanguageFor(query.language),
        referer: "https://duckduckgo.com/",
      },
    };
  },
  detectBlock: duckBlock,
  parse(body, query, ctx) {
    let payload: { results?: unknown; next?: unknown };
    try {
      payload = JSON.parse(body);
    } catch {
      throw new EngineParseError("duckduckgo", "Invalid video response");
    }
    if (!Array.isArray(payload?.results))
      throw new EngineParseError("duckduckgo", "Missing video results");
    const since = query.timeRange === "year" ? Date.now() - YEAR_MS : undefined;
    const results: VideoResult[] = [];
    for (const item of payload.results.slice(0, 100)) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const publishedAt =
        typeof row.published === "string"
          ? parseResultDate(row.published)
          : undefined;
      if (
        since !== undefined &&
        !(publishedAt && Date.parse(publishedAt) >= since)
      )
        continue;
      const images = (row.images ?? {}) as Record<string, unknown>;
      const statistics = (row.statistics ?? {}) as Record<string, unknown>;
      const video = toVideo({
        url: row.content,
        title: row.title,
        snippet: row.description,
        thumbnail: images.medium || images.large || images.small,
        publishedAt,
        author: row.uploader,
        duration: row.duration,
        source: row.publisher,
        views: statistics.viewCount,
      });
      if (video) results.push(video);
    }
    const next =
      typeof payload.next === "string"
        ? new URLSearchParams(payload.next.split("?")[1] ?? "").get("s")
        : null;
    const nextOffset =
      next && /^\d{1,5}$/u.test(next) ? Number(next) : undefined;
    if (nextOffset && ctx?.session)
      ctx.session.offsets.set(
        duckPageKey(query, page(query) + 1),
        String(nextOffset),
      );
    const parsed = finish(
      "duckduckgo",
      results,
      Boolean(nextOffset),
      payload.results.length === 0 || since !== undefined,
    );
    return nextOffset ? { ...parsed, nextOffset } : parsed;
  },
};

// --- Brave (/videos) -------------------------------------------------------

/**
 * Index just past the `]` closing the array whose `[` is at `open`, scanning
 * a JS object literal while skipping string contents. -1 when unbalanced.
 */
function closingBracket(source: string, open: number) {
  let depth = 0;
  let quote = "";
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Top-level `{...}` items of an array literal body. */
function topLevelObjects(list: string) {
  const items: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] !== "{") continue;
    const end = closingBracket(list, i);
    if (end < 0) break;
    items.push(list.slice(i, end));
    i = end - 1;
  }
  return items;
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;

// Brave serializes page data as JS object literals. Only quoted string and
// number fields are read (via JSON.parse); the page is never executed.
function stringField(row: string, pattern: RegExp) {
  const value = pattern.exec(row)?.[1];
  if (!value || value === "null") return;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "string" ? parsed : undefined;
  } catch {
    return;
  }
}

const BRAVE_FIELDS = {
  title: new RegExp(`^\\{title:(${STRING}),url:`, "u"),
  url: new RegExp(`^\\{title:${STRING},url:(${STRING})`, "u"),
  description: new RegExp(`,description:(${STRING})`, "u"),
  pageAge: new RegExp(`,page_age:(${STRING})`, "u"),
  duration: new RegExp(`,video:\\{duration:(${STRING}|null)`, "u"),
  views: /,video:\{duration:(?:"(?:[^"\\]|\\.)*"|null),views:(\d{1,15}),/u,
  creator: new RegExp(
    `,video:\\{duration:[^{}]*?,creator:(${STRING}|null)`,
    "u",
  ),
  publisher: new RegExp(
    `,video:\\{duration:[^{}]*?,publisher:(${STRING}|null)`,
    "u",
  ),
  thumbnail: new RegExp(`,thumbnail:\\{src:(${STRING})`, "u"),
  original: new RegExp(
    `,thumbnail:\\{src:${STRING}[^{}]*?,original:(${STRING})`,
    "u",
  ),
};

export const braveVideos: Engine<undefined> = {
  id: "brave",
  displayName: "Brave Videos",
  weight: 1,
  maxPage: BRAVE_MAX_PAGE,
  createSession: () => undefined,
  buildRequest(query) {
    const params = new URLSearchParams({ q: query.query });
    const n = Math.min(page(query), BRAVE_MAX_PAGE);
    if (n > 1) {
      params.set("offset", String(n - 1));
      params.set("spellcheck", "0");
    }
    if (query.timeRange)
      params.set(
        "tf",
        { day: "pd", week: "pw", month: "pm", year: "py" }[query.timeRange],
      );
    return {
      method: "GET",
      url: `https://search.brave.com/videos?${params}`,
      headers: {
        "accept-language": acceptLanguageFor(query.language),
        referer: "https://search.brave.com/",
      },
      cookies: braveCookies(query),
    };
  },
  detectBlock: (response) => detectBraveBlock(response),
  parse(html, query) {
    const marker = html.indexOf(',type:"videos",');
    const open = marker < 0 ? -1 : html.indexOf("results:[", marker);
    const start = open < 0 ? -1 : open + "results:".length;
    const end = start < 0 ? -1 : closingBracket(html, start);
    if (end < 0) throw new EngineParseError("brave", "Missing video list");
    const header = html.slice(
      Math.max(0, html.lastIndexOf("response:{", marker)),
      marker,
    );
    const hasMore = /more_results_available:true\b/u.test(header);
    const rows = topLevelObjects(html.slice(start + 1, end - 1));
    const results: VideoResult[] = [];
    for (const row of rows) {
      if (query.safeSearch === 2 && !row.includes(",family_friendly:true,"))
        continue;
      const source = stringField(row, BRAVE_FIELDS.publisher);
      const title = stringField(row, BRAVE_FIELDS.title);
      const video = toVideo({
        url: stringField(row, BRAVE_FIELDS.url),
        title: title && stripPlatformSuffix(title, source),
        snippet: stringField(row, BRAVE_FIELDS.description),
        thumbnail:
          stringField(row, BRAVE_FIELDS.thumbnail) ??
          stringField(row, BRAVE_FIELDS.original),
        publishedAt: parseResultDate(stringField(row, BRAVE_FIELDS.pageAge)),
        author: stringField(row, BRAVE_FIELDS.creator),
        duration: stringField(row, BRAVE_FIELDS.duration),
        source,
        views: BRAVE_FIELDS.views.exec(row)?.[1],
      });
      if (video) results.push(video);
    }
    return finish(
      "brave",
      results,
      hasMore && page(query) < BRAVE_MAX_PAGE,
      rows.length === 0 || query.safeSearch === 2,
    );
  },
};

// --- Startpage dedicated Videos tab -----------------------------------------
export const startpageVideos: Engine<StartpageSession> = {
  ...startpageEngine,
  displayName: "Startpage Videos",
  buildRequest(query, ctx) {
    const request = startpageEngine.buildRequest(query, ctx);
    // The public form uses the singular value "video".
    return { ...request, form: { ...request.form, cat: "video" } };
  },
  updateSession: undefined,
  parse(html) {
    const { sections, hasMore, empty } = readPresenter(html, "Videos");
    const results: VideoResult[] = [];
    let sawList = false;
    let count = 0;
    for (const section of sections) {
      if (
        !section?.display_type?.startsWith("video-") ||
        !Array.isArray(section.results)
      )
        continue;
      sawList = true;
      for (const item of section.results) {
        count++;
        if (!item || item.isSponsored) continue;
        const page = recognizeVideoPage(item.clickUrl);
        const date =
          typeof item.publishDate === "string" ? item.publishDate.trim() : "";
        const timestamp = Date.parse(
          /\d{1,2} [A-Za-z]{3} \d{4}$/u.test(date) ? `${date} GMT` : date,
        );
        const thumb =
          typeof item.thumbnailUrl === "string" && item.thumbnailUrl
            ? URL.parse(item.thumbnailUrl, "https://www.startpage.com")?.href
            : undefined;
        const result = toVideo({
          url: page?.url ?? item.clickUrl,
          title: item.title,
          snippet: item.description,
          author: item.channelTitle,
          source: page?.source ?? item.publisher,
          thumbnail: page?.thumbnailUrl ?? thumb,
          duration: item.duration,
          views: item.viewCount,
          publishedAt: Number.isFinite(timestamp)
            ? new Date(timestamp).toISOString()
            : undefined,
        });
        if (result) results.push(result);
      }
    }
    return finish(
      "startpage",
      results,
      hasMore,
      (sawList || empty) && count === 0,
    );
  },
};

// --- Mojeek ----------------------------------------------------------------
const WEB_FALLBACK_MAX_PAGE = 5;

/**
 * Mojeek has no video search. Asked for "<query> video" its web index
 * mostly returns articles, which the video filter then drops; restricted to
 * YouTube it returns watch pages. A query that already names a site is
 * left as the user wrote it.
 */
export function mojeekVideoQuery(query: string) {
  const trimmed = query.trim();
  return /(?:^|\s)-?site:/iu.test(trimmed)
    ? videoWebQuery(trimmed)
    : `${trimmed} site:youtube.com`;
}

function asVideoQuery(query: EngineQuery): EngineQuery {
  return { ...query, query: mojeekVideoQuery(query.query) };
}

export const mojeekVideos: Engine<MojeekSession> = {
  ...mojeekEngine,
  displayName: "Mojeek Videos",
  maxPage: WEB_FALLBACK_MAX_PAGE,
  buildRequest: (query, ctx) =>
    mojeekEngine.buildRequest(asVideoQuery(query), ctx),
  parse: (html, query, ctx) =>
    filterVideoPages(mojeekEngine.parse(html, asVideoQuery(query), ctx)),
};
