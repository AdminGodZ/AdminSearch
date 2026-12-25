import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  biasFor,
  isAltchaPage,
  mojeekEngine,
  normalizeResultUrl,
  offsetFor,
  parseMojeekDate,
  parseTotalResults,
  sinceFor,
} from "../src/server/engines/mojeek.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import {
  EngineBlockedError,
  EngineParseError,
} from "../src/server/engines/types.ts";

// All fixtures are live captures from 2026-12-12 (requests sent with
// date=1). altcha-challenge.html is the proof-of-work page Mojeek serves
// without a `chllg` cookie; captcha-challenge.json is its /captcha/challenge
// response (solution: counter 227).

const selectors = getBundledEngineSelectors("mojeek");

function fixture(name) {
  return readFileSync(
    new URL(`./fixtures/engines/mojeek/${name}`, import.meta.url),
    "utf8",
  );
}

function context() {
  return { session: mojeekEngine.createSession(), selectors };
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
    url: "https://www.mojeek.com/search?q=rust+programming+language",
    headers: new Headers({ "content-type": "text/html; charset=UTF-8" }),
    body,
  };
}

function blockContext(q = query()) {
  return { selectors, request: mojeekEngine.buildRequest(q, context()) };
}

function requestUrl(overrides) {
  return new URL(mojeekEngine.buildRequest(query(overrides), context()).url);
}

const resultFixtures = [
  { file: "rust-page1.html", query: query(), minResults: 10 },
  { file: "rust-page2.html", query: query({ page: 2 }), minResults: 10 },
  {
    file: "de-schroedinger-katze.html",
    query: query({ query: "Schrödinger Katze Erklärung", language: "de" }),
    minResults: 10,
  },
  {
    file: "time-range-month.html",
    query: query({ query: "rust release", timeRange: "month" }),
    minResults: 10,
  },
  {
    file: "misspelled.html",
    query: query({ query: "rust programing langauge", safeSearch: 0 }),
    minResults: 10,
  },
];
const noResultsQuery = query({ query: "zqxjvkwpfhq qvxzkjw blorptangle" });

for (const { file, query: q } of [
  ...resultFixtures,
  { file: "no-results.html", query: noResultsQuery },
]) {
  test(`mojeek parse snapshot: ${file}`, (t) => {
    t.assert.snapshot(mojeekEngine.parse(fixture(file), q, context()));
  });
}

for (const { file, query: q, minResults } of resultFixtures) {
  test(`mojeek parse quality: ${file}`, () => {
    const page = mojeekEngine.parse(fixture(file), q, context());
    const { results } = page;

    assert.ok(
      results.length >= minResults,
      `expected >= ${minResults} results, got ${results.length}`,
    );
    assert.equal(page.hasMore, true);
    assert.ok((page.totalResults ?? 0) > results.length);

    for (const result of results) {
      const url = new URL(result.url);
      assert.match(url.protocol, /^https?:$/u);
      assert.doesNotMatch(url.hostname, /(^|\.)mojeek\./u, result.url);
      assert.ok(result.title.trim().length > 0, "empty title");
      assert.doesNotMatch(result.title, /sponsored/iu);
      assert.match(result.publishedAt ?? "", /^\d{4}-\d\d-\d\dT/u);
    }

    const withSnippet = results.filter((result) => result.snippet).length;
    assert.ok(
      withSnippet >= Math.ceil(results.length * 0.8),
      `only ${withSnippet}/${results.length} results have snippets`,
    );
  });
}

test("mojeek page 1: clustered results, no infobox or site links", () => {
  const { results, suggestions, totalResults } = mojeekEngine.parse(
    fixture("rust-page1.html"),
    query(),
    context(),
  );

  assert.equal(results[0].url, "https://rust-lang.org/");
  assert.equal(results[0].title, "Rust Programming Language");
  assert.equal(results[0].publishedAt, "2025-12-02T01:41:00.000Z");
  // r5 is a "clu-result" (second hit from doc.rust-lang.org).
  assert.ok(
    results.some((r) => r.url === "https://doc.rust-lang.org/stable/book/"),
  );
  assert.deepEqual(suggestions, []);
  assert.equal(totalResults, 860_892);
});

