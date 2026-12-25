import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  bingImages,
  bingNews,
  bingVideos,
} from "../src/server/engines/bing.ts";
import {
  BING_NEWS_MAX_PAGE,
  normalizeBingDuration,
  parseBingImages,
  parseBingNews,
  parseBingVideos,
  parseBingViews,
} from "../src/server/engines/bing-verticals.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { parseEngineSelectors } from "../src/server/engines/selectors.ts";
import { EngineParseError } from "../src/server/engines/types.ts";

// Fixtures are live responses from 2026-12-13 (see engines-bing.test.mjs for
// how they were captured and reduced):
// - images-red-panda-page1/2: "red panda", en-US, strict, first=1 and 36
// - videos-rust-tutorial-page1/2: "rust programming tutorial", en-US,
//   first=1 and 31 (the offset page 1 named)
// - videos-de-rust-week: "rust programmieren tutorial", de-DE, past week
// - news-rust-page1/2: "rust programming language", en-US, first=1 and 11
// - news-de-bundesregierung-week: "Bundesregierung", de-DE, past 7 days

const selectors = parseEngineSelectors(
  "bing",
  JSON.parse(
    readFileSync(
      new URL("../src/server/engines/config/bing.json", import.meta.url),
      "utf8",
    ),
  ),
);
const NOW = Date.UTC(2026, 11, 13, 12);
const ctx = { selectors };

function fixture(name) {
  return readFileSync(
    new URL(`./fixtures/engines/bing/${name}`, import.meta.url),
    "utf8",
  );
}

function query(overrides = {}) {
  return {
    query: "red panda",
    page: 1,
    safeSearch: 1,
    language: "en-US",
    ...overrides,
  };
}

function context(engine) {
  return { session: engine.createSession(), selectors };
}

function requestOf(engine, overrides, engineContext = context(engine)) {
  const request = engine.buildRequest(query(overrides), engineContext);
  return { request, url: new URL(request.url) };
}

function response(body, status = 200, url = "https://www.bing.com/x") {
  return { status, url, headers: new Headers(), body };
}

function assertWebUrl(value, label) {
  const url = new URL(value);
  assert.match(url.protocol, /^https?:$/u, label);
  assert.equal(url.username + url.password, "", label);
}

// --- Images ---------------------------------------------------------------------

test("bing images snapshots", (t) => {
  t.assert.snapshot(
    parseBingImages(
      fixture("images-red-panda-page1.html"),
      query({ safeSearch: 2 }),
      ctx,
    ),
  );
  t.assert.snapshot(
    parseBingImages(
      fixture("images-red-panda-page2.html"),
      query({ safeSearch: 2, page: 2 }),
      ctx,
    ),
  );
});

test("bing images keep source page, original and preview apart", () => {
  for (const [file, q] of [
    ["images-red-panda-page1.html", query()],
    ["images-red-panda-page2.html", query({ page: 2 })],
  ]) {
    const { page } = parseBingImages(fixture(file), q, ctx);
    const { results } = page;

    assert.ok(results.length >= 30, `${file}: ${results.length} results`);
    assert.equal(page.hasMore, true);
    assert.deepEqual(page.suggestions, []);
    assert.equal(
      new Set(results.map((r) => r.imageUrl)).size,
      results.length,
      "duplicate originals",
    );

    for (const result of results) {
      assertWebUrl(result.url, "source page");
      assertWebUrl(result.imageUrl, "original");
      assertWebUrl(result.thumbnailUrl, "preview");
      assert.notEqual(result.url, result.imageUrl);
      assert.match(
        new URL(result.thumbnailUrl).hostname,
        /(^|\.)bing\.(com|net)$/u,
      );
      assert.ok(result.title.trim().length > 0);
      assert.doesNotMatch(result.title, /[-]/u);
      assert.match(result.resolution, /^[1-9]\d* × [1-9]\d*$/u);
      assert.deepEqual(Object.keys(result).sort(), [
        "imageUrl",
        "resolution",
        "thumbnailUrl",
        "title",
        "url",
      ]);
    }
  }
});

test("bing images read the result grid only, not related strips", () => {
  const html = fixture("images-red-panda-page1.html");
  const { page } = parseBingImages(html, query(), ctx);

  // The response holds more cards than results: the extra ones sit in
  // "related searches" strips after the main grid.
  assert.ok((html.match(/class="iusc"/gu) ?? []).length > 35);
  assert.equal(page.results.length, 35);
  assert.deepEqual(page.results[1], {
    url: "https://www.vecteezy.com/photo/14028756-red-panda-on-tree",
    imageUrl:
      "https://static.vecteezy.com/system/resources/previews/014/028/756/large_2x/red-panda-on-tree-free-photo.jpg",
    title: "Red panda on tree 14028756 Stock Photo at Vecteezy",
    thumbnailUrl:
      "https://ts1.mm.bing.net/th?id=OIP.5hOlsmnXdWPWdNVef-1luQHaFj&pid=15.1",
    resolution: "2613 × 1960",
  });
});

