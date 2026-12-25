import assert from "node:assert/strict";
import test from "node:test";
import { resetBrowserLaneAvailability } from "../src/server/engines/browser.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import { EngineParseError } from "../src/server/engines/types.ts";
import {
  braveVideos,
  duckduckgoVideos,
  mojeekVideoQuery,
  mojeekVideos,
  normalizeDuration,
  normalizeViews,
  recognizeVideoPage,
  startpageVideos,
  videoWebQuery,
} from "../src/server/engines/videos.ts";

// These tests cover the plain HTTP path, whatever the machine has installed.
resetBrowserLaneAvailability(false);

const query = { query: "sourdough starter", page: 1, safeSearch: 1 };
const watch = "https://www.youtube.com/watch?v=AAAAAAAAAAA";
const thumb = "https://img.example.org/thumb.jpg";

function ctx(engine) {
  return {
    session: engine.createSession(),
    selectors: getBundledEngineSelectors(engine.id),
  };
}

test("each video adapter keeps its provider id", () => {
  assert.deepEqual(
    [duckduckgoVideos, braveVideos, startpageVideos, mojeekVideos].map(
      (engine) => engine.id,
    ),
    ["duckduckgo", "brave", "startpage", "mojeek"],
  );
});

test("durations and view counts are normalized or dropped", () => {
  assert.equal(normalizeDuration("01:09:13"), "1:09:13");
  assert.equal(normalizeDuration("00:46"), "0:46");
  assert.equal(normalizeDuration("3:53"), "3:53");
  assert.equal(normalizeDuration("75:10"), "1:15:10");
  assert.equal(normalizeDuration("PT1H2M3S"), "1:02:03");
  assert.equal(normalizeDuration("PT45S"), "0:45");
  for (const bad of ["", "0:00", "3:75", "live", "1:2", null, 42])
    assert.equal(normalizeDuration(bad), undefined, String(bad));
  assert.equal(normalizeViews(12743), "12743");
  assert.equal(normalizeViews("0"), "0");
  for (const bad of [-1, 1.5, "Reviews", null, Number.MAX_VALUE])
    assert.equal(normalizeViews(bad), undefined, String(bad));
});

// --- DuckDuckGo ------------------------------------------------------------

function ddgRow(overrides = {}) {
  return {
    content: watch,
    title: "Feeding a starter",
    description: "How often to feed it.",
    duration: "3:53",
    images: { large: thumb, medium: thumb, small: thumb, motion: "" },
    provider: "Bing",
    published: "2026-11-04T09:30:29.0000000",
    publisher: "YouTube",
    statistics: { viewCount: 2 },
    uploader: "Example Kitchen",
    ...overrides,
  };
}

test("DuckDuckGo fetches one token per query and builds v.js requests", async () => {
  const context = ctx(duckduckgoVideos);
  const requests = [];
  const load = async (request) => {
    requests.push(request);
    return { status: 200, url: request.url, body: 'vqd="4-123"' };
  };
  await duckduckgoVideos.prepare(query, context, load);
  await duckduckgoVideos.prepare({ ...query, page: 2 }, context, load);
  assert.equal(requests.length, 1);
  const warm = new URL(requests[0].url);
  assert.equal(warm.searchParams.get("iax"), "videos");
  // Tokens are per query and region.
  const german = { ...query, safeSearch: 2, timeRange: "week", language: "de" };
  await duckduckgoVideos.prepare(german, context, load);
  assert.equal(requests.length, 2);
  const url = new URL(duckduckgoVideos.buildRequest(german, context).url);
  assert.equal(url.pathname, "/v.js");
  assert.equal(url.searchParams.get("vqd"), "4-123");
  assert.equal(url.searchParams.get("p"), "1");
  assert.equal(url.searchParams.get("l"), "de-de");
  assert.equal(url.searchParams.get("f"), "publishedAfter:w,,,");
  assert.equal(url.searchParams.has("s"), false);
  const cold = new URL(
    duckduckgoVideos.buildRequest({ ...query, page: 3 }, context).url,
  );
  assert.equal(cold.searchParams.get("s"), "120");
  assert.throws(
    () => duckduckgoVideos.buildRequest({ ...query, query: "x" }, context),
    EngineParseError,
  );
  await assert.rejects(
    duckduckgoVideos.prepare({ ...query, query: "y" }, context, async (r) => ({
      status: 200,
      url: r.url,
      body: "<html></html>",
    })),
    EngineParseError,
  );
});

