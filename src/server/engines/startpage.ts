// Startpage scraper.
//
// Startpage's search form carries an `sc` token that is read from the
// homepage form and cached in the session. Language, region and the family
// filter travel as form fields (`language`, `qsr`, `qadf`), never as a
// per-request cookie: an explicit Cookie header is resent unchanged on every
// redirect hop, which loops Startpage's post-challenge replay redirect.
// Pagination re-posts the hidden fields of the "next" form, cached per query.
//
// Startpage sits behind Anubis. Its proof-of-work page is solved
// automatically (owner decision; see anubis.ts), once per process at a time,
// and the pass cookie then lives in the engine's cookie jar. Human CAPTCHAs
// (/sp/captcha) are only reported, never solved.

import { type Document, type Element, isTag } from "domhandler";
import { LRUCache } from "lru-cache";

import { parseAnubisChallenge, passAnubisChallenge } from "./anubis.ts";
import {
  elementAttr,
  extractResultBlocks,
  extractSuggestions,
  finalizeResults,
  matchesAny,
  normalizeText,
  parseHtml,
  queryAll,
  queryOne,
} from "./html.ts";
import { acceptLanguageFor } from "./http.ts";
import { splitLanguage } from "./query.ts";
import type { EngineSelectors } from "./selectors.ts";
import type {
  BlockSignal,
  Engine,
  EngineHttpRequest,
  EngineHttpResponse,
  EngineQuery,
  EngineResult,
  PageContext,
  ParsedEnginePage,
} from "./types.ts";
import { EngineBlockedError, EngineParseError } from "./types.ts";

const ORIGIN = "https://www.startpage.com";
const HOME_URL = `${ORIGIN}/`;
const SEARCH_URL = `${ORIGIN}/sp/search`;

/** How long an `sc` token is reused before the homepage is fetched again. */
const SC_TTL_MS = 30 * 60_000;
/** After a block or a failed solve, skip warm-up and solving for this long. */
export const CHALLENGE_COOLDOWN_MS = 5 * 60_000;
/** Solving must leave room for the search in the 5 s engine budget. */
const SOLVE_TIME_LIMIT_MS = 3_000;
const PAGE_FORM_TTL_MS = 30 * 60_000;

export type StartpageSession = {
  sc?: { value: string; fetchedAt: number };
  /** Last block that could not be cleared; starts the cool-down. */
  challengedAt?: number;
  anubis: {
    /** The one solve in flight for this process, shared by all queries. */
    inflight?: Promise<boolean>;
    passedAt?: number;
    lastSolveMs?: number;
    lastFailure?: string;
  };
  /** Hidden fields of the "next page" form, keyed by query and page. */
  pageForms: LRUCache<string, Record<string, string>>;
};

// Startpage names languages by word, not by code.
const LANGUAGE_NAMES: Record<string, string> = {
  da: "dansk",
  de: "deutsch",
  en: "english",
  es: "espanol",
  fi: "suomi",
  fr: "francais",
  it: "italiano",
  nb: "norsk",
  nl: "nederlands",
  no: "norsk",
  pl: "polski",
  pt: "portugues",
  sv: "svenska",
  tr: "turkce",
};

// Same values as the `qadf` field of Startpage's own forms.
const SAFE_SEARCH: Record<EngineQuery["safeSearch"], string> = {
  0: "none",
  1: "moderate",
  2: "heavy",
};

const TIME_RANGES: Record<NonNullable<EngineQuery["timeRange"]>, string> = {
  day: "d",
  week: "w",
  month: "m",
  year: "y",
};

const DEFAULT_ANUBIS_MARKER =
  "#anubis_challenge, script[src*='/.within.website/']";
const DEFAULT_CAPTCHA_MARKER = "form[action*='/sp/captcha']";

function now() {
  return Date.now();
}

function startpageLanguage(language: string | undefined) {
  return LANGUAGE_NAMES[splitLanguage(language).base];
}

/** Region code such as "de-CH", or "all" when the query has no region. */
function startpageRegion(language: string | undefined) {
  const { base, country } = splitLanguage(language);
  return base && country ? `${base}-${country}` : "all";
}

export function pageFormKey(query: EngineQuery, page: number) {
  return JSON.stringify([
    query.query,
    query.language ?? "",
    query.safeSearch,
    query.timeRange ?? "",
    page,
  ]);
}

function hiddenFields(form: Element) {
  const fields: Record<string, string> = {};

  for (const input of queryAll(form, "input[name]")) {
    const name = input.attribs.name;
    const type = (input.attribs.type ?? "text").toLowerCase();

    if (!name || type === "submit" || type === "button") {
      continue;
    }

    fields[name] = input.attribs.value ?? "";
  }

  return fields;
}