test("bing images strict mode drops previews Bing rates as explicit", () => {
  const html = fixture("images-red-panda-page1.html");
  const moderate = parseBingImages(html, query({ safeSearch: 1 }), ctx).page;
  const strict = parseBingImages(html, query({ safeSearch: 2 }), ctx).page;
  const flagged = (r) =>
    /explicit\.bing\.net$/u.test(new URL(r.thumbnailUrl).hostname);

  assert.equal(moderate.results.filter(flagged).length, 1);
  assert.equal(strict.results.filter(flagged).length, 0);
  assert.equal(strict.results.length, moderate.results.length - 1);
  assert.equal(
    parseBingImages(html, query({ safeSearch: 0 }), ctx).page.results.length,
    35,
  );
});

test("bing images take the next offset from Bing", () => {
  const first = parseBingImages(
    fixture("images-red-panda-page1.html"),
    query(),
    ctx,
  );
  const second = parseBingImages(
    fixture("images-red-panda-page2.html"),
    query({ page: 2 }),
    ctx,
  );

  assert.equal(first.nextFirst, 36);
  // 34 new cards after offset 36: the third batch starts at 70, not 71.
  assert.equal(second.nextFirst, 70);

  const engineContext = context(bingImages);
  assert.equal(
    requestOf(bingImages, { page: 3 }, engineContext).url.searchParams.get(
      "first",
    ),
    "71",
  );
  bingImages.updateSession(
    response(fixture("images-red-panda-page2.html")),
    query({ page: 2 }),
    engineContext,
  );
  assert.equal(
    requestOf(bingImages, { page: 3 }, engineContext).url.searchParams.get(
      "first",
    ),
    "70",
  );
  // Learned for this query only.
  assert.equal(
    requestOf(
      bingImages,
      { page: 3, query: "blue whale" },
      engineContext,
    ).url.searchParams.get("first"),
    "71",
  );
});

test("bing images request", () => {
  const { request, url } = requestOf(bingImages, {});

  assert.equal(request.method, "GET");
  assert.equal(url.origin + url.pathname, "https://www.bing.com/images/async");
  assert.equal(url.searchParams.get("q"), "red panda");
  assert.equal(url.searchParams.get("async"), "1");
  assert.equal(url.searchParams.get("first"), "1");
  assert.equal(url.searchParams.get("count"), "35");
  assert.equal(url.searchParams.get("adlt"), "moderate");
  assert.equal(url.searchParams.has("qft"), false);
  assert.equal(url.searchParams.has("mkt"), false);
  assert.deepEqual(request.cookies, {
    _EDGE_CD: "m=en-US&u=en",
    _EDGE_S: "mkt=en-US&ui=en",
  });
  assert.equal(request.headers, undefined);

  const param = (overrides, name) =>
    requestOf(bingImages, overrides).url.searchParams.get(name);

  assert.equal(param({ page: 2 }, "first"), "36");
  assert.equal(param({ safeSearch: 0 }, "adlt"), "off");
  assert.equal(param({ safeSearch: 2 }, "adlt"), "strict");
  assert.equal(param({ timeRange: "day" }, "qft"), "+filterui:age-lt1440");
  assert.equal(param({ timeRange: "week" }, "qft"), "+filterui:age-lt10080");
  assert.equal(param({ timeRange: "month" }, "qft"), "+filterui:age-lt44640");
  assert.equal(param({ timeRange: "year" }, "qft"), "+filterui:age-lt525600");
  assert.equal(
    requestOf(bingImages, { language: undefined }).request.cookies,
    undefined,
  );
  assert.deepEqual(requestOf(bingImages, { language: "de" }).request.cookies, {
    _EDGE_CD: "m=de-DE&u=de",
    _EDGE_S: "mkt=de-DE&ui=de",
  });
});

test("bing images drop unusable cards and tell empty from broken", () => {
  const card = (m, href = "/images/search?exph=90&expw=120") =>
    `<li><a class="iusc" m='${JSON.stringify(m)}' href="${href}"></a></li>`;
  const grid = (cards) =>
    `<div id="mmComponent_images_1" class="dgControl" data-nexturl="/images/async?q=x&amp;first=36&amp;count=35"><ul>${cards}</ul></div>`;
  const good = {
    purl: "https://example.org/article",
    murl: "https://example.org/cover.jpg",
    turl: "https://ts1.mm.bing.net/th?id=1",
    t: "Fable cover",
  };
  const { page } = parseBingImages(
    grid(
      [
        card(good),
        // Same original again.
        card({ ...good, purl: "https://example.org/other" }),
        card({ ...good, murl: "javascript:alert(1)" }),
        card({ ...good, murl: "data:image/png;base64,AAAA" }),
        card({ ...good, purl: "/relative", murl: "https://example.org/2.jpg" }),
        card({ ...good, murl: "https://user:pw@example.org/3.jpg" }),
        card({ murl: "https://example.org/4.jpg" }),
        '<li><a class="iusc" m="{not json" href="/x"></a></li>',
        '<li><a class="iusc" m="[1,2]" href="/x"></a></li>',
        card(
          {
            purl: "https://example.org/untitled",
            murl: "https://example.org/5.jpg",
            turl: "javascript:void(0)",
          },
          "/images/search?exph=0&expw=abc",
        ),
      ].join(""),
    ),
    query(),
    ctx,
  );

  assert.deepEqual(page.results, [
    {
      url: "https://example.org/article",
      imageUrl: "https://example.org/cover.jpg",
      title: "Fable cover",
      thumbnailUrl: "https://ts1.mm.bing.net/th?id=1",
      resolution: "120 × 90",
    },
    // No title: the source host. No valid preview or size: left out.
    {
      url: "https://example.org/untitled",
      imageUrl: "https://example.org/5.jpg",
      title: "example.org",
    },
  ]);
  assert.equal(page.hasMore, true);

  // An empty grid and an empty body are honest empty results.
  for (const html of [
    '<div id="mmComponent_images_1" class="dgControl"></div>',
    "",
    "  \n",
  ]) {
    assert.deepEqual(parseBingImages(html, query(), ctx).page, {
      results: [],
      suggestions: [],
      hasMore: false,
    });
  }

  // Cards that all fail to parse, or markup without a grid, are not.
  for (const html of [
    grid('<li><a class="iusc" m="{}" href="/x"></a></li>'),
    "<html><body><p>Something else</p></body></html>",
    fixture("web-rust-page1.html"),
  ]) {
    assert.throws(
      () => bingImages.parse(html, query(), context(bingImages)),
      EngineParseError,
    );
  }

  // Without a next link there is no further page.
  assert.equal(
    parseBingImages(
      `<div class="dgControl"><ul>${card(good)}</ul></div>`,
      query(),
      ctx,
    ).page.hasMore,
    false,
  );
});

