// Google web search, through the real-browser lane (browser.ts).
//
// An HTTP client gets a page whose script checks the browser instead of
// results. A real browser passes that check by itself, once per session, and
// then gets the full page. Its markup already holds every result, so the tab
// is closed as soon as they have arrived.
//
// Google keeps the addresses of its results to itself. google-links.ts tells
// what can be read from a link, hidden-links.ts finds the address.

import type { SearchArea } from "../../features/search/types.ts";
import { browserLaneAvailable, browserLaneState } from "./browser.ts";
import { cutEnd } from "./fields.ts";
import { expectAnswer, readGoogleAnswer } from "./google-answer.ts";
import { readGoogleCards } from "./google-cards.ts";
import { readGoogleDetails } from "./google-details.ts";
import { readGoogleInfoBox } from "./google-info-box.ts";
import { createLinkUnlocker, readGoogleLink } from "./google-links.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  extractResultBlocks,
  extractSuggestions,
  finalizeResults,
  matchesAny,
  parseHtml,
  queryOne,
} from "./html.ts";
import { splitLanguage } from "./query.ts";
import { isUnrelatedPage } from "./relevance.ts";
import { readSiteName } from "./site-names.ts";
import {
  type BlockSignal,
  type Engine,
  EngineParseError,
  type EngineQuery,
  type EngineResult,
} from "./types.ts";

const ENDPOINT = "https://www.google.com/search";
const RESULTS_PER_PAGE = 10;
/**
 * How long a search waits for Google. It takes 550 to 850 ms, just longer
 * than most others wait for. The first search of a browser takes two to
 * three seconds, because Google checks it. A browser that nobody has started
 * yet needs five or six, too long for that.
 */
const PATIENCE_MS = { ready: 1_000, new: 3_000, starting: 3_000, stopped: 0 };
/**
 * After a quiet spell the same start can take longer than the five seconds a
 * search has. The answer and what else there is are shown even if late.
 */
const STARTUP_MS = 8_000;
/** Since December 2026 Google wants visitors to sign in from page four on. */
const MAX_PAGE = 3;
const DEFAULT_PAGE_MARKER = 'id="cnt"';
/** The footer; after it come only scripts and pictures, half of the page. */
const DEFAULT_PAGE_END = 'id="footcnt"';
/** With the weather, the scripts have the hours. They come 0.1 s later. */
const DEFAULT_DATA_MARKER = 'id="wob_wc"';
const DEFAULT_DATA_END = "google.pmc=";
/** The same for a flight with a leg that is closed, 0.05 s later. */
const DEFAULT_LEG_MARKER = 'class="JGD2rd JCzEY tNxQIb cZmqkf"';
const DEFAULT_LEG_END = "id:'_";
/** And for the trains of a day, 0.1 s later. */
const DEFAULT_TRIP_MARKER = 'class="OxsfJf"';
const DEFAULT_TRIP_END = "</html>";
/**
 * What has parts that open on a click: episodes, cinemas, events, a cast,
 * where to watch something, when a shop is open. The scripts have them, 0.1 s
 * later as well, and where the places of a list and the pictures are from.
 */
const DEFAULT_PART_MARKERS = [
  'class="yHqfHc"',
  'data-md="222"',
  ':showtimes"',
  'class="BC12y"',
  'class="NCvvle',
  "<wp-grid-tile",
  'WatchAction"',
  ':media_actions_wholepage"',
  'class="VkpGBb',
  'class="pLGvK',
  'data-md="1005"',
  'id="iur"',
  "<unit-heading",
].join("|");
const DEFAULT_PART_END = "</html>";
/**
 * Articles, posts, videos, products, jobs and results with a picture. Where
 * the pictures are comes 0.05 s later.
 */
const DEFAULT_PICTURE_MARKERS = [
  "data-news-doc-id=",
  'class="KYaZsb',
  'class="MYHjcd',
  'kb0PBd LnCrMe"',
  'class="rIRoqf"',
  'class="MtXiu',
  'class="e8hkHf',
  'PUpOsf"',
  'class="U7nKFf"',
  'class="IBHFx',
  "kc:/common:sideways",
  "/places/hotel/",
].join("|");
const DEFAULT_PICTURE_END = "google.pmc=";
const DEFAULT_PUZZLE_ATTRIBUTE = "data-chal";
/** "Zürich, Switzerland" and "Can't determine location" above the results. */
const DEFAULT_AREA_NAME = "#oFNiHe .BBwThe";
const DEFAULT_AREA_UNKNOWN = "#oFNiHe .gm7Ysb";
/** The token of a link below a result has this many bytes less around it. */
const PART_LINK_DIFFERENCE = 3;

const TIME_RANGES: Record<NonNullable<EngineQuery["timeRange"]>, string> = {
  day: "qdr:d",
  week: "qdr:w",
  month: "qdr:m",
  year: "qdr:y",
};

