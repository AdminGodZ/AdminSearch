// Reads when the cinemas of a place show a film.

import type { Cinema, ShowtimesCard } from "../../features/search/types.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementText,
  matches,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardShowtimes: '[data-attrid$=":showtimes"]',
  cardShowtimesTitle: '[data-attrid="title"]',
  /** "Near Zürich", above it. */
  cardShowtimesPlace: ".HnYYW .fpVA5c",
  cardShowtimesTab: '[role="tab"]',
  /** The cinemas of a day, for each tab. */
  cardShowtimesDay: "[data-date]",
  cardShowtimesCinema: ".lr-s-stor",
  cardShowtimesName: ".lr-s-din",
  cardShowtimesNote: ".VBSN6d",
  /** Languages, which hold for the times after them. */
  cardShowtimesLanguages: ".iKeKQb",
  cardShowtimesLanguage: ".wnAxje",
  cardShowtimesShows: ".hbmwIe",
  cardShowtimesFormat: ".gUJ9bb",
  cardShowtimesTime: ".Jmt3pc",
};

const MAX_DAYS = 10;
const MAX_CINEMAS = 30;
const MAX_SHOWS = 12;
const MAX_TIMES = 24;
/** What a cinema is without IMAX and the like, in every language. */
const USUAL_FORMAT = "Standard";

type Selectors = typeof DEFAULTS;

function readTime(element: Element) {
  return shortText(elementText(element))?.replace(
    /^(\d{1,2}:\d{2})\s?([ap])m$/iu,
    (_, time: string, half: string) => `${time} ${half.toUpperCase()}M`,
  );
}

function readCinema(element: Element, selectors: Selectors): Cinema[] {
  const name = shortText(
    textWithout(
      queryOne(element, selectors.cardShowtimesName),
      selectors.cardShowtimesNote,
    ),
  );
  if (!name) return [];

  let languages: string[] = [];
  const shows: Cinema["shows"] = [];

  for (const part of queryAll(
    element,
    `${selectors.cardShowtimesLanguages}, ${selectors.cardShowtimesShows}`,
  )) {
    if (matches(part, selectors.cardShowtimesLanguages)) {
      languages = queryAll(part, selectors.cardShowtimesLanguage).flatMap(
        (language) => shortText(elementText(language)) ?? [],
      );
      continue;
    }

    const format = createReader(part)(selectors.cardShowtimesFormat)?.replace(
      /^\((.+)\)$/u,
      "$1",
    );
    const times = queryAll(part, selectors.cardShowtimesTime)
      .slice(0, MAX_TIMES)
      .flatMap((time) => readTime(time) ?? []);
    if (times.length && shows.length < MAX_SHOWS) {
      shows.push({
        notes: [
          ...languages,
          ...(format && format !== USUAL_FORMAT ? [format] : []),
        ],
        times,
      });
    }
  }

  return shows.length
    ? [
        {
          name,
          note: createReader(element)(selectors.cardShowtimesNote),
          shows,
        },
      ]
    : [];
}

/** The times of a film for the next days, or undefined if there are none. */
export function readGoogleShowtimes(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): ShowtimesCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardShowtimes);
  const read = createReader(document);
  const title = read(selectors.cardShowtimesTitle);
  if (!card || !title) return undefined;

  const names = queryAll(card, selectors.cardShowtimesTab).map((tab) =>
    shortText(elementText(tab)),
  );
  const days = queryAll(card, selectors.cardShowtimesDay)
    .slice(0, MAX_DAYS)
    .flatMap((day, index) => {
      const name = names[index];
      // The page shows the first ones. The others are in its scripts.
      const cinemas = withHiddenParts(day, html)
        .flatMap((part) => queryAll(part, selectors.cardShowtimesCinema))
        .slice(0, MAX_CINEMAS)
        .flatMap((cinema) => readCinema(cinema, selectors));
      return name && cinemas.length ? [{ name, cinemas }] : [];
    });

  return days.length
    ? {
        kind: "showtimes",
        title,
        place: read(selectors.cardShowtimesPlace),
        days,
      }
    : undefined;
}
