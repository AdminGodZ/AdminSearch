// Reads what Google shows for a flight number, and what flights between two
// places cost.

import type {
  FaresCard,
  FlightCard,
  FlightLeg,
  FlightStop,
} from "../../features/search/types.ts";
import { readHiddenPart } from "./google-scripts.ts";
import { createReader, shortText, tidyDuration } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  matches,
  parseHtml,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";
import { readPagePicture } from "./page-picture.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardFlight: "[data-dates]:has(.rZdoXb)",
  cardFlightTitle: ".c856Bf",
  cardFlightSubtitle: ".uCUoVb",
  cardFlightDay: '[role="tab"][aria-selected="true"]',
  /** Opens the details of a leg, which are in the element it controls. */
  cardFlightLeg: ".dnXCYb:has(.rZdoXb)",
  cardFlightTime: ".ngrL4",
  cardFlightNumber: ".ix049",
  cardFlightTo: ".APd3Ub",
  cardFlightToCode: ".BJXnnd",
  cardFlightStatus: ".Dzuqed",
  /** On a status or a time that is not as planned. */
  cardFlightLate: ".sevPh, .nn359",
  cardFlightNote: ".ryvx2",
  cardFlightCode: ".Q1wtNe",
  cardFlightDuration: ".v7bvQd [aria-hidden]",
  /** Its width is the way that is behind the plane. */
  cardFlightProgress: ".JnVnPe",
  cardFlightStop: ".I3Z6wd > .DvO1ve",
  /** "Zürich · Thu, Dec 31" */
  cardFlightPlace: ".QG5k8d",
  /** Only read out, or no longer true. */
  cardFlightHidden: ".r5rvpd, del",
  cardFlightOldDate: ".QG5k8d del",
  cardFlightClock: ".ZYj94d",
  cardFlightOldTime: ".ZYj94d del",
  cardFlightTerminal: ".d0AOwf .ZuFvNc",
  cardFlightGate: ".t2Ubjd .ZuFvNc",
  cardFlightLabel: ".cZmqkf",
  cardFlightValue: ".ZuFvNc",
  /** "Updated 39m ago" */
  cardFlightAge: ".BLHUmb",
  cardFlightSource: ".AwWu6c",

  cardFares: ".mA0j1c:has(.IaOnnd, [data-departure-date])",
  cardFaresTitle: '.IpdEFe h3, .IpdEFe [role="heading"]',
  cardFaresPlace: "input.OPUTKe",
  cardFaresDate: "input.sXvokc",
  cardFaresOption: "[selected] .cHaqb",
  cardFaresCalendar: "[data-selected-index]",
  cardFaresDay: "[data-departure-date]",
  faresStartAttribute: "data-departure-date",
  faresEndAttribute: "data-return-date",
  faresPriceAttribute: "data-formatted-price",
  faresSelectedAttribute: "data-selected-index",
  cardFaresOffer: ".IaOnnd",
  cardFaresAirline: ".i05Lae",
  cardFaresDuration: ".eYRojf",
  cardFaresStops: ".JXgklb",
  cardFaresPrice: ".f2Asuc",
  /** "Save $170 – Nonstop flights from $98 if you fly to (HVN)" */
  cardFaresTip: ".Iyzojf",
};

const MAX_LEGS = 8;
/** Real pages have 91. */
const MAX_DAYS = 120;
const MAX_OFFERS = 6;
const MAX_NOTE = 200;
const MINUTE_MS = 60_000;

type Selectors = typeof DEFAULTS;

/** Google writes "-" where it knows nothing. */
function known(text: string | undefined) {
  return text && /[\p{L}\d]/u.test(text) ? text : undefined;
}

function readStop(
  element: Element,
  code: string,
  selectors: Selectors,
): FlightStop {
  const read = createReader(element);
  const [city, date] =
    shortText(
      textWithout(
        queryOne(element, selectors.cardFlightPlace),
        selectors.cardFlightHidden,
      ),
    )?.split(" · ") ?? [];
  const clock = queryOne(element, selectors.cardFlightClock);
  const time = clock && queryOne(clock, selectors.cardFlightValue);
  const isLate = !!time && matches(time, selectors.cardFlightLate);

  return {
    code,
    city,
    date,
    oldDate: read(selectors.cardFlightOldDate),
    label: clock ? createReader(clock)(selectors.cardFlightLabel) : undefined,
    time: known(shortText(elementText(time))),
    oldTime: read(selectors.cardFlightOldTime),
    ...(isLate ? { isLate } : {}),
    terminal: known(read(selectors.cardFlightTerminal)),
    gate: known(read(selectors.cardFlightGate)),
  };
}

function readDetails(
  element: Document | Element,
  selectors: Selectors,
  now: Date,
): FlightLeg["details"] {
  const read = createReader(element);
  const codes = queryAll(element, selectors.cardFlightCode).map((code) =>
    shortText(elementText(code)),
  );
  const [from, to] = queryAll(element, selectors.cardFlightStop);
  if (!from || !to || !codes[0] || !codes[1]) return undefined;

  const flown = /flex:\s*([\d.]+)/u.exec(
    queryOne(element, selectors.cardFlightProgress)?.attribs.style ?? "",
  )?.[1];

  return {
    stops: [
      readStop(from, codes[0], selectors),
      readStop(to, codes[1], selectors),
    ],
    progress: Math.min(1, Number(flown ?? 0) / 100),
    duration: tidyDuration(read(selectors.cardFlightDuration)),
    note: read(selectors.cardFlightNote, MAX_NOTE),
    asOf: readAge(read(selectors.cardFlightAge), now),
    source: read(selectors.cardFlightSource),
  };
}

