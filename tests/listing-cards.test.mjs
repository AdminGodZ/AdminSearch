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
const { identifyExtras } = await import(
  "../src/server/engines/hidden-links.ts"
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

// Parts of real pages, captured 2026-12-31 and reduced to three things in a
// block. What they are called, who has them and their pictures are made up.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");

function load(name) {
  return readFileSync(new URL(`listing-${name}.html`, fixtures), "utf8");
}

function read(name, edit = (html) => html) {
  const html = edit(load(name));
  return readGoogleCards(parseHtml(html), html, selectors.extra);
}

/** Without what is undefined, and with less of the pictures and links. */
function tidy({ page, picture, ...item }) {
  return JSON.parse(
    JSON.stringify({
      ...item,
      site: page.site,
      isLinked: Boolean(page.result),
      picture: /^(?:data:image\/png|\/api\/picture\?\w+)/u.exec(picture)?.[0],
    }),
  );
}

describe("google: things to buy, to cook and to do", () => {
  test("a product has a price, a shop and maybe a discount", () => {
    const [card, ...others] = read("products");
    assert.equal(others.length, 0);
    assert.equal(card.kind, "products");
    assert.equal(card.after, 2);
    assert.deepEqual(tidy(card.items[0]), {
      title: "Quiet On-Ear Headphones",
      site: "Example Shop",
      isLinked: false,
      picture: "data:image/png",
      price: "$99.99",
      oldPrice: "$200",
      badge: "50% off",
      rating: { value: "4.4", count: "15K" },
      facts: ["Free delivery by Sat"],
    });
  });

  test("all blocks with products are one card, and each is in it once", () => {
    const [{ items }] = read("products");
    assert.deepEqual(
      items.map(({ page, price, title }) => [title, page.site, price]),
      [
        ["Quiet On-Ear Headphones", "Example Shop", "$99.99"],
        ["Loud Over-Ear Headphones", "Another Shop - Seller", "$169.00"],
        ["Small Earbuds", "Example Shop", "$49.99"],
        ["Used Headphones", "Third Shop", "$44.99"],
      ],
    );
    // An advertisement is not in one of the blocks between the results.
    const [ads] = read("products", (html) =>
      html.replace(/ data-rpos="4"/u, ""),
    );
    assert.deepEqual(
      ads.items.map(({ price, title }) => [title, price]),
      [
        ["Quiet On-Ear Headphones", "$14.88"],
        ["Used Headphones", "$44.99"],
      ],
    );
    assert.deepEqual(
      read("products", (html) => html.replaceAll(/ data-rpos="\d+"/gu, "")),
      [],
    );
  });

  test("the usual price and the condition are facts, not an old price", () => {
    const [{ items }] = read("products", (html) =>
      html
        .replace(
          /<span class="DoCHT [^"]*"([^>]*)>\$200/u,
          '<span class="DoCHT w4orcb"$1>Usually $200',
        )
        .replace(
          /(<span class="DoCHT [^"]*"[^>]*>)\$359/u,
          '<span class="W0uRhb">Pre-owned',
        ),
    );
    assert.deepEqual(
      items.slice(0, 2).map(({ facts, oldPrice }) => [oldPrice, facts]),
      [
        [undefined, ["Usually $200", "Free delivery by Sat"]],
        [undefined, ["Pre-owned", "Free delivery by Wed"]],
      ],
    );
  });

  test("pictures that are not in the page come from this app", () => {
    const [{ items }] = read("products-de");
    assert.deepEqual(items.map(tidy)[2], {
      title: "Kopfhörer für Kinder",
      site: "Anderer Laden",
      isLinked: false,
      picture: "/api/picture?product",
      price: "CHF 15.95",
      facts: [],
    });
  });

  test("a recipe has its time and what it takes", () => {
    const [card] = read("recipes");
    // They are what somebody looks for, so they stay where Google has them.
    assert.deepEqual([card.kind, card.after], ["recipes", 1]);
    assert.deepEqual(tidy(card.items[1]), {
      title: "Curry for Ten",
      site: "Example Bakery",
      isLinked: true,
      picture: "data:image/png",
      rating: { value: "4.9", count: "172" },
      facts: ["40 min"],
      ingredients:
        "Skinless chicken breasts, fresh tomatoes, chicken broth, heavy cream, cinnamon",
    });
  });

  test("the same tour can be on more than one site", () => {
    const [card] = read("tours");
    assert.deepEqual([card.kind, card.after], ["tours", 2]);
    assert.deepEqual(
      card.items.map(tidy),
      [
        ["A Walk Through the Museum", "Example Tours", "$274", "611", "5h 30m"],
        ["A Walk Through the Museum", "Other Tours", "$253", "611", "5h 30m"],
        ["The Museum at Night", "Example Tours", "$159", "377", "2h 30m"],
      ].map(([title, site, price, count, duration]) => ({
        title,
        site,
        isLinked: true,
        picture: "/api/picture?preview",
        price,
        rating: { value: "5.0", count },
        facts: [duration],
      })),
    );
  });

  test("the page is read on until the pictures are there", () => {
    const { further } = googleEngine.buildRequest(
      { query: "x", page: 1 },
      { selectors },
    ).browser;
    for (const [name, marker] of [
      ["products", 'class="MtXiu'],
      ["tours", 'class="e8hkHf'],
    ]) {
      assert.ok(load(name).includes(marker));
      assert.ok(further.some((part) => part.marker === marker));
    }
  });
});

