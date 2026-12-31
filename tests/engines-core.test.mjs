import assert from "node:assert/strict";
import test from "node:test";

import { EngineHealth } from "../src/server/engines/health.ts";
import { mergeRankedLists } from "../src/server/engines/merge.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { EngineParseError } from "../src/server/engines/types.ts";
import { normalizeUrlKey } from "../src/server/engines/url.ts";

test("normalizeUrlKey folds scheme, www, tracking params, AMP and trailing slashes", () => {
  const key = normalizeUrlKey("https://example.com/post?id=1");

  for (const variant of [
    "http://www.example.com/post/?id=1",
    "https://EXAMPLE.com/post?utm_source=x&id=1&fbclid=abc#section",
    "https://example.com/post/amp/?id=1",
    "https://amp.example.com/post?id=1&amp=1",
    "https://example-com.cdn.ampproject.org/c/s/example.com/post?id=1",
    "https://example.com:443/post?id=1",
  ]) {
    assert.equal(normalizeUrlKey(variant), key, variant);
  }

  assert.notEqual(
    normalizeUrlKey("https://example.com/post?id=2"),
    key,
    "real parameters still distinguish pages",
  );
  assert.equal(
    normalizeUrlKey("https://example.com/?b=2&a=1"),
    normalizeUrlKey("https://example.com/?a=1&b=2"),
  );
  assert.equal(normalizeUrlKey("javascript:alert(1)"), undefined);
  assert.equal(normalizeUrlKey("not a url"), undefined);
  assert.notEqual(
    normalizeUrlKey("http://example.com:443"),
    normalizeUrlKey("https://example.com"),
  );
  assert.notEqual(
    normalizeUrlKey("https://example.com:80"),
    normalizeUrlKey("http://example.com"),
  );
});

test("mergeRankedLists fuses ranks, deduplicates and records engines", () => {
  const merged = mergeRankedLists([
    {
      engine: "duckduckgo",
      weight: 1,
      results: [
        { url: "http://a.test/", title: "A ddg" },
        { url: "https://b.test/x", title: "B", snippet: "b snippet" },
        { url: "https://c.test/", title: "C" },
      ],
    },
    {
      engine: "brave",
      weight: 1,
      results: [
        { url: "https://www.b.test/x/", title: "B brave" },
        { url: "https://a.test", title: "A brave", snippet: "a snippet" },
        { url: "https://d.test/", title: "D" },
      ],
    },
  ]);

  assert.deepEqual(
    merged.map((result) => result.url),
    [
      "https://a.test",
      "https://b.test/x",
      "https://c.test/",
      "https://d.test/",
    ],
    "https preferred over http for the same page",
  );
  const [a, b] = merged;
  assert.deepEqual(a.engines, ["duckduckgo", "brave"]);
  assert.equal(a.title, "A ddg", "title from the engine ranking it highest");
  assert.equal(
    a.snippet,
    "a snippet",
    "missing snippet filled from other engine",
  );
  assert.deepEqual(b.engines, ["brave", "duckduckgo"]);
  assert.equal(b.title, "B brave");
  assert.equal(b.snippet, "b snippet");
  assert.ok(a.score > merged[2].score);
});

test("mergeRankedLists respects engine weights", () => {
  const merged = mergeRankedLists([
    {
      engine: "duckduckgo",
      weight: 0.5,
      results: [{ url: "https://x.test/", title: "X" }],
    },
    {
      engine: "brave",
      weight: 2,
      results: [{ url: "https://y.test/", title: "Y" }],
    },
  ]);

  assert.equal(merged[0].url, "https://y.test/");
});

test("EngineHealth bans on block, lets one probe through, and recovers", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);

  const first = health.admit("brave");
  assert.equal(first.allowed, true);
  assert.equal(first.probe, false);
  assert.equal(
    health.recordFailure(
      "brave",
      first.ticket,
      "blocked",
      "captcha",
      "captcha",
    ),
    true,
  );
  assert.equal(health.admit("brave").allowed, false);
  assert.equal(health.snapshot("brave").state, "banned");

  now += 12 * 60_000;
  const probe = health.admit("brave");
  assert.equal(probe.allowed, true);
  assert.equal(probe.probe, true);
  assert.deepEqual(
    health.admit("brave"),
    { allowed: false, reason: "probing" },
    "only one half-open probe at a time",
  );

  health.recordFailure("brave", probe.ticket, "blocked", "again", "captcha");
  const banned = health.snapshot("brave");
  assert.equal(banned.banLevel, 2);
  assert.ok(
    Date.parse(banned.bannedUntil) - now >= 20 * 60_000,
    "a failed probe doubles the ban",
  );

  now += 60 * 60_000;
  const recovery = health.admit("brave");
  assert.equal(recovery.allowed, true);
  health.recordSuccess("brave", 300, recovery.ticket);
  assert.equal(health.snapshot("brave").state, "ok");
  assert.equal(health.snapshot("brave").banLevel, 0);
});

