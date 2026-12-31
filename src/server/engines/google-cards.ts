// Reads the finished answers that Google shows above the results of some
// searches: the weather, a price, the time somewhere, a translation. Each is
// built in a way of its own, so each has a reader of its own that returns
// nothing on every other page.

import { spreadCards } from "../../features/search/lib/card-place.ts";
import type {
  ClockCard,
  FactCard,
  TranslationCard,
} from "../../features/search/types.ts";
import { clampText } from "./fields.ts";
import { readGoogleShowtimes } from "./google-cinemas.ts";
import { readGoogleEvents } from "./google-events.ts";
import { readGoogleFares, readGoogleFlight } from "./google-flights.ts";
import { readGoogleGallery, readGoogleSimilar } from "./google-gallery.ts";
import { readGoogleImages } from "./google-images.ts";
import { readGoogleJobs } from "./google-jobs.ts";
import { readGoogleLinkLists } from "./google-link-lists.ts";
import { readGoogleListings } from "./google-listings.ts";
import { readGoogleMedia } from "./google-media.ts";
import { readGooglePlaces } from "./google-places.ts";
import { readGoogleExchange, readGooglePrice } from "./google-prices.ts";
import { readGoogleQuakes } from "./google-quakes.ts";
import { readGoogleQuestions } from "./google-questions.ts";
import { readGoogleRoute, readGoogleTrains } from "./google-routes.ts";
import { readGoogleAnimals, readGooglePronunciation } from "./google-sounds.ts";
import { readGoogleSports } from "./google-sports.ts";
import { readGoogleHotelTips, readGoogleUnits } from "./google-units.ts";
import { readGoogleEpisodes, readGoogleWatch } from "./google-watch.ts";
import { readGoogleWeather } from "./google-weather.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  queryAll,
  queryOne,
} from "./html.ts";
import type { EngineCard } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardClock: "[data-tz]:has([data-live-clock])",
  cardClockPlace: ".GMB6M",
  /** When the sun rises or sets. */
  cardSun: ".jT7Rkd",
  cardSunTime: '[role="heading"]',
  cardSunDate: ".vtMNyd",
  cardSunPlace: ".UwKAP",
  /** The date of a holiday. */
  cardDate: '[data-attrid^="kc:/whenis/"]',
  cardDateTitle: '[data-attrid="CoreAnswerModuleHeader"] [role="heading"]',
  /** When one place is open today. */
  cardOpening: ".kno-result:has(.G3375c)",
  cardOpeningTime: ".TLou0b",
  cardOpeningTitle: ".G3375c",
  /** "New Year's Eve might affect these hours" */
  cardOpeningDoubt: ".Ph7k9c",
  /** The hours of the delivery and the like. */
  cardOpeningOther: ".MGQXVc",
  cardCalculation: ".vUGUtc",
  cardCalculationResult: "#cwos",
  cardUnits: ".CR33Se",
  cardUnitsAmount: ".rpnBye input",
  cardUnitsUnit: ".rpnBye option[selected]",
  cardUnitsFormula: ".dtp2jf td:last-child",
  cardTranslation: "#tw-container",
  cardTranslationSource: "#tw-source-text .b1V2qd",
  cardTranslationSourceSound: "#tw-source-rmn .b1V2qd",
  cardTranslationSourceLanguage: "#tw-sl",
  cardTranslationTarget: "#tw-target-text .b1V2qd",
  cardTranslationTargetSound: "#tw-target-rmn .b1V2qd",
  cardTranslationTargetLanguage: "#tw-tl",
  /** The entries of the dictionary, and what kinds of words they are. */
  cardTranslationWord: ".tw-bilingual-pos, .tw-bilingual-entry",
  cardTranslationMeanings: ".uQWTNc",
};

const MAX_TEXT = 200;
const MAX_NOTES = 4;
const MAX_TRANSLATION = 2_000;
const MAX_WORD_TYPES = 4;
const MAX_WORDS = 5;

type Selectors = typeof DEFAULTS;

function reader(parent: Document | Element) {
  return (selector: string, max = MAX_TEXT) => {
    const text = elementText(queryOne(parent, selector));
    return text ? clampText(text, max) : undefined;
  };
}

function isTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function readClock(
  document: Document,
  selectors: Selectors,
): ClockCard | undefined {
  const card = queryOne(document, selectors.cardClock);
  const zone = elementAttr(card, "data-tz");
  const place = card && reader(card)(selectors.cardClockPlace);
  return zone && place && isTimeZone(zone)
    ? { kind: "clock", zone, place }
    : undefined;
}

function readSun(
  document: Document,
  selectors: Selectors,
): FactCard | undefined {
  const card = queryOne(document, selectors.cardSun);
  if (!card) return undefined;

  const read = reader(card);
  const value = read(selectors.cardSunTime);
  const title = read(selectors.cardSunPlace);
  const date = read(selectors.cardSunDate);
  return value && title
    ? { kind: "fact", title, value, notes: date ? [date] : [] }
    : undefined;
}

function readDate(
  document: Document,
  selectors: Selectors,
): FactCard | undefined {
  const read = reader(document);
  const value = read(selectors.cardDate);
  const title = read(selectors.cardDateTitle)?.replace(/\s*›\s*/u, " · ");
  return value && title ? { kind: "fact", title, value, notes: [] } : undefined;
}

