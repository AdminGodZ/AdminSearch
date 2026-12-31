import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BING_WEB_PAGE_SIZE,
  bingAdultFilter,
  bingCookies,
  bingEngine,
  bingImages,
  bingMarketFor,
  bingNews,
  bingSearchUrl,
  bingTimeFilter,
  bingVideos,
  bingWebCookies,
  detectBingBlock,
  needsConfirmation,
  parseBingDate,
  parseBingWebPage,
  parseTotalResults,
  unwrapBingUrl,
} from "../src/server/engines/bing.ts";
import {
  bingOffsetFor,
  rememberBingOffset,
} from "../src/server/engines/bing-shared.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import {
  isUnrelatedPage,
  queryCoverage,
} from "../src/server/engines/relevance.ts";
import { parseEngineSelectors } from "../src/server/engines/selectors.ts";
import { EngineParseError } from "../src/server/engines/types.ts";

// Fixtures are live responses from 2026-12-13, fetched through the engine
// HTTP client with the requests buildRequest produces, then reduced to the
// result markup: scripts, styles, ad and widget content are removed, click
// tokens and session identifiers are zeroed. The parse result of every
// fixture was checked to be identical before and after that reduction.
//
// - web-empty-cold-session.html: what Bing sent for "rust programming
//   language" (market en-US) to a client without session cookies. It is
//   also the markup of Bing's genuine "no results" page.
// - web-page2-served-page1.html: the answer to a first=11 (page 2) request
//   from a client without session cookies; Bing served page 1.

const selectors = parseEngineSelectors(
  "bing",
  JSON.parse(
    readFileSync(
      new URL("../src/server/engines/config/bing.json", import.meta.url),
      "utf8",
    ),
  ),
);
// Relative date labels in the fixtures are resolved against capture time.
const NOW = Date.UTC(2026, 11, 13, 12);

function fixture(name) {
  return readFileSync(
    new URL(`./fixtures/engines/bing/${name}`, import.meta.url),
    "utf8",
  );
}

function context() {
  return { session: bingEngine.createSession(), selectors };
}

function query(overrides = {}) {
  return {
    query: "rust programming language",
    page: 1,
    safeSearch: 1,
    language: "en-US",
    ...overrides,
  };
}

function response(body, status = 200, url = "https://www.bing.com/search?q=x") {
  return {
    status,
    url,
    headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
    body,
  };
}

function requestUrl(overrides, ctx = context()) {
  return new URL(bingEngine.buildRequest(query(overrides), ctx).url);
}

function parse(file, q) {
  return parseBingWebPage(fixture(file), q, { selectors }, NOW);
}

const resultFixtures = [
  { file: "web-rust-page1.html", query: query(), minResults: 10 },
  { file: "web-rust-page2.html", query: query({ page: 2 }), minResults: 6 },
  {
    file: "web-de-schroedinger-katze.html",
    query: query({ query: "Schrödinger Katze Erklärung", language: "de-DE" }),
    minResults: 10,
  },
  {
    file: "web-time-range-year.html",
    query: query({ query: "rust release", timeRange: "year" }),
    minResults: 10,
  },
  {
    file: "web-misspelled.html",
    query: query({ query: "rust programing langauge", safeSearch: 0 }),
    minResults: 10,
  },
];
const allFixtures = [
  ...resultFixtures,
  { file: "web-empty-cold-session.html", query: query() },
  {
    file: "web-page2-served-page1.html",
    query: query({ page: 2, language: undefined }),
  },
];

test("all four Bing adapters share the provider id", () => {
  for (const engine of [bingEngine, bingImages, bingVideos, bingNews]) {
    assert.equal(engine.id, "bing");
    assert.equal(engine.weight, 1);
    assert.match(engine.displayName, /^Bing/u);
    // Bing challenges are for people; no adapter answers one.
    assert.equal(engine.clearChallenge, undefined);
  }
});

for (const { file, query: q } of allFixtures) {
  test(`bing parse snapshot: ${file}`, (t) => {
    const parsed = parse(file, q);
    t.assert.snapshot({ ...parsed, offsets: [...parsed.offsets] });
  });
}

for (const { file, query: q, minResults } of resultFixtures) {
  test(`bing parse quality: ${file}`, () => {
    const { page } = parse(file, q);
    const { results } = page;

    assert.ok(
      results.length >= minResults,
      `expected >= ${minResults} results, got ${results.length}`,
    );
    assert.equal(page.hasMore, true);
    assert.equal(new Set(results.map((r) => r.url)).size, results.length);

    for (const result of results) {
      const url = new URL(result.url);
      assert.match(url.protocol, /^https?:$/u);
      // Click wrappers are decoded, never returned.
      assert.doesNotMatch(url.hostname, /(^|\.)bing\.com$/u, result.url);
      assert.ok(result.title.trim().length > 0, "empty title");
      assert.doesNotMatch(result.snippet ?? "", /Read more$/u);
      assert.doesNotMatch(result.snippet ?? "", /^\s*[·|]/u);
      assert.match(
        result.publishedAt ?? "2026-01-01T00:00:00.000Z",
        /^\d{4}-\d\d-\d\dT\d\d:00:00\.000Z$/u,
      );
      assert.deepEqual(
        Object.keys(result).filter(
          (key) => !["url", "title", "snippet", "publishedAt"].includes(key),
        ),
        [],
      );
    }

    const withSnippet = results.filter((result) => result.snippet).length;
    assert.ok(
      withSnippet >= Math.ceil(results.length * 0.8),
      `only ${withSnippet}/${results.length} results have snippets`,
    );
  });
}