test("EngineHealth ignores requests admitted before the current ban", () => {
  let now = 0;
  const health = new EngineHealth(() => now);
  const a = health.admit("duckduckgo");
  const b = health.admit("duckduckgo");
  const c = health.admit("duckduckgo");

  health.recordFailure("duckduckgo", a.ticket, "blocked", "captcha", "captcha");
  const bannedUntil = health.snapshot("duckduckgo").bannedUntil;

  health.recordSuccess("duckduckgo", 200, b.ticket);
  assert.equal(
    health.snapshot("duckduckgo").state,
    "banned",
    "an older success does not lift the ban",
  );
  assert.equal(
    health.recordFailure("duckduckgo", c.ticket, "timeout", "slow"),
    false,
  );
  assert.equal(
    health.recordFailure(
      "duckduckgo",
      c.ticket,
      "blocked",
      "captcha",
      "captcha",
    ),
    false,
    "a shared failure is not counted twice",
  );
  assert.equal(health.snapshot("duckduckgo").banLevel, 1);
  assert.equal(health.snapshot("duckduckgo").lastError, "captcha");
  assert.equal(health.snapshot("duckduckgo").bannedUntil, bannedUntil);
  now += 1;
  assert.equal(health.admit("duckduckgo").allowed, false);
});

test("a failed probe never shortens a tab ban", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);
  const first = health.admit("brave");
  health.recordFailure("brave", first.ticket, "blocked", "c", "captcha");
  now = Date.parse(health.snapshot("brave").bannedUntil) + 1;

  const probe = health.admit("brave");
  assert.equal(probe.probe, true);
  health.recordFailure("brave", probe.ticket, "timeout", "timed out");
  const banned = health.snapshot("brave");
  assert.equal(banned.banLevel, 2);
  assert.ok(
    Date.parse(banned.bannedUntil) - now >= 20 * 60_000,
    "the captcha base is kept",
  );
});

test("the late report of an expired tab probe cannot undo its replacement", () => {
  let now = 1_000_000;
  const health = new EngineHealth(() => now);
  const first = health.admit("brave");
  health.recordFailure("brave", first.ticket, "blocked", "c", "captcha");
  now = Date.parse(health.snapshot("brave").bannedUntil) + 1;
  const stale = health.admit("brave");
  now += 61_000;
  const replacement = health.admit("brave");
  assert.equal(replacement.allowed, true, "the lease expired");
  health.recordSuccess("brave", 100, replacement.ticket);

  health.recordFailure("brave", stale.ticket, "blocked", "c", "captcha");
  assert.equal(health.snapshot("brave").state, "ok");
});

test("engine backoff including jitter stays within six hours", () => {
  let now = 1_000;
  const health = new EngineHealth(() => now);
  const sixHours = 6 * 60 * 60_000;
  for (let i = 0; i < 9; i++) {
    const admission = health.admit("brave");
    assert.equal(admission.allowed, true);
    health.recordFailure(
      "brave",
      admission.ticket,
      "blocked",
      "captcha",
      "captcha",
    );
    const expires = Date.parse(health.snapshot("brave").bannedUntil);
    assert.ok(expires - now <= sixHours);
    now = expires;
  }
});

test("EngineHealth bans after repeated errors and paces with a token bucket", () => {
  let now = 0;
  const health = new EngineHealth(() => now);

  for (let index = 0; index < 3; index += 1) {
    const admission = health.admit("duckduckgo");
    assert.equal(admission.allowed, true);
    health.recordFailure("duckduckgo", admission.ticket, "error", "boom");
  }
  assert.equal(health.admit("duckduckgo").allowed, false);

  const fresh = new EngineHealth(() => now);
  let admitted = 0;
  while (fresh.admit("startpage").allowed) {
    admitted += 1;
  }
  assert.equal(admitted, 6);
  now += 2_000;
  assert.equal(fresh.admit("startpage").allowed, true);
});

test("a clock that steps back does not empty the token bucket", () => {
  let now = 10_000_000;
  const health = new EngineHealth(() => now);
  assert.equal(health.admit("brave").allowed, true);

  now -= 10 * 60_000;
  assert.equal(health.admit("brave").allowed, true);
  assert.equal(health.available("brave"), 4);
  now += 2_000;
  assert.equal(health.available("brave"), 5, "refills from the new time");
});

function fakeEngine(id, behaviour) {
  return {
    id,
    displayName: id,
    weight: 1,
    createSession: () => ({ calls: 0 }),
    buildRequest: (query) => ({
      method: "GET",
      url: `https://${id}.test/?q=${encodeURIComponent(query.query)}&p=${query.page}`,
    }),
    detectBlock: (response) =>
      response.status === 429 ? { kind: "rate-limited", detail: "429" } : null,
    parse: (body) => {
      if (body === "junk") {
        throw new EngineParseError(id, "no result blocks");
      }
      return JSON.parse(body);
    },
    updateSession: (_response, _query, ctx) => {
      ctx.session.calls += 1;
    },
    behaviour,
  };
}

