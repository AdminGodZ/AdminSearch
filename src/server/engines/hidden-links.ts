// Finding the address of results whose engine keeps it to itself (Google,
// see google-links.ts). Other engines list many of the same pages in the
// open. A hidden link gives away how long its address is, so a page on the
// same site with that length and the same title or path is the one.

import {
  mapCardPages,
  mapInfoBoxPages,
} from "../../features/search/lib/site-pages.ts";
import type { EngineExtras, EngineResult, EngineSitePage } from "./types.ts";
import { normalizeUrlKey } from "./url.ts";

/** Share of a title's words that another title has to repeat. */
const SAME_TITLE = 0.5;
const VERY_SAME_TITLE = 0.8;
/** Words of the title that tell unidentified results of a site apart. */
const KEY_WORDS = 4;

type KnownPage = { result: EngineResult; url: URL };

function siteOf(url: URL) {
  return url.hostname.toLowerCase().replace(/^(?:www|m)\./u, "");
}

/** "Medium" stands for medium.com and every blog under it. */
function isSameSite(site: string, other: string) {
  return other === site || other.endsWith(`.${site}`);
}

function wordsOf(title: string) {
  return title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** A shortened title without its dots and the word they cut in half. */
export function wholeWords(title: string) {
  return title.replace(/\S*(?:…|\.{2,})\s*$/u, "").trim();
}

function titleOverlap(title: string, other: string) {
  const words = wordsOf(wholeWords(title));
  const others = new Set(wordsOf(other));
  return words.length
    ? words.filter((word) => others.has(word)).length / words.length
    : 0;
}

/** "Baby Shark Dance - YouTube" without the "YouTube". */
function withoutSite(title: string, url: URL) {
  const site: string[] = wordsOf(url.hostname);
  return wordsOf(wholeWords(title))
    .filter((word) => !site.includes(word))
    .join(" ");
}

function decodedPath(url: URL) {
  try {
    return decodeURIComponent(url.pathname).toLowerCase();
  } catch {
    return url.pathname.toLowerCase();
  }
}

/** True when `url` has every part of the path that the engine shows. */
function hasShownPath(shown: URL, url: URL) {
  const parts = decodedPath(shown).split("/").filter(Boolean);
  const path = decodedPath(url);
  return parts.length > 0 && parts.every((part) => path.includes(part));
}

/**
 * Whether an address of `length` bytes can be another spelling of `url`: the
 * other scheme, with or without "www." or a slash at the end. Google's links
 * to YouTube lead to "http://m.youtube.com" first.
 */
function isOtherSpelling(url: URL, length: number) {
  const { hostname, pathname, protocol, search } = url;
  const difference = length - url.href.length;

  return (
    difference === (protocol === "https:" ? -1 : 1) ||
    difference === (hostname.startsWith("www.") ? -4 : 4) ||
    (!search && difference === (pathname.endsWith("/") ? -1 : 1)) ||
    (hostname === "www.youtube.com" && difference === -3)
  );
}

function findAddress({ title, url, hidden }: EngineResult, known: KnownPage[]) {
  const shown = URL.parse(url);

  if (!shown || !hidden) return undefined;

  const site = siteOf(shown);
  const matches = known
    .filter((other) => isSameSite(site, siteOf(other.url)))
    .map((other) => {
      // Every page of a site may have the name of the site in its title.
      const overlap = titleOverlap(
        withoutSite(title, other.url),
        other.result.title,
      );
      const exact = other.url.href.length === hidden.length;
      const accepted = exact
        ? overlap >= SAME_TITLE || hasShownPath(shown, other.url)
        : overlap >= VERY_SAME_TITLE &&
          titleOverlap(withoutSite(other.result.title, other.url), title) >=
            VERY_SAME_TITLE &&
          isOtherSpelling(other.url, hidden.length);
      return {
        url: other.url.href,
        score: accepted ? overlap + Number(exact) : -1,
      };
    })
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score);
  const [best, next] = matches.filter(
    ({ url }, index) =>
      matches.findIndex(
        (match) => normalizeUrlKey(match.url) === normalizeUrlKey(url),
      ) === index,
  );

  // Two pages that fit equally well: better no address than a wrong one.
  return best && best.score !== next?.score ? best.url : undefined;
}

