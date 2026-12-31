// Shared pieces of the Bing adapters (web, images, videos, news): market and
// safe-search mapping, block detection, link unwrapping, field validation
// and date parsing. Everything here is pure; requests are built and sent by
// the engines through the shared engine HTTP client.

import { LRUCache } from "lru-cache";

import { clampText, webUrl } from "./fields.ts";
import { matchesAny, normalizeText, parseHtml } from "./html.ts";
import type {
  BlockSignal,
  EngineHttpResponse,
  EngineQuery,
  PageContext,
  SafeSearch,
  TimeRange,
} from "./types.ts";

export const BING_ORIGIN = "https://www.bing.com";

// --- Market and language -----------------------------------------------------

// Bing's published market codes. A query language outside this list falls
// back to the language's default market, or to no market at all (Bing then
// picks one from the client's location).
const MARKETS = new Set(
  "da-DK de-AT de-CH de-DE en-AU en-CA en-GB en-ID en-IN en-MY en-NZ en-PH en-US en-ZA es-AR es-CL es-ES es-MX es-US fi-FI fr-BE fr-CA fr-CH fr-FR it-IT ja-JP ko-KR nb-NO nl-BE nl-NL pl-PL pt-BR pt-PT ru-RU sv-SE tr-TR zh-CN zh-HK zh-TW".split(
    " ",
  ),
);

const DEFAULT_MARKET: Record<string, string> = {
  da: "da-DK",
  de: "de-DE",
  en: "en-US",
  es: "es-ES",
  fi: "fi-FI",
  fr: "fr-FR",
  it: "it-IT",
  ja: "ja-JP",
  ko: "ko-KR",
  nb: "nb-NO",
  nl: "nl-NL",
  pl: "pl-PL",
  pt: "pt-BR",
  ru: "ru-RU",
  sv: "sv-SE",
  tr: "tr-TR",
  zh: "zh-CN",
};

type BingMarket = {
  /** Market code such as "de-CH". */
  market: string;
  /** Interface language Bing renders labels and dates in. */
  ui: string;
};

/**
 * Maps a query language ("de", "de-CH", "en_GB", "zh-Hant-TW") to a Bing
 * market. Returns undefined for auto and for languages Bing has no market
 * for; the request then carries no market at all.
 */
export function bingMarketFor(
  language: string | undefined,
): BingMarket | undefined {
  const parts = (language ?? "").trim().split(/[-_]/u);
  let lang = parts[0]?.toLowerCase() ?? "";

  if (lang === "no" || lang === "nn") {
    lang = "nb";
  }

  if (!/^[a-z]{2,3}$/u.test(lang)) {
    return undefined;
  }

  const region = parts
    .slice(1)
    .reverse()
    .find((part) => /^[a-z]{2}$/iu.test(part))
    ?.toUpperCase();
  const exact = region ? `${lang}-${region === "UK" ? "GB" : region}` : "";
  const traditional = parts.some((part) => /^hant$/iu.test(part));
  const market = MARKETS.has(exact)
    ? exact
    : lang === "zh" && traditional
      ? "zh-TW"
      : DEFAULT_MARKET[lang];

  if (!market) {
    return undefined;
  }

  const ui = lang !== "zh" ? lang : market === "zh-CN" ? "zh-hans" : "zh-hant";

  return { market, ui };
}

/**
 * Market of an image, video or news search. Bing reads it from its own
 * `_EDGE_CD` / `_EDGE_S` cookies; web searches use bingWebCookies.
 */
export function bingCookies(
  query: EngineQuery,
): Record<string, string> | undefined {
  const market = bingMarketFor(query.language);

  return market
    ? {
        _EDGE_CD: `m=${market.market}&u=${market.ui}`,
        _EDGE_S: `mkt=${market.market}&ui=${market.ui}`,
      }
    : undefined;
}

/**
 * Markets Bing serves properly only to addresses inside the country. From
 * anywhere else, naming one of them brings the page for automated clients.
 */
const HOME_ONLY_MARKET = /-(?:US|CN|RU)$/u;

/**
 * Market of a web search. More picky than the other tabs: `_EDGE_CD` next to
 * `_EDGE_S` or a market from HOME_ONLY_MARKET gets no proper results. Bing
 * then goes by the address and the Accept-Language header alone. English
 * without a country becomes British English, which works from everywhere.
 */
export function bingWebCookies(
  query: EngineQuery,
): Record<string, string> | undefined {
  const market = bingMarketFor(
    /^en$/iu.test(query.language?.trim() ?? "") ? "en-GB" : query.language,
  );

  return market && !HOME_ONLY_MARKET.test(market.market)
    ? { _EDGE_S: `mkt=${market.market}&ui=${market.ui}` }
    : undefined;
}

