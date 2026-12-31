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
const { identifyHiddenResults } = await import(
  "../src/server/engines/hidden-links.ts"
);
const { mergeRankedLists } = await import("../src/server/engines/merge.ts");
const { getBundledEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);
const { createSearchResultCache } = await import(
  "../src/features/search/lib/search-result-cache.ts"
);
const { transformResults } = await import(
  "../src/features/search/server/transform.ts"
);

// One result of each sort from real pages, captured 2026-12-30 and 31. Sites,
// links, pictures and texts are made up, the markup around them is not.
const html = readFileSync(
  new URL("./fixtures/engines/google/details.html", import.meta.url),
  "utf8",
);
const selectors = getBundledEngineSelectors("google");

function parse(edit = (page) => page) {
  return googleEngine.parse(edit(html), { query: "", page: 1 }, { selectors })
    .results;
}

const [recipe, shop, home, forum, video, question, article, file] = parse();

function detailsOf({ duration, facts, links, picture, quote, rating }) {
  return { duration, facts, links, picture, quote, rating };
}
const nothing = detailsOf({});
const PICTURE = /^data:image\/png;base64,[\w+/]+=*$/u;

describe("google: what else a result shows", () => {
  test("a recipe has a rating, its time and a picture", () => {
    const { picture, ...details } = detailsOf(recipe);
    assert.match(picture, PICTURE);
    assert.deepEqual(details, {
      duration: undefined,
      facts: ["2 hr 45 min"],
      links: undefined,
      quote: undefined,
      rating: { value: "4.7", count: "2,193", about: undefined },
    });
  });

  test("the rating of a shop is not one of the page", () => {
    assert.deepEqual(detailsOf(shop), {
      ...nothing,
      facts: ["Free delivery", "30-day returns"],
      rating: { value: "4.5", count: "8K", about: "store rating" },
    });
  });

  test("a home page comes with other pages of the site", () => {
    assert.deepEqual(
      home.links.map(({ hidden, snippet, title, url }) => [
        title,
        snippet,
        url,
        hidden.length,
      ]),
      [
        // The site describes these three in the same words.
        ["Login", undefined],
        ["Sign up", undefined],
        ["Desktop", "Write code without a browser, also on a train ..."],
        ["Explore", "Find your next project, and what others like ..."],
        ["About", undefined],
      ].map(([title, snippet], index) => [
        title,
        snippet,
        "https://code.example.com/",
        `https://code.example.com/${["login", "signup", "apps/desktop", "explore", "about"][index]}`
          .length,
      ]),
    );
    assert.deepEqual(detailsOf({ ...home, links: undefined }), nothing);
  });

  test("a post comes with others and with who wrote where", () => {
    const { links, ...details } = detailsOf(forum);
    assert.deepEqual(details.facts, [
      "r/series",
      "10+ comments",
      "6 years ago",
    ]);
    assert.deepEqual(
      links.map(({ facts, title }) => [title, facts]),
      [
        ["How many episodes until it gets good?", ["93 posts", "Feb 22, 2025"]],
        ["All episodes by rating", ["19 posts", "Jul 31, 2024"]],
      ],
    );
  });

  test("a video has its length, its first picture and its own text", () => {
    const { picture, ...details } = detailsOf(video);
    assert.match(picture, PICTURE);
    assert.equal(
      video.snippet,
      "Lasagne für vier, Schicht für Schicht erklärt ...",
    );
    assert.deepEqual(details, {
      ...details,
      duration: "6:40",
      facts: ["Beispielküche", "Ca. 59.830 Aufrufe", "vor 2 Jahren"],
      links: undefined,
    });
  });

  test("a question has its best answer, and how many there are", () => {
    assert.deepEqual(detailsOf(question), {
      ...nothing,
      // Not "50+ answers" as well.
      facts: ["7 years ago", "59 answers"],
      quote: "It is luck that finds you while you look for something else.",
    });
  });

  test("a file says what it is", () => {
    assert.deepEqual(detailsOf(file), { ...nothing, facts: ["PDF", "1 page"] });
  });

  test("details that are too long or unknown are left out", () => {
    const [result] = parse((page) =>
      page
        .replace("(2,193)", "")
        .replace("2 hr 45 min", `${"a long story ".repeat(9)} · 9 g`),
    );
    assert.deepEqual(result.facts, ["9 g"]);
    assert.deepEqual(result.rating, {
      value: "4.7",
      count: undefined,
      about: undefined,
    });
  });

  test("the page is read on until the pictures of results are there", () => {
    const { further } = googleEngine.buildRequest(
      { query: "x", page: 1 },
      { selectors },
    ).browser;
    for (const { picture } of [recipe, video]) assert.ok(picture);
    // The first marker in the page decides, so it has to be in there.
    const found = further.filter(({ marker }) => html.includes(marker));
    assert.ok(found.length >= 2);
    assert.ok(found.every(({ until }) => until === "google.pmc="));
  });
});