test("DuckDuckGo parses JSON fields with honest attribution and pagination", () => {
  const context = ctx(duckduckgoVideos);
  const body = JSON.stringify({
    results: [
      ddgRow(),
      ddgRow({ content: watch, title: "Duplicate" }),
      ddgRow({ content: "javascript:alert(1)" }),
      ddgRow({ content: "https://user:pw@example.org/v" }),
      ddgRow({
        content: "https://vimeo.com/123456",
        title: "  Second  ",
        duration: "",
        publisher: "Vimeo",
        uploader: "",
        statistics: {},
        images: { small: "data:image/png;base64,AAAA" },
        published: "",
      }),
    ],
    next: "v.js?q=sourdough%20starter&o=json&p=-1&s=58&vqd=4-123&f=,,,&l=wt-wt",
  });
  const data = duckduckgoVideos.parse(body, query, context);
  assert.equal(data.results.length, 2);
  assert.deepEqual(data.results[0], {
    url: watch,
    title: "Feeding a starter",
    snippet: "How often to feed it.",
    thumbnailUrl: thumb,
    publishedAt: "2026-11-04T09:30:29.000Z",
    author: "Example Kitchen",
    duration: "3:53",
    source: "YouTube",
    views: "2",
  });
  assert.deepEqual(data.results[1], {
    url: "https://vimeo.com/123456",
    title: "Second",
    snippet: "How often to feed it.",
    source: "Vimeo",
  });
  assert.ok(!JSON.stringify(data).includes("Bing"));
  assert.equal(data.hasMore, true);
  // The next page reuses the offset DDG announced, not a computed one.
  context.session.tokens.set(JSON.stringify([query.query, "wt-wt"]), "4-123");
  const next = duckduckgoVideos.buildRequest({ ...query, page: 2 }, context);
  assert.equal(new URL(next.url).searchParams.get("s"), "58");
});

test("DuckDuckGo applies a year range locally and separates empty from drift", () => {
  const old = ddgRow({ published: "2019-01-01T00:00:00.0000000" });
  const undated = ddgRow({ content: "https://vimeo.com/9999", published: "" });
  const year = duckduckgoVideos.parse(
    JSON.stringify({ results: [old, undated] }),
    { ...query, timeRange: "year" },
  );
  assert.equal(year.results.length, 0);
  assert.equal(year.hasMore, false);
  assert.equal(
    duckduckgoVideos.parse('{"results":[]}', query).results.length,
    0,
  );
  for (const body of ["<html>", '{"results":{}}', '{"other":[]}'])
    assert.throws(() => duckduckgoVideos.parse(body, query), EngineParseError);
  assert.throws(
    () =>
      duckduckgoVideos.parse(
        JSON.stringify({ results: [ddgRow({ content: "ftp://x" })] }),
        query,
      ),
    EngineParseError,
  );
});

test("a filter does not turn changed markup into an empty result", () => {
  const recent = new Date().toISOString();
  assert.throws(
    () =>
      duckduckgoVideos.parse(
        JSON.stringify({
          results: [ddgRow({ content: undefined, published: recent })],
        }),
        { ...query, timeRange: "year" },
      ),
    EngineParseError,
  );
  const strict = { ...query, safeSearch: 2 };
  assert.throws(
    () =>
      braveVideos.parse(
        bravePage([braveRow().replace("family_friendly", "renamed")]),
        strict,
      ),
    EngineParseError,
  );
  assert.equal(
    braveVideos.parse(bravePage([braveRow({ friendly: false })]), strict)
      .results.length,
    0,
  );
});

test("DuckDuckGo's browser lane sends no filter for a year", (t) => {
  t.after(() => resetBrowserLaneAvailability(false));
  resetBrowserLaneAvailability(true);
  const refetch = (timeRange, page = 1) =>
    duckduckgoVideos.buildRequest(
      { ...query, timeRange, page },
      ctx(duckduckgoVideos),
    ).browser.refetch;
  assert.deepEqual(refetch("month"), { f: "publishedAfter:m,,," });
  // The year is filtered after parsing: no second request for page one.
  assert.equal(refetch("year"), undefined);
  assert.deepEqual(refetch("year", 2), { s: "60" });
});

test("DuckDuckGo reports blocks instead of parsing them", () => {
  const url = "https://duckduckgo.com/v.js";
  const kind = (status, body = "") =>
    duckduckgoVideos.detectBlock({ status, url, body, headers: new Headers() })
      ?.kind;
  assert.equal(kind(403), "forbidden");
  assert.equal(kind(429), "rate-limited");
  assert.equal(kind(202), "captcha");
  assert.equal(kind(500), "unexpected");
  assert.equal(kind(200, '{"results":[]}'), undefined);
});

