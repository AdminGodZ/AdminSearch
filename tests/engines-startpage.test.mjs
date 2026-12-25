import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { ANUBIS_PASS_PATH } from "../src/server/engines/anubis.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import {
  CHALLENGE_COOLDOWN_MS,
  clearStartpageChallenge,
  pageFormKey,
  resolveResultUrl,
  splitSnippetDate,
  startpageEngine,
} from "../src/server/engines/startpage.ts";
import {
  EngineBlockedError,
  EngineParseError,
} from "../src/server/engines/types.ts";

// Real pages captured 2026-12-12 through impit (chrome157) after passing
// Startpage's Anubis challenge. The Google CSA geo city was blanked.
const fixtureDir = new URL("./fixtures/engines/startpage/", import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixtureDir), "utf8");

const selectors = getBundledEngineSelectors("startpage");
const SEARCH_URL = "https://www.startpage.com/sp/search";
const HOME_URL = "https://www.startpage.com/";

const RESULT_FIXTURES = {
  "rust-page1.html": { query: "rust programming language", page: 1 },
  "rust-page2.html": { query: "rust programming language", page: 2 },
  "de-kaesespaetzle.html": {
    query: "Käsespätzle Rezept",
    page: 1,
    language: "de",
  },
};

function makeCtx() {
  return { session: startpageEngine.createSession(), selectors };
}

function makeQuery(overrides = {}) {
  return {
    query: "rust programming language",
    page: 1,
    safeSearch: 1,
    ...overrides,
  };
}

function response(body, overrides = {}) {
  return {
    status: 200,
    url: SEARCH_URL,
    headers: new Headers(),
    body,
    ...overrides,
  };
}

function detect(res) {
  return startpageEngine.detectBlock(res, {
    selectors,
    request: { url: SEARCH_URL, method: "POST" },
  });
}

/** The real challenge with a difficulty low enough for unit tests. */
function easyChallenge() {
  return readFixture("anubis-challenge.html").replaceAll(
    '"difficulty":6',
    '"difficulty":2',
  );
}