// --- Videos ---------------------------------------------------------------------

const videoQuery = (overrides = {}) =>
  query({ query: "rust programming tutorial", ...overrides });

test("bing videos snapshots", (t) => {
  for (const [file, q] of [
    ["videos-rust-tutorial-page1.html", videoQuery()],
    ["videos-rust-tutorial-page2.html", videoQuery({ page: 2 })],
    [
      "videos-de-rust-week.html",
      videoQuery({
        query: "rust programmieren tutorial",
        language: "de-DE",
        timeRange: "week",
      }),
    ],
  ]) {
    t.assert.snapshot(parseBingVideos(fixture(file), q, ctx, NOW));
  }
});

test("bing videos carry validated metadata only", () => {
  for (const [file, q, min] of [
    ["videos-rust-tutorial-page1.html", videoQuery(), 30],
    ["videos-rust-tutorial-page2.html", videoQuery({ page: 2 }), 35],
    ["videos-de-rust-week.html", videoQuery({ language: "de-DE" }), 29],
  ]) {
    const { page } = parseBingVideos(fixture(file), q, ctx, NOW);
    const { results } = page;

    assert.equal(results.length, min, file);
    assert.equal(page.hasMore, true);
    assert.equal(new Set(results.map((r) => r.url)).size, results.length);

    for (const result of results) {
      assertWebUrl(result.url, "video page");
      // The video's own page, never Bing's viewer.
      assert.doesNotMatch(new URL(result.url).hostname, /(^|\.)bing\.com$/u);
      assertWebUrl(result.thumbnailUrl, "thumbnail");
      assert.ok(result.title.trim().length > 0);
      assert.equal(result.imageUrl, undefined);
      assert.match(result.source, /^(YouTube|TikTok)$/u);
      assert.ok(result.author.length > 0);
      assert.match(result.duration ?? "1:00", /^(\d{1,3}:)?\d{1,2}:\d{2}$/u);
      assert.match(result.views ?? "1", /^\d+$/u);
      assert.match(
        result.publishedAt ?? "2026-01-01T00:00:00.000Z",
        /^\d{4}-\d\d-\d\dT00:00:00\.000Z$/u,
      );
      assert.deepEqual(
        Object.keys(result).filter(
          (key) =>
            ![
              "url",
              "title",
              "thumbnailUrl",
              "publishedAt",
              "author",
              "duration",
              "source",
              "views",
            ].includes(key),
        ),
        [],
      );
    }

    const withDuration = results.filter((r) => r.duration).length;
    assert.ok(withDuration >= results.length - 1, `${file}: durations`);
  }
});

test("bing videos first card and metadata rules", () => {
  const { page } = parseBingVideos(
    fixture("videos-rust-tutorial-page1.html"),
    videoQuery(),
    ctx,
    NOW,
  );

  assert.deepEqual(page.results[0], {
    url: "https://www.youtube.com/watch?v=BpPEoZW5IiY",
    title: "Learn Rust Programming - Complete Course 🦀",
    thumbnailUrl:
      "https://th.bing.com/th/id/OVP.X9INETUn2tEG8KJL2Wrl3QHgFo?w=354&h=199&c=7&rs=1&qlt=70&o=7&pid=2.1&rm=3",
    publishedAt: "2023-06-08T00:00:00.000Z",
    author: "freeCodeCamp.org",
    duration: "13:59:10",
    source: "YouTube",
    // Bing shows "1.4M views"; no exacter number exists.
    views: "1400000",
  });
  // "2 months ago" and coarser labels are too vague for a date.
  assert.ok(page.results.filter((r) => r.publishedAt).length < 30);
  assert.ok(page.results.every((r) => r.views));
});

test("bing videos read German labels", () => {
  const { page } = parseBingVideos(
    fixture("videos-de-rust-week.html"),
    videoQuery({ language: "de-DE", timeRange: "week" }),
    ctx,
    NOW,
  );

  // "15 Aufrufe", "Vor 1 Woche"
  assert.equal(page.results[0].views, "15");
  assert.equal(page.results[0].publishedAt, "2026-12-06T00:00:00.000Z");
  // "Vor 3 Tagen"; this card shows no view count.
  assert.equal(page.results[1].publishedAt, "2026-12-10T00:00:00.000Z");
  assert.equal(page.results[1].views, undefined);
  // Captured with the past-week filter.
  for (const result of page.results) {
    assert.ok(result.publishedAt >= "2026-12-06", result.publishedAt);
  }
});