// --- Brave -----------------------------------------------------------------

function braveRow({
  title = "Starter basics - YouTube",
  url = watch,
  friendly = true,
  views = "312",
  duration = '"01:09:13"',
  creator = '"Example Kitchen"',
} = {}) {
  return `{title:${JSON.stringify(title)},url:${JSON.stringify(url)},is_source_local:false,description:"Day one \\"feed\\" {notes}",page_age:"2026-02-27T08:00:46",profile:null,family_friendly:${friendly},bo_debug:{},type:"video_result",video:{duration:${duration},views:${views},creator:${creator},publisher:"YouTube",thumbnail:null,tags:["how to"],author:{name:"Example Kitchen",url:"http://www.youtube.com/@example",long_name:null,img:null},requires_subscription:false},meta_url:{scheme:"https",netloc:"youtube.com",hostname:"www.youtube.com",favicon:a,path:"› watch"},thumbnail:{src:${JSON.stringify(thumb)},alt:null,height:null,width:null,original:"https://i.ytimg.com/vi/AAAAAAAAAAA/maxresdefault.jpg",logo:null},age:"February 27, 2026",publisher:null}`;
}

function bravePage(rows, more = true) {
  return `<script>__sveltekit_data={nodes:[{type:"data",data:{response:{query:{original:"q",more_results_available:${more},state:null},web:[],type:"videos",authors:[{name:"X",url:"http://www.youtube.com/@x"}],results:[${rows.join(",")}]}},status:200,page:"videos"}]}</script>`;
}

test("Brave requests the video vertical with offset pagination and preferences", () => {
  const first = braveVideos.buildRequest(
    { ...query, safeSearch: 2, timeRange: "month" },
    ctx(braveVideos),
  );
  const url = new URL(first.url);
  assert.equal(url.pathname, "/videos");
  assert.equal(url.searchParams.get("tf"), "pm");
  assert.equal(url.searchParams.has("offset"), false);
  assert.equal(first.cookies.safesearch, "strict");
  const second = new URL(
    braveVideos.buildRequest({ ...query, page: 2 }, ctx(braveVideos)).url,
  );
  assert.equal(second.searchParams.get("offset"), "1");
  assert.equal(braveVideos.maxPage, 10);
});

test("Brave reads literal page data without executing it", () => {
  const html = bravePage([
    braveRow(),
    braveRow({
      title: "Vimeo clip",
      url: "https://vimeo.com/123456",
      views: "null",
      duration: "null",
      creator: "null",
    }),
    braveRow({ url: "javascript:alert(1)" }),
    braveRow({
      title: "Not family friendly",
      url: "https://vimeo.com/7777",
      friendly: false,
    }),
  ]);
  const data = braveVideos.parse(html, query);
  assert.equal(data.results.length, 3);
  assert.deepEqual(data.results[0], {
    url: watch,
    title: "Starter basics",
    snippet: 'Day one "feed" {notes}',
    thumbnailUrl: thumb,
    publishedAt: "2026-02-27T08:00:46.000Z",
    author: "Example Kitchen",
    duration: "1:09:13",
    source: "YouTube",
    views: "312",
  });
  assert.equal(data.results[1].author, undefined);
  assert.equal(data.results[1].duration, undefined);
  assert.equal(data.results[1].views, undefined);
  assert.equal(data.hasMore, true);
  const strict = braveVideos.parse(html, { ...query, safeSearch: 2 });
  assert.deepEqual(
    strict.results.map((r) => r.title),
    ["Starter basics", "Vimeo clip"],
  );
  assert.equal(
    braveVideos.parse(bravePage([braveRow()], false), query).hasMore,
    false,
  );
  assert.equal(
    braveVideos.parse(bravePage([braveRow()]), { ...query, page: 10 }).hasMore,
    false,
  );
  assert.equal(braveVideos.parse(bravePage([]), query).results.length, 0);
  assert.throws(
    () => braveVideos.parse("<html>Unknown</html>", query),
    EngineParseError,
  );
  assert.throws(
    () => braveVideos.parse(bravePage(['{title:"x",url:"ftp://x"}']), query),
    EngineParseError,
  );
});

test("Brave reports its challenge page as a captcha", () => {
  const block = braveVideos.detectBlock({
    status: 200,
    url: "https://search.brave.com/captcha?x=1",
    body: "",
    headers: new Headers(),
  });
  assert.equal(block.kind, "captcha");
  assert.equal(
    braveVideos.detectBlock({
      status: 429,
      url: "https://search.brave.com/videos",
      body: "",
      headers: new Headers(),
    }).kind,
    "rate-limited",
  );
});