describe("startpage parse", () => {
  for (const [name, query] of Object.entries(RESULT_FIXTURES)) {
    test(`real result page ${name}`, (t) => {
      const page = startpageEngine.parse(
        readFixture(name),
        makeQuery(query),
        makeCtx(),
      );
      t.assert.snapshot(page);

      assert.ok(page.results.length >= 8, `${page.results.length} results`);
      assert.equal(page.hasMore, true);

      for (const result of page.results) {
        const url = new URL(result.url);
        assert.match(url.protocol, /^https?:$/u);
        assert.ok(!url.hostname.endsWith("startpage.com"), result.url);
        assert.ok(!/googleadservices|doubleclick|\/aclk\?/u.test(result.url));
        assert.ok(result.title.length > 0);
      }

      const withSnippet = page.results.filter((result) => result.snippet);
      assert.ok(withSnippet.length >= page.results.length * 0.8);
    });
  }

  test("page 1 content and dates", () => {
    const page = startpageEngine.parse(
      readFixture("rust-page1.html"),
      makeQuery(),
      makeCtx(),
    );

    assert.equal(page.results[0].url, "https://rust-lang.org/");
    assert.equal(page.results[0].title, "Rust Programming Language");
    assert.match(page.results[0].snippet, /^Rust's rich type system/u);

    const dated = page.results.find((result) => result.publishedAt);
    assert.equal(dated?.publishedAt, "2026-10-13");
    assert.match(
      dated?.snippet ?? "",
      /^Rust is a newer programming language/u,
    );
  });

  test("non-ASCII titles survive", () => {
    const page = startpageEngine.parse(
      readFixture("de-kaesespaetzle.html"),
      makeQuery(RESULT_FIXTURES["de-kaesespaetzle.html"]),
      makeCtx(),
    );
    assert.ok(
      page.results.some((result) => result.title.includes("Käsespätzle")),
    );
  });

  test("no-results page returns an empty list", (t) => {
    const page = startpageEngine.parse(
      readFixture("no-results.html"),
      makeQuery({ query: '"xqzvbnmplkqwhgfdzzxqvjkqwpzrtl"' }),
      makeCtx(),
    );
    t.assert.snapshot(page);
    assert.deepEqual(page.results, []);
    assert.equal(page.hasMore, false);
  });

  test("a blocked or retry notice is not a no-results page", () => {
    // Same data as the image, video and news notices (startpage-presenter.ts).
    const notice = (kind) =>
      readFixture("no-results.html").replaceAll(
        "noresults-empty",
        `noresults-${kind}`,
      );
    assert.throws(
      () => startpageEngine.parse(notice("blocked"), makeQuery(), makeCtx()),
      (error) =>
        error instanceof EngineBlockedError &&
        error.signal.kind === "forbidden",
    );
    assert.throws(
      () => startpageEngine.parse(notice("retry"), makeQuery(), makeCtx()),
      EngineParseError,
    );
    // A query that quotes the notice cannot forge it.
    const echoed = readFixture("no-results.html").replaceAll(
      "xqzvbnmplkqwhgfdzzxqvjkqwpzrtl",
      '\\"display_type\\":\\"notice-noresults-blocked\\"',
    );
    assert.deepEqual(
      startpageEngine.parse(echoed, makeQuery(), makeCtx()).results,
      [],
    );
  });

  test("Startpage's own pages are results, its navigation and bot trap are not", () => {
    for (const [href, expected] of [
      ["https://www.startpage.com/", "https://www.startpage.com/"],
      [
        "https://support.startpage.com/hc/en-us",
        "https://support.startpage.com/hc/en-us",
      ],
      ["https://www.startpage.com/sp/search?query=x", undefined],
      ["https://www.startpage.com/do/settings", undefined],
      ["https://eu3-browse.startpage.com/av/proxy?ep=4646", undefined],
      [
        "https://eu3-browse.startpage.com/av/proxy?url=https%3A%2F%2Fa.test%2F",
        "https://a.test/",
      ],
      ["/clev?event=Sp_x9&sc=x", undefined],
      ["https://www.startpage.com/clev?event=Sp_x9", undefined],
      ["/", undefined],
    ]) {
      assert.equal(resolveResultUrl(href), expected, href);
    }
  });

  test("a renamed heading falls back to the link without its inline CSS", () => {
    const page = startpageEngine.parse(
      readFixture("rust-page1.html").replaceAll("wgl-title ", "renamed "),
      makeQuery(),
      makeCtx(),
    );
    assert.equal(page.results[0].title, "Rust Programming Language");
  });

  test("junk, challenge and ban pages throw EngineParseError", () => {
    for (const html of [
      "<html><body>hi</body></html>",
      readFixture("anubis-challenge.html"),
      readFixture("access-denied.html"),
    ]) {
      assert.throws(
        () => startpageEngine.parse(html, makeQuery(), makeCtx()),
        EngineParseError,
      );
    }
  });
});

describe("startpage detectBlock", () => {
  test("real Anubis challenge is a captcha", (t) => {
    const signal = detect(response(readFixture("anubis-challenge.html")));
    t.assert.snapshot(signal);
    assert.equal(signal?.kind, "captcha");
  });

  test("real Access Denied page is forbidden", () => {
    assert.deepEqual(
      detect(
        response(readFixture("access-denied.html"), {
          url: "https://cdn.startpage.com/sp/cdn/error-pages/blocked.html",
        }),
      ),
      { kind: "forbidden", detail: "Access Denied page" },
    );
    assert.equal(
      detect(response(readFixture("access-denied.html")))?.kind,
      "forbidden",
    );
  });

  test("status codes and captcha redirects", () => {
    assert.equal(detect(response("", { status: 429 }))?.kind, "rate-limited");
    assert.equal(detect(response("", { status: 403 }))?.kind, "forbidden");
    assert.equal(
      detect(
        response("<html></html>", {
          url: "https://www.startpage.com/sp/captcha?x=1",
        }),
      )?.kind,
      "captcha",
    );
    assert.equal(
      detect(
        response('<form action="/sp/captcha"><input name="captcha"></form>'),
      )?.kind,
      "captcha",
    );
    assert.equal(detect(response("oops", { status: 502 }))?.kind, "unexpected");
  });

  test("normal pages are not blocked", () => {
    for (const name of [...Object.keys(RESULT_FIXTURES), "no-results.html"]) {
      assert.equal(detect(response(readFixture(name))), null, name);
    }
  });
});

describe("startpage buildRequest", () => {
  test("page 1 cold request mirrors the homepage form", (t) => {
    const request = startpageEngine.buildRequest(makeQuery(), makeCtx());
    t.assert.snapshot(request);
    assert.equal(request.method, "POST");
    assert.equal(request.url, SEARCH_URL);
    // Cookies would be resent unchanged on redirect hops; see startpage.ts.
    assert.equal(request.cookies, undefined);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.form.query, "rust programming language");
    assert.equal(request.form.language, "english");
    assert.equal(request.form.page, undefined);
    assert.equal(request.form.sc, undefined);
  });

  test("page 2 without a cached form", () => {
    const ctx = makeCtx();
    ctx.session.sc = { value: "abc", fetchedAt: Date.now() };
    const request = startpageEngine.buildRequest(makeQuery({ page: 2 }), ctx);
    assert.equal(request.form.page, "2");
    assert.equal(request.form.segment, "startpage.udog");
    assert.equal(request.form.sc, "abc");
  });

  test("page 2 re-posts the real next-page form from page 1", () => {
    const ctx = makeCtx();
    const query = makeQuery();
    startpageEngine.updateSession(
      response(readFixture("rust-page1.html")),
      query,
      ctx,
    );

    const sc = ctx.session.sc?.value;
    assert.ok(sc && sc.length > 20);
    assert.ok(ctx.session.pageForms.get(pageFormKey(query, 2)));

    const request = startpageEngine.buildRequest({ ...query, page: 2 }, ctx);
    assert.deepEqual(request.form, {
      sc,
      t: "device",
      segment: "startpage.udog",
      lui: "english",
      language: "english",
      cat: "web",
      abd: "0",
      abe: "0",
      query: "rust programming language",
      page: "2",
      qsr: "all",
      qadf: "moderate",
      with_date: "",
    });
  });

  test("language and region", () => {
    const request = startpageEngine.buildRequest(
      makeQuery({ language: "de-CH" }),
      makeCtx(),
    );
    assert.equal(request.form.language, "deutsch");
    assert.equal(request.form.lui, "english");
    assert.equal(request.form.qsr, "de-CH");
    assert.equal(request.headers["accept-language"], "de-CH,de;q=0.9,en;q=0.8");

    const region = (language) =>
      startpageEngine.buildRequest(makeQuery({ language }), makeCtx()).form.qsr;
    assert.equal(region("zh-Hant-TW"), "zh-TW");
    assert.equal(region("en-UK"), "en-GB");
    assert.equal(region("es-419"), "all");

    const auto = startpageEngine.buildRequest(makeQuery(), makeCtx());
    assert.equal(auto.form.qsr, "all");
    assert.equal(auto.headers["accept-language"], "en-US,en;q=0.9");
  });

  test("safe search maps to qadf", () => {
    const expected = { 0: "none", 1: "moderate", 2: "heavy" };

    for (const [safeSearch, value] of Object.entries(expected)) {
      const request = startpageEngine.buildRequest(
        makeQuery({ safeSearch: Number(safeSearch) }),
        makeCtx(),
      );
      assert.equal(request.form.qadf, value);
    }
  });

  test("time range", () => {
    const expected = { day: "d", week: "w", month: "m", year: "y" };

    for (const [timeRange, value] of Object.entries(expected)) {
      const request = startpageEngine.buildRequest(
        makeQuery({ timeRange }),
        makeCtx(),
      );
      assert.equal(request.form.with_date, value);
    }

    assert.equal(
      startpageEngine.buildRequest(makeQuery(), makeCtx()).form.with_date,
      undefined,
    );
  });
});

