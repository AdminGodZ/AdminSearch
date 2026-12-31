import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";

import { createElement } from "react";
import { renderToString } from "react-dom/server";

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
const { readMoment } = await import("../src/server/engines/google-moment.ts");
const { readPictureTone } = await import(
  "../src/server/engines/picture-tone.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { getBadgeSource, isBadgeAddress, toBadgeAddress } = await import(
  "../src/features/search/lib/badge-address.ts"
);
const { GET } = await import("../src/app/api/badge/route.ts");
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const { describeStart, useStart } = await import(
  "../src/features/search/lib/match-time.ts"
);

// Parts of real pages, captured 2026-12-31 and reduced to the card, without
// anything about the session. The pictures are made up.
const NOW = Date.UTC(2026, 11, 31, 5);
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const { extra } = getBundledEngineSelectors("google");
const load = (name) =>
  readFileSync(new URL(`card-sports-${name}.html`, fixtures), "utf8");

/** The card of a saved page, changed by `edit` before it is read. */
function read(t, name, edit = (html) => html) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const html = edit(load(name));
  const cards = readGoogleCards(parseHtml(html), html, extra);
  assert.equal(cards.length, 1);
  return cards[0];
}

const replace = (from, to) => (html) => {
  assert.ok(html.includes(from), from);
  return html.replaceAll(from, to);
};
const matchesOf = ({ sections }) =>
  sections.find(({ kind }) => kind === "matches");
const tablesOf = ({ sections }) =>
  sections.filter(({ kind }) => kind === "table");

describe("google: sports", () => {
  const names = readdirSync(fixtures).flatMap(
    (name) => /^card-sports-(.+)\.html$/u.exec(name)?.[1] ?? [],
  );

  for (const name of names) {
    test(name, (t) => {
      const card = read(t, name);
      assert.ok(isAnswerCard(card));
      t.assert.snapshot({
        ...card,
        pictures: card.pictures.map(({ address, tone }) =>
          address.startsWith("data:") ? (tone ?? "any") : address,
        ),
      });
    });
  }

  test("there is a page for each kind", () => {
    assert.equal(names.length, 21);
  });

  test("every badge is there once and belongs to someone", (t) => {
    const { pictures, ...card } = read(t, "club");
    const used = [...JSON.stringify(card).matchAll(/"badge":(\d+)/gu)];
    assert.equal(new Set(pictures.map(({ address }) => address)).size, 12);
    assert.deepEqual(
      new Set(used.map(([, badge]) => Number(badge))),
      new Set(pictures.keys()),
    );
  });

  test("only a match that is on says when it was read", (t) => {
    assert.equal(read(t, "live").asOf, new Date(NOW).toISOString());
    assert.equal(read(t, "final").asOf, undefined);
  });

  test("a match is still read when its extras have changed", (t) => {
    const { lead } = matchesOf(
      read(t, "final", replace("imso_gs__", "changed__")),
    );
    assert.equal(lead.events, undefined);
    assert.deepEqual(
      lead.teams.map(({ name, scores }) => [name, ...scores]),
      [
        ["Spain", "1"],
        ["Argentina", "0"],
      ],
    );
  });

  test("a match without two names is left out", (t) => {
    const all = matchesOf(read(t, "rivals")).matches.length;
    const less = matchesOf(
      read(t, "rivals", (html) => html.replace("IeDtIc", "changed")),
    ).matches.length;
    assert.equal(less, all - 1);
  });

  test("without its time zone a page keeps Google's words", (t) => {
    const { sections, zone } = read(t, "fights", replace("hl:en;tz:", ""));
    assert.equal(sections[0].matches[0].start, undefined);
    assert.equal(sections[0].matches[0].when, "Sat, Dec 12, 9:00 PM");
    assert.match(zone, /Eastern Time/u);
  });

  test("blocks in blocks are not read again and again", () => {
    // As much and as deep as a page may be; this once took 9 seconds.
    const nest = (block) =>
      `<html><body>${(block.repeat(180) + "</div>".repeat(180)).repeat(50)}</body></html>`;
    for (const block of [
      '<div class="Jzru1c r3owqb" role="row">',
      '<div data-attrid="TLOsrpMatchHeader" class="imso_mh__tnal-cont">',
      '<div data-df-match-mid="x" data-df-team-mid="y">',
      '<div class="tsp-cd tsp-fnsc tsp-nm tsp-tbl tsp-tln">',
      '<div class="B4CIqb rQejmb">',
    ]) {
      const html = nest(block);
      const started = performance.now();
      assert.deepEqual(readGoogleCards(parseHtml(html), html, extra), []);
      assert.ok(performance.now() - started < 2_000, block);
    }
  });

  test("each row of a table has a value for each column", (t) => {
    for (const name of names) {
      for (const { columns, rows, title } of tablesOf(read(t, name))) {
        for (const { cells } of rows) {
          assert.equal(cells.length, columns.length, `${name}: ${title}`);
        }
      }
    }
  });
});