// --- Web-index fallbacks ------------------------------------------------------

test("only single videos on known platforms are recognized", () => {
  const ok = {
    "https://youtu.be/AAAAAAAAAAA": watch,
    "https://m.youtube.com/watch?v=AAAAAAAAAAA&t=4": watch,
    "https://www.youtube.com/shorts/AAAAAAAAAAA": watch,
    "https://vimeo.com/channels/staff/123456": "https://vimeo.com/123456",
    "https://www.dailymotion.com/video/x8abcd":
      "https://www.dailymotion.com/video/x8abcd",
    "https://dai.ly/x8abcd": "https://www.dailymotion.com/video/x8abcd",
    "https://www.twitch.tv/videos/123456789":
      "https://www.twitch.tv/videos/123456789",
    "https://www.ted.com/talks/some_speaker_some_talk":
      "https://www.ted.com/talks/some_speaker_some_talk",
    "https://rumble.com/v4abcd-some-title.html":
      "https://rumble.com/v4abcd-some-title.html",
    "https://www.bilibili.com/video/BV1xx411c7mD":
      "https://www.bilibili.com/video/BV1xx411c7mD",
    "https://www.tiktok.com/@someone/video/7234567890123456789":
      "https://www.tiktok.com/@someone/video/7234567890123456789",
    "https://odysee.com/@chan:1/clip:2": "https://odysee.com/@chan:1/clip:2",
  };
  for (const [input, canonical] of Object.entries(ok))
    assert.equal(recognizeVideoPage(input)?.url, canonical, input);
  assert.equal(
    recognizeVideoPage(watch).thumbnailUrl,
    "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
  );
  assert.equal(
    recognizeVideoPage("https://vimeo.com/123456").thumbnailUrl,
    undefined,
  );
  for (const bad of [
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/playlist?list=PL1",
    "https://www.youtube.com/results?search_query=x",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/embed/AAAAAAAAAAA",
    "https://notyoutube.com/watch?v=AAAAAAAAAAA",
    "https://youtube.com.evil.example/watch?v=AAAAAAAAAAA",
    "https://vimeo.com/about",
    "https://www.ted.com/talks",
    "javascript:alert(1)",
    "https://user:pw@youtube.com/watch?v=AAAAAAAAAAA",
    "https://example.org/video/123",
  ])
    assert.equal(recognizeVideoPage(bad), undefined, bad);
});

test("Mojeek filters web hits and Startpage uses its own video category", () => {
  assert.equal(videoWebQuery(" sourdough "), "sourdough video");
  assert.equal(videoWebQuery("cat videos"), "cat videos");
  const mojeek = new URL(
    mojeekVideos.buildRequest({ ...query, page: 2 }, ctx(mojeekVideos)).url,
  );
  // Mojeek's web index is asked for YouTube pages; an explicit site stays.
  assert.equal(
    mojeek.searchParams.get("q"),
    "sourdough starter site:youtube.com",
  );
  assert.equal(mojeekVideoQuery(" bread "), "bread site:youtube.com");
  assert.equal(
    mojeekVideoQuery("bread site:vimeo.com"),
    "bread site:vimeo.com video",
  );
  assert.equal(
    mojeekVideoQuery("bread videos -site:example.org"),
    "bread videos -site:example.org",
  );
  assert.equal(mojeek.searchParams.get("s"), "11");
  const context = ctx(startpageVideos);
  const sp = startpageVideos.buildRequest(query, context);
  assert.equal(sp.form.query, query.query);
  assert.equal(sp.form.cat, "video");
  assert.equal(mojeekVideos.maxPage, 5);
});

function mojeekPage(links, next = true) {
  const items = links
    .map(
      ([href, title]) =>
        `<li><h2><a class="title" href="${href}">${title}</a></h2><p class="s">About starters.</p></li>`,
    )
    .join("");
  return `<div class="result-col"><ul class="results-standard">${items}</ul>${next ? '<div class="pagination"><a href="/search?s=11">Next</a></div>' : ""}</div>`;
}