const ADULT_FILTER: Record<SafeSearch, string> = {
  0: "off",
  1: "moderate",
  2: "strict",
};

/** Value of Bing's `adlt` parameter; unknown levels stay on moderate. */
export function bingAdultFilter(safeSearch: SafeSearch): string {
  return ADULT_FILTER[safeSearch] ?? "moderate";
}

export function normalizePage(page: number) {
  return Math.max(1, Math.trunc(page) || 1);
}

// --- Pagination state --------------------------------------------------------

/**
 * Bing pages have no fixed size: the offset of the next page is only known
 * from the previous one. The session remembers those offsets per query; a
 * missing entry (cold start, expired, deep link) falls back to a fixed step.
 */
export type BingSession = {
  offsets: LRUCache<string, Map<number, number>>;
  /**
   * Token (`FPIG`) in the page links of a web search. Bing only opens a
   * later page with the one it gave out for the same search.
   */
  pageTokens: LRUCache<string, string>;
  /** The `form` of web searches that last got real results. */
  webForm?: string;
};

const SESSION_LIMITS = { max: 200, ttl: 30 * 60_000 };

export function createBingSession(): BingSession {
  return {
    offsets: new LRUCache(SESSION_LIMITS),
    pageTokens: new LRUCache(SESSION_LIMITS),
  };
}

export function bingPageToken(
  session: BingSession | undefined,
  query: EngineQuery,
) {
  return session?.pageTokens.get(offsetKey(query));
}

export function rememberBingPageToken(
  session: BingSession,
  query: EngineQuery,
  token: string,
) {
  session.pageTokens.set(offsetKey(query), token);
}

function offsetKey(query: EngineQuery) {
  return JSON.stringify([
    query.query.trim(),
    query.language ?? "",
    query.safeSearch,
    query.timeRange ?? "",
  ]);
}

/** 1-based offset (`first`) of the first result on the requested page. */
export function bingOffsetFor(
  session: BingSession | undefined,
  query: EngineQuery,
  fallbackStep: number,
): number {
  const page = normalizePage(query.page);

  if (page === 1) {
    return 1;
  }

  return (
    query.offsets?.bing ??
    session?.offsets.get(offsetKey(query))?.get(page) ??
    (page - 1) * fallbackStep + 1
  );
}

export function rememberBingOffset(
  session: BingSession | undefined,
  query: EngineQuery,
  page: number,
  first: number,
) {
  if (
    !session ||
    !Number.isSafeInteger(page) ||
    page < 2 ||
    !Number.isSafeInteger(first) ||
    first < 2 ||
    first > 100_000
  ) {
    return;
  }

  const key = offsetKey(query);
  const known = session.offsets.get(key) ?? new Map<number, number>();
  known.set(page, first);
  session.offsets.set(key, known);
}

// --- Blocks ------------------------------------------------------------------

// Elements only: every ordinary Bing page mentions "challenge" and
// "turnstile" somewhere in its scripts.
const DEFAULT_CAPTCHA_MARKER = [
  "form[action*='/turing/captcha']",
  "form[action*='captcha/challenge']",
  "#b_captcha",
  ".b_captcha",
  "#turing-challenge",
  ".cf-turnstile",
  ".g-recaptcha",
  ".h-captcha",
  "iframe[src*='captcha']",
  "iframe[src*='challenges.cloudflare.com']",
].join(", ");
const CAPTCHA_PATH = /\/(?:turing\/)?captcha(?:\/|$)/iu;

/**
 * Reports challenge, ban and error responses. Bing challenges are meant for
 * people; they are only ever reported, never answered.
 */
export function detectBingBlock(
  response: EngineHttpResponse,
  ctx: PageContext,
): BlockSignal | null {
  const { status, body } = response;

  if (status === 429) {
    return { kind: "rate-limited", detail: "HTTP 429" };
  }

  if (CAPTCHA_PATH.test(URL.parse(response.url)?.pathname ?? "")) {
    return { kind: "captcha", detail: `challenge page (HTTP ${status})` };
  }

  if (body.trim()) {
    let challenged = false;

    try {
      challenged = matchesAny(
        (ctx.parseHtml ?? parseHtml)(body),
        ctx.selectors.extra.captchaMarker ?? DEFAULT_CAPTCHA_MARKER,
      );
    } catch {
      challenged = false;
    }

    if (challenged) {
      return { kind: "captcha", detail: `challenge page (HTTP ${status})` };
    }
  }

  if (status === 403) {
    return { kind: "forbidden", detail: "HTTP 403" };
  }

  // Only same-site redirects are followed by the HTTP layer; anything left
  // points away from Bing (sign-in, regional or consent hosts).
  if (status >= 300 && status < 400) {
    return { kind: "unexpected", detail: `unexpected redirect (${status})` };
  }

  if (status >= 400) {
    return { kind: "unexpected", detail: `HTTP ${status}` };
  }

  return null;
}

