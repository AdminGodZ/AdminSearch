import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  coldOffset,
  duckBrowserPage,
  duckduckgoEngine,
  fetchFeedToken,
  parseResultDate,
  regionFor,
  unwrapResultUrl,
} from "../src/server/engines/duckduckgo.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import {
  EngineBlockedError,
  EngineParseError,
} from "../src/server/engines/types.ts";

const selectors = getBundledEngineSelectors("duckduckgo");

function fixture(name) {
  return readFileSync(
    new URL(`./fixtures/engines/duckduckgo/${name}`, import.meta.url),
    "utf8",
  );
}

function context() {
  return { session: duckduckgoEngine.createSession(), selectors };
}

function query(overrides = {}) {
  return {
    query: "rust programming language",
    page: 1,
    safeSearch: 1,
    ...overrides,
  };
}

function response(body, status = 200) {
  return {
    status,
    url: "https://html.duckduckgo.com/html/",
    headers: new Headers({ "content-type": "text/html; charset=UTF-8" }),
    body,
  };
}

const resultFixtures = [
  {
    file: "page1-rust-programming-language.html",
    query: query(),
    minResults: 8,
  },
  {
    file: "page2-rust-programming-language.html",
    query: query({ page: 2 }),
    minResults: 8,
  },
  {
    file: "de-schroedinger-katze.html",
    query: query({ query: "Schrödinger Katze Erklärung", language: "de" }),
    minResults: 8,
  },
  {
    file: "week-rust-release.html",
    query: query({ query: "rust release", timeRange: "week" }),
    minResults: 5,
  },
  {
    file: "lite-page1-rust-programming-language.html",
    query: query(),
    minResults: 10,
  },
  {
    file: "lite-page2-rust-programming-language.html",
    query: query({ page: 2 }),
    minResults: 15,
  },
  {
    file: "lite-ads-mortgage-broker.html",
    query: query({ query: "what is a mortgage broker" }),
    minResults: 10,
  },
];

for (const { file, query: q } of [
  ...resultFixtures,
  { file: "no-results.html", query: query({ query: "zqxjvkwpfhq" }) },
]) {
  test(`duckduckgo parse snapshot: ${file}`, (t) => {
    t.assert.snapshot(duckduckgoEngine.parse(fixture(file), q, context()));
  });
}

for (const { file, query: q, minResults } of resultFixtures) {
  test(`duckduckgo parse quality: ${file}`, () => {
    const html = fixture(file);
    const page = duckduckgoEngine.parse(html, q, context());

    assert.ok(
      page.results.length >= minResults,
      `expected >= ${minResults} results, got ${page.results.length}`,
    );
    assert.equal(page.hasMore, true);

    for (const result of page.results) {
      const url = new URL(result.url);
      assert.match(url.protocol, /^https?:$/);
      assert.ok(
        !url.hostname.endsWith("duckduckgo.com"),
        `engine wrapper leaked: ${result.url}`,
      );
      assert.ok(result.title.length > 0);

      if (result.publishedAt) {
        assert.equal(
          new Date(result.publishedAt).toISOString(),
          result.publishedAt,
        );
      }
    }

    const withSnippet = page.results.filter((result) => result.snippet);
    assert.ok(withSnippet.length >= page.results.length * 0.8);

    // The captured pages contain a Bing text ad; it must not leak through.
    if (/result--ad|result-sponsored/u.test(html)) {
      assert.ok(
        !page.results.some((result) =>
          /udemy\.com|forbes\.com/.test(result.url),
        ),
      );
    }
  });
}

test("duckduckgo parse: no-results page returns [] without throwing", () => {
  const page = duckduckgoEngine.parse(
    fixture("no-results.html"),
    query({ query: "zqxjvkwpfhq" }),
    context(),
  );

  assert.deepEqual(page.results, []);
  assert.equal(page.hasMore, false);
});

test("duckduckgo parse: the lite page says where its results end", () => {
  const html = fixture("lite-end-of-results.html");
  const parse = (text) => duckduckgoEngine.parse(text, query(), context());
  const last = parse(html);

  assert.equal(last.results.length, 1);
  assert.equal(last.hasMore, false);
  // Without a single result, the same note makes it an honest empty page.
  assert.deepEqual(
    parse(html.replace(/<a [^>]*class='result-link'.*?<\/a>/u, "")).results,
    [],
  );
});

test("duckduckgo parse: junk and challenge pages throw EngineParseError", () => {
  assert.throws(
    () =>
      duckduckgoEngine.parse(
        "<html><body>hi</body></html>",
        query(),
        context(),
      ),
    EngineParseError,
  );
  assert.throws(
    () =>
      duckduckgoEngine.parse(fixture("challenge-202.html"), query(), context()),
    EngineParseError,
  );
});

