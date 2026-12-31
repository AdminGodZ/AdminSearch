// DuckDuckGo via its two pages without JavaScript: lite.duckduckgo.com/lite/
// and, when that one refuses, html.duckduckgo.com/html/.
//
// Both have the same results; only the second one tells their dates. From the
// address of a data center each refuses some searches with an image puzzle,
// and does so again when they are repeated. How many depends on the browser
// and the page (2026-12-31, new questions at a calm pace): the HTML page
// refused about 8 of 10 as Chrome and 1 to 2 of 10 as Safari, the lite page
// 4 of 4 as Chrome and 1 of about 30 as Safari, though six of them had just
// been refused by the HTML page. Searches therefore go out as Safari
// (safari.ts). With quotation marks or `site:`, both pages mostly refuse.
//
// Requests are POSTs, exactly like the site's own search forms. Page 2+ must
// repeat the hidden fields of the previous page's "Next" form (s, dc, vqd,
// ...). Those are cached in the session; without them we fall back to a cold
// request with computed offsets and, when known, the query's vqd token. The
// fields are the same on both pages.

import { appendChild } from "domutils";
import { LRUCache } from "lru-cache";

import {
  type Document,
  type Element,
  elementAttr,
  extractResultBlocks,
  finalizeResults,
  matchesAny,
  parseHtml,
  queryAll,
  queryOne,
} from "./html.ts";
import { acceptLanguageFor } from "./http.ts";
import { quoteBangs, splitLanguage } from "./query.ts";
import type { EngineSelectors } from "./selectors.ts";
import type {
  BlockSignal,
  Engine,
  EngineHttpRequest,
  EngineHttpResponse,
  EngineQuery,
  EngineResult,
  ParsedEnginePage,
} from "./types.ts";
import { EngineBlockedError, EngineParseError } from "./types.ts";

const LITE_PAGE = "https://lite.duckduckgo.com/lite/";
const HTML_PAGE = "https://html.duckduckgo.com/html/";
const ANY_REGION = "wt-wt";
const SESSION_TTL_MS = 30 * 60 * 1000;
/**
 * DuckDuckGo refuses single searches: another one right after is usually
 * answered (2026-12-31). The first pause is therefore short.
 */
const CHALLENGE_PAUSE_MS = 60_000;
const DEFAULT_NEXT_PAGE_FIELDS = "input[type=hidden][name]";
// Markup of the anomaly (image puzzle) challenge. Only elements and
// attributes count, never page text: a results page echoes the query, so a
// search for "anomaly.js" must not look like a challenge.
const DEFAULT_CHALLENGE_MARKER =
  "form#challenge-form, form[action*='anomaly.js'], [data-testid='anomaly-modal'], .anomaly-modal__modal, .anomaly-modal__puzzle, script[src*='anomaly.js']";

/** Hidden fields of a "Next" form, ready to POST for the following page. */
export type DuckDuckGoPageForm = Record<string, string>;

export type DuckDuckGoSession = {
  /** Next-page forms keyed by the page they request (see pageKey). */
  pageForms: LRUCache<string, DuckDuckGoPageForm>;
  /** vqd tokens keyed by query and region (see vqdKey). */
  vqd: LRUCache<string, string>;
};

