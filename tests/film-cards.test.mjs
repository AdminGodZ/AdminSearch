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
const { readGoogleInfoBox } = await import(
  "../src/server/engines/google-info-box.ts"
);
const { readGoogleQuery } = await import(
  "../src/server/engines/google-links.ts"
);
const { identifyExtras } = await import(
  "../src/server/engines/hidden-links.ts"
);
const { parseHtml } = await import("../src/server/engines/html.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { findSiteName, readSiteName } = await import(
  "../src/server/engines/site-names.ts"
);
const { cardsAfter, isBetweenResults } = await import(
  "../src/features/search/lib/card-place.ts"
);
const { shareExtras } = await import("../src/features/search/server/extras.ts");
const { isAnswerCard, isInfoBox } = await import(
  "../src/features/search/lib/extras.ts"
);

// Parts of real pages, captured 2026-12-31 and reduced to a few entries of
// each list, without anything about the session. The pictures, the hidden
// links and the names of the previews are made up.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const { extra } = getBundledEngineSelectors("google");

function read(name, edit = (html) => html) {
  const html = edit(
    readFileSync(new URL(`card-film-${name}.html`, fixtures), "utf8"),
  );
  const document = parseHtml(html);
  return {
    cards: readGoogleCards(document, html, extra),
    infoBox: readGoogleInfoBox(document, html, extra),
  };
}

const readCard = (name, edit) => read(name, edit).cards[0];

const replace = (from, to) => (html) => {
  assert.ok(html.includes(from), from);
  return html.replaceAll(from, to);
};

/** The same without what makes a snapshot too long to read. */
function shortened(value) {
  return JSON.parse(JSON.stringify(value), (key, item) => {
    if (key === "page") {
      const { hidden, url } = item.result ?? {};
      const length = hidden ? ` (${hidden.length} characters)` : "";
      return `${item.site}: ${url || "unknown"}${length}`;
    }
    if (key === "logo" || key === "picture") {
      return typeof item === "string"
        ? item.replace(/^data:.*/u, "data").replace(/=ANd9.*/u, "=ANd9…")
        : "data";
    }
    return item;
  });
}