test("bing page 1: decoded links, count, pagination offsets", () => {
  const { page, servedPage, offsets } = parse("web-rust-page1.html", query());

  assert.equal(page.results[0].url, "https://rust-lang.org/");
  assert.equal(page.results[0].title, "Rust Programming Language");
  assert.ok(
    page.results.some(
      (r) =>
        r.url === "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    ),
  );
  assert.equal(page.totalResults, 1_010_000);
  assert.equal(servedPage, 1);
  // From Bing's own "2", "3" and "Next" links.
  assert.deepEqual(
    [...offsets],
    [
      [2, 11],
      [3, 21],
    ],
  );
  // "Jul 23, 2025 · Rust is ..." becomes a date plus a clean snippet.
  const dated = page.results.find((r) => r.publishedAt);
  assert.equal(dated.publishedAt, "2025-07-23T00:00:00.000Z");
  assert.doesNotMatch(dated.snippet, /^Jul 23/u);
});

test("bing page 2 continues page 1 without overlap", () => {
  const first = parse("web-rust-page1.html", query());
  const second = parse("web-rust-page2.html", query({ page: 2 }));
  const firstUrls = new Set(first.page.results.map((r) => r.url));

  assert.equal(second.servedPage, 2);
  // Bing itself repeated one page 1 result (w3schools.com) on page 2.
  assert.deepEqual(
    second.page.results.map((r) => r.url).filter((url) => firstUrls.has(url)),
    ["https://www.w3schools.com/rust/"],
  );
  // Bing's pages are not ten results long: page 3 starts at 25.
  assert.deepEqual(
    [...second.offsets],
    [
      [3, 25],
      [4, 39],
    ],
  );
  // "11-24 of 1,020,000 results"
  assert.equal(second.page.totalResults, 1_020_000);
  assert.equal(needsConfirmation(second, query({ page: 2 })), false);
});

test("bing German page: day-first dates and German suggestions", () => {
  const { page } = parse(
    "web-de-schroedinger-katze.html",
    query({ query: "Schrödinger Katze Erklärung", language: "de-DE" }),
  );

  assert.equal(
    page.results[0].url,
    "https://de.wikipedia.org/wiki/Schr%C3%B6dingers_Katze",
  );
  // "26. Sept. 2026" and "13. Feb. 2015"
  assert.ok(
    page.results.some((r) => r.publishedAt === "2026-09-26T00:00:00.000Z"),
  );
  assert.ok(
    page.results.some((r) => r.publishedAt === "2015-02-13T00:00:00.000Z"),
  );
  assert.ok(page.suggestions.includes("schrödingers katze einfach erklärt"));
});

test("bing spelling correction leads the suggestions", () => {
  const { page } = parse(
    "web-misspelled.html",
    query({ query: "rust programing langauge" }),
  );

  assert.equal(page.suggestions[0], "rust programming language");
  assert.ok(page.suggestions.length <= 8);
  assert.equal(new Set(page.suggestions).size, page.suggestions.length);
});

test("bing suggestions never repeat the query itself", () => {
  const { page } = parse(
    "web-misspelled.html",
    query({ query: " rust programming language " }),
  );
  assert.ok(!page.suggestions.includes("rust programming language"));
});

test("bing year filter results are dated inside the year", () => {
  const { page } = parse(
    "web-time-range-year.html",
    query({ query: "rust release", timeRange: "year" }),
  );
  const dated = page.results.filter((r) => r.publishedAt);

  // Captured on 2026-12-13 with filters=ex1:"ez5_20435_20800".
  assert.ok(dated.length >= 8);
  for (const result of dated) {
    assert.ok(result.publishedAt >= "2025-12-13", result.publishedAt);
    assert.ok(result.publishedAt <= "2026-12-13T23", result.publishedAt);
  }
});

test("bing empty page returns [] and asks for confirmation", () => {
  const parsed = parse("web-empty-cold-session.html", query());

  assert.deepEqual(parsed.page, {
    results: [],
    suggestions: [],
    hasMore: false,
    totalResults: 0,
  });
  assert.equal(parsed.servedPage, undefined);
  assert.equal(needsConfirmation(parsed, query()), true);
  assert.deepEqual(
    bingEngine.parse(
      fixture("web-empty-cold-session.html"),
      query(),
      context(),
    ),
    parsed.page,
  );
});

test("bing notices when page 1 was served for a page 2 request", () => {
  const q = query({ page: 2, language: undefined });
  const parsed = parse("web-page2-served-page1.html", q);

  assert.equal(parsed.servedPage, 1);
  assert.equal(needsConfirmation(parsed, q), true);
  // The same body is a perfectly good page 1.
  assert.equal(needsConfirmation(parsed, query({ page: 1 })), false);
});

test("bing skips ads, Bing's own navigation and undecodable wrappers", () => {
  const organic =
    '<li class="b_algo"><h2><a href="https://example.org/a">Organic</a></h2><div class="b_caption"><p>Text</p></div></li>';
  const encode = (target) =>
    `https://www.bing.com/ck/a?!&&p=0&u=a1${Buffer.from(target).toString("base64url")}&ntb=1`;
  const block = (href, title) =>
    `<li class="b_algo"><h2><a href="${href}">${title}</a></h2></li>`;
  const html = `<html><body><ol id="b_results">
    <li class="b_ad"><ul><li><div class="sb_add"><h2><a href="https://ads.example/x">Ad</a></h2></div></li></ul></li>
    <li class="b_algo"><div class="b_adSlug">Ad</div><h2><a href="https://ads.example/y">Sponsored</a></h2></li>
    ${block(encode("/videos/riverview/relatedvideo?q=x&mid=1"), "Bing video viewer")}
    ${block("/search?q=related", "Relative link")}
    ${block("https://www.bing.com/ck/a?!&&p=0&ntb=1", "No target")}
    ${block("https://www.bing.com/ck/a?!&&u=a1!!!", "Broken target")}
    ${block(encode("javascript:alert(1)"), "Script target")}
    ${block("https://www.bing.com/aclk?ld=1", "Ad click")}
    ${block(encode("https://www.bing.com/maps"), "Bing Maps")}
    ${organic}
  </ol></body></html>`;
  const { page } = parseBingWebPage(html, query(), { selectors }, NOW);

  assert.deepEqual(
    page.results.map((r) => r.url),
    // A decoded absolute link to a Bing product is a genuine result.
    ["https://www.bing.com/maps", "https://example.org/a"],
  );
});

test("bing broken selectors and junk HTML throw EngineParseError", () => {
  const broken = {
    ...selectors,
    result: { ...selectors.result, title: { selector: ".no-such-title" } },
  };

  assert.throws(
    () =>
      parseBingWebPage(
        fixture("web-rust-page1.html"),
        query(),
        { selectors: broken },
        NOW,
      ),
    (error) =>
      error instanceof EngineParseError &&
      /10 result blocks but none had a usable title/u.test(error.message),
  );

  // "no results" wording inside a result is not the empty-state marker.
  for (const html of [
    "<html><body>hi</body></html>",
    "",
    '<html><body><ol id="b_results"><li class="b_ans"><h1>There are no results for x</h1></li></ol></body></html>',
  ]) {
    assert.throws(
      () => bingEngine.parse(html, query(), context()),
      EngineParseError,
    );
  }
});

test("bing detectBlock", () => {
  const ctx = { selectors };

  assert.deepEqual(detectBingBlock(response("", 429), ctx), {
    kind: "rate-limited",
    detail: "HTTP 429",
  });
  assert.deepEqual(detectBingBlock(response("denied", 403), ctx), {
    kind: "forbidden",
    detail: "HTTP 403",
  });
  assert.equal(detectBingBlock(response("oops", 503), ctx)?.kind, "unexpected");
  // A redirect the HTTP layer refused to follow leads away from Bing.
  assert.deepEqual(detectBingBlock(response("", 302), ctx), {
    kind: "unexpected",
    detail: "unexpected redirect (302)",
  });
  assert.equal(
    detectBingBlock(
      response(
        "<html><body>Verify</body></html>",
        200,
        "https://www.bing.com/turing/captcha/challenge?q=x",
      ),
      ctx,
    )?.kind,
    "captcha",
  );

  for (const marker of [
    '<form action="/turing/captcha/challenge" method="post"></form>',
    '<div id="b_captcha"></div>',
    '<div class="cf-turnstile" data-sitekey="x"></div>',
    '<iframe src="https://challenges.cloudflare.com/cdn-cgi/x"></iframe>',
  ]) {
    assert.deepEqual(
      detectBingBlock(response(`<html><body>${marker}</body></html>`), ctx),
      { kind: "captcha", detail: "challenge page (HTTP 200)" },
      marker,
    );
    // A challenge outranks the status it arrives with.
    assert.equal(
      detectBingBlock(response(`<html><body>${marker}</body></html>`, 403), ctx)
        ?.kind,
      "captcha",
    );
  }

  for (const { file } of allFixtures) {
    assert.equal(detectBingBlock(response(fixture(file)), ctx), null, file);
  }

  // Empty bodies (Bing News without results) and results that merely
  // mention captchas or challenges are not blocks.
  assert.equal(detectBingBlock(response(""), ctx), null);
  assert.equal(
    detectBingBlock(
      response(
        fixture("web-rust-page1.html").replace(
          "Rust Programming Language</a>",
          "How turnstile captcha challenge pages work</a>",
        ),
      ),
      ctx,
    ),
    null,
  );
  assert.equal(
    bingEngine.detectBlock(response("", 429), {
      selectors,
      request: bingEngine.buildRequest(query(), context()),
    })?.kind,
    "rate-limited",
  );
});

test("bing detectBlock honours a marker override and ignores a bad one", () => {
  const custom = {
    ...selectors,
    extra: { ...selectors.extra, captchaMarker: "#custom-wall" },
  };
  const body = '<html><body><div id="custom-wall"></div></body></html>';

  assert.equal(
    detectBingBlock(response(body), { selectors: custom })?.kind,
    "captcha",
  );
  assert.equal(detectBingBlock(response(body), { selectors }), null);
  assert.equal(
    detectBingBlock(response(body), {
      selectors: { ...selectors, extra: { captchaMarker: "[[[" } },
    }),
    null,
  );
});

test("bing buildRequest page 1", () => {
  const request = bingEngine.buildRequest(query(), context());
  const url = new URL(request.url);

  assert.equal(request.method, "GET");
  assert.equal(url.origin + url.pathname, "https://www.bing.com/search");
  assert.equal(url.searchParams.get("q"), "rust programming language");
  // What Bing's search box sends, and nothing else.
  assert.equal(url.search, "?q=rust+programming+language&form=QBRE");
  assert.equal(url.searchParams.has("first"), false);
  assert.equal(url.searchParams.has("FORM"), false);
  assert.equal(url.searchParams.has("filters"), false);
  // The market is never sent as a URL parameter (see bingWebCookies).
  assert.equal(url.searchParams.has("mkt"), false);
  assert.equal(url.searchParams.has("setlang"), false);
  assert.equal(url.searchParams.has("format"), false);
  assert.equal(request.cookies, undefined);
  assert.deepEqual(request.safari, { until: 'id="b_context"' });
  assert.equal(request.headers, undefined);
  assert.equal(request.form, undefined);
});

test("bing buildRequest keeps the query text as typed", () => {
  const q = 'c++ "exact  phrase" site:example.org & ä/ö?';
  assert.equal(requestUrl({ query: q }).searchParams.get("q"), q);
});

test("bing pagination falls back to a fixed step when cold", () => {
  assert.equal(BING_WEB_PAGE_SIZE, 10);
  assert.equal(requestUrl({ page: 2 }).searchParams.get("first"), "11");
  assert.equal(requestUrl({ page: 2 }).searchParams.get("FORM"), "PERE");
  assert.equal(requestUrl({ page: 3 }).searchParams.get("first"), "21");
  assert.equal(requestUrl({ page: 3 }).searchParams.get("FORM"), "PERE1");
  assert.equal(requestUrl({ page: 7 }).searchParams.get("first"), "61");
  assert.equal(requestUrl({ page: 7 }).searchParams.get("FORM"), "PERE5");

  for (const page of [0, -3, 1.9, Number.NaN]) {
    assert.equal(requestUrl({ page }).searchParams.has("first"), false);
  }
  assert.equal(requestUrl({ page: 2.7 }).searchParams.get("first"), "11");
});

test("bing pagination uses offsets learned from the previous page", () => {
  const ctx = context();

  rememberBingOffset(ctx.session, query(), 3, 25);
  assert.equal(requestUrl({ page: 3 }, ctx).searchParams.get("first"), "25");
  // Other pages and other queries still fall back.
  assert.equal(requestUrl({ page: 4 }, ctx).searchParams.get("first"), "31");
  for (const other of [
    { query: "rust" },
    { language: "de-DE" },
    { safeSearch: 2 },
    { timeRange: "week" },
  ]) {
    assert.equal(
      requestUrl({ page: 3, ...other }, ctx).searchParams.get("first"),
      "21",
    );
  }
  // Leading and trailing whitespace is the same query.
  assert.equal(
    bingOffsetFor(
      ctx.session,
      query({ query: " rust programming language ", page: 3 }),
      10,
    ),
    25,
  );

  // Implausible values are not remembered.
  for (const [page, first] of [
    [1, 11],
    [2, 1],
    [2, -5],
    [2, 1.5],
    [2, 1_000_000],
    [Number.NaN, 11],
  ]) {
    rememberBingOffset(ctx.session, query({ query: "other" }), page, first);
  }
  assert.equal(
    requestUrl({ query: "other", page: 2 }, ctx).searchParams.get("first"),
    "11",
  );
  assert.doesNotThrow(() => rememberBingOffset(undefined, query(), 2, 11));
});

test("bing safeSearch mapping", () => {
  assert.equal(requestUrl({ safeSearch: 0 }).searchParams.get("adlt"), "off");
  // Bing's own default; its pages never name it.
  assert.equal(requestUrl({ safeSearch: 1 }).searchParams.has("adlt"), false);
  assert.equal(
    requestUrl({ safeSearch: 2 }).searchParams.get("adlt"),
    "strict",
  );
  // Anything unexpected stays filtered.
  assert.equal(bingAdultFilter(7), "moderate");
  assert.equal(bingAdultFilter(undefined), "moderate");
});

test("bing timeRange mapping", () => {
  const now = Date.UTC(2026, 11, 13, 8);

  assert.equal(bingTimeFilter("day", now), 'ex1:"ez1"');
  assert.equal(bingTimeFilter("week", now), 'ex1:"ez2"');
  assert.equal(bingTimeFilter("month", now), 'ex1:"ez3"');
  // Days since 1970: 2026-12-13 is day 20800.
  assert.equal(bingTimeFilter("year", now), 'ex1:"ez5_20435_20800"');
  assert.equal(
    new URL(
      bingSearchUrl(query({ timeRange: "year" }), 1, now),
    ).searchParams.get("filters"),
    'ex1:"ez5_20435_20800"',
  );
  assert.equal(
    requestUrl({ timeRange: "month" }).searchParams.get("filters"),
    'ex1:"ez3"',
  );
});

test("bing web searches name only markets that work from everywhere", () => {
  const cookies = (language) =>
    bingEngine.buildRequest(query({ language }), context()).cookies;

  assert.equal(cookies(undefined), undefined);
  assert.deepEqual(cookies("de"), { _EDGE_S: "mkt=de-DE&ui=de" });
  assert.deepEqual(cookies("de-CH"), { _EDGE_S: "mkt=de-CH&ui=de" });
  assert.deepEqual(cookies("en"), { _EDGE_S: "mkt=en-GB&ui=en" });
  assert.deepEqual(cookies("en-AU"), { _EDGE_S: "mkt=en-AU&ui=en" });
  assert.deepEqual(cookies("zh-TW"), { _EDGE_S: "mkt=zh-TW&ui=zh-hant" });
  // From another country, these get the page for automated clients.
  for (const language of ["en-US", "zh", "zh-CN", "ru", "ru-RU"]) {
    assert.equal(cookies(language), undefined, language);
  }
  assert.equal(bingWebCookies(query({ language: "de;x=1" })), undefined);
});

test("bing market cookies follow the query language", () => {
  const cookies = (language) =>
    bingImages.buildRequest(query({ language }), context()).cookies;

  // Auto: no market, Bing decides.
  assert.equal(cookies(undefined), undefined);
  assert.deepEqual(cookies("de"), {
    _EDGE_CD: "m=de-DE&u=de",
    _EDGE_S: "mkt=de-DE&ui=de",
  });
  assert.deepEqual(cookies("de-CH"), {
    _EDGE_CD: "m=de-CH&u=de",
    _EDGE_S: "mkt=de-CH&ui=de",
  });
  assert.deepEqual(bingCookies(query({ language: "fr-CA" })), {
    _EDGE_CD: "m=fr-CA&u=fr",
    _EDGE_S: "mkt=fr-CA&ui=fr",
  });

  assert.deepEqual(bingMarketFor("en"), { market: "en-US", ui: "en" });
  assert.deepEqual(bingMarketFor("en-GB"), { market: "en-GB", ui: "en" });
  assert.deepEqual(bingMarketFor("en-uk"), { market: "en-GB", ui: "en" });
  assert.deepEqual(bingMarketFor("en_AU"), { market: "en-AU", ui: "en" });
  assert.deepEqual(bingMarketFor(" pt-PT "), { market: "pt-PT", ui: "pt" });
  assert.deepEqual(bingMarketFor("pt"), { market: "pt-BR", ui: "pt" });
  // A region Bing has no market for keeps the language.
  assert.deepEqual(bingMarketFor("de-LU"), { market: "de-DE", ui: "de" });
  assert.deepEqual(bingMarketFor("no"), { market: "nb-NO", ui: "nb" });
  assert.deepEqual(bingMarketFor("nb-NO"), { market: "nb-NO", ui: "nb" });
  assert.deepEqual(bingMarketFor("zh"), { market: "zh-CN", ui: "zh-hans" });
  assert.deepEqual(bingMarketFor("zh-TW"), { market: "zh-TW", ui: "zh-hant" });
  assert.deepEqual(bingMarketFor("zh-Hant"), {
    market: "zh-TW",
    ui: "zh-hant",
  });
  assert.deepEqual(bingMarketFor("zh-Hant-HK"), {
    market: "zh-HK",
    ui: "zh-hant",
  });

  // Languages without a Bing market, and junk, send nothing.
  for (const language of ["sw", "xx-YY", "", "all", "e", "en;q=1", "12-34"]) {
    assert.equal(bingMarketFor(language), undefined, language);
  }
  // Cookie values only ever come from the market table, never from the
  // language string itself.
  assert.deepEqual(bingCookies(query({ language: "de-DE; x=1" })), {
    _EDGE_CD: "m=de-DE&u=de",
    _EDGE_S: "mkt=de-DE&ui=de",
  });
  assert.equal(bingCookies(query({ language: "de;x=1" })), undefined);
});

test("unwrapBingUrl decodes click wrappers locally", () => {
  const wrap = (target) =>
    `https://www.bing.com/ck/a?!&&p=0&ptn=3&ver=2&hsh=4&fclid=0&u=a1${Buffer.from(target).toString("base64url")}&ntb=1`;

  assert.equal(
    unwrapBingUrl(
      "https://www.bing.com/ck/a?!&&p=0&ptn=3&ver=2&hsh=4&fclid=0&u=a1aHR0cHM6Ly9ydXN0LWxhbmcub3JnLw&ntb=1",
    ),
    "https://rust-lang.org/",
  );
  assert.equal(
    unwrapBingUrl(
      wrap("https://de.wikipedia.org/wiki/Schrödingers_Katze?a=1&b=2#x"),
    ),
    "https://de.wikipedia.org/wiki/Schr%C3%B6dingers_Katze?a=1&b=2#x",
  );
  assert.equal(
    unwrapBingUrl(wrap("http://example.org/")),
    "http://example.org/",
  );
  // Plain links pass through.
  assert.equal(
    unwrapBingUrl("https://example.org/a?b=c"),
    "https://example.org/a?b=c",
  );
  assert.equal(unwrapBingUrl("//example.org/a"), "https://example.org/a");
  assert.equal(
    unwrapBingUrl("https://www.bing.com/maps"),
    "https://www.bing.com/maps",
  );

  for (const href of [
    undefined,
    "",
    "/search?q=x",
    "search?q=x",
    "javascript:void(0)",
    "mailto:a@example.org",
    "ftp://example.org/",
    "https://user:pass@example.org/",
    "https://www.bing.com/ck/a?!&&p=0",
    "https://www.bing.com/ck/a?u=a2aHR0cHM6Ly9leGFtcGxlLm9yZy8",
    "https://www.bing.com/ck/a?u=a1",
    "https://www.bing.com/ck/a?u=a1%%%",
    // Invalid UTF-8 after decoding.
    "https://www.bing.com/ck/a?u=a1_w",
    wrap("/videos/riverview/relatedvideo?q=x"),
    wrap("javascript:alert(1)"),
    wrap("data:text/html,x"),
    wrap("https://user:pass@example.org/"),
    // A wrapper that points at another wrapper or an ad click.
    wrap(wrap("https://example.org/")),
    wrap("https://www.bing.com/aclk?ld=x"),
    "https://www.bing.com/aclick?ld=x",
    "https://cn.bing.com/ck/a?u=a1",
    `https://example.org/${"a".repeat(5000)}`,
  ]) {
    assert.equal(unwrapBingUrl(href), undefined, String(href).slice(0, 80));
  }
});

test("parseBingDate", () => {
  const now = Date.UTC(2026, 11, 13, 12, 34, 56);
  const at = (label, market) => parseBingDate(label, { market, now });

  assert.equal(at("Jul 23, 2025"), "2025-07-23T00:00:00.000Z");
  assert.equal(at("June 8, 2023"), "2023-06-08T00:00:00.000Z");
  assert.equal(at("Sept. 26, 2026"), "2026-09-26T00:00:00.000Z");
  assert.equal(at("26. Sept. 2026"), "2026-09-26T00:00:00.000Z");
  assert.equal(at("13. Feb. 2015"), "2015-02-13T00:00:00.000Z");
  assert.equal(at("8. März 2024"), "2024-03-08T00:00:00.000Z");
  assert.equal(at("3 Dez 2026"), "2026-12-03T00:00:00.000Z");
  assert.equal(at("2026-12-03"), "2026-12-03T00:00:00.000Z");
  assert.equal(at("2026/1/5"), "2026-01-05T00:00:00.000Z");
  assert.equal(at("14.07.2020"), "2020-07-14T00:00:00.000Z");
  assert.equal(at("3-7-2020", "nl-NL"), "2020-07-03T00:00:00.000Z");
  assert.equal(at("  Jul   23, 2025 "), "2025-07-23T00:00:00.000Z");

  // Slashes: the order is only known when one part cannot be a month,
  // or from the market.
  assert.equal(at("7/14/2020"), "2020-07-14T00:00:00.000Z");
  assert.equal(at("14/7/2020"), "2020-07-14T00:00:00.000Z");
  assert.equal(at("5/5/2020"), "2020-05-05T00:00:00.000Z");
  assert.equal(at("2/8/2021"), undefined);
  assert.equal(at("2/8/2021", "en-US"), "2021-02-08T00:00:00.000Z");
  assert.equal(at("2/8/2021", "en-GB"), "2021-08-02T00:00:00.000Z");
  assert.equal(at("2/8/2021", "fr-FR"), "2021-08-02T00:00:00.000Z");
  assert.equal(at("2/8/2021", "en-CA"), undefined);

  // Relative labels are cut to the precision they state.
  assert.equal(at("19 hours ago"), "2026-12-12T17:00:00.000Z");
  assert.equal(at("1 hour ago"), "2026-12-13T11:00:00.000Z");
  assert.equal(at("5 minutes ago"), "2026-12-13T12:29:00.000Z");
  assert.equal(at("1 day ago"), "2026-12-12T00:00:00.000Z");
  assert.equal(at("13 days ago"), "2026-11-30T00:00:00.000Z");
  assert.equal(at("2 weeks ago"), "2026-11-29T00:00:00.000Z");
  assert.equal(at("Vor einem Tag"), "2026-12-12T00:00:00.000Z");
  assert.equal(at("Vor 4 Tagen"), "2026-12-09T00:00:00.000Z");
  assert.equal(at("vor 3 Stunden"), "2026-12-13T09:00:00.000Z");
  assert.equal(at("Vor einer Stunde"), "2026-12-13T11:00:00.000Z");
  assert.equal(at("Vor 1 Woche"), "2026-12-06T00:00:00.000Z");
  assert.equal(at("Vor 2 Wochen"), "2026-11-29T00:00:00.000Z");

  // Too vague, impossible or not a date at all.
  for (const label of [
    undefined,
    "",
    "2 months ago",
    "1 year ago",
    "Vor 3 Monaten",
    "yesterday",
    "Feb 30, 2024",
    "31.02.2024",
    "13/13/2024",
    "0/5/2024",
    "Foo 3, 2024",
    "3. Foo 2024",
    "Jul 23, 1850",
    "2024",
    "12:30",
    "6y",
    "Jul 23, 2025 and a lot more text that is not a date label",
  ]) {
    assert.equal(at(label), undefined, String(label));
  }
});

test("parseBingDate reads every language the app offers", () => {
  const now = Date.UTC(2026, 11, 25, 0, 20);
  const at = (label, market) => parseBingDate(label, { market, now });

  // Italian and Spanish wording as Bing sent it on 2026-12-25.
  assert.equal(at("5 ore fa", "it-IT"), "2026-12-24T19:00:00.000Z");
  assert.equal(at("2 giorni fa", "it-IT"), "2026-12-23T00:00:00.000Z");
  assert.equal(at("1 ora fa", "it-IT"), "2026-12-24T23:00:00.000Z");
  assert.equal(at("un'ora fa", "it-IT"), "2026-12-24T23:00:00.000Z");
  assert.equal(at("1 settimana fa", "it-IT"), "2026-12-18T00:00:00.000Z");
  assert.equal(at("10/12/2026", "it-IT"), "2026-12-10T00:00:00.000Z");
  assert.equal(at("Hace 3 días", "es-ES"), "2026-12-22T00:00:00.000Z");
  assert.equal(at("Hace una hora", "es-ES"), "2026-12-24T23:00:00.000Z");
  assert.equal(at("6 de dic de 2025", "es-ES"), "2025-12-06T00:00:00.000Z");
  assert.equal(at("9 de mar de 2016", "es-ES"), "2016-03-09T00:00:00.000Z");
  assert.equal(at("Il y a 3 heures", "fr-FR"), "2026-12-24T21:00:00.000Z");
  assert.equal(at("il y a un jour", "fr-FR"), "2026-12-24T00:00:00.000Z");
  assert.equal(at("Il y a 2 semaines", "fr-FR"), "2026-12-11T00:00:00.000Z");

  for (const [labels, month] of [
    [["3 janv. 2025", "3 ene 2025", "3 gen 2025"], "01"],
    [["3 févr. 2025", "3 feb 2025"], "02"],
    [["3 avr. 2025", "3 abr 2025", "3 apr 2025"], "04"],
    [["3 mai 2025", "3 may 2025", "3 mag 2025"], "05"],
    [["3 juin 2025", "3 jun 2025", "3 giu 2025"], "06"],
    [["3 juil. 2025", "3 juillet 2025", "3 lug 2025"], "07"],
    [["3 août 2025", "3 ago 2025"], "08"],
    [["3 sept. 2025", "3 de septiembre de 2025", "3 set 2025"], "09"],
    [["3 oct. 2025", "3 ott 2025"], "10"],
    [["3 déc. 2025", "3 dic 2025", "3. Dez. 2025"], "12"],
  ]) {
    for (const label of labels) {
      assert.equal(at(label), `2025-${month}-03T00:00:00.000Z`, label);
    }
  }

  // Finnish "marraskuu" is November; it must not be read as March.
  assert.equal(at("3 marras 2026", "fi-FI"), "2026-11-03T00:00:00.000Z");

  // Too vague, or not enough to tell the month.
  for (const label of [
    "Hace 1 mes",
    "Hace 3 meses",
    "il y a 2 mois",
    "2 mesi fa",
    "2 anni fa",
    "3 jui 2025",
    "31 de feb de 2025",
    "hace mucho",
  ]) {
    assert.equal(at(label), undefined, label);
  }
});

test("long texts are never cut inside an emoji", () => {
  const block = `<li class="b_algo"><h2><a href="https://example.org/">${"a".repeat(398)}🦀🦀</a></h2><div class="b_caption"><p>${"b".repeat(498)}🦀🦀</p></div></li>`;
  const { page } = parseBingWebPage(
    `<ol id="b_results">${block}</ol>`,
    query(),
    { selectors },
    NOW,
  );
  assert.equal(page.results[0].title, `${"a".repeat(398)}…`);
  assert.equal(page.results[0].snippet, `${"b".repeat(498)}…`);
});

test("parseTotalResults", () => {
  assert.equal(parseTotalResults("419,000 results"), 419_000);
  assert.equal(parseTotalResults("11-24 of 1,020,000 results"), 1_020_000);
  assert.equal(parseTotalResults("Ungefähr 1.200.000 Ergebnisse"), 1_200_000);
  assert.equal(parseTotalResults("1 780 résultats"), 1780);
  // Swiss grouping, with either apostrophe.
  assert.equal(parseTotalResults("1’020’000 Ergebnisse"), 1_020_000);
  assert.equal(parseTotalResults("1'020'000 Ergebnisse"), 1_020_000);
  assert.equal(parseTotalResults("7 results"), 7);
  assert.equal(parseTotalResults("results"), undefined);
  assert.equal(parseTotalResults(undefined), undefined);
});

test("bing later pages carry the token of the page links", () => {
  const now = Date.UTC(2026, 11, 13, 8);
  const url = bingSearchUrl(
    query({ page: 3, safeSearch: 2, timeRange: "week" }),
    25,
    now,
    "0123ABCD",
  );

  // The order of Bing's own page links.
  assert.equal(
    url,
    "https://www.bing.com/search?q=rust+programming+language&adlt=strict&filters=ex1%3A%22ez2%22&FPIG=0123ABCD&first=25&FORM=PERE1",
  );
});

test("bing page links give away their token", () => {
  // The fixtures have their tokens zeroed.
  assert.equal(parse("web-rust-page1.html", query()).token, "0");
  assert.equal(parse("web-empty-cold-session.html", query()).token, undefined);
});

// --- Through the aggregator ---------------------------------------------------

function metasearch(responses) {
  const calls = [];
  const search = new MetaSearch({
    engines: [bingEngine],
    selectors: () => selectors,
    resetClient: () => undefined,
    fetch: async (id, request) => {
      calls.push({ id, request });
      const next = responses.shift();
      assert.ok(next, `unexpected request ${request.url}`);
      return typeof next === "string" ? response(next, 200, request.url) : next;
    },
  });

  return { calls, search };
}

test("bing through MetaSearch: one request for an ordinary page", async () => {
  const { calls, search } = metasearch([fixture("web-rust-page1.html")]);
  const result = await search.search(query());

  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.requestCount, 1);
  assert.equal(result.results.length, 10);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.results[0].engines, ["bing"]);
  assert.equal(calls[0].id, "bing");
});