/** Anubis accepts a solution with a redirect. */
const accepted = () => response("", { status: 302 });

describe("startpage Anubis challenge", () => {
  test("clearChallenge solves and submits for the challenged page", async () => {
    const outcomes = [];
    const ctx = { ...makeCtx(), onCheck: (outcome) => outcomes.push(outcome) };
    const requests = [];
    const cleared = await startpageEngine.clearChallenge(
      response(easyChallenge()),
      ctx,
      async (request) => {
        requests.push(request);
        return accepted();
      },
    );

    assert.equal(cleared, true);
    assert.equal(requests.length, 1);
    const url = new URL(requests[0].url);
    assert.equal(url.pathname, ANUBIS_PASS_PATH);
    assert.equal(url.searchParams.get("redir"), SEARCH_URL);
    assert.equal(
      url.searchParams.get("id"),
      "01a26b28-aa66-7468-87e5-f731658538f9",
    );
    assert.equal(outcomes.length, 1);
    assert.match(outcomes[0], /^passed, solved in \d+ ms$/u);
    assert.equal(ctx.session.solving, undefined);
    assert.equal(ctx.session.challengedAt, undefined);
  });

  test("concurrent challenges share one solve", async () => {
    const ctx = makeCtx();
    let calls = 0;
    const fetchPage = async () => {
      calls += 1;
      return accepted();
    };
    const results = await Promise.all([
      clearStartpageChallenge(response(easyChallenge()), ctx, fetchPage),
      clearStartpageChallenge(response(easyChallenge()), ctx, fetchPage),
    ]);

    assert.deepEqual(results, [true, true]);
    assert.equal(calls, 1);
  });

  test("a failed solve starts the cool-down; no second attempt meanwhile", async () => {
    const outcomes = [];
    const ctx = { ...makeCtx(), onCheck: (outcome) => outcomes.push(outcome) };
    let calls = 0;
    const challengedAgain = async () => {
      calls += 1;
      return response(easyChallenge());
    };

    assert.equal(
      await clearStartpageChallenge(
        response(easyChallenge()),
        ctx,
        challengedAgain,
      ),
      false,
    );
    assert.deepEqual(outcomes, ["failed: solution rejected (HTTP 200)"]);
    assert.ok(ctx.session.challengedAt);

    assert.equal(
      await clearStartpageChallenge(
        response(easyChallenge()),
        ctx,
        challengedAgain,
      ),
      false,
    );
    assert.equal(calls, 1);

    ctx.session.challengedAt = Date.now() - CHALLENGE_COOLDOWN_MS - 1;
    await clearStartpageChallenge(
      response(easyChallenge()),
      ctx,
      challengedAgain,
    );
    assert.equal(calls, 2);
  });

  test("human captchas and over-difficult challenges are never submitted", async () => {
    const outcomes = [];
    const ctx = { ...makeCtx(), onCheck: (outcome) => outcomes.push(outcome) };
    let calls = 0;
    const fetchPage = async () => {
      calls += 1;
      return response("");
    };

    // Also not while a challenge is being solved.
    for (const solving of [Promise.resolve(true), undefined]) {
      ctx.session.solving = solving;
      assert.equal(
        await clearStartpageChallenge(
          response('<form action="/sp/captcha"><input name="captcha"></form>'),
          ctx,
          fetchPage,
        ),
        false,
      );
    }
    assert.equal(ctx.session.challengedAt, undefined);

    const tooHard = readFixture("anubis-challenge.html").replaceAll(
      '"difficulty":6',
      '"difficulty":9',
    );
    assert.equal(
      await clearStartpageChallenge(response(tooHard), ctx, fetchPage),
      false,
    );
    assert.deepEqual(outcomes, ["failed: difficulty 9 is above the cap of 7"]);
    assert.equal(calls, 0);
  });
});