test("bing videos leave out cards Bing flags as adult unless filtering is off", () => {
  const html = fixture("videos-rust-tutorial-page1.html").replace(
    "&quot;IsAdultThumb&quot;:false",
    "&quot;IsAdultThumb&quot;:true",
  );
  const count = (safeSearch) =>
    parseBingVideos(html, videoQuery({ safeSearch }), ctx, NOW).page.results
      .length;

  assert.equal(count(0), 30);
  assert.equal(count(1), 29);
  assert.equal(count(2), 29);

  // A batch filtered away entirely is an empty page, not a parser error.
  const all = fixture("videos-rust-tutorial-page1.html").replaceAll(
    "&quot;IsAdultThumb&quot;:false",
    "&quot;IsAdultThumb&quot;:true",
  );
  assert.deepEqual(parseBingVideos(all, videoQuery(), ctx, NOW).page, {
    results: [],
    suggestions: [],
    hasMore: false,
  });
});

test("bing videos take the next offset from the batch", () => {
  assert.equal(
    parseBingVideos(
      fixture("videos-rust-tutorial-page1.html"),
      videoQuery(),
      ctx,
      NOW,
    ).nextFirst,
    31,
  );
  assert.equal(
    parseBingVideos(
      fixture("videos-rust-tutorial-page2.html"),
      videoQuery({ page: 2 }),
      ctx,
      NOW,
    ).nextFirst,
    66,
  );

  const engineContext = context(bingVideos);
  const first = (page) =>
    requestOf(
      bingVideos,
      { query: "rust programming tutorial", page },
      engineContext,
    ).url.searchParams.get("first");

  // Cold: Bing's usual batch of 30.
  assert.equal(first(2), "31");
  assert.equal(first(3), "61");
  bingVideos.updateSession(
    response(fixture("videos-rust-tutorial-page2.html")),
    videoQuery({ page: 2 }),
    engineContext,
  );
  assert.equal(first(3), "66");
});

test("bing videos request", () => {
  const { request, url } = requestOf(bingVideos, {});

  assert.equal(request.method, "GET");
  assert.equal(
    url.origin + url.pathname,
    "https://www.bing.com/videos/asyncv2",
  );
  assert.equal(url.searchParams.get("q"), "red panda");
  assert.equal(url.searchParams.get("async"), "content");
  assert.equal(url.searchParams.get("first"), "1");
  assert.equal(url.searchParams.get("count"), "35");
  assert.equal(url.searchParams.get("adlt"), "moderate");
  assert.equal(url.searchParams.has("qft"), false);
  assert.equal(url.searchParams.has("form"), false);
  assert.deepEqual(request.cookies, {
    _EDGE_CD: "m=en-US&u=en",
    _EDGE_S: "mkt=en-US&ui=en",
  });

  const param = (overrides, name) =>
    requestOf(bingVideos, overrides).url.searchParams.get(name);

  assert.equal(param({ safeSearch: 2 }, "adlt"), "strict");
  assert.equal(param({ timeRange: "day" }, "qft"), "+filterui:videoage-lt1440");
  assert.equal(
    param({ timeRange: "week" }, "qft"),
    "+filterui:videoage-lt10080",
  );
  assert.equal(
    param({ timeRange: "month" }, "qft"),
    "+filterui:videoage-lt44640",
  );
  assert.equal(
    param({ timeRange: "year" }, "qft"),
    "+filterui:videoage-lt525600",
  );
  assert.equal(param({ timeRange: "week" }, "form"), "VRFLTR");
});

test("bing videos drop unusable cards and tell empty from broken", () => {
  const card = (mmeta, inner = "") =>
    `<div class="mc_vtvc" mmeta='${JSON.stringify(mmeta)}'>${inner}</div>`;
  const meta = (views, date, channel) =>
    `<div class="mc_vtvc_title" title="A video"></div><div class="mc_vtvc_meta_row"><span class="meta_vc_content">${views}</span><span class="meta_pd_content">${date}</span></div><div class="mc_vtvc_meta_row"><span>Vimeo</span><span class="mc_vtvc_meta_row_channel">${channel}</span></div><div class="mc_bc_rc items">99:99</div>`;
  const html = `<div class="dg_b" beg="0" end="4">${[
    card(
      { pgurl: "https://vimeo.com/1", turl: "javascript:void(0)" },
      meta("lots of views", "someday", "Channel"),
    ),
    // Same video again.
    card({ murl: "https://vimeo.com/1" }, meta("1 view", "1 day ago", "C")),
    card({ murl: "javascript:alert(1)" }, meta("1 view", "1 day ago", "C")),
    card({ murl: "/videos/riverview/x" }, meta("1 view", "1 day ago", "C")),
    // No title.
    card({ murl: "https://vimeo.com/2" }),
    '<div class="mc_vtvc" mmeta="{broken"></div>',
  ].join("")}</div>`;
  const parsed = parseBingVideos(html, videoQuery(), ctx, NOW);

  // Unreadable views, date, duration and thumbnail are left out.
  assert.deepEqual(parsed.page.results, [
    {
      url: "https://vimeo.com/1",
      title: "A video",
      author: "Channel",
      source: "Vimeo",
    },
  ]);
  assert.equal(parsed.nextFirst, 6);

  for (const empty of ['<div class="dg_b" beg="0" end="-1"></div>', "", " "]) {
    const result = parseBingVideos(empty, videoQuery(), ctx, NOW);
    assert.deepEqual(result.page, {
      results: [],
      suggestions: [],
      hasMore: false,
    });
    assert.equal(result.nextFirst, undefined);
  }

  for (const broken of [
    '<div class="dg_b" end="0"><div class="mc_vtvc" mmeta="{}"></div></div>',
    "<html><body><p>Something else</p></body></html>",
    fixture("news-rust-page1.html"),
  ]) {
    assert.throws(
      () => bingVideos.parse(broken, videoQuery(), context(bingVideos)),
      EngineParseError,
    );
  }
});