function createMetaSearch(engines, now) {
  const calls = [];
  const byId = new Map(engines.map((engine) => [engine.id, engine]));
  const metasearch = new MetaSearch({
    engines,
    selectors: () => ({}),
    now,
    fetch: async (id, request) => {
      calls.push(`${id} ${request.url}`);
      return byId.get(id).behaviour(request);
    },
  });

  return { calls, metasearch };
}

const page = (results, extra = {}) => ({
  status: 200,
  url: "https://x.test/",
  headers: new Headers(),
  body: JSON.stringify({ results, suggestions: [], hasMore: true, ...extra }),
});

const query = { query: "rust", page: 1, safeSearch: 1 };

test("a selector failure is isolated and never leaves a probe stuck", async () => {
  let now = 0;
  const metasearch = new MetaSearch({
    engines: [fakeEngine("brave"), fakeEngine("bing")],
    now: () => now,
    selectors(id) {
      if (id === "brave") throw new Error("invalid config");
      return {};
    },
    fetch: async () => page([{ url: "https://ok.test", title: "OK" }]),
  });
  const { health } = metasearch;
  health.recordFailure(
    "brave",
    health.admit("brave").ticket,
    "blocked",
    "blocked",
  );
  now += 120_000;
  const result = await metasearch.search(query);
  assert.equal(result.results.length, 1);
  assert.equal(result.allFailed, false);
  assert.equal(
    result.engines.find((run) => run.engine === "brave").status,
    "error",
  );
  assert.equal(health.snapshot("brave").state, "banned");
});

test("the last supported page never advertises another page", async () => {
  const engine = fakeEngine("brave", () =>
    page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.maxPage = 1;
  const { metasearch } = createMetaSearch([engine]);
  assert.equal((await metasearch.search(query)).hasMore, false);
});

test("a transport ignoring cancellation cannot stall the other engines", async () => {
  const metasearch = new MetaSearch({
    engines: [fakeEngine("brave"), fakeEngine("bing")],
    selectors: () => ({}),
    engineTimeoutMs: 30,
    fetch: async (id) =>
      id === "brave"
        ? new Promise(() => {})
        : page([{ url: "https://ok.test/", title: "OK" }]),
  });
  const result = await metasearch.search(query);
  assert.equal(result.results.length, 1);
  assert.equal(
    result.engines.find((run) => run.engine === "brave").status,
    "timeout",
  );
});

test("an engine that has to start something gets more time for it", async () => {
  for (const [startupMs, status] of [
    [0, "timeout"],
    [2_000, "ok"],
  ]) {
    const google = fakeEngine("google");
    google.startupMs = () => startupMs;
    let allowed;
    const metasearch = new MetaSearch({
      engines: [google],
      selectors: () => ({}),
      engineTimeoutMs: 30,
      fetch: async (_id, _request, { timeoutMs }) => {
        allowed = timeoutMs;
        await new Promise((resolve) => setTimeout(resolve, 90));
        return page([{ url: "https://ok.test/", title: "OK" }]);
      },
    });
    const { engines } = await metasearch.search(query);
    assert.equal(engines[0].status, status);
    assert.equal(allowed, 30 + startupMs);
  }
});

test("MetaSearch merges engines and reports failures per engine", async () => {
  const { metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }], {
        suggestions: ["rust lang"],
      }),
    ),
    fakeEngine("brave", () => ({
      status: 429,
      url: "",
      headers: new Headers(),
      body: "",
    })),
    fakeEngine("startpage", () => ({
      status: 200,
      url: "",
      headers: new Headers(),
      body: "junk",
    })),
  ]);

  const result = await metasearch.search(query);
  assert.equal(result.allFailed, false);
  assert.equal(result.cache, "miss");
  assert.deepEqual(
    result.results.map((item) => item.url),
    ["https://a.test/"],
  );
  assert.deepEqual(result.suggestions, ["rust lang"]);
  assert.deepEqual(
    Object.fromEntries(result.engines.map((run) => [run.engine, run.status])),
    { duckduckgo: "ok", brave: "blocked", startpage: "parse-error" },
  );
  assert.equal(metasearch.health.snapshot("brave").state, "banned");
});

test("MetaSearch caches and singleflights identical queries", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", async () => {
      await gate;
      return page([{ url: "https://a.test/", title: "A" }]);
    }),
  ]);

  const first = metasearch.search(query);
  const second = metasearch.search({ ...query, query: "  rust " });
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(
    calls.length,
    1,
    "identical in-flight queries share one request",
  );
  assert.deepEqual(a.results, b.results);

  const cached = await metasearch.search(query);
  assert.equal(cached.cache, "fresh");
  assert.equal(calls.length, 1);
});

test("MetaSearch serves stale results and revalidates in the background", async () => {
  let now = 0;
  let version = 0;
  const { calls, metasearch } = createMetaSearch(
    [
      fakeEngine("duckduckgo", () => {
        version += 1;
        return page([{ url: `https://v${version}.test/`, title: "V" }]);
      }),
    ],
    () => now,
  );

  await metasearch.search(query);
  now += 10 * 60_000;
  const stale = await metasearch.search(query);
  assert.equal(stale.cache, "stale");
  assert.equal(stale.results[0].url, "https://v1.test/");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2, "revalidated in the background");
  const fresh = await metasearch.search(query);
  assert.equal(fresh.cache, "fresh");
  assert.equal(fresh.results[0].url, "https://v2.test/");

  now += 60 * 60_000;
  const expired = await metasearch.search(query);
  assert.equal(expired.cache, "miss");
});

