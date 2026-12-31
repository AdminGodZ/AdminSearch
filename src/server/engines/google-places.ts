// Reads lists of places: restaurants and shops with their opening hours,
// hotels with their prices, the sights of a city. Places that paid for being
// in the list stay out.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import type { PlaceItem, SiteOffer } from "../../features/search/types.ts";
import { readIsOpen } from "./google-hours.ts";
import { readGoogleLink, readSitePage } from "./google-links.ts";
import { placeCard } from "./google-place.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementText,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPagePicture, readPicture } from "./page-picture.ts";
import type { EngineCard, EngineSitePage } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardPlaces: ".ixix9e:has(.VkpGBb, .pLGvK), .Qq3Lb:has(.VkpGBb, .pLGvK)",
  cardPlacesTitle: '[role="heading"]',
  cardPlacesMap: ".o8ebK img[id], .UI68kc img[id]",
  /** There are two kinds of lists; people get one or the other. */
  cardPlace: ".VkpGBb, .pLGvK",
  cardPlaceName: ".dbg0pd .OSrXXb, .HjGrCb",
  cardPlaceRating: ".yi40Hd, .rGaJuf",
  cardPlaceCount: ".RDApEe, .leIgTe",
  /** Its lines after the name: what it is, where it is, when it is open. */
  cardPlaceLine:
    ".rllt__details > div:not([class]), .Ys5zlc > .TP5K9e:not(.p7r4Dd)",
  /** The hours in a line that has the address as well. */
  cardPlaceHours: ".A5yTVb",
  /** "Open" is green, "Closed" is red. */
  cardPlaceStatus: '[style*="color:"]',
  cardPlaceAbout: ".pJ3Ci, .p7r4Dd",
  /** One kind of plug at a charging station. */
  cardPlaceCharger: ".FyvIhd:has(.TB1h4)",
  cardPlaceChargerPart: ".TB1h4, .ZBD8xc, .bARjud",
  /** Only paid places have it. */
  cardPlaceAd: ".xnnzce",
  cardHotels: ".MvIop:has(.BTPx6e)",
  /** "More hotels", between the results below. */
  cardHotelsMore: ".znAFmb a:has(.BTPx6e)",
  cardHotelsDate: ".zuCT0c span",
  cardHotel: "a:has(.BTPx6e)",
  cardHotelName: ".BTPx6e",
  cardHotelPrice: ".sRlU8b, .inSSLe",
  cardHotelKind: ".m7p3Ie",
  cardHotelDeal: ".q09DFd, .YqpfKf",
  cardHotelAbout: ".S7Ajc",
  cardHotelExtra: ".sMsnbc",
  cardSights: '.mnr-c:has([data-ssid="lcl_place_tile_button"])',
  cardSight: '[data-ssid="lcl_place_tile_button"]',
  cardSightName: '[role="heading"]',
  cardSightKind: ".yMTxje",
  cardSightPrice: ".JNI6Yb",
};