test("bing through MetaSearch: page 2 uses the offset page 1 showed", async () => {
  const { calls, search } = metasearch([
    fixture("web-rust-page1.html"),
    fixture("web-rust-page2.html"),
    fixture("web-rust-page2.html"),
  ]);

  await search.search(query());
  const second = await search.search(query({ page: 2 }));
  // Page 2 said page 3 starts at 25, not at 21.
  await search
    .search(query({ page: 3 }), { bypassCache: true })
    .catch(() => {});

  assert.equal(second.requestCount, 1);
  assert.equal(second.results.length, 6);
  assert.equal(new URL(calls[1].request.url).searchParams.get("first"), "11");
  assert.equal(new URL(calls[2].request.url).searchParams.get("first"), "25");
  assert.equal(new URL(calls[2].request.url).searchParams.get("FORM"), "PERE1");
});

test("bing through MetaSearch: an empty first answer is confirmed once", async () => {
  const { calls, search } = metasearch([
    fixture("web-empty-cold-session.html"),
    fixture("web-rust-page1.html"),
  ]);
  const result = await search.search(query());

  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.requestCount, 2);
  assert.equal(result.results.length, 10);
  // The repeat is the same request, nothing added or changed.
  assert.deepEqual(calls[1].request, calls[0].request);
});

