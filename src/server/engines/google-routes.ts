// Reads how to get from one place to another: the ways that Google knows, and
// the next trains.

import type {
  RouteCard,
  RouteMeans,
  TrainsCard,
  TrainTrip,
} from "../../features/search/types.ts";
import { readStringsFrom } from "./google-scripts.ts";
import { createReader, shortText, tidyDuration } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  parseHtml,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";
import { readPagePicture } from "./page-picture.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardRoute: ".k04jbd",
  /** The two fields with the places. */
  cardRoutePlace: "input.BqXB2d",
  cardRouteWay: ".dnXCYb:has(.JlqpRe)",
  cardRouteName: ".JCzEY",
  /** "From $33 · One-way" */
  cardRouteNote: ".ApHyTb",
  cardRouteDrive: ".uyGy0e",
  cardRouteTrain: ".ssONMb",
  cardRouteBus: ".en90Nb",
  cardRouteTransit: ".eC6MKb",
  cardRouteWalk: ".bnfM2d",
  cardRouteCycle: ".n7GP2e",
  /** What is known about the way that is open. */
  cardRouteMap: ".SIruk img[id]",
  cardRouteDistance: ".PoIvpc",
  cardRouteVia: ".GMmKXd",
  /** "This route includes a highway.", "Tolls" */
  cardRouteHint: ".XXKcrc",

  cardTrains: ".Ww4FFb:has(.OxsfJf)",
  cardTrainsTitle: '.IpdEFe [role="heading"]',
  cardTrainsDate: '.TYrFwf [role="button"]',
  cardTrainsFact: ".pzR7l .BxcMzd",
  cardTrainsTrip: ".qR29te:has(.OxsfJf)",
  cardTrainsTime: ".OxsfJf",
  cardTrainsDuration: ".lIpR2c",
  cardTrainsChanges: ".uteG1e",
  cardTrainsNames: ".R8BTeb",
  cardTrainsTag: ".q09DFd",
  cardTrainsPrice: ".DGjIQ",
  /** How a trip begins inside a script. */
  hiddenTrip: 'class=\\"qR29te \\"',
};

const MAX_WAYS = 8;
const MAX_HINTS = 3;
const MAX_FACTS = 3;
const MAX_TRIPS = 60;

type Selectors = typeof DEFAULTS;

const MEANS = [
  ["drive", "cardRouteDrive"],
  ["train", "cardRouteTrain"],
  ["bus", "cardRouteBus"],
  ["transit", "cardRouteTransit"],
  ["walk", "cardRouteWalk"],
  ["cycle", "cardRouteCycle"],
] as const satisfies [RouteMeans, keyof Selectors][];

/** The ways between two places, or undefined if the page has none. */
export function readGoogleRoute(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): RouteCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardRoute);
  if (!card) return undefined;

  const [from, to] = queryAll(card, selectors.cardRoutePlace).map((input) =>
    shortText(elementAttr(input, "value")),
  );
  if (!from || !to) return undefined;

  let map: RouteCard["map"];
  const ways = queryAll(card, selectors.cardRouteWay)
    .slice(0, MAX_WAYS)
    .flatMap((way): RouteCard["ways"] => {
      const read = createReader(way);
      const line = queryOne(way, selectors.cardRouteName);
      // "Trains", "From $33 · One-way" and "56m", one after the other.
      const duration = shortText(
        elementText(line?.children.filter(isElement).at(-1)),
      );
      const name = shortText(textWithout(line, selectors.cardRouteNote))
        ?.replace(duration ?? "", "")
        .trim();
      // Google finds out how long some ways take after the page is there.
      if (!name || !duration || !/^\d/u.test(duration)) return [];

      const id = way.attribs["aria-controls"];
      const details =
        id && /^[\w-]+$/u.test(id) ? queryOne(card, `[id="${id}"]`) : null;
      const readMore = details && createReader(details);
      const hints = details ? queryAll(details, selectors.cardRouteHint) : [];
      const means = MEANS.find(
        ([, key]) => queryOne(way, selectors[key]) !== null,
      )?.[0];
      map ??=
        details === null
          ? undefined
          : readPagePicture(
              html,
              queryOne(details, selectors.cardRouteMap)?.attribs.id,
            );

      return [
        {
          name,
          ...(means ? { means } : {}),
          duration: tidyDuration(duration),
          distance: readMore?.(selectors.cardRouteDistance),
          notes: [
            read(selectors.cardRouteNote),
            readMore?.(selectors.cardRouteVia),
            ...hints
              .slice(0, MAX_HINTS)
              .map((hint) =>
                shortText(elementText(hint))?.replace(/[.·\s]+$/u, ""),
              ),
          ].flatMap((text) => text || []),
        },
      ];
    });

  return ways.length
    ? { kind: "route", from, to, ...(map ? { map } : {}), ways }
    : undefined;
}

function readTrip(
  element: Document | Element,
  selectors: Selectors,
): TrainTrip | undefined {
  const read = createReader(element);
  // The third one is "+1", for a train that arrives a day later.
  const [start, end, later] = queryAll(element, selectors.cardTrainsTime).map(
    (time) => shortText(elementText(time)),
  );
  const price = read(selectors.cardTrainsPrice);

  return start && end
    ? {
        start,
        end,
        ...(later ? { later } : {}),
        duration: tidyDuration(read(selectors.cardTrainsDuration)),
        changes: read(selectors.cardTrainsChanges),
        trains: read(selectors.cardTrainsNames),
        tag: read(selectors.cardTrainsTag),
        // Google writes "--" where it knows none.
        ...(price && /\d/u.test(price) ? { price } : {}),
      }
    : undefined;
}

/** The trains of a day, or undefined if the page has none. */
export function readGoogleTrains(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): TrainsCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardTrains);
  const title = card && createReader(card)(selectors.cardTrainsTitle);
  if (!card || !title) return undefined;

  const trips = [
    ...queryAll(card, selectors.cardTrainsTrip),
    // The page shows the first three. The others are in its scripts.
    ...readStringsFrom(html, selectors.hiddenTrip, MAX_TRIPS).map((row) =>
      parseHtml(`<div ${row}`),
    ),
  ]
    .slice(0, MAX_TRIPS)
    .flatMap((trip) => readTrip(trip, selectors) ?? []);
  if (!trips.length) return undefined;

  const facts = queryAll(card, selectors.cardTrainsFact)
    .slice(0, MAX_FACTS)
    .flatMap((fact) => {
      const [label, value] = fact.children
        .filter(isElement)
        .map((child) => shortText(elementText(child)));
      return label && value ? [{ label, value }] : [];
    });

  return {
    kind: "trains",
    title,
    notes: [createReader(card)(selectors.cardTrainsDate)].flatMap(
      (date) => date ?? [],
    ),
    lists: [{ facts, trips }],
  };
}
