import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ANUBIS_PASS_PATH } from "../src/server/engines/anubis.ts";
import { resetBrowserLaneAvailability } from "../src/server/engines/browser.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { mojeekEngine } from "../src/server/engines/mojeek.ts";
import {
  braveNews,
  duckduckgoNews,
  mojeekNews,
  startpageNews,
} from "../src/server/engines/news.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import { startpageEngine } from "../src/server/engines/startpage.ts";
import {
  EngineBlockedError,
  EngineParseError,
} from "../src/server/engines/types.ts";

// These tests cover the plain HTTP path, whatever the machine has installed.
resetBrowserLaneAvailability(false);

const engines = [duckduckgoNews, braveNews, startpageNews, mojeekNews];
const query = {
  query: "Zürich & climate",
  page: 1,
  language: "de-CH",
  safeSearch: 2,
  timeRange: "week",
};
const article = "https://paper.example/story";
const thumb = "https://paper.example/photo.jpg";
const publishedAt = "2026-12-10T13:05:00.000Z";
const context = (engine) => ({
  session: engine.createSession(),
  selectors: getBundledEngineSelectors(engine.id),
});
const parse = (engine, body, page = 1) =>
  engine.parse(body, { ...query, page }, context(engine));
const response = (url, body, status = 200) => ({
  url,
  body,
  status,
  headers: new Headers(),
});
const fixture = (file) =>
  readFileSync(new URL(`./fixtures/engines/${file}`, import.meta.url), "utf8");

test("DuckDuckGo news warms the query once, then addresses each 30-item page directly", async () => {
  const ctx = context(duckduckgoNews);
  const calls = [];
  const fetch = async (request) => {
    calls.push(new URL(request.url));
    return response(request.url, 'var vqd="4-test-token";');
  };
  const page2 = { ...query, page: 2 };
  await duckduckgoNews.prepare(query, ctx, fetch);
  await duckduckgoNews.prepare(page2, ctx, fetch);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].origin, "https://duckduckgo.com");
  assert.deepEqual(Object.fromEntries(calls[0].searchParams), {
    q: query.query,
    iar: "news",
    ia: "news",
  });
  const first = new URL(duckduckgoNews.buildRequest(query, ctx).url);
  assert.equal(first.pathname, "/news.js");
  assert.deepEqual(Object.fromEntries(first.searchParams), {
    q: query.query,
    l: "ch-de",
    o: "json",
    noamp: "1",
    vqd: "4-test-token",
    p: "1",
    df: "w",
  });
  const second = duckduckgoNews.buildRequest(page2, ctx);
  assert.equal(second.cookies.p, "1");
  assert.equal(new URL(second.url).searchParams.get("s"), "30");
  for (const change of [
    { query: "other" },
    { language: "fr" },
    { safeSearch: 0 },
    { timeRange: "month" },
  ])
    await duckduckgoNews.prepare({ ...query, ...change }, ctx, fetch);
  assert.equal(calls.length, 5);
  await assert.rejects(
    duckduckgoNews.prepare(query, context(duckduckgoNews), async ({ url }) =>
      response(url, "<html></html>"),
    ),
    EngineParseError,
  );
});

