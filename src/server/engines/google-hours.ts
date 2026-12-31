// Reads when a place is open and how busy it usually is, for the info box.
// Google shows today; the script behind the page has the other days.

import type { BusyTimes, OpeningDay } from "../../features/search/types.ts";
import { withHiddenParts } from "./google-scripts.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementText,
  isElement,
  isText,
  normalizeText,
  queryAll,
  queryOne,
} from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  infoHoursDay: ".WgFkxc tr",
  /** "The hours might differ", at a holiday without hours of its own. */
  infoHoursDoubt: ".LSCqpe",
  infoBusy: '[data-md="123"]:has([data-hour])',
  infoBusyDay: "[data-day]",
  infoBusyDayName: "span",
  infoBusyHour: "[data-hour]",
  /** How many people are there right now, as a bar. */
  infoBusyLive: ".fC8LVe",
  infoBusyLiveText: ".N7cLyc:has(.R8TjYe)",
  infoBusyLiveLabel: ".R8TjYe",
  infoBusyStay: ".ydFrHf",
};

const DAYS = 7;
const MAX_TIMES = 4;
const MAX_STAY = 120;
/** Of the seven days of one place; real ones have up to 9,000 characters. */
const MAX_DATA = 40_000;
/** Google draws a bar this high for the busiest hour. */
const BAR_HEIGHT = 75;
/** An hour: [13,[97,null,"12 PM","Usually as busy as it gets",null,"1 PM"]] */
const HOUR = /\[\d{1,2},\[\d{1,3},null,"[^"]*","[^"]*",null,"/u;
/** What the seven days start with. */
const WEEK = "[[[[1,[";

type Selectors = typeof DEFAULTS;

/** Whether "Open" or "Closed" is written in green or in red. */
export function readIsOpen(status: Element | null) {
  const [, red, green] =
    /rgba?\((\d+), ?(\d+)/u.exec(status?.attribs.style ?? "") ?? [];
  return red && green ? Number(green) > Number(red) : undefined;
}

/** The text of a cell without the elements in it, and those of each element. */
function readCell(cell: Element | undefined) {
  const children = cell?.children ?? [];
  return {
    texts: children
      .filter(isText)
      .flatMap(({ data }) => normalizeText(data) ?? []),
    elements: children.filter(isElement),
  };
}

function readDay(row: Element, selectors: Selectors): OpeningDay[] {
  const [first, second] = row.children.filter(isElement);
  const day = readCell(first);
  const hours = readCell(second);
  const [name] = day.texts;
  const doubt = createReader(row)(selectors.infoHoursDoubt);
  // A second time of the same day stands in an element of its own.
  const times = [
    ...hours.texts,
    ...hours.elements
      .filter((element) => !queryOne(element, "span"))
      .flatMap((element) => shortText(elementText(element)) ?? []),
  ];
  if (!name || !times.length) return [];

  const holiday = shortText(elementText(day.elements[0]));
  return [
    {
      name,
      times: times.slice(0, MAX_TIMES),
      notes: [holiday?.replace(/^\((.+)\)$/u, "$1"), doubt].flatMap(
        (note) => note ?? [],
      ),
    },
  ];
}

/** The opening hours of the next seven days, today first. */
export function readGoogleHours(
  line: Element,
  html: string,
  extra: Record<string, string> = {},
): OpeningDay[] {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  return withHiddenParts(line, html)
    .flatMap((part) => queryAll(part, selectors.infoHoursDay))
    .slice(0, DAYS)
    .flatMap((row) => readDay(row, selectors));
}

/** The list that starts at `start` in a script, or undefined. */
function readList(html: string, start: number): unknown {
  const text = html.slice(start, start + MAX_DATA);
  let depth = 0;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      index += 1;
      while (index < text.length && text[index] !== '"') {
        index += text[index] === "\\" ? 2 : 1;
      }
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (!depth) {
        try {
          return JSON.parse(text.slice(0, index + 1));
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
}

function toList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function toLevel(value: unknown) {
  const level = Math.round(Number(value));
  return level >= 0 ? Math.min(level, 100) : 0;
}

/** The hours of all days, by the number of the day: 1 is Monday. */
function readWeek(html: string) {
  const position = HOUR.exec(html)?.index ?? -1;
  // Days without hours may come first; they are short.
  const start = html.lastIndexOf(WEEK, position);
  const week = new Map<number, BusyTimes["days"][number]["hours"]>();
  if (start < 0) return week;

  const [data] = toList(readList(html, start));
  for (const day of toList(toList(data)[0])) {
    const [number, details] = toList(day);
    const hours = toList(toList(details)[0]).flatMap((entry) => {
      const [hour, values] = toList(entry);
      const [level, , , text] = toList(values);
      return Number.isInteger(hour)
        ? [
            {
              hour: Number(hour) % 24,
              level: toLevel(level),
              text: shortText(typeof text === "string" ? text : undefined),
            },
          ]
        : [];
    });
    week.set(Number(number), hours.slice(0, 24));
  }

  return week;
}

function readLive(
  card: Element,
  selectors: Selectors,
): Pick<BusyTimes, "live"> {
  const bar = queryAll(card, selectors.infoBusyHour)
    .map((hour) => ({
      hour: Number(hour.attribs["data-hour"]) % 24,
      height: /height:\s*([\d.]+)px/u.exec(
        queryOne(hour, selectors.infoBusyLive)?.attribs.style ?? "",
      )?.[1],
    }))
    .find(({ height }) => height);
  const line = queryOne(card, selectors.infoBusyLiveText);
  const label = elementText(
    line && queryOne(line, selectors.infoBusyLiveLabel),
  );
  const text = shortText(elementText(line)?.slice(label?.length ?? 0));
  return bar && text
    ? {
        live: {
          hour: bar.hour,
          level: toLevel((Number(bar.height) / BAR_HEIGHT) * 100),
          text,
        },
      }
    : {};
}

/** How many people are usually at a place, hour by hour. */
export function readGoogleBusyTimes(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): BusyTimes | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.infoBusy);
  if (!card) return undefined;

  const week = readWeek(html);
  const names = queryAll(card, selectors.infoBusyDay).slice(0, DAYS);
  const days = names.map((day) => ({
    name: shortText(day.attribs["aria-label"]) ?? "",
    short: createReader(day)(selectors.infoBusyDayName) ?? "",
    hours: week.get(Number(day.attribs["data-day"])) ?? [],
  }));
  if (days.length !== DAYS || !days.some(({ hours }) => hours.length)) {
    return undefined;
  }

  return {
    days,
    today: Math.max(
      0,
      names.findIndex((day) => day.attribs["aria-checked"] === "true"),
    ),
    ...readLive(card, selectors),
    stay: createReader(card)(selectors.infoBusyStay, MAX_STAY),
  };
}
