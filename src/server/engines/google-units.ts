// Reads the lists that Google shows in the EU, where the law does not let it
// put its own services first. A list of restaurants, hotels or trains has
// several sites there, such as OpenTable, Booking.com and Google itself, one
// below the other. The page has the lists of all of them, although only the
// first one is open. Another list has the websites of the places, railways or
// airlines themselves.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type {
  FaresCard,
  PlaceItem,
  SiteOffer,
} from "../../features/search/types.ts";
import { webUrl } from "./fields.ts";
import { readIsOpen } from "./google-hours.ts";
import { readNamedPage, readSitePage } from "./google-links.ts";
import { findBlock, placeCard } from "./google-place.ts";
import {
  type KnownPlace,
  readKnownPlaces,
  readMap,
  tidyName,
  toPhone,
  toQuery,
} from "./google-place-parts.ts";
import { withAllHiddenParts } from "./google-scripts.ts";
import { createReader, shortText, tidyDuration } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardUnit: ":has(> unit-heading)",
  cardUnitTitle: 'unit-heading [role="heading"]',
  /** "Feb 6 – 8", "Berlin – Rome", "Economy" */
  cardUnitNote: "subtitle-section > span:not([aria-hidden])",
  /** One site. What it has is in the element that its button opens. */
  cardUnitSite: ".dnXCYb[aria-controls]",
  cardUnitSiteName: ".JCzEY",
  cardUnitSiteAddress: ".WltAjf",
  cardUnitSiteLogo: ".Bn3gId img",
  /** "See more on OpenTable" */
  cardUnitMore: "browse-on-button a[href]",
  cardUnitMap: ".UI68kc img[id]",
  cardUnitRow: ".B2VR9",
  cardUnitName: ".ZhosBf",
  cardUnitPicture: ".zVq10e img",
  cardUnitLogo: "img.XNo5Ab",
  /** The rating with everything that is read out. */
  cardUnitStars: '.Y0A0hc[role="img"]',
  cardUnitRating: ".yi40Hd",
  cardUnitCount: ".RDApEe",
  /** What it is and how expensive it is, then where it is. */
  cardUnitLine: ".oYQBg",
  /** One text of several, such as the name of a train. */
  cardUnitPart: ".VBZLA",
  /** When it is open, in the same lines. */
  cardUnitStatus: ".cyspcb:not(.VBZLA):not(.hObAcc)",
  cardUnitColor: '[style*="color:"]',
  cardUnitPrice: ".rZFLMc, .dlh0Zd, .icEBKc",
  /** "from 2h 10m · Nonstop" */
  cardUnitWay: ".iAT3P, .x8um3b",
  cardUnitTime: ".GB13h",
  cardUnitDuration: ".ReUbhd",
  cardUnitFact: ".ayXJ2d",
  cardUnitFactLabel: ".ZYHQ7e",
  cardUnitFactValue: ".MBeuO",

  /** A place with its website. */
  cardUnitTile: 'supplier-unit-content [role="listitem"]',
  cardUnitTileName: ".Yt787",
  cardUnitTileLink: 'a.ddkIM, a[role="text"]',
  cardUnitTilePicture: ".pb66sc img",
  cardUnitTileStatus: ".uLRaP",
  /** What it is, and the address of the website. */
  cardUnitTilePart: ".ZJjBBf",
  /** What a hotel has. */
  cardUnitTileAbout: ".ApcqXe",
  cardUnitTilePrice: ".JNI6Yb",
  /** More about it opens on a click: a sentence, the address, a number. */
  cardUnitTileText: ".tDznUb",
  cardUnitTileFact: "a:has(.XNmIC)",

  /** "Similar to The Ritz London", below the results in all countries. */
  cardHotelTips: 'div:has(> .XNfAUb a[href*="/places/hotel/"])',
  cardHotelTipsTitle: '[role="heading"]',
  cardHotelTip: '[role="listitem"]',
};

/** Most have 10,000 to 20,000 characters, and some 100,000. */
const MAX_PICTURE = 30_000;
const UPLOADED = /^\/api\/picture\?photo=/u;
const MAX_SITES = 6;
const MAX_TIPS = 3;
const MAX_ROWS = 20;
const MAX_NOTES = 4;
const MAX_FACTS = 3;
const MAX_ABOUT = 200;
const MAX_ADDRESS = 160;
/** "www.beast-berlin.com" */
const HOST = /^(?:[a-z\d-]+\.)+[a-z]{2,}$/iu;
/** "4,9/5", as other lists have it without the end, or "8.4/10" */
const RATING = /^(\d{1,2}(?:[.,]\d)?)(?:\/(5|10))?$/u;

