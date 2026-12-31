import assert from "node:assert/strict";
import test from "node:test";

import {
  identifyHiddenResults,
  resultKey,
  unidentifiedKey,
} from "../src/server/engines/hidden-links.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";

const hidden = (title, url, length) => ({
  title,
  url,
  hidden: { link: `link:${title}`, length },
});
const identify = (result, ...known) =>
  identifyHiddenResults([result], known)[0];

test("a page on the same site with that length and title is the one", () => {
  const url = "https://blog.example.org/2026/03/beginner-sourdough-starter/";
  const result = identify(
    hidden(
      "Beginner Sourdough Starter ...",
      "https://blog.example.org/",
      url.length,
    ),
    { title: "Sourdough", url: "https://blog.example.org/2019/01/sourdough/" },
    { title: "Beginner Sourdough Starter Recipe - Example", url },
    {
      title: "Beginner Sourdough Starter",
      url: `https://other.test/${"x".repeat(url.length - 19)}`,
    },
  );
  assert.deepEqual(result, { title: "Beginner Sourdough Starter ...", url });
});

test("the name of the site in both titles says nothing", () => {
  const link = hidden("Explore GitHub", "https://github.com/", 26);
  const pricing = {
    title: "Pricing · Plans for every developer · GitHub",
    url: "https://github.com/pricing",
  };
  const explore = {
    title: "Explore GitHub · GitHub",
    url: "https://github.com/explore",
  };
  assert.ok(identify(link, pricing).hidden);
  assert.equal(identify(link, pricing, explore).url, explore.url);
  assert.ok(
    identify(hidden("GitHub", "https://github.com/", 26), pricing).hidden,
  );
});

test("the shown path vouches for a page whose title differs", () => {
  const url = "https://docs.example.org/en/book/ownership.html";
  const shown = "https://docs.example.org/book/ownership";
  assert.equal(
    identify(hidden("Chapter 4", shown, url.length), {
      title: "Understanding ownership",
      url,
    }).url,
    url,
  );
});

test("length and site alone never decide, and neither does a tie", () => {
  const url = "https://example.org/abcdef";
  assert.ok(
    identify(hidden("How to bake", "https://example.org/", url.length), {
      title: "Privacy policy",
      url,
    }).hidden,
  );
  // Every video address has the same length.
  const video = (id) => `https://www.youtube.com/watch?v=${id}`;
  const result = hidden("Prune roses", "https://www.youtube.com/", 40);
  assert.ok(
    identify(
      result,
      { title: "Prune roses", url: video("aaaaaaaaaaa") },
      { title: "Prune roses", url: video("bbbbbbbbbbb") },
    ).hidden,
  );
  assert.equal(
    identify(
      result,
      { title: "Prune roses", url: video("aaaaaaaaaaa") },
      { title: "Paint a wall", url: video("bbbbbbbbbbb") },
    ).url,
    video("aaaaaaaaaaa"),
  );
});

test("spellings engines disagree on are the same page", () => {
  const shown = "https://www.example.org/";
  const title = "Alpine flowers guide";
  const length = "https://www.example.org/flowers/".length;
  for (const url of [
    "https://www.example.org/flowers",
    "https://example.org/flowers/",
    "http://www.example.org/flowers/",
  ])
    assert.equal(
      identify(hidden(title, shown, length), { title, url }).url,
      url,
    );
  assert.ok(
    identify(hidden(title, shown, length), {
      title,
      url: "https://www.example.org/flowers/all",
    }).hidden,
  );
});

test("another spelling needs a title that says no more and no less", () => {
  const list = "https://villains.example.org/wiki/List_of_Potter_people";
  assert.ok(
    identify(
      hidden(
        "Category: Potter people | Heroes and more",
        "https://villains.example.org/wiki",
        list.length + 1,
      ),
      { title: "List of all the Potter people | Heroes and more", url: list },
    ).hidden,
  );
  // The name of the site at the end is not more.
  const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
  assert.equal(
    identify(
      hidden("Baby shark", "https://www.youtube.com/", video.length - 3),
      { title: "Baby shark - YouTube", url: video },
    ).url,
    video,
  );
});

test("an unidentified result keeps a key of its own until it is identified", () => {
  const url = "https://example.org/a-long-address";
  const first = hidden(
    "One two three four five",
    "https://www.example.org/",
    url.length,
  );
  const second = hidden(
    "Something else",
    "https://www.example.org/",
    url.length,
  );
  assert.notEqual(resultKey(first), resultKey(second));
  assert.equal(
    unidentifiedKey({ title: "One two three four - Example", url }),
    resultKey(first),
  );
  assert.equal(unidentifiedKey(first), undefined);
  assert.equal(resultKey({ title: "x", url }), "example.org/a-long-address");
});

function engine(id, pages, extra = {}) {
  return {
    id,
    displayName: id,
    weight: 1,
    createSession: () => null,
    buildRequest: ({ page }) => ({
      method: "GET",
      url: `https://${id}.test/${page}`,
    }),
    detectBlock: () => null,
    parse: (_body, { page }) => ({
      suggestions: [],
      hasMore: page < pages.length,
      results: pages[page - 1] ?? [],
    }),
    ...extra,
  };
}

const search = { query: "flowers", page: 1, safeSearch: 0 };
const fetch = async (_engine, { url }) => ({
  status: 200,
  url,
  headers: new Headers(),
  body: "",
});

test("engines that know the address share a result with the one that hides it", async () => {
  const url = "https://example.org/alpine-flowers";
  const metasearch = new MetaSearch({
    engines: [
      engine("google", [
        [hidden("Alpine flowers", "https://example.org/", url.length)],
      ]),
      engine("bing", [[{ title: "Alpine flowers", url }]]),
    ],
    fetch,
  });
  const { results } = await metasearch.search(search);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, url);
  assert.equal(results[0].hidden, undefined);
  assert.deepEqual([...results[0].engines].sort(), ["bing", "google"]);
});

test("an address from an earlier page of the search still counts", async () => {
  const url = "https://example.org/alpine-flowers";
  const metasearch = new MetaSearch({
    engines: [
      engine("google", [
        [],
        [hidden("Alpine flowers", "https://example.org/", url.length)],
      ]),
      engine("bing", [[{ title: "Alpine flowers", url }]]),
    ],
    fetch,
  });
  await metasearch.search(search);
  const next = await metasearch.search(
    { ...search, page: 2 },
    { engines: ["google"] },
  );
  assert.equal(next.results[0].url, url);

  // Another search does not lend its results.
  const other = await metasearch.search(
    { ...search, query: "roses", page: 2 },
    { engines: ["google"] },
  );
  assert.ok(other.results[0].hidden);
});

test("an engine that cannot work here is left out, unless it is the only one", async () => {
  const metasearch = new MetaSearch({
    engines: [
      engine("google", [[]], { isAvailable: () => false }),
      engine("bing", [[{ title: "a", url: "https://a.test/" }]]),
    ],
    fetch,
  });
  const both = await metasearch.search(search);
  assert.deepEqual(
    both.engines.map(({ engine }) => engine),
    ["bing"],
  );
  const alone = await metasearch.search(search, { engines: ["google"] });
  assert.equal(alone.engines[0].status, "skipped");
  assert.equal(alone.requestCount, 0);
  assert.equal(alone.allFailed, true);
});
