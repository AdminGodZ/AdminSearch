import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  braveCookies,
  braveCountryFor,
  braveEngine,
  classifyBraveHref,
  detectBraveBlock,
  parseBraveDate,
  parseBraveSerp,
  parseGoLinkInterstitial,
  resolveCloakedEntries,
  shownAddress,
  splitDatePrefix,
} from "../src/server/engines/brave.ts";
import { createBravePasses } from "../src/server/engines/brave-pow.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import {
  EngineBlockedError,
  EngineParseError,
} from "../src/server/engines/types.ts";

const fixtureDir = new URL("./fixtures/engines/brave/", import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixtureDir), "utf8");

const selectors = getBundledEngineSelectors("brave");
const ctx = () => ({ session: braveEngine.createSession(), selectors });
const query = (overrides = {}) => ({
  query: "rust programming language",
  page: 1,
  safeSearch: 1,
  ...overrides,
});

const SERP_FIXTURES = {
  "rust-page1.html": query(),
  "rust-page2.html": query({ page: 2 }),
  "de-kaesespaetzle.html": query({
    query: "Käsespätzle Rezept",
    language: "de",
    safeSearch: 0,
  }),
  "no-results.html": query({
    query: "site:qxvzjkwplmfrtghn.invalid qxvzjkwplm",
  }),
};

const GO_PATH = /^\/go\/v1\/[\w-]+$/u;

// Brave cloaks every organic link today. To exercise the plain-link path on
// real markup, swap each cloaked href for a stable fake target.
function uncloak(html) {
  const targets = new Map();
  return html.replace(/href="(\/go\/v1\/[\w-]+)"/gu, (_match, path) => {
    if (!targets.has(path)) {
      targets.set(path, `https://site${targets.size + 1}.example/page`);
    }
    return `href="${targets.get(path)}"`;
  });
}

// Shows a menu path above every result, as Brave does for about half of them.
// Then no address can be read from the page and all of them stay cloaked.
const allCloaked = (name) =>
  readFixture(name).replaceAll(/\bpath:"(?=[›"])/gu, 'path:"  › home  ');

// A link token for an address: only its length matters.
const linkFor = (url) =>
  `/go/v1/${Buffer.alloc(115 + url.length, 1).toString("base64url")}`;

// Swaps the query Brave echoed into a page for another one, escaped the way
// Brave's SvelteKit renderer does: as a JS string literal inside inline
// scripts, and (worst case for detection) with only & and < escaped as
// text everywhere else.
function reflectQuery(html, original, replacement) {
  const inScript = JSON.stringify(replacement)
    .slice(1, -1)
    .replaceAll("<", "\\u003C");
  const asText = replacement.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return html
    .split(/(<script\b[^>]*>[\s\S]*?<\/script>)/u)
    .map((part) =>
      part.replaceAll(original, part.startsWith("<script") ? inScript : asText),
    )
    .join("");
}

// Serves Brave's real interstitial page with the destination swapped in.
function interstitialFetcher(targetFor) {
  const template = readFixture("go-interstitial.html");
  const original = "https://en.wikipedia.org/wiki/Rust_(programming_language)";
  const calls = [];

  const fetchPage = async (request) => {
    calls.push(request);
    const path = new URL(request.url).pathname;
    const target = targetFor(path, calls.length);

    if (target instanceof Error) {
      throw target;
    }

    return {
      status: 200,
      url: request.url,
      headers: new Headers(),
      body: template.replaceAll(original, target),
    };
  };

  return { fetchPage, calls };
}