test("bing through MetaSearch: a confirmed empty page is an empty result", async () => {
  const { calls, search } = metasearch([
    fixture("web-empty-cold-session.html"),
    fixture("web-empty-cold-session.html"),
  ]);
  const result = await search.search(query());

  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.engines[0].resultCount, 0);
  assert.deepEqual(result.results, []);
  assert.equal(result.hasMore, false);
  // Exactly one repeat, never a loop.
  assert.equal(calls.length, 2);
});

test("bing through MetaSearch: a wrong page is confirmed once", async () => {
  const q = query({ page: 2, language: undefined });
  const { calls, search } = metasearch([
    fixture("web-rust-page1.html"),
    fixture("web-page2-served-page1.html"),
    fixture("web-rust-page2.html"),
  ]);
  const result = await search.search(q);

  assert.equal(result.requestCount, 3);
  assert.equal(result.results.length, 6);
  assert.equal(
    result.results[0].url,
    "https://doc.rust-lang.org/stable/book/ch00-00-introduction.html",
  );
  // Page 1 first, for the token of its links.
  assert.equal(new URL(calls[0].request.url).searchParams.has("first"), false);
  assert.equal(new URL(calls[1].request.url).searchParams.get("FPIG"), "0");
  assert.equal(calls[2].request.url, calls[1].request.url);
});

