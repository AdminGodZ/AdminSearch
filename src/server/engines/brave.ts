// Brave Search web scraper (https://search.brave.com/search).
//
// Brave paginates with a 0-based `offset` (one page = one step) and keeps all
// preferences in cookies, so requests need no warm-up. The session only holds
// the passes that clear Brave's automated check (see brave-pow.ts).
//
// Since late 2026 Brave cloaks organic result links as `/go/v1/<token>`
// (an anti-scraping measure, see https://brave.com/blog/google-goto-anti-scraping/).
// The token is encrypted; only Brave can turn it back into the target URL,
// either through its in-browser oblivious scheme or a plain server-side
// interstitial. For about half of the results no such request is needed: the
// page also shows their address, and the length of the token tells whether it
// is complete (see `shownAddress`). `parse` returns those and never the
// wrapper links: the other results are left out, and a page without any known
// address throws. The engine's `resolve` hook (used by the aggregator) fetches
// the interstitial of the first BRAVE_RESOLVE_LIMIT results still cloaked, in
// parallel, at the cost of one extra upstream request per resolved result.

import { selectAll, selectOne } from "css-select";

import type { AnyNode } from "domhandler";
import { textContent } from "domutils";

import { braveRecord, braveString, readBraveResults } from "./brave-data.ts";
import {
  BRAVE_ORIGIN,
  type BravePasses,
  bravePassCookie,
  clearBraveChallenge,
  createBravePasses,
  dropSpentPass,
} from "./brave-pow.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  extractResultBlocks,
  extractSuggestions,
  finalizeResults,
  matchesAny,
  normalizeText,
  parseHtml,
  queryAll,
} from "./html.ts";
import { acceptLanguageFor } from "./http.ts";
import { quoteBangs, splitLanguage } from "./query.ts";
import type { EngineSelectors } from "./selectors.ts";
import {
  type BlockSignal,
  type Engine,
  EngineBlockedError,
  type EngineContext,
  type EngineHttpRequest,
  type EngineHttpResponse,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
  type ParsedEnginePage,
  type SafeSearch,
  type TimeRange,
} from "./types.ts";

/** Brave serves at most 10 pages (offset 0..9). */
export const BRAVE_MAX_PAGE = 10;
/** Cloaked links resolved per results page (owner decision: top ~5). */
const BRAVE_RESOLVE_LIMIT = 5;
/**
 * With at least one usable result, stop waiting for slower links after this
 * long: a link that hangs would otherwise use up the 5 s engine budget and
 * take the whole page with it.
 */
const RESOLVE_GRACE_MS = 2_500;
/**
 * What a link token holds besides the encrypted address, in bytes. The
 * encryption keeps the length, so a token is this much longer than its URL.
 */
const TOKEN_OVERHEAD = 115;

export type BraveSession = BravePasses;

const SAFE_SEARCH: Record<SafeSearch, string> = {
  0: "off",
  1: "moderate",
  2: "strict",
};

const TIME_FILTER: Record<TimeRange, string> = {
  day: "pd",
  week: "pw",
  month: "pm",
  year: "py",
};

// Countries Brave offers in its region picker (lowercase ISO codes).
const BRAVE_COUNTRIES = new Set(
  "ar at au be br ca ch cl cn de dk es fi fr gb gr hk id in it jp kr mx my nl no nz ph pl pt ru sa se tr tw us za".split(
    " ",
  ),
);

// Default country for a bare language tag, so "de" gets German results.
const LANGUAGE_COUNTRY: Record<string, string> = {
  da: "dk",
  de: "de",
  el: "gr",
  es: "es",
  fi: "fi",
  fr: "fr",
  id: "id",
  it: "it",
  ja: "jp",
  ko: "kr",
  nb: "no",
  nl: "nl",
  no: "no",
  pl: "pl",
  pt: "pt",
  ru: "ru",
  sv: "se",
  tr: "tr",
  zh: "cn",
};

/** Brave `country` cookie for a query language ("all" = no region). */
export function braveCountryFor(language: string | undefined): string {
  const { base, country } = splitLanguage(language);
  const code = country?.toLowerCase() ?? LANGUAGE_COUNTRY[base];

  return code && BRAVE_COUNTRIES.has(code) ? code : "all";
}

/** Brave keeps its preferences in cookies; these go on every request. */
export function braveCookies(
  query: EngineQuery,
  session: BraveSession,
): Record<string, string> {
  return {
    ...bravePassCookie(session),
    safesearch: SAFE_SEARCH[query.safeSearch] ?? "moderate",
    country: braveCountryFor(query.language),
    // The UI language stays English so date prefixes keep one format; the
    // result language follows `country` and Accept-Language.
    ui_lang: "en-us",
    useLocation: "0",
    summarizer: "0",
  };
}