test("normalizeBingDuration", () => {
  assert.equal(normalizeBingDuration("13:59:10"), "13:59:10");
  assert.equal(normalizeBingDuration("3:05:04"), "3:05:04");
  assert.equal(normalizeBingDuration("01:09:13"), "1:09:13");
  assert.equal(normalizeBingDuration("43:48"), "43:48");
  assert.equal(normalizeBingDuration("0:09"), "0:09");
  assert.equal(normalizeBingDuration("00:46"), "0:46");
  assert.equal(normalizeBingDuration(" 7:22 "), "7:22");
  assert.equal(normalizeBingDuration("75:10"), "75:10");

  for (const value of [
    undefined,
    null,
    442,
    "",
    "0:00",
    "00:00:00",
    "1:75",
    "1:99:10",
    "7",
    "7:2",
    "1:2:3:4",
    "LIVE",
    "PT1H2M",
    "<b>1:00</b>",
  ]) {
    assert.equal(normalizeBingDuration(value), undefined, String(value));
  }
});

test("parseBingViews", () => {
  assert.equal(parseBingViews("761 views"), "761");
  assert.equal(parseBingViews("1 view"), "1");
  assert.equal(parseBingViews("1,234 views"), "1234");
  assert.equal(parseBingViews("15 Aufrufe"), "15");
  assert.equal(parseBingViews("1.234 Aufrufe"), "1234");
  assert.equal(parseBingViews("12 345 vues"), "12345");
  // Bing's English short form, to the precision shown.
  assert.equal(parseBingViews("1.4M views"), "1400000");
  assert.equal(parseBingViews("733.3K views"), "733300");
  assert.equal(parseBingViews("4K views"), "4000");
  assert.equal(parseBingViews("2.15B views"), "2150000000");
  // The short forms Bing uses in Spanish and German.
  assert.equal(parseBingViews("1,3K visualizaciones"), "1300");
  assert.equal(parseBingViews("6K visualizaciones"), "6000");
  assert.equal(parseBingViews("1,4M visualizaciones"), "1400000");
  assert.equal(parseBingViews("5,7Tsd. Aufrufe"), "5700");
  assert.equal(parseBingViews("35Tsd. Aufrufe"), "35000");
  assert.equal(parseBingViews("1’234 Aufrufe"), "1234");

  for (const label of [
    undefined,
    "",
    "views",
    "1,4 Mio. Aufrufe",
    "1.4 Mio. Aufrufe",
    "1.4M",
    "1.4X views",
    "1.234K views",
    "1,3K",
    // Turkish "B" is a thousand, not a billion.
    "1,3B görüntüleme",
    "-5 views",
    "1.5 views",
    "12,34 views",
    "many views",
    "99999999999999999999 views",
  ]) {
    assert.equal(parseBingViews(label), undefined, String(label));
  }
});

// --- News -----------------------------------------------------------------------

const newsQuery = (overrides = {}) =>
  query({ query: "rust programming language", ...overrides });

test("bing news snapshots", (t) => {
  for (const [file, q] of [
    ["news-rust-page1.html", newsQuery()],
    ["news-rust-page2.html", newsQuery({ page: 2 })],
    [
      "news-de-bundesregierung-week.html",
      newsQuery({
        query: "Bundesregierung",
        language: "de-DE",
        timeRange: "week",
      }),
    ],
  ]) {
    t.assert.snapshot(parseBingNews(fixture(file), q, ctx, NOW));
  }
});

test("bing news stories carry source, date, text and preview", () => {
  for (const [file, q, count] of [
    ["news-rust-page1.html", newsQuery(), 8],
    ["news-rust-page2.html", newsQuery({ page: 2 }), 8],
    ["news-de-bundesregierung-week.html", newsQuery({ language: "de-DE" }), 7],
  ]) {
    const page = parseBingNews(fixture(file), q, ctx, NOW);
    const { results } = page;

    assert.equal(results.length, count, file);
    assert.equal(page.hasMore, true);
    assert.deepEqual(page.suggestions, []);
    assert.equal(new Set(results.map((r) => r.url)).size, results.length);

    for (const result of results) {
      assertWebUrl(result.url, "story");
      assert.doesNotMatch(new URL(result.url).hostname, /(^|\.)bing\.com$/u);
      assert.ok(result.title.trim().length > 0);
      assert.ok(result.snippet.length > 20);
      assert.ok(result.source.length > 0);
      assert.match(result.publishedAt, /^\d{4}-\d\d-\d\dT\d\d:00:00\.000Z$/u);
      assert.ok(result.publishedAt <= new Date(NOW).toISOString());
      assert.equal(result.imageUrl, undefined);

      if (result.thumbnailUrl) {
        // Relative preview paths are resolved against Bing.
        assert.match(
          result.thumbnailUrl,
          /^https:\/\/www\.bing\.com\/th\?id=/u,
        );
      }
    }
  }
});