// BCP 47 "lang-COUNTRY" to DuckDuckGo region codes. DDG codes are mostly
// "<country>-<lang>" but with exceptions (uk-en, jp-jp, kr-kr, xa-ar, tzh).
const REGIONS: Record<string, string> = {
  "es-AR": "ar-es",
  "en-AU": "au-en",
  "de-AT": "at-de",
  "fr-BE": "be-fr",
  "nl-BE": "be-nl",
  "pt-BR": "br-pt",
  "bg-BG": "bg-bg",
  "en-CA": "ca-en",
  "fr-CA": "ca-fr",
  "es-CL": "cl-es",
  "zh-CN": "cn-zh",
  "es-CO": "co-es",
  "hr-HR": "hr-hr",
  "cs-CZ": "cz-cs",
  "da-DK": "dk-da",
  "et-EE": "ee-et",
  "fi-FI": "fi-fi",
  "fr-FR": "fr-fr",
  "de-DE": "de-de",
  "el-GR": "gr-el",
  "zh-HK": "hk-tzh",
  "hu-HU": "hu-hu",
  "is-IS": "is-is",
  "en-IN": "in-en",
  "en-ID": "id-en",
  "en-IE": "ie-en",
  "en-IL": "il-en",
  "it-IT": "it-it",
  "ja-JP": "jp-jp",
  "ko-KR": "kr-kr",
  "lv-LV": "lv-lv",
  "lt-LT": "lt-lt",
  "en-MY": "my-en",
  "es-MX": "mx-es",
  "nl-NL": "nl-nl",
  "en-NZ": "nz-en",
  "nb-NO": "no-no",
  "nn-NO": "no-no",
  "no-NO": "no-no",
  "en-PK": "pk-en",
  "es-PE": "pe-es",
  "en-PH": "ph-en",
  "pl-PL": "pl-pl",
  "pt-PT": "pt-pt",
  "ro-RO": "ro-ro",
  "ru-RU": "ru-ru",
  "ar-SA": "xa-ar",
  "en-SG": "sg-en",
  "sk-SK": "sk-sk",
  "sl-SI": "sl-sl",
  "en-ZA": "za-en",
  "ca-ES": "es-ca",
  "es-ES": "es-es",
  "sv-SE": "se-sv",
  "de-CH": "ch-de",
  "fr-CH": "ch-fr",
  "zh-TW": "tw-tzh",
  "en-TH": "th-en",
  "tr-TR": "tr-tr",
  "en-US": "us-en",
  "es-US": "us-es",
  "uk-UA": "ua-uk",
  "en-GB": "uk-en",
  "en-VN": "vn-en",
};

// Region used for a bare language tag. English stays region-neutral.
const LANGUAGE_DEFAULTS: Record<string, string> = {
  ar: "xa-ar",
  bg: "bg-bg",
  ca: "es-ca",
  cs: "cz-cs",
  da: "dk-da",
  de: "de-de",
  el: "gr-el",
  es: "es-es",
  et: "ee-et",
  fi: "fi-fi",
  fr: "fr-fr",
  hr: "hr-hr",
  hu: "hu-hu",
  is: "is-is",
  it: "it-it",
  ja: "jp-jp",
  ko: "kr-kr",
  lt: "lt-lt",
  lv: "lv-lv",
  nb: "no-no",
  nl: "nl-nl",
  nn: "no-no",
  no: "no-no",
  pl: "pl-pl",
  pt: "pt-pt",
  ro: "ro-ro",
  ru: "ru-ru",
  sk: "sk-sk",
  sl: "sl-sl",
  sv: "se-sv",
  tr: "tr-tr",
  uk: "ua-uk",
  zh: "cn-zh",
};

const TIME_RANGES: Record<NonNullable<EngineQuery["timeRange"]>, string> = {
  day: "d",
  week: "w",
  month: "m",
  year: "y",
};

// DDG's safe search setting is the `kp` cookie (1 strict, -1 moderate, -2
// off). Live checks in Dec 2026 showed the html frontend returning the same
// explicit results for kp=1 as a cookie, form field or URL parameter, so
// strict filtering is best effort here, not guaranteed.
const SAFE_SEARCH: Record<EngineQuery["safeSearch"], string> = {
  0: "-2",
  1: "-1",
  2: "1",
};

/** Maps a query language ("de", "de-CH", undefined) to a DDG region code. */
export function regionFor(language: string | undefined): string {
  const { base, country } = splitLanguage(language);

  return REGIONS[`${base}-${country}`] ?? LANGUAGE_DEFAULTS[base] ?? ANY_REGION;
}

