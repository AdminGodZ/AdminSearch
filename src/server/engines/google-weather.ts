// Reads the weather that Google shows above the results of "weather zurich".
//
// The page shows it in one system of units and hides the other. What it draws
// the hours from is further down, in the data of its scripts.

import type {
  WeatherCard,
  WeatherDay,
  WeatherMoment,
} from "../../features/search/types.ts";
import { clampText } from "./fields.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  matches,
  normalizeText,
  queryAll,
  queryOne,
} from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardWeather: "#wob_wc",
  /** The line above the results that says where they are for. */
  cardWeatherPlace: ".BBwThe",
  /** The units on show; those of the other system are hidden. */
  cardWeatherUnit: '.wob-unit [style*="display:inline"]',
  cardWeatherTemperature: "#wob_tm",
  cardWeatherOtherTemperature: "#wob_ttm",
  cardWeatherWind: "#wob_ws",
  cardWeatherOtherWind: "#wob_tws",
  cardWeatherRain: "#wob_pp",
  cardWeatherHumidity: "#wob_hm",
  cardWeatherTime: "#wob_dts",
  cardWeatherCondition: "#wob_dc",
  cardWeatherDay: ".wob_df",
  /** The day that the search asked for. */
  cardWeatherSelected: ".wob_ds",
  cardWeatherDayName: ".gOM0c",
  cardWeatherWarning: ".vk_gbt:has(.vk_h)",
  cardWeatherWarningTitle: ".vk_h",
  cardWeatherWarningArea: ".vk_sh",
  cardWeatherWarningText: "p",
  cardWeatherWarningSource: ".vk_sh + div",
};

const MAX_TEXT = 100;
const MAX_WARNING = 400;
const MAX_WARNINGS = 3;
const MAX_DAYS = 10;
const HOURS_A_DAY = 24;
/** Far more than the 90 KB that all scripts together get. */
const MAX_DATA_CHARS = 600_000;

type Selectors = typeof DEFAULTS;

/** An hour or a day, as the scripts of the page get it. */
type RawMoment = {
  c?: unknown;
  dts?: unknown;
  h?: unknown;
  iu?: unknown;
  p?: unknown;
  tm?: unknown;
  ttm?: unknown;
  tws?: unknown;
  ws?: unknown;
};

function readNumber(text: unknown) {
  const number = /[-−]?\d+(?:[.,]\d+)?/u.exec(String(text ?? ""))?.[0];
  return number
    ? Number(number.replace("−", "-").replace(",", "."))
    : undefined;
}

function readText(value: unknown, max = MAX_TEXT) {
  const text = typeof value === "string" ? normalizeText(value) : undefined;
  return text ? clampText(text, max) : undefined;
}

/** ".../svg/mostly_cloudy_night_light.svg" is "mostly_cloudy_night". */
function readSky(picture: unknown) {
  return /\/([a-z_]{3,60}?)(?:_light|_dark)?\.svg$/u.exec(
    String(picture ?? ""),
  )?.[1];
}

/** The number in front belongs to the system of units that the page shows. */
function readBoth(isMetric: boolean, shown: unknown, other: unknown) {
  const values = [readNumber(shown), readNumber(other)];
  const [metric, imperial] = isMetric ? values : values.reverse();
  return metric === undefined || imperial === undefined
    ? undefined
    : { metric, imperial };
}

function readMoment(
  isMetric: boolean,
  { iu, p, tm, ttm, tws, ws }: RawMoment,
): WeatherMoment | undefined {
  const temperature = readBoth(isMetric, tm, ttm);
  const wind = readBoth(isMetric, ws, tws);
  const sky = readSky(iu);

  return (
    temperature && {
      c: temperature.metric,
      f: temperature.imperial,
      rain: readNumber(p) ?? 0,
      kmh: wind?.metric ?? 0,
      mph: wind?.imperial ?? 0,
      ...(sky ? { sky } : {}),
    }
  );
}