test("bing news first story and date handling", () => {
  const page = parseBingNews(
    fixture("news-rust-page1.html"),
    newsQuery(),
    ctx,
    NOW,
  );

  assert.deepEqual(page.results[0], {
    url: "https://www.zdnet.com/article/programming-languages-now-rust-project-looks-for-a-way-into-the-linux-kernel/",
    title:
      "Programming languages: Now Rust project looks for a way into the Linux kernel",
    snippet:
      "The makers of systems programming language Rust are looking at how to adapt the language for use in the Linux kernel. Josh Triplett, a former Intel engineer and a lead of the Rust language team, says ...",
    source: "ZDNet",
    // "7/14/2020" in the en-US market.
    publishedAt: "2020-07-14T00:00:00.000Z",
  });
  // "19 hours ago", cut to the hour.
  assert.equal(page.results[3].publishedAt, "2026-12-12T17:00:00.000Z");
  assert.equal(page.results[3].source, "Morning Overview on MSN");
  // "2/8/2021" is February in en-US ...
  assert.equal(page.results[7].publishedAt, "2021-02-08T00:00:00.000Z");
  // ... and unknowable without a market, so it is left out.
  const auto = parseBingNews(
    fixture("news-rust-page1.html"),
    newsQuery({ language: undefined }),
    ctx,
    NOW,
  );
  assert.equal(auto.results[7].publishedAt, undefined);
  assert.equal(auto.results[0].publishedAt, "2020-07-14T00:00:00.000Z");
});

test("bing news in German: relative dates inside the requested week", () => {
  const page = parseBingNews(
    fixture("news-de-bundesregierung-week.html"),
    newsQuery({
      query: "Bundesregierung",
      language: "de-DE",
      timeRange: "week",
    }),
    ctx,
    NOW,
  );

  // "Vor einem Tag", "Vor 4 Tagen", ...
  assert.equal(page.results[0].publishedAt, "2026-12-12T00:00:00.000Z");
  for (const result of page.results) {
    assert.ok(result.publishedAt >= "2026-12-06", result.publishedAt);
  }
  assert.ok(page.results.filter((r) => r.thumbnailUrl).length >= 5);
});

test("bing news request", () => {
  const { request, url } = requestOf(bingNews, {});

  assert.equal(request.method, "GET");
  assert.equal(
    url.origin + url.pathname,
    "https://www.bing.com/news/infinitescrollajax",
  );
  assert.equal(url.searchParams.get("q"), "red panda");
  assert.equal(url.searchParams.get("InfiniteScroll"), "1");
  assert.equal(url.searchParams.get("first"), "1");
  assert.equal(url.searchParams.get("SFX"), "0");
  assert.equal(url.searchParams.get("adlt"), "moderate");
  assert.equal(url.searchParams.has("qft"), false);
  assert.equal(url.searchParams.has("form"), false);
  assert.deepEqual(request.cookies, {
    _EDGE_CD: "m=en-US&u=en",
    _EDGE_S: "mkt=en-US&ui=en",
  });

  const param = (overrides, name) =>
    requestOf(bingNews, overrides).url.searchParams.get(name);

  assert.equal(param({ page: 2 }, "first"), "11");
  assert.equal(param({ page: 2 }, "SFX"), "1");
  assert.equal(param({ page: 5 }, "first"), "41");
  assert.equal(param({ page: 5 }, "SFX"), "4");
  assert.equal(param({ page: 0 }, "first"), "1");
  assert.equal(param({ safeSearch: 2 }, "adlt"), "strict");
  // Bing News: past 24 hours, 7 days, 30 days.
  assert.equal(param({ timeRange: "day" }, "qft"), 'interval="7"');
  assert.equal(param({ timeRange: "week" }, "qft"), 'interval="8"');
  assert.equal(param({ timeRange: "month" }, "qft"), 'interval="9"');
  assert.equal(param({ timeRange: "month" }, "form"), "PTFTNR");
  // No yearly filter exists; a year is not silently narrowed to a month.
  assert.equal(param({ timeRange: "year" }, "qft"), null);
  assert.equal(param({ timeRange: "year" }, "form"), null);
  // Bing's own page stops loading batches after 20.
  assert.equal(bingNews.maxPage, BING_NEWS_MAX_PAGE);
  assert.equal(BING_NEWS_MAX_PAGE, 20);
});

