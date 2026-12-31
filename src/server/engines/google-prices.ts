// Reads what Google shows above the results of "apple stock", "bitcoin price"
// and "100 usd to chf": a price, how it has changed, and a chart of it.

import type {
  ExchangeCard,
  PriceCard,
  PriceChange,
  PriceChart,
  RelatedPrice,
} from "../../features/search/types.ts";
import { clampText } from "./fields.ts";
import { readGoogleQuery } from "./google-links.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  isElement,
  queryAll,
  queryOne,
  textWithout,
} from "./html.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  /** Texts for other times of the day and other periods, which are hidden. */
  cardHidden: ".tfDdVe, .a4vfUd, .Banwrb",
  cardPrice: '[data-attrid="Price"], [data-attrid="Converter"]:has(.pclqee)',
  /** Digits that roll come first; this is the number behind them. */
  cardPriceValue: ".uRbih, .pclqee",
  cardPriceCurrency: ".knFDje, .dvZgKd",
  cardPriceName:
    '[data-attrid="title"], [data-attrid="Company Name"], [data-attrid="Converter"] .cbXzDb',
  cardPriceSymbol: '[data-attrid="subtitle"], [data-attrid="Ticker Symbol"]',
  cardPriceChange: ".WlRRw, .iXabQc",
  cardPricePeriod: ".inTfFd, .imuTAe",
  cardPriceTime: ".TgMHGc, .ciceSb, .k0Rg6d",
  cardPriceOutside: ".qFiidc",
  cardPriceFact: ".CYGKSb tr",
  /** "Related markets" */
  cardPriceRelated: "g-link a:has(.maIvLb)",
  cardPriceRelatedName: ".maIvLb .qZewN",
  cardPriceRelatedValue: ".maIvLb .IsqQVc",
  cardPriceRelatedChange: '[class*="fw-price-"]',
  cardPriceRise: ".fw-price-up",
  cardPriceFall: ".fw-price-dn",
  cardExchange: '[data-attrid="Converter"]:has([data-exchange-rate])',
  cardExchangeAmount: 'input[type="number"]',
  cardExchangeUnit: "option[selected]",
  cardExchangeSource: ".k0Rg6d > span a",
  cardChart: ".uch-svg",
  cardChartArea: ".uch-psvg",
  cardChartPrice: ".iHd7Ld",
  cardChartPriceLabel: ".wh9d9d",
  cardChartTime: ".uch-xa-tl",
  cardChartPreviousClose: ".ep2fDf",
  cardChartPeriod: '[data-period][aria-pressed="true"] [aria-label]',
};

const MAX_TEXT = 100;
const MAX_FACTS = 12;
const MAX_POINTS = 400;
const MAX_RELATED = 6;
const MINUTES_A_DAY = 1_440;
const DAY_MS = 86_400_000;
/** The color of prices from outside the hours of the exchange. */
const OUTSIDE_COLOR = "#ccc";
/** A number with its decimals and groups, in any country's way. */
const NUMBER = "\\d(?:[\\d.,'’\\u00a0\\u202f]*\\d)?";
const CHANGE = `([+−-]${NUMBER})`;

type Selectors = typeof DEFAULTS;

function short(text: string | undefined) {
  return text ? clampText(text, MAX_TEXT) : undefined;
}

function visibleText(element: Element | null, hidden: string) {
  return short(textWithout(element, hidden));
}

/** "Dec 30, 10:58 PM UTC · From Morningstar · Disclaimer" up to the links. */
function readTime(element: Element | null, { cardHidden }: Selectors) {
  const text = visibleText(element, `${cardHidden}, a, g-link, span:has(a)`);
  return text?.replace(/[\s·•]+$/u, "") || undefined;
}

function readChange(text: string | undefined): PriceChange | undefined {
  const percent = new RegExp(`${NUMBER}\\s?%`, "u").exec(text ?? "")?.[0];
  const amount = new RegExp(`(?:^|\\s)${CHANGE}`, "u").exec(text ?? "")?.[1];
  if (!percent) return undefined;

  return {
    percent,
    ...(amount ? { amount } : {}),
    trend:
      !amount || /^\D*0*(?:\D0*)*$/u.test(amount)
        ? "flat"
        : amount.startsWith("+")
          ? "up"
          : "down",
  };
}

/**
 * Reads "1,234.5", "1.234,5" and "1'234.5". What the last mark of a number
 * such as "1.065" means depends on the country, so `decimal` has to tell.
 */
function readNumber(text: string | undefined, decimal: string) {
  const digits = [...(text ?? "")]
    .filter((char) => char === decimal || /\d/u.test(char))
    .join("")
    .replace(decimal, ".");
  return digits ? Number(digits) : Number.NaN;
}

/** The price itself: only three digits after a single mark are a group. */
function readPrice(text: string) {
  const marks = text.match(/[.,]/gu) ?? [];
  const last = marks.at(-1) ?? ".";
  const isGroup =
    marks.length > 0 &&
    marks.every((mark) => mark === last) &&
    (marks.length > 1 || /^[1-9]\d{0,2}[.,]\d{3}$/u.test(text));
  return readNumber(text, isGroup ? (last === "." ? "," : ".") : last);
}