/** The data for the scripts of the page: var pmc='{\x22…\x22:{…}}'. */
function readScriptData(html: string): Record<string, unknown> {
  const start = html.lastIndexOf("var pmc='") + "var pmc='".length;
  const end = html.indexOf("';", start);

  if (start < 9 || end < 0 || end - start > MAX_DATA_CHARS) return {};

  const text = html
    .slice(start, end)
    .replace(
      /\\(?:x([\da-f]{2})|u([\da-f]{4})|(.))/giu,
      (_, hex, code, char) =>
        hex || code
          ? String.fromCharCode(Number.parseInt(hex ?? code, 16))
          : char,
    );

  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

function readForecast(html: string) {
  for (const module of Object.values(readScriptData(html))) {
    const { wobdl, wobhl } = (module ?? {}) as Record<string, unknown>;

    if (Array.isArray(wobhl)) {
      return {
        days: (Array.isArray(wobdl) ? wobdl : []) as RawMoment[],
        hours: wobhl as RawMoment[],
      };
    }
  }

  return { days: [], hours: [] };
}

/** "Thursday 1:00 PM" and "Donnerstag, 13:00" are both 13. */
function readHour(time: unknown) {
  const [, hour, half] =
    /(\d{1,2})[:.]\d{2}\s*([ap])?\.?m?\.?$/iu.exec(String(time ?? "").trim()) ??
    [];
  if (!hour) return undefined;
  return half
    ? (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)
    : Number(hour);
}

function readHours(raw: RawMoment[], days: number, isMetric: boolean) {
  const first = readHour(raw[0]?.dts);
  const hours: WeatherCard["hours"] = [];

  if (first === undefined) return [];

  for (const [index, item] of raw.entries()) {
    const day = Math.floor((first + index) / HOURS_A_DAY);
    const hour = (first + index) % HOURS_A_DAY;
    if (day >= days) break;

    const moment = readMoment(isMetric, item ?? {});
    // Written in a way that is not known here: better no hours than wrong ones.
    if (!moment || readHour(item.dts) !== hour) return [];
    hours.push({ ...moment, day, hour });
  }

  return hours;
}

function readDays(
  card: Element,
  raw: RawMoment[],
  selectors: Selectors,
  isMetric: boolean,
) {
  const days: WeatherDay[] = [];

  for (const [index, element] of queryAll(
    card,
    selectors.cardWeatherDay,
  ).entries()) {
    const name = readText(
      elementText(queryOne(element, selectors.cardWeatherDayName)),
    );
    const [high, otherHigh, low, otherLow] = queryAll(element, ".wob_t").map(
      (node) => elementText(node),
    );
    const highest = readBoth(isMetric, high, otherHigh);
    const lowest = readBoth(isMetric, low, otherLow);
    if (!name || !highest || !lowest) break;

    const condition = readText(elementAttr(queryOne(element, "img"), "alt"));
    const sky = readSky(raw[index]?.iu);
    days.push({
      name,
      ...(condition ? { condition } : {}),
      ...(sky ? { sky } : {}),
      high: { c: highest.metric, f: highest.imperial },
      low: { c: lowest.metric, f: lowest.imperial },
    });
  }

  return days.slice(0, MAX_DAYS);
}

function readWarnings(document: Document, selectors: Selectors) {
  return queryAll(document, selectors.cardWeatherWarning)
    .slice(0, MAX_WARNINGS)
    .flatMap((element) => {
      const read = (selector: string, max?: number) =>
        readText(elementText(queryOne(element, selector)), max);
      const title = read(selectors.cardWeatherWarningTitle);
      return title
        ? [
            {
              title,
              area: read(selectors.cardWeatherWarningArea),
              source: read(selectors.cardWeatherWarningSource, MAX_WARNING),
              text: read(selectors.cardWeatherWarningText, MAX_WARNING),
            },
          ]
        : [];
    });
}

export function readGoogleWeather(
  document: Document,
  html: string,
  extra: Record<string, string>,
): WeatherCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardWeather);
  if (!card) return undefined;

  const read = (selector: string) => elementText(queryOne(card, selector));
  const isMetric = !read(selectors.cardWeatherUnit)?.includes("F");
  const forecast = readForecast(html);
  // For "weather tomorrow" the page shows that day in place of now.
  const present = forecast.hours[0] ?? {
    c: read(selectors.cardWeatherCondition),
    dts: read(selectors.cardWeatherTime),
    h: read(selectors.cardWeatherHumidity),
    p: read(selectors.cardWeatherRain),
    tm: read(selectors.cardWeatherTemperature),
    ttm: read(selectors.cardWeatherOtherTemperature),
    ws: read(selectors.cardWeatherWind),
    tws: read(selectors.cardWeatherOtherWind),
  };
  const now = readMoment(isMetric, present);
  if (!now) return undefined;

  const days = readDays(card, forecast.days, selectors, isMetric);

  return {
    kind: "weather",
    place: readText(
      elementText(queryOne(document, selectors.cardWeatherPlace)),
    ),
    time: readText(present.dts),
    condition: readText(present.c),
    humidity: readNumber(present.h),
    now,
    days,
    selected: Math.max(
      0,
      queryAll(card, selectors.cardWeatherDay)
        .slice(0, days.length)
        .findIndex((day) => matches(day, selectors.cardWeatherSelected)),
    ),
    hours: readHours(forecast.hours, days.length, isMetric),
    warnings: readWarnings(document, selectors),
  };
}
