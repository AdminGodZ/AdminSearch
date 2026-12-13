// Mojeek scraper (www.mojeek.com/search), an independent index with plain
// server-rendered HTML. No warm-up token and no pagination state: page N is
// addressed by the 1-based result offset `s`.
//
// Provider-specific behavior
// - `s=0` on the first page is treated as a bot and blocked, so page 1
//   sends no offset at all.
// - Language and region bias (`lb`, `arc`) must be cookies; as URL
//   parameters Mojeek answers "access denied".
// - Since 2026 Mojeek puts an ALTCHA proof-of-work page ("Verification
//   required", served with HTTP 200 and title "Captcha") in front of web
//   search for clients without its `chllg` cookie. The owner approved
//   solving this automated proof-of-work (see altcha.ts): clearChallenge
//   fetches /captcha/challenge, solves it and posts the payload to
//   /captcha/verify, which sets `chllg` (about 30 days) in the engine's
//   cookie jar. Any other CAPTCHA is only reported as a block.

import {
  AltchaError,
  encodeAltchaPayload,
  parseAltchaChallenge,
  solveAltcha,
} from "./altcha.ts";
import {
  elementText,
  extractResultBlocks,
  extractSuggestions,
  finalizeResults,
  matchesAny,
  normalizeText,
  parseHtml,
  queryOne,
} from "./html.ts";
import type { EngineSelectors } from "./selectors.ts";
import type {
  BlockEndpoint,
  BlockSignal,
  Engine,
  EngineHttpRequest,
  EngineHttpResponse,
  EngineQuery,
  EngineResult,
  ParsedEnginePage,
  TimeRange,
} from "./types.ts";
import { EngineBlockedError, EngineParseError } from "./types.ts";

const ORIGIN = "https://www.mojeek.com";
const ENDPOINT = `${ORIGIN}/search`;
const RESULTS_PER_PAGE = 10;
const NO_REGION = "none";
const DEFAULT_CAPTCHA_MARKER =
  ".captcha-wrap, altcha-widget, script[src*='altcha']";
const DEFAULT_BLOCKED_TEXT = "automated queries";
const DEFAULT_RESULTS_COUNT = ".results-count-container p";
const MOJEEK_HOSTS = ["mojeek.com", "mojeek.co.uk", "mojeek.de", "mojeek.fr"];
const DEFAULT_ALTCHA_MARKER = "altcha-widget, script[src*='altcha']";
// Never touch a page that also carries a human CAPTCHA.
const HUMAN_CAPTCHA = /recaptcha|hcaptcha|h-captcha|cf-turnstile|turnstile/iu;
// Counters seen so far are a few hundred; the cap and timeout keep a solve
// well inside the aggregator's 5 s per-engine budget.
const ALTCHA_MAX_NUMBER = 10_000;
const ALTCHA_SOLVE_TIMEOUT_MS = 2_500;
// After a failed attempt, report the block instead of re-solving at once.
const ALTCHA_RETRY_AFTER_MS = 5 * 60_000;
// A request sent before a verification finished can still come back
// challenged. Within this window (longer than any engine request may take)
// it retries once with the new cookie instead of verifying again.
const ALTCHA_RECENT_MS = 15_000;

/** Cookies that keep a verified client verified, persisted across restarts. */
export const MOJEEK_PERSISTED_COOKIES: readonly string[] = ["chllg"];

/**
 * Mojeek keeps no per-query state; the session only coordinates solving its
 * ALTCHA challenge. Mojeek bans a network that verifies repeatedly, so the
 * app hands one session to every Mojeek tab: at most one solve in flight and
 * one cool-down per process.
 */
export type MojeekSession = {
  altcha: {
    inflight?: Promise<boolean>;
    failedAt?: number;
    /** When the latest verification succeeded. */
    verifiedAt?: number;
    lastSolveMs?: number;
    lastFailure?: string;
  };
};

