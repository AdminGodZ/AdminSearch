// Reads the earthquakes that Google shows: a strong one with a map, and the
// last ones all over the world.

import type { Earthquake, QuakesCard } from "../../features/search/types.ts";
import { findTimeZone, readPastMoment } from "./google-moment.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";
import { readPagePicture } from "./page-picture.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardQuake: '.EfDVh [role="group"] > div:has(.pa-eq-map-div)',
  cardQuakeTitle: ".rTFxAf",
  /** "86 miles from Trenggalek Regency, East Java, Indonesia · 9:17 PM" */
  cardQuakeDetails: ".RziwKf",
  cardQuakeMap: ".pa-eq-map-div img[id]",
  cardQuakes: ".JpDlAe:has(.pa-eq2-map-div)",
  /** "M 5.4" or "5,4 M", then the place. */
  cardQuakesText: ".nL0W0 > div",
  cardQuakesTime: ".RzAjLb",
  cardQuakesNotes: ".iHyq8c",
  cardQuakesDisclaimer: "[data-test-id]",
  cardQuakesSource: ".iHyq8c > span",
};

const MAX_QUAKES = 6;
const MAX_PLACE = 120;

type ReadTime = (text: string | undefined) => Pick<Earthquake, "time" | "when">;

function readMagnitude(text: string | undefined) {
  return /\d+(?:[.,]\d+)?/u.exec(text ?? "")?.[0];
}

function readMap(html: string, element: Element, selector: string) {
  const map = readPagePicture(html, queryOne(element, selector)?.attribs.id);
  return map ? { map } : {};
}

function readLead(
  element: Element | null,
  html: string,
  selectors: typeof DEFAULTS,
  readTime: ReadTime,
): Earthquake | undefined {
  if (!element) return undefined;
  const read = createReader(element);
  const magnitude = readMagnitude(read(selectors.cardQuakeTitle));
  const [place, when] =
    read(selectors.cardQuakeDetails, MAX_PLACE)?.split(" · ") ?? [];

  return magnitude && place
    ? {
        magnitude,
        place,
        ...readTime(when),
        ...readMap(html, element, selectors.cardQuakeMap),
      }
    : undefined;
}

/** The earthquakes of a page, or undefined if it has none. */
export function readGoogleQuakes(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
  now = new Date(),
): QuakesCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const lead = queryOne(document, selectors.cardQuake);
  const elements = queryAll(document, selectors.cardQuakes);
  if (!lead && !elements.length) return undefined;

  const [note] =
    shortText(
      textWithout(
        queryOne(document, selectors.cardQuakesNotes),
        selectors.cardQuakesDisclaimer,
      ),
      MAX_PLACE,
    )?.split(" · ") ?? [];
  const language = elementAttr(queryOne(document, "html"), "lang") ?? "en";
  const zone = note && findTimeZone(note, language);
  const readTime: ReadTime = (text) => {
    if (!text) return {};
    const time = zone && readPastMoment(text, { language, zone }, now);
    return time ? { time } : { when: text };
  };

  const quakes = elements.slice(0, MAX_QUAKES).flatMap((element) => {
    const [strength, place] = queryAll(element, selectors.cardQuakesText).map(
      (line) => shortText(elementText(line), MAX_PLACE),
    );
    const magnitude = readMagnitude(strength);
    return magnitude && place
      ? [
          {
            magnitude,
            place,
            ...readTime(
              shortText(
                elementText(queryOne(element, selectors.cardQuakesTime)),
              ),
            ),
            ...readMap(html, element, "img[id]"),
          },
        ]
      : [];
  });
  const first = readLead(lead, html, selectors, readTime);
  if (!first && !quakes.length) return undefined;

  const isInWords = [first, ...quakes].some((quake) => quake?.when);

  return {
    kind: "quakes",
    ...(first ? { lead: first } : {}),
    quakes,
    ...(isInWords && note ? { zone: note } : {}),
    source: createReader(document)(selectors.cardQuakesSource),
  };
}