test("mojeek page 2 continues page 1 without overlap", () => {
  const first = mojeekEngine.parse(
    fixture("rust-page1.html"),
    query(),
    context(),
  );
  const second = mojeekEngine.parse(
    fixture("rust-page2.html"),
    query({ page: 2 }),
    context(),
  );
  const firstUrls = new Set(first.results.map((r) => r.url));

  assert.ok(!second.results.some((r) => firstUrls.has(r.url)));
});

test("mojeek spelling suggestion", () => {
  const { suggestions } = mojeekEngine.parse(
    fixture("misspelled.html"),
    query({ query: "rust programing langauge" }),
    context(),
  );
  assert.deepEqual(suggestions, ["rust programing language"]);
});

test("mojeek time-range results are dated inside the range", () => {
  const { results } = mojeekEngine.parse(
    fixture("time-range-month.html"),
    query({ query: "rust release", timeRange: "month" }),
    context(),
  );

  // Captured with since=20261111.
  for (const result of results) {
    assert.ok(result.publishedAt >= "2026-11-11", result.publishedAt);
  }
});

test("mojeek no-results page returns [] without throwing", () => {
  const page = mojeekEngine.parse(
    fixture("no-results.html"),
    noResultsQuery,
    context(),
  );

  assert.deepEqual(page.results, []);
  assert.equal(page.hasMore, false);
  assert.equal(page.totalResults, 0);
});

test("mojeek no-results text in a snippet does not hide broken selectors", () => {
  const html = fixture("rust-page1.html").replace(
    '<p class="s">In 2018,',
    '<p class="s">No pages found matching: rust. In 2018,',
  );
  assert.ok(html.includes("No pages found matching"));
  const broken = {
    ...selectors,
    result: { ...selectors.result, title: { selector: ".no-such-title" } },
  };

  assert.throws(
    () =>
      mojeekEngine.parse(html, query(), { ...context(), selectors: broken }),
    (error) =>
      error instanceof EngineParseError &&
      /result blocks but none had a usable title/u.test(error.message),
  );
  // With working selectors the same page still parses normally.
  assert.ok(mojeekEngine.parse(html, query(), context()).results.length > 0);
  // The phrase outside the real empty-state container is no marker either.
  assert.throws(
    () =>
      mojeekEngine.parse(
        '<html><body><ul><li><p class="s">No pages found matching: x</p></li></ul></body></html>',
        query(),
        context(),
      ),
    EngineParseError,
  );
});

test("mojeek junk HTML and the challenge page throw EngineParseError", () => {
  for (const html of [
    "<html><body>hi</body></html>",
    fixture("altcha-challenge.html"),
  ]) {
    assert.throws(
      () => mojeekEngine.parse(html, query(), context()),
      EngineParseError,
    );
  }
});

test("mojeek detectBlock", () => {
  assert.deepEqual(
    mojeekEngine.detectBlock(
      response(fixture("altcha-challenge.html")),
      blockContext(),
    ),
    { kind: "captcha", detail: "ALTCHA verification page (HTTP 200)" },
  );
  assert.equal(
    mojeekEngine.detectBlock(response("", 429), blockContext())?.kind,
    "rate-limited",
  );
  assert.deepEqual(
    mojeekEngine.detectBlock(
      response(
        "<html><body><p>Sorry, your network appears to be sending automated queries.</p></body></html>",
        403,
      ),
      blockContext(),
    ),
    { kind: "forbidden", detail: "HTTP 403 (automated queries)" },
  );
  assert.equal(
    mojeekEngine.detectBlock(response("oops", 503), blockContext())?.kind,
    "unexpected",
  );

  for (const file of [
    "rust-page1.html",
    "rust-page2.html",
    "de-schroedinger-katze.html",
    "no-results.html",
    "time-range-month.html",
    "misspelled.html",
  ]) {
    assert.equal(
      mojeekEngine.detectBlock(response(fixture(file)), blockContext()),
      null,
      file,
    );
  }

  // A result mentioning CAPTCHAs is not a challenge page.
  const mention = fixture("rust-page1.html").replace(
    "The Rust Programming Language Blog",
    "How ALTCHA captcha widgets work",
  );
  assert.equal(
    mojeekEngine.detectBlock(response(mention), blockContext()),
    null,
  );
});