describe("links below a result", () => {
  test("a part of a wiki page is found by its heading", () => {
    const [{ links }] = identifyHiddenResults([article], []);
    assert.deepEqual(links, [
      ...["Tennis_career", "Legacy", "Player_profile", "Off_the_court"].map(
        (heading) => ({
          title: heading.replaceAll("_", " "),
          snippet: undefined,
          url: `https://en.wikipedia.org/wiki/Roger_Federer#${heading}`,
        }),
      ),
    ]);
  });

  test("other headings may be pages of their own", () => {
    const link = (url, title) => ({
      title,
      url: new URL("/", url).href,
      hidden: { link: "x", length: `${url}#${title}`.length },
    });
    const linksOf = (url, title, page = {}) =>
      identifyHiddenResults(
        [{ title: "Shoes", url, links: [link(url, title)], ...page }],
        [],
      )[0].links[0];
    const wiki = "https://de.wikipedia.org/wiki/Schuh";

    assert.ok(linksOf("https://example.com/guide", "sizes").hidden);
    assert.equal(linksOf(wiki, "Pflege").url, `${wiki}#Pflege`);
    // It is longer in the address: "Gr%C3%B6%C3%9Fen".
    assert.ok(linksOf(wiki, "Größen").hidden);
    // Nobody knows the page that it is on.
    assert.ok(
      linksOf(wiki, "Pflege", { hidden: { link: "y", length: 99 } }).hidden,
    );
  });

  test("other engines may know the address", () => {
    const [{ links }] = identifyHiddenResults(
      [home],
      [
        {
          title: "Explore Example Code",
          url: "https://code.example.com/explore",
        },
        { title: "Sign in", url: "https://code.example.com/login" },
      ],
    );
    assert.deepEqual(
      links.map(({ hidden, url }) => (hidden ? undefined : url)),
      [
        undefined,
        undefined,
        undefined,
        "https://code.example.com/explore",
        undefined,
      ],
    );
  });

  test("the rest is opened through this app", () => {
    const [result] = transformResults(
      [{ ...home, engines: ["google"] }],
      "all",
      true,
    );
    assert.equal(result.openUrl, undefined);
    assert.equal(result.links.length, 5);
    for (const link of result.links) {
      assert.match(link.openUrl, /^\/api\/open\?r=/u);
      assert.equal(link.hidden, undefined);
      assert.equal(link.url, "https://code.example.com/");
    }
  });
});

describe("details of a result", () => {
  test("survive the merge, the first engine's first", () => {
    const [merged] = mergeRankedLists([
      {
        engine: "bing",
        weight: 1,
        results: [{ title: "A", url: "https://a.test/", facts: ["$5"] }],
      },
      {
        engine: "google",
        weight: 1,
        results: [
          {
            title: "A",
            url: "https://a.test/",
            facts: ["$6"],
            rating: { value: "4.7" },
            quote: "Yes.",
            picture: "data:image/png;base64,AA==",
            links: [{ title: "B", url: "https://a.test/b" }],
          },
        ],
      },
    ]);
    assert.deepEqual(detailsOf(merged), {
      duration: undefined,
      facts: ["$5"],
      links: [{ title: "B", url: "https://a.test/b" }],
      picture: "data:image/png;base64,AA==",
      quote: "Yes.",
      rating: { value: "4.7" },
    });
  });

  test("a stored result with anything odd is not used", () => {
    const [good] = transformResults(
      [{ ...recipe, links: home.links, engines: ["google"] }],
      "all",
      true,
    );
    const restored = (changes) => {
      const values = new Map();
      const options = {
        schedulePersistence: (callback) => callback(),
        storage: {
          getItem: (key) => values.get(key) ?? null,
          removeItem: (key) => values.delete(key),
          setItem: (key, value) => values.set(key, value),
        },
      };
      const cache = createSearchResultCache(options);
      cache.write("cache", "key", {
        query: "x",
        tab: "all",
        page: 1,
        results: [{ ...good, ...changes }],
        suggestions: [],
        answers: [],
        cards: [],
        infoboxes: [],
        providerFailures: [],
        hasMore: false,
      });
      cache.flush();
      return createSearchResultCache(options).read("cache", "key", 1)
        ?.results[0];
    };

    assert.deepEqual(restored({}), JSON.parse(JSON.stringify(good)));
    for (const odd of [
      { rating: "4.7" },
      { rating: { value: 4.7 } },
      { facts: "new" },
      { facts: [1] },
      { picture: "https://elsewhere.test/a.png" },
      { links: {} },
      { links: [null] },
      { links: [{ title: "x", url: "javascript:alert(1)" }] },
      { links: [{ title: "x", url: "https://a.test/", facts: [{}] }] },
      { links: [{ title: "x", url: "https://a.test/", openUrl: "//b.test" }] },
    ])
      assert.equal(restored(odd), undefined, JSON.stringify(odd));
  });
});