test("MetaSearch reports allFailed and does not cache total failures", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () => {
      throw new Error("connect ECONNREFUSED");
    }),
  ]);

  const result = await metasearch.search(query);
  assert.equal(result.allFailed, true);
  assert.equal(result.engines[0].status, "error");
  await metasearch.search(query);
  assert.equal(calls.length, 2);
});

test("MetaSearch rejects when the caller aborts", async () => {
  const { metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () => new Promise(() => undefined)),
  ]);
  const controller = new AbortController();
  const pending = metasearch.search(query, { signal: controller.signal });
  controller.abort(new Error("client went away"));
  await assert.rejects(pending, /client went away/);
});

test("one caller's abort never reaches a caller sharing its search", async () => {
  const slow = Promise.withResolvers();
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("brave", () => slow.promise),
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://fast.test/", title: "Fast" }]),
    ),
  ]);
  const controller = new AbortController();
  const originator = metasearch.search(query, { signal: controller.signal });
  const joined = metasearch.search(query);
  const overlapping = metasearch.search(query, { engines: ["brave"] });

  controller.abort(new Error("client went away"));
  await assert.rejects(originator, /client went away/);
  slow.resolve(page([{ url: "https://slow.test/", title: "Slow" }]));

  assert.equal((await joined).results.length, 2);
  assert.equal((await overlapping).results[0].title, "Slow");
  assert.equal(calls.length, 2, "nobody asked an engine twice");
});

test("a failed background refresh keeps the stale results", async () => {
  let now = 0;
  let online = true;
  const { calls, metasearch } = createMetaSearch(
    [
      fakeEngine("duckduckgo", () => {
        if (!online) throw new Error("offline");
        return page([{ url: "https://a.test/", title: "A" }]);
      }),
    ],
    () => now,
  );

  await metasearch.search(query);
  online = false;
  for (const expectedCalls of [2, 3]) {
    now += 6 * 60_000;
    const stale = await metasearch.search(query);
    assert.equal(stale.cache, "stale");
    assert.equal(stale.results.length, 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, expectedCalls);
  }
});

test("mergeCookieHeader keeps jar cookies and lets request cookies win", async () => {
  const { mergeCookieHeader } = await import("../src/server/engines/http.ts");

  assert.equal(
    mergeCookieHeader("session=1; preferences=old", "preferences=new; extra=2"),
    "session=1; preferences=new; extra=2",
  );
  assert.equal(mergeCookieHeader("", "a=1"), "a=1");
});

test("MetaSearch retries once after an engine clears a challenge", async () => {
  let challenged = true;
  const engine = fakeEngine("startpage", () =>
    challenged
      ? { status: 200, url: "", headers: new Headers(), body: "challenge" }
      : page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.detectBlock = (response) =>
    response.body === "challenge" ? { kind: "captcha", detail: "pow" } : null;
  engine.clearChallenge = async () => {
    challenged = false;
    return true;
  };
  const { calls, metasearch } = createMetaSearch([engine]);

  const result = await metasearch.search(query);
  assert.equal(result.engines[0].status, "ok");
  assert.equal(calls.length, 2);
});

test("MetaSearch asks the other page of an engine once after a challenge", async () => {
  for (const refused of [["first"], ["first", "second"]]) {
    const engine = fakeEngine("duckduckgo", ({ url }) =>
      refused.some((name) => url.endsWith(name))
        ? { status: 202, url, headers: new Headers(), body: "" }
        : page([{ url: "https://ok.test/", title: "OK" }]),
    );
    engine.buildRequest = () => ({
      method: "GET",
      url: "https://a.test/first",
    });
    engine.buildFallbackRequest = () => ({
      method: "GET",
      url: "https://a.test/second",
    });
    engine.detectBlock = ({ status }) =>
      status === 202
        ? { kind: "captcha", detail: "puzzle", pauseMs: 60_000 }
        : null;
    const { calls, metasearch } = createMetaSearch([engine]);
    const started = Date.now();
    const result = await metasearch.search(query);
    const { bannedUntil } = metasearch.health.snapshot("duckduckgo");

    assert.equal(calls.length, 2);

    if (refused.length === 1) {
      assert.equal(result.engines[0].status, "ok");
      assert.equal(bannedUntil, undefined);
    } else {
      // The engine's own, short pause instead of the usual ten minutes.
      const pause = Date.parse(bannedUntil) - started;
      assert.equal(result.engines[0].status, "blocked");
      assert.ok(pause >= 60_000 && pause < 70_000, String(pause));
    }
  }
});

test("MetaSearch lets an engine resolve pages with follow-up requests", async () => {
  const engine = fakeEngine("brave", (request) =>
    request.url.includes("/go/")
      ? page([{ url: "https://resolved.test/", title: "R" }])
      : page([]),
  );
  engine.resolve = async (_html, _query, _ctx, fetchPage) => {
    const followUp = await fetchPage({
      method: "GET",
      url: "https://brave.test/go/1",
    });
    return JSON.parse(followUp.body);
  };
  const { calls, metasearch } = createMetaSearch([engine]);

  const result = await metasearch.search(query);
  assert.deepEqual(
    result.results.map((item) => item.url),
    ["https://resolved.test/"],
  );
  assert.equal(calls.length, 2);
});

test("MetaSearch does no work for an already aborted caller", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);
  const controller = new AbortController();
  controller.abort(new Error("gone"));

  await assert.rejects(
    metasearch.search(query, { signal: controller.signal }),
    /gone/,
  );
  assert.equal(calls.length, 0);

  await metasearch.search(query);
  await assert.rejects(
    metasearch.search(query, { signal: controller.signal }),
    /gone/,
    "cache hits also honour the abort",
  );
});