describe("startpage session", () => {
  test("prepare reads sc from the homepage and caches it", async () => {
    const ctx = makeCtx();
    let calls = 0;
    const fetchPage = async () => {
      calls += 1;
      return response(readFixture("rust-page1.html"), { url: HOME_URL });
    };

    await startpageEngine.prepare(makeQuery(), ctx, fetchPage);
    await startpageEngine.prepare(makeQuery(), ctx, fetchPage);

    assert.ok(ctx.session.sc?.value);
    assert.equal(calls, 1);
  });

  test("prepare solves a challenged homepage", async () => {
    const ctx = makeCtx();
    const requests = [];
    await startpageEngine.prepare(makeQuery(), ctx, async (request) => {
      requests.push(request);
      return [
        response(easyChallenge(), { url: HOME_URL }),
        accepted(),
        response(readFixture("rust-page1.html"), { url: HOME_URL }),
      ][requests.length - 1];
    });

    assert.equal(requests.length, 3);
    assert.equal(new URL(requests[1].url).searchParams.get("redir"), HOME_URL);
    assert.ok(ctx.session.sc?.value);
    assert.equal(ctx.session.challengedAt, undefined);
  });

  test("concurrent searches share one warm-up", async () => {
    const ctx = makeCtx();
    const requests = [];
    const fetchPage = async (request) => {
      requests.push(request);
      return [
        response(easyChallenge(), { url: HOME_URL }),
        accepted(),
        response(readFixture("rust-page1.html"), { url: HOME_URL }),
      ][requests.length - 1];
    };
    await Promise.all([
      startpageEngine.prepare(makeQuery(), ctx, fetchPage),
      startpageEngine.prepare(makeQuery(), ctx, fetchPage),
    ]);

    assert.equal(requests.length, 3);
    assert.ok(ctx.session.sc?.value);
    assert.equal(ctx.session.preparing, undefined);
  });

  test("prepare solves only one challenge", async () => {
    const ctx = makeCtx();
    let calls = 0;
    await assert.rejects(
      startpageEngine.prepare(makeQuery(), ctx, async (request) => {
        calls += 1;
        return request.url === HOME_URL
          ? response(easyChallenge(), { url: HOME_URL })
          : accepted();
      }),
      EngineBlockedError,
    );
    assert.equal(calls, 3);
    assert.ok(ctx.session.challengedAt);
  });

  test("prepare throws a block it cannot clear, then backs off", async () => {
    const ctx = makeCtx();
    let calls = 0;
    const rateLimited = async () => {
      calls += 1;
      return response("", { status: 429, url: HOME_URL });
    };

    await assert.rejects(
      startpageEngine.prepare(makeQuery(), ctx, rateLimited),
      (error) =>
        error instanceof EngineBlockedError &&
        error.signal.kind === "rate-limited",
    );
    // In the cool-down the warm-up is skipped (the search goes out cold).
    await startpageEngine.prepare(makeQuery(), ctx, rateLimited);
    assert.equal(calls, 1);
    assert.equal(ctx.session.sc, undefined);
    assert.ok(ctx.session.challengedAt);

    const failing = makeCtx();
    await startpageEngine.prepare(makeQuery(), failing, async () => {
      throw new Error("network down");
    });
    assert.equal(failing.session.sc, undefined);
    assert.equal(failing.session.challengedAt, undefined);

    const unavailable = makeCtx();
    await startpageEngine.prepare(makeQuery(), unavailable, async () =>
      response("oops", { status: 502, url: HOME_URL }),
    );
    assert.equal(unavailable.session.challengedAt, undefined);
  });

  test("updateSession drops a stale token on an unexpected page", () => {
    const ctx = makeCtx();
    ctx.session.sc = { value: "old", fetchedAt: Date.now() };
    startpageEngine.updateSession(
      response("<html><body>hi</body></html>"),
      makeQuery(),
      ctx,
    );
    assert.equal(ctx.session.sc, undefined);
  });
});