function pageKey(query: EngineQuery, page: number) {
  return JSON.stringify([
    query.query,
    regionFor(query.language),
    query.safeSearch,
    query.timeRange ?? "",
    page,
  ]);
}

function vqdKey(query: EngineQuery) {
  return JSON.stringify([query.query, regionFor(query.language)]);
}

const BROWSER_FEEDS = {
  images: "/i.js",
  videos: "/v.js",
  news: "/news.js",
};

/**
 * A vertical's search page as a request for the real-browser lane (see
 * browser.ts). DuckDuckGo's image, video and news feeds expect a value the
 * page's own script computes in a real rendering engine; a plain request is
 * answered with a challenge (always for images, often for the others from
 * a hosting network). The page gets region and safe search as its normal
 * URL parameters, and the feed response it receives is parsed as before.
 * `refetch` changes parameters on the page's feed request (offset, filter).
 */
export function duckBrowserPage(
  query: EngineQuery,
  vertical: keyof typeof BROWSER_FEEDS,
  options: {
    params?: Record<string, string>;
    refetch?: Record<string, string>;
  } = {},
): EngineHttpRequest {
  const params = new URLSearchParams({
    q: quoteBangs(query.query),
    ...(vertical === "news"
      ? { iar: "news", ia: "news" }
      : { iax: vertical, ia: vertical }),
    kl: regionFor(query.language),
    kp: SAFE_SEARCH[query.safeSearch],
    ...options.params,
  });
  const refetch =
    options.refetch && Object.keys(options.refetch).length
      ? options.refetch
      : undefined;

  return {
    method: "GET",
    url: `https://duckduckgo.com/?${params}`,
    browser: {
      capture: BROWSER_FEEDS[vertical],
      // The feed already carries every thumbnail URL; loading them in the
      // tab would only cost time and memory.
      blockHosts: ["external-content.duckduckgo.com"],
      refetch,
    },
  };
}

/**
 * Offsets DDG uses for cold pagination: page 2 starts at 10, then 15 more
 * per page. `dc` is the 1-based index of the first result on the page.
 */
export function coldOffset(page: number) {
  const s = 10 + (page - 2) * 15;
  return { s: String(s), dc: String(s + 1) };
}

/** Returns the target of a //duckduckgo.com/l/?uddg=... redirect, else the href. */
export function unwrapResultUrl(href: string): string | undefined {
  let url: URL;

  try {
    url = new URL(href, HTML_PAGE);
  } catch {
    return undefined;
  }

  const host = url.hostname.replace(/^www\./u, "");

  if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) {
    if (url.pathname === "/l/" || url.pathname === "/l") {
      const target = url.searchParams.get("uddg");
      return target ? unwrapResultUrl(target) : undefined;
    }

    // y.js is the ad click tracker. Other DDG pages (duckduckgo.com/about
    // for the query "duckduckgo") are genuine results.
    if (url.pathname === "/y.js") {
      return undefined;
    }
  }

  return url.href;
}