// --- Links and text ----------------------------------------------------------

function isBingHost(hostname: string) {
  return /(?:^|\.)bing\.com$/iu.test(hostname);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Bing wraps result links as `/ck/a?...&u=a1<base64url>`. The target is
 * plainly encoded in the link itself, so it is decoded locally without a
 * request. Returns undefined for relative links (Bing's own navigation),
 * click wrappers that cannot be decoded and ad click URLs.
 */
export function unwrapBingUrl(href: string | undefined): string | undefined {
  if (!href || !/^(?:https?:)?\/\//iu.test(href.trim())) {
    return undefined;
  }

  const url = webUrl(href);

  if (!url) {
    return undefined;
  }

  if (!isBingHost(url.hostname)) {
    return url.href;
  }

  if (url.pathname === "/ck/a") {
    const encoded = url.searchParams.get("u");

    if (!encoded || !/^a1[\w-]+={0,2}$/u.test(encoded)) {
      return undefined;
    }

    let decoded: string;

    try {
      decoded = utf8.decode(Buffer.from(encoded.slice(2), "base64url"));
    } catch {
      return undefined;
    }

    // A relative target is Bing's own navigation (related searches, the
    // video viewer), not a result.
    if (!/^https?:\/\//iu.test(decoded)) {
      return undefined;
    }

    const target = webUrl(decoded);

    return target && !(isBingHost(target.hostname) && isClickPath(target))
      ? target.href
      : undefined;
  }

  return isClickPath(url) ? undefined : url.href;
}

function isClickPath(url: URL) {
  return /^\/(?:ck\/|aclk|aclick|alink\/)/iu.test(url.pathname);
}

/** Bing marks highlighted terms with private-use characters. */
const HIGHLIGHT_MARKS = /[-]/gu;

export function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = normalizeText(value.replace(HIGHLIGHT_MARKS, ""));

  if (!normalized) {
    return undefined;
  }

  return clampText(normalized, max);
}

/** Reads a JSON object from an HTML attribute; anything else is undefined. */
export function readJsonAttribute(
  value: string | undefined,
): Record<string, unknown> | undefined {
  if (!value || value.length > 20_000) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

// --- Dates -------------------------------------------------------------------

// Month names of the languages the app offers (en, de, fr, es, it), by their
// first three letters, or four where three are shared by two months. A name
// that is not listed gives no date.
const MONTHS: Record<string, number> = {
  jan: 1,
  ene: 1,
  gen: 1,
  feb: 2,
  fév: 2,
  mar: 3,
  mär: 3,
  apr: 4,
  avr: 4,
  abr: 4,
  may: 5,
  mai: 5,
  mag: 5,
  jun: 6,
  juin: 6,
  giu: 6,
  jul: 7,
  juil: 7,
  lug: 7,
  aug: 8,
  aoû: 8,
  ago: 8,
  sep: 9,
  set: 9,
  oct: 10,
  okt: 10,
  ott: 10,
  nov: 11,
  // Finnish "marraskuu", which would otherwise read as March.
  marr: 11,
  dec: 12,
  dez: 12,
  déc: 12,
  dic: 12,
};

function monthNumber(name: string): number | undefined {
  const lower = name.toLowerCase();
  return MONTHS[lower.slice(0, 4)] ?? MONTHS[lower.slice(0, 3)];
}

const DAY_MS = 86_400_000;

const AGE_UNITS: [RegExp, number][] = [
  [/^(?:seconds?|sekunden?|secondes?|segundos?|second[oi])$/iu, 1000],
  [/^(?:minutes?|minuten?|minutos?|minut[oi])$/iu, 60_000],
  [/^(?:hours?|stunden?|heures?|horas?|or[ae])$/iu, 3_600_000],
  [/^(?:days?|tag(?:en?)?|jours?|días?|giorn[oi])$/iu, DAY_MS],
  [/^(?:weeks?|wochen?|semaines?|semanas?|settiman[ae])$/iu, 7 * DAY_MS],
];

// "3 days ago", "vor 3 Tagen", "il y a 3 jours", "hace 3 días", "3 giorni fa"
const AGE_LABELS = [
  /^(\d{1,4}) (\p{L}+) ago$/iu,
  /^vor (\d{1,4}|einem|einer) (\p{L}+)$/iu,
  /^il y a (\d{1,4}|une?) (\p{L}+)$/iu,
  /^hace (\d{1,4}|una?) (\p{L}+)$/iu,
  /^(\d{1,4}|una?)[ '’](\p{L}+) fa$/iu,
];

/** Milliseconds per unit and unit count of a short relative label. */
function parseAge(text: string): { count: number; unit: number } | undefined {
  for (const label of AGE_LABELS) {
    const match = label.exec(text);
    const unit =
      match && AGE_UNITS.find(([pattern]) => pattern.test(match[2]))?.[1];

    if (match && unit) {
      // The words are all forms of "one".
      return { count: /^\d+$/u.test(match[1]) ? Number(match[1]) : 1, unit };
    }
  }

  return undefined;
}

// Markets that write numeric dates month first.
const MONTH_FIRST_MARKETS = new Set(["en-US", "en-PH", "es-US"]);
// Canada mixes both orders.
const UNCLEAR_DATE_MARKETS = new Set(["en-CA", "fr-CA"]);

function isoDate(year: number, month: number, day: number) {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) {
    return undefined;
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  // Rejects rolled-over values such as 31 Feb.
  return date.getUTCDate() === day ? date.toISOString() : undefined;
}

type BingDateOptions = {
  /** Market the label was rendered for, to read "7/8/2026" correctly. */
  market?: string;
  /** Reference time for relative labels. */
  now?: number;
};

/**
 * Converts a date label from a Bing result to ISO 8601.
 *
 * Labels are read in English, German, French, Spanish and Italian. Absolute
 * dates are exact to the day. Short relative labels ("19 hours ago", "vor 3
 * Tagen") are resolved against `now` and cut to the precision of the label;
 * "2 months ago" and coarser are left out as too vague. A numeric date whose
 * day and month cannot be told apart is left out as well.
 */
export function parseBingDate(
  label: string | undefined,
  { market, now = Date.now() }: BingDateOptions = {},
): string | undefined {
  const text = normalizeText(label)?.replace(/[‎‏]/gu, "");

  if (!text || text.length > 40) {
    return undefined;
  }

  const age = parseAge(text);

  if (age) {
    // "3 days ago" is known to the day, "19 hours ago" to the hour.
    const precision = Math.min(age.unit, DAY_MS);
    const time =
      Math.floor((now - age.count * age.unit) / precision) * precision;
    return new Date(time).toISOString();
  }

  // "Jun 8, 2023", "June 8, 2023"
  const english = /^([a-z]{3,9})\.? (\d{1,2}), (\d{4})$/iu.exec(text);

  if (english) {
    const month = monthNumber(english[1]);
    return month
      ? isoDate(Number(english[3]), month, Number(english[2]))
      : undefined;
  }

  // "8. Juni 2023", "8 Jun 2023", "8. Dez. 2023", "8 juin 2023",
  // "8 de jun de 2023"
  const dayFirst =
    /^(\d{1,2})\.? (?:de )?(\p{L}{3,10})\.? (?:de )?(\d{4})$/iu.exec(text);

  if (dayFirst) {
    const month = monthNumber(dayFirst[2]);
    return month
      ? isoDate(Number(dayFirst[3]), month, Number(dayFirst[1]))
      : undefined;
  }

  // "2023-06-08", "2023/6/8"
  const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/u.exec(text);

  if (yearFirst) {
    return isoDate(
      Number(yearFirst[1]),
      Number(yearFirst[2]),
      Number(yearFirst[3]),
    );
  }

  const numeric = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/u.exec(text);

  if (!numeric) {
    return undefined;
  }

  const a = Number(numeric[1]);
  const b = Number(numeric[3]);
  const year = Number(numeric[4]);

  // Dotted and dashed dates are day first everywhere Bing uses them.
  if (numeric[2] !== "/" || a > 12) {
    return isoDate(year, b, a);
  }

  if (b > 12) {
    return isoDate(year, a, b);
  }

  if (a === b) {
    return isoDate(year, a, b);
  }

  // Both readings are valid dates: only a market with a known convention
  // settles it.
  if (!market || UNCLEAR_DATE_MARKETS.has(market)) {
    return undefined;
  }

  return MONTH_FIRST_MARKETS.has(market)
    ? isoDate(year, a, b)
    : isoDate(year, b, a);
}

/** Minutes covered by a time range, for Bing's `age-lt<minutes>` filters. */
export const TIME_RANGE_MINUTES: Record<TimeRange, number> = {
  day: 1440,
  week: 10_080,
  month: 44_640,
  year: 525_600,
};

const YEAR_MS = 366 * DAY_MS;

/**
 * True when a label is certainly more than a year old. An ambiguous
 * "2/8/2021" has no exact date but still names its year; a label without
 * either, such as "2 months ago", is not old.
 */
export function isOlderThanYear(
  label: string | undefined,
  options: BingDateOptions = {},
): boolean {
  const since = (options.now ?? Date.now()) - YEAR_MS;
  const date = parseBingDate(label, options);

  if (date) {
    return Date.parse(date) < since;
  }

  const year = /\b\d{4}\b/u.exec(label ?? "")?.[0];
  return year !== undefined && Number(year) < new Date(since).getUTCFullYear();
}