describe("times in the words of Google", () => {
  const now = new Date(NOW);
  const newYork = { language: "en", zone: "America/New_York" };
  const zurich = { language: "de", zone: "Europe/Zurich" };

  for (const [text, words, expected] of [
    ["Sat, Jan 2, 10:00 AM", newYork, "2027-01-02T15:00:00.000Z"],
    ["Tomorrow, 8:00 PM", newYork, "2027-01-02T01:00:00.000Z"],
    // Without a year it is the closest day with this date.
    ["Mar 14, 11:00 AM", newYork, "2027-03-14T15:00:00.000Z"],
    ["Sat, Dec 12, 9:00 PM", newYork, "2026-12-13T02:00:00.000Z"],
    ["Sa., 9.1. 12:30", zurich, "2027-01-09T11:30:00.000Z"],
    ["Morgen, 20:45", zurich, "2027-01-01T19:45:00.000Z"],
    ["Jul 19, ’26", newYork],
    ["31.02.; 99:00", zurich],
    ["Q4 - 01:27", newYork],
    ["Sat, Jan 2, 10:00 AM", { language: "en", zone: "Nowhere/City" }],
  ]) {
    test(`${text} in ${words.zone}`, () => {
      assert.equal(readMoment(text, words, now), expected);
    });
  }
});

function Start() {
  const { className, day, time } = useStart("2020-01-01T23:30:00Z", "de");
  return createElement("p", { className }, `${day}, ${time}`);
}

describe("the start of a match for the reader", () => {
  test("is hidden and in UTC on the server, which does not know the zone", (t) => {
    const zone = process.env.TZ;
    t.after(() => {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    });
    // The browser begins with the same text, so it must not depend on the zone.
    for (const other of ["Europe/Zurich", "America/Los_Angeles", "UTC"]) {
      process.env.TZ = other;
      assert.equal(
        renderToString(createElement(Start)),
        '<p class="invisible">1. Jan. 2020, 23:30</p>',
      );
    }
  });

  const describeIn = (start, zone, locale = "en") => {
    const { day, time } = describeStart(start, locale, new Date(NOW), zone);
    return [day, time.replaceAll("\u202f", " ")];
  };

  test("is in the time zone of the reader", () => {
    const start = "2027-01-01T01:00:00.000Z";
    assert.deepEqual(describeIn(start, "America/New_York"), [
      "Today",
      "8:00 PM",
    ]);
    assert.deepEqual(describeIn(start, "Europe/Zurich"), [
      "Tomorrow",
      "2:00 AM",
    ]);
    assert.deepEqual(describeIn(start, "Europe/Zurich", "de"), [
      "Morgen",
      "2:00",
    ]);
  });

  test("has a weekday nearby and a year far away", () => {
    assert.equal(
      describeIn("2027-01-09T17:30:00.000Z", "Europe/Zurich")[0],
      "Sat, Jan 9",
    );
    assert.equal(
      describeIn("2026-01-11T19:00:00.000Z", "Europe/Zurich")[0],
      "Jan 11, 2026",
    );
  });
});

describe("badges", () => {
  const id = "Th4fAVAZeCJWRcKoLW7koA";

  test("the reader's browser never asks Google for one", () => {
    const address = `/api/badge?id=${id}`;
    for (const source of [
      `//ssl.gstatic.com/onebox/media/sports/logos/optimized/${id}_48x48.png`,
      `https://ssl.gstatic.com/onebox/media/sports/logos/${id}_72x72.png`,
    ]) {
      assert.equal(toBadgeAddress(source), address);
    }
    assert.ok(isBadgeAddress(address));
    assert.equal(
      getBadgeSource(id).href,
      `https://ssl.gstatic.com/onebox/media/sports/logos/optimized/${id}_96x96.png`,
    );
  });

  test("nothing else can be asked for", () => {
    for (const source of [
      undefined,
      "",
      `https://example.com/onebox/media/sports/logos/${id}_48x48.png`,
      `//ssl.gstatic.com/onebox/media/sports/logos/../../../${id}_48x48.png`,
      `//ssl.gstatic.com/onebox/media/sports/logos/${id}_48x48.svg`,
    ]) {
      assert.equal(toBadgeAddress(source), undefined, source);
    }
    for (const value of [null, "", "../x", `${id}/`, `${id}x`, `${id}\n`]) {
      assert.equal(getBadgeSource(value), undefined, String(value));
    }
  });

  test("a stored card with another address is not used", () => {
    const card = (address) => ({
      kind: "sports",
      sections: [],
      pictures: [{ address }],
    });
    assert.ok(isAnswerCard(card(`/api/badge?id=${id}`)));
    assert.ok(isAnswerCard(card("data:image/png;base64,AAAA")));
    for (const address of [
      "https://example.com/a.png",
      "data:image/svg+xml;base64,AAAA",
      `/api/badge?id=${id}&x`,
      undefined,
    ]) {
      assert.equal(isAnswerCard(card(address)), false, address);
    }
    assert.equal(isAnswerCard({ kind: "sports", pictures: [null] }), false);
    assert.equal(
      isAnswerCard({ kind: "sports", sections: [], pictures: [null] }),
      false,
    );
  });
});