/** When "Updated 39m ago" or "Vor 2 Std. aktualisiert" was. */
function readAge(text: string | undefined, now: Date) {
  const [, amount, unit] = /(\d+)\s*(m|h|st|se)/iu.exec(text ?? "") ?? [];
  if (text && !unit) return undefined;
  const minutes = { m: 1, h: 60, st: 60 }[unit?.toLowerCase() ?? ""] ?? 0;
  return new Date(
    now.getTime() - Number(amount ?? 0) * minutes * MINUTE_MS,
  ).toISOString();
}

function readLeg(
  card: Element,
  html: string,
  element: Element,
  selectors: Selectors,
  now: Date,
): FlightLeg | undefined {
  const read = createReader(element);
  const to = shortText(
    textWithout(
      queryOne(element, selectors.cardFlightTo),
      selectors.cardFlightToCode,
    ),
  );
  if (!to) return undefined;

  const status = queryOne(element, selectors.cardFlightStatus);
  const isLate = !!status && matches(status, selectors.cardFlightLate);
  // Only one leg is open. The others are in a script until someone clicks.
  const id = element.attribs["aria-controls"];
  const details =
    queryAll(card, "[id]").find((part) => part.attribs.id === id) ?? null;
  const hidden = details?.children.some(isElement)
    ? undefined
    : readHiddenPart(html, id);

  return {
    time: read(selectors.cardFlightTime),
    number: read(selectors.cardFlightNumber),
    to,
    code: read(selectors.cardFlightToCode),
    status: shortText(elementText(status)),
    ...(isLate ? { isLate } : {}),
    details: hidden
      ? readDetails(parseHtml(hidden), selectors, now)
      : details
        ? readDetails(details, selectors, now)
        : undefined,
  };
}

/** How a flight is doing, or undefined if the page has nothing about one. */
export function readGoogleFlight(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
  now = new Date(),
): FlightCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardFlight);
  const title = card && createReader(card)(selectors.cardFlightTitle);
  if (!card || !title) return undefined;

  const read = createReader(card);
  const legs = queryAll(card, selectors.cardFlightLeg)
    .slice(0, MAX_LEGS)
    .flatMap((leg) => readLeg(card, html, leg, selectors, now) ?? []);
  if (!legs.length) return undefined;

  return {
    kind: "flight",
    title,
    subtitle: read(selectors.cardFlightSubtitle),
    day: read(selectors.cardFlightDay),
    legs,
  };
}

/** Leaves the code of one airport, but not "(all airports)". */
function tidyPlace(place: string | undefined) {
  return shortText(place?.replace(/\s*\((?![A-Z]{3}\))[^)]*\)/gu, ""));
}

function readCalendar(
  card: Element,
  selectors: Selectors,
): FaresCard["calendar"] {
  const days = queryAll(card, selectors.cardFaresDay)
    .slice(0, MAX_DAYS)
    .map(({ attribs }) => {
      const from = attribs[selectors.faresStartAttribute] ?? "";
      const to = attribs[selectors.faresEndAttribute] ?? "";
      const label = shortText(attribs[selectors.faresPriceAttribute]) ?? "";
      return {
        from,
        ...(isDay(to) && to !== from ? { to } : {}),
        price: Number(label.replace(/\D/gu, "")),
        label,
      };
    });
  const selected = Number.parseInt(
    elementAttr(
      queryOne(card, selectors.cardFaresCalendar),
      selectors.faresSelectedAttribute,
    ) ?? "",
    10,
  );
  // One gap would shift all that is behind it.
  if (days.length < 2 || !days.every(({ from }) => isDay(from))) {
    return undefined;
  }

  return { days, ...(days[selected]?.price ? { selected } : {}) };
}

function isDay(text: string) {
  return /^\d{4}-\d\d-\d\d$/u.test(text) && !Number.isNaN(Date.parse(text));
}

/** What flights cost, or undefined if the page has nothing about it. */
export function readGoogleFares(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): FaresCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardFares);
  const title = card && createReader(card)(selectors.cardFaresTitle);
  if (!card || !title) return undefined;

  const valuesOf = (selector: string) =>
    queryAll(card, selector)
      .slice(0, 2)
      .map((input) => shortText(elementAttr(input, "value")));
  const [from, to] = valuesOf(selectors.cardFaresPlace);
  const calendar = readCalendar(card, selectors);
  const offers = queryAll(card, selectors.cardFaresOffer)
    .slice(0, MAX_OFFERS)
    .flatMap((offer): FaresCard["offers"] => {
      const read = createReader(offer);
      const airline = read(selectors.cardFaresAirline);
      const price = read(selectors.cardFaresPrice);

      return airline && price
        ? [
            {
              airline,
              logo: readPagePicture(
                html,
                queryOne(offer, "img[id]")?.attribs.id,
              )?.data,
              duration: tidyDuration(read(selectors.cardFaresDuration)),
              stops: read(selectors.cardFaresStops),
              price,
            },
          ]
        : [];
    });
  if (!offers.length && !calendar) return undefined;

  return {
    kind: "fares",
    title,
    from: tidyPlace(from),
    to: tidyPlace(to),
    dates: valuesOf(selectors.cardFaresDate).flatMap((date) => date ?? []),
    options: queryAll(card, selectors.cardFaresOption).flatMap(
      (option) => shortText(elementText(option)) ?? [],
    ),
    ...(calendar ? { calendar } : {}),
    offers,
    tip: createReader(card)(selectors.cardFaresTip, MAX_NOTE),
  };
}