/** Google's codes for languages that it writes in its own way. */
const INTERFACE_LANGUAGES: Record<string, string> = {
  "pt-BR": "pt-BR",
  "pt-PT": "pt-PT",
  "zh-CN": "zh-CN",
  "zh-HK": "zh-HK",
  "zh-TW": "zh-TW",
  he: "iw",
  nb: "no",
  zh: "zh-CN",
};

/** Interface language and country for a search language such as "de-CH". */
export function googleLocale(
  language: string | undefined,
  interfaceLanguage = "en",
) {
  // Only the language changes then, results are still those for everyone.
  if (!language) return { hl: interfaceLanguage, gl: "US" };

  const { base, country } = splitLanguage(language);
  const hl =
    INTERFACE_LANGUAGES[`${base}-${country}`] ??
    INTERFACE_LANGUAGES[base] ??
    (base || "en");

  // Without a country, Google takes the one the server happens to be in.
  return { hl, gl: country ?? (hl === "en" ? "US" : undefined) };
}

/**
 * Where a search comes from, as Google's own page for trying out ads writes
 * it: a small protobuf message with the name of the place. Without it, the
 * server's address counts, and often enough Google cannot tell where that is.
 */
export function encodePlace(place: string) {
  const name = Buffer.from(place);
  const { length } = name;
  const size = length < 128 ? [length] : [(length & 127) | 128, length >> 7];
  const message = Buffer.from([8, 2, 16, 32, 34, ...size, ...name]);
  return `w ${message.toString("base64")}`;
}

/** Google names the place, or says that it needs one, only where it matters. */
function readArea(
  document: Document,
  extra: Record<string, string>,
): SearchArea | undefined {
  const name = elementText(
    queryOne(document, extra.areaName ?? DEFAULT_AREA_NAME),
  );
  if (name) return { name };
  return matchesAny(document, extra.areaUnknown ?? DEFAULT_AREA_UNKNOWN)
    ? {}
    : undefined;
}

/**
 * What Google shows of an address: "https://a.org › docs › page". Parts it
 * shortens ("page-na...") or names ("Expert Advice") are not in the address.
 */
function shownAddress(
  shown: string | undefined,
  siteName: string | undefined,
): { url: URL; complete: boolean } | undefined {
  const [origin = "", ...parts] = (shown ?? "")
    .split("›")
    .map((part) => part.trim());

  if (/^https?:\/\/\S+$/u.test(origin)) {
    const url = URL.parse(origin);

    if (!url) return undefined;

    const usable = parts.filter((part) => !/\s|\.\.\.|…/u.test(part));

    if (usable.length) url.pathname = `/${usable.join("/")}`;
    return { url, complete: usable.length === parts.length };
  }

  const site = readSiteName(siteName);
  return site && { url: site, complete: false };
}

/** The shown address itself, if it is as long as the hidden one. */
function completeAddress(
  shown: { url: URL; complete: boolean },
  length: number,
) {
  if (!shown.complete) return undefined;
  const { href } = shown.url;
  return [href, `${href}/`].find((address) => address.length === length);
}

