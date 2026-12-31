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
const { identifyHiddenResults, knownPages } = await import(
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
const { splitIntoLines } = await import(
  "../src/features/search/lib/image-ratio.ts"
);
const { shareExtras } = await import("../src/features/search/server/extras.ts");

// Parts of real pages, captured 2026-12-31 and reduced to four pictures.
// The pictures and their pages are made up, the sizes are not.
const fixtures = new URL("./fixtures/engines/google/", import.meta.url);
const selectors = getBundledEngineSelectors("google");

function load(name) {
  return readFileSync(new URL(`images-${name}.html`, fixtures), "utf8");
}

function read(name, edit = (html) => html) {
  const html = edit(load(name));
  return readGoogleCards(parseHtml(html), html, selectors.extra);
}

describe("google: images", () => {
  test("every picture comes with its size and the page it is on", () => {
    const [card, ...others] = read("hotel");
    assert.equal(others.length, 0);
    assert.equal(card.kind, "images");
    assert.equal(card.after, 2);
    assert.deepEqual(
      card.images.map(({ height, image, page, title, width }) => [
        title,
        page.site,
        page.result.url,
        image,
        `${width} × ${height}`,
      ]),
      [
        [
          "The Tower, Dubai: photos and rooms",
          "Example Hotels",
          "https://hotels.example.com/dubai/the-tower",
          "https://images.example.com/1.jpg",
          "1500 × 2100",
        ],
        [
          "Tower (hotel) - Example Encyclopedia",
          "Example Encyclopedia",
          "https://www.example.org/wiki/Tower_(hotel)",
          "https://images.example.com/2.jpg",
          "1024 × 768",
        ],
        [
          'One night in "The Tower"',
          // Google does not name every site.
          "example.net",
          "https://example.net/blog/one-night",
          "https://images.example.com/3.jpg",
          "2560 × 1440",
        ],
        [
          "Tower pictures",
          "Example Pictures",
          "https://pictures.example.com/tower",
          "https://images.example.com/4.jpg",
          "1994 × 2991",
        ],
      ],
    );
    // The browser of the reader gets the small version from this app.
    for (const { picture } of card.images) {
      assert.match(picture, /^\/api\/picture\?preview=/u);
    }
  });

  test("they are above the results only if they are what is looked for", () => {
    assert.equal(read("top")[0].after, undefined);
    // Before the first result, but as one block among many.
    const first = read("hotel", (html) =>
      html.replaceAll(/<h3[^>]*>Result [12]<\/h3>/gu, ""),
    );
    assert.equal(first[0].after, 2);

    const late = placeLateCards([...read("hotel"), ...read("top")]);
    assert.deepEqual(
      late.map(({ after }) => after),
      [5, 7],
    );
  });

  test("a page without the data has no card, and broken data does no harm", () => {
    assert.deepEqual(
      read("hotel", (html) => html.replace(/<script>.*<\/script>/su, "")),
      [],
    );
    const cut = read("hotel", (html) =>
      html.slice(0, html.indexOf('"One night in')),
    );
    assert.equal(cut[0].images.length, 2);
    const odd = read("hotel", (html) =>
      html.replace("https://hotels.example.com", "javascript:alert"),
    );
    assert.equal(odd[0].images.length, 3);
  });

  test("a picture that Google blurs is left out", () => {
    const add = (flags) => (html) =>
      html.replace(
        "</body>",
        `<script>var m=[["IMAGE_RESULT",null,"BLUR",${flags},null,"https://images.example.com/2.jpg"]];</script></body>`,
      );
    assert.equal(read("hotel", add("0,0,0"))[0].images.length, 4);
    assert.deepEqual(
      read("hotel", add("0,1,0"))[0].images.map(({ image }) => image.at(-5)),
      ["1", "3", "4"],
    );
  });

  test("the page is read to its end, where the data is", () => {
    const { browser } = googleEngine.buildRequest(
      { query: "tower", page: 1 },
      { selectors },
    );
    const html = load("hotel");
    const { until } = browser.further.find(({ marker }) =>
      html.includes(marker),
    );
    assert.equal(until, "</html>");
  });

  test("the pages of pictures tell the address of hidden results", () => {
    const known = knownPages({ cards: read("hotel") });
    const url = "https://www.example.org/wiki/Tower_(hotel)";
    assert.equal(known.length, 4);
    const [found, other] = identifyHiddenResults(
      [
        {
          title: "Tower (hotel)",
          url: "https://www.example.org/wiki",
          hidden: { link: "a", length: url.length },
        },
        {
          title: "Tower (bridge)",
          url: "https://www.example.org/wiki",
          hidden: { link: "b", length: url.length + 9 },
        },
      ],
      known,
    );
    assert.equal(found.url, url);
    assert.equal(found.hidden, undefined);
    assert.ok(other.hidden);
    assert.deepEqual(knownPages(undefined), []);
  });

  test("only cards with our pictures and web links come from a store", () => {
    const {
      cards: [card],
    } = shareExtras({ cards: read("hotel") }, true);
    assert.ok(isAnswerCard(structuredClone(card)));
    assert.equal(
      card.images[0].page.url,
      "https://hotels.example.com/dubai/the-tower",
    );

    const change = (part) => ({
      ...card,
      images: [{ ...card.images[0], ...part }],
    });
    assert.ok(isAnswerCard(change({ image: undefined })));
    for (const part of [
      { picture: "https://example.com/tracker.png" },
      { picture: undefined },
      { image: "javascript:alert(1)" },
      { page: { site: "x", url: "javascript:alert(1)" } },
      { width: 0 },
      { title: 1 },
    ]) {
      assert.ok(!isAnswerCard(change(part)), JSON.stringify(part));
    }
    assert.ok(!isAnswerCard({ kind: "images" }));
  });
});

describe("lines of images", () => {
  const images = (...sizes) => sizes.map((resolution) => ({ resolution }));
  const count = (lines) => lines.map((line) => line.length);

  test("a line has as many as fit next to each other", () => {
    const wide = Array(9).fill("1600 × 900");
    const tall = Array(9).fill("600 × 1000");
    assert.deepEqual(count(splitIntoLines(images(...wide), 1)), [3]);
    assert.deepEqual(count(splitIntoLines(images(...tall), 1)), [9]);
    assert.deepEqual(count(splitIntoLines(images(...wide), 2)), [3, 3]);
    assert.deepEqual(
      splitIntoLines(images(...wide, "1 × 1"), 2).flat(),
      images(...wide.slice(0, 6)),
    );
  });

  test("a few that are left do not get a line of their own", () => {
    const wide = Array(5).fill("1600 × 900");
    assert.deepEqual(count(splitIntoLines(images(...wide), 2)), [3]);
    assert.deepEqual(count(splitIntoLines(images("1 × 1"), 2)), [1]);
  });
});