const MAX_PLACES = 20;
const MAP_SIZE = { width: 550, height: 616 };
const MAX_LINKS = 3;
const MAX_NOTES = 4;
const MAX_ABOUT = 200;
const MAX_LINE = 160;
const MAX_TITLE = 120;
const MAX_POSITIONS = 100;
/** As scripts write them: "/g/11ng6v6bt1",null,[473729903,85436294] */
const POSITION = /"(\/[gm]\/\w{3,20})\\*",null,\[(-?\d{1,10}),(-?\d{1,10})\]/gu;
const PHONE = /^[+(]?\d[\d\s()./-]{5,18}\d$/u;
/** "4.6(2,870)" */
const RATING = /^[1-5][.,]\d\s*\(/u;
/** "06:00–20:00" */
const HOURS = /\d\s*(?:[AP]M)?\s*[–-]\s*\d{1,2}(?:[:.]\d{2}|\s*[AP]M)/iu;

type Selectors = typeof DEFAULTS;
type Place = PlaceItem<EngineSitePage>;

function toPosition(lat: number, lng: number): Place["position"] {
  // Both are 0 if there is no shop that people can go to.
  return lat && lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : undefined;
}

/** Where places are, by their ids, in ten millionths of a degree. */
function readPositions(html: string) {
  const positions = new Map<string, Place["position"]>();

  for (const [, id = "", ...numbers] of html.matchAll(POSITION)) {
    // Below zero, some are written as if they were very large.
    const [lat = 0, lng = 0] = numbers.map((value) => Number(value) | 0);
    positions.set(id, toPosition(lat / 1e7, lng / 1e7));
    if (positions.size >= MAX_POSITIONS) break;
  }

  return positions;
}

/** Google's id of a place, which its button in the list has. */
function readId(element: Element) {
  const button = matches(element, '[id^="pv-/"]')
    ? element
    : queryOne(element, '[id^="pv-/"]');
  return button?.attribs.id?.slice("pv-".length) ?? "";
}

function readRating(
  element: Element,
  selectors: Selectors,
): Pick<Place, "rating"> {
  const read = createReader(element);
  const value = read(selectors.cardPlaceRating);
  const count = read(selectors.cardPlaceCount)?.replace(/[()]/gu, "");
  return value && count && /^[1-5][.,]\d$/u.test(value)
    ? { rating: { value, count } }
    : {};
}

/** The address in the link to Google's directions, with the city. */
function readRouteAddress(place: Element) {
  const link = queryOne(place, 'a[href^="/maps/dir//"]');
  const [part = ""] =
    link?.attribs.href?.slice("/maps/dir//".length).split("/") ?? [];
  try {
    return shortText(decodeURIComponent(part.replaceAll("+", " ")), 120);
  } catch {
    return undefined;
  }
}

function readLinks(place: Element, name: string): SiteOffer<EngineSitePage>[] {
  return queryAll(place, "a[href]")
    .flatMap((link) => {
      const label = shortText(elementText(link));
      const { href } = link.attribs;
      return label && readGoogleLink(href ?? "")
        ? [{ page: readSitePage(label, href, name) }]
        : [];
    })
    .slice(0, MAX_LINKS);
}

/** What people say about a place, or what it offers. */
function readAbout(
  place: Element,
  selectors: Selectors,
): Pick<Place, "about" | "quote"> {
  const chargers = queryAll(place, selectors.cardPlaceCharger)
    .slice(0, MAX_NOTES)
    .map((charger) =>
      queryAll(charger, selectors.cardPlaceChargerPart)
        .flatMap((part) => shortText(elementText(part)) ?? [])
        .join(" · "),
    )
    .filter(Boolean);
  if (chargers.length) return { about: chargers.join(", ") };

  const about = createReader(place)(selectors.cardPlaceAbout, MAX_ABOUT);
  const quote = /^"(.+)"$/u.exec(about ?? "")?.[1]?.trim();
  return quote ? { quote } : { about };
}

/**
 * The lines below the name: "4.6 (2,870) · Italian", the address and a
 * telephone number, "Open · Closes 9 PM". Each of them may be missing.
 */
function readLines(
  element: Element,
  selectors: Selectors,
): Pick<Place, "address" | "notes" | "phone" | "status"> {
  const lines = queryAll(element, selectors.cardPlaceLine).flatMap((line) => {
    const text = shortText(elementText(line), MAX_LINE) ?? "";
    const hours = queryOne(line, selectors.cardPlaceHours);
    const start = shortText(elementText(hours)) ?? "";
    // "Closed · 5 Main Street" is two lines in one.
    return [
      { line, text: text.slice(start.length).replace(/^ · /u, "") },
      { line: hours ?? line, text: start },
    ]
      .filter((part) => part.text)
      .map((part) => ({ line: part.line, parts: part.text.split(" · ") }));
  });
  const isPhone = (part: string | undefined) => PHONE.test(part ?? "");
  // Some lists have the hours without a color, but always behind the phone.
  const hours = lines.findLastIndex(
    ({ line, parts }, index) =>
      matches(line, selectors.cardPlaceHours) ||
      (queryOne(line, selectors.cardPlaceStatus) &&
        !queryOne(line, selectors.cardPlaceHours)) ||
      HOURS.test(parts.join(" ")) ||
      isPhone(lines[index - 1]?.parts.at(-1)),
  );
  const status = lines[hours];
  const others = lines.filter((line) => line !== status);
  const [first] = others;
  const kind =
    first &&
    (others.length > 1 || queryOne(first.line, selectors.cardPlaceRating))
      ? others.shift()
      : undefined;
  const address = others.at(-1);
  const phone = [address, status]
    .filter((line) => isPhone(line?.parts.at(-1)))
    .map((line) => line?.parts.pop())[0];

  return {
    // "7+ years in business" stands in front of an address.
    address: address?.parts.pop(),
    notes: [
      ...(kind?.parts.filter((part) => !RATING.test(part)) ?? []),
      ...(address?.parts ?? []),
    ].slice(0, MAX_NOTES),
    phone: phone
      ? { text: phone, number: phone.replace(/[^\d+]/gu, "") }
      : undefined,
    status: status?.parts.length
      ? {
          text: status.parts.join(" · "),
          isOpen: readIsOpen(queryOne(status.line, selectors.cardPlaceStatus)),
        }
      : undefined,
  };
}

function readPlace(
  element: Element,
  html: string,
  positions: Map<string, Place["position"]>,
  selectors: Selectors,
): Place[] {
  const name = createReader(element)(selectors.cardPlaceName);
  if (!name || queryOne(element, selectors.cardPlaceAd)) return [];

  const lines = readLines(element, selectors);
  const links = readLinks(element, name);
  const route = readRouteAddress(element);
  // Somebody who comes to people has no address, only "15+ years in business".
  if (links.length && !route && lines.address) {
    lines.notes.push(lines.address);
    lines.address = undefined;
  }

  return [
    {
      name,
      ...readRating(element, selectors),
      ...lines,
      ...readAbout(element, selectors),
      picture: readPicture(html, queryOne(element, "img[id]")),
      position: positions.get(readId(element)),
      query: route ?? [name, lines.address].filter(Boolean).join(" "),
      links,
    },
  ];
}

function readHotel(
  element: Element,
  html: string,
  city: string,
  selectors: Selectors,
): Place[] {
  const read = createReader(element);
  const name = read(selectors.cardHotelName);
  if (!name) return [];

  const readTexts = (selector: string) =>
    queryAll(element, selector).flatMap(
      (part) => shortText(elementText(part)) ?? [],
    );
  return [
    {
      name,
      ...readRating(element, selectors),
      notes: readTexts(selectors.cardHotelKind),
      price: read(selectors.cardHotelPrice),
      deal: readTexts(selectors.cardHotelDeal).join(" · ") || undefined,
      about:
        read(selectors.cardHotelAbout) ??
        (readTexts(selectors.cardHotelExtra).slice(0, MAX_NOTES).join(" · ") ||
          undefined),
      picture: readPicture(html, queryOne(element, "img[id]")),
      position: toPosition(
        Number(element.attribs["data-lat"]),
        Number(element.attribs["data-lng"]),
      ),
      query: name.toLowerCase().includes(city.toLowerCase())
        ? name
        : `${name} ${city}`,
      links: [],
    },
  ];
}

function readSight(
  element: Element,
  html: string,
  positions: Map<string, Place["position"]>,
  selectors: Selectors,
): Place[] {
  const read = createReader(element);
  const name = read(selectors.cardSightName);
  const kind = read(selectors.cardSightKind);
  const status = queryOne(element, selectors.cardPlaceStatus);
  const text = shortText(elementText(status));
  return name
    ? [
        {
          name,
          ...readRating(element, selectors),
          notes: kind ? [kind] : [],
          status: text ? { text, isOpen: readIsOpen(status) } : undefined,
          price: read(selectors.cardSightPrice),
          picture: readPicture(html, queryOne(element, "img[id]")),
          position: positions.get(readId(element) ?? ""),
          query: name,
          links: [],
        },
      ]
    : [];
}

type List = { card: Element; places: Place[]; notes?: string[] };

function readPlaces(
  document: Document,
  html: string,
  selectors: Selectors,
): List | undefined {
  const card = queryOne(document, selectors.cardPlaces);
  if (!card) return undefined;

  const positions = readPositions(html);
  return {
    card,
    places: queryAll(card, selectors.cardPlace).flatMap((place) =>
      readPlace(place, html, positions, selectors),
    ),
  };
}

function readHotels(
  document: Document,
  html: string,
  selectors: Selectors,
): List | undefined {
  const card = queryOne(document, selectors.cardHotels);
  if (!card) return undefined;

  // "Hotels | Rome, Metropolitan City of Rome Capital, Italy"
  const title = createReader(card)(selectors.cardPlacesTitle) ?? "";
  const [city = ""] = title.split(" | ").at(-1)?.split(",") ?? [];
  const dates = queryAll(card, selectors.cardHotelsDate)
    .flatMap((date) => shortText(elementText(date)) ?? [])
    .slice(0, 2);
  const hotels = [
    ...queryAll(card, selectors.cardHotel),
    ...queryAll(document, selectors.cardHotelsMore),
  ].flatMap((hotel) => readHotel(hotel, html, city, selectors));
  return {
    card,
    places: hotels.filter(
      ({ name }, index) =>
        hotels.findIndex((other) => other.name === name) === index,
    ),
    notes: dates.length === 2 ? [dates.join(" – ")] : [],
  };
}

function readSights(
  document: Document,
  html: string,
  selectors: Selectors,
): List | undefined {
  const card = queryOne(document, selectors.cardSights);
  const positions = readPositions(html);
  return card
    ? {
        card,
        places: queryAll(card, selectors.cardSight).flatMap((sight) =>
          readSight(sight, html, positions, selectors),
        ),
      }
    : undefined;
}

/** A map next to a list is only an address, which has no size. */
function readMap(html: string, image: Element | null) {
  const map = readPagePicture(html, image?.attribs.id);
  const address = toPictureAddress(image?.attribs["data-bsrc"]);
  return map ?? (address ? { data: address, ...MAP_SIZE } : undefined);
}

/** The places of a page, or undefined if it has none. */
export function readGooglePlaces(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const list =
    readPlaces(document, html, selectors) ??
    readHotels(document, html, selectors) ??
    readSights(document, html, selectors);
  const title =
    list && createReader(list.card)(selectors.cardPlacesTitle, MAX_TITLE);
  if (!title || !list.places.length) return undefined;

  const { card, notes = [], places } = list;
  return {
    kind: "places",
    title: title.replace(" | ", " · "),
    notes,
    places: places.slice(0, MAX_PLACES),
    map: readMap(html, queryOne(card, selectors.cardPlacesMap)),
    ...placeCard(document, card, extra),
  };
}