test("News requests preserve provider-specific locale, filters and page numbering", async () => {
  const ctx = context(startpageNews);
  let homes = 0;
  const homepage = async ({ url }) => {
    homes++;
    return response(
      url,
      '<form action="/sp/search"><input name="sc" value="test-form"></form>',
    );
  };
  await startpageNews.prepare(query, ctx, homepage);
  await startpageNews.prepare(query, ctx, homepage);
  assert.equal(homes, 1);
  const q = { ...query, page: 3 };
  const sp = startpageNews.buildRequest(q, ctx);
  assert.equal(sp.url, "https://www.startpage.com/sp/search");
  assert.equal(sp.method, "POST");
  assert.equal(sp.form.query, q.query);
  assert.equal(sp.form.cat, "news");
  assert.equal(sp.form.page, "3");
  assert.equal(sp.form.sc, "test-form");
  assert.equal(sp.form.language, "deutsch");
  assert.equal(sp.form.qsr, "de-CH");
  assert.equal(sp.form.qadf, "heavy");
  assert.equal(sp.form.with_date, "w");

  const brave = braveNews.buildRequest(q, context(braveNews));
  const braveUrl = new URL(brave.url);
  assert.equal(
    braveUrl.origin + braveUrl.pathname,
    "https://search.brave.com/news",
  );
  assert.deepEqual(Object.fromEntries(braveUrl.searchParams), {
    q: q.query,
    source: "web",
    tf: "pw",
    offset: "2",
    spellcheck: "0",
  });
  assert.equal(brave.cookies.country, "ch");
  assert.equal(brave.cookies.safesearch, "strict");
  assert.throws(
    () => braveNews.buildRequest({ ...q, page: 11 }, context(braveNews)),
    RangeError,
  );

  const mojeek = mojeekNews.buildRequest(q, context(mojeekNews));
  const url = new URL(mojeek.url);
  assert.equal(url.origin + url.pathname, "https://www.mojeek.com/search");
  assert.equal(url.searchParams.get("fmt"), "news");
  assert.equal(url.searchParams.get("q"), q.query);
  assert.equal(url.searchParams.get("s"), "21");
  assert.equal(url.searchParams.get("safe"), "1");
  assert.match(url.searchParams.get("since"), /^\d{8}$/u);
  assert.deepEqual(mojeek.cookies, { lb: "de", arc: "ch" });
  const plain = { query: "news", page: 1, safeSearch: 0 };
  const first = new URL(
    mojeekNews.buildRequest(plain, context(mojeekNews)).url,
  );
  assert.equal(first.searchParams.has("s"), false);
  assert.equal(first.searchParams.has("since"), false);
  assert.equal(first.searchParams.get("safe"), "0");
  assert.equal(
    braveNews.buildRequest(plain, context(braveNews)).cookies.safesearch,
    "off",
  );
  assert.equal(startpageNews.buildRequest(plain, ctx).form.qadf, "none");
});

test("News requests encode each time range, including moderate safe search", async (t) => {
  const now = Date.parse(publishedAt);
  t.mock.timers.enable({ apis: ["Date"], now });
  for (const [timeRange, abbreviation, days] of [
    ["day", "d", 1],
    ["week", "w", 7],
    ["month", "m", 31],
    ["year", "y", 366],
  ]) {
    const q = { ...query, timeRange, safeSearch: 1 };
    const ctx = context(duckduckgoNews);
    await duckduckgoNews.prepare(q, ctx, async ({ url }) =>
      response(url, 'vqd="4-test"'),
    );
    const duck = new URL(duckduckgoNews.buildRequest(q, ctx).url);
    assert.equal(duck.searchParams.get("df"), abbreviation);
    assert.equal(duck.searchParams.get("p"), "-1");
    const brave = braveNews.buildRequest(q, context(braveNews));
    assert.equal(new URL(brave.url).searchParams.get("tf"), `p${abbreviation}`);
    assert.equal(brave.cookies.safesearch, "moderate");
    const sp = startpageNews.buildRequest(q, context(startpageNews));
    assert.equal(sp.form.with_date, abbreviation);
    assert.equal(sp.form.qadf, "moderate");
    const mj = new URL(mojeekNews.buildRequest(q, context(mojeekNews)).url);
    assert.equal(mj.searchParams.get("safe"), "1");
    const since = new Date(Date.now() - days * 86_400_000);
    assert.equal(
      mj.searchParams.get("since"),
      since.toISOString().slice(0, 10).replaceAll("-", ""),
    );
  }
});