test("bing news keeps stories older than a requested year out", () => {
  const year = (language, html = fixture("news-rust-page1.html")) =>
    parseBingNews(html, newsQuery({ timeRange: "year", language }), ctx, NOW);

  // Bing has no yearly filter: the same page also holds 2020 to 2023.
  assert.deepEqual(
    year("en-US").results.map((r) => r.publishedAt),
    ["2026-11-30T00:00:00.000Z", "2026-12-12T17:00:00.000Z"],
  );
  // Without a market "2/8/2021" has no exact date, but it names its year.
  assert.equal(year(undefined).results.length, 2);

  const story = (label, id) =>
    `<div class="news-card newsitem" url="https://example.org/${id}" data-title="${id}"><div class="source"><span aria-label="${label}"></span></div></div>`;
  // Undated stories stay: "2 months ago" is inside the year.
  assert.deepEqual(
    year(
      "en-US",
      story("2 months ago", "a") + story("1/2/2024", "b") + story("", "c"),
    ).results.map((r) => r.title),
    ["a", "c"],
  );
  // A batch of old stories only is an empty page, not a parser failure.
  assert.deepEqual(year("en-US", story("1/2/2024", "b")), {
    results: [],
    suggestions: [],
    hasMore: false,
  });
});

test("bing news and videos are dated in Italian and Spanish", () => {
  const story = (label, id) =>
    `<div class="news-card newsitem" url="https://example.org/${id}" data-title="${id}"><div class="source"><span aria-label="${label}"></span></div></div>`;
  assert.deepEqual(
    parseBingNews(
      story("5 giorni fa", "a") + story("5 ore fa", "b"),
      newsQuery({ language: "it" }),
      ctx,
      NOW,
    ).results.map((r) => r.publishedAt),
    ["2026-12-08T00:00:00.000Z", "2026-12-13T07:00:00.000Z"],
  );
  const { page } = parseBingVideos(
    `<div class="dg_b" end="0"><div class="mc_vtvc" mmeta='{"pgurl":"https://vimeo.com/1"}'><div class="mc_vtvc_title" title="Tortilla"></div><span class="meta_vc_content">1,3K visualizaciones</span><span class="meta_pd_content">6 de dic de 2025</span></div></div>`,
    videoQuery({ language: "es" }),
    ctx,
    NOW,
  );
  assert.equal(page.results[0].publishedAt, "2025-12-06T00:00:00.000Z");
  assert.equal(page.results[0].views, "1300");
});

test("bing news drops unusable stories and tells empty from broken", () => {
  const story = (attrs, inner = "") =>
    `<div class="news-card newsitem" ${attrs}>${inner}</div>`;
  const html = [
    story(
      'url="https://example.org/a" data-title="Story A" data-author="Example"',
      '<div class="source"><span aria-label="not a date"></span></div><a class="imagelink"><img src="data:image/gif;base64,R0lGOD"></a><div class="snippet" title="Story A"></div>',
    ),
    // Same story again.
    story('url="https://example.org/a" data-title="Again"'),
    story('url="javascript:alert(1)" data-title="Script"'),
    story('url="/news/topic?q=x" data-title="Relative"'),
    story(
      'url="https://www.bing.com/news/topicview?q=x" data-title="Bing topic"',
    ),
    story('url="https://example.org/untitled"'),
    // Only data-url and a title link.
    `<div class="news-card" data-url="https://example.org/b"><a class="title" href="https://example.org/b" data-author="Linked">Story B</a><a class="imagelink"><img src="//th.bing.com/th?id=B"></a></div>`,
  ].join("");

  assert.deepEqual(parseBingNews(html, newsQuery(), ctx, NOW).results, [
    // Undated, no preview; a snippet that only repeats the title is dropped.
    { url: "https://example.org/a", title: "Story A", source: "Example" },
    {
      url: "https://example.org/b",
      title: "Story B",
      source: "Linked",
      thumbnailUrl: "https://th.bing.com/th?id=B",
    },
  ]);

  // Bing answers "no news" and "no further batch" with an empty body.
  for (const empty of ["", "\n  "]) {
    assert.deepEqual(bingNews.parse(empty, newsQuery(), context(bingNews)), {
      results: [],
      suggestions: [],
      hasMore: false,
    });
  }

  for (const broken of [
    "<html><body><p>Something else</p></body></html>",
    story('url="javascript:alert(1)" data-title="Script"'),
    fixture("videos-rust-tutorial-page1.html"),
  ]) {
    assert.throws(
      () => bingNews.parse(broken, newsQuery(), context(bingNews)),
      EngineParseError,
    );
  }
});

// --- Through the aggregator ---------------------------------------------------