// Values offered by the `lb` select on mojeek.com/preferences (2026-12).
// Other languages get no language bias.
const LANGUAGE_BIAS = new Set([
  "af",
  "an",
  "ay",
  "bi",
  "br",
  "ca",
  "co",
  "cy",
  "da",
  "de",
  "dz",
  "en",
  "es",
  "fi",
  "fj",
  "fr",
  "ga",
  "gd",
  "gl",
  "hr",
  "ht",
  "ia",
  "id",
  "ie",
  "io",
  "it",
  "kw",
  "la",
  "lb",
  "li",
  "nb",
  "nl",
  "nn",
  "no",
  "oc",
  "pl",
  "pt",
  "rm",
  "rn",
  "rw",
  "sg",
  "so",
  "sq",
  "ss",
  "sv",
  "sw",
  "to",
  "ts",
  "ty",
  "vo",
  "wa",
  "xh",
  "zu",
]);

const TIME_RANGE_DAYS: Record<TimeRange, number> = {
  day: 1,
  week: 7,
  month: 31,
  year: 366,
};

/**
 * Maps a query language to Mojeek's language bias (`lb`) and region bias
 * (`arc`, lowercase ISO 3166 code or "none"). Without a country the region
 * stays "none": Mojeek would otherwise guess it from the server's IP.
 */
export function biasFor(language: string | undefined): {
  lb?: string;
  arc: string;
} {
  if (!language) {
    return { arc: NO_REGION };
  }

  const parts = language.trim().split(/[-_]/u);
  const lang = parts[0]?.toLowerCase() ?? "";
  const country = parts
    .slice(1)
    .reverse()
    .find((part) => /^[a-z]{2}$/iu.test(part))
    ?.toLowerCase();
  const arc = country ? (country === "uk" ? "gb" : country) : NO_REGION;

  return LANGUAGE_BIAS.has(lang) ? { lb: lang, arc } : { arc };
}

/** 1-based offset of the first result on a page; undefined for page 1. */
export function offsetFor(page: number): string | undefined {
  const normalized = Math.max(1, Math.trunc(page) || 1);
  return normalized === 1
    ? undefined
    : String((normalized - 1) * RESULTS_PER_PAGE + 1);
}

/**
 * Value for Mojeek's `since` filter (YYYYMMDD, UTC). Its relative keywords
 * have no "week", so every range is sent as a date for consistency.
 */
export function sinceFor(range: TimeRange, now: Date = new Date()): string {
  const since = new Date(now.getTime() - TIME_RANGE_DAYS[range] * 86_400_000);
  return since.toISOString().slice(0, 10).replaceAll("-", "");
}

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

/**
 * Parses Mojeek's result date ("02 Dec 2025 01:41", shown with `date=1`) to
 * ISO 8601. Mojeek gives no time zone; it is read as UTC.
 */
export function parseMojeekDate(value: string | undefined) {
  const match =
    /^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})(?: (\d{1,2}):(\d{2}))?$/iu.exec(
      value?.trim() ?? "",
    );

  if (!match) {
    return undefined;
  }

  const [, day, monthName, year, hours = "0", minutes = "0"] = match;
  const month = MONTHS.indexOf(monthName.toLowerCase());
  const date = new Date(
    Date.UTC(Number(year), month, Number(day), Number(hours), Number(minutes)),
  );

  // Rejects unknown months and rolled-over values such as 31 Feb.
  if (month < 0 || date.getUTCDate() !== Number(day) || Number(hours) > 23) {
    return undefined;
  }

  return date.toISOString();
}

/** Total hit count from "Results 1 to 10 from 860,892 in 0.08s". */
export function parseTotalResults(text: string | undefined) {
  const match = /\bfrom ([\d,.]+)/u.exec(text ?? "");
  const total = match ? Number(match[1].replace(/[,.]/gu, "")) : Number.NaN;
  return Number.isSafeInteger(total) ? total : undefined;
}

/** Returns the href when it is an absolute http(s) link off Mojeek itself. */
export function normalizeResultUrl(href: string | undefined) {
  if (!href) {
    return undefined;
  }

  let url: URL;

  try {
    url = new URL(href, ORIGIN);
  } catch {
    return undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return undefined;
  }

  // Relative links and links to Mojeek's own site are navigation
  // (verticals, paging, ad clicks), never organic results. Subdomains such
  // as blog.mojeek.com stay: they are genuine results for some queries.
  const host = url.hostname.toLowerCase().replace(/^www\./u, "");

  if (MOJEEK_HOSTS.includes(host)) {
    return undefined;
  }

  return url.href;
}