test("DuckDuckGo reads only news items, decodes emphasis, and validates the next offset", () => {
  const story = {
    url: article,
    title: "Floods &amp; <b>rain</b>",
    excerpt: "A <b>storm</b>   report",
    source: "The Paper",
    image: thumb,
    date: Date.parse(publishedAt) / 1000,
  };
  const feed = (next) =>
    JSON.stringify({
      ads: [{ ...story, url: "https://ad.example" }],
      response_type: "news",
      results: [
        null,
        story,
        story,
        { ...story, url: "javascript:void(0)" },
        { ...story, url: "https://user@paper.example/" },
      ],
      next,
    });
  const page = parse(duckduckgoNews, feed("news.js?q=climate&s=30&u=bing"));
  assert.deepEqual(page.results, [
    {
      url: article,
      title: "Floods & rain",
      snippet: "A storm report",
      source: "The Paper",
      thumbnailUrl: thumb,
      publishedAt,
    },
  ]);
  assert.equal(page.hasMore, true);
  for (const next of [
    undefined,
    "/news.js?s=0",
    "https://other.example/news.js?s=30",
  ])
    assert.equal(parse(duckduckgoNews, feed(next)).hasMore, false);
  assert.throws(
    () => parse(duckduckgoNews, '{"results":[],"error":"unavailable"}'),
    EngineParseError,
  );
});

test("Brave reads direct news links only and distinguishes Next from Previous", (t) => {
  t.mock.method(Date, "now", () => Date.parse(publishedAt) + 2 * 3600000);
  const card = `<div class="snippet" data-type="news">
    <div class="result-content"><a class="l1" href="${article}">
    <div class="site-name-content"><span>The Paper</span><span class="age-header"><span>•</span><span>2 hours ago</span></span></div>
    <div class="title">Floods &amp; rain</div></a>
    <div class="description">A <strong>storm</strong> report</div>
    <a class="thumbnail" href="${article}"><img src="${thumb}"></a></div></div>`;
  const next =
    '<div id="pagination-snippet"><a class="icon-end" href="/news?q=rain&amp;offset=1">Next</a></div>';
  const page = parse(
    braveNews,
    [
      card,
      card.replaceAll(article, "/go/v1/opaque"),
      card
        .replace('"news"', '"web"')
        .replaceAll(article, "https://web.example/"),
      card.replace('"news"', '"ad"').replaceAll(article, "https://ad.example/"),
      next,
    ].join(""),
  );
  assert.deepEqual(page.results, [
    {
      url: article,
      title: "Floods & rain",
      snippet: "A storm report",
      source: "The Paper",
      thumbnailUrl: thumb,
      publishedAt,
    },
  ]);
  assert.equal(page.hasMore, true);
  assert.equal(parse(braveNews, card + next, braveNews.maxPage).hasMore, false);
  const last = parse(
    braveNews,
    card.replace("2 hours ago", "December 9, 2026") +
      next.replace("icon-end", "icon-start").replace("Next", "Previous"),
    2,
  );
  assert.equal(last.results[0].publishedAt, "2026-12-09");
  assert.equal(last.hasMore, false);
  assert.throws(
    () => parse(braveNews, card.replaceAll(article, "/go/v1/opaque")),
    EngineParseError,
  );
});

test("Startpage reads the Airfind news feed and links the article itself", () => {
  const wrapped = (target) =>
    `https://api.airfind.com/stats/adrequest/v1?clientid=1&type=click&provider=prg&redirectURL=${encodeURIComponent(target)}&brand=startpage.udog`;
  const item = {
    title: "Final report",
    clickUrl: wrapped("https://sports.example/final?id=7&ref=a"),
    source: "Sports Desk",
    publishTime: "2026-12-11T08:25:00.000Z",
    thumbnailUrl: "/av/proxy-image?piurl=x",
    isSponsored: false,
  };
  const page = parse(
    startpageNews,
    startpageBody([
      { display_type: "news-opera", results: [] },
      {
        display_type: "news-airfind",
        results: [
          item,
          { ...item, clickUrl: wrapped("javascript:alert(1)") },
          { ...item, clickUrl: "https://api.airfind.com/stats/adrequest/v1" },
          {
            ...item,
            clickUrl: wrapped("https://ad.example/"),
            isSponsored: true,
          },
          { ...item, clickUrl: wrapped("https://www.startpage.com/do/x") },
        ],
      },
    ]),
  );

  assert.deepEqual(page.results, [
    {
      url: "https://sports.example/final?id=7&ref=a",
      title: "Final report",
      snippet: undefined,
      source: "Sports Desk",
      thumbnailUrl: "https://www.startpage.com/av/proxy-image?piurl=x",
      publishedAt: "2026-12-11T08:25:00.000Z",
    },
  ]);
});