test("duckduckgo detectBlock", () => {
  const challenge = fixture("challenge-202.html");

  assert.equal(
    duckduckgoEngine.detectBlock(response(challenge, 202))?.kind,
    "captcha",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response(challenge, 200))?.kind,
    "captcha",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response("<html></html>", 202))?.kind,
    "captcha",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response("", 429))?.kind,
    "rate-limited",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response("", 403))?.kind,
    "forbidden",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response("", 500))?.kind,
    "unexpected",
  );

  for (const { file } of resultFixtures) {
    assert.equal(duckduckgoEngine.detectBlock(response(fixture(file))), null);
  }

  assert.equal(
    duckduckgoEngine.detectBlock(response(fixture("no-results.html"))),
    null,
  );
});

const escapeHtml = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");

test("duckduckgo detectBlock: challenge markers echoed from the query are not a challenge", () => {
  const original = "rust programming language";
  const markers = [
    "anomaly.js",
    "anomaly-modal",
    "anomaly-modal__modal",
    "bots use DuckDuckGo too",
    "Unfortunately, bots use DuckDuckGo too.",
    '<script src="//duckduckgo.com/anomaly.js"></script>',
    '<div class="anomaly-modal__modal" data-testid="anomaly-modal">',
    '<form id="challenge-form" action="//duckduckgo.com/anomaly.js">',
  ];

  for (const file of [
    "page1-rust-programming-language.html",
    "page2-rust-programming-language.html",
  ]) {
    const html = fixture(file);
    assert.ok(html.includes(original));

    for (const marker of markers) {
      const reflected = html.replaceAll(original, escapeHtml(marker));
      assert.equal(
        duckduckgoEngine.detectBlock(response(reflected), {
          selectors,
          request: { url: "https://html.duckduckgo.com/html/", method: "POST" },
        }),
        null,
        `${file}: ${marker}`,
      );
      assert.ok(
        duckduckgoEngine.parse(reflected, query({ query: marker }), context())
          .results.length >= 8,
      );
    }
  }

  // The real challenge is still one, with and without selectors.
  const challenge = fixture("challenge-202.html");
  assert.equal(
    duckduckgoEngine.detectBlock(response(challenge, 200), {
      selectors,
      request: { url: "https://html.duckduckgo.com/html/", method: "POST" },
    })?.kind,
    "captcha",
  );
  assert.equal(
    duckduckgoEngine.detectBlock(response(challenge, 200))?.kind,
    "captcha",
  );
});

test("duckduckgo buildRequest: page 1 is a POST of the search form", () => {
  const request = duckduckgoEngine.buildRequest(query(), context());

  assert.equal(request.method, "POST");
  assert.equal(request.url, "https://lite.duckduckgo.com/lite/");
  assert.deepEqual(request.form, {
    q: "rust programming language",
    kl: "wt-wt",
    df: "",
  });
  assert.equal(request.headers?.referer, "https://lite.duckduckgo.com/");
  assert.equal(request.headers?.origin, "https://lite.duckduckgo.com");
  assert.deepEqual(request.safari, { http2: true });
});

test("duckduckgo buildFallbackRequest: the same search on the other page", () => {
  const ctx = context();
  const first = duckduckgoEngine.buildFallbackRequest(query(), ctx);

  assert.equal(first.url, "https://html.duckduckgo.com/html/");
  assert.deepEqual(first.form, {
    q: "rust programming language",
    b: "",
    kl: "wt-wt",
    df: "",
  });
  assert.equal(first.headers?.referer, "https://html.duckduckgo.com/");
  assert.equal(first.headers?.origin, "https://html.duckduckgo.com");
  assert.deepEqual(first.safari, { http2: true });

  // The form of the next page works on both, whichever it came from.
  duckduckgoEngine.updateSession(
    response(fixture("lite-page1-rust-programming-language.html")),
    query(),
    ctx,
  );
  const next = query({ page: 2 });
  const { form } = duckduckgoEngine.buildRequest(next, ctx);

  assert.equal(form.s, "10");
  assert.equal(form.dc, "11");
  assert.equal(form.vqd, "4-158586583572741123919148402875221583823");
  assert.deepEqual(duckduckgoEngine.buildFallbackRequest(next, ctx).form, form);
});

test("duckduckgo pauses briefly after a refused web search", () => {
  const block = (url) =>
    duckduckgoEngine.detectBlock(response("", 202), {
      selectors,
      request: { url, method: "POST" },
    });

  assert.equal(block("https://lite.duckduckgo.com/lite/").pauseMs, 60_000);
  assert.equal(block("https://html.duckduckgo.com/html/").pauseMs, 60_000);
  assert.equal(block("https://duckduckgo.com/i.js?q=x").pauseMs, undefined);
});