describe("/api/badge", () => {
  const ask = (id) =>
    GET(new Request(`http://localhost/api/badge?id=${encodeURIComponent(id)}`));
  const answer = (t, respond) =>
    t.mock.method(globalThis, "fetch", async () => respond());

  test("gets a badge once and passes it on", async (t) => {
    const { mock } = answer(
      t,
      () => new Response("badge", { headers: { "content-type": "image/png" } }),
    );
    for (let count = 0; count < 2; count += 1) {
      const response = await ask("A".repeat(22));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.match(response.headers.get("cache-control"), /max-age=86400/u);
      assert.equal(await response.text(), "badge");
    }
    assert.equal(mock.callCount(), 1);
    const [url, init] = mock.calls[0].arguments;
    assert.equal(url.hostname, "ssl.gstatic.com");
    assert.equal(init.redirect, "error");
  });

  test("does not ask for anything but a badge", async (t) => {
    const { mock } = answer(t, () => new Response("page"));
    assert.equal((await ask("../../../search?q=x")).status, 400);
    assert.equal(mock.callCount(), 0);
    // A page instead of a picture.
    assert.equal((await ask("B".repeat(22))).status, 404);
  });

  test("a badge that cannot be had is missing", async (t) => {
    answer(t, () => Promise.reject(new Error("no way")));
    const response = await ask("C".repeat(22));
    assert.equal(response.status, 404);
    assert.match(response.headers.get("cache-control"), /max-age=300/u);
  });
});

describe("the tone of a badge", () => {
  const chunk = (name, data) => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length);
    bytes.write(name, 4, "latin1");
    data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), data.length + 8);
    return bytes;
  };
  /** A PNG; each line starts with the number of its filter. */
  const png = (kind, lines, { depth = 8, palette, opacity, width } = {}) => {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(lines.length, 4);
    head[8] = depth;
    head[9] = kind;
    const bytes = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", head),
      ...(palette ? [chunk("PLTE", Buffer.from(palette))] : []),
      ...(opacity ? [chunk("tRNS", Buffer.from(opacity))] : []),
      chunk("IDAT", deflateSync(Buffer.from(lines.flat()))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    return `data:image/png;base64,${bytes.toString("base64")}`;
  };

  test("is that of all that can be seen", () => {
    const white = [255, 255, 255, 255];
    const hidden = [0, 0, 0, 0];
    const navy = [0, 20, 90, 255];
    const line = (...pixels) => [0, ...pixels.flat()];
    const tone = (...pixels) =>
      readPictureTone(png(6, [line(...pixels)], { width: pixels.length }));

    assert.equal(tone(white, white, hidden), "light");
    assert.equal(tone(navy, navy, hidden), "dark");
    assert.equal(tone(white, navy), undefined);
    assert.equal(tone([200, 30, 45, 255], white), undefined);
    assert.equal(tone(hidden, hidden), undefined);
  });

  test("is known for every way to write a line", () => {
    // The same white pixels, as the difference to the left, above and both.
    const rest = [0, 0, 0, 0];
    for (const [filter, ...line] of [
      [1, 255, 255, 255, 255, ...rest],
      [2, ...rest, ...rest],
      [3, 128, 128, 128, 128, ...rest],
      [4, ...rest, ...rest],
    ]) {
      const first = [0, ...Array(8).fill(255)];
      const data = png(6, [first, [filter, ...line]], { width: 2 });
      assert.equal(readPictureTone(data), "light", `filter ${filter}`);
    }
  });

  test("is known for a palette and for gray", () => {
    const palette = [255, 255, 255, 0, 0, 40];
    const read = (index) =>
      readPictureTone(
        png(3, [[0, index]], { depth: 4, palette, opacity: [255], width: 2 }),
      );
    assert.equal(read(0x00), "light");
    assert.equal(read(0x11), "dark");
    assert.equal(read(0x01), undefined);
    assert.equal(
      readPictureTone(png(4, [[0, 250, 255, 0, 0]], { width: 2 })),
      "light",
    );
  });

  test("is left open for anything else", () => {
    const good = png(6, [[0, 255, 255, 255, 255]], { width: 1 });
    for (const data of [
      "",
      "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      good.slice(0, 60),
      good.slice(0, 85),
      png(6, [[0, 255, 255, 255, 255]], { width: 5_000 }),
    ]) {
      assert.equal(readPictureTone(data), undefined, data.slice(0, 40));
    }
  });
});