test("bing verticals through MetaSearch: pagination, empty pages and blocks", async () => {
  const run = async (engine, bodies, queries) => {
    const calls = [];
    const search = new MetaSearch({
      engines: [engine],
      selectors: () => selectors,
      resetClient: () => undefined,
      fetch: async (_id, request) => {
        calls.push(request.url);
        const next = bodies.shift();
        return typeof next === "string"
          ? response(next, 200, request.url)
          : next;
      },
    });
    const results = [];

    for (const q of queries) {
      results.push(await search.search(q));
    }

    return { calls, results };
  };

  const images = await run(
    bingImages,
    [
      fixture("images-red-panda-page1.html"),
      fixture("images-red-panda-page2.html"),
      "",
    ],
    [query(), query({ page: 2 }), query({ page: 3 })],
  );
  assert.deepEqual(
    images.results.map((r) => [
      r.engines[0].status,
      r.results.length,
      r.hasMore,
    ]),
    [
      ["ok", 35, true],
      ["ok", 34, true],
      ["ok", 0, false],
    ],
  );
  assert.ok(images.results[0].results.every((r) => r.imageUrl));
  assert.deepEqual(
    images.calls.map((url) => new URL(url).searchParams.get("first")),
    ["1", "36", "70"],
  );

  const videos = await run(
    bingVideos,
    [
      fixture("videos-rust-tutorial-page1.html"),
      fixture("videos-rust-tutorial-page2.html"),
    ],
    [videoQuery(), videoQuery({ page: 2 })],
  );
  assert.deepEqual(
    videos.results.map((r) => [r.engines[0].status, r.results.length]),
    [
      ["ok", 30],
      ["ok", 35],
    ],
  );
  assert.equal(videos.results[0].results[0].duration, "13:59:10");
  assert.deepEqual(
    videos.calls.map((url) => new URL(url).searchParams.get("first")),
    ["1", "31"],
  );

  const news = await run(
    bingNews,
    [fixture("news-rust-page1.html"), "", response("", 429)],
    [newsQuery(), newsQuery({ page: 2 }), newsQuery({ page: 3 })],
  );
  assert.deepEqual(
    news.results.map((r) => [r.engines[0].status, r.results.length, r.hasMore]),
    [
      ["ok", 8, true],
      ["ok", 0, false],
      ["blocked", 0, false],
    ],
  );
  assert.equal(news.results[0].results[0].source, "ZDNet");
  assert.equal(news.results[2].engines[0].reason, "blocked (rate-limited)");
  // One request per page; nothing is retried.
  assert.equal(news.calls.length, 3);

  // Past Bing's last news batch the engine is not asked at all.
  const beyond = await run(bingNews, [], [newsQuery({ page: 21 })]);
  assert.equal(beyond.calls.length, 0);
});

test("a resumed video cursor takes priority over a fresh session's estimated page size", () => {
  const first = bingVideos.parse(
    fixture("videos-de-rust-week.html"),
    videoQuery({ language: "de-DE", timeRange: "week" }),
    context(bingVideos),
  );
  assert.equal(first.nextOffset, 30);
  const { url } = requestOf(
    bingVideos,
    { page: 2, offsets: { bing: first.nextOffset } },
    context(bingVideos),
  );
  assert.equal(url.searchParams.get("first"), "30");
});

const emptyImageFragment = `<script>_w.rms.js({'A:rms:answers:Multimedia:ImageResultsBOPPA':'/rp/example.js'});</script>
<div><script type="text/rms">_d.body.classList.add("b_rdy");</script></div>`;
async function imageBatch(responses, overrides = {}) {
  const calls = [];
  const search = new MetaSearch({
    engines: [bingImages],
    selectors: () => selectors,
    fetch: async (_id, request) => {
      calls.push(request);
      const next = responses.shift();
      assert.ok(next, "no unplanned network calls");
      return typeof next === "string" ? response(next, 200, request.url) : next;
    },
  });
  return { result: await search.search(query(overrides)), calls };
}
test("an empty first Bing image fragment is confirmed once with the same filters", async () => {
  const { calls, result } = await imageBatch(
    [emptyImageFragment, fixture("images-red-panda-page1.html")],
    { safeSearch: 2, timeRange: "day", language: "de-CH" },
  );
  assert.equal(calls.length, 2);
  const first = new URL(calls[0].url),
    second = new URL(calls[1].url);
  assert.equal(first.pathname, "/images/async");
  assert.equal(second.pathname, "/images/search");
  assert.equal(second.origin, "https://www.bing.com");
  for (const key of ["q", "qft", "adlt"])
    assert.equal(second.searchParams.get(key), first.searchParams.get(key));
  for (const key of ["async", "first", "count"])
    assert.equal(second.searchParams.has(key), false);
  assert.deepEqual(calls[0].cookies, calls[1].cookies);
  assert.equal(result.results.length, 34);
  assert.deepEqual(result.nextOffsets, { bing: 36 });
  assert.equal(result.requestCount, 2);
});
test("Bing's no-images page and exhausted batches are successful empty responses", async () => {
  for (const [items, overrides] of [
    [[emptyImageFragment, '<div id="dg_nr">No images</div>'], {}],
    [[emptyImageFragment], { page: 2 }],
    [['<div id="dg_nr">No images</div>'], {}],
  ]) {
    const expected = items.length;
    const { result, calls } = await imageBatch(items, overrides);
    assert.equal(calls.length, expected);
    assert.equal(result.engines[0].status, "ok");
    assert.equal(result.results.length, 0);
    assert.equal(result.hasMore, false);
  }
});
test("unrecognized pages and provider refusals cannot trigger image retries", async () => {
  for (const [responses, status] of [
    [[response(emptyImageFragment, 429)], "blocked"],
    [
      [`${emptyImageFragment}<form action="/turing/captcha"></form>`],
      "blocked",
    ],
    [['<script>_d.body.classList.add("b_rdy");</script>'], "parse-error"],
    [[emptyImageFragment, response("", 403)], "blocked"],
    [[emptyImageFragment, "<p>Unexpected layout</p>"], "parse-error"],
  ]) {
    const expected = responses.length;
    const { result, calls } = await imageBatch(responses);
    assert.equal(calls.length, expected);
    assert.equal(result.engines[0].status, status);
  }
});

test("an image placeholder is never accepted as an empty video feed", () => {
  assert.throws(
    () =>
      bingVideos.parse(emptyImageFragment, videoQuery(), context(bingVideos)),
    EngineParseError,
  );
});