describe("google: films, series and events", () => {
  const names = readdirSync(fixtures).flatMap(
    (name) => /^card-film-(.+)\.html$/u.exec(name)?.[1] ?? [],
  );

  for (const name of names) {
    test(name, (t) => {
      const { cards, infoBox } = read(name);
      const shared = shareExtras({ cards, infoBox }, true);
      const scores = infoBox?.scores ?? [];
      const offers = infoBox?.offers ?? [];
      assert.ok(cards.length || offers.length);
      assert.ok(shared.cards.every(isAnswerCard));
      assert.ok(shared.infoboxes.every(isInfoBox));
      // The browser of the reader never gets a link to Google.
      assert.doesNotMatch(JSON.stringify(shared), /google\.com\/(?!store)/u);
      t.assert.snapshot(shortened({ cards, scores, offers }));
    });
  }

  test("what opens on a click comes from the scripts", () => {
    const closed = replace("jsl.dh(", "changed(");
    const count = (name, list, edit) => readCard(name, edit)[list].length;
    assert.ok(count("tour", "events") > count("tour", "events", closed));
    assert.ok(count("cast", "items") > count("cast", "items", closed));
    assert.ok(
      count("episodes-de", "episodes") >
        count("episodes-de", "episodes", closed),
    );
    assert.ok(
      readCard("episodes").episodes.every(({ services }) => services.length),
    );
    assert.ok(
      readCard("episodes", closed).episodes.every(
        ({ services }) => !services.length,
      ),
    );
    assert.equal(readCard("tour-between", closed).tickets, undefined);
  });

  test("a card stands where Google has it between the results", () => {
    assert.equal(readCard("tour-between").after, 1);
    assert.equal(readCard("episodes-de").after, 1);
    assert.equal("after" in readCard("tour"), false);
    assert.equal(
      "after" in readCard("tour-between", replace("<h3", "<h4")),
      false,
    );
  });

  test("the year of a concert is told apart from its time", () => {
    const [first] = readCard("tour").events;
    assert.deepEqual(
      [first.month, first.day, first.year, first.notes[0]],
      ["Jan", "4", "2027", "Mon 7:00 PM"],
    );
    const [other] = readCard("tour", replace("PM 2027", "PM")).events;
    assert.equal(other.year, undefined);
    assert.equal(other.notes[0], "Mon 7:00 PM");
  });

  test("the date of an event goes to the calendar, if it is all there is", () => {
    const first = (date) => {
      const { day, month, notes } = readCard(
        "events",
        replace("Jan 2, 8:00&#8239;PM", date),
      ).events[0];
      return [month, day, notes[0]];
    };
    assert.deepEqual(first("2. Jan., 20:00"), ["Jan", "2", "20:00"]);
    assert.deepEqual(first("Jan 2, 8:00 PM – Jan 4, 9:00 PM"), [
      "Jan",
      "2",
      "Jan 2, 8:00 PM – Jan 4, 9:00 PM",
    ]);
    assert.deepEqual(first("Jan 2 – 4"), ["Jan", "2", "Jan 2 – 4"]);
    assert.deepEqual(first("Tomorrow"), [undefined, undefined, "Tomorrow"]);
  });

  test("a service that is named twice is shown once", () => {
    const { services } = readCard("watch");
    const [first, second] = services.map(({ page }) => page.site);
    const renamed = readCard("watch", replace(`>${second}<`, `>${first}<`));
    assert.equal(renamed.services.length, services.length - 1);
    assert.equal(renamed.services[0].page.site, first);
  });

  test("the button behind a description is not part of it", () => {
    const { infoBox } = read("episodes");
    assert.match(infoBox.description, /Croatia and Spain\.$/u);
    // Google cuts it in the middle of a word.
    assert.match(infoBox.description, /playing a deadly game/u);
  });

  test("blocks in blocks are not read again and again", () => {
    const nest = (block) =>
      `<html><body><div data-attrid="title">Rex</div><div id="rso">${(block.repeat(180) + "</div>".repeat(180)).repeat(50)}</div></body></html>`;
    for (const block of [
      '<div data-rpos="1" class="yHqfHc p1XRpd LE0iUb">',
      '<div data-rpos="1" data-md="222" class="yHqfHc" id="x">',
      '<div data-rpos="1" role="listitem" class="BC12y nfFjLb NCvvle">',
      '<div data-attrid="x:showtimes" data-date="1" class="lr-s-stor lr-s-din hbmwIe">',
      '<div data-md="214" data-attrid="action:watch" class="bclEt">',
    ]) {
      const html = nest(block);
      const started = performance.now();
      readGoogleCards(parseHtml(html), html, extra);
      assert.ok(performance.now() - started < 2_000, block);
    }
  });
});

describe("links of a card", () => {
  const { cards } = read("watch");
  const [{ page }] = cards[0].services;

  test("lead to pages that other engines know the address of", () => {
    const { hidden, title } = page.result;
    const known = {
      title,
      url: page.result.url.padEnd(hidden.length, "x"),
    };
    const [card] = identifyExtras({ cards }, [known]).cards;
    const [service] = shareExtras({ cards: [card] }, true).cards[0].services;
    assert.equal(service.page.url, known.url);
    assert.equal(service.page.openUrl, undefined);
    assert.equal(service.terms, cards[0].services[0].terms);
  });

  test("open through this app until then", () => {
    const share = (page) =>
      shareExtras(
        { cards: [{ kind: "watch", title: "Rex", services: [{ page }] }] },
        true,
      ).cards[0].services[0].page;
    const shared = share(page);
    assert.match(shared.openUrl, /^\/api\/open\?r=/u);
    assert.equal(shared.url, page.result.url);

    // Only the name of the site is known, so there is no address to show.
    const { openUrl, ...rest } = share({
      site: "TBS",
      result: { ...page.result, url: "" },
    });
    assert.deepEqual(rest, { site: "TBS" });
    assert.match(openUrl, /^\/api\/open\?r=/u);
    assert.deepEqual(share({ site: "TBS" }), { site: "TBS" });
  });

  test("another search is read from a link, another page is not", () => {
    assert.equal(readGoogleQuery("/search?q=the+office&hl=en"), "the office");
    assert.equal(readGoogleQuery("/maps?q=bern"), undefined);
    assert.equal(readGoogleQuery("https://a.org/search?q=x"), undefined);
    assert.equal(readGoogleQuery(undefined), undefined);
  });
});