type Selectors = typeof DEFAULTS;
type Part = Document | Element;
type Place = PlaceItem<EngineSitePage>;
type PlacesCard = Extract<EngineCard, { kind: "places" }>;
type TrainsCard = Extract<EngineCard, { kind: "trains" }>;
type Trip = TrainsCard["lists"][number]["trips"][number];
type Site = {
  source: Pick<SiteOffer<EngineSitePage>, "logo" | "page">;
  parts: Part[];
};
type Unit = {
  element: Element;
  title: string;
  notes: string[];
  sites: Site[];
};

const queryParts = (parts: Part[], selector: string) =>
  parts.flatMap((part) => queryAll(part, selector));

const textsOf = (elements: Element[]) =>
  elements.flatMap(
    (element) =>
      shortText(elementText(element))?.replace(/^· |\s*·$/gu, "") || [],
  );

const withoutWww = (host: string) => host.toLowerCase().replace(/^www\./u, "");

/** The link around a row, which leads to the same thing on the other site. */
function readLink(row: Element) {
  return elementAttr(findBlock(row, "a[href]") ?? null, "href");
}

/** The logo of a site, which some lists give an address. */
function readLogo(html: string, image: Element | null) {
  return (
    readPicture(html, image) ?? toPictureAddress(elementAttr(image, "src"))
  );
}

function readSites(
  unit: Element,
  html: string,
  title: string,
  selectors: Selectors,
): Site[] {
  return queryAll(unit, selectors.cardUnitSite)
    .slice(0, MAX_SITES)
    .flatMap((button) => {
      const read = createReader(button);
      const name = read(selectors.cardUnitSiteName);
      const id = button.attribs["aria-controls"] ?? "";
      const content = /^[\w-]{1,100}$/u.test(id)
        ? queryOne(unit, `[id="${id}"]`)
        : null;
      if (!name || !content) return [];

      // Its scripts may hold a part for itself as well as for what is in it.
      const parts = withAllHiddenParts(content.parent as Element, html);
      const address = read(selectors.cardUnitSiteAddress);
      const [more] = queryParts(parts, selectors.cardUnitMore);
      return [
        {
          source: {
            page: readSitePage(
              name,
              more?.attribs.href,
              title,
              address ? webUrl(`https://${address}/`) : undefined,
            ),
            logo: readLogo(html, queryOne(button, selectors.cardUnitSiteLogo)),
          },
          parts,
        },
      ];
    });
}

function readUnits(document: Document, html: string, selectors: Selectors) {
  return queryAll(document, selectors.cardUnit).flatMap((element): Unit[] => {
    const title = createReader(element)(selectors.cardUnitTitle);
    if (!title) return [];

    return [
      {
        element,
        title: title.replace(" | ", " · "),
        notes: textsOf(queryAll(element, selectors.cardUnitNote)),
        sites: readSites(element, html, title, selectors),
      },
    ];
  });
}

function readRating(row: Element, selectors: Selectors): Place["rating"] {
  const read = createReader(row);
  const [, value, most = "5"] =
    RATING.exec(read(selectors.cardUnitRating) ?? "") ?? [];
  return value
    ? {
        value: most === "5" ? value : `${value}/${most}`,
        count: read(selectors.cardUnitCount)?.replace(/[()]/gu, ""),
      }
    : undefined;
}

/** The photo in the page, or a small one if that is larger than needed. */
function readPhoto(
  html: string,
  image: Element | null,
  place: KnownPlace | undefined,
) {
  const picture = readPicture(html, image);
  // The address of a photo that people uploaded leads to the full size.
  const isLarge =
    !picture || picture.length > MAX_PICTURE || UPLOADED.test(picture);
  return isLarge ? (place?.picture ?? picture) : picture;
}

function readStatus(
  element: Element | null,
  selectors: Selectors,
): Place["status"] {
  const text = shortText(elementText(element));
  return element && text
    ? { text, isOpen: readIsOpen(queryOne(element, selectors.cardUnitColor)) }
    : undefined;
}

type Known = ReadonlyMap<string, KnownPlace>;

function readPlace(
  row: Element,
  html: string,
  site: Site,
  known: Known,
  city: string,
  selectors: Selectors,
): Place[] {
  const read = createReader(row);
  const name = read(selectors.cardUnitName, MAX_ADDRESS);
  if (!name) return [];

  const [first, second] = queryAll(row, selectors.cardUnitLine);
  /** What a line says besides the stars and when it is open. */
  const partsOf = (line: Element | undefined) =>
    shortText(
      textWithout(
        line ?? null,
        `${selectors.cardUnitStars}, ${selectors.cardUnitStatus}`,
      ),
      MAX_ADDRESS,
    )
      ?.split("·")
      .map((part) => part.trim())
      .filter(Boolean) ?? [];
  const address = partsOf(second).join(" · ");
  const status = [second, first]
    .flatMap((line) =>
      line ? queryAll(line, selectors.cardUnitStatus).slice(-1) : [],
    )
    .at(0);
  const more = known.get(tidyName(name));
  const { site: siteName } = site.source.page;
  const home = site.source.page.result?.url;
  const page = readSitePage(
    siteName,
    readLink(row),
    name,
    home ? webUrl(home) : undefined,
  );

  return [
    {
      name,
      rating: readRating(row, selectors),
      notes: partsOf(first).slice(0, MAX_NOTES),
      address: address || undefined,
      status: readStatus(status ?? null, selectors),
      price: read(selectors.cardUnitPrice),
      picture: readPhoto(html, queryOne(row, selectors.cardUnitPicture), more),
      position: more?.position,
      query: toQuery(name, address || city),
      links: page.result ? [{ page }] : [],
    },
  ];
}