function closestForm(element: Element | null) {
  let current: Element | null = element;

  while (current) {
    if (current.name === "form") {
      return current;
    }

    const parent = current.parent;
    current = parent && isTag(parent) ? parent : null;
  }

  return null;
}

/** Reads the `sc` token from any page that carries Startpage's search form. */
function extractScToken(document: Document, selectors: EngineSelectors) {
  return elementAttr(
    queryOne(document, selectors.extra.scInput ?? "input[name='sc']"),
    "value",
  );
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const LEADING_DATE =
  /^(?:(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?,? (\d{4})|([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4}))\s*(?:\.\.\.|…|[-–—·|:]|$)\s*/u;

/**
 * Splits a leading date such as "12 Dec 2025 ..." or "Dec 12, 2025 -" off a
 * snippet. Returns the ISO date (YYYY-MM-DD) and the remaining text. Without a
 * separator the date belongs to a sentence ("1 Jan 2024 marks ...").
 */
export function splitSnippetDate(snippet: string | undefined): {
  snippet?: string;
  publishedAt?: string;
} {
  if (!snippet) {
    return {};
  }

  const match = LEADING_DATE.exec(snippet);

  if (!match) {
    return { snippet };
  }

  const day = Number(match[1] ?? match[5]);
  const month = MONTHS[(match[2] ?? match[4] ?? "").toLowerCase()];
  const year = Number(match[3] ?? match[6]);

  if (month === undefined || day < 1 || day > 31) {
    return { snippet };
  }

  const date = new Date(Date.UTC(year, month, day));

  if (date.getUTCDate() !== day) {
    return { snippet };
  }

  return {
    snippet: normalizeText(snippet.slice(match[0].length)),
    publishedAt: date.toISOString().slice(0, 10),
  };
}

const INTERNAL_PATH = /^\/(?:av|clev|do|sp)(?:\/|$)/u;

function isStartpageHost(url: URL) {
  return (
    url.hostname === "startpage.com" || url.hostname.endsWith(".startpage.com")
  );
}

/**
 * Absolute result URL. Undefined for relative links, which are Startpage's
 * navigation or the `/clev` links of a hidden result block that traps bots,
 * and for its search, settings and proxy endpoints. Startpage's other pages
 * are results: they rank first for "startpage".
 */
export function resolveResultUrl(href: string | undefined): string | undefined {
  if (!href) {
    return undefined;
  }

  const url = URL.parse(href.startsWith("//") ? `https:${href}` : href);

  if (url && isStartpageHost(url) && INTERNAL_PATH.test(url.pathname)) {
    // Anonymous View links carry the real target in a query parameter.
    const target = url.searchParams.get("url") ?? url.searchParams.get("ep");

    return target && /^https?:\/\//iu.test(target)
      ? resolveResultUrl(target)
      : undefined;
  }

  return url?.href;
}

export function detectStartpageBlock(
  response: EngineHttpResponse,
  { selectors: { extra }, parseHtml: parse = parseHtml }: PageContext,
): BlockSignal | null {
  if (response.status === 429) {
    return { kind: "rate-limited", detail: "HTTP 429" };
  }

  if (response.status === 403) {
    return { kind: "forbidden", detail: "HTTP 403" };
  }

  let finalPath = "";

  try {
    finalPath = new URL(response.url).pathname;
  } catch {
    // Keep going with the body checks.
  }

  if (finalPath.startsWith("/sp/captcha")) {
    return { kind: "captcha", detail: `redirected to ${finalPath}` };
  }

  if (finalPath.startsWith("/.within.website/")) {
    return { kind: "captcha", detail: "Anubis challenge redirect" };
  }

  // Bans redirect to a static "Access Denied" page on the CDN.
  if (
    finalPath.includes("/error-pages/") ||
    response.body.includes("<title>Access Denied - Startpage</title>")
  ) {
    return { kind: "forbidden", detail: "Access Denied page" };
  }

  // Cheap string checks first; only build a DOM when a marker might match.
  const body = response.body;

  if (body.includes("anubis") || body.includes("captcha")) {
    try {
      const document = parse(body);

      if (matchesAny(document, extra.anubisMarker ?? DEFAULT_ANUBIS_MARKER)) {
        return { kind: "captcha", detail: "Anubis proof-of-work challenge" };
      }

      if (matchesAny(document, extra.captchaMarker ?? DEFAULT_CAPTCHA_MARKER)) {
        return { kind: "captcha", detail: "captcha form" };
      }
    } catch {
      // Not HTML we understand; let the parser decide.
    }
  }

  if (response.status < 200 || response.status >= 300) {
    return { kind: "unexpected", detail: `HTTP ${response.status}` };
  }

  return null;
}

function inCooldown(session: StartpageSession, time: number) {
  return (
    session.challengedAt !== undefined &&
    time - session.challengedAt < CHALLENGE_COOLDOWN_MS
  );
}

/**
 * Solves the Anubis proof-of-work in `response` and submits it. Startpage
 * then redirects back to the challenged page (replaying a challenged search
 * from its `sp_return` cookie), which also refreshes `sc`. Redirecting
 * anywhere else ends on the Access Denied page. At most one solve runs per
 * process; concurrent callers share its outcome. Anything that is not an
 * Anubis proof-of-work page returns false untouched.
 */
export function clearStartpageChallenge(
  response: EngineHttpResponse,
  ctx: { session: StartpageSession; selectors: EngineSelectors },
  fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
): Promise<boolean> {
  const { session, selectors } = ctx;

  if (session.anubis.inflight) {
    return session.anubis.inflight;
  }

  if (inCooldown(session, now()) || !parseAnubisChallenge(response.body)) {
    return Promise.resolve(false);
  }

  const attempt = (async () => {
    try {
      const result = await passAnubisChallenge(response, fetchPage, {
        timeLimitMs: SOLVE_TIME_LIMIT_MS,
      });
      session.anubis.lastSolveMs = result.solution?.elapsedMs;

      if (!result.passed) {
        session.anubis.lastFailure = result.reason;
        session.challengedAt = now();
        return false;
      }

      session.anubis.passedAt = now();
      session.anubis.lastFailure = undefined;
      session.challengedAt = undefined;

      // The replayed page is sometimes the Access Denied page even though
      // the pass cookie was set; the retried search then still works.
      if (!detectStartpageBlock(result.response, ctx)) {
        const sc = extractScToken(parseHtml(result.response.body), selectors);

        if (sc) {
          session.sc = { value: sc, fetchedAt: now() };
        }
      }

      return true;
    } catch (error) {
      session.anubis.lastFailure =
        error instanceof Error ? error.message : String(error);
      session.challengedAt = now();
      return false;
    } finally {
      session.anubis.inflight = undefined;
    }
  })();

  session.anubis.inflight = attempt;
  return attempt;
}

// Startpage renders "blocked" and "try again" notices where the no-results
// notice goes; its data names which one it is (see startpage-presenter.ts).
// A query echoed into that data has its quotes escaped and cannot match.
const FAILURE_NOTICE = /"display_type":"notice-noresults-(blocked|retry)"/u;

function throwOnFailureNotice(html: string) {
  const notice = FAILURE_NOTICE.exec(html)?.[1];

  if (notice === "blocked") {
    throw new EngineBlockedError("startpage", {
      kind: "forbidden",
      detail: "Web results blocked",
    });
  }

  if (notice === "retry") {
    throw new EngineParseError("startpage", "Web temporarily unavailable");
  }
}

function parseStartpage(
  html: string,
  document: Document,
  query: EngineQuery,
  {
    selectors,
    session,
  }: { selectors: EngineSelectors; session: StartpageSession },
): ParsedEnginePage {
  const blocks = extractResultBlocks(document, selectors);
  const results: EngineResult[] = [];

  for (const block of blocks) {
    const url = resolveResultUrl(block.url);

    if (!url || !block.title) {
      continue;
    }

    const { snippet, publishedAt } = splitSnippetDate(block.snippet);
    const result: EngineResult = { url, title: block.title };

    if (snippet) {
      result.snippet = snippet;
    }

    if (publishedAt) {
      result.publishedAt = publishedAt;
    }

    results.push(result);
  }

  const finalized = finalizeResults(results);

  if (finalized.length === 0) {
    throwOnFailureNotice(html);
  }

  if (finalized.length === 0 && !matchesAny(document, selectors.noResults)) {
    if (blocks.length === 0) {
      // A stale token or an unknown interstitial: start over next time.
      invalidateStartpageSession(session, query);
    }

    throw new EngineParseError(
      "startpage",
      blocks.length === 0
        ? "no result blocks and no no-results marker"
        : `${blocks.length} result blocks but none had a usable title and URL`,
    );
  }

  return {
    results: finalized,
    suggestions: extractSuggestions(document, selectors),
    hasMore: finalized.length > 0 && matchesAny(document, selectors.nextPage),
  };
}

/**
 * Drops the cached `sc` token and this query's cached next-page forms, so
 * the next query fetches the homepage again instead of reusing them.
 */
function invalidateStartpageSession(
  session: StartpageSession,
  query: EngineQuery,
) {
  session.sc = undefined;
  const prefix = pageFormKey(query, 0).replace(/0\]$/u, "");

  for (const key of [...session.pageForms.keys()]) {
    if (key.startsWith(prefix)) {
      session.pageForms.delete(key);
    }
  }
}

function baseForm(query: EngineQuery, session: StartpageSession) {
  // Same fields and defaults as the homepage search form (2026-12).
  const form: Record<string, string> = {
    query: query.query,
    abp: "0",
    abe: "0",
    t: "device",
    segment: "startpage.udog",
    lui: "english",
    language: startpageLanguage(query.language) ?? "english",
    cat: "web",
    abd: "0",
    qsr: startpageRegion(query.language),
    qadf: SAFE_SEARCH[query.safeSearch] ?? "moderate",
  };

  if (session.sc) {
    form.sc = session.sc.value;
  }

  if (query.timeRange) {
    form.with_date = TIME_RANGES[query.timeRange];
  }

  if (query.page > 1) {
    form.page = String(query.page);
  }

  return form;
}

export const startpageEngine: Engine<StartpageSession> = {
  id: "startpage",
  displayName: "Startpage",
  weight: 1,

  createSession() {
    return {
      anubis: {},
      pageForms: new LRUCache<string, Record<string, string>>({
        max: 200,
        ttl: PAGE_FORM_TTL_MS,
      }),
    };
  },

  // A blocked homepage (429, 403, Access Denied, a human captcha, or an
  // Anubis challenge that could not be passed) throws EngineBlockedError, so
  // the search itself is never sent into the same block. During the
  // cool-down after such a block the warm-up is skipped and the search goes
  // out cold, as the health tracker's probe. Network errors and unexpected
  // statuses also fall back to a cold search.
  async prepare(_query, ctx, fetchPage) {
    const { session } = ctx;
    const time = now();

    if (session.sc && time - session.sc.fetchedAt < SC_TTL_MS) {
      return;
    }

    if (inCooldown(session, time)) {
      return;
    }

    let response: EngineHttpResponse;

    try {
      response = await fetchPage({ url: HOME_URL, method: "GET" });
    } catch {
      // A cold search without `sc` still works most of the time.
      return;
    }

    const block = detectStartpageBlock(response, ctx);

    if (!block) {
      const sc = extractScToken(parseHtml(response.body), ctx.selectors);
      session.sc = sc ? { value: sc, fetchedAt: time } : undefined;
      session.challengedAt = undefined;
      return;
    }

    session.sc = undefined;

    if (block.kind === "unexpected") {
      return;
    }

    // A solved challenge also brings the homepage (and `sc`) back.
    if (
      block.kind === "captcha" &&
      (await clearStartpageChallenge(response, ctx, fetchPage))
    ) {
      return;
    }

    session.challengedAt ??= time;
    throw new EngineBlockedError("startpage", {
      kind: block.kind,
      detail: `homepage warm-up: ${block.detail}`,
    });
  },

  buildRequest(query, ctx) {
    const { session } = ctx;
    const page = Math.max(1, Math.trunc(query.page) || 1);
    const normalized = { ...query, page };
    const cached =
      page > 1 ? session.pageForms.get(pageFormKey(query, page)) : undefined;
    const form = cached
      ? { ...cached, query: query.query }
      : baseForm(normalized, session);

    return {
      url: SEARCH_URL,
      method: "POST",
      headers: {
        "accept-language": acceptLanguageFor(query.language),
        origin: ORIGIN,
        referer: HOME_URL,
      },
      form,
    } satisfies EngineHttpRequest;
  },

  detectBlock: detectStartpageBlock,

  clearChallenge: clearStartpageChallenge,

  parse(html, query, ctx) {
    return parseStartpage(html, (ctx.parseHtml ?? parseHtml)(html), query, ctx);
  },

  updateSession(response, query, ctx) {
    const { session, selectors } = ctx;

    try {
      const document = (ctx.parseHtml ?? parseHtml)(response.body);
      const sc = extractScToken(document, selectors);

      if (sc) {
        session.sc = { value: sc, fetchedAt: now() };
      } else if (
        !matchesAny(document, selectors.result.container) &&
        !matchesAny(document, selectors.noResults)
      ) {
        // Neither results nor a no-results page: the token may be stale.
        session.sc = undefined;
      }

      if (!selectors.nextPage) {
        return;
      }

      const next = queryOne(document, selectors.nextPage);
      const form = closestForm(next);

      if (form) {
        const fields = hiddenFields(form);

        if (fields.query) {
          session.pageForms.set(pageFormKey(query, query.page + 1), fields);
        }
      }
    } catch {
      // Session updates are best effort.
    }
  },
};