function assertCleanResults(results) {
  for (const result of results) {
    const url = new URL(result.url);
    assert.match(url.protocol, /^https?:$/u, result.url);
    assert.notEqual(url.hostname, "search.brave.com", result.url);
    assert.doesNotMatch(url.pathname, /^\/go\//u, result.url);
    assert.ok(result.title.trim().length > 0, `empty title for ${result.url}`);
  }
}

describe("brave fixtures: snapshots", () => {
  for (const [name, q] of Object.entries(SERP_FIXTURES)) {
    test(name, (t) => {
      const html = readFixture(name);
      let parsed;

      try {
        parsed = braveEngine.parse(html, q, ctx());
      } catch (error) {
        assert.ok(error instanceof EngineParseError);
        parsed = { error: error.message };
      }

      t.assert.snapshot({
        parse: parsed,
        serp: parseBraveSerp(html, selectors),
      });
    });
  }

  test("go-interstitial.html", (t) => {
    t.assert.snapshot(
      parseGoLinkInterstitial(readFixture("go-interstitial.html"), selectors),
    );
  });
});

describe("brave parse", () => {
  test("a normal page yields full entries, known or behind /go/v1", () => {
    const serp = parseBraveSerp(readFixture("rust-page1.html"), selectors);

    assert.equal(serp.blockCount, 20);
    assert.equal(serp.entries.length, 20);
    assert.ok(serp.hasMore);
    assert.ok(serp.suggestions.length >= 4);
    assert.ok(serp.suggestions.includes("rust programming language pdf"));

    for (const entry of serp.entries) {
      if (entry.url) assert.equal(entry.goPath, undefined);
      else assert.match(entry.goPath, GO_PATH);
      assert.ok(entry.title.length > 0);
    }

    const known = serp.entries.filter((entry) => entry.url);
    assert.equal(known.length, 13);
    assertCleanResults(known);
    assert.equal(
      serp.entries[1].url,
      "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    );

    const withSnippet = serp.entries.filter((entry) => entry.snippet);
    assert.ok(withSnippet.length >= 18, `${withSnippet.length} snippets`);
  });

  test("parse refuses a page whose links are all cloaked", () => {
    assert.throws(
      () => braveEngine.parse(allCloaked("rust-page1.html"), query(), ctx()),
      (error) =>
        error instanceof EngineParseError &&
        /all 20 results use cloaked \/go\/v1 links/u.test(error.message),
    );
  });

  test("plain links on real markup become clean results", () => {
    const page = braveEngine.parse(
      uncloak(readFixture("rust-page1.html")),
      query(),
      ctx(),
    );

    assert.ok(page.results.length >= 8, `${page.results.length} results`);
    assert.equal(page.results.length, 20);
    assert.ok(page.hasMore);
    assertCleanResults(page.results);
    assert.ok(page.results.filter((r) => r.snippet).length >= 18);
    // The video/news/discussion clusters are not web results.
    assert.ok(page.results.every((r) => !r.url.includes("youtube.com/watch")));
  });

  test("date prefixes become publishedAt and leave the snippet", () => {
    const page = braveEngine.parse(
      uncloak(readFixture("rust-page1.html")),
      query(),
      ctx(),
    );
    const wikipedia = page.results[1];
    const reddit = page.results[3];

    // "2 days ago -" is stripped but is not a real date.
    assert.equal(wikipedia.publishedAt, undefined);
    assert.match(wikipedia.snippet, /^Rust is a general-purpose/u);
    // "January 27, 2025 -"
    assert.equal(reddit.publishedAt, "2025-01-27");
    assert.match(reddit.snippet, /^Dive into Rust/u);

    for (const result of page.results) {
      assert.doesNotMatch(result.snippet ?? "", /^\S+ \d{1,2}, \d{4} -/u);
      assert.doesNotMatch(result.snippet ?? "", /^\d+ \w+ ago -/u);
    }
  });

  test("non-ASCII page parses with German results", () => {
    const page = braveEngine.parse(
      uncloak(readFixture("de-kaesespaetzle.html")),
      SERP_FIXTURES["de-kaesespaetzle.html"],
      ctx(),
    );

    assert.equal(page.results.length, 20);
    assertCleanResults(page.results);
    assert.ok(page.results.some((r) => r.title.includes("Käsespätzle")));
    assert.ok(page.suggestions.includes("käsespätzle rezept original"));
    // Recipe snippets carry dates too.
    assert.equal(page.results[0].publishedAt, "2026-09-09");
  });

  test("page 2 parses and links to page 3", () => {
    const page = braveEngine.parse(
      uncloak(readFixture("rust-page2.html")),
      query({ page: 2 }),
      ctx(),
    );

    assert.equal(page.results.length, 20);
    assert.ok(page.hasMore);
    assertCleanResults(page.results);
  });

  test("hasMore is false on the last page Brave serves", () => {
    const page = braveEngine.parse(
      uncloak(readFixture("rust-page2.html")),
      query({ page: 10 }),
      ctx(),
    );
    assert.equal(page.hasMore, false);
  });

  test("no-results page returns [] without throwing", () => {
    const q = SERP_FIXTURES["no-results.html"];
    const page = braveEngine.parse(readFixture("no-results.html"), q, ctx());

    assert.deepEqual(page.results, []);
    assert.equal(page.hasMore, false);
  });

  test("junk HTML throws EngineParseError", () => {
    assert.throws(
      () => braveEngine.parse("<html><body>hi</body></html>", query(), ctx()),
      EngineParseError,
    );
  });

  test("captcha page is not mistaken for a no-results page", () => {
    assert.throws(
      () => braveEngine.parse(readFixture("captcha-429.html"), query(), ctx()),
      EngineParseError,
    );
  });
});

describe("brave cloaked link resolution", () => {
  test("interstitial fixture yields the destination", () => {
    assert.equal(
      parseGoLinkInterstitial(readFixture("go-interstitial.html"), selectors),
      "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    );
    assert.equal(
      parseGoLinkInterstitial("<html><body>nope</body></html>", selectors),
      undefined,
    );
  });

  test("resolvePage resolves every cloaked result in order", async () => {
    const { fetchPage, calls } = interstitialFetcher(
      (_path, n) => `https://resolved${n}.example/article?id=${n}`,
    );
    const page = await braveEngine.resolvePage(
      allCloaked("rust-page1.html"),
      query(),
      ctx(),
      fetchPage,
      { concurrency: 1 },
    );

    assert.equal(calls.length, 20);
    assert.ok(calls.every((call) => call.method === "GET"));
    assert.ok(calls.every((call) => GO_PATH.test(new URL(call.url).pathname)));
    assert.equal(page.results.length, 20);
    assert.equal(page.results[0].url, "https://resolved1.example/article?id=1");
    assert.equal(
      page.results[1].title,
      "Rust (programming language) - Wikipedia",
    );
    assertCleanResults(page.results);
    assert.ok(page.hasMore);
  });

  test("failed or Brave-internal resolutions are dropped, limit is honoured", async () => {
    const serp = parseBraveSerp(allCloaked("rust-page1.html"), selectors);
    const { fetchPage, calls } = interstitialFetcher((_path, n) => {
      if (n === 1) return new Error("network down");
      if (n === 2) return "https://search.brave.com/";
      return `https://ok${n}.example/`;
    });
    const resolved = await resolveCloakedEntries(
      serp.entries,
      selectors,
      fetchPage,
      { limit: 5, concurrency: 2 },
    );

    assert.equal(calls.length, 5);
    assert.equal(resolved.length, 3);
    assert.ok(resolved.every((entry) => entry.goPath === undefined));
    assertCleanResults(resolved);
  });
});

describe("brave addresses shown on the page", () => {
  const shown = (path, extra = {}) => ({
    scheme: "https",
    hostname: "en.wikipedia.org",
    path,
    ...extra,
  });

  test("an address as long as the hidden one is the target", () => {
    for (const [url, path, extra] of [
      ["https://en.wikipedia.org/wiki/Purr", "› wiki  › Purr"],
      ["https://en.wikipedia.org/wiki/Purr/", "› wiki  › Purr"],
      ["https://en.wikipedia.org/", ""],
      ["https://en.wikipedia.org/wiki/K%C3%A4se", "› wiki  › Käse"],
    ]) {
      assert.equal(shownAddress(linkFor(url), shown(path, extra)), url);
    }
  });

  test("an http address is one longer in the token", () => {
    const http = shown("› a.html", { scheme: "http" });
    assert.equal(
      shownAddress(linkFor("https://en.wikipedia.org/a.html"), http),
      "http://en.wikipedia.org/a.html",
    );
  });

  test("an address without its query is not the target", () => {
    const link = linkFor("https://news.ycombinator.com/item?id=46435308");
    const item = shown("› item", { hostname: "news.ycombinator.com" });
    assert.equal(shownAddress(link, item), undefined);
  });

  test("a menu path is not an address, even at the right length", () => {
    const link = linkFor("https://www.thetrainline.com/de-ch/bahn-fahrplan");
    const extra = { hostname: "www.thetrainline.com" };
    assert.equal(
      shownAddress(link, shown("  › home  › sbb fahrplan", extra)),
      undefined,
    );
    assert.equal(shownAddress(link, {}), undefined);
    assert.equal(shownAddress("/go/v1/", shown("› wiki")), undefined);
  });

  test("only the other links are looked up, and the order stays", async () => {
    const html = readFixture("rust-page1.html");
    const { entries } = parseBraveSerp(html, selectors);
    const { fetchPage, calls } = interstitialFetcher(
      (path) =>
        `https://ok.example/${entries.findIndex((e) => e.goPath === path)}`,
    );
    const { results } = await braveEngine.resolve(
      html,
      query(),
      ctx(),
      fetchPage,
    );

    assert.equal(calls.length, 5);
    assert.equal(results.length, 18);
    const unknown = entries.filter((entry) => entry.goPath).slice(5);
    assert.deepEqual(
      results.map((result) => result.url),
      entries
        .map((entry, index) =>
          unknown.includes(entry)
            ? ""
            : entry.url || `https://ok.example/${index}`,
        )
        .filter(Boolean),
    );
  });
});

describe("brave's own site", () => {
  test("brave.com pages are results, search.brave.com pages are not", () => {
    for (const [href, expected] of [
      ["https://brave.com/", { url: "https://brave.com/" }],
      ["https://brave.com/download/", { url: "https://brave.com/download/" }],
      ["https://search.brave.com/search?q=x", {}],
      ["/search?q=x", {}],
      ["/go/v1/abc", { goPath: "/go/v1/abc" }],
    ]) {
      assert.deepEqual(classifyBraveHref(href, selectors), expected, href);
    }
  });

  test("a cloaked link to brave.com resolves, by page or followed redirect", async () => {
    const entries = [
      { url: "", title: "Brave", goPath: "/go/v1/a" },
      { url: "", title: "Download", goPath: "/go/v1/b" },
    ];
    const { fetchPage } = interstitialFetcher(() => "https://brave.com/");
    const resolved = await resolveCloakedEntries(
      entries,
      selectors,
      // The HTTP client follows same-site redirects, brave.com included.
      async (request) =>
        request.url.endsWith("/b")
          ? {
              status: 200,
              url: "https://brave.com/download/",
              headers: new Headers(),
              body: "<html><body>Download Brave</body></html>",
            }
          : fetchPage(request),
    );
    assert.deepEqual(
      resolved.map((entry) => entry.url),
      ["https://brave.com/", "https://brave.com/download/"],
    );
  });
});

describe("brave go-link responses", () => {
  const serp = () => parseBraveSerp(allCloaked("rust-page1.html"), selectors);
  const goResponse = (request, status, { body = "", location } = {}) => ({
    status,
    url: request.url,
    headers: new Headers(location ? { location } : {}),
    body,
  });

  test("an off-site redirect resolves from Location without requesting it", async () => {
    const calls = [];
    const resolved = await resolveCloakedEntries(
      serp().entries,
      selectors,
      async (request) => {
        calls.push(request.url);
        return goResponse(request, 302, {
          location: `https://target${calls.length}.example/page?x=1`,
        });
      },
      { limit: 3, concurrency: 1 },
    );

    assert.equal(calls.length, 3);
    assert.ok(calls.every((url) => GO_PATH.test(new URL(url).pathname)));
    assert.deepEqual(
      resolved.slice(0, 3).map((entry) => entry.url),
      [
        "https://target1.example/page?x=1",
        "https://target2.example/page?x=1",
        "https://target3.example/page?x=1",
      ],
    );
    assertCleanResults(resolved);
  });

  test("a link that never answers does not cost the other results", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let n = 0;
    const page = braveEngine.resolve(
      allCloaked("rust-page1.html"),
      query(),
      ctx(),
      async (request) => {
        n += 1;
        return n === 2
          ? new Promise(() => {})
          : goResponse(request, 302, { location: `https://ok${n}.example/` });
      },
    );
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(3_000);
    assert.equal((await page).results.length, 4);
  });

  test("a page whose links all fail says so and leaves the query out", async () => {
    await assert.rejects(
      braveEngine.resolve(
        allCloaked("rust-page1.html"),
        query(),
        ctx(),
        async () => {
          throw new Error("network down");
        },
      ),
      (error) =>
        error instanceof EngineParseError &&
        /all 20 results use cloaked/u.test(error.message) &&
        !error.message.includes(query().query),
    );
  });

  test("a link page with oversized markup is dropped like a broken link", async () => {
    let n = 0;
    const page = await braveEngine.resolve(
      allCloaked("rust-page1.html"),
      query(),
      ctx(),
      async (request) => {
        n += 1;
        return n === 2
          ? goResponse(request, 200, { body: "<div>".repeat(1_000) })
          : goResponse(request, 302, { location: `https://ok${n}.example/` });
      },
    );
    assert.equal(page.results.length, 4);
  });

  test("broken links are dropped: no Location, Brave-internal target, 404", async () => {
    let n = 0;
    const resolved = await resolveCloakedEntries(
      serp().entries,
      selectors,
      async (request) => {
        n += 1;
        if (n === 1) return goResponse(request, 302);
        if (n === 2)
          return goResponse(request, 301, { location: "/search?q=x" });
        if (n === 3) return goResponse(request, 404, { body: "not found" });
        if (n === 4)
          return goResponse(request, 200, { body: "<p>no link</p>" });
        return goResponse(request, 302, { location: "https://ok.example/" });
      },
      { limit: 5, concurrency: 1 },
    );

    assert.equal(n, 5);
    assert.deepEqual(
      resolved.map((entry) => entry.url),
      ["https://ok.example/"],
    );
  });

  for (const [name, status, body, kind] of [
    ["HTTP 429", 429, "", "rate-limited"],
    ["HTTP 403", 403, "", "forbidden"],
    ["a captcha page", 200, "captcha-429.html", "captcha"],
    ["a 429 captcha page", 429, "captcha-429.html", "captcha"],
  ]) {
    test(`an interstitial answered with ${name} blocks the run`, async () => {
      const page = body ? readFixture(body) : "";
      let n = 0;
      const fetchPage = async (request) => {
        n += 1;
        return n === 2
          ? goResponse(request, status, { body: page })
          : goResponse(request, 302, { location: `https://ok${n}.example/` });
      };

      await assert.rejects(
        braveEngine.resolve(
          allCloaked("rust-page1.html"),
          query(),
          ctx(),
          fetchPage,
        ),
        (error) =>
          error instanceof EngineBlockedError &&
          error.engine === "brave" &&
          error.signal.kind === kind,
      );
    });
  }

  test("through MetaSearch a blocked interstitial bans Brave", async () => {
    const serpHtml = allCloaked("rust-page1.html");
    const requests = [];
    const meta = new MetaSearch({
      engines: [braveEngine],
      selectors: () => selectors,
      fetch: async (_engine, request) => {
        requests.push(request.url);
        const path = new URL(request.url).pathname;

        if (path === "/search") {
          return {
            status: 200,
            url: request.url,
            headers: new Headers(),
            body: serpHtml,
          };
        }

        return {
          status: 429,
          url: request.url,
          headers: new Headers(),
          body: readFixture("captcha-429.html"),
        };
      },
    });

    const result = await meta.search(query(), { bypassCache: true });
    assert.equal(result.engines[0].status, "blocked");
    assert.match(result.engines[0].reason, /captcha/u);
    assert.equal(result.allFailed, true);

    const before = requests.length;
    const again = await meta.search(query({ query: "other" }), {
      bypassCache: true,
    });
    assert.equal(again.engines[0].status, "skipped");
    assert.equal(requests.length, before);
  });
});

test("a link blocked after the page was returned still suspends Brave", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const late = Promise.withResolvers();
  let links = 0;
  const meta = new MetaSearch({
    engines: [braveEngine],
    selectors: () => selectors,
    fetch: async (_engine, request) => {
      if (new URL(request.url).pathname === "/search") {
        return {
          status: 200,
          url: request.url,
          headers: new Headers(),
          body: allCloaked("rust-page1.html"),
        };
      }

      links += 1;
      if (links > 1) await late.promise;
      return {
        status: links > 1 ? 429 : 302,
        url: request.url,
        headers: new Headers({ location: "https://ok.example/" }),
        body: "",
      };
    },
  });

  const search = meta.search(query(), { bypassCache: true });
  await flush();
  t.mock.timers.tick(3_000);
  const result = await search;
  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.results.length, 1);

  late.resolve();
  await flush();
  const again = await meta.search(query({ query: "other" }), {
    bypassCache: true,
  });
  assert.equal(again.engines[0].status, "skipped");
});