describe("startpage snippet dates", () => {
  test("splits leading dates", () => {
    assert.deepEqual(splitSnippetDate("13 Oct 2026 ... text"), {
      snippet: "text",
      publishedAt: "2026-10-13",
    });
    assert.deepEqual(splitSnippetDate("Mar 5, 2024 - text"), {
      snippet: "text",
      publishedAt: "2024-03-05",
    });
    assert.deepEqual(splitSnippetDate("September 30, 2023 · text"), {
      snippet: "text",
      publishedAt: "2023-09-30",
    });
    assert.deepEqual(splitSnippetDate("31 Feb 2024 text"), {
      snippet: "31 Feb 2024 text",
    });
    // A sentence that starts with a date is text, not a date label.
    for (const text of [
      "1 January 2024 marks the start of the new rules.",
      "July 4, 1776 is when the colonies declared independence.",
    ]) {
      assert.deepEqual(splitSnippetDate(text), { snippet: text });
    }
    assert.deepEqual(splitSnippetDate("No date here"), {
      snippet: "No date here",
    });
    assert.deepEqual(splitSnippetDate(undefined), {});
  });
});

describe("startpage through MetaSearch", () => {
  function metaSearch(route) {
    const requests = [];
    const meta = new MetaSearch({
      engines: [startpageEngine],
      selectors: (id) => getBundledEngineSelectors(id),
      fetch: async (_engine, request) => {
        requests.push(request);
        return route(request, requests.length);
      },
    });
    return { meta, requests };
  }

  const searches = (requests) =>
    requests.filter((request) => request.url === SEARCH_URL);
  const homepages = (requests) =>
    requests.filter((request) => request.url === HOME_URL);

  for (const [name, homepage, kind] of [
    [
      "HTTP 429",
      () => response("", { status: 429, url: HOME_URL }),
      "rate-limited",
    ],
    [
      "HTTP 403",
      () => response("", { status: 403, url: HOME_URL }),
      "forbidden",
    ],
    [
      "the Access Denied page",
      () =>
        response(readFixture("access-denied.html"), {
          url: "https://cdn.startpage.com/sp/cdn/error-pages/blocked.html",
        }),
      "forbidden",
    ],
    [
      "a human captcha",
      () =>
        response('<form action="/sp/captcha"><input name="captcha"></form>', {
          url: "https://www.startpage.com/sp/captcha?x=1",
        }),
      "captcha",
    ],
    [
      "an Anubis challenge above the difficulty cap",
      () =>
        response(
          readFixture("anubis-challenge.html").replaceAll(
            '"difficulty":6',
            '"difficulty":9',
          ),
          { url: HOME_URL },
        ),
      "captcha",
    ],
  ]) {
    test(`a warm-up blocked by ${name} never sends the search`, async () => {
      const { meta, requests } = metaSearch((request) =>
        request.url === HOME_URL
          ? homepage()
          : response(readFixture("rust-page1.html")),
      );
      const result = await meta.search(makeQuery(), { bypassCache: true });

      assert.equal(result.engines[0].status, "blocked");
      assert.equal(result.engines[0].reason, `blocked (${kind})`);
      assert.equal(searches(requests).length, 0);
      assert.equal(homepages(requests).length, 1);
    });
  }

  test("a page without results or a no-results marker drops sc for the next query", async () => {
    const { meta, requests } = metaSearch((request, n) => {
      if (request.url === HOME_URL) {
        return response(readFixture("rust-page1.html"), { url: HOME_URL });
      }
      // The first search lands on an unknown page; later ones work.
      return n === 2
        ? response("<html><body>Something went wrong</body></html>")
        : response(readFixture("rust-page1.html"));
    });

    const first = await meta.search(makeQuery(), { bypassCache: true });
    assert.equal(first.engines[0].status, "parse-error");

    const second = await meta.search(makeQuery({ query: "rust" }), {
      bypassCache: true,
    });
    assert.equal(second.engines[0].status, "ok");
    assert.deepEqual(
      requests.map((request) => request.url),
      [HOME_URL, SEARCH_URL, HOME_URL, SEARCH_URL],
    );
  });

  test("parse drops the cached sc and the query's page forms", () => {
    const ctx = makeCtx();
    const q = makeQuery();
    const other = makeQuery({ query: "other" });
    ctx.session.sc = { value: "old", fetchedAt: Date.now() };
    ctx.session.pageForms.set(pageFormKey(q, 2), { query: q.query });
    ctx.session.pageForms.set(pageFormKey(q, 12), { query: q.query });
    ctx.session.pageForms.set(pageFormKey(other, 2), { query: "other" });

    assert.throws(
      () => startpageEngine.parse("<html><body>hi</body></html>", q, ctx),
      EngineParseError,
    );
    assert.equal(ctx.session.sc, undefined);
    assert.equal(ctx.session.pageForms.has(pageFormKey(q, 2)), false);
    assert.equal(ctx.session.pageForms.has(pageFormKey(q, 12)), false);
    assert.equal(ctx.session.pageForms.has(pageFormKey(other, 2)), true);
  });
});