test("Mojeek keeps only recognizable video pages from web results", () => {
  const html = mojeekPage([
    ["https://example.org/blog/starter", "A blog post"],
    [
      "https://www.youtube.com/watch?v=AAAAAAAAAAA&list=PL1",
      "Starter basics - YouTube",
    ],
    ["https://youtu.be/AAAAAAAAAAA", "Duplicate"],
    ["https://www.youtube.com/@channel", "A channel"],
    ["https://vimeo.com/123456", "Vimeo clip"],
  ]);
  const data = mojeekVideos.parse(html, query, ctx(mojeekVideos));
  assert.deepEqual(
    data.results.map(({ url, title, source, thumbnailUrl }) => ({
      url,
      title,
      source,
      thumbnailUrl,
    })),
    [
      {
        url: watch,
        title: "Starter basics",
        source: "YouTube",
        thumbnailUrl: "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
      },
      {
        url: "https://vimeo.com/123456",
        title: "Vimeo clip",
        source: "Vimeo",
        thumbnailUrl: undefined,
      },
    ],
  );
  assert.equal(data.results[0].author, undefined);
  assert.equal(data.hasMore, true);
  const none = mojeekVideos.parse(
    mojeekPage([["https://example.org/a", "Text only"]]),
    query,
    ctx(mojeekVideos),
  );
  assert.equal(none.results.length, 0);
  assert.equal(none.hasMore, false);
  assert.throws(
    () => mojeekVideos.parse("<html>Unknown</html>", query, ctx(mojeekVideos)),
    EngineParseError,
  );
});

test("Startpage reads dedicated video results, metadata, and pagination without evaluating scripts", () => {
  const context = ctx(startpageVideos);
  const presenter = {
    regions: {
      mainline: [
        {
          display_type: "ads",
          results: [{ title: "ad", clickUrl: "https://example.org" }],
        },
        {
          display_type: "video-youtube",
          results: [
            {
              clickUrl: watch,
              title: 'Starter "basics" { part 1 }',
              duration: "0:22",
              viewCount: 123,
              channelTitle: "Baker",
              publishDate: "Sun, 04 Feb 2024",
            },
            { title: "unusable", clickUrl: "javascript:bad" },
          ],
        },
      ],
    },
    pagination: { current: 1, pages: [{ number: 2 }] },
  };
  const html = `React.createElement(UIStartpage.AppSerpVideos, ${JSON.stringify({ render: { presenter } })})</script>`;
  const data = startpageVideos.parse(html, query, context);
  assert.equal(data.results.length, 1);
  const [video] = data.results;
  assert.equal(video.url, watch);
  assert.equal(video.author, "Baker");
  assert.equal(video.duration, "0:22");
  assert.equal(video.views, "123");
  assert.equal(video.publishedAt, "2024-02-04T00:00:00.000Z");
  assert.equal(data.hasMore, true);
  assert.equal(
    startpageVideos.buildRequest({ ...query, page: 2 }, context).form.page,
    "2",
  );
  assert.throws(
    () => startpageVideos.parse("<html>Unknown</html>", query, context),
    EngineParseError,
  );
});

function startpageVideoPage(results) {
  const presenter = {
    regions: { mainline: [{ display_type: "video-youtube", results }] },
  };
  return `React.createElement(UIStartpage.AppSerpVideos, ${JSON.stringify({ render: { presenter } })})`;
}

test("Startpage video dates do not depend on the server's time zone", (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const day = (publishDate) =>
    startpageVideos
      .parse(
        startpageVideoPage([{ clickUrl: watch, title: "x", publishDate }]),
        query,
        ctx(startpageVideos),
      )
      .results[0].publishedAt?.slice(0, 10);
  for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
    process.env.TZ = tz;
    for (const label of [
      "Sun, 04 Feb 2024",
      "Feb 4, 2024",
      "4 February 2024",
      "2024-02-04",
      "2024-02-04T00:30:00",
      "2024-02-04T23:30:00",
      "Sun, 04 Feb 2024 10:00:00 GMT",
    ])
      assert.equal(day(label), "2024-02-04", `${label} in ${tz}`);
    // Never a date the page did not state.
    for (const label of ["12", "Season 4", "31 Feb 2024", "live", ""])
      assert.equal(day(label), undefined, `${label} in ${tz}`);
  }
});

test("a Startpage video page with sponsored items only is empty, not broken", () => {
  const ad = { clickUrl: watch, title: "x", isSponsored: true };
  assert.deepEqual(
    startpageVideos.parse(
      startpageVideoPage([ad]),
      query,
      ctx(startpageVideos),
    ),
    { results: [], suggestions: [], hasMore: false },
  );
  assert.throws(
    () =>
      startpageVideos.parse(
        startpageVideoPage([ad, { title: "no link" }]),
        query,
        ctx(startpageVideos),
      ),
    EngineParseError,
  );
});
