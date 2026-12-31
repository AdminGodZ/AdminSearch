import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { placeLateCards } = await import(
  "../src/features/search/lib/card-place.ts"
);
const { isAnswerCard } = await import("../src/features/search/lib/extras.ts");
const { shareExtras } = await import("../src/features/search/server/extras.ts");

// Built like real pages of 2026-12-31, but everything in them is made up.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");

function load(name) {
  return readFileSync(new URL(`${name}.html`, fixtures), "utf8");
}

function read(name, edit = (html) => html) {
  const html = edit(load(name));
  return readGoogleCards(parseHtml(html), html, selectors.extra);
}

/** What the browser gets, as it is stored there. */
function share(name) {
  const [card] = shareExtras({ cards: read(name) }, true).cards;
  return JSON.parse(JSON.stringify(card));
}

const sitesOf = (offers) =>
  offers.map(({ page }) => [page.site, page.result?.url]);

describe("google: job offers", () => {
  test("have what is seen at once and what a click opens", () => {
    const [card, ...others] = read("listing-jobs");
    assert.equal(others.length, 0);
    assert.deepEqual(
      [card.kind, card.title, card.after],
      ["jobs", "Jobs", undefined],
    );
    const { logo, offers, ...job } = card.jobs[0];
    assert.match(logo, /^data:image\/png/u);
    assert.deepEqual(job, {
      title: "Baker / Early Shift",
      company: "Example Bakery",
      notes: ["Boston, MA", "via Indeed"],
      // The page has the currency only in a label.
      facts: ["3 days ago", "$18–$20 an hour", "Part-time"],
      text: [
        "Bake bread for a small shop.",
        "",
        "Your tasks",
        "• Mix the dough (flour, water and salt)",
        "• Clean the oven",
        "",
        "We look forward to hearing from you.",
      ].join("\n"),
    });
    assert.deepEqual(sitesOf(offers), [
      ["Indeed", "https://www.indeed.com/"],
      ["LinkedIn", "https://www.linkedin.com/"],
      ["Trabajo.org", "https://trabajo.org/"],
    ]);
  });

  test("may have no logo and no text, but always a link", () => {
    const [{ jobs }] = read("listing-jobs");
    assert.deepEqual(
      jobs.map(({ title }) => title),
      ["Baker / Early Shift", "Night Baker"],
    );
    assert.deepEqual(
      [jobs[1].logo, jobs[1].text, jobs[1].facts],
      [undefined, undefined, ["21 days ago"]],
    );
    assert.deepEqual(sitesOf(jobs[1].offers), [["Example Careers", ""]]);
  });

  test("are read in German, and stay where Google has them", () => {
    const [card] = read("listing-jobs-de");
    assert.deepEqual([card.title, card.after], ["Stellenangebote", 2]);
    const [{ facts, notes, offers }] = card.jobs;
    assert.deepEqual(notes, ["Bern", "über Bundesagentur Für Arbeit"]);
    assert.deepEqual(facts, [
      "vor 8 Tagen",
      "CHF 70’000–80’000 pro Jahr",
      "Vollzeit und Teilzeit",
    ]);
    assert.deepEqual(sitesOf(offers), [
      ["Bundesagentur Für Arbeit", "https://www.arbeitsagentur.de/"],
      ["Jooble", "https://jooble.org/"],
      // A language whose words for it are not known.
      ["Postuler sur Exemple", ""],
    ]);
    assert.equal(placeLateCards([card])[0].after, 2);
  });
});

describe("google: short lists of links", () => {
  test("a paper links to where it is, not to Google", () => {
    const [card] = read("listing-papers");
    assert.deepEqual(card, {
      kind: "links",
      title: "Scholarly articles for bread",
      items: [
        {
          title: "The chemistry of bread …",
          page: {
            site: "example.org",
            result: {
              title: "The chemistry of bread …",
              url: "https://www.example.org/papers/bread(24)1",
            },
          },
          facts: ["Baker", "Cited by 850"],
        },
        {
          title: "Flour and water",
          page: {
            site: "journals.example.com",
            result: {
              title: "Flour and water",
              url: "https://journals.example.com/pdf/12/flour.pdf",
            },
          },
          facts: ["Miller", "Cited by 1136"],
        },
      ],
      after: 2,
    });
  });

  test("other sites come after the first results", () => {
    const [card] = read("listing-sites");
    assert.deepEqual([card.title, card.after], ["Find results on", 2]);
    assert.deepEqual(
      card.items.map(({ logo, page, title }) => [
        title,
        page.site,
        page.result.url,
        Boolean(logo),
      ]),
      [
        ["Bakers Near Me in London", "Yell", "https://www.yell.com/", true],
        ["The best 10 bakers in London", "Example Bakers", "", false],
      ],
    );
    assert.equal(placeLateCards([card])[0].after, 5);
  });

  test("sites with jobs have a list of their own in the EU", () => {
    const [card] = read("listing-job-sites");
    assert.deepEqual([card.kind, card.title], ["links", "Jobwebsites"]);
    assert.deepEqual(
      card.items.map(({ logo, page }) => [
        page.site,
        page.result.url,
        Boolean(logo),
      ]),
      [
        ["Indeed", "https://www.indeed.com/", true],
        ["stepstone.de", "https://www.stepstone.de/", true],
        ["LinkedIn", "https://www.linkedin.com/", true],
      ],
    );
  });
});