test("bing through MetaSearch: a page Bing does not have ends pagination", async () => {
  const q = query({ page: 2, language: undefined });
  const { calls, search } = metasearch([
    fixture("web-rust-page1.html"),
    fixture("web-page2-served-page1.html"),
    fixture("web-page2-served-page1.html"),
  ]);
  const result = await search.search(q);

  // Page 1 results are not passed off as page 2.
  assert.equal(result.engines[0].status, "ok");
  assert.deepEqual(result.results, []);
  assert.equal(result.hasMore, false);
  assert.equal(calls.length, 3);
});

test("bing through MetaSearch: a block on the way to a later page", async () => {
  const { calls, search } = metasearch([response("", 429)]);
  const result = await search.search(query({ page: 2 }));

  assert.equal(result.engines[0].reason, "blocked (rate-limited)");
  assert.equal(calls.length, 1);
});

test("bing through MetaSearch: blocks are reported, not worked around", async () => {
  for (const [first, kind] of [
    [response("", 429), "rate-limited"],
    [response("denied", 403), "forbidden"],
    [
      response('<html><body><div id="b_captcha"></div></body></html>'),
      "captcha",
    ],
  ]) {
    const { calls, search } = metasearch([first]);
    const result = await search.search(query());

    assert.equal(result.engines[0].status, "blocked");
    assert.equal(result.engines[0].reason, `blocked (${kind})`);
    assert.equal(result.allFailed, true);
    // No second attempt of any kind after a block.
    assert.equal(calls.length, 1);
    assert.equal(search.health.snapshot("bing").state, "banned");
  }
});