test("mojeek buildRequest page 1 and page 2", () => {
  const first = mojeekEngine.buildRequest(query(), context());
  const url = new URL(first.url);

  assert.equal(first.method, "GET");
  assert.equal(url.origin + url.pathname, "https://www.mojeek.com/search");
  assert.equal(url.searchParams.get("q"), "rust programming language");
  // s=0 / an explicit first-page offset gets the request blocked.
  assert.equal(url.searchParams.has("s"), false);
  assert.equal(url.searchParams.has("lb"), false);
  assert.equal(url.searchParams.has("arc"), false);
  assert.deepEqual(first.cookies, { arc: "none" });
  assert.equal(url.searchParams.get("date"), "1");

  assert.equal(requestUrl({ page: 2 }).searchParams.get("s"), "11");
  assert.equal(requestUrl({ page: 3 }).searchParams.get("s"), "21");
  assert.equal(offsetFor(0), undefined);
  assert.equal(offsetFor(1), undefined);
  assert.equal(offsetFor(5), "41");
});

test("mojeek language and region bias travel as cookies", () => {
  const cookies = (language) =>
    mojeekEngine.buildRequest(query({ language }), context()).cookies;

  assert.deepEqual(cookies("de"), { arc: "none", lb: "de" });
  assert.deepEqual(cookies("de-CH"), { arc: "ch", lb: "de" });
  assert.deepEqual(cookies("en-GB"), { arc: "gb", lb: "en" });
  assert.deepEqual(cookies("en-US"), { arc: "us", lb: "en" });
  // Mojeek offers no Japanese language bias; the region still applies.
  assert.deepEqual(cookies("ja-JP"), { arc: "jp" });
  assert.deepEqual(biasFor("zh"), { arc: "none" });
  assert.deepEqual(biasFor("en-uk"), { lb: "en", arc: "gb" });
  assert.deepEqual(biasFor(undefined), { arc: "none" });
});

test("mojeek safeSearch mapping", () => {
  assert.equal(requestUrl({ safeSearch: 0 }).searchParams.get("safe"), "0");
  assert.equal(requestUrl({ safeSearch: 1 }).searchParams.get("safe"), "1");
  assert.equal(requestUrl({ safeSearch: 2 }).searchParams.get("safe"), "1");
});

test("mojeek timeRange mapping", () => {
  const now = new Date("2026-12-12T08:00:00Z");

  assert.equal(sinceFor("day", now), "20261211");
  assert.equal(sinceFor("week", now), "20261205");
  assert.equal(sinceFor("month", now), "20261111");
  assert.equal(sinceFor("year", now), "20251211");

  assert.equal(requestUrl({}).searchParams.has("since"), false);
  assert.match(
    requestUrl({ timeRange: "week" }).searchParams.get("since") ?? "",
    /^\d{8}$/u,
  );
});

test("mojeek normalizeResultUrl", () => {
  assert.equal(
    normalizeResultUrl("https://www.rust-lang.org/"),
    "https://www.rust-lang.org/",
  );
  assert.equal(normalizeResultUrl("/search?q=rust&s=11"), undefined);
  assert.equal(normalizeResultUrl("/about/"), undefined);
  assert.equal(
    normalizeResultUrl("https://www.mojeek.com/search?q=rust"),
    undefined,
  );
  // Mojeek ranks its own pages for "mojeek".
  for (const own of [
    "https://www.mojeek.com/",
    "https://www.mojeek.com/about/",
  ]) {
    assert.equal(normalizeResultUrl(own), own);
  }
  assert.equal(
    normalizeResultUrl("https://www.mojeek.co.uk/ads/click?id=1"),
    undefined,
  );
  assert.equal(
    normalizeResultUrl("https://blog.mojeek.com/2024/01/post.html"),
    "https://blog.mojeek.com/2024/01/post.html",
  );
  assert.equal(normalizeResultUrl("javascript:alert(1)"), undefined);
  assert.equal(normalizeResultUrl(undefined), undefined);
});