/** An ALTCHA proof-of-work page that clearChallenge may solve. */
export function isAltchaPage(body: string, selectors: EngineSelectors) {
  if (!/altcha/iu.test(body) || HUMAN_CAPTCHA.test(body)) {
    return false;
  }

  try {
    return matchesAny(
      parseHtml(body),
      selectors.extra.altchaMarker ?? DEFAULT_ALTCHA_MARKER,
    );
  } catch {
    return false;
  }
}

type FetchPage = (request: EngineHttpRequest) => Promise<EngineHttpResponse>;

/**
 * A 429 or 403 from the verification endpoints is a network block like one
 * from search: it must reach the engine-wide breaker, not end as a captcha.
 */
function throwIfNetworkBlock(
  response: EngineHttpResponse,
  endpoint: BlockEndpoint,
) {
  if (response.status === 429 || response.status === 403) {
    throw new EngineBlockedError("mojeek", {
      kind: response.status === 429 ? "rate-limited" : "forbidden",
      detail: `HTTP ${response.status} (${endpoint} endpoint)`,
      status: response.status,
      endpoint,
    });
  }
}

/**
 * Fetches, solves and submits one ALTCHA challenge. Resolves to true once
 * Mojeek confirms the solution (its `chllg` cookie is then in the jar).
 */
async function passAltcha(
  referer: string,
  session: MojeekSession,
  fetchPage: FetchPage,
): Promise<boolean> {
  const xhrHeaders = {
    accept: "*/*",
    referer,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };
  const challengeResponse = await fetchPage({
    url: `${ORIGIN}/captcha/challenge`,
    method: "GET",
    headers: xhrHeaders,
  });
  throwIfNetworkBlock(challengeResponse, "challenge");

  if (challengeResponse.status !== 200) {
    session.altcha.lastFailure = `challenge HTTP ${challengeResponse.status}`;
    return false;
  }

  const challenge = parseAltchaChallenge(challengeResponse.body);
  const solution = await solveAltcha(challenge, {
    maxNumber: ALTCHA_MAX_NUMBER,
    signal: AbortSignal.timeout(ALTCHA_SOLVE_TIMEOUT_MS),
  });

  if (!solution) {
    session.altcha.lastFailure = "no solution below the counter cap";
    return false;
  }

  session.altcha.lastSolveMs = solution.tookMs;
  // Mojeek's page posts the widget's form as multipart; it accepts the same
  // field URL-encoded.
  const verify = await fetchPage({
    url: `${ORIGIN}/captcha/verify`,
    method: "POST",
    headers: {
      ...xhrHeaders,
      origin: ORIGIN,
      "x-requested-with": "XMLHttpRequest",
    },
    form: { altcha: encodeAltchaPayload(challenge, solution) },
  });
  throwIfNetworkBlock(verify, "verify");
  let verdict: unknown;

  try {
    verdict = JSON.parse(verify.body);
  } catch {
    verdict = undefined;
  }

  const verified =
    verify.status === 200 &&
    typeof verdict === "object" &&
    verdict !== null &&
    (verdict as { ok?: unknown }).ok === true &&
    (verdict as { verified?: unknown }).verified === true;

  if (!verified) {
    session.altcha.lastFailure = `verify HTTP ${verify.status}: ${verify.body.slice(0, 120)}`;
  }

  return verified;
}

function isChallengePage(body: string, selectors: EngineSelectors) {
  if (!/altcha|captcha/iu.test(body)) {
    return false;
  }

  try {
    return matchesAny(
      parseHtml(body),
      selectors.extra.captchaMarker ?? DEFAULT_CAPTCHA_MARKER,
    );
  } catch {
    return false;
  }
}