describe("brave detectBlock", () => {
  const response = (
    status,
    body,
    url = "https://search.brave.com/search?q=x",
  ) => ({
    status,
    url,
    headers: new Headers(),
    body,
  });

  test("the captcha / proof-of-work page served with 429", () => {
    const signal = braveEngine.detectBlock(
      response(429, readFixture("captcha-429.html")),
    );
    assert.equal(signal?.kind, "captcha");
  });

  test("the same page is a captcha even with status 200", () => {
    const signal = braveEngine.detectBlock(
      response(200, readFixture("captcha-429.html")),
    );
    assert.equal(signal?.kind, "captcha");
  });

  test("a redirect to /captcha", () => {
    const signal = braveEngine.detectBlock(
      response(200, "<html></html>", "https://search.brave.com/captcha?r=1"),
    );
    assert.equal(signal?.kind, "captcha");
  });

  test("plain status codes", () => {
    assert.equal(
      braveEngine.detectBlock(response(429, ""))?.kind,
      "rate-limited",
    );
    assert.equal(braveEngine.detectBlock(response(403, ""))?.kind, "forbidden");
    assert.equal(
      braveEngine.detectBlock(response(503, ""))?.kind,
      "unexpected",
    );
  });

  test("normal pages are not blocks", () => {
    for (const name of [
      "rust-page1.html",
      "rust-page2.html",
      "de-kaesespaetzle.html",
      "no-results.html",
      "go-interstitial.html",
    ]) {
      assert.equal(
        braveEngine.detectBlock(response(200, readFixture(name))),
        null,
        name,
      );
    }
  });

  test("scripts are found the way a browser finds them", () => {
    const marker = '{page:"/captcha"}';
    const kind = (body) =>
      detectBraveBlock(response(200, body), selectors)?.kind;
    assert.equal(kind(`<SCRIPT async>x=${marker}</SCRIPT >`), "captcha");
    assert.equal(kind(`<script>a</script><script>x=${marker}`), "captcha");
    assert.equal(kind(`<!-- <script>x=${marker}</script> -->`), undefined);
  });

  test("custom markers come from the selector config", () => {
    const custom = {
      ...selectors,
      extra: { ...selectors.extra, captchaMarkers: "pow-marker" },
    };
    assert.equal(
      detectBraveBlock(response(200, "<script>x=1;pow-marker</script>"), custom)
        ?.kind,
      "captcha",
    );
    // Markers only count inside inline scripts.
    assert.equal(
      detectBraveBlock(response(200, "<p>pow-marker</p>"), custom),
      null,
    );
  });

  test("a query echoing the challenge markers is not a challenge", () => {
    const original = "rust programming language";
    const markers = [
      'page:"/captcha"',
      ',page:"/captcha",',
      "challengeSet:",
      'challengeSet:{set_token:"88847598ed434d947f562f58ddb9918e"',
      '</script><script>a={page:"/captcha",challengeSet:{set_token:"x"}}</script>',
    ];

    for (const file of ["rust-page1.html", "rust-page2.html"]) {
      const html = readFixture(file);

      for (const marker of markers) {
        const reflected = reflectQuery(html, original, marker);
        assert.ok(!reflected.includes(original));
        assert.ok(
          reflected.includes('query:"'),
          "query echoed in the script data",
        );

        for (const withSelectors of [selectors, undefined]) {
          assert.equal(
            detectBraveBlock(response(200, reflected), withSelectors),
            null,
            `${file}: ${marker}`,
          );
        }
      }
    }

    // The real challenge still is one.
    assert.equal(
      detectBraveBlock(
        response(200, readFixture("captcha-429.html")),
        selectors,
      )?.kind,
      "captcha",
    );
  });

  test("genuine result markup outweighs a marker in a script", () => {
    const html = readFixture("rust-page1.html").replace(
      "</body>",
      '<script>x={page:"/captcha"}</script></body>',
    );
    assert.equal(detectBraveBlock(response(200, html), selectors), null);
    assert.equal(detectBraveBlock(response(200, html))?.kind, "captcha");
  });
});