test("duckduckgo buildRequest: page 2 replays the cached next-page form", () => {
  const ctx = context();
  const q = query();

  duckduckgoEngine.updateSession(
    response(fixture("page1-rust-programming-language.html")),
    q,
    ctx,
  );

  const request = duckduckgoEngine.buildRequest({ ...q, page: 2 }, ctx);
  assert.deepEqual(request.form, {
    q: "rust programming language",
    s: "10",
    nextParams: "",
    v: "l",
    o: "json",
    dc: "12",
    api: "d.js",
    vqd: "4-158710070488281876474429934415852240751",
    kl: "wt-wt",
    df: "",
  });

  duckduckgoEngine.updateSession(
    response(fixture("page2-rust-programming-language.html")),
    { ...q, page: 2 },
    ctx,
  );
  const page3 = duckduckgoEngine.buildRequest({ ...q, page: 3 }, ctx);
  assert.equal(page3.form?.s, "25");
  assert.equal(page3.form?.dc, "28");

  // The cache is keyed by every query parameter that changes the results.
  const otherRegion = duckduckgoEngine.buildRequest(
    { ...q, page: 2, language: "de" },
    ctx,
  );
  assert.equal(otherRegion.form?.dc, "11");
  assert.equal(otherRegion.form?.kl, "de-de");
});

test("duckduckgo buildRequest: cold page N computes offsets and reuses vqd", () => {
  const ctx = context();
  const cold = duckduckgoEngine.buildRequest(query({ page: 3 }), ctx);

  assert.equal(cold.form?.s, "25");
  assert.equal(cold.form?.dc, "26");
  assert.equal(cold.form?.vqd, undefined);
  assert.deepEqual(coldOffset(2), { s: "10", dc: "11" });

  duckduckgoEngine.updateSession(
    response(fixture("page1-rust-programming-language.html")),
    query(),
    ctx,
  );
  const warm = duckduckgoEngine.buildRequest(query({ page: 4 }), ctx);
  assert.equal(warm.form?.s, "40");
  assert.equal(warm.form?.vqd, "4-158710070488281876474429934415852240751");
});

test("duckduckgo updateSession never throws and ignores non-200 pages", () => {
  const ctx = context();

  duckduckgoEngine.updateSession(response("<<<not html", 200), query(), ctx);
  duckduckgoEngine.updateSession(
    response(fixture("challenge-202.html"), 202),
    query(),
    ctx,
  );
  duckduckgoEngine.updateSession(response(""), query(), {
    session: ctx.session,
    selectors: { ...selectors, nextPage: undefined },
  });

  assert.equal(ctx.session.pageForms.size, 0);
  assert.equal(ctx.session.vqd.size, 0);
});

test("duckduckgo buildRequest: language maps to region", () => {
  const ctx = context();
  const cases = [
    [undefined, "wt-wt"],
    ["en", "wt-wt"],
    ["en-US", "us-en"],
    ["en-GB", "uk-en"],
    ["de", "de-de"],
    ["de-CH", "ch-de"],
    ["de-AT", "at-de"],
    ["fr-CH", "ch-fr"],
    ["ja", "jp-jp"],
    ["zh-TW", "tw-tzh"],
    ["pt-BR", "br-pt"],
    ["de-LU", "de-de"],
    ["zh-Hant-TW", "tw-tzh"],
    ["en-UK", "uk-en"],
    ["xx", "wt-wt"],
  ];

  for (const [language, region] of cases) {
    assert.equal(regionFor(language), region, `language ${language}`);
    const request = duckduckgoEngine.buildRequest(query({ language }), ctx);
    assert.equal(request.form?.kl, region);
  }

  assert.equal(
    duckduckgoEngine.buildRequest(query({ language: "de-CH" }), ctx).headers?.[
      "accept-language"
    ],
    "de-CH,de;q=0.9,en;q=0.8",
  );
});

test("duckduckgo buildRequest: safe search and time range", () => {
  const ctx = context();
  const cookie = (safeSearch) =>
    duckduckgoEngine.buildRequest(query({ safeSearch }), ctx).headers?.cookie;

  assert.equal(cookie(0), "kp=-2");
  assert.equal(cookie(1), "kp=-1");
  assert.equal(cookie(2), "kp=1");

  for (const [timeRange, df] of [
    ["day", "d"],
    ["week", "w"],
    ["month", "m"],
    ["year", "y"],
    [undefined, ""],
  ]) {
    const request = duckduckgoEngine.buildRequest(query({ timeRange }), ctx);
    assert.equal(request.form?.df, df);
  }
});

