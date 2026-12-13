// Native image search. Keep the source page, original asset and thumbnail
// separate: different photos often share the same source page.
import { LRUCache } from "lru-cache";
import { braveCookies } from "./brave.ts";
import { browserLaneAvailable } from "./browser.ts";
import { regionFor } from "./duckduckgo.ts";
import { normalizeText, parseHtml, queryAll, queryOne } from "./html.ts";
import { type MojeekSession, mojeekEngine } from "./mojeek.ts";
import { type StartpageSession, startpageEngine } from "./startpage.ts";
import { readPresenter } from "./startpage-presenter.ts";
import {
  type BlockSignal,
  type Engine,
  EngineBlockedError,
  type EngineHttpRequest,
  type EngineHttpResponse,
  type EngineId,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type ParsedEnginePage,
} from "./types.ts";

function detectBlock(response: EngineHttpResponse): BlockSignal | null {
  const { status, body } = response;
  if (status === 429) return { kind: "rate-limited", detail: "HTTP 429" };
  if (status === 403) return { kind: "forbidden", detail: "HTTP 403" };
  if (
    status === 202 ||
    /\/captcha(?:\/|$)/iu.test(URL.parse(response.url)?.pathname ?? "") ||
    /<form\b[^>]*\b(?:id|action)=["'][^"']*captcha/iu.test(body)
  ) {
    return { kind: "captcha", detail: "Image search challenge" };
  }
  if (status >= 300 && status < 400)
    return { kind: "unexpected", detail: "Unexpected redirect" };
  return null;
}

function webUrl(value: unknown) {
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

type ImageFields = {
  source: unknown;
  original: unknown;
  thumb: unknown;
  title: unknown;
  width?: unknown;
  height?: unknown;
};

function addImage(results: EngineResult[], fields: ImageFields) {
  const source = webUrl(fields.source);
  const image = webUrl(fields.original);
  if (!source || !image) return;
  const thumb = webUrl(fields.thumb);
  const width = Number(fields.width);
  const height = Number(fields.height);
  const validDimensions = [width, height].every(
    (value) => Number.isInteger(value) && value > 0,
  );
  const title =
    typeof fields.title === "string"
      ? normalizeText(fields.title)?.slice(0, 400)
      : undefined;
  results.push({
    url: source.href,
    imageUrl: image.href,
    thumbnailUrl: thumb?.href,
    title: title || source.hostname,
    resolution: validDimensions ? `${width} × ${height}` : undefined,
  });
}

function finish(
  engine: EngineId,
  results: EngineResult[],
  hasMore: boolean,
  empty: boolean,
): ParsedEnginePage {
  if (!results.length && !empty)
    throw new EngineParseError(engine, "No recognizable image results");
  return { results, suggestions: [], hasMore: results.length > 0 && hasMore };
}

const imageDefaults = {
  createSession: () => undefined,
  detectBlock,
  weight: 1,
};

// Brave serializes the image list as JS object literals. Read only quoted
// string fields via JSON.parse, never execute a page or its inline scripts.
function readStringField(text: string, pattern: RegExp) {
  const value = pattern.exec(text)?.[1];
  return value ? (JSON.parse(value) as string) : undefined;
}

export const braveImages: Engine<undefined> = {
  ...imageDefaults,
  id: "brave",
  displayName: "Brave Images",
  // Brave returns one large batch. Its offset parameter repeats the same grid.
  maxPage: 1,
  buildRequest(query) {
    const params = new URLSearchParams({ q: query.query });
    if (query.timeRange)
      params.set(
        "tf",
        { day: "pd", week: "pw", month: "pm", year: "py" }[query.timeRange],
      );
    return {
      method: "GET",
      url: `https://search.brave.com/images?${params}`,
      cookies: braveCookies(query),
    };
  },
  parse(html, query) {
    const start = html.indexOf('response:{type:"images"');
    const list = start < 0 ? -1 : html.indexOf("},results:[", start);
    const end = list < 0 ? -1 : html.indexOf("]},blurImages:", list);
    if (list < 0 || end < 0)
      throw new EngineParseError("brave", "Missing image list");
    const items = html.slice(list + "},results:[".length, end);
    const results: EngineResult[] = [];
    // Leave room in the bounded continuation for other engines' results.
    for (const row of items.split(/\},(?=\{title:)/u)) {
      if (results.length >= 60) break;
      if (query.safeSearch === 2 && !row.includes(",family_friendly:true,"))
        continue;
      try {
        const dimensions = /,height:(\d+),width:(\d+),format:/u.exec(row);
        addImage(results, {
          title: readStringField(row, /^\{title:("(?:[^"\\]|\\.)*")/u),
          source: readStringField(row, /,url:("(?:[^"\\]|\\.)*")/u),
          original: readStringField(
            row,
            /,properties:\{url:("(?:[^"\\]|\\.)*")/u,
          ),
          thumb: readStringField(row, /,thumbnail:\{src:("(?:[^"\\]|\\.)*")/u),
          height: dimensions?.[1],
          width: dimensions?.[2],
        });
      } catch {
        // Unsupported string escapes invalidate only this item.
      }
    }
    return finish("brave", results, false, items.trim() === "");
  },
};

function absoluteImage(value: unknown, origin: string) {
  if (typeof value !== "string" || !value.trim()) return;
  return URL.parse(value, origin)?.href;
}

export const mojeekImages: Engine<MojeekSession> = {
  ...mojeekEngine,
  displayName: "Mojeek Images",
  maxPage: 1,
  buildRequest(query, ctx) {
    const request = mojeekEngine.buildRequest(query, ctx);
    const url = new URL(request.url);
    url.searchParams.set("fmt", "images");
    url.searchParams.delete("date");
    url.searchParams.delete("since");
    return { ...request, url: url.href };
  },
  parse(html) {
    const dom = parseHtml(html);
    const results: EngineResult[] = [];
    const cards = queryAll(dom, "#results.images .image > a[href]");
    for (const card of cards) {
      const thumb = queryOne(card, "img[src]")?.attribs.src;
      const origin = "https://www.mojeek.com";
      addImage(results, {
        source: card.attribs.href,
        title: card.attribs["data-title"] || card.attribs["data-user"],
        original: absoluteImage(card.attribs["data-largesrc"] || thumb, origin),
        thumb: absoluteImage(thumb, origin),
      });
    }
    const empty =
      !cards.length && Boolean(queryOne(dom, "#results.images, .no-results"));
    return finish("mojeek", results, false, empty);
  },
};

export const startpageImages: Engine<StartpageSession> = {
  ...startpageEngine,
  displayName: "Startpage Images",
  buildRequest(query, ctx) {
    const request = startpageEngine.buildRequest(query, ctx);
    return { ...request, form: { ...request.form, cat: "images" } };
  },
  // Image pages carry JSON rather than the web tab's hidden pagination form.
  updateSession: undefined,
  parse(html) {
    const { sections, hasMore, empty } = readPresenter(html, "Images");
    const results: EngineResult[] = [];
    const suggestions: string[] = [];
    let hasImageSection = false;
    let count = 0;
    for (const section of sections) {
      if (!Array.isArray(section?.results)) continue;
      if (section.display_type === "aylf-bing-images") {
        for (const item of section.results)
          if (typeof item?.query === "string" && item.query.trim())
            suggestions.push(item.query);
        continue;
      }
      if (!section.display_type?.startsWith("images-")) continue;
      hasImageSection = true;
      for (const item of section.results) {
        count++;
        if (!item) continue;
        addImage(results, {
          source: item.altClickUrl,
          original: item.rawImageUrl,
          thumb: absoluteImage(item.thumbnailUrl, "https://www.startpage.com"),
          title: item.title,
          width: item.width,
          height: item.height,
        });
      }
    }
    return {
      ...finish(
        "startpage",
        results,
        hasMore,
        (hasImageSection || empty) && count === 0,
      ),
      suggestions,
    };
  },
};

type DuckImageSession = { tokens: LRUCache<string, string> };
function duckKey(query: EngineQuery) {
  return JSON.stringify([
    query.query,
    query.language,
    query.safeSearch,
    query.timeRange,
  ]);
}

const DUCK_TIME_FILTER = {
  day: "Day",
  week: "Week",
  month: "Month",
  year: "Year",
};

/**
 * DuckDuckGo's image feed (i.js) only answers a request that carries a
 * value the search page's own script computes in a real rendering engine;
 * without it the feed returns its interactive challenge. With the browser
 * lane available the search page is loaded in a real browser and the feed
 * response it receives is parsed as before. Region, safe search and the
 * time filter go in as the page's documented URL parameters.
 */
export function duckBrowserRequest(query: EngineQuery): EngineHttpRequest {
  const params = new URLSearchParams({
    q: query.query,
    iax: "images",
    ia: "images",
    kl: regionFor(query.language),
    kp: ["-2", "-1", "1"][query.safeSearch],
  });
  if (query.timeRange)
    params.set("iaf", `time:${DUCK_TIME_FILTER[query.timeRange]}`);
  return {
    method: "GET",
    url: `https://duckduckgo.com/?${params}`,
    browser: {
      capture: "/i.js",
      // The feed already carries every thumbnail URL; loading them in the
      // tab would only cost time and memory.
      block: ["*://external-content.duckduckgo.com/*"],
      refetch:
        query.page > 1 ? { s: String((query.page - 1) * 100) } : undefined,
    },
  };
}

export const duckduckgoImages: Engine<DuckImageSession> = {
  ...imageDefaults,
  id: "duckduckgo",
  displayName: "DuckDuckGo Images",
  createSession: () => ({
    tokens: new LRUCache({ max: 100, ttl: 5 * 60_000 }),
  }),
  async prepare(query, { session }, fetchPage) {
    // The browser lane loads the search page itself; no token to fetch.
    if (browserLaneAvailable()) return;
    const key = duckKey(query);
    if (session.tokens.has(key)) return;
    const params = new URLSearchParams({
      q: query.query,
      iax: "images",
      ia: "images",
    });
    const response = await fetchPage({
      method: "GET",
      url: `https://duckduckgo.com/?${params}`,
    });
    const block = detectBlock(response);
    if (block) throw new EngineBlockedError("duckduckgo", block);
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    const token = /\bvqd="([\w-]{1,160})"/u.exec(response.body)?.[1];
    if (!token)
      throw new EngineParseError("duckduckgo", "Missing image query token");
    session.tokens.set(key, token);
  },
  buildRequest(query, { session }) {
    if (browserLaneAvailable()) return duckBrowserRequest(query);
    const vqd = session.tokens.get(duckKey(query));
    if (!vqd)
      throw new EngineParseError("duckduckgo", "Expired image query token");
    const p = ["-2", "-1", "1"][query.safeSearch];
    const params = new URLSearchParams({
      q: query.query,
      o: "json",
      l: regionFor(query.language),
      vqd,
      p,
    });
    if (query.page > 1) params.set("s", String((query.page - 1) * 100));
    if (query.timeRange) params.set("f", `time:${query.timeRange},,,,,`);
    return {
      method: "GET",
      url: `https://duckduckgo.com/i.js?${params}`,
      cookies: { p },
      headers: { referer: "https://duckduckgo.com/" },
    };
  },
  parse(body) {
    let payload: { results: Record<string, unknown>[]; next?: string };
    try {
      payload = JSON.parse(body);
    } catch {
      throw new EngineParseError("duckduckgo", "Invalid image response");
    }
    if (!Array.isArray(payload?.results))
      throw new EngineParseError("duckduckgo", "Missing image results");
    const results: EngineResult[] = [];
    for (const item of payload.results.slice(0, 100)) {
      if (!item) continue;
      addImage(results, {
        source: item.url,
        original: item.image,
        thumb: item.thumbnail,
        title: item.title,
        width: item.width,
        height: item.height,
      });
    }
    return finish(
      "duckduckgo",
      results,
      Boolean(payload.next),
      payload.results.length === 0,
    );
  },
};