test("MetaSearch keeps internal whitespace in the cache key", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);

  await metasearch.search({ ...query, query: '"a  b"' });
  await metasearch.search({ ...query, query: '"a b"' });
  await metasearch.search({ ...query, query: ' "a b" ' });
  assert.equal(calls.length, 2);
});

test("MetaSearch keeps the results for two places apart", async () => {
  const { calls, metasearch } = createMetaSearch([
    fakeEngine("google", () => page([{ url: "https://a.test/", title: "A" }])),
  ]);

  for (const place of ["Bern", "Basel", "Bern", undefined])
    await metasearch.search({ ...query, query: "dentist", place });
  assert.equal(calls.length, 3);
});

test("MetaSearch counts real upstream requests and skips engines past maxPage", async () => {
  const brave = fakeEngine("brave", (request) =>
    request.url.includes("/go/")
      ? page([{ url: "https://resolved.test/", title: "R" }])
      : page([]),
  );
  brave.maxPage = 2;
  brave.resolve = async (_html, _query, _ctx, fetchPage) => {
    await fetchPage({ method: "GET", url: "https://brave.test/go/1" });
    const second = await fetchPage({
      method: "GET",
      url: "https://brave.test/go/2",
    });
    return JSON.parse(second.body);
  };
  const { calls, metasearch } = createMetaSearch([
    brave,
    fakeEngine("duckduckgo", () =>
      page([{ url: "https://a.test/", title: "A" }]),
    ),
  ]);

  const first = await metasearch.search(query);
  assert.equal(first.requestCount, 4);
  const joined = await Promise.all([
    metasearch.search({ ...query, page: 2 }),
    metasearch.search({ ...query, page: 2 }),
  ]);
  assert.deepEqual(
    joined.map((result) => result.requestCount),
    [4, 0],
    "a caller joining an in-flight search caused no requests",
  );
  assert.equal((await metasearch.search(query)).requestCount, 0, "cache hit");

  calls.length = 0;
  const third = await metasearch.search({ ...query, page: 3 });
  assert.deepEqual(
    third.engines.map((run) => run.engine),
    ["duckduckgo"],
  );
  assert.equal(calls.length, 1);
});