function startpageBody(mainline, current = 1) {
  const presenter = {
    regions: { mainline },
    pagination: { current, pages: [{ number: 1 }, { number: 2 }] },
  };
  return `React.createElement(UIStartpage.AppSerpNews, ${JSON.stringify({ render: { presenter } })})\n`;
}

test("Startpage reads native news sections, ignores ads and resolves relative thumbnails", () => {
  const item = {
    clickUrl: article,
    title: "<b>Storm</b> report",
    description: "Wind &amp; rain",
    source: "The Paper",
    naturalizedDate: "December 10, 2026",
    thumbnailUrl: "/photo.jpg",
  };
  const sections = [
    {
      display_type: "ads-google-top",
      results: [{ ...item, clickUrl: "https://ad.example/" }],
    },
    {
      display_type: "news-bing",
      results: [
        item,
        { ...item, clickUrl: "https://ad.example/", isSponsored: true },
      ],
    },
    { display_type: "news-brave", results: [item] },
    {
      display_type: "news-opera",
      results: [
        {
          ...item,
          clickUrl: "https://other.example/",
          date: publishedAt,
          thumbnailUrl: "data:bad",
        },
      ],
    },
  ];
  const page = parse(startpageNews, startpageBody(sections));
  assert.equal(page.hasMore, true);
  assert.equal(page.results.length, 2);
  assert.deepEqual(page.results[0], {
    url: article,
    title: "Storm report",
    snippet: "Wind & rain",
    source: "The Paper",
    thumbnailUrl: "https://www.startpage.com/photo.jpg",
    publishedAt: "2026-12-10",
  });
  assert.equal(page.results[1].thumbnailUrl, undefined);
  assert.equal(page.results[1].publishedAt, publishedAt);
  assert.equal(
    parse(startpageNews, startpageBody(sections, 2), 2).hasMore,
    false,
  );
  assert.throws(
    () =>
      parse(
        startpageNews,
        startpageBody([{ display_type: "notice-noresults-blocked" }]),
      ),
    EngineBlockedError,
  );
  assert.throws(
    () =>
      parse(
        startpageNews,
        startpageBody([{ display_type: "notice-noresults-retry" }]),
      ),
    EngineParseError,
  );
});

test("One damaged or sponsored Startpage section does not cost the other stories", () => {
  const item = { clickUrl: article, title: "Storm" };
  const page = parse(
    startpageNews,
    startpageBody([
      { display_type: "news-bing", results: null },
      { display_type: "news-opera", results: [item] },
    ]),
  );
  assert.deepEqual(
    page.results.map((r) => r.url),
    [article],
  );
  // Nothing but ads is an empty page; nothing but damage is a failure.
  assert.deepEqual(
    parse(
      startpageNews,
      startpageBody([
        {
          display_type: "news-airfind",
          results: [{ ...item, isSponsored: true }],
        },
      ]),
    ),
    { results: [], suggestions: [], hasMore: false },
  );
  assert.throws(
    () =>
      parse(
        startpageNews,
        startpageBody([{ display_type: "news-bing", results: null }]),
      ),
    EngineParseError,
  );
});

test("News times without a zone keep their calendar day on every server", (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const date = (value) =>
    parse(
      startpageNews,
      startpageBody([
        {
          display_type: "news-bing",
          results: [{ clickUrl: article, title: "Storm", date: value }],
        },
      ]),
    ).results[0].publishedAt;
  for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
    process.env.TZ = tz;
    for (const time of ["00:30:00", "23:30:00", "23:30:00.000"])
      for (const separator of ["T", " "])
        assert.equal(
          date(`2026-12-10${separator}${time}`)?.slice(0, 10),
          "2026-12-10",
          `${separator}${time} in ${tz}`,
        );
    // A stated zone is an exact instant.
    assert.equal(date("2026-12-10T23:30:00-08:00"), "2026-12-11T07:30:00.000Z");
  }
});