/** Parses DDG's result timestamp ("2024-03-15T00:00:00.0000000") to ISO. */
export function parseResultDate(value: string | undefined) {
  const match = value?.match(
    /\b(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/u,
  );

  if (!match) {
    return undefined;
  }

  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);

  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function readNextPageForm(
  html: string,
  selectors: EngineSelectors,
  parse = parseHtml,
): DuckDuckGoPageForm | undefined {
  if (!selectors.nextPage) {
    return undefined;
  }

  const form = queryOne(parse(html), selectors.nextPage);

  if (!form) {
    return undefined;
  }

  const fields: DuckDuckGoPageForm = {};

  for (const input of queryAll(
    form,
    selectors.extra.nextPageFields ?? DEFAULT_NEXT_PAGE_FIELDS,
  )) {
    const name = elementAttr(input, "name");

    if (name) {
      fields[name] = input.attribs.value ?? "";
    }
  }

  return fields.q === undefined ? undefined : fields;
}

/** A search as the form of one of the two pages sends it. */
function searchRequest(
  address: string,
  query: EngineQuery,
  session: DuckDuckGoSession,
): EngineHttpRequest {
  const page = Math.max(1, Math.trunc(query.page) || 1);
  const { origin } = new URL(address);
  let form: Record<string, string>;

  if (page === 1) {
    form = { q: quoteBangs(query.query) };
    if (address === HTML_PAGE) form.b = "";
  } else {
    const cached = session.pageForms.get(pageKey(query, page));

    if (cached) {
      form = { ...cached };
    } else {
      form = {
        q: quoteBangs(query.query),
        ...coldOffset(page),
        nextParams: "",
        v: "l",
        o: "json",
        api: "d.js",
      };
      const vqd = session.vqd.get(vqdKey(query));

      if (vqd) {
        form.vqd = vqd;
      }
    }
  }

  form.kl = regionFor(query.language);
  form.df = query.timeRange ? TIME_RANGES[query.timeRange] : "";

  return {
    url: address,
    method: "POST",
    headers: {
      "accept-language": acceptLanguageFor(query.language),
      cookie: `kp=${SAFE_SEARCH[query.safeSearch]}`,
      origin,
      referer: `${origin}/`,
      "sec-fetch-site": "same-origin",
    },
    form,
    safari: { http2: true },
  };
}

/**
 * The lite page spreads a result over several rows of one table. Moves them
 * into the first one, which has the title, so that each result is one element.
 */
function groupLiteRows(document: Document) {
  let result: Element | undefined;

  for (const row of queryAll(document, "table:has(.result-link) tr")) {
    if (queryOne(row, ".result-link")) {
      result = row;
    } else if (result) {
      for (const cell of queryAll(row, "td")) appendChild(result, cell);
    }
  }
}

/** True when the page carries the anomaly challenge's own markup. */
function hasAnomalyChallenge(
  body: string,
  selectors?: EngineSelectors,
): boolean {
  // Cheap check first; only build a DOM when the challenge might be there.
  if (!body.includes("anomaly")) {
    return false;
  }

  try {
    return matchesAny(
      parseHtml(body),
      selectors?.extra.challengeMarker ?? DEFAULT_CHALLENGE_MARKER,
    );
  } catch {
    return false;
  }
}

/**
 * The token that the image, video and news feeds ask for, read from the
 * query's search page. DuckDuckGo can send that page with HTTP 202, the
 * status of its challenge. Without the challenge in it, the token works.
 */
export async function fetchFeedToken(
  request: EngineHttpRequest,
  fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
  selectors: EngineSelectors,
): Promise<string> {
  const response = await fetchPage(request);
  const token = /\bvqd=["']([\w-]{1,160})["']/u.exec(response.body)?.[1];
  const { status, body } = response;

  if (
    token &&
    (status === 200 || status === 202) &&
    !hasAnomalyChallenge(body, selectors)
  ) {
    return token;
  }

  const block = duckduckgoEngine.detectBlock(response, { selectors, request });
  if (block) throw new EngineBlockedError("duckduckgo", block);
  throw new EngineParseError("duckduckgo", "Missing query token");
}

export const duckduckgoEngine: Engine<DuckDuckGoSession> = {
  id: "duckduckgo",
  displayName: "DuckDuckGo",
  weight: 1,

  createSession() {
    return {
      pageForms: new LRUCache({ max: 500, ttl: SESSION_TTL_MS }),
      vqd: new LRUCache({ max: 500, ttl: SESSION_TTL_MS }),
    };
  },

  // DDG rejects page 2+ without the query's vqd token (HTTP 403). When the
  // session has neither the next-page form nor the token, fetch page 1 once
  // to obtain them.
  async prepare(query, ctx, fetchPage) {
    const page = Math.max(1, Math.trunc(query.page) || 1);

    if (
      page === 1 ||
      ctx.session.pageForms.has(pageKey(query, page)) ||
      ctx.session.vqd.has(vqdKey(query))
    ) {
      return;
    }

    const first = { ...query, page: 1 };
    const load = async (address: string) => {
      const request = searchRequest(address, first, ctx.session);
      const response = await fetchPage(request);
      const block = duckduckgoEngine.detectBlock(response, {
        selectors: ctx.selectors,
        request,
      });
      return { response, block };
    };
    let { response, block } = await load(LITE_PAGE);

    if (block?.kind === "captcha") {
      ({ response, block } = await load(HTML_PAGE));
    }

    if (block) {
      throw new EngineBlockedError("duckduckgo", block);
    }

    duckduckgoEngine.updateSession?.(response, first, ctx);
  },

  buildRequest: (query, { session }) =>
    searchRequest(LITE_PAGE, query, session),

  buildFallbackRequest: (query, { session }) =>
    searchRequest(HTML_PAGE, query, session),

  detectBlock(response, ctx): BlockSignal | null {
    const { status, body } = response;
    // The feeds of the other tabs refuse for good what they refuse once.
    const pauseMs = [LITE_PAGE, HTML_PAGE].includes(ctx?.request?.url ?? "")
      ? CHALLENGE_PAUSE_MS
      : undefined;

    if (status === 429) {
      return { kind: "rate-limited", detail: "HTTP 429" };
    }

    if (status === 403) {
      return { kind: "forbidden", detail: "HTTP 403" };
    }

    // DDG answers suspected bots with HTTP 202 and an image challenge.
    if (hasAnomalyChallenge(body, ctx?.selectors)) {
      return {
        kind: "captcha",
        detail: `anomaly challenge (HTTP ${status})`,
        pauseMs,
      };
    }

    if (status === 202) {
      return { kind: "captcha", detail: "HTTP 202 without results", pauseMs };
    }

    if (status >= 400) {
      return { kind: "unexpected", detail: `HTTP ${status}` };
    }

    return null;
  },

  parse(
    html,
    _query,
    { selectors, parseHtml: parse = parseHtml },
  ): ParsedEnginePage {
    const document = parse(html);
    groupLiteRows(document);
    const results: EngineResult[] = [];
    const blocks = extractResultBlocks(document, selectors);

    for (const raw of blocks) {
      const url = raw.url ? unwrapResultUrl(raw.url) : undefined;

      if (!url || !raw.title) {
        continue;
      }

      const result: EngineResult = { url, title: raw.title };
      const publishedAt = parseResultDate(raw.date);

      if (raw.snippet) {
        result.snippet = raw.snippet;
      }

      if (publishedAt) {
        result.publishedAt = publishedAt;
      }

      results.push(result);
    }

    const finalized = finalizeResults(results);

    if (finalized.length === 0 && !matchesAny(document, selectors.noResults)) {
      throw new EngineParseError(
        "duckduckgo",
        blocks.length > 0
          ? `${blocks.length} result blocks but none had a usable title and URL`
          : "no result blocks and no no-results marker",
      );
    }

    return {
      results: finalized,
      suggestions: [],
      hasMore: matchesAny(document, selectors.nextPage),
    };
  },

  updateSession(response, query, { session, selectors, parseHtml: parse }) {
    try {
      if (response.status !== 200) {
        return;
      }

      const next = readNextPageForm(response.body, selectors, parse);

      if (!next) {
        return;
      }

      const page = Math.max(1, Math.trunc(query.page) || 1);
      session.pageForms.set(pageKey(query, page + 1), next);

      if (next.vqd) {
        session.vqd.set(vqdKey(query), next.vqd);
      }
    } catch {
      // Session state is only a cache; a malformed page must not fail a query.
    }
  },
};