describe("google: stored film cards", () => {
  const services = (page, logo) => [{ page: { site: "a", ...page }, logo }];

  for (const [name, card] of [
    ["watch", (offers) => ({ kind: "watch", services: offers })],
    [
      "episodes",
      (offers) => ({
        kind: "episodes",
        seasons: [],
        episodes: [{ services: offers }],
      }),
    ],
    ["events", (offers) => ({ kind: "events", events: [{ tickets: offers }] })],
  ]) {
    test(`${name}: only links and logos from this app`, () => {
      assert.ok(isAnswerCard(card(services({ openUrl: "/api/open?r=x" }))));
      assert.ok(
        isAnswerCard(
          card(
            services(
              { url: "https://a.org/" },
              "/api/picture?service=watch%2Fa",
            ),
          ),
        ),
      );
      for (const offers of [
        services({ openUrl: "https://a.org/" }),
        services({ url: "javascript:alert(1)" }),
        services({}, "https://a.org/a.png"),
        [null],
        undefined,
      ]) {
        assert.equal(isAnswerCard(card(offers)), false);
      }
    });
  }

  test("only pictures from the page or this app", () => {
    for (const [picture, isFine] of [
      ["data:image/png;base64,AAAA", true],
      [`/api/picture?preview=${"a".repeat(30)}`, true],
      [undefined, true],
      ["https://a.org/a.png", false],
      ["/api/open?r=x", false],
    ]) {
      const item = { picture, tickets: [], services: [] };
      for (const card of [
        { kind: "gallery", items: [item] },
        { kind: "events", events: [item] },
        { kind: "episodes", seasons: [], episodes: [item] },
      ]) {
        assert.equal(isAnswerCard(card), isFine, `${card.kind} ${picture}`);
      }
    }
  });

  test("a card without its list is refused", () => {
    for (const kind of ["watch", "episodes", "showtimes", "events", "gallery"])
      assert.equal(isAnswerCard({ kind }), false, kind);
    assert.equal(isAnswerCard({ kind: "showtimes", days: [{}] }), false);
    assert.ok(isAnswerCard({ kind: "showtimes", days: [{ cinemas: [] }] }));
  });
});

describe("cards between the results", () => {
  const cards = [undefined, 2, 5].map((after) => ({ kind: "events", after }));
  const placed = (total) =>
    Array.from({ length: total }, (_, index) =>
      cardsAfter(cards, index + 1, total).map(({ after }) => after),
    );

  test("each stands at its place, or at the end of a short list", () => {
    assert.deepEqual(placed(6), [[], [2], [], [], [5], []]);
    assert.deepEqual(placed(3), [[], [2], [5]]);
    assert.deepEqual(placed(1), [[2, 5]]);
    assert.deepEqual(cards.map(isBetweenResults), [false, true, true]);
  });
});

describe("sites that are only named", () => {
  test("are known in several spellings", () => {
    assert.equal(readSiteName("HBO MAX").host, "www.hbomax.com");
    assert.equal(readSiteName("Reddit · r/rust").host, "www.reddit.com");
    assert.equal(readSiteName("Expert Advice"), undefined);
    assert.equal(readSiteName("constructor"), undefined);
  });

  test("are found in a sentence, by the longest name", () => {
    for (const [sentence, name] of [
      ["Watch now on HBO MAX", "HBO MAX"],
      ["Jetzt auf Netflix ansehen", "Netflix"],
      ["Watch on YouTube TV, with a trial", "YouTube TV"],
      ["Go to the maximum", undefined],
      ["", undefined],
    ]) {
      assert.equal(findSiteName(sentence), name, sentence);
    }
  });
});