test("Mojeek extracts news articles without promoting web, navigation or unsafe links", () => {
  const card = `<article><h2><a href="${article}">Wind &amp; rain</a></h2>
    <p class="i"><span class="src">The Paper</span> <time datetime="${publishedAt}">Today</time></p>
    <p class="s">A <b>storm</b> report</p><figure><img data-src="/photo.jpg"></figure></article>`;
  const body = `<ul class="results-standard"><li><h2><a href="https://web.example/">Web</a></h2></li></ul>
    <div class="results news-results"><section class="news-search-result">
    ${card}${card.replace(article, "/search?q=next")}${card.replace(article, "javascript:bad")}</section></div>
    <div class="pagination"><a href="/search?fmt=news&amp;s=11">Next</a></div>`;
  const page = parse(mojeekNews, body);
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.results, [
    {
      url: article,
      title: "Wind & rain",
      snippet: "A storm report",
      source: "The Paper",
      thumbnailUrl: "https://www.mojeek.com/photo.jpg",
      publishedAt,
    },
  ]);
});

test("Only explicit no-news responses count as successful empty pages", () => {
  const cases = [
    [
      duckduckgoNews,
      '{"results":[]}',
      '{"results":[{"url":"javascript:bad","title":"Oops"}]}',
    ],
    [
      braveNews,
      '<div id="bad-results-info-banner"></div>',
      '<div class="snippet" data-type="news"></div>',
    ],
    [
      startpageNews,
      startpageBody([{ display_type: "notice-noresults-empty" }]),
      startpageBody([{ display_type: "news-bing", results: [null] }]),
    ],
    [
      mojeekNews,
      '<div class="no-results"></div>',
      '<div class="news-results"><article></article></div>',
    ],
  ];
  for (const [engine, empty, broken] of cases) {
    assert.deepEqual(parse(engine, empty), {
      results: [],
      suggestions: [],
      hasMore: false,
    });
    for (const bad of ["<main>changed layout</main>", broken])
      assert.throws(() => parse(engine, bad), EngineParseError);
    for (const [status, kind] of [
      [429, "rate-limited"],
      [403, "forbidden"],
    ])
      assert.equal(
        engine.detectBlock(
          response("https://example.org/", "", status),
          context(engine),
        ).kind,
        kind,
      );
  }
});

test("Challenges stop each news provider after one request, including warm-ups", async () => {
  const blocks = {
    duckduckgo: fixture("duckduckgo/challenge-202.html"),
    brave: fixture("brave/captcha-429.html"),
    startpage: fixture("startpage/anubis-challenge.html"),
    mojeek: fixture("mojeek/altcha-challenge.html"),
  };
  const calls = [];
  const registry = new MetaSearch({
    engines,
    resetClient: () => {},
    log: () => {},
    fetch: async (id, request) => {
      calls.push(id);
      return response(request.url, blocks[id], id === "duckduckgo" ? 202 : 200);
    },
  });
  const result = await registry.search(query);
  // Brave, Startpage and Mojeek make one attempt at their proof-of-work (the
  // challenge here never clears) and never retry the search itself.
  assert.deepEqual(calls.sort(), [
    "brave",
    "brave",
    "duckduckgo",
    "mojeek",
    "mojeek",
    "startpage",
    "startpage",
  ]);
  assert.equal(result.allFailed, true);
  assert.equal(result.results.length, 0);
  for (const run of result.engines)
    assert.equal(run.reason, "blocked (captcha)", run.engine);
  assert.equal(duckduckgoNews.clearChallenge, undefined);
  for (const engine of [duckduckgoNews, braveNews])
    assert.equal(engine.resolve, undefined);
  assert.equal(startpageNews.prepare, startpageEngine.prepare);
  assert.equal(startpageNews.clearChallenge, startpageEngine.clearChallenge);
  assert.equal(mojeekNews.clearChallenge, mojeekEngine.clearChallenge);
});