function readOpening(
  document: Document,
  selectors: Selectors,
): FactCard | undefined {
  const card = queryOne(document, selectors.cardOpening);
  if (!card) return undefined;

  const read = reader(card);
  const value = read(selectors.cardOpeningTime);
  const title = read(selectors.cardOpeningTitle);
  const others = queryAll(card, selectors.cardOpeningOther).map((line) =>
    line.children
      .filter(isElement)
      .map((part) => elementText(part))
      .filter(Boolean)
      .join(": "),
  );
  return value && title
    ? {
        kind: "fact",
        title,
        value,
        notes: [read(selectors.cardOpeningDoubt), ...others]
          .flatMap((note) => note || [])
          .slice(0, MAX_NOTES),
      }
    : undefined;
}

function readCalculation(
  document: Document,
  selectors: Selectors,
): FactCard | undefined {
  const read = reader(document);
  const title = read(selectors.cardCalculation);
  const value = read(selectors.cardCalculationResult);
  return value && title ? { kind: "fact", title, value, notes: [] } : undefined;
}

function readUnits(
  document: Document,
  selectors: Selectors,
): FactCard | undefined {
  const card = queryOne(document, selectors.cardUnits);
  if (!card) return undefined;

  const [amount, result] = queryAll(card, selectors.cardUnitsAmount).map(
    (input) => elementAttr(input, "value"),
  );
  const [from, to] = queryAll(card, selectors.cardUnitsUnit).map((unit) =>
    elementText(unit),
  );
  const formula = reader(card)(selectors.cardUnitsFormula);
  return amount && result && from && to
    ? {
        kind: "fact",
        title: `${amount} ${from} =`,
        value: `${result} ${to}`,
        notes: formula ? [formula] : [],
      }
    : undefined;
}

function readWords(card: Element, selectors: Selectors) {
  const words: TranslationCard["words"] = [];

  // A kind of word stands in front of its entries, not around them.
  for (const element of queryAll(card, selectors.cardTranslationWord)) {
    const meanings = queryOne(element, selectors.cardTranslationMeanings);

    if (!meanings) {
      const type = elementText(element);
      if (type) words.push({ type: clampText(type, MAX_TEXT), entries: [] });
      continue;
    }

    const text = elementText(element.children.find(isElement));
    const entries = words.at(-1)?.entries;
    if (text && entries && entries.length < MAX_WORDS) {
      entries.push({
        text: clampText(text, MAX_TEXT),
        meanings: clampText(elementText(meanings) ?? "", MAX_TEXT),
      });
    }
  }

  return words.filter(({ entries }) => entries.length).slice(0, MAX_WORD_TYPES);
}

function readTranslation(
  document: Document,
  selectors: Selectors,
): TranslationCard | undefined {
  const card = queryOne(document, selectors.cardTranslation);
  if (!card) return undefined;

  const read = reader(card);
  const source = read(selectors.cardTranslationSource, MAX_TRANSLATION);
  const target = read(selectors.cardTranslationTarget, MAX_TRANSLATION);
  // "google translate" opens the empty tool.
  if (!source || !target) return undefined;

  const language = queryOne(card, selectors.cardTranslationSourceLanguage);

  return {
    kind: "translation",
    from: {
      text: source,
      sound: read(selectors.cardTranslationSourceSound),
      // The button says "English - detected"; its data is just the name.
      language: elementAttr(language, "data-dsln") ?? elementText(language),
      code: elementAttr(language, "data-dslc"),
    },
    to: {
      text: target,
      sound: read(selectors.cardTranslationTargetSound),
      language: read(selectors.cardTranslationTargetLanguage),
      code: elementAttr(
        queryOne(card, selectors.cardTranslationTargetLanguage),
        "data-lang",
      ),
    },
    words: readWords(card, selectors),
  };
}

/** The answer cards of a page, in the order in which they are to be shown. */
export function readGoogleCards(
  document: Document,
  html: string,
  extra: Record<string, string>,
): EngineCard[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };

  const cards = [
    readCalculation(document, selectors),
    readUnits(document, selectors),
    readClock(document, selectors),
    readSun(document, selectors),
    readDate(document, selectors),
    readOpening(document, selectors),
    readTranslation(document, selectors),
    readGooglePronunciation(document, html, extra),
    readGoogleAnimals(document, html, extra),
    readGoogleWeather(document, html, extra),
    readGooglePrice(document, extra) ?? readGoogleExchange(document, extra),
    readGoogleSports(document, html, extra),
    readGoogleRoute(document, html, extra),
    readGoogleTrains(document, html, extra),
    readGoogleFares(document, html, extra),
    readGoogleUnits(document, html, extra),
    readGoogleFlight(document, html, extra),
    readGoogleQuakes(document, html, extra),
    readGoogleWatch(document, html, extra),
    readGoogleShowtimes(document, html, extra),
    readGoogleEpisodes(document, html, extra),
    readGoogleEvents(document, html, extra),
    readGoogleGallery(document, html, extra),
    readGooglePlaces(document, html, extra),
    ...readGoogleHotelTips(document, html, extra),
    readGoogleJobs(document, html, extra),
    readGoogleImages(document, html, extra),
    ...readGoogleQuestions(document, extra),
    ...readGoogleMedia(document, html, extra),
    ...readGoogleListings(document, html, extra),
    ...readGoogleLinkLists(document, html, extra),
    readGoogleSimilar(document, html, extra),
  ].filter((card) => card !== undefined);
  return spreadCards(cards);
}