function readPercentage(element: Element, side: "left" | "top") {
  const value = new RegExp(`(?:^|;)\\s*${side}:\\s*([\\d.]+)%`, "u").exec(
    element.attribs.style ?? "",
  )?.[1];
  return value === undefined ? undefined : round(Number(value) / 100);
}

function round(value: number, digits = 7) {
  return Number(value.toPrecision(digits));
}

/**
 * The page draws the chart as a line. The labels of the axis tell what price
 * a height stands for; `price` has to be on it, which tells how to read them.
 */
function readChart(
  document: Document,
  price: number,
  selectors: Selectors,
): PriceChart | undefined {
  const chart = queryOne(document, selectors.cardChart);
  const area = queryOne(chart ?? document, selectors.cardChartArea);
  const [, , width = 0, height = 0] = (area?.attribs.viewbox ?? "")
    .split(/\s+/u)
    .map(Number);
  if (!chart || !area || !(width > 0) || !(height > 0)) return undefined;

  const labels = queryAll(chart, selectors.cardChartPrice).flatMap((tick) => {
    const top = readPercentage(tick, "top");
    const label = elementText(queryOne(tick, selectors.cardChartPriceLabel));
    return top === undefined || !label ? [] : [{ top, label }];
  });
  const [prices] = [".", ","]
    .map((decimal) =>
      labels.map(({ label, top }) => ({
        top,
        label,
        price: readNumber(label, decimal),
      })),
    )
    .sort((a, b) => distance(a, price) - distance(b, price));
  const lowest = prices?.at(0);
  const highest = prices?.at(-1);
  if (!lowest || !highest || !(highest.price > lowest.price)) return undefined;

  const priceAt = (top: number) =>
    round(
      lowest.price +
        ((lowest.top - top) / (lowest.top - highest.top)) *
          (highest.price - lowest.price),
    );
  const lines = queryAll(area, "path[d]").flatMap(
    ({ attribs }): PriceChart["lines"] => {
      const points = [
        ...(attribs.d ?? "").matchAll(/[ML]\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/gu),
      ]
        .map(([, x, y]) => [Number(x) / width, Number(y) / height] as const)
        // The line goes on around the area below it, far outside.
        .filter(([at, top]) => at >= 0 && at <= 1 && top >= 0 && top <= 1)
        .map(([at, top]): [number, number] => [round(at), priceAt(top)]);
      return points.length < 2 || points.length > MAX_POINTS
        ? []
        : [
            {
              points,
              ...(attribs.stroke === OUTSIDE_COLOR
                ? { isOutside: true as const }
                : {}),
            },
          ];
    },
  );
  if (!lines.length) return undefined;

  const mark = queryOne(chart, selectors.cardChartPreviousClose);
  const markTop = mark ? readPercentage(mark, "top") : undefined;
  const period = elementAttr(
    queryOne(document, selectors.cardChartPeriod),
    "aria-label",
  );

  const times = queryAll(chart, selectors.cardChartTime).flatMap((tick) => {
    const at = readPercentage(tick, "left");
    const label = short(elementText(tick));
    return at === undefined || !label ? [] : [{ at, label }];
  });

  return {
    lines,
    times,
    span: readSpan(times, Date.now()),
    prices: prices.map(({ label, price }) => ({ label, price })),
    ...(markTop === undefined ? {} : { previousClose: priceAt(markTop) }),
    ...(period ? { period } : {}),
  };
}

/** "1:30 PM" and "13:30" are both 810. */
function readMinutes(label: string) {
  const [, hour, minute, half] =
    /^(\d{1,2})[:.](\d{2})\s*([ap]m)?$/iu.exec(label) ?? [];
  if (!hour) return undefined;
  const hours = half
    ? (Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0)
    : Number(hour);
  return hours * 60 + Number(minute);
}

/** The last day before `limit` that the calendar gives this number. */
function dayBefore(limit: number, number: number) {
  for (let day = limit - 1; day > limit - 62; day -= 1) {
    if (new Date(day * DAY_MS).getUTCDate() === number) return day;
  }
  return undefined;
}

/** What the time axis covers, from labels such as "2:00 PM" or "Dec 9". */
function readSpan(times: PriceChart["times"], now: number): PriceChart["span"] {
  const first = times.at(0);
  const last = times.at(-1);
  if (!first || !last || !(last.at > first.at)) return undefined;

  let unit: "minute" | "day" = "minute";
  let start = readMinutes(first.label);
  let end = readMinutes(last.label);

  if (start !== undefined && end !== undefined) {
    if (end <= start) end += MINUTES_A_DAY;
  } else {
    const [, from] = /^\D*(\d{1,2})\D*$/u.exec(first.label) ?? [];
    const [, to] = /^\D*(\d{1,2})\D*$/u.exec(last.label) ?? [];
    // Tomorrow is not over yet anywhere, so it is the limit.
    unit = "day";
    end = to ? dayBefore(Math.floor(now / DAY_MS) + 2, Number(to)) : undefined;
    start =
      from && end !== undefined ? dayBefore(end, Number(from)) : undefined;
  }

  if (start === undefined || end === undefined) return undefined;

  const slope = (end - start) / (last.at - first.at);
  return {
    unit,
    from: round(start - first.at * slope),
    to: round(end + (1 - last.at) * slope),
  };
}