/** A place with its website, and what opens when somebody asks for more. */
function readTile(
  tile: Element,
  html: string,
  known: Known,
  city: string,
  selectors: Selectors,
): Place[] {
  const parts = withAllHiddenParts(tile, html);
  const find = (selector: string) => queryParts(parts, selector)[0] ?? null;
  const read = (selector: string, max?: number) =>
    shortText(elementText(find(selector)), max);
  const name = read(selectors.cardUnitTileName, MAX_ADDRESS);
  if (!name) return [];

  const more = known.get(tidyName(name));
  const about = textsOf(queryParts(parts, selectors.cardUnitTilePart));
  const site = about.find((text) => HOST.test(text));
  const link = elementAttr(find(selectors.cardUnitTileLink), "href");
  // The other address can also lead to who delivers or sells tickets.
  const isWebsite =
    site && withoutWww(webUrl(more?.url)?.hostname ?? "") === withoutWww(site);
  const page = site
    ? readNamedPage(site, isWebsite ? more?.url : link, name)
    : undefined;
  const facts = queryParts(parts, selectors.cardUnitTileFact).flatMap(
    (fact) => {
      const text = shortText(elementText(fact), MAX_ADDRESS);
      return text ? [{ text, href: fact.attribs.href ?? "" }] : [];
    },
  );
  const phone = facts.find(({ href }) => href.startsWith("tel:"));
  const address = facts.find(({ href }) => href.startsWith("/search?"))?.text;

  return [
    {
      name,
      rating: more?.rating ?? readRating(tile, selectors),
      notes: about
        .filter((text) => text !== site)
        .flatMap((text) => text.split(" · "))
        .slice(0, MAX_NOTES),
      address,
      phone: phone && toPhone(phone.text),
      status: readStatus(find(selectors.cardUnitTileStatus), selectors),
      price: read(selectors.cardUnitTilePrice),
      about:
        read(selectors.cardUnitTileText, MAX_ABOUT) ??
        read(selectors.cardUnitTileAbout, MAX_ABOUT),
      picture: readPhoto(html, find(selectors.cardUnitTilePicture), more),
      position: more?.position,
      query: toQuery(name, address ?? city),
      links: page?.result ? [{ page }] : [],
    },
  ];
}

function readTrip(row: Element, selectors: Selectors): Trip[] {
  const read = createReader(row);
  const [, start, end, later] =
    /^(.+?) ?[–-] ?(.+?) ?(\+\d)?$/u.exec(read(selectors.cardUnitTime) ?? "") ??
    [];
  if (!start || !end) return [];

  // "Deutsche Bahn", "ICE 222" and "0 changes"
  const about = textsOf(queryAll(row, selectors.cardUnitPart));
  const changes = about.length > 2 ? about.pop() : undefined;
  const page = readSitePage("", readLink(row), `${start} – ${end}`);
  return [
    {
      start,
      end,
      later,
      duration: tidyDuration(
        read(selectors.cardUnitDuration)?.replace(/[()]/gu, ""),
      ),
      changes,
      trains: about.join(" · ") || undefined,
      price: read(selectors.cardUnitPrice),
      page: page.result ? page : undefined,
    },
  ];
}

function readFacts(parts: Part[], selectors: Selectors) {
  return queryParts(parts, selectors.cardUnitFact)
    .flatMap((fact) => {
      const read = createReader(fact);
      const label = read(selectors.cardUnitFactLabel);
      const value = tidyDuration(read(selectors.cardUnitFactValue));
      return label && value ? [{ label, value }] : [];
    })
    .slice(0, MAX_FACTS);
}