describe("brave buildRequest", () => {
  const cookies = (request) => request.cookies;

  test("page 1", () => {
    const request = braveEngine.buildRequest(query(), ctx());
    const url = new URL(request.url);

    assert.equal(request.method, "GET");
    assert.equal(url.origin + url.pathname, "https://search.brave.com/search");
    assert.equal(url.searchParams.get("q"), "rust programming language");
    assert.equal(url.searchParams.get("source"), "web");
    assert.equal(url.searchParams.has("offset"), false);
    assert.equal(url.searchParams.has("tf"), false);
    assert.equal(request.headers.referer, "https://search.brave.com/");
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers["accept-language"], "en-US,en;q=0.9");
    assert.deepEqual(cookies(request), {
      safesearch: "moderate",
      country: "all",
      ui_lang: "en-us",
      useLocation: "0",
      summarizer: "0",
    });
  });

  test("page 2 and later use a 0-based offset, capped at Brave's last page", () => {
    const page2 = new URL(
      braveEngine.buildRequest(query({ page: 2 }), ctx()).url,
    );
    assert.equal(page2.searchParams.get("offset"), "1");
    assert.equal(page2.searchParams.get("spellcheck"), "0");

    const page5 = new URL(
      braveEngine.buildRequest(query({ page: 5 }), ctx()).url,
    );
    assert.equal(page5.searchParams.get("offset"), "4");

    const page10 = new URL(
      braveEngine.buildRequest(query({ page: 10 }), ctx()).url,
    );
    assert.equal(page10.searchParams.get("offset"), "9");
  });

  test("pages past Brave's last page are never requested", () => {
    assert.equal(braveEngine.maxPage, 10);
    assert.throws(
      () => braveEngine.buildRequest(query({ page: 11 }), ctx()),
      RangeError,
    );
    assert.throws(
      () => braveEngine.buildRequest(query({ page: 50 }), ctx()),
      RangeError,
    );
  });

  test("safeSearch maps to the safesearch cookie", () => {
    const value = (safeSearch) =>
      cookies(braveEngine.buildRequest(query({ safeSearch }), ctx()))
        .safesearch;

    assert.equal(value(0), "off");
    assert.equal(value(1), "moderate");
    assert.equal(value(2), "strict");
  });

  test("timeRange maps to tf", () => {
    const tf = (timeRange) =>
      new URL(
        braveEngine.buildRequest(query({ timeRange }), ctx()).url,
      ).searchParams.get("tf");

    assert.equal(tf("day"), "pd");
    assert.equal(tf("week"), "pw");
    assert.equal(tf("month"), "pm");
    assert.equal(tf("year"), "py");
  });

  test("language sets country and Accept-Language, UI stays English", () => {
    const de = braveEngine.buildRequest(query({ language: "de" }), ctx());
    assert.equal(cookies(de).country, "de");
    assert.equal(cookies(de).ui_lang, "en-us");
    assert.equal(de.headers["accept-language"], "de,en;q=0.8");

    const deCh = braveEngine.buildRequest(query({ language: "de-CH" }), ctx());
    assert.equal(cookies(deCh).country, "ch");
    assert.equal(deCh.headers["accept-language"], "de-CH,de;q=0.9,en;q=0.8");

    assert.equal(braveCountryFor(undefined), "all");
    assert.equal(braveCountryFor("en"), "all");
    assert.equal(braveCountryFor("en-GB"), "gb");
    assert.equal(braveCountryFor("en-UK"), "gb");
    assert.equal(braveCountryFor("ja"), "jp");
    assert.equal(braveCountryFor("xx-ZZ"), "all");
    assert.equal(braveCountryFor("zh-Hant-TW"), "tw");
    assert.equal(braveCountryFor("zh-Hant"), "cn");
    assert.equal(
      braveCookies(query({ language: "fr" }), createBravePasses()).country,
      "fr",
    );
  });

  test("the query string is encoded", () => {
    const url = braveEngine.buildRequest(
      query({ query: "Käsespätzle & co?" }),
      ctx(),
    ).url;
    assert.equal(new URL(url).searchParams.get("q"), "Käsespätzle & co?");
  });

  test("a bang is quoted: Brave redirects it to the other site", () => {
    const { url } = braveEngine.buildRequest(
      query({ query: "rust !w" }),
      ctx(),
    );
    assert.equal(new URL(url).searchParams.get("q"), "rust '!w'");
  });
});

