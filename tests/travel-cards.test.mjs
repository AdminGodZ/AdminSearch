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

const { readGoogleCards } = await import(
  "../src/server/engines/google-cards.ts"
);
const { findTimeZone, readPastMoment } = await import(
  "../src/server/engines/google-moment.ts"
);
const { readHiddenPart, readStringsFrom } = await import(
  "../src/server/engines/google-scripts.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");

// Parts of real pages, captured 2026-12-31 and reduced to the card, without
// anything about the session. The pictures are made up.
const NOW = Date.UTC(2026, 11, 31, 5, 30);
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const { extra } = getBundledEngineSelectors("google");

/** The cards of a saved page, changed by `edit` before it is read. */
function readAll(t, name, edit = (html) => html) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const html = edit(
    readFileSync(new URL(`card-travel-${name}.html`, fixtures), "utf8"),
  );
  return readGoogleCards(parseHtml(html), html, extra);
}

function read(t, name, edit) {
  const cards = readAll(t, name, edit);
  assert.equal(cards.length, 1);
  return cards[0];
}

const replace = (from, to) => (html) => {
  assert.ok(html.includes(from), from);
  return html.replaceAll(from, to);
};

const readKind = (t, kind, name, edit) =>
  readAll(t, name, edit).find((card) => card.kind === kind);

/** The same cards without what makes a snapshot too long to read. */
function shortened(cards) {
  return JSON.parse(JSON.stringify(cards), (key, value) =>
    key === "days"
      ? value.map(({ from, label, to }) => `${from} ${to} ${label}`)
      : typeof value === "string" && value.startsWith("data:")
        ? "picture"
        : value,
  );
}