/**
 * A part of a page in a wiki, which is named like its heading. Elsewhere it
 * could as well be a page of its own: "/guide#sizes" or "/guide/sizes".
 */
function findSection(page: string, { hidden, title }: EngineResult) {
  if (!hidden || !URL.parse(page)?.pathname.startsWith("/wiki/")) {
    return undefined;
  }

  const url = new URL(page);
  url.hash = title.replaceAll(" ", "_");
  return url.href.length === hidden.length ? url.href : undefined;
}

/** Whether an engine keeps an address of this result to itself. */
export function hidesAddress({ hidden, links }: EngineResult) {
  return Boolean(hidden || links?.some((link) => link.hidden));
}

/**
 * Returns `results` with the address of every hidden one that `known` lists
 * too. The rest stay as they are.
 */
export function identifyHiddenResults(
  results: EngineResult[],
  known: EngineResult[],
): EngineResult[] {
  if (!results.some(hidesAddress)) return results;

  const candidates = known.flatMap((result) => {
    const url = result.hidden ? null : URL.parse(result.url);
    return url ? [{ result, url }] : [];
  });

  const identify = (
    result: EngineResult,
    url = findAddress(result, candidates),
  ): EngineResult => {
    if (!url) return result;
    const { hidden: _hidden, ...rest } = result;
    return { ...rest, url };
  };

  return results.map((result) => {
    const { links, ...identified } = identify(result);
    if (!links) return identified;
    const page = identified.hidden ? undefined : identified.url;
    return {
      ...identified,
      links: links.map((link) =>
        identify(link, (page && findSection(page, link)) || undefined),
      ),
    };
  });
}

function lettersOf(name: string) {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * The home of a site that is only named: "Sally's Baking Addiction" is
 * sallysbakingaddiction.com, if one of the results is there.
 */
function findNamedSite(name: string, known: EngineResult[]) {
  const letters = lettersOf(name);

  for (const { url } of known) {
    const page = letters ? URL.parse(url) : null;
    const site = page && siteOf(page);
    if (
      site &&
      [site, site.slice(0, site.lastIndexOf("."))].some(
        (host) => lettersOf(host) === letters,
      )
    ) {
      return `${page.origin}/`;
    }
  }

  return "";
}

/** The same for the pages of everything that is shown besides the results. */
export function identifyExtras(
  extras: EngineExtras | undefined,
  known: EngineResult[],
): EngineExtras | undefined {
  const identify = (page: EngineSitePage): EngineSitePage => {
    if (!page.result) return page;
    const url = page.result.url || findNamedSite(page.site, known);
    const [result] = identifyHiddenResults([{ ...page.result, url }], known);
    return { ...page, result };
  };

  return (
    extras && {
      area: extras.area,
      infoBox: extras.infoBox && mapInfoBoxPages(extras.infoBox, identify),
      cards: extras.cards.map((card) => mapCardPages(card, identify)),
    }
  );
}

/**
 * The pages whose address is known from what is shown besides the results.
 * Google hides the address of a result, but not of a picture on that page.
 */
export function knownPages(extras: EngineExtras | undefined): EngineResult[] {
  const known: EngineResult[] = [];
  const collect = (page: EngineSitePage) => {
    if (page.result && !page.result.hidden) known.push(page.result);
    return page;
  };

  for (const card of extras?.cards ?? []) mapCardPages(card, collect);
  return known;
}

/** How an unidentified result with this address and title would be keyed. */
function hiddenKey(url: URL, title: string, length: number) {
  const words = wordsOf(title).slice(0, KEY_WORDS).join(" ");
  return `hidden:${siteOf(url)}:${length}:${words}`;
}

/** Comparison key of a result: its page, or image in an image search. */
export function resultKey(result: EngineResult): string | undefined {
  if (!result.hidden) return normalizeUrlKey(result.imageUrl ?? result.url);
  const url = URL.parse(result.url);
  return url ? hiddenKey(url, result.title, result.hidden.length) : undefined;
}

/** The key the same page has while its address is still unknown. */
export function unidentifiedKey(result: EngineResult): string | undefined {
  const url =
    result.hidden || result.imageUrl || !result.title
      ? null
      : URL.parse(result.url);
  return url ? hiddenKey(url, result.title, url.href.length) : undefined;
}