export const mojeekEngine: Engine<MojeekSession> = {
  id: "mojeek",
  displayName: "Mojeek",
  weight: 1,

  createSession() {
    return { altcha: {} };
  },

  buildRequest(query: EngineQuery): EngineHttpRequest {
    const params = new URLSearchParams({ q: query.query });
    const offset = offsetFor(query.page);

    if (offset) {
      params.set("s", offset);
    }

    // Mojeek only has on/off; moderate and strict both turn it on.
    params.set("safe", query.safeSearch === 0 ? "0" : "1");
    // Shows each page's date (span.mdate) under its URL.
    params.set("date", "1");

    if (query.timeRange) {
      params.set("since", sinceFor(query.timeRange));
    }

    const { lb, arc } = biasFor(query.language);
    const cookies: Record<string, string> = { arc };

    if (lb) {
      cookies.lb = lb;
    }

    return {
      url: `${ENDPOINT}?${params.toString()}`,
      method: "GET",
      headers: {
        referer: `${ORIGIN}/`,
        "sec-fetch-site": "same-origin",
      },
      cookies,
    };
  },

  detectBlock(response: EngineHttpResponse, { selectors }): BlockSignal | null {
    const { status, body } = response;

    if (status === 429) {
      return { kind: "rate-limited", detail: "HTTP 429" };
    }

    if (isChallengePage(body, selectors)) {
      return {
        kind: "captcha",
        detail: `ALTCHA verification page (HTTP ${status})`,
      };
    }

    if (status === 403) {
      const text = selectors.extra.blockedText ?? DEFAULT_BLOCKED_TEXT;
      return {
        kind: "forbidden",
        detail: body.toLowerCase().includes(text.toLowerCase())
          ? `HTTP 403 (${text})`
          : "HTTP 403",
      };
    }

    if (status >= 400) {
      return { kind: "unexpected", detail: `HTTP ${status}` };
    }

    return null;
  },

  clearChallenge(response, { session, selectors }, fetchPage) {
    if (!isAltchaPage(response.body, selectors)) {
      return Promise.resolve(false);
    }

    const state = session.altcha;

    // Concurrent queries share the solve in flight; the cookie it earns
    // lands in the engine-wide jar, so every waiter may retry.
    if (state.inflight) {
      return state.inflight;
    }

    // Sent before the latest verification finished: retry once with the
    // cookie it earned. A retry that is challenged again is a block.
    if (
      state.verifiedAt !== undefined &&
      Date.now() - state.verifiedAt < ALTCHA_RECENT_MS
    ) {
      return Promise.resolve(true);
    }

    if (
      state.failedAt !== undefined &&
      Date.now() - state.failedAt < ALTCHA_RETRY_AFTER_MS
    ) {
      return Promise.resolve(false);
    }

    const attempt = passAltcha(response.url, session, fetchPage)
      .catch((error: unknown) => {
        if (error instanceof AltchaError) {
          state.lastFailure = error.message;
          return false;
        }
        throw error;
      })
      // Network errors, timeouts and blocks propagate without a cool-down
      // (a block bans the engine anyway); a rejected or unsolvable challenge
      // pauses solving for a while.
      .then((cleared) => {
        state.failedAt = cleared ? undefined : Date.now();
        if (cleared) state.verifiedAt = Date.now();
        return cleared;
      })
      .finally(() => {
        state.inflight = undefined;
      });

    state.inflight = attempt;
    return attempt;
  },

  parse(html, _query, { selectors }): ParsedEnginePage {
    const document = parseHtml(html);
    const blocks = extractResultBlocks(document, selectors);
    const results: EngineResult[] = [];

    for (const raw of blocks) {
      const url = normalizeResultUrl(raw.url);
      const title = normalizeText(raw.title);

      if (!url || !title) {
        continue;
      }

      const result: EngineResult = { url, title };
      const snippet = normalizeText(raw.snippet);
      const publishedAt = parseMojeekDate(raw.date);

      if (snippet) {
        result.snippet = snippet;
      }

      if (publishedAt) {
        result.publishedAt = publishedAt;
      }

      results.push(result);
    }

    const finalized = finalizeResults(results);

    // Result blocks that yield nothing mean broken selectors, whatever
    // no-results text the page (or a snippet) also contains.
    if (finalized.length === 0 && blocks.length > 0) {
      throw new EngineParseError(
        "mojeek",
        `${blocks.length} result blocks but none had a usable title and URL`,
      );
    }

    if (finalized.length === 0 && !matchesAny(document, selectors.noResults)) {
      throw new EngineParseError(
        "mojeek",
        "no result blocks and no no-results marker",
      );
    }

    const page: ParsedEnginePage = {
      results: finalized,
      suggestions: extractSuggestions(document, selectors),
      hasMore: finalized.length > 0 && matchesAny(document, selectors.nextPage),
    };
    const totalResults = parseTotalResults(
      elementText(
        queryOne(
          document,
          selectors.extra.resultsCount ?? DEFAULT_RESULTS_COUNT,
        ),
      ),
    );

    if (totalResults !== undefined) {
      page.totalResults = totalResults;
    }

    return page;
  },
};