/**
 * Search URL for a query. Brave serves pages 1..BRAVE_MAX_PAGE only; a later
 * page throws instead of silently fetching the last one again (the
 * aggregator skips Brave there through `maxPage`).
 */
function braveSearchUrl(query: EngineQuery): string {
  const params = new URLSearchParams({
    q: quoteBangs(query.query),
    source: "web",
  });
  const page = Math.max(Math.trunc(query.page) || 1, 1);

  if (page > BRAVE_MAX_PAGE) {
    throw new RangeError(
      `Brave serves pages 1-${BRAVE_MAX_PAGE}, not page ${page}`,
    );
  }

  if (page > 1) {
    params.set("offset", String(page - 1));
    // Brave's own "Next" link turns spellcheck off for later pages.
    params.set("spellcheck", "0");
  }

  if (query.timeRange) {
    params.set("tf", TIME_FILTER[query.timeRange]);
  }

  return `${BRAVE_ORIGIN}/search?${params.toString()}`;
}

// --- Dates -----------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const RELATIVE_DATE =
  /^\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago$/iu;
const ABSOLUTE_DATE = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})$/u;
// "3 days ago -" or "Dec 12, 2025 -" at the start of a snippet.
const DATE_PREFIX =
  /^(\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|[A-Za-z]{3,9}\.?\s+\d{1,2},\s+\d{4})\s+[-–—]\s*/iu;

/**
 * Converts Brave's absolute date label ("Dec 12, 2025", "December 28, 2024")
 * to an ISO 8601 date. Relative labels ("3 days ago") return undefined:
 * they are only approximate.
 */