test("MetaSearch bounds each caller by its own deadline during shared challenge work", async () => {
  let releaseSolve;
  const solving = new Promise((resolve) => {
    releaseSolve = resolve;
  });
  const engine = fakeEngine("startpage", () =>
    page([{ url: "https://ok.test/", title: "OK" }]),
  );
  engine.prepare = () => solving;
  const metasearch = new MetaSearch({
    engines: [engine],
    selectors: () => ({}),
    engineTimeoutMs: 50,
    fetch: async (_id, request) => engine.behaviour(request),
  });

  const started = performance.now();
  const result = await metasearch.search(query);
  assert.equal(result.engines[0].status, "timeout");
  assert.ok(
    performance.now() - started < 1_000,
    "did not wait for the shared solve",
  );
  releaseSolve();
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Engines that answer when told to, each with one result of its own. */
function createGatedEngines(ids, extra = {}) {
  const gates = Object.fromEntries(
    ids.map((id) => [id, Promise.withResolvers()]),
  );
  return {
    ...createMetaSearch(
      ids.map((id) => ({
        ...fakeEngine(id, (request) =>
          gates[id].promise.then((answer) => answer(request)),
        ),
        ...extra[id],
      })),
    ),
    answer: async (id, response) => {
      gates[id].resolve(
        (request) =>
          response ??
          page([
            {
              url: `https://${id}.test/${new URL(request.url).searchParams.get("p")}`,
              title: id,
            },
          ]),
      );
      await flush();
    },
  };
}

function observe(promise) {
  const state = { settled: false, promise };
  promise.then(() => {
    state.settled = true;
  });
  return state;
}

const statuses = (result) =>
  Object.fromEntries(result.engines.map((run) => [run.engine, run.status]));

test("a settled search answers with three engines and keeps late ones on their page", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { answer, calls, metasearch } = createGatedEngines([
    "duckduckgo",
    "brave",
    "startpage",
    "bing",
  ]);
  const search = observe(metasearch.search(query, { settle: true }));
  await answer("bing");
  await answer("startpage");
  assert.equal(search.settled, false, "two engines may still be outvoted");
  await answer("duckduckgo");
  assert.equal(search.settled, true);
  const first = await search.promise;
  assert.deepEqual(statuses(first), {
    bing: "ok",
    startpage: "ok",
    duckduckgo: "ok",
    brave: "late",
  });
  assert.deepEqual(first.nextPages, {
    bing: 2,
    startpage: 2,
    duckduckgo: 2,
    brave: 1,
  });

  // The late answer changes nothing about the list that was served.
  await answer("brave");
  const reloaded = await metasearch.search(query, { settle: true });
  assert.equal(reloaded.cache, "fresh");
  assert.deepEqual(reloaded.results, first.results);

  // It is served with the next page, without asking the engine again.
  const next = await metasearch.search(
    { ...query, page: 2, pages: first.nextPages },
    { engines: first.nextEngines, settle: true },
  );
  assert.equal(calls.filter((call) => call.startsWith("brave")).length, 1);
  assert.ok(next.results.some((r) => r.url === "https://brave.test/1"));
  assert.ok(next.results.some((r) => r.url === "https://bing.test/2"));
  assert.equal(next.nextPages.brave, 2);
});

test("a settled search needs fewer engines the longer it waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const two = createGatedEngines(["brave", "bing", "startpage"]);
  const pair = observe(two.metasearch.search(query, { settle: true }));
  await two.answer("bing");
  await two.answer("brave");
  t.mock.timers.tick(599);
  await flush();
  assert.equal(pair.settled, false);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(pair.settled, true);

  const one = createGatedEngines(["brave", "bing", "startpage"]);
  const single = observe(one.metasearch.search(query, { settle: true }));
  await one.answer("bing");
  t.mock.timers.tick(1_199);
  await flush();
  assert.equal(single.settled, false);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(single.settled, true);

  // Without any result there is nothing to show: wait for whoever is left.
  const none = createGatedEngines(["brave", "bing", "startpage"]);
  const empty = observe(none.metasearch.search(query, { settle: true }));
  await none.answer("bing", page([]));
  await none.answer("brave", { ...page([]), status: 429 });
  t.mock.timers.tick(4_000);
  await flush();
  assert.equal(empty.settled, false);
  await none.answer("startpage");
  assert.equal(empty.settled, true);
  assert.equal((await empty.promise).results.length, 1);
});

test("the first engine of a slow search waits a moment for a second one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ids = ["brave", "bing", "startpage"];
  const slow = createGatedEngines(ids);
  const search = observe(slow.metasearch.search(query, { settle: true }));
  t.mock.timers.tick(3_000);
  await slow.answer("bing");
  assert.equal(search.settled, false, "the others may be about to answer");
  t.mock.timers.tick(200);
  await slow.answer("startpage");
  assert.equal(search.settled, false, "a third one has 300 ms in all");
  t.mock.timers.tick(100);
  await flush();
  assert.equal(search.settled, true);
  assert.deepEqual(statuses(await search.promise), {
    bing: "ok",
    startpage: "ok",
    brave: "late",
  });

  const alone = createGatedEngines(ids);
  const single = observe(alone.metasearch.search(query, { settle: true }));
  t.mock.timers.tick(3_000);
  await alone.answer("bing");
  t.mock.timers.tick(999);
  await flush();
  assert.equal(single.settled, false);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(single.settled, true);

  // Nobody is left to wait for once the others have failed.
  const last = createGatedEngines(ids);
  const only = observe(last.metasearch.search(query, { settle: true }));
  t.mock.timers.tick(3_000);
  await last.answer("bing");
  await last.answer("brave", { ...page([]), status: 429 });
  await last.answer("startpage", { ...page([]), status: 500 });
  assert.equal(only.settled, true);
});

test("a settled search gives an engine that asks for it a while longer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ids = ["duckduckgo", "brave", "startpage", "google"];
  const patient = { google: { patienceMs: () => 1_000 } };
  const inTime = createGatedEngines(ids, patient);
  const search = observe(inTime.metasearch.search(query, { settle: true }));
  for (const id of ids.slice(0, 3)) await inTime.answer(id);
  t.mock.timers.tick(900);
  await flush();
  assert.equal(search.settled, false, "three engines are enough otherwise");
  await inTime.answer("google");
  assert.equal(search.settled, true);
  assert.equal(statuses(await search.promise).google, "ok");

  const tooLate = createGatedEngines(ids, patient);
  const second = observe(tooLate.metasearch.search(query, { settle: true }));
  for (const id of ids.slice(0, 3)) await tooLate.answer(id);
  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(second.settled, true);
  assert.equal(statuses(await second.promise).google, "late");
});