test("bing through MetaSearch: a block on the confirmation is a block", async () => {
  const { calls, search } = metasearch([
    fixture("web-empty-cold-session.html"),
    response("", 429),
  ]);
  const result = await search.search(query());

  assert.equal(result.engines[0].status, "blocked");
  assert.equal(result.engines[0].reason, "blocked (rate-limited)");
  assert.deepEqual(result.results, []);
  assert.equal(calls.length, 2);
});

test("bing through MetaSearch: unusable markup is a parser error", async () => {
  const { search } = metasearch(["<html><body>maintenance</body></html>"]);
  const result = await search.search(query());

  assert.equal(result.engines[0].status, "parse-error");
  assert.equal(result.allFailed, true);
});

// --- Pages about something else -------------------------------------------------

const ROBLOX_PAGE = [
  "How to get playtesters - Developer Forum",
  "Playtester group - Roblox",
  "Where can I find testers? - Developer Forum",
].map((title, index) => ({
  url: `https://devforum.example/t/${index}`,
  title,
  snippet: "Looking for people to test my game before release.",
}));

test("bing pages that mention none of the words are unrelated", () => {
  for (const text of [
    "potato omelette recipe",
    "how does a refrigerator work",
    "wie funktioniert ein kühlschrank",
    "pasta",
    "where is bali",
    "rtx5090 price",
  ]) {
    assert.equal(queryCoverage(text, ROBLOX_PAGE), 0, text);
    assert.equal(isUnrelatedPage(text, ROBLOX_PAGE), true, text);
  }
});