export function parseBraveDate(label: string | undefined): string | undefined {
  const text = normalizeText(label?.replace(/\s*[-–—]\s*$/u, ""));

  if (!text || RELATIVE_DATE.test(text)) {
    return undefined;
  }

  const match = ABSOLUTE_DATE.exec(text);

  if (!match) {
    return undefined;
  }

  const month = MONTHS[match[1].slice(0, 3).toLowerCase()];
  const day = Number(match[2]);
  const year = Number(match[3]);

  if (!month || day < 1 || day > 31) {
    return undefined;
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  if (date.getUTCMonth() !== month - 1) {
    return undefined;
  }

  return date.toISOString().slice(0, 10);
}

const MAX_SNIPPET_LENGTH = 500;

// Q&A snippets can carry a whole forum post; keep them result-sized.
function clampSnippet(text: string) {
  if (text.length <= MAX_SNIPPET_LENGTH) {
    return text;
  }

  // The limit can fall inside a surrogate pair; drop the lone half.
  const cut = text
    .slice(0, MAX_SNIPPET_LENGTH)
    .replace(/[\uD800-\uDBFF]$/u, "");
  const space = cut.lastIndexOf(" ");
  return `${space > MAX_SNIPPET_LENGTH * 0.8 ? cut.slice(0, space) : cut}…`;
}

/** Splits a leading "<date> -" label off a snippet. */
export function splitDatePrefix(snippet: string | undefined): {
  snippet?: string;
  dateLabel?: string;
} {
  const text = normalizeText(snippet);

  if (!text) {
    return {};
  }

  const match = DATE_PREFIX.exec(text);

  if (!match) {
    return { snippet: clampSnippet(text) };
  }

  const rest = normalizeText(text.slice(match[0].length));
  return {
    snippet: rest ? clampSnippet(rest) : undefined,
    dateLabel: match[1],
  };
}

// --- Parsing -----------------------------------------------------------------

export type BraveEntry = EngineResult & {
  /**
   * Set when Brave cloaked the link and its target is not known yet: the
   * `/go/v1/<token>` path to resolve.
   */
  goPath?: string;
};

export type BraveSerp = {
  entries: BraveEntry[];
  suggestions: string[];
  hasMore: boolean;
  /** Number of web result blocks before any filtering. */
  blockCount: number;
  noResults: boolean;
};

function goLinkPrefix(selectors: EngineSelectors) {
  return selectors.extra.goLinkPrefix ?? "/go/v1/";
}

/**
 * Classifies a result href: a direct http(s) target, a cloaked go link, or
 * neither (links into Brave Search itself, javascript:, junk). Other pages of
 * brave.com are results: they rank first for "brave browser".
 */
export function classifyBraveHref(
  href: string | undefined,
  selectors: EngineSelectors,
): { url?: string; goPath?: string } {
  if (!href) {
    return {};
  }

  let parsed: URL;

  try {
    parsed = new URL(href, BRAVE_ORIGIN);
  } catch {
    return {};
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {};
  }

  if (parsed.hostname !== "search.brave.com") {
    return { url: parsed.href };
  }

  return parsed.pathname.startsWith(goLinkPrefix(selectors))
    ? { goPath: parsed.pathname }
    : {};
}

/**
 * The target of a cloaked link, put together from the address Brave shows
 * above the result ("› wiki  › Purr"). It is only trusted when it is as long
 * as the encrypted one: Brave leaves out the query, the fragment and a
 * trailing slash. For many results it shows the menu path of the site
 * instead, which starts with spaces ("  › home  › why cats purr").
 */
export function shownAddress(
  goPath: string,
  shown: Record<string, unknown>,
): string | undefined {
  const scheme = braveString(shown.scheme);
  const host = braveString(shown.hostname);
  const path = braveString(shown.path);

  if (!scheme || !host || path === undefined || !/^(?:›|$)/u.test(path)) {
    return undefined;
  }

  const token = goPath.slice(goPath.lastIndexOf("/") + 1);
  // An http address is as long in the token as if it were https.
  const length =
    Buffer.from(token, "base64url").length -
    TOKEN_OVERHEAD -
    (scheme === "http" ? 1 : 0);
  const segments = path.split("›").map((segment) => segment.trim());
  const address = `${scheme}://${host}/${segments.filter(Boolean).join("/")}`;

  return [address, `${address}/`]
    .filter((candidate) => URL.canParse(candidate))
    .map((candidate) => new URL(candidate).href)
    .find((href) => href.length === length);
}

/** The addresses that `shownAddress` finds on a page, by link path. */
function readShownAddresses(html: string, selectors: EngineSelectors) {
  const addresses = new Map<string, string>();

  for (const row of readBraveResults(html, "search")?.rows ?? []) {
    const { goPath } = classifyBraveHref(braveString(row.url), selectors);
    const address = goPath && shownAddress(goPath, braveRecord(row.meta_url));
    const { url } = classifyBraveHref(address || undefined, selectors);

    if (goPath && url) {
      addresses.set(goPath, url);
    }
  }

  return addresses;
}

function hasNextPage(document: Document, selectors: EngineSelectors) {
  if (matchesAny(document, selectors.nextPage)) {
    return true;
  }

  // Fallback: a pagination link labelled "Next".
  const label = selectors.extra.nextLabel ?? "Next";
  return selectAll("#pagination-snippet a[href]", document).some(
    (link) => elementText(link) === label,
  );
}

/**
 * Parses a Brave results page into ordered entries. Cloaked results whose
 * address the page does not give away are kept (with `goPath`, `url` empty)
 * so a caller can resolve them in place.
 */
export function parseBraveSerp(
  html: string,
  selectors: EngineSelectors,
): BraveSerp {
  const document = parseHtml(html);
  const blocks = extractResultBlocks(document, selectors);
  const shown = readShownAddresses(html, selectors);
  const entries: BraveEntry[] = [];

  for (const block of blocks) {
    const { title } = block;
    const { url: href, goPath } = classifyBraveHref(block.url, selectors);
    const url = href ?? (goPath && shown.get(goPath));

    if (!title || (!url && !goPath)) {
      continue;
    }

    const split = splitDatePrefix(block.snippet);
    const publishedAt = parseBraveDate(block.date ?? split.dateLabel);
    const entry: BraveEntry = { url: url ?? "", title };

    if (split.snippet) {
      entry.snippet = split.snippet;
    }

    if (publishedAt) {
      entry.publishedAt = publishedAt;
    }

    if (goPath && !url) {
      entry.goPath = goPath;
    }

    entries.push(entry);
  }

  return {
    entries,
    suggestions: extractSuggestions(document, selectors),
    hasMore: hasNextPage(document, selectors),
    blockCount: blocks.length,
    noResults: matchesAny(document, selectors.noResults),
  };
}

function finishPage(
  serp: BraveSerp,
  entries: BraveEntry[],
  query: EngineQuery,
): ParsedEnginePage {
  // Entries that are still cloaked have no URL and are left out here.
  const results = finalizeResults(
    entries.map(({ goPath: _goPath, ...result }) => result),
  );

  if (results.length === 0) {
    if (serp.noResults && serp.blockCount === 0) {
      return { results: [], suggestions: serp.suggestions, hasMore: false };
    }

    const cloaked = serp.entries.filter((entry) => entry.goPath).length;
    throw new EngineParseError(
      "brave",
      cloaked > 0
        ? `all ${cloaked} results use cloaked /go/v1 links and none was resolved`
        : `${serp.blockCount} result blocks, none usable, and no no-results marker`,
    );
  }

  return {
    results,
    suggestions: serp.suggestions,
    hasMore: serp.hasMore && query.page < BRAVE_MAX_PAGE,
  };
}

/** Reads the destination from a `/go/v1/<token>` interstitial page. */
export function parseGoLinkInterstitial(
  html: string,
  selectors: EngineSelectors,
): string | undefined {
  const document = parseHtml(html);
  const target = selectOne<AnyNode, Element>(
    selectors.extra.goLinkTarget ?? "a.destination[href]",
    document,
  );
  const href = elementAttr(target, "href");

  if (!href) {
    return undefined;
  }

  const { url } = classifyBraveHref(href, selectors);
  return url;
}

export type ResolveOptions = {
  /** Resolve at most this many cloaked results (default: all). */
  limit?: number;
  /** Parallel interstitial requests (default 4). */
  concurrency?: number;
  /** Called for a block that arrives after the page was returned. */
  onLateBlock?: (block: BlockSignal) => void;
};

/**
 * Turns cloaked entries into real URLs by fetching Brave's no-JavaScript
 * interstitial for each one. Entries that fail to resolve are dropped.
 *
 * A go link answers either with the interstitial page (HTTP 200, the target
 * in `a.destination`) or with a redirect to the target. Redirects to other
 * sites are not followed by the HTTP client: the 3xx comes back and its
 * Location is the target, so the destination itself is never requested.
 * When any interstitial request is a block (captcha, 429, 403) the whole
 * page fails with EngineBlockedError, or `onLateBlock` hears of it if the
 * page was already returned. A single broken or hanging link is just dropped.
 */
export async function resolveCloakedEntries(
  entries: BraveEntry[],
  selectors: EngineSelectors,
  fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
  options: ResolveOptions = {},
): Promise<BraveEntry[]> {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const pending = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !entry.url && entry.goPath)
    .slice(0, limit);
  const resolved = new Map<number, string>();
  let blocked: BlockSignal | undefined;
  let cursor = 0;
  let expired = false;

  async function worker() {
    while (cursor < pending.length && !blocked && !expired) {
      const { entry, index } = pending[cursor];
      cursor += 1;
      let response: EngineHttpResponse;
      let url: string | undefined;

      try {
        response = await fetchPage({
          url: `${BRAVE_ORIGIN}${entry.goPath}`,
          method: "GET",
          headers: { referer: `${BRAVE_ORIGIN}/` },
        });
        url = goLinkTarget(response, selectors);
      } catch {
        // One failed or unreadable link must not fail the whole page.
        continue;
      }

      if (url) {
        resolved.set(index, url);
        continue;
      }

      const block = detectBraveBlock(response, selectors);

      if (block && block.kind !== "unexpected") {
        blocked ??= { ...block, detail: `cloaked link: ${block.detail}` };
      }
    }
  }

  const work = Promise.all(
    Array.from({ length: Math.min(concurrency, pending.length) }, worker),
  );
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    work,
    new Promise((resolve) => {
      timer = setTimeout(resolve, RESOLVE_GRACE_MS);
    }),
  ]);
  clearTimeout(timer);

  if (resolved.size > 0 || entries.some((entry) => entry.url)) {
    expired = true;
  } else {
    await work;
  }

  if (blocked) {
    throw new EngineBlockedError("brave", blocked);
  }

  void work.then(() => {
    if (blocked) options.onLateBlock?.(blocked);
  });

  return entries.flatMap((entry, index) => {
    const { goPath: _goPath, ...rest } = entry;
    const url = entry.url || resolved.get(index);
    return url ? [{ ...rest, url }] : [];
  });
}

