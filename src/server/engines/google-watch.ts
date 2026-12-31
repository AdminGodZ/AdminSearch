// Reads what Google knows about watching a film or a series: which services
// have it, and the episodes of a season.

import type { SiteOffer } from "../../features/search/types.ts";
import { readGoogleQuery, readSitePage } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import { findSiteName } from "./site-names.ts";
import type { EngineCard, EngineInfoBox, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardWatch: '[data-attrid^="action:watch"]',
  cardWatchTitle: '[data-attrid="title"]',
  /** Next to the results it is only an extra, for the info box. */
  cardWatchSide: "#rhs",
  cardWatchSideList:
    '[data-attrid$="WatchAction"], [data-attrid$=":media_actions_wholepage"]',
  /** Says what it is for: "Where to watch" or "Play now". */
  cardWatchLabel: '[role="list"][aria-label]',
  cardSiteOffer: "a[href]:has(.bclEt), a[href]:has(.xdSppf)",
  cardWatchName: ".bclEt, .xdSppf",
  cardWatchTerms: ".rsj3fb, .eawvHd",
  cardWatchLogo: "img",
  /** The first one of a series: "Watch now on HBO MAX". */
  cardWatchFirst: ".W45d3 a[aria-label]",
  cardWatchFirstTerms: ".ZYHQ7e",

  /** The guide of a season, or its last episodes in a plain list. */
  cardEpisodes: '[data-rpos]:has(.yHqfHc), [data-rpos]:has([data-md="222"])',
  cardEpisodesNote: '[data-attrid*=":episode-guide"] .jxHSsd',
  cardEpisodesSeason: 'g-tabs [role="tab"]',
  cardEpisode: ".yHqfHc, .p1XRpd",
  cardEpisodeTitle: ".LE0iUb, .yEW76",
  cardEpisodeNote: ".njmQaf, .kYk4bd",
  cardEpisodeText: ".qrgQ6e, .KSFEMc",
  cardEpisodePicture: ".ZSbZ4 img[id]",
  /** Leads to all of them, if these are just a few. */
  cardEpisodesMore: "a[href]:has(.IFnjPb)",
};

const MAX_SERVICES = 24;
const MAX_EPISODE_SERVICES = 6;
const MAX_EPISODES = 40;
const MAX_SEASONS = 60;
const MAX_NOTES = 3;
const MAX_TITLE = 120;
const MAX_EPISODE_TEXT = 400;

type Selectors = typeof DEFAULTS;
type Service = SiteOffer<EngineSitePage>;

/** Each service once, with the logo that it has anywhere. */
function uniqueServices(services: Service[], max: number) {
  const unique = new Map<string, Service>();

  for (const service of services) {
    const key = service.page.site.toLowerCase();
    const known = unique.get(key);
    if (known) known.logo ??= service.logo;
    else if (unique.size < max) unique.set(key, service);
  }

  return [...unique.values()];
}

function readLogo(link: Element, html: string, selectors: Selectors) {
  const image = queryOne(link, selectors.cardWatchLogo);
  return readPicture(html, image);
}

function readServices(
  element: Element,
  html: string,
  title: string,
  selectors: Selectors,
): Service[] {
  return withHiddenParts(element, html)
    .flatMap((part) => queryAll(part, selectors.cardSiteOffer))
    .slice(0, MAX_SERVICES * 2)
    .flatMap((link): Service[] => {
      const read = createReader(link);
      const site = read(selectors.cardWatchName);
      return site
        ? [
            {
              page: readSitePage(site, link.attribs.href, title),
              terms: read(selectors.cardWatchTerms),
              logo: readLogo(link, html, selectors),
            },
          ]
        : [];
    });
}

/** The big button of a series, which names the service only in a sentence. */
function readFirstService(
  element: Element,
  html: string,
  title: string,
  selectors: Selectors,
): Service[] {
  const link = queryOne(element, selectors.cardWatchFirst);
  const site = findSiteName(elementAttr(link, "aria-label") ?? "");
  if (!link || !site) return [];

  return [
    {
      page: readSitePage(site, link.attribs.href, title),
      terms: createReader(link)(selectors.cardWatchFirstTerms),
      logo: readLogo(link, html, selectors),
    },
  ];
}

function isInside(element: Element, selector: string) {
  for (let node: Element | null = element; node; ) {
    if (matches(node, selector)) return true;
    node = node.parent && isElement(node.parent) ? node.parent : null;
  }
  return false;
}

/** Where to watch a film or play a game, for the info box. */
export function readGoogleServices(
  document: Document,
  html: string,
  title: string,
  extra: Record<string, string> = {},
): EngineInfoBox["offers"] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const lists = queryAll(document, selectors.cardWatchSideList).filter((list) =>
    isInside(list, selectors.cardWatchSide),
  );
  const offers = uniqueServices(
    [
      ...lists.flatMap((list) =>
        readFirstService(list, html, title, selectors),
      ),
      ...lists.flatMap((list) => readServices(list, html, title, selectors)),
    ],
    MAX_SERVICES,
  );
  const label = lists
    .map((list) =>
      elementAttr(queryOne(list, selectors.cardWatchLabel), "aria-label"),
    )
    .find(Boolean);

  return offers.length ? [{ title: shortText(label), notes: [], offers }] : [];
}

/** Where to watch a film, if that was the question. */
export function readGoogleWatch(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const title = createReader(document)(selectors.cardWatchTitle, MAX_TITLE);
  const list = queryAll(document, selectors.cardWatch).find(
    (element) => !isInside(element, selectors.cardWatchSide),
  );
  const services =
    list && title
      ? uniqueServices(readServices(list, html, title, selectors), MAX_SERVICES)
      : [];

  return title && services.length
    ? { kind: "watch", title, services }
    : undefined;
}

/** The episodes of the season that Google shows. */
export function readGoogleEpisodes(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardEpisodes);
  const title = createReader(document)(selectors.cardWatchTitle, MAX_TITLE);
  if (!card || !title) return undefined;

  const episodes = withHiddenParts(card, html)
    .flatMap((part) => queryAll(part, selectors.cardEpisode))
    .slice(0, MAX_EPISODES)
    .flatMap((element) => {
      const read = createReader(element);
      const name = read(selectors.cardEpisodeTitle, MAX_TITLE);
      if (!name) return [];

      const picture = queryOne(element, selectors.cardEpisodePicture);
      const services = readServices(
        element,
        html,
        `${title} ${name}`,
        selectors,
      );
      return [
        {
          title: name,
          note: read(selectors.cardEpisodeNote),
          text: read(selectors.cardEpisodeText, MAX_EPISODE_TEXT),
          picture: readPicture(html, picture),
          services: uniqueServices(services, MAX_EPISODE_SERVICES),
        },
      ];
    });
  if (!episodes.length) return undefined;

  return {
    kind: "episodes",
    title,
    notes: queryAll(card, selectors.cardEpisodesNote)
      .slice(0, MAX_NOTES)
      .flatMap((note) => shortText(elementText(note)) ?? []),
    seasons: queryAll(card, selectors.cardEpisodesSeason)
      .slice(0, MAX_SEASONS)
      .flatMap((tab) => {
        const name = shortText(elementText(tab));
        const query =
          elementAttr(tab, "aria-selected") === "true"
            ? undefined
            : readGoogleQuery(elementAttr(tab, "href"));
        return name ? [{ name, query }] : [];
      }),
    episodes,
    more: readGoogleQuery(
      elementAttr(queryOne(card, selectors.cardEpisodesMore), "href"),
    ),
    ...placeCard(document, card, extra),
  };
}