/** A page of three results with this title. */
const pageAbout = (title, url = "https://a.example/") =>
  [1, 2, 3].map(() => ({ url, title }));

test("bing pages about a single word of the query are unrelated", () => {
  for (const [text, page] of [
    ["best soil for blueberries", pageAbout("Gemeente Best")],
    ["leather boots waterproofing wax", pageAbout("Leather - Wikipedia")],
    ["kids birthday party games indoors", pageAbout("YouTube Kids")],
    // One accidental mention among unrelated results.
    [
      "small kitchen design",
      [...ROBLOX_PAGE, ...ROBLOX_PAGE, ...pageAbout("Graphic design").slice(2)],
    ],
  ]) {
    assert.equal(isUnrelatedPage(text, page), true, text);
    // With a limit of 0, as for videos, one mention keeps the page.
    assert.equal(isUnrelatedPage(text, page, 0), false, text);
  }
});

test("bing pages about the query are kept", () => {
  // Accents, endings, separators and typos do not matter, and neither does
  // the part of a long question that no result repeats.
  for (const [text, page] of [
    ["potato omelette recipe", pageAbout("Omelettes with potatoes")],
    ["kuhlschranke test", pageAbout("Kühlschrank kaufen")],
    ["refridgerator repair", pageAbout("Refrigerator service")],
    ["große straße", pageAbout("Grosse Strassen")],
    ["wikipedia", pageAbout("Free encyclopedia", "https://en.wikipedia.org/")],
    ["where is bali", pageAbout("Bali travel guide")],
    ["should i buy aapl", pageAbout("AAPL stock price")],
    ["rtx5090 price", pageAbout("GeForce RTX 5090")],
    ["tshirt", pageAbout("Buy T-shirts online")],
    ["7eleven", pageAbout("7-Eleven")],
    ["wieviel ml sind 1 cl", pageAbout("Wie viel ml hat ein cl?")],
    ["ısparta", pageAbout("Isparta Belediyesi")],
    ["lodz", pageAbout("Łódź")],
    ["muenchen", pageAbout("Landeshauptstadt München")],
    ["smorrebrod", pageAbout("Smørrebrød")],
    ["brittney speers", pageAbout("Britney Spears")],
    // Pages that compare two things seldom say "difference between".
    [
      "Unterschied zwischen AHV und Pensionskasse",
      pageAbout("AHV und Pension"),
    ],
    ["difference between llama and alpaca", pageAbout("Llamas")],
    [
      "please show me how to fold a fitted sheet without any wrinkles",
      pageAbout("Fold a fitted sheet"),
    ],
  ]) {
    assert.equal(isUnrelatedPage(text, page), false, text);
  }
});