test("Startpage news solves an Anubis challenge on the news request and retries it", async () => {
  // The real challenge with a difficulty low enough for unit tests.
  const challenge = fixture("startpage/anubis-challenge.html").replaceAll(
    '"difficulty":6',
    '"difficulty":2',
  );
  const news = startpageBody([
    {
      display_type: "news-bing",
      results: [{ clickUrl: article, title: "Storm", source: "The Paper" }],
    },
  ]);
  const calls = [];
  let searches = 0;
  const registry = new MetaSearch({
    engines: [startpageNews],
    resetClient: () => {},
    log: () => {},
    fetch: async (_id, request) => {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.pathname}`);
      // An accepted solution redirects back to the challenged page.
      if (url.pathname === ANUBIS_PASS_PATH)
        return response("https://www.startpage.com/sp/search", news);
      if (request.method === "GET")
        return response(request.url, '<input name="sc" value="test">');
      searches += 1;
      return response(request.url, searches === 1 ? challenge : news);
    },
  });
  const result = await registry.search(query);
  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.results[0].url, article);
  assert.deepEqual(calls, [
    "GET /",
    "POST /sp/search",
    `GET ${ANUBIS_PASS_PATH}`,
    "POST /sp/search",
  ]);
});

test("Mojeek news solves the ALTCHA page on the news feed and retries it", async () => {
  const card = `<article><h2><a href="${article}">Wind &amp; rain</a></h2>
    <p class="s">A storm report</p></article>`;
  const news = `<div class="results news-results"><section class="news-search-result">${card}</section></div>`;
  const calls = [];
  let verified = false;
  const registry = new MetaSearch({
    engines: [mojeekNews],
    resetClient: () => {},
    log: () => {},
    fetch: async (_id, request) => {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.pathname}`);
      if (url.pathname === "/captcha/challenge")
        return response(request.url, fixture("mojeek/captcha-challenge.json"));
      if (url.pathname === "/captcha/verify") {
        verified = true;
        return response(request.url, '{"ok":true,"verified":true}');
      }
      assert.equal(url.searchParams.get("fmt"), "news");
      return response(
        request.url,
        verified ? news : fixture("mojeek/altcha-challenge.html"),
      );
    },
  });
  const result = await registry.search(query);
  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.results[0].url, article);
  assert.deepEqual(calls, [
    "GET /search",
    "GET /captcha/challenge",
    "POST /captcha/verify",
    "GET /search",
  ]);
});

test("A partial news search merges article metadata and advances only providers with another page", async () => {
  const calls = [];
  const registry = new MetaSearch({
    engines,
    resetClient: () => {},
    fetch: async (id, request) => {
      const url = new URL(request.url);
      calls.push(url.hostname + url.pathname);
      if (id === "mojeek") return response(request.url, "", 429);
      if (id === "brave")
        return response(request.url, '<div class="fallback-snippet"></div>');
      if (id === "startpage") {
        if (request.method === "GET")
          return response(request.url, '<input name="sc" value="test">');
        return response(
          request.url,
          startpageBody(
            [
              {
                display_type: "news-bing",
                results: [
                  { clickUrl: article, title: "Storm", thumbnailUrl: thumb },
                ],
              },
            ],
            2,
          ),
        );
      }
      if (url.pathname === "/") return response(request.url, 'vqd="4-test"');
      if (url.searchParams.has("s"))
        return response(request.url, '{"results":[]}');
      return response(
        request.url,
        JSON.stringify({
          results: [{ url: article, title: "Storm", source: "The Paper" }],
          next: "/news.js?s=30",
        }),
      );
    },
  });
  const first = await registry.search(query);
  assert.equal(first.allFailed, false);
  assert.deepEqual(first.nextEngines, ["duckduckgo"]);
  assert.equal(first.results.length, 1);
  assert.equal(first.results[0].source, "The Paper");
  assert.equal(first.results[0].thumbnailUrl, thumb);
  assert.equal(first.results[0].imageUrl, undefined);
  assert.equal(
    first.engines.find((e) => e.engine === "mojeek").status,
    "blocked",
  );
  assert.equal(calls.length, 6);
  const last = await registry.search(
    { ...query, page: 2 },
    { engines: first.nextEngines },
  );
  assert.equal(last.hasMore, false);
  assert.deepEqual(calls.slice(6), ["duckduckgo.com/news.js"]);
});