describe("google: travel", () => {
  const names = readdirSync(fixtures).flatMap(
    (name) => /^card-travel-(.+)\.html$/u.exec(name)?.[1] ?? [],
  );

  for (const name of names) {
    test(name, (t) => {
      const cards = readAll(t, name);
      assert.ok(cards.length > 0);
      assert.ok(cards.every(isAnswerCard));
      t.assert.snapshot(shortened(cards));
    });
  }

  test("a closed leg is read from the script that has it", (t) => {
    const [first, second] = read(t, "flight-legs").legs;
    assert.deepEqual(
      first.details.stops.map(({ code }) => code),
      ["SYD", "SIN"],
    );
    assert.deepEqual(
      second.details.stops.map(({ code }) => code),
      ["SIN", "LHR"],
    );
  });

  test("the flights of a route have their numbers", (t) => {
    const { legs, title } = readKind(t, "flight", "flights-of-route");
    assert.equal(title, "Flight status");
    assert.deepEqual(
      legs.map(({ details, number }) => [number, details.stops[0].code]),
      [
        ["UA 759", "ORD"],
        ["WN 2958", "MDW"],
      ],
    );
  });

  test("a closed leg without its script still says how it goes", (t) => {
    const [first, second] = read(
      t,
      "flight-legs",
      replace("jsl.dh(", "changed("),
    ).legs;
    assert.equal(first.status, "Arrived late");
    assert.equal(first.details, undefined);
    assert.ok(second.details);
  });

  test("the age of the data counts back from now", (t) => {
    const age = (text) => {
      const { legs } = read(t, "flight-late", replace("Updated 22m ago", text));
      const { asOf } = legs[0].details;
      return asOf && (NOW - Date.parse(asOf)) / 60_000;
    };
    assert.equal(age("Updated 22m ago"), 22);
    assert.equal(age("Vor 3 Std. aktualisiert"), 180);
    assert.equal(age("Updated 2 hours ago"), 120);
    assert.equal(age("Updated 30 sec ago"), 0);
    assert.equal(age("Updated 2 days ago"), undefined);
    assert.equal(age(""), 0);
  });

  test("trains behind the first three come from the scripts", (t) => {
    const [{ trips }] = read(t, "trains").lists;
    assert.equal(trips.length, 7);
    assert.equal(trips.at(-1).later, "+1");
    assert.equal(
      read(t, "trains", replace('class=\\"qR29te', 'class=\\"changed')).lists[0]
        .trips.length,
      3,
    );
  });

  test("a train or an airline leads to where it is booked", (t) => {
    const { lists, operators } = read(t, "trains-eu");
    for (const { source, trips } of lists) {
      for (const { page } of trips) {
        assert.equal(page.site, source.page.site);
        assert.match(page.result.url, /^https:\/\//u);
      }
    }
    for (const { page } of [...operators.offers, ...read(t, "fares-eu").offers])
      assert.match(page.result.url, /^https?:\/\//u);
  });

  test("a way whose time is still loading is left out", (t) => {
    assert.deepEqual(
      read(t, "route-loading").ways.map(({ means }) => means),
      ["drive"],
    );
  });

  test("a calendar with a gap is left out, the offers are not", (t) => {
    const { calendar, offers } = readKind(
      t,
      "fares",
      "fares",
      replace('data-departure-date="2027-01-15"', 'data-departure-date=""'),
    );
    assert.equal(calendar, undefined);
    assert.equal(offers.length, 4);
  });

  test("the chosen day costs what the best offer costs", (t) => {
    for (const name of ["fares", "fares-de", "flights-of-route"]) {
      const { calendar, offers } = readKind(t, "fares", name);
      assert.ok(
        offers[0].price.endsWith(calendar.days[calendar.selected].label),
      );
    }
  });

  test("an unknown time zone keeps Google's words", (t) => {
    const { lead, quakes, zone } = read(
      t,
      "quakes",
      replace("Eastern Time", "Local Time"),
    );
    assert.equal(lead.time, undefined);
    assert.equal(lead.when, "9:17 PM");
    assert.equal(quakes[0].when, "Dec 30, 3:25 PM");
    assert.match(zone, /Local Time/u);
    assert.equal(read(t, "quakes").zone, undefined);
  });

  test("other alerts are not earthquakes", (t) => {
    assert.deepEqual(readAll(t, "quakes", replace("pa-eq", "pa-storm")), []);
  });

  test("blocks in blocks are not read again and again", () => {
    const nest = (block) =>
      `<html><body>${(block.repeat(180) + "</div>".repeat(180)).repeat(50)}</body></html>`;
    for (const block of [
      '<div data-dates="x" class="dnXCYb rZdoXb" aria-controls="x" id="y">',
      '<div class="mA0j1c IaOnnd" data-departure-date="2027-01-01">',
      '<div class="Ww4FFb qR29te OxsfJf">',
      '<div class="k04jbd dnXCYb JlqpRe">',
      '<div class="EfDVh pa-eq-map-div JpDlAe pa-eq2-map-div" role="group">',
    ]) {
      const html = nest(block);
      const started = performance.now();
      assert.deepEqual(readGoogleCards(parseHtml(html), html, extra), []);
      assert.ok(performance.now() - started < 2_000, block);
    }
  });
});

describe("google: stored travel cards", () => {
  const foreign = "https://example.com/pixel.png";
  const own = "data:image/png;base64,AAAA";

  for (const [name, card] of [
    ["fares", (logo) => ({ kind: "fares", offers: [{ logo }] })],
    [
      "trains",
      (logo) => ({
        kind: "trains",
        notes: [],
        lists: [
          { source: { logo, page: { site: "a" } }, facts: [], trips: [] },
        ],
      }),
    ],
    ["route", (data) => ({ kind: "route", ways: [], map: { data } })],
    ["quakes", (data) => ({ kind: "quakes", quakes: [{ map: { data } }] })],
    [
      "lead of quakes",
      (data) => ({ kind: "quakes", quakes: [], lead: { map: { data } } }),
    ],
  ]) {
    test(`${name}: only pictures from the page itself`, () => {
      assert.ok(isAnswerCard(card(own)));
      assert.ok(isAnswerCard(card(undefined)));
      assert.equal(isAnswerCard(card(foreign)), false);
    });
  }

  test("a card without its list is refused", () => {
    for (const kind of ["fares", "flight", "quakes", "route", "trains"]) {
      assert.equal(isAnswerCard({ kind }), false, kind);
    }
    assert.equal(isAnswerCard({ kind: "fares", offers: "all" }), false);
  });
});

describe("parts of a page that are in its scripts", () => {
  test("a part is found by the id of its element", () => {
    const html = String.raw`[{id:'a_1'},function(){jsl.dh(this.id,"\x3cb class=\"x\">\u00fc\n\x3c/b>");}]`;
    assert.equal(readHiddenPart(html, "a_1"), '<b class="x">ü\n</b>');
    assert.equal(readHiddenPart(html, "a_2"), undefined);
    assert.equal(readHiddenPart(html, "a_1'}"), undefined);
    assert.equal(readHiddenPart(html, undefined), undefined);
  });

  test("a part that is cut off is left out", () => {
    const html = String.raw`{id:'a'},function(){jsl.dh(this.id,"\x3cb>`;
    assert.equal(readHiddenPart(html, "a"), undefined);
  });

  test("strings are read up to a number of them and a length", () => {
    const html = `"${"row 1".padEnd(30_000)}" "row 2" "row 3" "row 4`;
    assert.deepEqual(readStringsFrom(html, "row", 9), ["row 2", "row 3"]);
    assert.deepEqual(readStringsFrom(html, "row", 2), ["row 2"]);
  });

  test("many marks without an end take no time", () => {
    const html = "row ".repeat(500_000);
    const started = performance.now();
    assert.deepEqual(readStringsFrom(html, "row", 60), []);
    assert.ok(performance.now() - started < 200);
  });
});

describe("times that are over", () => {
  const now = new Date(NOW);

  for (const [text, language, zone] of [
    ["All times are in Eastern Time", "en", "America/New_York"],
    ["Alle Zeitangaben: Mitteleuropäische Zeit", "de-CH", "Europe/Berlin"],
    ["All times are in Coordinated Universal Time", "en", "UTC"],
    ["Alle Zeitangaben: Mondzeit", "de"],
    ["All times are in Eastern Time", "not a language"],
  ]) {
    test(`zone: ${text} (${language})`, () => {
      assert.equal(findTimeZone(text, language), zone);
    });
  }

  for (const [text, zone, expected] of [
    // It is 0:30 in New York and 6:30 in Berlin.
    ["12:10 AM", "America/New_York", "2026-12-31T05:10:00.000Z"],
    ["9:17 PM", "America/New_York", "2026-12-31T02:17:00.000Z"],
    ["03:17", "Europe/Berlin", "2026-12-31T02:17:00.000Z"],
    ["Dec 30, 3:25 PM", "America/New_York", "2026-12-30T20:25:00.000Z"],
  ]) {
    test(`moment: ${text} in ${zone}`, () => {
      assert.equal(
        readPastMoment(text, { language: "en", zone }, now),
        expected,
      );
    });
  }
});
