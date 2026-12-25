import assert from "node:assert/strict";
import test from "node:test";

import { cleanResultUrl, normalizeUrlKey } from "../src/server/engines/url.ts";

const clean = (url) => cleanResultUrl(new URL(url));
const same = (a, b) =>
  assert.equal(normalizeUrlKey(a), normalizeUrlKey(b), `${a} and ${b}`);
const different = (a, b) =>
  assert.notEqual(normalizeUrlKey(a), normalizeUrlKey(b), `${a} and ${b}`);

test("cleanResultUrl removes trackers and leaves every other byte alone", () => {
  for (const [input, expected] of [
    [
      "https://a.test/p?utm_source=x&id=1&fbclid=2&GCLID=3",
      "https://a.test/p?id=1",
    ],
    ["https://a.test/p?utm_source=x#top", "https://a.test/p#top"],
    // Latin-1 and Shift_JIS queries are not UTF-8 and cannot be re-encoded.
    [
      "https://a.test/s?name=M%FCller&utm_source=x",
      "https://a.test/s?name=M%FCller",
    ],
    ["https://a.test/s?kw=%82%A0&gclid=x", "https://a.test/s?kw=%82%A0"],
    // Forum software reads the raw query string as a path.
    [
      "https://a.test/index.php?/topic/12-title/&utm_source=x",
      "https://a.test/index.php?/topic/12-title/",
    ],
    [
      "https://a.test/?flag&q=a%20b;c&utm_id=1",
      "https://a.test/?flag&q=a%20b;c",
    ],
  ]) {
    assert.equal(clean(input), expected);
  }

  const untouched = "https://a.test/?q=a%20b&empty=&flag&x=%FC";
  assert.equal(clean(untouched), untouched);
});

test("only Matomo's own pk_ parameters are trackers", () => {
  assert.equal(
    clean("https://a.test/detail?pk_id=42&pk_campaign=mail&pk_kwd=x"),
    "https://a.test/detail?pk_id=42",
  );
  different("https://a.test/detail?pk_id=1", "https://a.test/detail?pk_id=2");
  same("https://a.test/detail?pk_campaign=1", "https://a.test/detail");
});

test("normalizeUrlKey keeps queries apart that are not valid UTF-8", () => {
  different("https://a.test/s?kw=%82%A0", "https://a.test/s?kw=%82%A2");
  different("https://a.test/s?n=M%FCller", "https://a.test/s?n=M%F6ller");
  same("https://a.test/?q=a%20b", "https://a.test/?q=a+b");
  same("https://a.test/?q=%C3%BC", "https://a.test/?q=ü");
  same("https://a.test/?flag", "https://a.test/?flag=");
});

test("normalizeUrlKey does not take the word amp for an AMP copy", () => {
  different("https://sourcegraph.com/amp", "https://sourcegraph.com/");
  different("https://sourcegraph.com/amp/", "https://sourcegraph.com/");
  different(
    "https://github.com/sourcegraph/amp",
    "https://github.com/sourcegraph",
  );
  different(
    "https://en.wikipedia.org/wiki/Amp",
    "https://en.wikipedia.org/wiki/",
  );
  different("https://a.test/amp/pricing", "https://a.test/pricing");

  const article = "https://a.test/2026/12/some-long-title";
  same(`${article}/amp/`, article);
  same(`${article}/amp`, article);
  same("https://a.test/amp/2026/12/some-long-title", article);
  same(`${article}.amp`, article);
  same("https://a.test/2026/12/story/amp", "https://a.test/2026/12/story");
});

test("normalizeUrlKey stays fast on hostile paths", () => {
  const dashes = "-".repeat(4_000);
  const started = performance.now();

  for (const path of [
    `/${dashes}/amp`,
    `/amp/${dashes}/x`,
    `/${"/".repeat(50_000)}x`,
  ]) {
    normalizeUrlKey(`https://a.test${path}`);
  }

  // It takes about a millisecond; one bad pattern took 15 seconds.
  assert.ok(performance.now() - started < 1_000);
});

test("normalizeUrlKey keeps fragment routes apart but drops anchors", () => {
  different("https://a.test/#/guide", "https://a.test/#/api");
  different("https://a.test/forum/#!topic/a", "https://a.test/forum/#!topic/b");
  same("https://a.test/page#section", "https://a.test/page");
  same("https://a.test/page#:~:text=hello", "https://a.test/page");
  same("https://a.test/#/", "https://a.test/");
});