/** The target of one go-link response, or undefined when it has none. */
function goLinkTarget(
  response: EngineHttpResponse,
  selectors: EngineSelectors,
) {
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");

    if (!location) {
      return undefined;
    }

    try {
      return classifyBraveHref(new URL(location, response.url).href, selectors)
        .url;
    } catch {
      return undefined;
    }
  }

  if (response.status !== 200 || detectBraveBlock(response, selectors)) {
    return undefined;
  }

  // A redirect to another page of brave.com is same-site, so the client has
  // already followed it.
  return (
    classifyBraveHref(response.url, selectors).url ??
    parseGoLinkInterstitial(response.body, selectors)
  );
}

// --- Block detection ---------------------------------------------------------

// Challenge markers are searched only inside inline <script> elements and
// must contain an unescaped double quote. A query Brave echoes into a script
// is always a JS string literal (its quotes escaped as \"), and elsewhere
// in the page it is text or an attribute, so a search for 'page:"/captcha"'
// cannot produce a marker. The real captcha page carries both in its
// SvelteKit data: `page:"/captcha"` and `challengeSet:{set_token:"...`.
const DEFAULT_CAPTCHA_MARKERS = 'page:"/captcha"|challengeSet:{set_token:"';

function isChallengePage(
  body: string,
  markers: string[],
  selectors: EngineSelectors | undefined,
) {
  // Cheap check first; only build a DOM when a marker might be in a script.
  if (!markers.some((marker) => body.includes(marker))) {
    return false;
  }

  try {
    const document = parseHtml(body);

    return (
      queryAll(document, "script").some((script) => {
        const code = textContent(script);
        return markers.some((marker) => code.includes(marker));
      }) &&
      // Genuine web results prove the page is not the challenge.
      !(selectors && extractResultBlocks(document, selectors).length > 0)
    );
  } catch {
    return false;
  }
}

