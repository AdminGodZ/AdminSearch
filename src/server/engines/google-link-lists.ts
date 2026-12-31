// Reads the short lists of links between the results: papers from Google
// Scholar, and other sites that have a list of what is searched for.

import type { LinkItem } from "../../features/search/types.ts";
import { webUrl } from "./fields.ts";
import { readNamedPage } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardPapers: 'table:has(h3 a[href*="//scholar.google."])',
  cardPapersTitle: "h3",
  cardPaper: '[role="heading"][aria-level="3"]',
  cardPaperLink: 'a[href*="/scholar_url?"]',
  /** " - Zhang - Cited by 1136" */
  cardPaperNote: ".ZYHQ7e",
  /** The second kind is in the EU only. */
  cardSites: ".VRWtxb, .KYLHhb:has(.du278d)",
  cardSitesTitle: '[role="heading"]',
  cardSite: 'a.U7nKFf[href], [role="listitem"]:has(a.ddkIM)',
  cardSiteName: ".Tpa7qe, .du278d",
  cardSiteTitle: ".sxV3xc, .Yt787",
  cardSiteLogo: ".Ml5nD img, img.XNo5Ab",
};

const MAX_ITEMS = 10;
/** Google has other lists above its results. The results are of more use. */
const MIN_RESULTS = 2;
const MAX_TITLE = 200;

type Selectors = typeof DEFAULTS;
type Item = LinkItem<EngineSitePage>;

/** Google Scholar links to itself, with the address of the paper in it. */
function readPaperAddress(href: string | undefined) {
  const url = webUrl(href);
  return webUrl(url?.searchParams.get("url") ?? undefined);
}

function readPaper(element: Element, selectors: Selectors): Item[] {
  const link = queryOne(element, selectors.cardPaperLink);
  const title = shortText(elementText(link), MAX_TITLE);
  const url = readPaperAddress(elementAttr(link, "href"));
  if (!title || !url) return [];

  const note = createReader(element)(selectors.cardPaperNote);
  return [
    {
      title,
      page: {
        site: url.hostname.replace(/^www\./u, ""),
        result: { title, url: url.href },
      },
      facts: note?.replace(/^- /u, "").split(" - ") ?? [],
    },
  ];
}

function readSite(element: Element, html: string, selectors: Selectors) {
  const read = createReader(element);
  const site = read(selectors.cardSiteName);
  const title = read(selectors.cardSiteTitle, MAX_TITLE);
  if (!site || !title) return [];
  const link = matches(element, "a") ? element : queryOne(element, "a[href]");

  return [
    {
      title,
      page: readNamedPage(site, link?.attribs.href, title),
      facts: [],
      logo: readPicture(html, queryOne(element, selectors.cardSiteLogo)),
    },
  ];
}

/** Papers about the subject of the search, and sites with more of it. */
export function readGoogleLinkLists(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): (EngineCard | undefined)[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };

  const readList = (
    listSelector: string,
    titleSelector: string,
    itemSelector: string,
    readItem: (element: Element) => Item[],
  ): EngineCard | undefined => {
    const list = queryOne(document, listSelector);
    const title = list && createReader(list)(titleSelector, MAX_TITLE);
    if (!title) return undefined;

    const items = queryAll(list, itemSelector)
      .slice(0, MAX_ITEMS)
      .flatMap(readItem);
    const { after = 0 } = placeCard(document, list, extra);
    return items.length
      ? { kind: "links", title, items, after: Math.max(after, MIN_RESULTS) }
      : undefined;
  };

  return [
    readList(
      selectors.cardPapers,
      selectors.cardPapersTitle,
      selectors.cardPaper,
      (element) => readPaper(element, selectors),
    ),
    readList(
      selectors.cardSites,
      selectors.cardSitesTitle,
      selectors.cardSite,
      (element) => readSite(element, html, selectors),
    ),
  ];
}