test("searches that wait for every engine do not join or change a settled one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { answer, calls, metasearch } = createGatedEngines([
    "duckduckgo",
    "startpage",
    "bing",
    "brave",
  ]);
  const settled = observe(metasearch.search(query, { settle: true }));
  const joined = observe(metasearch.search(query, { settle: true }));
  const complete = observe(metasearch.search(query));
  for (const id of ["bing", "startpage", "duckduckgo"]) await answer(id);
  assert.equal(settled.settled && joined.settled, true);
  assert.equal(complete.settled, false);
  await answer("brave");
  assert.equal(complete.settled, true);
  assert.equal(calls.length, 4, "each engine was asked once");
  assert.equal((await settled.promise).results.length, 3);
  assert.equal((await complete.promise).results.length, 4);
});

test("a canceled settled search rejects without stopping the shared run", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { answer, calls, metasearch } = createGatedEngines(["bing", "brave"]);
  const controller = new AbortController();
  const canceled = metasearch.search(query, {
    settle: true,
    signal: controller.signal,
  });
  const other = metasearch.search(query, { settle: true });
  controller.abort();
  await assert.rejects(canceled, { name: "AbortError" });
  await answer("bing");
  await answer("brave");
  assert.equal((await other).results.length, 2);
  assert.equal(calls.length, 2);
});

test("a continued search reuses a late page for minutes, a new search does not", async () => {
  let now = 0;
  const { calls, metasearch } = createMetaSearch(
    [
      fakeEngine("brave", () =>
        page([{ url: "https://brave.test/", title: "Brave" }]),
      ),
    ],
    () => now,
  );
  await metasearch.search(query);
  now += 4 * 60_000;
  const continued = { ...query, page: 2, pages: { brave: 1 } };
  assert.equal((await metasearch.search(continued)).requestCount, 0);
  now += 2 * 60_000;
  assert.equal(
    (await metasearch.search(continued, { bypassCache: true })).requestCount,
    1,
  );
  assert.equal(calls.length, 2);
});

test("overlapping selections share each live provider and reuse only matching fresh pages", async () => {
  const gate = Promise.withResolvers();
  let now = 0;
  const { calls, metasearch } = createMetaSearch(
    ["brave", "duckduckgo", "bing"].map((id) =>
      fakeEngine(id, async () => {
        await gate.promise;
        return page([{ url: `https://${id}.test/`, title: id }]);
      }),
    ),
    () => now,
  );
  const a = metasearch.search(query, { engines: ["brave", "bing"] });
  const b = metasearch.search(query, { engines: ["bing", "duckduckgo"] });
  gate.resolve();
  const [left, right] = await Promise.all([a, b]);
  assert.equal(calls.length, 3);
  assert.equal(left.requestCount + right.requestCount, 3);
  assert.deepEqual(left.results.map((r) => r.title).sort(), ["bing", "brave"]);
  assert.deepEqual(right.results.map((r) => r.title).sort(), [
    "bing",
    "duckduckgo",
  ]);
  const subset = await metasearch.search(query, { engines: ["bing"] });
  assert.equal(subset.requestCount, 0);
  assert.deepEqual(
    subset.results.map((r) => r.title),
    ["bing"],
  );
  const other = await metasearch.search(
    { ...query, safeSearch: 2 },
    { engines: ["bing"] },
  );
  assert.equal(other.requestCount, 1);
  assert.equal(
    (await metasearch.search(query, { engines: ["brave"], bypassCache: true }))
      .requestCount,
    1,
  );
  now = 61000;
  const expired = await metasearch.search(query, {
    engines: ["bing", "brave", "duckduckgo"],
  });
  assert.equal(expired.requestCount, 3);
});

test("a burst shares the remaining capacity without lifting provider limits", async () => {
  let now = 1;
  const ids = ["duckduckgo", "brave", "startpage", "bing"];
  const { metasearch, calls } = createMetaSearch(
    ids.map((id) =>
      fakeEngine(id, () =>
        page([{ title: id, url: `https://${id}.example/` }]),
      ),
    ),
    () => now,
  );
  const ask = (n) => metasearch.search({ ...query, query: `distinct ${n}` });
  const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => ask(i)));
  assert.ok(burst.slice(0, 4).every((p) => p.results.length === 4));
  assert.ok(burst.slice(4, 8).every((p) => p.results.length >= 2));
  for (const { allFailed, engines } of burst.slice(8)) {
    assert.equal(allFailed, true);
    assert.ok(engines.every((run) => run.status === "busy"));
  }
  assert.equal(calls.length, 24);
  for (const id of ids)
    assert.equal(calls.filter((call) => call.startsWith(id)).length, 6);
  assert.equal((await ask(1)).cache, "fresh");
  now += 2000;
  assert.equal((await ask(9)).allFailed, false);
});
test("provider page positions survive merging and distinguish cache entries", async () => {
  const { metasearch, calls } = createMetaSearch([
    fakeEngine("bing", () =>
      page([{ title: "example", url: "https://example.test/" }], {
        nextOffset: 30,
      }),
    ),
  ]);
  assert.deepEqual((await metasearch.search(query)).nextOffsets, { bing: 30 });
  for (const bing of [30, 31, 30])
    await metasearch.search({ ...query, page: 2, offsets: { bing } });
  assert.equal(calls.length, 3);
});