/** A railway or an airline, with what the cheapest trip costs there. */
function readOperators(
  { element }: Unit,
  html: string,
  selectors: Selectors,
): (SiteOffer<EngineSitePage> & { name: string })[] {
  return queryParts(withAllHiddenParts(element, html), selectors.cardUnitRow)
    .slice(0, MAX_ROWS)
    .flatMap((row) => {
      const read = createReader(row);
      const name = read(selectors.cardUnitName);
      const price = read(selectors.cardUnitPrice);
      if (!name || !price) return [];

      const site = read(selectors.cardUnitPart) ?? "";
      const { result } = readNamedPage(site, readLink(row), name);
      return [
        {
          name,
          page: { site: name, result },
          price,
          terms: tidyDuration(read(selectors.cardUnitWay)),
          logo: readPicture(html, queryOne(row, selectors.cardUnitLogo)),
        },
      ];
    });
}

/** "Berlin" for "Hotels | Berlin", as far as Google says it. */
const cityOf = ({ title }: Unit) => / · (.+)$/u.exec(title)?.[1] ?? "";

function readPlaces(
  units: Unit[],
  html: string,
  selectors: Selectors,
): PlacesCard | undefined {
  let places: Known | undefined;
  const lists = units.flatMap((unit): PlacesCard["lists"] => {
    const city = cityOf(unit);
    const known = () => (places ??= readKnownPlaces(html));
    const tiles = unit.sites.length
      ? []
      : queryAll(unit.element, selectors.cardUnitTile);
    return [
      ...unit.sites.map((site) => ({
        source: site.source,
        places: queryParts(site.parts, selectors.cardUnitRow)
          .slice(0, MAX_ROWS)
          .flatMap((row) =>
            readPlace(row, html, site, known(), city, selectors),
          ),
        map: readMap(
          html,
          queryParts(site.parts, selectors.cardUnitMap)[0] ?? null,
        ),
      })),
      {
        title: unit.title,
        places: tiles
          .slice(0, MAX_ROWS)
          .flatMap((tile) => readTile(tile, html, known(), city, selectors)),
      },
    ].filter(({ places }) => places.length);
  });
  const [first] = units;
  return first && lists.length
    ? { kind: "places", title: first.title, notes: first.notes, lists }
    : undefined;
}

function readTrains(
  units: Unit[],
  html: string,
  selectors: Selectors,
): TrainsCard | undefined {
  const [first] = units;
  const lists = units.flatMap(({ sites }) =>
    sites.flatMap(({ parts, source }) => {
      const trips = queryParts(parts, selectors.cardUnitRow)
        .slice(0, MAX_ROWS)
        .flatMap((row) => readTrip(row, selectors))
        .map(({ page, ...trip }) => ({
          ...trip,
          page: page && { ...page, site: source.page.site },
        }));
      return trips.length
        ? [{ source, facts: readFacts(parts, selectors), trips }]
        : [];
    }),
  );
  if (!first || !lists.length) return undefined;

  const railways = units.find(({ sites }) => !sites.length);
  const offers = railways ? readOperators(railways, html, selectors) : [];
  return {
    kind: "trains",
    title: first.title,
    notes: first.notes,
    lists,
    operators:
      railways && offers.length
        ? {
            title: railways.title,
            notes: [],
            offers: offers.map(({ name: _, ...offer }) => offer),
          }
        : undefined,
  };
}

/**
 * What airlines ask for a flight. The other sites come later than the page,
 * so their lists are not there.
 */
function readFares(
  units: Unit[],
  html: string,
  selectors: Selectors,
): Extract<EngineCard, FaresCard<EngineSitePage>> | undefined {
  for (const unit of units) {
    const offers = readOperators(unit, html, selectors);
    if (!offers.length) continue;
    return {
      kind: "fares",
      title: unit.title,
      dates: [],
      options: unit.notes,
      offers: offers.map(({ logo, name, page, price = "", terms }) => {
        const [duration, stops] = terms?.split(" · ") ?? [];
        return {
          airline: name,
          logo,
          duration,
          stops,
          price,
          page: page.result ? page : undefined,
        };
      }),
    };
  }
  return undefined;
}

/** The card that all lists of a page make together, if it has any. */
export function readGoogleUnits(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const units = readUnits(document, html, selectors);
  const [first] = units;
  const card =
    first &&
    (readTrains(units, html, selectors) ??
      readPlaces(units, html, selectors) ??
      readFares(units, html, selectors));
  return card && { ...card, ...placeCard(document, first.element, extra) };
}

/** Hotels like the one that somebody searched for, or near it. */
export function readGoogleHotelTips(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };

  return queryAll(document, selectors.cardHotelTips)
    .slice(0, MAX_TIPS)
    .flatMap((list): EngineCard[] => {
      const title = createReader(list)(selectors.cardHotelTipsTitle);
      const places = queryAll(list, selectors.cardHotelTip).flatMap((tile) =>
        readTile(tile, html, new Map(), "", selectors),
      );
      return title && places.length
        ? [
            {
              kind: "places",
              title,
              notes: [],
              lists: [{ places }],
              ...placeCard(document, list, extra),
            },
          ]
        : [];
    });
}