/** How far a price is outside of an axis, in heights of that axis. */
function distance(ticks: { price: number }[], price: number) {
  const values = ticks.map((tick) => tick.price);
  const low = Math.min(...values);
  const high = Math.max(...values);
  return high > low
    ? Math.max(0, low - price, price - high) / (high - low)
    : Number.POSITIVE_INFINITY;
}

function readOutside(
  document: Document,
  selectors: Selectors,
): PriceCard["outside"] {
  const text = visibleText(
    queryOne(document, selectors.cardPriceOutside),
    selectors.cardHidden,
  );
  const [, label, price, rest] =
    new RegExp(`^(\\D+?)\\s+(${NUMBER})(?:\\s+(.+))?$`, "u").exec(text ?? "") ??
    [];
  if (!label || !price) return undefined;

  const change = readChange(rest);
  return { label, price, ...(change ? { change } : {}) };
}

function readRelated(document: Document, selectors: Selectors) {
  return queryAll(document, selectors.cardPriceRelated)
    .slice(0, MAX_RELATED)
    .flatMap((link): RelatedPrice[] => {
      const read = (selector: string) =>
        short(elementText(queryOne(link, selector)));
      const name = read(selectors.cardPriceRelatedName);
      const value = read(selectors.cardPriceRelatedValue);
      const percent = read(selectors.cardPriceRelatedChange);
      const query = readGoogleQuery(elementAttr(link, "href"));
      if (!name || !value || !query) return [];

      // Only its color tells which way it went.
      const trend = queryOne(link, selectors.cardPriceRise)
        ? "up"
        : queryOne(link, selectors.cardPriceFall)
          ? "down"
          : "flat";
      return [
        {
          name,
          value,
          change: percent ? { percent, trend } : undefined,
          query,
        },
      ];
    });
}

export function readGooglePrice(
  document: Document,
  extra: Record<string, string>,
): PriceCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardPrice);
  if (!card) return undefined;

  const read = (selector: string, hidden = selectors.cardHidden) =>
    visibleText(queryOne(document, selector), hidden);
  const price = short(elementText(queryOne(card, selectors.cardPriceValue)));
  // Coins say "Market Summary > Bitcoin", with a link in front.
  const name = read(selectors.cardPriceName, "a")?.replace(/^[>›]\s*/u, "");
  // "0.5 btc to usd" shows the price of one coin, but asks for something else.
  const amount = elementAttr(
    queryOne(card, selectors.cardExchangeAmount),
    "value",
  );
  if (!price || !name || (amount !== undefined && Number(amount) !== 1)) {
    return undefined;
  }

  const change = readChange(read(selectors.cardPriceChange));
  const period = read(selectors.cardPricePeriod);

  return {
    kind: "price",
    name,
    symbol: read(selectors.cardPriceSymbol),
    price,
    currency: read(selectors.cardPriceCurrency),
    change: change && { ...change, ...(period ? { period } : {}) },
    time: readTime(queryOne(document, selectors.cardPriceTime), selectors),
    outside: readOutside(document, selectors),
    facts: queryAll(document, selectors.cardPriceFact)
      .flatMap((row) => {
        const cells = row.children.filter(isElement);
        const label = short(elementText(cells[0]))?.replaceAll("|", " ");
        const value = short(elementText(cells[1]));
        return label && value && value !== "-" ? [{ label, value }] : [];
      })
      .slice(0, MAX_FACTS),
    chart: readChart(document, readPrice(price), selectors),
    related: readRelated(document, selectors),
  };
}

export function readGoogleExchange(
  document: Document,
  extra: Record<string, string>,
): ExchangeCard | undefined {
  const selectors: Selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardExchange);
  if (!card) return undefined;

  // The page says 0.8684999999999999 for 0.8685.
  const rate = round(
    Number(
      elementAttr(queryOne(card, "[data-exchange-rate]"), "data-exchange-rate"),
    ),
    12,
  );
  const amount = Number(
    elementAttr(queryOne(card, selectors.cardExchangeAmount), "value"),
  );
  const [from, to] = queryAll(card, selectors.cardExchangeUnit).map((unit) =>
    short(elementText(unit)),
  );
  if (!(rate > 0) || !(amount > 0) || !from || !to) return undefined;

  return {
    kind: "exchange",
    amount,
    from,
    to,
    rate,
    time: readTime(queryOne(card, selectors.cardPriceTime), selectors),
    source: short(elementText(queryOne(card, selectors.cardExchangeSource))),
    chart: readChart(document, rate, selectors),
  };
}