describe("brave dates", () => {
  test("absolute labels", () => {
    assert.equal(parseBraveDate("Dec 12, 2025"), "2025-12-12");
    assert.equal(parseBraveDate("December 28, 2024 -"), "2024-12-28");
    assert.equal(parseBraveDate("Sept. 3, 2024"), "2024-09-03");
  });

  test("relative and invalid labels give no date", () => {
    assert.equal(parseBraveDate("3 days ago"), undefined);
    assert.equal(parseBraveDate("2 weeks ago -"), undefined);
    assert.equal(parseBraveDate("Feb 31, 2024"), undefined);
    assert.equal(parseBraveDate("yesterday"), undefined);
    assert.equal(parseBraveDate(undefined), undefined);
  });

  test("splitDatePrefix", () => {
    assert.deepEqual(splitDatePrefix("3 days ago - Hello world"), {
      snippet: "Hello world",
      dateLabel: "3 days ago",
    });
    assert.deepEqual(splitDatePrefix("Dec 12, 2025 - Hello"), {
      snippet: "Hello",
      dateLabel: "Dec 12, 2025",
    });
    assert.deepEqual(splitDatePrefix("No date - here"), {
      snippet: "No date - here",
    });
    assert.deepEqual(splitDatePrefix(undefined), {});
  });

  test("a long snippet is never cut inside a character", () => {
    const { snippet } = splitDatePrefix(
      `${"漢".repeat(499)}😀${"字".repeat(9)}`,
    );
    assert.ok(snippet.isWellFormed());
    assert.equal(snippet, `${"漢".repeat(499)}…`);
  });
});