test("duckduckgo unwrapResultUrl", () => {
  assert.equal(
    unwrapResultUrl(
      "//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&rut=abc",
    ),
    "https://example.com/a?b=1",
  );
  assert.equal(
    unwrapResultUrl("https://duckduckgo.com/y.js?ad_domain=udemy.com"),
    undefined,
  );
  assert.equal(
    unwrapResultUrl("https://rust-lang.org/"),
    "https://rust-lang.org/",
  );
  assert.equal(unwrapResultUrl("//example.org/x"), "https://example.org/x");
  assert.equal(unwrapResultUrl("//duckduckgo.com/l/?rut=abc"), undefined);
  assert.equal(
    unwrapResultUrl("https://duckduckgo.com/about"),
    "https://duckduckgo.com/about",
  );
});

test("duckduckgo parseResultDate", () => {
  assert.equal(
    parseResultDate("2024-03-15T00:00:00.0000000"),
    "2024-03-15T00:00:00.000Z",
  );
  assert.equal(parseResultDate("  2026-12-10"), "2026-12-10T00:00:00.000Z");
  assert.equal(parseResultDate("yesterday"), undefined);
  assert.equal(parseResultDate(undefined), undefined);
});

test("duckduckgo prepare: fetches page 1 once for a cold page N", async () => {
  const ctx = context();
  const requests = [];
  const fetchPage = async (request) => {
    requests.push(request);
    return response(fixture("page1-rust-programming-language.html"));
  };

  await duckduckgoEngine.prepare(query(), ctx, fetchPage);
  assert.equal(requests.length, 0, "page 1 needs no warm-up");

  await duckduckgoEngine.prepare(query({ page: 3 }), ctx, fetchPage);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].form.q, "rust programming language");
  assert.equal(requests[0].form.s, undefined);

  const page3 = duckduckgoEngine.buildRequest(query({ page: 3 }), ctx);
  assert.equal(page3.form?.s, "25");
  assert.equal(page3.form?.vqd, "4-158710070488281876474429934415852240751");

  // Token and page-2 form are cached now: no further warm-up requests.
  await duckduckgoEngine.prepare(query({ page: 2 }), ctx, fetchPage);
  await duckduckgoEngine.prepare(query({ page: 3 }), ctx, fetchPage);
  assert.equal(requests.length, 1);
});

test("duckduckgo prepare: a challenge on both pages is a block", async () => {
  const urls = [];

  await assert.rejects(
    duckduckgoEngine.prepare(query({ page: 2 }), context(), async (request) => {
      urls.push(request.url);
      return response(fixture("challenge-202.html"), 202);
    }),
    EngineBlockedError,
  );
  assert.deepEqual(urls, [
    "https://lite.duckduckgo.com/lite/",
    "https://html.duckduckgo.com/html/",
  ]);
});

test("duckduckgo prepare: the other page can stand in for the refused one", async () => {
  const ctx = context();

  await duckduckgoEngine.prepare(query({ page: 2 }), ctx, async ({ url }) =>
    url.includes("lite")
      ? response(fixture("challenge-202.html"), 202)
      : response(fixture("page1-rust-programming-language.html")),
  );
  assert.equal(
    duckduckgoEngine.buildRequest(query({ page: 2 }), ctx).form.vqd,
    "4-158710070488281876474429934415852240751",
  );
});

test("duckduckgo: a bang in the query is quoted, on every kind of request", () => {
  // Unquoted, DuckDuckGo answers 303 to the other site: a parser failure.
  const ctx = context();
  const q = query({ query: "!w rust" });
  assert.equal(duckduckgoEngine.buildRequest(q, ctx).form.q, "'!w' rust");
  assert.equal(
    duckduckgoEngine.buildRequest({ ...q, page: 3 }, ctx).form.q,
    "'!w' rust",
  );
  assert.equal(
    new URL(duckBrowserPage(q, "images").url).searchParams.get("q"),
    "'!w' rust",
  );
});

test("a feed token counts, even on a page sent with HTTP 202", async () => {
  const request = { method: "GET", url: "https://duckduckgo.com/?q=rust" };
  const token = (status, body) =>
    fetchFeedToken(
      request,
      async () => ({ status, url: request.url, headers: new Headers(), body }),
      selectors,
    );
  const page = '<script>vqd="4-123";</script>';

  assert.equal(await token(200, page), "4-123");
  assert.equal(await token(202, page), "4-123");
  for (const [status, body] of [
    [202, ""],
    [202, `${fixture("challenge-202.html")}${page}`],
    [403, page],
  ])
    await assert.rejects(token(status, body), { name: "EngineBlockedError" });
  await assert.rejects(token(200, ""), { name: "EngineParseError" });
});