export function detectBraveBlock(
  response: EngineHttpResponse,
  selectors?: EngineSelectors,
): BlockSignal | null {
  const markers = (selectors?.extra.captchaMarkers ?? DEFAULT_CAPTCHA_MARKERS)
    .split("|")
    .filter(Boolean);
  let path = "";

  try {
    path = new URL(response.url).pathname;
  } catch {
    // Keep checking the status and body.
  }

  const challenge =
    path.startsWith("/captcha") ||
    isChallengePage(response.body, markers, selectors);

  if (challenge) {
    return {
      kind: "captcha",
      detail: `challenge page (HTTP ${response.status}${path ? ` ${path}` : ""})`,
    };
  }

  if (response.status === 429) {
    return { kind: "rate-limited", detail: "HTTP 429" };
  }

  if (response.status === 403) {
    return { kind: "forbidden", detail: "HTTP 403" };
  }

  if (response.status !== 200) {
    return { kind: "unexpected", detail: `HTTP ${response.status}` };
  }

  return null;
}

// --- Engine --------------------------------------------------------------------

export type BraveEngine = Engine<BraveSession> & {
  /**
   * Like `parse`, but resolves cloaked `/go/v1` links through `fetchPage`
   * (one upstream request per cloaked result). Opt-in.
   */
  resolvePage(
    html: string,
    query: EngineQuery,
    ctx: EngineContext<BraveSession>,
    fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
    options?: ResolveOptions,
  ): Promise<ParsedEnginePage>;
};

export const braveEngine: BraveEngine = {
  id: "brave",
  displayName: "Brave",
  weight: 1,
  maxPage: BRAVE_MAX_PAGE,

  createSession: createBravePasses,

  buildRequest(query, { session }) {
    return {
      url: braveSearchUrl(query),
      method: "GET",
      headers: {
        "accept-language": acceptLanguageFor(query.language),
        referer: `${BRAVE_ORIGIN}/`,
      },
      cookies: braveCookies(query, session),
    };
  },

  detectBlock(response, ctx) {
    return detectBraveBlock(response, ctx?.selectors);
  },

  clearChallenge(response, { session, onCheck }, fetchPage, request) {
    return clearBraveChallenge(response, request, session, fetchPage, onCheck);
  },

  updateSession(response, _query, { session }) {
    dropSpentPass(response, session);
  },

  parse(html, query, ctx) {
    const serp = parseBraveSerp(html, ctx.selectors);
    return finishPage(serp, serp.entries, query);
  },

  resolve(html, query, ctx, fetchPage) {
    // Brave can ask for its check on a link request too.
    const fetchLink = async (link: EngineHttpRequest) => {
      const request = { ...link, cookies: bravePassCookie(ctx.session) };
      const response = await fetchPage(request);

      return detectBraveBlock(response)?.kind === "captcha" &&
        (await clearBraveChallenge(
          response,
          request,
          ctx.session,
          fetchPage,
          ctx.onCheck,
        ))
        ? fetchPage({ ...link, cookies: bravePassCookie(ctx.session) })
        : response;
    };

    return this.resolvePage(html, query, ctx, fetchLink, {
      limit: BRAVE_RESOLVE_LIMIT,
      concurrency: BRAVE_RESOLVE_LIMIT,
      onLateBlock: ctx.onLateBlock,
    });
  },

  async resolvePage(html, query, ctx, fetchPage, options) {
    const serp = parseBraveSerp(html, ctx.selectors);
    const entries = await resolveCloakedEntries(
      serp.entries,
      ctx.selectors,
      fetchPage,
      options,
    );
    return finishPage(serp, entries, query);
  },
};
