import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith("@/")
      ? next(new URL(`${specifier.slice(2)}.ts`, root).href, context)
      : next(specifier, context);
  },
});

const { googleEngine } = await import("../src/server/engines/google.ts");
const { readGoogleCards } = await import(
  "../src/server/engines/google-cards.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors, parseEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { shareExtras } = await import("../src/features/search/server/extras.ts");
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const { formatMoney, parseMoney } = await import(
  "../src/features/search/lib/money.ts"
);
const { describeSky, formatTemperature, formatWind } = await import(
  "../src/features/search/lib/weather.ts"
);

// Parts of real pages, captured 2026-12-31 and reduced to the card, without
// anything about the session.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");
const load = (name) => readFileSync(new URL(`${name}.html`, fixtures), "utf8");
const readAll = (html) =>
  readGoogleCards(parseHtml(html), html, selectors.extra);
/** The card of a saved page, changed by `edit` before it is read. */
const read = (name, edit = (html) => html) =>
  readAll(edit(load(`card-${name}`)))[0];
const replace = (from, to) => (html) => {
  assert.ok(html.includes(from), from);
  return html.replaceAll(from, to);
};

describe("google: cards", () => {
  for (const name of [
    "weather",
    "weather-tomorrow",
    "share",
    "index-de",
    "coin",
    "exchange",
    "exchange-de",
    "clock",
    "sun-de",
    "date",
    "translation",
    "units",
    "calculation",
  ]) {
    test(name, (t) => {
      // Charts of a month only say "Dec 9".
      t.mock.timers.enable({
        apis: ["Date"],
        now: Date.UTC(2026, 11, 31, 12),
      });
      const cards = readAll(load(`card-${name}`));
      assert.equal(cards.length, 1);
      assert.ok(isAnswerCard(cards[0]));
      // The hours are long and alike.
      t.assert.snapshot(
        cards[0].kind === "weather"
          ? { ...cards[0], hours: cards[0].hours.slice(0, 3) }
          : cards[0],
      );
    });
  }

  test("other pages have none", () => {
    const others = readdirSync(fixtures).filter(
      (name) =>
        name.endsWith(".html") &&
        !name.startsWith("card-") &&
        !name.startsWith("images-") &&
        !name.startsWith("listing-") &&
        !name.startsWith("media-") &&
        !name.startsWith("places-") &&
        !name.startsWith("questions") &&
        // Somebody asked for their opening hours, which are a card.
        !["place-night.html", "place-shop.html"].includes(name),
    );
    assert.ok(others.length >= 8);
    for (const name of others) {
      const cards = readAll(load(name.replace(".html", "")));
      // Whole pages have videos and posts between their results.
      const isWhole = name.startsWith("web-");
      assert.deepEqual(
        cards.filter(({ after }) => !isWhole || !after),
        [],
        name,
      );
    }
  });

  test("come with the first page of results only", () => {
    const html = load("web-direct-links").replace(
      "</body>",
      `${load("card-clock")}</body>`,
    );
    const parse = (page) =>
      googleEngine.parse(
        html,
        { query: "x", page, safeSearch: 1 },
        { session: null, selectors },
      );
    assert.equal(parse(1).extras.cards[0].kind, "clock");
    assert.equal(parse(2).extras, undefined);
  });

  test("a changed selector can be replaced and is checked", () => {
    const raw = structuredClone(selectors);
    raw.extra.cardClock = "div[";
    assert.throws(() => parseEngineSelectors("google", raw), /invalid CSS/u);
  });
});

describe("google: weather", () => {
  test("the hours go on over midnight", () => {
    const { hours } = read("weather");
    const midnight = hours.findIndex(({ hour }) => hour === 0);
    assert.ok(midnight > 0);
    assert.equal(hours[midnight - 1].hour, 23);
    assert.equal(hours[midnight - 1].day, 0);
    assert.equal(hours[midnight].day, 1);
  });

  test("now stays now when the search is about tomorrow", () => {
    const { days, hours, now, selected } = read("weather-tomorrow");
    assert.equal(selected, 1);
    assert.equal(days.length, 8);
    assert.equal(now.c, hours[0].c);
  });

  test("Celsius is Celsius whatever the page shows", () => {
    for (const name of ["weather", "weather-tomorrow"]) {
      const { days, hours } = read(name);
      const values = [
        ...hours,
        ...days.map(({ high }) => high),
        ...days.map(({ low }) => low),
      ];
      for (const { c, f } of values)
        assert.ok(Math.abs(c * 1.8 + 32 - f) <= 1.5, `${c} °C, ${f} °F`);
    }
  });

  test("without its data a page still says what the weather is", () => {
    const card = read("weather", (html) => html.replace(/<script>.*/su, ""));
    assert.deepEqual(card.hours, []);
    assert.equal(card.now.c, read("weather").now.c);
    assert.equal(card.days.length, 8);
    assert.equal(card.now.sky, undefined);
  });

  test("hours in an unknown notation are left out instead of guessed", () => {
    const spoil = (html) =>
      html.replace(/(dts\\x22:\\x22)[^\\]+(\\x22)/gu, "$1noon$2");
    assert.deepEqual(read("weather", spoil).hours, []);
    const broken = read("weather", (html) =>
      html.replace("var pmc='{", "var pmc='{{"),
    );
    assert.deepEqual(broken.hours, []);
    assert.equal(broken.kind, "weather");
  });
});

describe("google: prices", () => {
  const ends = ({ chart }) => chart.lines.at(-1).points.at(-1)[1];
  const isNear = (value, expected) =>
    assert.ok(
      Math.abs(value - expected) < expected * 0.001,
      `${value}, not ${expected}`,
    );

  test("the chart ends at the price that is shown", () => {
    isNear(ends(read("coin")), Number(read("coin").price.replace(",", "")));
    isNear(ends(read("exchange")), read("exchange").rate);
    isNear(
      ends(read("index-de")),
      Number(read("index-de").price.replace(/['’]/u, "")),
    );
    const share = read("share");
    const [open, after] = share.chart.lines;
    assert.equal(open.isOutside, undefined);
    assert.equal(after.isOutside, true);
    isNear(open.points.at(-1)[1], Number(share.price));
  });

  test("the time below a chart is known in between, too", (t) => {
    const { span } = read("share").chart;
    assert.equal(span.unit, "minute");
    assert.equal(Math.round(span.from / 10), 57); // 9:30 AM
    assert.equal(Math.round(span.to / 10), 120); // 8:00 PM

    // The month before counts, also across a new year.
    for (const [now, year] of [
      [Date.UTC(2026, 11, 31, 12), 2026],
      [Date.UTC(2027, 0, 2, 12), 2026],
    ]) {
      t.mock.timers.enable({ apis: ["Date"], now });
      const { span: month, times } = read("exchange").chart;
      const [first] = times;
      const day = Math.round(month.from + first.at * (month.to - month.from));
      const date = new Date(day * 86_400_000).toISOString();
      assert.equal(month.unit, "day");
      assert.equal(
        date.slice(0, 10),
        `${year}-12-${first.label.replace(/\D/gu, "").padStart(2, "0")}`,
      );
      t.mock.timers.reset();
    }
  });

  test("a part of a coin is converted instead", () => {
    const { amount, from, kind, to } = read(
      "coin",
      replace('value="1"', 'value="0.5"'),
    );
    assert.equal(kind, "exchange");
    assert.deepEqual(
      [amount, from, to],
      [0.5, "Bitcoin", "United States Dollar"],
    );
  });

  test("a chart that cannot be read is left out, the price is not", () => {
    const card = read("share", (html) =>
      html.replaceAll(/viewbox="[^"]*"/giu, ""),
    );
    assert.equal(card.chart, undefined);
    assert.equal(card.price, read("share").price);
  });
});

describe("google: short answers", () => {
  test("a clock needs a zone that exists", () => {
    const zone = replace(read("clock").zone, "Mars/Olympus_Mons");
    assert.equal(read("clock", zone), undefined);
  });

  test("a translation needs a text", () => {
    const empty = (html) =>
      html.replace(/(id="tw-target-text".*?<span[^>]*>)[^<]+/su, "$1");
    assert.equal(read("translation", empty), undefined);
  });
});

describe("cards on their way to the browser", () => {
  test("cards are passed on with the info box", () => {
    const cards = [read("clock")];
    const area = { name: "Bern" };
    assert.deepEqual(shareExtras({ area, cards }, true), {
      area,
      cards,
      infoboxes: [],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(cards)), cards);
  });

  test("anything else in the browser's memory is not a card", () => {
    for (const value of [null, undefined, "clock", {}, { kind: "new" }])
      assert.equal(isAnswerCard(value), false);
  });
});

describe("weather: pictures and units", () => {
  test("names of the weather become pictures", () => {
    for (const [name, sky] of Object.entries({
      sunny: { light: "sun" },
      clear_night: { light: "moon" },
      mostly_clear_night: { light: "moon", cloud: "small" },
      partly_cloudy: { light: "sun", cloud: "small" },
      mostly_cloudy_night: { light: "moon", cloud: "large" },
      cloudy: { cloud: "large" },
      drizzle: { cloud: "large", falls: "drizzle" },
      heavy_rain: { cloud: "large", falls: "rain" },
      scattered_showers_day: { light: "sun", cloud: "large", falls: "rain" },
      snow_showers_snow: { cloud: "large", falls: "snow" },
      wintry_mix: { cloud: "large", falls: "mix" },
      strong_thunderstorms: {
        cloud: "large",
        falls: "rain",
        hasLightning: true,
      },
      haze_fog_dust_smoke: { hasFog: true },
      windy: { hasWind: true },
    }))
      assert.deepEqual(describeSky(name), sky, name);
    assert.equal(describeSky("eclipse"), undefined);
    assert.equal(describeSky(undefined), undefined);
  });

  test("every picture on the saved pages is known", () => {
    for (const name of ["weather", "weather-tomorrow"]) {
      const { days, hours } = read(name);
      for (const { sky } of [...days, ...hours])
        assert.ok(describeSky(sky), `${sky}`);
    }
  });

  test("values are shown in either system", () => {
    const moment = { c: -3, f: 27, rain: 0, kmh: 8, mph: 5 };
    assert.equal(formatTemperature(moment, "metric"), "−3°");
    assert.equal(formatTemperature(moment, "imperial"), "27°");
    assert.equal(formatWind(moment, "metric"), "8 km/h");
    assert.equal(formatWind(moment, "imperial"), "5 mph");
  });
});

describe("money", () => {
  test("small amounts keep the digits that matter", () => {
    assert.equal(formatMoney(1234.5, "en"), "1,234.50");
    assert.equal(formatMoney(1234.5, "de"), "1.234,50");
    assert.equal(formatMoney(0.000012345, "en"), "0.00001235");
    assert.equal(formatMoney(0, "en"), "0.00");
  });

  test("amounts are read the way people type them", () => {
    for (const [text, locale, amount] of [
      ["100", "en", 100],
      ["1,250.50", "en", 1250.5],
      ["1.250,50", "de", 1250.5],
      ["1,000", "en", 1000],
      ["1.000", "de", 1000],
      ["0,5", "en", 0.5],
      ["0.5", "de", 0.5],
      [".5", "en", 0.5],
      ["12 000", "en", 12000],
      ["", "en", undefined],
      ["abc", "en", undefined],
      ["1.2.3", "en", undefined],
    ])
      assert.equal(parseMoney(text, locale), amount, `${text} (${locale})`);
  });
});