test("mojeek parseMojeekDate and parseTotalResults", () => {
  assert.equal(
    parseMojeekDate("02 Dec 2025 01:41"),
    "2025-12-02T01:41:00.000Z",
  );
  assert.equal(parseMojeekDate("4 Jul 2024"), "2024-07-04T00:00:00.000Z");
  assert.equal(parseMojeekDate("31 Feb 2025 10:00"), undefined);
  assert.equal(parseMojeekDate("02 Foo 2025 01:41"), undefined);
  assert.equal(parseMojeekDate("yesterday"), undefined);
  assert.equal(parseMojeekDate(undefined), undefined);

  assert.equal(
    parseTotalResults("Results 1 to 10 from 860,892 in 0.08s"),
    860_892,
  );
  assert.equal(parseTotalResults("Results 0 to 0 from 0 in 0.07s"), 0);
  assert.equal(parseTotalResults("nothing"), undefined);
});

// clearChallenge: the network is a stub that serves the captured challenge.

const challengeJson = fixture("captcha-challenge.json");

function stubFetch({ verifyBody = '{"ok":true,"verified":true}' } = {}) {
  const calls = [];
  const fetchPage = async (request) => {
    calls.push(request);
    const path = new URL(request.url).pathname;

    if (path === "/captcha/challenge") {
      return { ...response(challengeJson), url: request.url };
    }

    if (path === "/captcha/verify") {
      return { ...response(verifyBody), url: request.url };
    }

    throw new Error(`unexpected request ${request.url}`);
  };
  return { calls, fetchPage };
}

test("mojeek clearChallenge solves and submits the ALTCHA challenge", async () => {
  const outcomes = [];
  const ctx = { ...context(), onCheck: (outcome) => outcomes.push(outcome) };
  const { calls, fetchPage } = stubFetch();
  const cleared = await mojeekEngine.clearChallenge(
    response(fixture("altcha-challenge.html")),
    ctx,
    fetchPage,
  );

  assert.equal(cleared, true);
  assert.deepEqual(
    calls.map((call) => [call.method, call.url]),
    [
      ["GET", "https://www.mojeek.com/captcha/challenge"],
      ["POST", "https://www.mojeek.com/captcha/verify"],
    ],
  );

  const verify = calls[1];
  assert.equal(verify.headers["x-requested-with"], "XMLHttpRequest");
  const payload = JSON.parse(
    Buffer.from(verify.form.altcha, "base64").toString("utf8"),
  );
  assert.deepEqual(payload.challenge, JSON.parse(challengeJson));
  assert.equal(payload.solution.counter, 227);
  assert.match(
    payload.solution.derivedKey,
    /^a3c9f24ad2d14a13b8c9cf4a38b101b2/u,
  );
  assert.equal(outcomes.length, 1);
  assert.match(outcomes[0], /^passed, solved in \d+ ms$/u);
  assert.equal(ctx.session.altcha.inflight, undefined);
});

test("mojeek clearChallenge shares one solve between concurrent queries", async () => {
  const ctx = context();
  const { calls, fetchPage } = stubFetch();
  const page = response(fixture("altcha-challenge.html"));
  const results = await Promise.all([
    mojeekEngine.clearChallenge(page, ctx, fetchPage),
    mojeekEngine.clearChallenge(page, ctx, fetchPage),
    mojeekEngine.clearChallenge(page, ctx, fetchPage),
  ]);

  assert.deepEqual(results, [true, true, true]);
  assert.equal(calls.length, 2);
});