describe("cards with things to buy, to cook and to do", () => {
  test("their pages are found like those of results", () => {
    const [card] = read("recipes");
    const { length } = card.items[0].page.result.hidden;
    const home = "https://www.examplekitchen.com/";
    const url = `${home}${"curry-for-two".padEnd(length - home.length, "-")}`;
    // Google names the site here, but does not tell its address.
    assert.equal(card.items[0].page.result.url, "");
    const share = (...known) =>
      shareExtras(identifyExtras({ cards: [card] }, known), true).cards[0];
    const pages = ({ items }) =>
      items.map(({ page }) => [page.site, page.url, Boolean(page.openUrl)]);

    assert.deepEqual(
      pages(
        share(
          { title: "Curry for Two - Example Kitchen", url },
          { title: "Bread", url: "https://cooking-example.org/bread" },
        ),
      ),
      [
        ["Example Kitchen", url, false],
        ["Example Bakery", undefined, true],
        ["Cooking Example", "https://cooking-example.org/", true],
      ],
    );
    // The same site is enough to know where it is, but not for the page.
    assert.deepEqual(
      pages(
        share({
          title: "Something else",
          url: "https://www.examplekitchen.com/curry",
          hidden: { link: "x", length },
        }),
      )[0],
      ["Example Kitchen", home, true],
    );
  });

  test("late ones do not push the results away", () => {
    assert.deepEqual(
      placeLateCards([...read("recipes"), ...read("products")]).map(
        ({ after, kind }) => [kind, after],
      ),
      [
        ["recipes", 5],
        ["products", 7],
      ],
    );
  });

  test("a stored card with anything odd is not used", () => {
    const shared = (name) => shareExtras({ cards: read(name) }, true).cards[0];
    for (const name of ["products", "products-de", "recipes", "tours"]) {
      assert.ok(isAnswerCard(JSON.parse(JSON.stringify(shared(name)))), name);
    }
    const [item] = shared("products").items;
    for (const odd of [
      { ...item, facts: undefined },
      { ...item, page: undefined },
      { ...item, page: { site: "x", url: "javascript:alert(1)" } },
      { ...item, picture: "https://elsewhere.test/a.png" },
      null,
    ])
      assert.equal(isAnswerCard({ kind: "products", items: [odd] }), false);
    assert.equal(isAnswerCard({ kind: "tours" }), false);
  });
});