test("a ban log line never carries the detail of the block", async () => {
  const lines = [];
  const engine = {
    ...fakeEngine("brave"),
    // An adapter that puts the query into the detail.
    detectBlock: (_response, { request }) => ({
      kind: "captcha",
      detail: `no results for ${request.url}`,
    }),
  };
  await new MetaSearch({
    engines: [engine],
    label: "all",
    selectors: () => ({}),
    log: (level, line) => lines.push([level, line]),
    fetch: async () => page([]),
  }).search({ ...query, query: "private words" });

  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], "warn");
  assert.match(
    lines[0][1],
    /^\[engines\] brave suspended on this tab for \d+ min \(tab all, captcha: HTTP 200\)$/u,
  );
});

/** Google with an AI that writes `texts`, one version after the other. */
function answeringEngine(texts, behaviour) {
  const more = [];
  const engine = {
    ...fakeEngine("google", async (request) => ({
      ...page([{ url: "https://google.test/", title: "G" }]),
      more: new ReadableStream({
        cancel() {
          more.push("unread");
        },
      }),
      ...(await behaviour?.(request)),
    })),
    async *readAnswer() {
      more.push("read");
      for (const text of texts)
        yield {
          blocks: [{ type: "paragraph", content: [{ text }] }],
          sources: [
            {
              title: "Alpine flower guide",
              url: "https://bing.test/",
              hidden: { link: "x", length: 31 },
            },
          ],
        };
    },
  };
  return { engine, more };
}

const answered = { ...query, answer: true };
const finalText = async (answer) => {
  while (!answer.isFinal) await answer.changed();
  return answer.read().blocks[0]?.content[0].text;
};

test("an engine's answer goes on after the search and is shared", async () => {
  const { engine, more } = answeringEngine(["One", "One two"]);
  const { calls, metasearch } = createMetaSearch([
    engine,
    fakeEngine("bing", () =>
      page([
        {
          url: "https://bing.test/alpine-flower",
          title: "Alpine flower guide",
        },
      ]),
    ),
  ]);
  const [first, second] = await Promise.all([
    metasearch.search(answered),
    metasearch.search(answered, { engines: ["google"] }),
  ]);
  assert.ok(first.answer);
  assert.equal(second.answer, first.answer, "Google is asked once");
  assert.equal(await finalText(first.answer), "One two");
  assert.equal(first.answer.state, "done");
  // Another engine knows the address that Google hides.
  assert.deepEqual(first.answer.read().sources, [
    { title: "Alpine flower guide", url: "https://bing.test/alpine-flower" },
  ]);

  const again = await metasearch.search(answered);
  assert.equal(again.cache, "fresh");
  assert.equal(again.answer, first.answer);
  assert.equal(calls.length, 2);
  assert.deepEqual(more, ["read"]);
});

test("an answer is only read for searches that want it", async () => {
  const { engine, more } = answeringEngine(["One"]);
  const { calls, metasearch } = createMetaSearch([engine]);
  const without = await metasearch.search(query);
  assert.equal(without.answer, undefined);
  assert.deepEqual(more, ["unread"], "the tab is not kept open for it");

  // Pages without the answer do not stand in for a search that wants it.
  const wanted = await metasearch.search(answered);
  assert.equal(await finalText(wanted.answer), "One");
  assert.equal(calls.length, 2);

  // Only the first page has one.
  const next = await metasearch.search({ ...answered, page: 2 });
  assert.equal(next.answer, undefined);
  assert.deepEqual(more, ["unread", "read", "unread"]);

  const { metasearch: others } = createMetaSearch([
    fakeEngine("bing", () => page([])),
  ]);
  assert.equal((await others.search(answered)).answer, undefined);
});

test("without results from its engine there is no answer either", async () => {
  for (const [behaviour, reads] of [
    [() => ({ status: 429 }), ["unread"]],
    [() => ({ body: "junk" }), ["unread"]],
    [() => Promise.reject(new Error("offline")), []],
  ]) {
    const { engine, more } = answeringEngine(["One"], behaviour);
    const { metasearch } = createMetaSearch([engine]);
    const { answer } = await metasearch.search(answered);
    assert.equal(answer.state, "none");
    assert.deepEqual(more, reads);
  }

  // The page has none.
  const { engine } = answeringEngine([]);
  engine.readAnswer = () => undefined;
  const { metasearch } = createMetaSearch([engine]);
  const { answer, results } = await metasearch.search(answered);
  assert.equal(results.length, 1);
  assert.equal(answer.state, "none");
});

test("a late engine still brings its answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gates = createGatedEngines(
    ["duckduckgo", "brave", "startpage", "google"],
    { google: { readAnswer: answeringEngine(["Late"]).engine.readAnswer } },
  );
  const search = observe(gates.metasearch.search(answered, { settle: true }));
  for (const id of ["duckduckgo", "brave", "startpage"]) await gates.answer(id);
  const result = await search.promise;
  assert.equal(statuses(result).google, "late");
  assert.equal(result.answer.state, "waiting");
  await gates.answer("google");
  assert.equal(await finalText(result.answer), "Late");
});