test("mojeek clearChallenge reports a rejected solution and cools down", async () => {
  const outcomes = [];
  const ctx = { ...context(), onCheck: (outcome) => outcomes.push(outcome) };
  const { calls, fetchPage } = stubFetch({
    verifyBody: '{"ok":false,"verified":false,"error":"bad"}',
  });
  const page = response(fixture("altcha-challenge.html"));

  assert.equal(await mojeekEngine.clearChallenge(page, ctx, fetchPage), false);
  assert.equal(calls.length, 2);

  // No second attempt during the cool-down.
  assert.equal(await mojeekEngine.clearChallenge(page, ctx, fetchPage), false);
  assert.equal(calls.length, 2);
  assert.deepEqual(outcomes, ["failed: solution rejected (HTTP 200)"]);
});

test("mojeek clearChallenge never touches other CAPTCHAs", async () => {
  const { calls, fetchPage } = stubFetch();
  const human = fixture("altcha-challenge.html").replace(
    "</body>",
    '<div class="g-recaptcha" data-sitekey="x"></div><script src="https://www.google.com/recaptcha/api.js"></script></body>',
  );

  assert.equal(isAltchaPage(fixture("altcha-challenge.html"), selectors), true);
  assert.equal(isAltchaPage(human, selectors), false);
  assert.equal(isAltchaPage(fixture("rust-page1.html"), selectors), false);
  assert.equal(
    await mojeekEngine.clearChallenge(response(human), context(), fetchPage),
    false,
  );
  assert.equal(
    await mojeekEngine.clearChallenge(
      response('<div class="captcha-wrap"><img src="/captcha.png"></div>'),
      context(),
      fetchPage,
    ),
    false,
  );
  assert.equal(calls.length, 0);
});

test("mojeek clearChallenge treats a malformed challenge as not cleared", async () => {
  const outcomes = [];
  const ctx = { ...context(), onCheck: (outcome) => outcomes.push(outcome) };
  const fetchPage = async (request) => ({
    ...response('{"unexpected":true}'),
    url: request.url,
  });

  assert.equal(
    await mojeekEngine.clearChallenge(
      response(fixture("altcha-challenge.html")),
      ctx,
      fetchPage,
    ),
    false,
  );
  assert.deepEqual(outcomes, [
    "failed: v1 challenge needs a known algorithm and a salt",
  ]);
});

test("mojeek clearChallenge retries with a fresh verification instead of verifying again", async () => {
  const ctx = context();
  const { calls, fetchPage } = stubFetch();
  const page = response(fixture("altcha-challenge.html"));

  assert.equal(await mojeekEngine.clearChallenge(page, ctx, fetchPage), true);
  assert.equal(calls.length, 2);
  assert.equal(typeof ctx.session.altcha.verifiedAt, "number");

  // A request sent before that verification comes back challenged.
  assert.equal(await mojeekEngine.clearChallenge(page, ctx, fetchPage), true);
  assert.equal(calls.length, 2, "no second verification");
});

for (const [endpoint, code, kind] of [
  ["challenge", 429, "rate-limited"],
  ["challenge", 403, "forbidden"],
  ["verify", 429, "rate-limited"],
  ["verify", 403, "forbidden"],
]) {
  test(`mojeek clearChallenge reports a ${code} from /captcha/${endpoint} as a network block`, async () => {
    const ctx = context();
    const calls = [];
    const fetchPage = async (request) => {
      calls.push(request.url);
      const path = new URL(request.url).pathname;
      const body = path === "/captcha/challenge" ? challengeJson : "";
      return {
        ...response(body, path === `/captcha/${endpoint}` ? code : 200),
        url: request.url,
      };
    };
    const page = response(fixture("altcha-challenge.html"));
    const waiters = await Promise.allSettled([
      mojeekEngine.clearChallenge(page, ctx, fetchPage),
      mojeekEngine.clearChallenge(page, ctx, fetchPage),
    ]);

    for (const waiter of waiters) {
      assert.equal(waiter.status, "rejected");
      assert.ok(waiter.reason instanceof EngineBlockedError);
      assert.equal(waiter.reason.signal.kind, kind);
      assert.equal(
        waiter.reason.signal.detail,
        `HTTP ${code} (${endpoint} endpoint)`,
      );
    }
    assert.equal(calls.length, endpoint === "challenge" ? 1 : 2);
    assert.equal(ctx.session.altcha.inflight, undefined);
  });
}
