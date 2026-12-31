// Reads what Google shows of a result besides its title, address and text:
// what people think of it, what it costs, a picture, and where on the site
// to go from there.

import { createReader, shortText } from "./google-text.ts";
import { type Element, elementText, queryAll, queryOne } from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineResult } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** A line below the text, for example "4.7 (2,193) · 2 hr 45 min". */
  detailLine: ".kb0PBd > .YrbPuc, .ChPIuf, .GhToFd, .LIJNxd",
  detailRating: ".Y0A0hc",
  detailRatingValue: ".yi40Hd",
  detailRatingCount: ".RDApEe, .uDD5oe",
  /** "4.6 store rating (1.6K)" */
  detailRatingAbout: ".KJloJf:has(.Y0A0hc)",
  /** What sort of file it is, if it is not a web page. */
  detailFormat: ".ZGwO7 .q09DFd",
  detailPicture: ".LnCrMe .uhHOwf img, .rIRoqf .uhHOwf img",
  detailDuration: ".rIRoqf .c8rnLc",
  /** What a video says about itself. */
  detailVideoText: ".ITZIwc",
  shownAddress: "cite",
  /** Maybe with who is there: "YouTube · NBC Sports". */
  siteName: ".VuuXrf",
  /** A forum with answers. */
  detailAnswers: ".yaX1fe .Zv9Ied",
  detailAnswer: ".yaX1fe .nZ1RBb",
  /** Parts of the page, pages of the site, or other posts of a forum. */
  detailLink: ".X7DFsf.brKmxb, .mslg, .VNLkW",
  detailLinkText: ".zz3gNc",
  detailLinkFact: ".G1Rrjc",
};

const MAX_FACTS = 5;
/** Longer ones are explanations. */
const MAX_FACT = 60;
const MAX_LINKS = 6;
const MAX_TITLE = 120;
const MAX_TEXT = 300;

type Selectors = typeof DEFAULTS;
type Link = Pick<EngineResult, "hidden" | "url">;
type Details = Pick<
  EngineResult,
  "duration" | "facts" | "links" | "picture" | "quote" | "rating" | "snippet"
>;

/** For example "4.7" with "(2,193)", or "93%". */
function readRating(block: Element, selectors: Selectors): Details["rating"] {
  const read = createReader(block);
  const value = read(selectors.detailRatingValue);
  if (!value) return undefined;

  const [about = ""] = toFacts(read(selectors.detailRatingAbout));
  return {
    value,
    count: read(selectors.detailRatingCount)?.replace(/^\(|\)$/gu, ""),
    about: about.replace(value, "").trim() || undefined,
  };
}

function toFacts(text: string | undefined) {
  return (shortText(text, MAX_TEXT) ?? "")
    .split(" · ")
    .map((fact) => fact.replace(/^· ?|\s*\([^()]*\)$/gu, "").trim())
    .filter((fact) => fact.length > 1 && fact.length <= MAX_FACT);
}

/** "50+ answers" and "59 answers" */
function isCountOfSame(fact: string, other = "") {
  const [what, otherWhat] = [fact, other].map((text) =>
    text.replace(/^[\d.,+]+/u, ""),
  );
  return fact !== what && what === otherWhat;
}

/** The parts of a line that are not the rating. */
function readFacts(line: Element, selectors: Selectors) {
  const text = elementText(line) ?? "";
  const rating = [selectors.detailRatingAbout, selectors.detailRating]
    .map((selector) => elementText(queryOne(line, selector)))
    .find(Boolean);
  return toFacts(rating ? text.replace(rating, "·") : text);
}

function readLinks(
  block: Element,
  selectors: Selectors,
  readLink: (anchor: Element) => Link | undefined,
) {
  const links = queryAll(block, selectors.detailLink).flatMap((element) => {
    const anchor = queryOne(element, "a[href]") ?? element;
    const title = shortText(elementText(anchor), MAX_TITLE);
    const link = readLink(anchor);
    if (!title || !link) return [];

    const facts = queryAll(element, selectors.detailLinkFact).flatMap((fact) =>
      toFacts(elementText(fact)),
    );
    return [
      {
        ...link,
        title,
        snippet: createReader(element)(selectors.detailLinkText, MAX_TEXT),
        ...(facts.length ? { facts } : {}),
      },
    ];
  });
  // Many sites say the same about all of their pages.
  const texts = links.map(({ snippet }) => snippet);
  return links
    .slice(0, MAX_LINKS)
    .map((link) =>
      texts.indexOf(link.snippet) === texts.lastIndexOf(link.snippet)
        ? link
        : { ...link, snippet: undefined },
    );
}

/** What else there is about a result. Many have nothing of all this. */
export function readGoogleDetails(
  block: Element,
  html: string,
  readLink: (anchor: Element) => Link | undefined,
  extra: Record<string, string> = {},
): Details {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const read = createReader(block);
  // Instead of an address, videos and posts have "2.1K views · 3 years ago".
  const shown = read(selectors.shownAddress, MAX_TEXT);
  const author = read(selectors.siteName, MAX_TEXT)?.split(" · ")[1];
  const answers = read(selectors.detailAnswers);
  const facts = [
    read(selectors.detailFormat),
    ...(shown && !shown.includes("://") ? [author, ...toFacts(shown)] : []),
    answers,
    ...queryAll(block, selectors.detailLine).flatMap((line) =>
      readFacts(line, selectors),
    ),
  ]
    .filter((fact) => fact !== undefined)
    // "50+ answers" is less than "59 answers".
    .filter((fact) => fact === answers || !isCountOfSame(fact, answers));
  const links = readLinks(block, selectors, readLink);

  return {
    snippet: read(selectors.detailVideoText, MAX_TEXT),
    rating: readRating(block, selectors),
    facts: facts.length ? [...new Set(facts)].slice(0, MAX_FACTS) : undefined,
    quote: read(selectors.detailAnswer, MAX_TEXT),
    picture: readPicture(html, queryOne(block, selectors.detailPicture)),
    duration: read(selectors.detailDuration),
    links: links.length ? links : undefined,
  };
}