export const googleEngine: Engine<null> = {
  id: "google",
  displayName: "Google",
  weight: 1,
  maxPage: MAX_PAGE,
  isAvailable: browserLaneAvailable,

  patienceMs() {
    return PATIENCE_MS[browserLaneState()];
  },

  startupMs() {
    return ["new", "ready"].includes(browserLaneState()) ? 0 : STARTUP_MS;
  },

  createSession() {
    return null;
  },

  buildRequest(query, { selectors }) {
    const { hl, gl } = googleLocale(query.language, query.interfaceLanguage);
    const params = new URLSearchParams({ q: query.query, hl });

    if (gl) params.set("gl", gl.toLowerCase());
    if (query.place) params.set("uule", encodePlace(query.place));
    // Without a value Google blurs explicit pictures, its own default.
    if (query.safeSearch === 0) params.set("safe", "off");
    if (query.safeSearch === 2) params.set("safe", "active");
    if (query.timeRange) params.set("tbs", TIME_RANGES[query.timeRange]);
    if (query.page > 1) {
      params.set("start", String((query.page - 1) * RESULTS_PER_PAGE));
    }

    return {
      method: "GET",
      url: `${ENDPOINT}?${params}`,
      browser: {
        document: selectors.extra.pageMarker ?? DEFAULT_PAGE_MARKER,
        until: selectors.extra.pageEnd ?? DEFAULT_PAGE_END,
        further: [
          {
            marker: selectors.extra.dataMarker ?? DEFAULT_DATA_MARKER,
            until: selectors.extra.dataEnd ?? DEFAULT_DATA_END,
          },
          {
            marker: selectors.extra.legMarker ?? DEFAULT_LEG_MARKER,
            until: selectors.extra.legEnd ?? DEFAULT_LEG_END,
          },
          {
            marker: selectors.extra.tripMarker ?? DEFAULT_TRIP_MARKER,
            until: selectors.extra.tripEnd ?? DEFAULT_TRIP_END,
          },
          ...(selectors.extra.partMarkers ?? DEFAULT_PART_MARKERS)
            .split("|")
            .map((marker) => ({
              marker,
              until: selectors.extra.partEnd ?? DEFAULT_PART_END,
            })),
          ...(selectors.extra.pictureMarkers ?? DEFAULT_PICTURE_MARKERS)
            .split("|")
            .map((marker) => ({
              marker,
              until: selectors.extra.pictureEnd ?? DEFAULT_PICTURE_END,
            })),
        ],
        ...(query.answer ? { more: expectAnswer(selectors.extra) } : {}),
      },
    };
  },

  detectBlock({ status, url, body }, { selectors }): BlockSignal | null {
    // Nobody gets past "unusual traffic" without solving a picture puzzle.
    if (URL.parse(url)?.pathname.startsWith("/sorry/")) {
      return { kind: "captcha", detail: `unusual traffic (HTTP ${status})` };
    }

    if (status === 429) return { kind: "rate-limited", detail: "HTTP 429" };
    if (status === 403) return { kind: "forbidden", detail: "HTTP 403" };
    if (status >= 400) return { kind: "unexpected", detail: `HTTP ${status}` };

    return body.includes(selectors.extra.pageMarker ?? DEFAULT_PAGE_MARKER)
      ? null
      : { kind: "unexpected", detail: "browser check did not pass" };
  },

  parse(html, query, { selectors, parseHtml: parse = parseHtml }) {
    const { extra } = selectors;
    const document: Document = parse(html);
    const blocks = extractResultBlocks(document, selectors);
    const unlock = createLinkUnlocker();
    const results: EngineResult[] = [];

    const readLink = (anchor: Element | null) => {
      const unlocked = unlock(
        elementAttr(anchor, extra.puzzleAttribute ?? DEFAULT_PUZZLE_ATTRIBUTE),
      );
      return (
        (unlocked ? readGoogleLink(unlocked) : undefined) ??
        readGoogleLink(elementAttr(anchor, "href") ?? "")
      );
    };

    for (const { block, title, snippet } of blocks) {
      if (!title) continue;

      const link = readLink(
        queryOne(block, extra.resultLink ?? "a[href]:has(h3)"),
      );

      if (!link) continue;

      const text = elementText(queryOne(block, extra.shownAddress ?? "cite"));
      const shown = shownAddress(
        text,
        elementText(queryOne(block, extra.siteName ?? ".VuuXrf")),
      );
      const site =
        "url" in link ? URL.parse(link.url)?.origin : shown?.url.origin;
      const { snippet: ownText, ...details } = readGoogleDetails(
        block,
        html,
        (anchor) => {
          const part = readLink(anchor);
          if (!part || "url" in part) return part;
          const length = part.length + PART_LINK_DIFFERENCE;
          return site
            ? { url: `${site}/`, hidden: { ...part, length } }
            : undefined;
        },
        extra,
      );
      // "Read more", in the language of the page.
      const invitation = elementText(
        queryOne(block, extra.snippetLink ?? ".VwiC3b > a:last-child"),
      );
      const result: EngineResult = {
        title,
        url: "",
        snippet: snippet ? cutEnd(snippet, invitation) : ownText,
        ...details,
      };

      if ("url" in link) {
        results.push({ ...result, url: link.url });
        continue;
      }

      if (!shown) continue;

      const address = completeAddress(shown, link.length);
      results.push(
        address
          ? { ...result, url: address }
          : { ...result, url: shown.url.href, hidden: link },
      );
    }

    const finalized = finalizeResults(results);

    if (!finalized.length && !matchesAny(document, selectors.noResults)) {
      throw new EngineParseError(
        "google",
        blocks.length
          ? `${blocks.length} result blocks but none had a usable link`
          : "no result blocks and no no-results marker",
      );
    }

    const correction = extra.correction
      ? elementText(queryOne(document, extra.correction))
      : undefined;

    // The results can be for the typed or for the corrected spelling.
    if (
      isUnrelatedPage(query.query, finalized) &&
      (!correction || isUnrelatedPage(correction, finalized))
    ) {
      throw new EngineParseError(
        "google",
        `${finalized.length} results that have nothing to do with the query`,
      );
    }

    return {
      results: finalized,
      suggestions: extractSuggestions(document, selectors),
      correction,
      extras:
        query.page === 1
          ? {
              area: readArea(document, extra),
              infoBox: readGoogleInfoBox(document, html, extra),
              cards: readGoogleCards(document, html, extra),
            }
          : undefined,
      hasMore: matchesAny(document, selectors.nextPage),
    };
  },

  readAnswer({ body, more }, { selectors }) {
    return readGoogleAnswer(body, more, selectors.extra);
  },
};