test("bing pages are only judged when that is safe", () => {
  // Too little to go by: few results, short words, numbers or a single word
  // next to one, operators, excluded words, and scripts without spaces.
  assert.equal(isUnrelatedPage("omelette", ROBLOX_PAGE.slice(0, 2)), false);

  for (const text of [
    "",
    "a b c",
    "+41 44 123 45 67",
    "0441234567",
    "1984 book",
    "site:example.org",
    "vpn -omelette",
    "北京天气预报",
    "東京 ラーメン",
    "what is this",
  ]) {
    assert.equal(queryCoverage(text, ROBLOX_PAGE), undefined, text);
    assert.equal(isUnrelatedPage(text, ROBLOX_PAGE), false, text);
  }
});

test("bing images and videos about something else are rejected", () => {
  for (const [engine, name, asked] of [
    [bingImages, "images-red-panda-page1.html", "red panda"],
    [bingVideos, "videos-rust-tutorial-page1.html", "rust tutorial"],
  ]) {
    const html = fixture(name);
    const parsePage = (text) =>
      engine.parse(html, query({ query: text }), context());

    assert.ok(parsePage(asked).results.length > 0, name);
    assert.throws(
      () => parsePage("omelette aux champignons"),
      EngineParseError,
      name,
    );
  }
});

test("bing keeps a page it searched under a corrected spelling", () => {
  const typo = query({ query: "xqzvtp" });
  assert.ok(parse("web-misspelled.html", typo).page.results.length > 0);
  assert.throws(() => parse("web-rust-page1.html", typo), EngineParseError);
});

const formsOf = (calls) =>
  calls.map(({ request }) => new URL(request.url).searchParams.get("form"));

test("bing through MetaSearch: an unrelated page is asked for in other ways", async () => {
  const { calls, search } = metasearch(
    [1, 2, 3].map(() => fixture("web-rust-page1.html")),
  );
  const result = await search.search(query({ query: "potato omelette" }));

  assert.equal(result.engines[0].status, "parse-error");
  assert.deepEqual(result.results, []);
  // Each form once, never a loop.
  assert.deepEqual(formsOf(calls), ["QBRE", null, "QBLH"]);
});

test("bing through MetaSearch: the form that worked is kept", async () => {
  const unrelated = fixture("web-rust-page1.html");
  const related = unrelated.replaceAll("Rust", "Potato omelette");
  const { calls, search } = metasearch([unrelated, related, related]);
  const asked = { query: "potato omelette" };
  const first = await search.search(query(asked));
  const second = await search.search(query({ ...asked, timeRange: "year" }));

  assert.equal(first.engines[0].status, "ok");
  assert.equal(first.requestCount, 2);
  assert.equal(first.results.length, 10);
  assert.equal(second.requestCount, 1);
  assert.deepEqual(formsOf(calls), ["QBRE", null, null]);
});

test("bing through MetaSearch: other ways are not tried after a block", async () => {
  const { calls, search } = metasearch([
    fixture("web-rust-page1.html"),
    response("", 429),
  ]);
  const result = await search.search(query({ query: "potato omelette" }));

  assert.equal(result.engines[0].reason, "blocked (rate-limited)");
  assert.equal(calls.length, 2);
});