describe("google: more of the like", () => {
  test("other holidays are an extra below the first results", () => {
    const [card] = read("card-similar-days");
    assert.deepEqual(
      [card.kind, card.title, card.after],
      ["gallery", "People also search for", 3],
    );
    assert.deepEqual(
      card.items.map(({ name, picture, query }) => [
        name,
        query,
        Boolean(picture),
      ]),
      [
        ["Christmas", "Christmas", true],
        ["Black Friday", "Black Friday", false],
        ["Halloween", "Halloween", false],
        ["New Year's Day", "New Year's Day", false],
        ["Labor Day", "Labor Day", false],
        ["Easter", "Easter", false],
      ],
    );
    assert.equal(placeLateCards([card])[0].after, 5);
    // A cast is what was searched for and stands above the results.
    const { after: _after, ...cast } = card;
    assert.equal(placeLateCards([cast])[0].after, undefined);
  });

  test("a share has the prices of others", () => {
    const market = (name, value, change) =>
      `<g-link><a href="/search?hl=en&amp;q=${name.replaceAll(" ", "+").replace("&", "%26")}"><div class="maIvLb"><div class="qZewN">${name}</div><span class="IsqQVc">${value}</span></div>${change}</a></g-link>`;
    const percent = (trend, value) =>
      `<span class="hO8Bcf IsqQVc fw-price-${trend}">${value}</span>`;
    const [card] = read("card-share", (html) =>
      html.replace(
        "</body>",
        `${market("S&P 500", "7,331.44", percent("dn", "0.84%"))}${market("Example Corp", "12.30", percent("up", "1.2%"))}${market("Flat Inc", "5.00", percent("nc", "0.00%"))}${market("New Inc", "1.00", "")}${market("Nothing", "", "")}</body>`,
      ),
    );
    assert.deepEqual(card.related, [
      {
        name: "S&P 500",
        value: "7,331.44",
        change: { percent: "0.84%", trend: "down" },
        query: "S&P 500",
      },
      {
        name: "Example Corp",
        value: "12.30",
        change: { percent: "1.2%", trend: "up" },
        query: "Example Corp",
      },
      {
        name: "Flat Inc",
        value: "5.00",
        change: { percent: "0.00%", trend: "flat" },
        query: "Flat Inc",
      },
      { name: "New Inc", value: "1.00", change: undefined, query: "New Inc" },
    ]);
  });

  test("more hotels join the list, each only once", () => {
    const names = (edit) =>
      read("places-hotels", edit)
        .find(({ kind }) => kind === "places")
        .lists[0].places.map(({ name }) => name);
    const first = names();
    const hotel = (name) => `<a href="#"><div class="BTPx6e">${name}</div></a>`;
    assert.deepEqual(
      names((html) =>
        html.replace(
          "</body>",
          `<div class="znAFmb">${hotel("Hotel Example")}${hotel(first[0])}</div></body>`,
        ),
      ),
      [...first, "Hotel Example"],
    );
  });
});

describe("cards with jobs and links", () => {
  const names = [
    "listing-jobs",
    "listing-jobs-de",
    "listing-papers",
    "listing-sites",
    "listing-job-sites",
    "card-similar-days",
  ];

  test("a stored card with anything odd is not used", () => {
    for (const name of names) assert.ok(isAnswerCard(share(name)), name);

    const card = share("listing-jobs");
    const [job] = card.jobs;
    for (const odd of [
      { ...job, facts: undefined },
      { ...job, notes: "Boston" },
      { ...job, offers: undefined },
      { ...job, offers: [{ page: { site: "x", url: "javascript:alert(1)" } }] },
      { ...job, logo: "https://elsewhere.test/a.png" },
      null,
    ]) {
      assert.equal(isAnswerCard({ ...card, jobs: [odd] }), false);
    }
    const links = share("listing-papers");
    for (const odd of [
      { ...links.items[0], facts: undefined },
      { ...links.items[0], page: { site: 1 } },
      { ...links.items[0], logo: "https://elsewhere.test/a.png" },
    ]) {
      assert.equal(isAnswerCard({ ...links, items: [odd] }), false);
    }
    const price = { kind: "price", facts: [], related: [] };
    assert.equal(isAnswerCard(price), true);
    assert.equal(isAnswerCard({ ...price, related: undefined }), false);
  });

  test("the page is read on until the pictures are there", () => {
    const { further } = googleEngine.buildRequest(
      { query: "x", page: 1 },
      { selectors },
    ).browser;
    for (const [name, marker] of [
      ["listing-jobs", 'PUpOsf"'],
      ["listing-sites", 'class="U7nKFf"'],
      ["card-similar-days", "kc:/common:sideways"],
    ]) {
      assert.ok(load(name).includes(marker));
      assert.ok(further.some((part) => part.marker === marker));
    }
  });
});
